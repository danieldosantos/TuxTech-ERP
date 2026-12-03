CREATE TABLE IF NOT EXISTS tx11_runtime_releases (
 manifest_hash text PRIMARY KEY, version text NOT NULL, installed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tx11_api_credentials (
 id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES tx11_companies(id),
 user_id bigint NOT NULL REFERENCES tx11_users(id), name text NOT NULL,
 token_hash text NOT NULL UNIQUE, scopes jsonb NOT NULL,
 expires_at timestamptz NOT NULL, revoked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tx11_api_commands (
 company_id bigint NOT NULL REFERENCES tx11_companies(id), credential_id bigint NOT NULL REFERENCES tx11_api_credentials(id),
 command_id text NOT NULL, request_hash text NOT NULL, response jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(company_id,credential_id,command_id)
);
CREATE INDEX IF NOT EXISTS tx11_records_company_type_id ON tx11_records(company_id,type,id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS tx11_integration_event_unique ON tx11_records(company_id,(data->>'credential_id'),(data->>'event_id')) WHERE type='integration_event';
