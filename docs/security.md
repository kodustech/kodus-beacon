# Security

## Model

The endpoint is anonymous by design. It does not authenticate, sign, or identify customers. The only
stored source-network signal is `sha256(ip + daily_salt)`, where `daily_salt` is derived from
`SALT_SECRET` and the UTC day. Raw IP addresses are not persisted and must not appear in logs.

## Threats

Spoofed heartbeats: anyone can send syntactically valid payloads and pollute aggregate counts. This
is acceptable for v1 because telemetry is used for directional product planning, not billing,
security decisions, or customer-visible reporting. Damage is bounded by strict schema validation,
the 5 KB body cap, app-level rate limiting, and the Cloudflare WAF rule.

Replay: a valid payload can be replayed. Replays for the same instance and UTC day overwrite the
same row and do not increment `total_heartbeats`. Replays outside the timestamp window are rejected.

Flooding: a sender can attempt high-volume writes. Cloudflare blocks at 200 requests per 5 minutes
per source IP for `/v1/heartbeat`, and Fastify enforces 60 requests per minute per IP. Railway and
Neon resource limits provide an additional hard cost boundary.

Payload leakage: the app never logs request bodies. Error responses are generic and do not echo
payloads.

Database misuse: runtime uses `telemetry_writer`, which has only the minimum DML privileges needed
for heartbeat writes. DDL runs only with `telemetry_admin` from migrations.

## Rotation

`SALT_SECRET` is not scheduled for rotation. If compromised, rotate it in Railway. Rotation does not
lose telemetry rows, but same-day abuse grouping will no longer match hashes created with the old
secret.
