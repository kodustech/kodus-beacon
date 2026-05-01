import type { HeartbeatPayload } from "../../src/lib/schema";

type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

function merge<T extends Record<string, unknown>>(base: T, overrides: DeepPartial<T>): T {
  const output: Record<string, unknown> = { ...base };

  for (const [key, value] of Object.entries(overrides)) {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      typeof output[key] === "object" &&
      output[key] !== null &&
      !Array.isArray(output[key])
    ) {
      output[key] = merge(output[key] as Record<string, unknown>, value as Record<string, unknown>);
    } else {
      output[key] = value;
    }
  }

  return output as T;
}

export function validHeartbeat(overrides: DeepPartial<HeartbeatPayload> = {}): HeartbeatPayload {
  const payload: HeartbeatPayload = {
    schema_version: 1,
    instance_id: "0188f5c5-5b8f-4f45-92d4-b20c25df0b5a",
    sent_at: "2026-05-01T12:00:00.000Z",
    kodus: {
      version: "0.4.15",
      edition: "community",
      deployment: "docker-compose",
      uptime_hours: 24,
    },
    runtime: {
      node_version: "v20.11.1",
      os: "linux",
      arch: "x64",
      cpu_count: 4,
      db_type: "postgres",
      db_version: "16.2",
    },
    usage_7d: {
      active_users: 8,
      organizations: 2,
      teams: 4,
      repos_connected: 12,
      prs_reviewed: 42,
      suggestions_generated: 100,
      suggestions_applied: 67,
    },
    config: {
      providers_in_use: ["openai", "anthropic"],
      byok_configured: true,
      kody_rules_enabled: true,
      agent_review_repos_pct: 80,
      integrations: ["github", "slack"],
    },
  };

  return merge(payload, overrides);
}
