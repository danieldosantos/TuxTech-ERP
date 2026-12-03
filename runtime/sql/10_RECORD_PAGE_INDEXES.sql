-- Índices das relações usadas nas listagens; não altera registros ou totais.
BEGIN;
SELECT pg_advisory_xact_lock(81111001);
CREATE INDEX IF NOT EXISTS tx11_records_order_lookup ON tx11_records(company_id,type,(data->>'order_id'),id DESC) WHERE type IN ('plan','dispatch');
CREATE INDEX IF NOT EXISTS tx11_records_month_lookup ON tx11_records(company_id,type,(data->>'month'),id DESC) WHERE type='despesas';
CREATE INDEX IF NOT EXISTS tx11_records_stock_lookup ON tx11_records(company_id,type,(data->>'material_id'),id DESC) WHERE type IN ('movement','reservation');
COMMIT;
