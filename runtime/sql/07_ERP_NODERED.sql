-- V11: esquema independente, sem PHP/Laravel. Não altera tabelas antigas.
BEGIN;
SELECT pg_advisory_xact_lock(81111001);
CREATE TABLE IF NOT EXISTS tx11_users (
 id bigserial PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE,
 password_hash text NOT NULL, verified_at timestamptz, active_company_id bigint,
 two_factor_secret text, two_factor_confirmed boolean NOT NULL DEFAULT false,
 recovery_codes jsonb NOT NULL DEFAULT '[]', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tx11_companies (
 id bigserial PRIMARY KEY, data jsonb NOT NULL CHECK(jsonb_typeof(data)='object'),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tx11_memberships (
 company_id bigint REFERENCES tx11_companies(id), user_id bigint REFERENCES tx11_users(id),
 roles jsonb NOT NULL CHECK(jsonb_typeof(roles)='array'), active boolean NOT NULL DEFAULT true,
 PRIMARY KEY(company_id,user_id)
);
CREATE TABLE IF NOT EXISTS tx11_sessions (
 token_hash text PRIMARY KEY, user_id bigint REFERENCES tx11_users(id) ON DELETE CASCADE,
 csrf text NOT NULL, data jsonb NOT NULL DEFAULT '{}', expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tx11_sessions_expiry ON tx11_sessions(expires_at);
-- Composições, versões e históricos são documentos JSONB, separados por empresa/tipo.
CREATE TABLE IF NOT EXISTS tx11_records (
 id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES tx11_companies(id),
 type text NOT NULL, data jsonb NOT NULL CHECK(jsonb_typeof(data)='object'),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tx11_records_company_type ON tx11_records(company_id,type,id);
CREATE INDEX IF NOT EXISTS tx11_records_data ON tx11_records USING gin(data);
CREATE UNIQUE INDEX IF NOT EXISTS tx11_recipe_unique ON tx11_records(company_id,(data->>'product_id'),(data->>'version')) WHERE type='recipe';
CREATE UNIQUE INDEX IF NOT EXISTS tx11_order_quote_unique ON tx11_records(company_id,(data->>'quote_id')) WHERE type='order';
CREATE UNIQUE INDEX IF NOT EXISTS tx11_stock_reversal_unique ON tx11_records(company_id,(data->>'reversal_of')) WHERE type='movement' AND data->>'reversal_of' IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS tx11_quote_version_unique ON tx11_records(company_id,(data->>'quote_id'),(data->>'version')) WHERE type='quote_version';
CREATE TABLE IF NOT EXISTS tx11_commands (
 company_id bigint REFERENCES tx11_companies(id), request_id uuid NOT NULL, request_hash text NOT NULL,
 response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(company_id,request_id)
);
CREATE TABLE IF NOT EXISTS tx11_tokens (
 token_hash text PRIMARY KEY, kind text NOT NULL, company_id bigint REFERENCES tx11_companies(id),
 user_id bigint REFERENCES tx11_users(id) ON DELETE CASCADE, target_id bigint,
 data jsonb NOT NULL DEFAULT '{}', expires_at timestamptz NOT NULL, revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tx11_tokens_target ON tx11_tokens(kind,company_id,target_id);
CREATE TABLE IF NOT EXISTS tx11_files (
 id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES tx11_companies(id),
 filename text NOT NULL, mime text NOT NULL, sha256 text NOT NULL,
 content bytea NOT NULL CHECK(octet_length(content)<=20971520), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tx11_whatsapp_instances (
 instance_name varchar(160) PRIMARY KEY, company_id bigint NOT NULL REFERENCES tx11_companies(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tx11_passkeys (
 id text PRIMARY KEY, user_id bigint NOT NULL REFERENCES tx11_users(id) ON DELETE CASCADE,
 name text NOT NULL, public_key text NOT NULL, counter bigint NOT NULL DEFAULT 0,
 transports jsonb NOT NULL DEFAULT '[]', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tx11_rate_limits (
 key text PRIMARY KEY, attempts integer NOT NULL, reset_at timestamptz NOT NULL
);
COMMIT;
