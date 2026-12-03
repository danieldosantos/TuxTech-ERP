BEGIN;
CREATE UNIQUE INDEX IF NOT EXISTS tx11_financial_return_reference ON tx11_records(company_id,(data->>'source_type'),(data->>'source_id'),(data->>'origin_reference')) WHERE type='financial_return' AND data->>'reversed'='false';
CREATE INDEX IF NOT EXISTS tx11_settlement_source ON tx11_records(company_id,(data->>'source_type'),(data->>'source_id'),(data->>'sequence')) WHERE type='financial_settlement';
CREATE UNIQUE INDEX IF NOT EXISTS tx11_settlement_reversal ON tx11_records(company_id,(data->>'reversal_of')) WHERE type='financial_settlement' AND data->>'reversal_of' IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS tx11_credit_reversal ON tx11_records(company_id,(data->>'reversal_of')) WHERE type='credit_event' AND data->>'reversal_of' IS NOT NULL;
CREATE OR REPLACE VIEW tx11_finance_dues AS
 WITH documents AS (
 SELECT r.company_id,r.type,r.id,r.data,
 CASE WHEN r.type='purchase' THEN 'pagar' ELSE 'receber' END direction,
 CASE WHEN r.type='purchase' THEN 'compras' ELSE 'vendas' END access_group,
 CASE WHEN r.type='purchase' THEN 'purchase_payment' ELSE 'finance_payment' END payment_type,
 CASE WHEN r.type='purchase' THEN coalesce(r.data->'payable_plan',jsonb_build_array(jsonb_build_object('sequence',1,'amount',round((r.data->>'total')::numeric,2),'due_date',r.data->>'payment_due_date')))
 ELSE coalesce(r.data#>'{payment_plan,dues}',jsonb_build_array(jsonb_build_object('sequence',1,'amount',coalesce(r.data->>'amount',r.data#>>'{snapshot,sale_total}'),'due_date',r.data->>'payment_due_date'))) END schedule
 FROM tx11_records r WHERE r.type IN ('sale','order','purchase') AND coalesce(r.data->>'status','') NOT IN ('cancelado','cancelada')
 AND (r.type<>'purchase' OR r.data->>'status'<>'rascunho')
 ), parts AS (
 SELECT d.*,part.value due FROM documents d CROSS JOIN LATERAL jsonb_array_elements(d.schedule) part
 ), balances AS (
 SELECT d.company_id,d.type source_type,d.id source_id,d.type||':'||d.id||':'||(d.due->>'sequence') source_key,
 d.data->>'number' number,coalesce(d.data->>'customer',d.data->>'supplier_name') party_name,d.data->>'title' title,
 d.direction,d.access_group,(d.due->>'due_date')::date due_date,(d.due->>'amount')::numeric amount,
 coalesce((SELECT sum((p.data->>'amount')::numeric) FROM tx11_records p WHERE p.company_id=d.company_id AND p.type=d.payment_type AND
 CASE WHEN d.type='purchase' THEN p.data->>'purchase_id'=d.id::text ELSE p.data->>'source_type'=d.type AND p.data->>'source_id'=d.id::text END
 AND coalesce(p.data->>'due_sequence','1')=d.due->>'sequence'),0)+coalesce((SELECT sum((a.data->>'amount')::numeric) FROM tx11_records a WHERE a.company_id=d.company_id AND a.type='financial_settlement' AND a.data->>'source_type'=d.type AND a.data->>'source_id'=d.id::text AND a.data->>'sequence'=d.due->>'sequence'),0) paid,
 CASE WHEN d.type='purchase' THEN '/compras/' WHEN d.type='sale' THEN '/vendas/' ELSE '/os/' END||d.id href
 FROM parts d
 UNION ALL
 SELECT r.company_id,'contract',r.id,'contract:'||r.id,r.data->>'contract_number',r.data->>'party_name',NULL,
 r.data->>'direction',CASE WHEN r.data->>'direction'='pagar' THEN 'compras' ELSE 'vendas' END,(r.data->>'due_date')::date,
 (r.data->>'amount')::numeric,coalesce((r.data->>'paid')::numeric,0),'/contratos/'||(r.data->>'contract_id') FROM tx11_records r
 WHERE r.type='service_due' AND r.data->>'status'<>'cancelado'
 UNION ALL
 SELECT t.company_id,'title',t.id,'title:'||t.id,'AV-'||t.id,NULL,t.description,t.direction,'financeiro',t.due_date,t.amount,
 coalesce((SELECT sum((p.data->>'amount')::numeric) FROM tx11_records p WHERE p.company_id=t.company_id AND p.type='manual_payment' AND p.data->>'title_id'=t.id::text),0),'/financeiro/gestao'
 FROM tx11_finance_titles t WHERE NOT t.cancelled
 ) SELECT b.*,b.amount-b.paid balance,CASE WHEN b.paid>=b.amount THEN 'pago' WHEN b.due_date<(now() AT TIME ZONE 'America/Sao_Paulo')::date THEN 'vencido' WHEN b.paid>0 THEN 'parcial' ELSE 'pendente' END status FROM balances b;
COMMIT;
