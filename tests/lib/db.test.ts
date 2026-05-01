import { beforeEach, describe, expect, it, vi } from "vitest";

const pgMocks = vi.hoisted(() => ({
  connect: vi.fn(),
  end: vi.fn(),
  instances: [] as Array<{ config: Record<string, unknown> }>,
}));

vi.mock("pg", () => ({
  Pool: vi.fn().mockImplementation((config: Record<string, unknown>) => {
    pgMocks.instances.push({ config });
    return {
      connect: pgMocks.connect,
      end: pgMocks.end,
    };
  }),
}));

async function importDb() {
  vi.resetModules();
  return import("../../src/lib/db");
}

describe("db", () => {
  beforeEach(() => {
    pgMocks.connect.mockReset();
    pgMocks.end.mockReset();
    pgMocks.instances.length = 0;
    process.env.DATABASE_URL = "";
  });

  it("requires DATABASE_URL", async () => {
    const { getPool } = await importDb();

    expect(() => getPool()).toThrow("DATABASE_URL is required");
  });

  it("creates one shared pool with the expected settings", async () => {
    process.env.DATABASE_URL = "postgres://writer@example.com/db";
    const { getPool } = await importDb();

    expect(getPool()).toBe(getPool());
    expect(pgMocks.instances).toHaveLength(1);
    expect(pgMocks.instances[0]?.config).toMatchObject({
      connectionString: "postgres://writer@example.com/db",
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      max: 5,
    });
  });

  it("commits and releases successful transactions", async () => {
    process.env.DATABASE_URL = "postgres://writer@example.com/db";
    const client = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
      release: vi.fn(),
    };
    pgMocks.connect.mockResolvedValue(client);
    const { withTx } = await importDb();

    await expect(
      withTx(async (tx) => {
        await tx.query("SELECT 1");
        return "ok";
      }),
    ).resolves.toBe("ok");

    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual(["BEGIN", "SELECT 1", "COMMIT"]);
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("rolls back and releases failed transactions", async () => {
    process.env.DATABASE_URL = "postgres://writer@example.com/db";
    const client = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
      release: vi.fn(),
    };
    pgMocks.connect.mockResolvedValue(client);
    const { withTx } = await importDb();

    await expect(
      withTx(async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual(["BEGIN", "ROLLBACK"]);
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("closes and clears the shared pool", async () => {
    process.env.DATABASE_URL = "postgres://writer@example.com/db";
    const { closePool, getPool } = await importDb();

    getPool();
    await closePool();
    getPool();

    expect(pgMocks.end).toHaveBeenCalledOnce();
    expect(pgMocks.instances).toHaveLength(2);
  });
});
