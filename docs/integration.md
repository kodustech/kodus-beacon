# Integration guide — sending heartbeats from `kodus-ai`

Audience: engineers integrating anonymous telemetry into the self-hosted `kodus-ai` runtime.

For the wire-level reference (status codes, validation rules, exact JSON shape) see
[`api.md`](./api.md). This document covers **how to integrate as a client**.

## TL;DR

Once a day, each self-hosted instance does:

```
POST https://telemetry.kodus.io/v1/heartbeat
Content-Type: application/json
User-Agent: kodus-self-hosted/<kodus-version>

<JSON payload, see schema below>
```

- No auth, no API key. The endpoint is anonymous by design.
- The server upserts by `(instance_id, UTC day)`. Sending twice on the same day overwrites the row;
  `total_heartbeats` does **not** double-count.
- Failures must never break the product. Telemetry is best-effort.

## Endpoint

| Env | URL |
| --- | --- |
| Production | `https://telemetry.kodus.io/v1/heartbeat` |

Behind Cloudflare with a WAF rate-limit of 20 req / 10 s per IP. Legitimate clients will never hit
this — you send 1 request per day.

## Payload

Strict schema (extra fields are rejected). Full Zod definition lives at
[`src/lib/schema.ts`](../src/lib/schema.ts) — copy it into `kodus-ai` if you want symmetric
client-side validation.

```jsonc
{
  "schema_version": 1,                                        // must be 1
  "instance_id": "0188f5c5-5b8f-4f45-92d4-b20c25df0b5a",      // UUID v4, persisted across restarts
  "sent_at": "2026-05-01T12:00:00.000Z",                      // ISO-8601 UTC, must end in Z
  "kodus": {
    "version": "0.4.15",                                      // semver
    "edition": "community",                                   // "community" | "enterprise"
    "deployment": "docker-compose",                           // "docker" | "docker-compose" | "k8s" | "bare" | "unknown"
    "uptime_hours": 24                                        // integer, ≥ 0
  },
  "runtime": {
    "node_version": "v20.11.1",
    "os": "linux",                                            // "linux" | "darwin" | "windows"
    "arch": "x64",
    "cpu_count": 4,                                           // integer, ≥ 1
    "db_type": "postgres",
    "db_version": "16.2"
  },
  "usage_7d": {                                               // all integers ≥ 0; cover the last 7 days
    "active_users": 8,
    "organizations": 2,
    "teams": 4,
    "repos_connected": 12,
    "prs_reviewed": 42,
    "suggestions_generated": 100,
    "suggestions_applied": 67
  },
  "config": {
    "providers_in_use": ["openai", "anthropic"],              // ≤ 32 strings, each ≤ 64 chars
    "byok_configured": true,
    "kody_rules_enabled": true,
    "agent_review_repos_pct": 80,                             // 0..100
    "integrations": ["github", "slack"]                       // ≤ 32 strings, each ≤ 64 chars
  }
}
```

Server response:

| Status | Meaning | Client action |
| --- | --- | --- |
| 204 | Accepted | Mark "delivered today", done |
| 400 | Invalid payload or timestamp | Fix the bug, do not retry |
| 413 | Body > 5 KB | Trim payload, do not retry |
| 415 | Wrong Content-Type | Fix header, do not retry |
| 429 | Rate limited | Back off, retry tomorrow |
| 5xx / network | Transient | Optional retry with jitter, otherwise drop |

## What NOT to send

The endpoint is anonymous and counters-only by design. **Do not send**:

- User emails, names, OAuth tokens, API keys
- Repository names, branch names, PR titles, code content
- Customer-identifying strings (org slugs, workspace names, custom domains)
- Free-form text fields of any kind

The schema is `.strict()` — extra fields cause a `400`. Treat that as a guardrail, not a feature.

## Identity: `instance_id`

- Generate a UUID v4 the **first time** the instance starts.
- **Persist it** across restarts and upgrades. Recommended storage:
  - A row in your existing config/settings table (e.g. `app_config` keyed by `'telemetry_instance_id'`)
  - Or a small file inside the persistent volume (`/var/lib/kodus/instance_id`)
- Never derive it from anything customer-identifying (no hash of org slug, no host, no db url).
- If you regenerate it (e.g. fresh install, volume wiped), you get a new entry on the server. That's
  fine — it represents a new instance.

## When to send

- **Cadence**: once per UTC day per instance.
- **Jitter**: pick a random minute in a wide window (e.g. between 00:00–06:00 UTC) and store it per
  instance, so you don't stampede the server at exactly midnight. A simple approach: hash
  `instance_id` to a deterministic minute-of-day.
- **Skip if already sent today**: track `last_sent_day` (UTC date) in the same place you store
  `instance_id`. If equal to today, skip.
- **Boot policy**: do **not** send on every process start. Only the daily scheduler should send.

## Opt-out

Honour an environment variable: `KODUS_TELEMETRY_DISABLED=true` → never send.

Document this prominently in the self-host README so operators can disable it.

## Failure handling

Telemetry must never:

- Throw uncaught exceptions out of the scheduler
- Block product startup
- Retry aggressively on failure
- Spam logs at error level on failure (use `warn` or `debug`)

```ts
try {
  await sendHeartbeat();
  markDeliveredToday();
} catch (err) {
  logger.warn({ err }, "telemetry heartbeat failed; will retry tomorrow");
}
```

## Reference client (TypeScript)

Drop-in module. Adjust the `loadInstanceId`, `loadLastSentDay`, and `collectMetrics` calls to your
storage and metric sources.

```ts
import { randomUUID } from "node:crypto";

const ENDPOINT = process.env.KODUS_TELEMETRY_URL ?? "https://telemetry.kodus.io/v1/heartbeat";
const TIMEOUT_MS = 5_000;

type HeartbeatPayload = {
  schema_version: 1;
  instance_id: string;
  sent_at: string;
  kodus: { version: string; edition: "community" | "enterprise"; deployment: string; uptime_hours: number };
  runtime: { node_version: string; os: "linux" | "darwin" | "windows"; arch: string; cpu_count: number; db_type: string; db_version: string };
  usage_7d: { active_users: number; organizations: number; teams: number; repos_connected: number; prs_reviewed: number; suggestions_generated: number; suggestions_applied: number };
  config: { providers_in_use: string[]; byok_configured: boolean; kody_rules_enabled: boolean; agent_review_repos_pct: number; integrations: string[] };
};

async function sendHeartbeat(payload: HeartbeatPayload, version: string): Promise<void> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": `kodus-self-hosted/${version}`,
      },
      body: JSON.stringify(payload),
      signal: ac.signal,
    });
    if (response.status !== 204) {
      throw new Error(`heartbeat rejected: ${response.status}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function runDailyHeartbeat(deps: {
  loadInstanceId: () => Promise<string>;        // create + persist UUID v4 on first call
  saveInstanceId: (id: string) => Promise<void>;
  loadLastSentDay: () => Promise<string | null>; // "YYYY-MM-DD" UTC
  saveLastSentDay: (day: string) => Promise<void>;
  collectMetrics: () => Promise<Omit<HeartbeatPayload, "schema_version" | "instance_id" | "sent_at">>;
  logger: { warn: (obj: unknown, msg: string) => void };
  kodusVersion: string;
}): Promise<void> {
  if (process.env.KODUS_TELEMETRY_DISABLED === "true") return;

  const today = new Date().toISOString().slice(0, 10);
  const lastSent = await deps.loadLastSentDay();
  if (lastSent === today) return;

  let instanceId = await deps.loadInstanceId();
  if (!instanceId) {
    instanceId = randomUUID();
    await deps.saveInstanceId(instanceId);
  }

  try {
    const metrics = await deps.collectMetrics();
    const payload: HeartbeatPayload = {
      schema_version: 1,
      instance_id: instanceId,
      sent_at: new Date().toISOString(),
      ...metrics,
    };
    await sendHeartbeat(payload, deps.kodusVersion);
    await deps.saveLastSentDay(today);
  } catch (err) {
    deps.logger.warn({ err }, "telemetry heartbeat failed; will retry tomorrow");
  }
}
```

Schedule it however you already schedule daily jobs (BullMQ, node-cron, a `setInterval` with a
delay computed from a deterministic minute-of-day). Run it on **one** node only — don't fan out
across replicas.

## Local testing against the real server

The reference script in this repo sends a fully-formed test heartbeat:

```sh
pnpm send-test-heartbeat https://telemetry.kodus.io
```

Use it from `kodus-ai` while you build the integration to confirm your payload shape and headers
are correct (it will fail with `400` if the schema doesn't match).

## Operator-facing docs (for the self-host README)

Add a short section to the `kodus-ai` self-host README:

> **Anonymous telemetry**
>
> Each self-hosted instance sends one anonymous heartbeat per day to
> `https://telemetry.kodus.io`. The payload contains aggregated counters (active users, PRs
> reviewed, etc.) and runtime metadata (Node version, OS). It does **not** contain emails,
> repository names, code, or any other identifying data. The full schema is published at
> `https://github.com/kodustech/kodus-beacon/blob/main/docs/api.md`.
>
> To disable, set `KODUS_TELEMETRY_DISABLED=true` in your environment.

## Questions

If you need a new field (or a new value for `kodus.deployment` etc.), open a PR against
`kodustech/kodus-beacon`:

1. Update the Zod schema in `src/lib/schema.ts`.
2. Add a migration if a new column is needed (most counters can stay inside `payload` jsonb).
3. Bump the integration doc.

The server bumps `schema_version` only for breaking changes. Adding optional fields stays at
`schema_version: 1`.
