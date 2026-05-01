import { performance } from "node:perf_hooks";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { type Queryable, type TxRunner, withTx } from "../lib/db";
import { hashSourceIp } from "../lib/ip-hash";
import { type HeartbeatPayload, HeartbeatPayloadSchema } from "../lib/schema";

const MAX_PAST_MS = 48 * 60 * 60 * 1000;
const MAX_FUTURE_MS = 60 * 60 * 1000;

type TelemetryRequest = FastifyRequest & {
  telemetryInstanceId?: string;
  telemetryStartedAt?: number;
};

export type RegisterHeartbeatRouteOptions = {
  now?: () => Date;
  saltSecret?: string;
  txRunner?: TxRunner;
};

type PersistHeartbeatInput = {
  day: string;
  payload: HeartbeatPayload;
  sourceIpHash: string;
};

function isApplicationJson(contentType: unknown): boolean {
  if (typeof contentType !== "string") {
    return false;
  }

  return contentType.split(";")[0]?.trim().toLowerCase() === "application/json";
}

function serializeError(error: unknown): { code?: string; message: string; stack?: string } {
  if (error instanceof Error) {
    return {
      code: "code" in error && typeof error.code === "string" ? error.code : undefined,
      message: error.message,
      stack: error.stack,
    };
  }

  return { message: "unknown error" };
}

function latencyMs(request: TelemetryRequest): number {
  if (!request.telemetryStartedAt) {
    return 0;
  }

  return Math.round(performance.now() - request.telemetryStartedAt);
}

export async function persistHeartbeat(
  input: PersistHeartbeatInput,
  txRunner: TxRunner = withTx,
): Promise<void> {
  const { day, payload, sourceIpHash } = input;

  await txRunner(async (client: Queryable) => {
    await client.query(
      `
        INSERT INTO telemetry_instances
          (instance_id, last_version, last_edition, last_deployment, total_heartbeats)
        VALUES ($1, $2, $3, $4, 0)
        ON CONFLICT (instance_id) DO NOTHING
      `,
      [payload.instance_id, payload.kodus.version, payload.kodus.edition, payload.kodus.deployment],
    );

    const updated = await client.query(
      `
        UPDATE telemetry_heartbeats
        SET payload = $3,
            received_at = now(),
            source_ip_hash = $4
        WHERE instance_id = $1
          AND day = $2::date
      `,
      [payload.instance_id, day, payload, sourceIpHash],
    );

    let isNewDay = (updated.rowCount ?? 0) === 0;

    if (isNewDay) {
      const inserted = await client.query(
        `
          INSERT INTO telemetry_heartbeats
            (instance_id, day, schema_version, payload, source_ip_hash)
          VALUES ($1, $2, $3, $4, $5)
          ON CONFLICT (instance_id, day) DO NOTHING
        `,
        [payload.instance_id, day, payload.schema_version, payload, sourceIpHash],
      );

      isNewDay = (inserted.rowCount ?? 0) > 0;
    }

    if (!isNewDay && (updated.rowCount ?? 0) === 0) {
      await client.query(
        `
          UPDATE telemetry_heartbeats
          SET payload = $3,
              received_at = now(),
              source_ip_hash = $4
          WHERE instance_id = $1
            AND day = $2::date
        `,
        [payload.instance_id, day, payload, sourceIpHash],
      );
    }

    await client.query(
      `
        UPDATE telemetry_instances
        SET last_seen_at = now(),
            last_version = $2,
            last_edition = $3,
            last_deployment = $4,
            total_heartbeats = total_heartbeats + $5
        WHERE instance_id = $1
      `,
      [
        payload.instance_id,
        payload.kodus.version,
        payload.kodus.edition,
        payload.kodus.deployment,
        isNewDay ? 1 : 0,
      ],
    );
  });
}

export async function registerHeartbeatRoute(
  app: FastifyInstance,
  options: RegisterHeartbeatRouteOptions = {},
): Promise<void> {
  app.post("/v1/heartbeat", async (request: FastifyRequest, reply) => {
    const telemetryRequest = request as TelemetryRequest;
    telemetryRequest.telemetryStartedAt = performance.now();

    if (!isApplicationJson(request.headers["content-type"])) {
      return reply.code(415).send({ error: "unsupported_media_type" });
    }

    const parsed = HeartbeatPayloadSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_payload" });
    }

    const payload = parsed.data;
    telemetryRequest.telemetryInstanceId = payload.instance_id;

    const sentAt = new Date(payload.sent_at);
    const now = options.now?.() ?? new Date();
    const sentAtMs = sentAt.getTime();
    const nowMs = now.getTime();

    if (sentAtMs < nowMs - MAX_PAST_MS || sentAtMs > nowMs + MAX_FUTURE_MS) {
      return reply.code(400).send({ error: "invalid_timestamp" });
    }

    const saltSecret = options.saltSecret ?? process.env.SALT_SECRET;
    if (!saltSecret) {
      request.log.error({
        instance_id: payload.instance_id,
        latency_ms: latencyMs(telemetryRequest),
        msg: "missing_salt_secret",
        request_id: request.id,
      });
      return reply.code(500).send({ error: "internal_error" });
    }

    const day = sentAt.toISOString().slice(0, 10);
    const sourceIpHash = hashSourceIp(request.ip, saltSecret, day);

    try {
      await persistHeartbeat(
        {
          day,
          payload,
          sourceIpHash,
        },
        options.txRunner ?? withTx,
      );
    } catch (error) {
      request.log.error({
        err: serializeError(error),
        instance_id: payload.instance_id,
        latency_ms: latencyMs(telemetryRequest),
        msg: "heartbeat_persist_failed",
        request_id: request.id,
      });

      return reply.code(500).send({ error: "internal_error" });
    }

    return reply.code(204).send();
  });
}
