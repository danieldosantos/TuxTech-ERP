-- First Asaas release: read-only account verification and durable event reception.
-- No external payment creation or financial posting is enabled by this schema.
CREATE TABLE IF NOT EXISTS tx11_asaas_connections (
 id bigserial PRIMARY KEY,
 company_id bigint NOT NULL REFERENCES tx11_companies(id),
 environment text NOT NULL CHECK(environment IN ('sandbox','production')),
 name text NOT NULL,
 expected_document text NOT NULL CHECK(expected_document ~ '^([0-9]{11}|[0-9]{14})$'),
 api_key_cipher text NOT NULL,
 webhook_token_hash text NOT NULL,
 webhook_id uuid NOT NULL UNIQUE,
 revision integer NOT NULL DEFAULT 1 CHECK(revision > 0),
 status text NOT NULL DEFAULT 'configured' CHECK(status IN ('configured','verified','error','paused')),
 verified_at timestamptz,
 account_name text,
 last_error text,
 created_by bigint NOT NULL REFERENCES tx11_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(company_id,environment), UNIQUE(company_id,id)
);
CREATE TABLE IF NOT EXISTS tx11_asaas_jobs (
 id bigserial PRIMARY KEY,
 company_id bigint NOT NULL,
 connection_id bigint NOT NULL,
 credential_revision integer NOT NULL,
 kind text NOT NULL CHECK(kind = 'verify_account'),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','done','failed','cancelled')),
 attempts integer NOT NULL DEFAULT 0,
 run_token uuid,
 available_at timestamptz NOT NULL DEFAULT now(),
 lease_until timestamptz,
 result_code text,
 requested_by bigint NOT NULL REFERENCES tx11_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(company_id,connection_id) REFERENCES tx11_asaas_connections(company_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS tx11_asaas_one_active_job
 ON tx11_asaas_jobs(connection_id,credential_revision,kind) WHERE status IN ('pending','running');
CREATE INDEX IF NOT EXISTS tx11_asaas_jobs_queue ON tx11_asaas_jobs(status,available_at);
CREATE INDEX IF NOT EXISTS tx11_asaas_jobs_company ON tx11_asaas_jobs(company_id,id DESC);
CREATE TABLE IF NOT EXISTS tx11_asaas_events (
 id bigserial PRIMARY KEY,
 company_id bigint NOT NULL,
 connection_id bigint NOT NULL,
 event_id text NOT NULL,
 event_type text NOT NULL,
 payload jsonb NOT NULL,
 payload_hash text NOT NULL,
 status text NOT NULL DEFAULT 'received_for_review' CHECK(status = 'received_for_review'),
 received_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(company_id,connection_id) REFERENCES tx11_asaas_connections(company_id,id),
 UNIQUE(connection_id,event_id)
);
CREATE INDEX IF NOT EXISTS tx11_asaas_events_company ON tx11_asaas_events(company_id,id DESC);
