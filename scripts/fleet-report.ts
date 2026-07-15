/**
 * Weekly fleet health report over the telemetry data.
 *
 * Usage:
 *   DATABASE_URL=postgres://… pnpm run fleet:report
 *   # or, pulling the prod URL from the linked Railway service:
 *   DATABASE_URL=$(railway variables --json | jq -r .DATABASE_URL) pnpm run fleet:report
 *
 * Sections:
 *   1. Fleet summary (instances, PRs/7d run-rate)
 *   2. Whales — top instances by usage + share of fleet volume
 *   3. Silent — instances with real usage that stopped reporting ≥4 days
 *   4. Idle — active instances with repos connected but 0 PRs in 7d
 *   5. Daily reporting trend (last 14 days)
 *
 * `usage_7d` is a rolling 7-day window reported by each instance, so
 * fleet totals sum the LATEST heartbeat per instance — never across days.
 */
import { Client } from "pg";

const SILENT_DAYS = 4;
const TOP_N = 10;

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is required");
    process.exit(1);
  }
  const client = new Client({ connectionString: url });
  await client.connect();
  const q = async <T = Record<string, unknown>>(sql: string): Promise<T[]> =>
    (await client.query(sql)).rows as T[];

  const [summary] = await q<{
    total: number;
    active_7d: number;
    active_30d: number;
  }>(`
		SELECT count(*)::int AS total,
			count(*) FILTER (WHERE last_seen_at > now() - interval '7 days')::int AS active_7d,
			count(*) FILTER (WHERE last_seen_at > now() - interval '30 days')::int AS active_30d
		FROM telemetry_instances`);

  // Latest heartbeat per instance — the only valid way to aggregate usage_7d.
  const latest = await q<{
    instance_id: string;
    first_seen: Date;
    last_seen: Date;
    v: string;
    dep: string;
    prs7: number | null;
    users7: number | null;
    repos: number | null;
    integ: string[] | null;
  }>(`
		SELECT DISTINCT ON (h.instance_id)
			h.instance_id,
			i.first_seen_at::date AS first_seen,
			i.last_seen_at::date AS last_seen,
			i.last_version AS v,
			i.last_deployment AS dep,
			(h.payload -> 'usage_7d' ->> 'prs_reviewed')::int AS prs7,
			(h.payload -> 'usage_7d' ->> 'active_users')::int AS users7,
			(h.payload -> 'usage_7d' ->> 'repos_connected')::int AS repos,
			ARRAY(SELECT jsonb_array_elements_text(h.payload -> 'config' -> 'integrations')) AS integ
		FROM telemetry_heartbeats h
		JOIN telemetry_instances i USING (instance_id)
		ORDER BY h.instance_id, h.received_at DESC`);

  const daily = await q<{ day: Date; instances: number }>(`
		SELECT day, count(DISTINCT instance_id)::int AS instances
		FROM telemetry_heartbeats
		WHERE day > now() - interval '14 days'
		GROUP BY day ORDER BY day`);

  const now = Date.now();
  const daysAgo = (d: Date) => Math.floor((now - d.getTime()) / 86_400_000);
  const active = latest.filter((r) => daysAgo(r.last_seen) < SILENT_DAYS);
  const fleetPrs = active.reduce((a, r) => a + (r.prs7 ?? 0), 0);

  const fmt = (r: (typeof latest)[number]) =>
    `${r.instance_id.slice(0, 8)}  prs7d=${r.prs7 ?? 0}  users=${r.users7 ?? 0}  repos=${r.repos ?? 0}  ${r.v}/${r.dep}  [${(r.integ ?? []).join(",")}]  last=${r.last_seen.toISOString().slice(0, 10)}`;

  console.log("# Fleet report —", new Date().toISOString().slice(0, 10));
  console.log(
    `\n## Summary\ninstances: ${summary.total} total · ${summary.active_7d} active 7d · ${summary.active_30d} active 30d`,
  );
  console.log(`fleet PRs (rolling 7d, active instances): ${fleetPrs}`);

  console.log(`\n## Whales (top ${TOP_N} by PRs/7d)`);
  for (const r of [...active].sort((a, b) => (b.prs7 ?? 0) - (a.prs7 ?? 0)).slice(0, TOP_N)) {
    const share = fleetPrs ? Math.round(((r.prs7 ?? 0) / fleetPrs) * 100) : 0;
    console.log(`${fmt(r)}  share=${share}%`);
  }

  console.log(`\n## Silent ≥${SILENT_DAYS}d (had real usage — churn watch)`);
  const silent = latest
    .filter(
      (r) => daysAgo(r.last_seen) >= SILENT_DAYS && ((r.prs7 ?? 0) > 10 || (r.users7 ?? 0) > 3),
    )
    .sort((a, b) => (b.prs7 ?? 0) - (a.prs7 ?? 0));
  if (silent.length === 0) console.log("(none)");
  for (const r of silent) console.log(fmt(r));

  console.log("\n## Idle (active, repos connected, 0 PRs in 7d — outreach list)");
  const idle = active
    .filter((r) => (r.prs7 ?? 0) === 0 && (r.repos ?? 0) > 0)
    .sort((a, b) => (b.repos ?? 0) - (a.repos ?? 0));
  if (idle.length === 0) console.log("(none)");
  for (const r of idle) console.log(fmt(r));

  console.log("\n## Daily reporting trend (14d)");
  for (const d of daily) console.log(d.day.toISOString().slice(0, 10), d.instances);

  await client.end();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
