import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../../src/server";

describe("GET /health", () => {
  const originalGitSha = process.env.GIT_SHA;

  afterEach(() => {
    process.env.GIT_SHA = originalGitSha;
  });

  it("returns ok and the configured version without requiring the database", async () => {
    process.env.GIT_SHA = "abc123";
    const app = await buildServer({
      enableStatsInterval: false,
      logger: false,
    });

    const response = await app.inject({
      method: "GET",
      url: "/health",
    });

    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      ok: true,
      version: "abc123",
    });
  });
});
