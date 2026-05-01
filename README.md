# Kodus Beacon

Public HTTPS receiver for anonymous daily heartbeats from self-hosted Kodus instances.

## Quickstart

Prerequisites: Node 20, pnpm 9+, a Railway account, a Neon account, and Cloudflare DNS for `kodus.io`.

```sh
pnpm install
cp .env.example .env
openssl rand -hex 32
```

Put the generated secret in `SALT_SECRET`.

## Neon

Create a Neon project named `kodus-beacon` in `aws-us-east-1`. Use one production branch
(`main`) and one development branch (`dev`).

In the Neon Console:

- Create database `kodus_telemetry`.
- Create role `telemetry_admin` and make it the owner of `kodus_telemetry`.
- Create role `telemetry_writer`.
- Copy the `telemetry_admin` connection string as `ADMIN_DATABASE_URL`.
- Copy the `telemetry_writer` connection string as `DATABASE_URL`.

Run migrations with the admin connection:

```sh
ADMIN_DATABASE_URL='postgres://telemetry_admin:...@ep-xxx.us-east-1.aws.neon.tech/kodus_telemetry?sslmode=require' pnpm migrate
```

Then grant the runtime role:

```sh
psql "$ADMIN_DATABASE_URL" <<'SQL'
GRANT USAGE ON SCHEMA public TO telemetry_writer;
GRANT INSERT, UPDATE, SELECT ON telemetry_instances TO telemetry_writer;
GRANT INSERT, UPDATE, SELECT ON telemetry_heartbeats TO telemetry_writer;
GRANT USAGE, SELECT ON SEQUENCE telemetry_heartbeats_id_seq TO telemetry_writer;
SQL
```

`telemetry_writer` has no DDL permissions; it cannot drop or alter telemetry tables.

## Railway

Create a Railway service from this GitHub repo, branch `main`.

Service settings:

- Region: `us-east`
- Builder: Dockerfile
- Public networking: enabled, port `8080`
- Healthcheck path: `/health`
- Auto-deploy: enabled after CI

Set runtime variables in Railway:

```sh
DATABASE_URL=postgres://telemetry_writer:...@ep-xxx.us-east-1.aws.neon.tech/kodus_telemetry?sslmode=require
SALT_SECRET=<openssl rand -hex 32 output>
LOG_LEVEL=info
NODE_ENV=production
PORT=8080
GIT_SHA=<Railway build/source SHA if configured>
```

Set `ADMIN_DATABASE_URL` only as a GitHub Actions secret for production migrations.

## Cloudflare

Configure Cloudflare in v1:

- DNS: `telemetry.kodus.io` CNAME to the Railway hostname, proxied.
- WAF rate limit: `200` requests per `5 minutes` per source IP on `/v1/heartbeat`; block for `1 hour`.
- Always Use HTTPS: on.
- Minimum TLS: `1.2`.

## Local Development

Point `.env` at the Neon `dev` branch.

```sh
pnpm dev
pnpm test
pnpm dev:db:reset
```

Send a deployed smoke-test heartbeat:

```sh
pnpm send-test-heartbeat https://telemetry.kodus.io
```

Runtime logs are JSON lines on stdout. Railway captures them automatically. Later log forwarding to
Grafana Loki, Datadog, or Better Stack can be configured from Railway log drains without application
changes.
