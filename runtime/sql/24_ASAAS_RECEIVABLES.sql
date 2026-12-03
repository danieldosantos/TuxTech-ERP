BEGIN;
SELECT pg_advisory_xact_lock(81111001);
-- Sandbox receivables: opt-in, explicit ledger mapping and durable external intent.
ALTER TABLE tx11_asaas_connections ADD COLUMN IF NOT EXISTS receivables_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE tx11_asaas_connections ADD COLUMN IF NOT EXISTS bank_account_id bigint;
ALTER TABLE tx11_asaas_connections ADD COLUMN IF NOT EXISTS income_category_id bigint;
ALTER TABLE tx11_asaas_connections ADD COLUMN IF NOT EXISTS fee_category_id bigint;
CREATE TABLE IF NOT EXISTS tx11_asaas_customers (
 id bigserial PRIMARY KEY, company_id bigint NOT NULL, connection_id bigint NOT NULL,
 customer_id bigint NOT NULL, external_reference text NOT NULL UNIQUE,
 payload jsonb NOT NULL, external_id text,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sending','uncertain','linked','failed')),
 error_code text, updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(company_id,connection_id) REFERENCES tx11_asaas_connections(company_id,id),
 UNIQUE(company_id,id), UNIQUE(connection_id,customer_id), UNIQUE(connection_id,external_id)
);
CREATE TABLE IF NOT EXISTS tx11_asaas_charges (
 id bigserial PRIMARY KEY, company_id bigint NOT NULL, connection_id bigint NOT NULL,
 customer_link_id bigint NOT NULL, source_type text NOT NULL CHECK(source_type IN ('sale','order')),
 source_id bigint NOT NULL, due_sequence integer NOT NULL CHECK(due_sequence>0),
 amount numeric(18,2) NOT NULL CHECK(amount>0), due_date date NOT NULL,
 billing_type text NOT NULL CHECK(billing_type IN ('PIX','BOLETO')),
 external_reference text NOT NULL UNIQUE, external_id text,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sending','uncertain','issued','settled','review','failed')),
 provider_status text, provider_net numeric(18,2), payment_id bigint,
 bank_account_id bigint NOT NULL, income_category_id bigint NOT NULL, fee_category_id bigint NOT NULL,
 invoice_url text, bank_slip_url text, payment_code text, qr_image text,
 error_code text, send_started boolean NOT NULL DEFAULT false, run_token uuid, lease_until timestamptz, next_check timestamptz NOT NULL DEFAULT now(),
 requested_by bigint NOT NULL REFERENCES tx11_users(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(company_id,connection_id) REFERENCES tx11_asaas_connections(company_id,id),
 FOREIGN KEY(company_id,customer_link_id) REFERENCES tx11_asaas_customers(company_id,id),
 FOREIGN KEY(company_id,bank_account_id) REFERENCES tx11_bank_accounts(company_id,id),
 FOREIGN KEY(company_id,income_category_id) REFERENCES tx11_finance_categories(company_id,id),
 FOREIGN KEY(company_id,fee_category_id) REFERENCES tx11_finance_categories(company_id,id),
 UNIQUE(connection_id,source_type,source_id,due_sequence), UNIQUE(connection_id,external_id),
 UNIQUE(company_id,source_type,source_id,due_sequence), UNIQUE(company_id,id)
);
ALTER TABLE tx11_asaas_events ADD COLUMN IF NOT EXISTS reconciled_at timestamptz;
CREATE INDEX IF NOT EXISTS tx11_asaas_charge_queue ON tx11_asaas_charges(next_check,lease_until);
CREATE INDEX IF NOT EXISTS tx11_asaas_charge_company ON tx11_asaas_charges(company_id,id DESC);
CREATE INDEX IF NOT EXISTS tx11_asaas_event_payment ON tx11_asaas_events(connection_id,(payload#>>'{payment,id}')) WHERE reconciled_at IS NULL;

COMMIT;
