# API

## `POST /v1/heartbeat`

Receives one anonymous heartbeat from a self-hosted Kodus instance. Payloads must be JSON and no
larger than 5 KB.

Required headers:

```http
Content-Type: application/json
User-Agent: kodus-self-hosted/<version>
```

Request body:

```json
{
  "schema_version": 1,
  "instance_id": "0188f5c5-5b8f-4f45-92d4-b20c25df0b5a",
  "sent_at": "2026-05-01T12:00:00.000Z",
  "kodus": {
    "version": "0.4.15",
    "edition": "community",
    "deployment": "docker-compose",
    "uptime_hours": 24
  },
  "runtime": {
    "node_version": "v20.11.1",
    "os": "linux",
    "arch": "x64",
    "cpu_count": 4,
    "db_type": "postgres",
    "db_version": "16.2"
  },
  "usage_7d": {
    "active_users": 8,
    "organizations": 2,
    "teams": 4,
    "repos_connected": 12,
    "prs_reviewed": 42,
    "suggestions_generated": 100,
    "suggestions_applied": 67
  },
  "config": {
    "providers_in_use": ["openai", "anthropic"],
    "byok_configured": true,
    "kody_rules_enabled": true,
    "agent_review_repos_pct": 80,
    "integrations": ["github", "slack"]
  }
}
```

Validation rules:

- `schema_version` must be `1`.
- `instance_id` must be UUID v4.
- `sent_at` must be ISO-8601 UTC and within 48 hours in the past or 1 hour in the future.
- `kodus.version` must be semver.
- All usage counters are integers `>= 0`.
- `runtime.cpu_count` is an integer `>= 1`.
- `config.agent_review_repos_pct` is `0..100`.
- Extra fields are rejected in v1.

Responses:

| Status | Meaning |
| --- | --- |
| 204 | Accepted and persisted. Empty body. |
| 400 | Invalid JSON, schema validation failure, or invalid timestamp. |
| 413 | Body larger than 5 KB. |
| 415 | Content-Type is not `application/json`. |
| 429 | App-level rate limit exceeded. |
| 500 | Unexpected server error. |

Idempotency: one row is stored for each `(instance_id, UTC day)`. Re-sending a heartbeat for the
same instance and day overwrites the heartbeat row and does not increment `total_heartbeats`.

## `GET /health`

Returns synchronously without a database call:

```json
{
  "ok": true,
  "version": "<git-sha-or-dev>"
}
```
