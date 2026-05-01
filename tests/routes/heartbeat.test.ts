import { newDb } from "pg-mem";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Queryable, TxRunner } from "../../src/lib/db";
import { persistHeartbeat } from "../../src/routes/heartbeat";
import { buildServer } from "../../src/server";
import { validHeartbeat } from "../helpers/fixtures";

function successfulTxRunner(): TxRunner {
  return async (fn) => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rowCount: 1, rows: [] })
      .mockResolvedValueOnce({ rowCount: 0, rows: [] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] });

    return fn({ query } as Queryable);
  };
}

async function buildTestServer(
  options: {
    now?: () => Date;
    rateLimitMax?: number;
    saltSecret?: string;
    txRunner?: TxRunner;
  } = {},
) {
  return buildServer({
    enableStatsInterval: false,
    logger: false,
    now: options.now ?? (() => new Date("2026-05-01T12:00:00.000Z")),
    rateLimitMax: options.rateLimitMax,
    saltSecret: options.saltSecret ?? "test-secret",
    txRunner: options.txRunner ?? successfulTxRunner(),
  });
}

function jsonRequest(payload: unknown) {
  return {
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "kodus-self-hosted/0.4.15",
      "X-Forwarded-For": "203.0.113.10",
    },
    method: "POST",
    payload: JSON.stringify(payload),
    url: "/v1/heartbeat",
  } as const;
}

describe("POST /v1/heartbeat", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns 204 with an empty body for a valid heartbeat", async () => {
    const app = await buildTestServer();
    const response = await app.inject(jsonRequest(validHeartbeat()));
    await app.close();

    expect(response.statusCode).toBe(204);
    expect(response.body).toBe("");
  });

  it("returns 415 for non-json content types", async () => {
    const app = await buildTestServer();
    const response = await app.inject({
      headers: {
        "Content-Type": "text/plain",
      },
      method: "POST",
      payload: "hello",
      url: "/v1/heartbeat",
    });
    await app.close();

    expect(response.statusCode).toBe(415);
    expect(response.json()).toEqual({ error: "unsupported_media_type" });
  });

  it("returns 413 for bodies larger than 5KB", async () => {
    const app = await buildTestServer();
    const response = await app.inject({
      headers: {
        "Content-Type": "application/json",
      },
      method: "POST",
      payload: JSON.stringify({ data: "x".repeat(6 * 1024) }),
      url: "/v1/heartbeat",
    });
    await app.close();

    expect(response.statusCode).toBe(413);
    expect(response.json()).toEqual({ error: "payload_too_large" });
  });

  it("returns 400 for invalid JSON", async () => {
    const app = await buildTestServer();
    const response = await app.inject({
      headers: {
        "Content-Type": "application/json",
      },
      method: "POST",
      payload: '{"schema_version":',
      url: "/v1/heartbeat",
    });
    await app.close();

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "invalid_json" });
  });

  it("returns 400 for schema validation failures", async () => {
    const app = await buildTestServer();
    const response = await app.inject(jsonRequest(validHeartbeat({ instance_id: "bad-id" })));
    await app.close();

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "invalid_payload" });
  });

  it("returns 400 when sent_at is more than 48 hours old", async () => {
    const app = await buildTestServer();
    const response = await app.inject(
      jsonRequest(validHeartbeat({ sent_at: "2026-04-29T10:59:59.000Z" })),
    );
    await app.close();

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "invalid_timestamp" });
  });

  it("returns 400 when sent_at is more than one hour in the future", async () => {
    const app = await buildTestServer();
    const response = await app.inject(
      jsonRequest(validHeartbeat({ sent_at: "2026-05-01T13:00:01.000Z" })),
    );
    await app.close();

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "invalid_timestamp" });
  });

  it("returns 429 when the app-level rate limit is exceeded", async () => {
    const app = await buildTestServer({
      rateLimitMax: 1,
    });

    const first = await app.inject(jsonRequest(validHeartbeat()));
    const second = await app.inject(jsonRequest(validHeartbeat()));
    await app.close();

    expect(first.statusCode).toBe(204);
    expect(second.statusCode).toBe(429);
    expect(second.json()).toEqual({ error: "rate_limited" });
  });

  it("returns 500 when persistence fails", async () => {
    const app = await buildTestServer({
      txRunner: async () => {
        throw new Error("database unavailable");
      },
    });

    const response = await app.inject(jsonRequest(validHeartbeat()));
    await app.close();

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ error: "internal_error" });
  });
});

describe("persistHeartbeat", () => {
  async function createPgMemTxRunner(): Promise<TxRunner> {
    const db = newDb();
    db.public.none(`
      CREATE TABLE telemetry_instances (
        instance_id       UUID PRIMARY KEY,
        first_seen_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_seen_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_version      TEXT NOT NULL,
        last_edition      TEXT NOT NULL,
        last_deployment   TEXT NOT NULL,
        total_heartbeats  INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE telemetry_heartbeats (
        id              BIGSERIAL PRIMARY KEY,
        instance_id     UUID NOT NULL REFERENCES telemetry_instances(instance_id),
        day             DATE NOT NULL,
        schema_version  INTEGER NOT NULL,
        payload         JSONB NOT NULL,
        received_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
        source_ip_hash  TEXT,
        CONSTRAINT telemetry_heartbeats_unique_per_day UNIQUE (instance_id, day)
      );
    `);

    const { Pool } = db.adapters.createPg();
    const pool = new Pool();

    return async (fn) => {
      const client = await pool.connect();

      try {
        await client.query("BEGIN");
        const result = await fn(client);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    };
  }

  it("overwrites same-day heartbeats without incrementing distinct-day count", async () => {
    const txRunner = await createPgMemTxRunner();
    const firstPayload = validHeartbeat();
    const updatedPayload = validHeartbeat({
      usage_7d: {
        prs_reviewed: 99,
      },
    });

    await persistHeartbeat(
      {
        day: "2026-05-01",
        payload: firstPayload,
        sourceIpHash: "hash-1",
      },
      txRunner,
    );
    await persistHeartbeat(
      {
        day: "2026-05-01",
        payload: updatedPayload,
        sourceIpHash: "hash-2",
      },
      txRunner,
    );

    await txRunner(async (client) => {
      const heartbeats = await client.query(
        "SELECT payload, source_ip_hash FROM telemetry_heartbeats WHERE instance_id = $1",
        [firstPayload.instance_id],
      );
      const instances = await client.query(
        "SELECT total_heartbeats FROM telemetry_instances WHERE instance_id = $1",
        [firstPayload.instance_id],
      );

      expect(heartbeats.rowCount).toBe(1);
      expect(heartbeats.rows[0]?.payload.usage_7d.prs_reviewed).toBe(99);
      expect(heartbeats.rows[0]?.source_ip_hash).toBe("hash-2");
      expect(instances.rows[0]?.total_heartbeats).toBe(1);
    });
  });

  it("increments total_heartbeats for different UTC days", async () => {
    const txRunner = await createPgMemTxRunner();
    const payload = validHeartbeat();

    await persistHeartbeat(
      {
        day: "2026-05-01",
        payload,
        sourceIpHash: "hash-1",
      },
      txRunner,
    );
    await persistHeartbeat(
      {
        day: "2026-05-02",
        payload: validHeartbeat({ sent_at: "2026-05-02T12:00:00.000Z" }),
        sourceIpHash: "hash-2",
      },
      txRunner,
    );

    await txRunner(async (client) => {
      const heartbeats = await client.query(
        "SELECT COUNT(*)::int AS count FROM telemetry_heartbeats WHERE instance_id = $1",
        [payload.instance_id],
      );
      const instances = await client.query(
        "SELECT total_heartbeats FROM telemetry_instances WHERE instance_id = $1",
        [payload.instance_id],
      );

      expect(heartbeats.rows[0]?.count).toBe(2);
      expect(instances.rows[0]?.total_heartbeats).toBe(2);
    });
  });
});
