import type { FastifyInstance } from "fastify";

export async function registerHealthRoute(app: FastifyInstance): Promise<void> {
  app.get(
    "/health",
    {
      config: {
        rateLimit: false,
      },
    },
    async () => ({
      ok: true,
      version: process.env.GIT_SHA || process.env.RAILWAY_GIT_COMMIT_SHA || "dev",
    }),
  );
}
