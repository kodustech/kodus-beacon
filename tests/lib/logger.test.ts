import { afterEach, describe, expect, it } from "vitest";
import { getLoggerOptions } from "../../src/lib/logger";

describe("getLoggerOptions", () => {
  const originalLogLevel = process.env.LOG_LEVEL;

  afterEach(() => {
    process.env.LOG_LEVEL = originalLogLevel;
  });

  it("uses LOG_LEVEL and redacts sensitive request fields", () => {
    process.env.LOG_LEVEL = "debug";
    const options = getLoggerOptions() as {
      level: string;
      redact: { paths: string[]; remove: boolean };
      serializers: {
        req: (request: {
          hostname: string;
          id: string;
          ip: string;
          method: string;
          url: string;
        }) => Record<string, unknown>;
        res: (reply: { statusCode: number }) => Record<string, unknown>;
      };
    };

    expect(options.level).toBe("debug");
    expect(options.redact.paths).toContain("req.headers.authorization");
    expect(options.redact.paths).toContain("body");
    expect(options.redact.remove).toBe(true);
    expect(
      options.serializers.req({
        hostname: "telemetry.kodus.io",
        id: "req-1",
        ip: "203.0.113.10",
        method: "POST",
        url: "/v1/heartbeat",
      }),
    ).toEqual({
      hostname: "telemetry.kodus.io",
      id: "req-1",
      method: "POST",
      url: "/v1/heartbeat",
    });
    expect(options.serializers.res({ statusCode: 204 })).toEqual({ statusCode: 204 });
  });
});
