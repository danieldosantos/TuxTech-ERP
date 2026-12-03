BEGIN;
SELECT pg_advisory_xact_lock(81111001);
ALTER TABLE tx11_asaas_charges DROP CONSTRAINT IF EXISTS tx11_asaas_charges_state_check;
ALTER TABLE tx11_asaas_charges ADD CONSTRAINT tx11_asaas_charges_state_check CHECK(state IN ('queued','sending','uncertain','issued','settled','review','failed','cancelled','refunded','partially_refunded','released'));
ALTER TABLE tx11_asaas_charges ADD COLUMN IF NOT EXISTS lifecycle_revision integer NOT NULL DEFAULT 0;
ALTER TABLE tx11_asaas_charges ADD COLUMN IF NOT EXISTS refunded_total numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE tx11_asaas_charges ADD COLUMN IF NOT EXISTS provider_refunds jsonb NOT NULL DEFAULT '[]';
-- Completed attempts remain historical. Only one live intent may occupy a due.
DO $$ DECLARE item record; BEGIN
 FOR item IN SELECT conname FROM pg_constraint WHERE conrelid='tx11_asaas_charges'::regclass AND contype='u' AND pg_get_constraintdef(oid) LIKE '%source_type, source_id, due_sequence%'
 LOOP EXECUTE format('ALTER TABLE tx11_asaas_charges DROP CONSTRAINT %I',item.conname); END LOOP;
END $$;
DROP INDEX IF EXISTS tx11_asaas_one_live_charge;
CREATE UNIQUE INDEX tx11_asaas_one_live_charge ON tx11_asaas_charges(company_id,source_type,source_id,due_sequence)
 WHERE state IN ('queued','sending','uncertain','issued');
CREATE TABLE IF NOT EXISTS tx11_asaas_operations (
 id bigserial PRIMARY KEY, company_id bigint NOT NULL, charge_id bigint NOT NULL,
 kind text NOT NULL CHECK(kind IN ('cancel','refund','adopt_refund','recover')),
 amount numeric(18,2) NOT NULL DEFAULT 0 CHECK(amount>=0),
 disposition text NOT NULL CHECK(disposition IN ('reopen','abatement')),
 marker text NOT NULL UNIQUE, refund_key text, target_id text,
 provider_ack boolean NOT NULL DEFAULT false, snapshot jsonb,
 reason text NOT NULL, requested_by bigint NOT NULL REFERENCES tx11_users(id),
 approved_by bigint REFERENCES tx11_users(id), decision_reason text,
 status text NOT NULL CHECK(status IN ('awaiting_approval','queued','sending','uncertain','confirmed','rejected','failed','review')),
 send_started boolean NOT NULL DEFAULT false, result_code text, confirmed_day date,
 run_token uuid, lease_until timestamptz, next_check timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(company_id,charge_id) REFERENCES tx11_asaas_charges(company_id,id), UNIQUE(company_id,id),
 CHECK(approved_by IS NULL OR approved_by<>requested_by)
);
CREATE UNIQUE INDEX IF NOT EXISTS tx11_asaas_one_live_operation ON tx11_asaas_operations(charge_id)
 WHERE status IN ('awaiting_approval','queued','sending','uncertain','review');
CREATE TABLE IF NOT EXISTS tx11_asaas_refund_effects (
 id bigserial PRIMARY KEY, company_id bigint NOT NULL, charge_id bigint NOT NULL,
 operation_id bigint NOT NULL, refund_key text NOT NULL, amount numeric(18,2) NOT NULL CHECK(amount>0),
 payment_id bigint NOT NULL, settlement_id bigint, return_id bigint,
 posted_date date NOT NULL, receipt_url text, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(company_id,charge_id) REFERENCES tx11_asaas_charges(company_id,id),
 FOREIGN KEY(company_id,operation_id) REFERENCES tx11_asaas_operations(company_id,id),
 UNIQUE(charge_id,refund_key), UNIQUE(operation_id)
);
CREATE INDEX IF NOT EXISTS tx11_asaas_operations_company ON tx11_asaas_operations(company_id,id DESC);
CREATE INDEX IF NOT EXISTS tx11_asaas_operations_queue ON tx11_asaas_operations(next_check,lease_until);
COMMIT;
