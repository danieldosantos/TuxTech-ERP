BEGIN;
SELECT pg_advisory_xact_lock(81111001);
CREATE TABLE IF NOT EXISTS tx11_wa_outbox (
 id bigserial PRIMARY KEY,
 company_id bigint NOT NULL REFERENCES tx11_companies(id),
 request_id uuid NOT NULL,
 request_hash text NOT NULL,
 conversation_id bigint NOT NULL REFERENCES tx_wa_conversations(id),
 instance_name varchar(160) NOT NULL REFERENCES tx11_whatsapp_instances(instance_name),
 status text NOT NULL CHECK(status IN ('enviando','incerto','enviado','confirmado_enviado','confirmado_nao_enviado')),
 summary text NOT NULL, actor text NOT NULL,
 resolution text, resolved_by bigint REFERENCES tx11_users(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(company_id,request_id)
);
CREATE INDEX IF NOT EXISTS tx11_wa_outbox_history ON tx11_wa_outbox(company_id,id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS tx11_wa_outbox_unresolved ON tx11_wa_outbox(company_id,request_hash) WHERE status IN ('enviando','incerto');
CREATE UNIQUE INDEX IF NOT EXISTS tx11_purchase_payment_reversal ON tx11_records(company_id,(data->>'reversal_id')) WHERE type='purchase_payment' AND data->>'reversal_id' IS NOT NULL;
COMMIT;
