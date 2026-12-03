BEGIN;
SELECT pg_advisory_xact_lock(81111001);
CREATE TABLE IF NOT EXISTS tx11_bank_accounts (
 id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES tx11_companies(id),
 name text NOT NULL, kind text NOT NULL CHECK(kind IN ('banco','caixa')),
 active boolean NOT NULL DEFAULT true, UNIQUE(company_id,id), UNIQUE(company_id,name)
);
CREATE TABLE IF NOT EXISTS tx11_finance_categories (
 id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES tx11_companies(id),
 name text NOT NULL, direction text NOT NULL CHECK(direction IN ('receber','pagar')),
 UNIQUE(company_id,id), UNIQUE(company_id,name,direction)
);
CREATE TABLE IF NOT EXISTS tx11_finance_titles (
 id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES tx11_companies(id),
 description text NOT NULL, direction text NOT NULL CHECK(direction IN ('receber','pagar')),
 amount numeric(18,2) NOT NULL CHECK(amount>0), competence date NOT NULL, due_date date NOT NULL,
 category_id bigint NOT NULL, cancelled boolean NOT NULL DEFAULT false,
 FOREIGN KEY(company_id,category_id) REFERENCES tx11_finance_categories(company_id,id), UNIQUE(company_id,id)
);
CREATE TABLE IF NOT EXISTS tx11_bank_entries (
 id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES tx11_companies(id),
 account_id bigint, category_id bigint, amount numeric(18,2) NOT NULL CHECK(amount<>0),
 paid_date date NOT NULL, description text NOT NULL,
 source_type text NOT NULL, source_id bigint NOT NULL, reversal_of bigint,
 transfer_key uuid, actor_id bigint REFERENCES tx11_users(id), created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(company_id,account_id) REFERENCES tx11_bank_accounts(company_id,id),
 FOREIGN KEY(company_id,category_id) REFERENCES tx11_finance_categories(company_id,id),
 UNIQUE(company_id,id), UNIQUE(company_id,source_type,source_id), UNIQUE(company_id,reversal_of)
);
CREATE TABLE IF NOT EXISTS tx11_bank_statement (
 id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES tx11_companies(id), account_id bigint NOT NULL,
 external_id text NOT NULL, posted_date date NOT NULL, amount numeric(18,2) NOT NULL CHECK(amount<>0), description text NOT NULL,
 FOREIGN KEY(company_id,account_id) REFERENCES tx11_bank_accounts(company_id,id), UNIQUE(company_id,id), UNIQUE(company_id,account_id,external_id)
);
CREATE TABLE IF NOT EXISTS tx11_bank_matches (
 company_id bigint NOT NULL, statement_id bigint NOT NULL, entry_id bigint NOT NULL, actor_id bigint NOT NULL REFERENCES tx11_users(id),
 FOREIGN KEY(company_id,statement_id) REFERENCES tx11_bank_statement(company_id,id),
 FOREIGN KEY(company_id,entry_id) REFERENCES tx11_bank_entries(company_id,id), PRIMARY KEY(company_id,entry_id)
);
CREATE TABLE IF NOT EXISTS tx11_finance_closings (
 company_id bigint NOT NULL REFERENCES tx11_companies(id), month text NOT NULL,
 closed_by bigint NOT NULL REFERENCES tx11_users(id), closed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(company_id,month)
);
CREATE TABLE IF NOT EXISTS tx11_approvals (
 id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES tx11_companies(id),
 requested_by bigint NOT NULL REFERENCES tx11_users(id), reviewed_by bigint REFERENCES tx11_users(id),
 path text NOT NULL, body jsonb NOT NULL, fingerprint text NOT NULL,
 status text NOT NULL DEFAULT 'pendente' CHECK(status IN ('pendente','aprovado','recusado','utilizado')),
 reason text NOT NULL, review_reason text, created_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz
);
CREATE TABLE IF NOT EXISTS tx11_import_batches (
 id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES tx11_companies(id),
 kind text NOT NULL, fingerprint text NOT NULL, actor_id bigint NOT NULL REFERENCES tx11_users(id),
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(company_id,kind,fingerprint)
);
-- Existing historical payments enter an unassigned clearing queue, never a guessed bank.
INSERT INTO tx11_bank_entries(company_id,amount,paid_date,description,source_type,source_id)
 SELECT p.company_id,round((p.data->>'amount')::numeric,2)*CASE
 WHEN p.type='purchase_payment' OR p.type='service_payment' AND contract.data->>'direction'='pagar' THEN -1 ELSE 1 END,
 (p.data->>'paid_date')::date,coalesce(p.data->>'reference','Pagamento histórico'),p.type,p.id
 FROM tx11_records p LEFT JOIN tx11_records contract ON contract.company_id=p.company_id AND contract.type='service_contract' AND contract.id::text=p.data->>'contract_id'
 WHERE p.type IN ('finance_payment','purchase_payment','service_payment') AND round((p.data->>'amount')::numeric,2)<>0
 ON CONFLICT(company_id,source_type,source_id) DO NOTHING;
UPDATE tx11_bank_entries e SET reversal_of=o.id,account_id=o.account_id,category_id=o.category_id
 FROM tx11_records p JOIN tx11_bank_entries o ON o.company_id=p.company_id AND o.source_type=p.type AND o.source_id=(p.data->>'reversal_id')::bigint
 WHERE p.company_id=e.company_id AND p.type=e.source_type AND p.id=e.source_id AND p.data->>'reversal_id' IS NOT NULL AND e.reversal_of IS NULL;
CREATE INDEX IF NOT EXISTS tx11_bank_entries_period ON tx11_bank_entries(company_id,paid_date,id);
CREATE INDEX IF NOT EXISTS tx11_statement_period ON tx11_bank_statement(company_id,account_id,posted_date,id);
CREATE INDEX IF NOT EXISTS tx11_titles_due ON tx11_finance_titles(company_id,due_date,id);
CREATE INDEX IF NOT EXISTS tx11_payment_source ON tx11_records(company_id,type,(data->>'source_id'),(data->>'due_sequence')) WHERE type='finance_payment';
CREATE INDEX IF NOT EXISTS tx11_purchase_payment_source ON tx11_records(company_id,(data->>'purchase_id')) WHERE type='purchase_payment';
CREATE INDEX IF NOT EXISTS tx11_manual_payment_source ON tx11_records(company_id,(data->>'title_id')) WHERE type='manual_payment';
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
 AND coalesce(p.data->>'due_sequence','1')=d.due->>'sequence'),0) paid,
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
