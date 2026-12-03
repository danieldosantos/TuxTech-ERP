-- M04: registros segregados por empresa, vínculos únicos e consultas comerciais.
BEGIN;
CREATE UNIQUE INDEX IF NOT EXISTS tx11_crm_quote_unique ON tx11_records(company_id,(data->>'quote_id')) WHERE type='crm_opportunity' AND data->>'quote_id' IS NOT NULL;
CREATE INDEX IF NOT EXISTS tx11_crm_filter ON tx11_records(company_id,(data->>'owner_id'),(data->>'stage'),created_at) WHERE type='crm_opportunity';
CREATE INDEX IF NOT EXISTS tx11_crm_customer_documents ON tx11_records(company_id,(data->>'customer_id'),created_at) WHERE type IN ('crm_opportunity','quote','order','sale');
CREATE UNIQUE INDEX IF NOT EXISTS tx11_commission_source_unique ON tx11_records(company_id,(data->>'source_type'),(data->>'source_id')) WHERE type='commission';
CREATE UNIQUE INDEX IF NOT EXISTS tx11_commission_due_unique ON tx11_records(company_id,(data->>'commission_id'),(data->>'sequence')) WHERE type='commission_due';
CREATE INDEX IF NOT EXISTS tx11_commission_due_date ON tx11_records(company_id,(data->>'due_date'),id) WHERE type='commission_due';
COMMIT;
