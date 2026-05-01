import { z } from "zod";

const uuidV4Regex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const semverRegex =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

const nonEmptyString = z.string().min(1).max(256);
const nonNegativeInteger = z.number().int().min(0);
const positiveInteger = z.number().int().min(1);
const boundedStringArray = z.array(z.string().min(1).max(64)).max(32);

export const HeartbeatPayloadSchema = z
  .object({
    schema_version: z.literal(1),
    instance_id: z.string().regex(uuidV4Regex, "instance_id must be a UUID v4"),
    sent_at: z
      .string()
      .datetime({ offset: true })
      .refine((value) => value.endsWith("Z"), "sent_at must be UTC"),
    kodus: z
      .object({
        version: z.string().regex(semverRegex, "version must be semver"),
        edition: z.enum(["community", "enterprise"]),
        deployment: z.enum(["docker", "docker-compose", "k8s", "bare", "unknown"]),
        uptime_hours: nonNegativeInteger,
      })
      .strict(),
    runtime: z
      .object({
        node_version: nonEmptyString,
        os: z.enum(["linux", "darwin", "windows"]),
        arch: z.string().min(1).max(64),
        cpu_count: positiveInteger,
        db_type: z.string().min(1).max(64),
        db_version: nonEmptyString,
      })
      .strict(),
    usage_7d: z
      .object({
        active_users: nonNegativeInteger,
        organizations: nonNegativeInteger,
        teams: nonNegativeInteger,
        repos_connected: nonNegativeInteger,
        prs_reviewed: nonNegativeInteger,
        suggestions_generated: nonNegativeInteger,
        suggestions_applied: nonNegativeInteger,
      })
      .strict(),
    config: z
      .object({
        providers_in_use: boundedStringArray,
        byok_configured: z.boolean(),
        kody_rules_enabled: z.boolean(),
        agent_review_repos_pct: z.number().min(0).max(100),
        integrations: boundedStringArray,
      })
      .strict(),
  })
  .strict();

export type HeartbeatPayload = z.infer<typeof HeartbeatPayloadSchema>;
