import { describe, expect, it } from "vitest";
import { hashSourceIp } from "../../src/lib/ip-hash";
import { HeartbeatPayloadSchema } from "../../src/lib/schema";
import { validHeartbeat } from "../helpers/fixtures";

function clone(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

function deletePath(target: Record<string, unknown>, path: string[]): void {
  const parent = path.slice(0, -1).reduce<Record<string, unknown>>((current, key) => {
    return current[key] as Record<string, unknown>;
  }, target);

  delete parent[path.at(-1) as string];
}

function setPath(target: Record<string, unknown>, path: string[], value: unknown): void {
  const parent = path.slice(0, -1).reduce<Record<string, unknown>>((current, key) => {
    return current[key] as Record<string, unknown>;
  }, target);

  parent[path.at(-1) as string] = value;
}

describe("HeartbeatPayloadSchema", () => {
  const requiredPaths = [
    ["schema_version"],
    ["instance_id"],
    ["sent_at"],
    ["kodus"],
    ["kodus", "version"],
    ["kodus", "edition"],
    ["kodus", "deployment"],
    ["kodus", "uptime_hours"],
    ["runtime"],
    ["runtime", "node_version"],
    ["runtime", "os"],
    ["runtime", "arch"],
    ["runtime", "cpu_count"],
    ["runtime", "db_type"],
    ["runtime", "db_version"],
    ["usage_7d"],
    ["usage_7d", "active_users"],
    ["usage_7d", "organizations"],
    ["usage_7d", "teams"],
    ["usage_7d", "repos_connected"],
    ["usage_7d", "prs_reviewed"],
    ["usage_7d", "suggestions_generated"],
    ["usage_7d", "suggestions_applied"],
    ["config"],
    ["config", "providers_in_use"],
    ["config", "byok_configured"],
    ["config", "kody_rules_enabled"],
    ["config", "agent_review_repos_pct"],
    ["config", "integrations"],
  ];

  const typeMismatchCases: Array<[string[], unknown]> = [
    [["schema_version"], "1"],
    [["instance_id"], "not-a-uuid"],
    [["sent_at"], "2026-05-01T12:00:00-03:00"],
    [["kodus", "version"], "latest"],
    [["kodus", "edition"], "oss"],
    [["kodus", "deployment"], "helm"],
    [["kodus", "uptime_hours"], 1.5],
    [["runtime", "node_version"], ""],
    [["runtime", "os"], "freebsd"],
    [["runtime", "arch"], ""],
    [["runtime", "cpu_count"], 0],
    [["runtime", "db_type"], ""],
    [["runtime", "db_version"], ""],
    [["usage_7d", "active_users"], -1],
    [["usage_7d", "organizations"], -1],
    [["usage_7d", "teams"], -1],
    [["usage_7d", "repos_connected"], -1],
    [["usage_7d", "prs_reviewed"], -1],
    [["usage_7d", "suggestions_generated"], -1],
    [["usage_7d", "suggestions_applied"], -1],
    [["config", "providers_in_use"], [""]],
    [["config", "byok_configured"], "yes"],
    [["config", "kody_rules_enabled"], "yes"],
    [["config", "agent_review_repos_pct"], 101],
    [["config", "integrations"], [""]],
  ];

  it("accepts a valid payload", () => {
    expect(HeartbeatPayloadSchema.safeParse(validHeartbeat()).success).toBe(true);
  });

  it.each(requiredPaths.map((path) => [path]))("rejects missing required field %s", (path) => {
    const payload = clone(validHeartbeat()) as Record<string, unknown>;
    deletePath(payload, path);

    expect(HeartbeatPayloadSchema.safeParse(payload).success).toBe(false);
  });

  it.each(typeMismatchCases)("rejects invalid type/value at %s", (path, value) => {
    const payload = clone(validHeartbeat()) as Record<string, unknown>;
    setPath(payload, path, value);

    expect(HeartbeatPayloadSchema.safeParse(payload).success).toBe(false);
  });

  it("rejects extra fields", () => {
    const payload = {
      ...validHeartbeat(),
      extra: true,
    };

    expect(HeartbeatPayloadSchema.safeParse(payload).success).toBe(false);
  });
});

describe("hashSourceIp", () => {
  it("is stable for the same IP, day, and secret", () => {
    expect(hashSourceIp("203.0.113.10", "secret-a", "2026-05-01")).toBe(
      hashSourceIp("203.0.113.10", "secret-a", "2026-05-01"),
    );
  });

  it("changes across days", () => {
    expect(hashSourceIp("203.0.113.10", "secret-a", "2026-05-01")).not.toBe(
      hashSourceIp("203.0.113.10", "secret-a", "2026-05-02"),
    );
  });

  it("changes across secrets", () => {
    expect(hashSourceIp("203.0.113.10", "secret-a", "2026-05-01")).not.toBe(
      hashSourceIp("203.0.113.10", "secret-b", "2026-05-01"),
    );
  });
});
