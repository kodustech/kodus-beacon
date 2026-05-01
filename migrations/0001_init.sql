CREATE TABLE telemetry_instances (
  instance_id       UUID PRIMARY KEY,
  first_seen_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_version      TEXT NOT NULL,
  last_edition      TEXT NOT NULL,
  last_deployment   TEXT NOT NULL,
  total_heartbeats  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE telemetry_heartbeats (
  id              BIGSERIAL PRIMARY KEY,
  instance_id     UUID NOT NULL REFERENCES telemetry_instances(instance_id),
  day             DATE NOT NULL,
  schema_version  INTEGER NOT NULL,
  payload         JSONB NOT NULL,
  received_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  source_ip_hash  TEXT,
  CONSTRAINT telemetry_heartbeats_unique_per_day UNIQUE (instance_id, day)
);

CREATE INDEX telemetry_heartbeats_received_at_idx ON telemetry_heartbeats (received_at DESC);
CREATE INDEX telemetry_heartbeats_day_idx        ON telemetry_heartbeats (day DESC);
CREATE INDEX telemetry_heartbeats_payload_gin    ON telemetry_heartbeats USING GIN (payload);
CREATE INDEX telemetry_instances_last_seen_idx   ON telemetry_instances (last_seen_at DESC);
