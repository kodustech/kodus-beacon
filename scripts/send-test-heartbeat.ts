import "dotenv/config";
import { randomUUID } from "node:crypto";

function endpointFromArgs(): string {
  const rawUrl = process.argv[2] ?? process.env.TELEMETRY_URL;
  if (!rawUrl) {
    throw new Error("Usage: pnpm send-test-heartbeat https://<host>");
  }

  return new URL("/v1/heartbeat", rawUrl).toString();
}

async function main(): Promise<void> {
  const endpoint = endpointFromArgs();
  const body = {
    schema_version: 1,
    instance_id: randomUUID(),
    sent_at: new Date().toISOString(),
    kodus: {
      version: "0.4.15",
      edition: "community",
      deployment: "docker-compose",
      uptime_hours: 12,
    },
    runtime: {
      node_version: process.version,
      os: "linux",
      arch: "x64",
      cpu_count: 4,
      db_type: "postgres",
      db_version: "16.0",
    },
    usage_7d: {
      active_users: 3,
      organizations: 1,
      teams: 2,
      repos_connected: 4,
      prs_reviewed: 9,
      suggestions_generated: 31,
      suggestions_applied: 17,
    },
    config: {
      providers_in_use: ["openai", "anthropic"],
      byok_configured: true,
      kody_rules_enabled: true,
      agent_review_repos_pct: 75,
      integrations: ["github", "slack"],
    },
  };

  const response = await fetch(endpoint, {
    body: JSON.stringify(body),
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "kodus-self-hosted/0.4.15",
    },
    method: "POST",
  });

  if (response.status !== 204) {
    const text = await response.text();
    throw new Error(`Expected 204, got ${response.status}: ${text}`);
  }

  console.log(`sent heartbeat to ${endpoint}`);
  console.log(`instance_id=${body.instance_id}`);
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
