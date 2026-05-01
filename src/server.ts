import "dotenv/config";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import rateLimit from "@fastify/rate-limit";
import sensible from "@fastify/sensible";
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyRequest,
  type FastifyServerOptions,
} from "fastify";
import { closePool } from "./lib/db";
import { getLoggerOptions } from "./lib/logger";
import { registerHealthRoute } from "./routes/health";
import { type RegisterHeartbeatRouteOptions, registerHeartbeatRoute } from "./routes/heartbeat";

type TelemetryRequest = FastifyRequest & {
  telemetryCounted?: boolean;
  telemetryInstanceId?: string;
  telemetryStartedAt?: number;
};

type BuildServerOptions = RegisterHeartbeatRouteOptions & {
  enableStatsInterval?: boolean;
  logger?: FastifyServerOptions["logger"];
  rateLimitMax?: number;
};

type HeartbeatStats = {
  accepted: number;
  rejected: number;
};

function isHeartbeatRoute(request: FastifyRequest): boolean {
  return request.url.split("?")[0] === "/v1/heartbeat";
}

function requestLatencyMs(request: TelemetryRequest): number {
  if (!request.telemetryStartedAt) {
    return 0;
  }

  return Math.round(performance.now() - request.telemetryStartedAt);
}

function errorBody(error: FastifyError): { statusCode: number; body: { error: string } } {
  const statusCode = error.statusCode ?? 500;

  if (statusCode === 413 || error.code === "FST_ERR_CTP_BODY_TOO_LARGE") {
    return { body: { error: "payload_too_large" }, statusCode: 413 };
  }

  if (statusCode === 415 || error.code === "FST_ERR_CTP_INVALID_MEDIA_TYPE") {
    return { body: { error: "unsupported_media_type" }, statusCode: 415 };
  }

  if (statusCode === 429) {
    return { body: { error: "rate_limited" }, statusCode: 429 };
  }

  if (statusCode === 400) {
    return { body: { error: "invalid_json" }, statusCode: 400 };
  }

  return { body: { error: "internal_error" }, statusCode: 500 };
}

function serializeError(error: FastifyError): { code?: string; message: string; stack?: string } {
  return {
    code: error.code,
    message: error.message,
    stack: error.stack,
  };
}

export async function buildServer(options: BuildServerOptions = {}): Promise<FastifyInstance> {
  const stats: HeartbeatStats = {
    accepted: 0,
    rejected: 0,
  };

  const app = Fastify({
    bodyLimit: 5 * 1024,
    disableRequestLogging: true,
    genReqId: (request) => {
      const requestId = request.headers["x-request-id"];
      return typeof requestId === "string" && requestId.length > 0 ? requestId : randomUUID();
    },
    logger: options.logger ?? getLoggerOptions(),
    trustProxy: true,
  });

  app.addHook("onRequest", async (request) => {
    (request as TelemetryRequest).telemetryStartedAt = performance.now();
  });

  app.addHook("onResponse", async (request, reply) => {
    const telemetryRequest = request as TelemetryRequest;
    const route = request.routeOptions.url ?? request.url.split("?")[0];
    const status = reply.statusCode;

    if (isHeartbeatRoute(request) && !telemetryRequest.telemetryCounted) {
      if (status === 204) {
        stats.accepted += 1;
      } else if (status >= 400) {
        stats.rejected += 1;
      }

      telemetryRequest.telemetryCounted = true;
    }

    request.log.info({
      instance_id: telemetryRequest.telemetryInstanceId,
      latency_ms: requestLatencyMs(telemetryRequest),
      msg: "request_completed",
      request_id: request.id,
      route,
      status,
    });
  });

  app.setErrorHandler((error, request, reply) => {
    const { body, statusCode } = errorBody(error);

    if (statusCode >= 500) {
      request.log.error({
        err: serializeError(error),
        latency_ms: requestLatencyMs(request as TelemetryRequest),
        msg: "unhandled_error",
        request_id: request.id,
      });
    }

    reply.code(statusCode).send(body);
  });

  await app.register(sensible);
  await app.register(rateLimit, {
    errorResponseBuilder: () => ({
      error: "rate_limited",
      statusCode: 429,
    }),
    global: true,
    max: options.rateLimitMax ?? 60,
    timeWindow: "1 minute",
  });

  await registerHealthRoute(app);
  await registerHeartbeatRoute(app, options);

  if (options.enableStatsInterval ?? process.env.NODE_ENV !== "test") {
    const interval = setInterval(() => {
      app.log.info({
        accepted_1m: stats.accepted,
        msg: "heartbeat_stats",
        rejected_1m: stats.rejected,
      });

      stats.accepted = 0;
      stats.rejected = 0;
    }, 60_000);

    interval.unref();

    app.addHook("onClose", async () => {
      clearInterval(interval);
    });
  }

  return app;
}

/* v8 ignore start */
async function main(): Promise<void> {
  const app = await buildServer({
    enableStatsInterval: true,
  });

  const port = Number.parseInt(process.env.PORT ?? "8080", 10);

  const shutdown = async (signal: NodeJS.Signals) => {
    app.log.info({ msg: "shutdown_started", signal });
    await app.close();
    await closePool();
    app.log.info({ msg: "shutdown_completed", signal });
    process.exit(0);
  };

  process.once("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
  process.once("SIGINT", () => {
    void shutdown("SIGINT");
  });

  try {
    await app.listen({
      host: "0.0.0.0",
      port,
    });
  } catch (error) {
    app.log.error({ err: error, msg: "startup_failed" });
    await closePool();
    process.exit(1);
  }
}

if (require.main === module) {
  void main();
}
/* v8 ignore stop */
