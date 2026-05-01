# Operations

## Deploy

Push to `main`. GitHub Actions runs lint, typecheck, tests, and production migrations when
`migrations/**` changes. Railway then builds the Dockerfile and deploys the service.

Healthcheck:

```sh
curl -fsS https://telemetry.kodus.io/health
```

Smoke test:

```sh
pnpm send-test-heartbeat https://telemetry.kodus.io
```

## Rollback

In Railway, open the service, go to Deployments, select a previous SHA, and click `Redeploy`.
Schema migrations are forward-only in v1; add a corrective migration if a schema change must be
reverted.

## Logs

Railway captures JSON stdout. Look for:

- `request_completed` with `request_id`, `latency_ms`, `status`, `route`, and optional
  `instance_id`.
- `heartbeat_stats` once per minute with `accepted_1m` and `rejected_1m`.
- `heartbeat_persist_failed` for database write failures.

## SQL

Active instances in the last 7 days:

```sql
SELECT COUNT(*) AS active_instances
FROM telemetry_instances
WHERE last_seen_at >= now() - interval '7 days';
```

Version distribution in the last 14 days:

```sql
SELECT payload->'kodus'->>'version' AS version, COUNT(DISTINCT instance_id) AS instances
FROM telemetry_heartbeats
WHERE day >= current_date - interval '14 days'
GROUP BY version
ORDER BY instances DESC, version;
```

Total PRs reviewed across the fleet in the last 7 days:

```sql
SELECT COALESCE(SUM((payload->'usage_7d'->>'prs_reviewed')::integer), 0) AS prs_reviewed
FROM telemetry_heartbeats
WHERE day >= current_date - interval '7 days';
```

BYOK provider distribution:

```sql
SELECT provider, COUNT(DISTINCT instance_id) AS instances
FROM telemetry_heartbeats
CROSS JOIN LATERAL jsonb_array_elements_text(payload->'config'->'providers_in_use') AS provider
WHERE payload->'config'->>'byok_configured' = 'true'
  AND day >= current_date - interval '30 days'
GROUP BY provider
ORDER BY instances DESC, provider;
```

New instances per week, last 12 weeks:

```sql
SELECT date_trunc('week', first_seen_at)::date AS week, COUNT(*) AS new_instances
FROM telemetry_instances
WHERE first_seen_at >= date_trunc('week', current_date) - interval '11 weeks'
GROUP BY week
ORDER BY week;
```
