-- Execute no banco tuxtech; idempotente para estruturas ja existentes.

CREATE TABLE IF NOT EXISTS tx_clients(id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, document TEXT, phone TEXT, email TEXT, address TEXT, notes TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS tx_suppliers(id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, document TEXT, phone TEXT, email TEXT, notes TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS tx_materials(id BIGSERIAL PRIMARY KEY,name TEXT NOT NULL,unit TEXT NOT NULL DEFAULT 'un',purchase_unit TEXT NOT NULL DEFAULT 'un',factor NUMERIC(18,6) NOT NULL DEFAULT 1 CHECK(factor>0),cost NUMERIC(18,6) NOT NULL DEFAULT 0 CHECK(cost>=0),stock NUMERIC(18,6) NOT NULL DEFAULT 0 CHECK(stock>=0),minimum NUMERIC(18,6) NOT NULL DEFAULT 0 CHECK(minimum>=0),supplier_id BIGINT REFERENCES tx_suppliers(id),created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS tx_products(id BIGSERIAL PRIMARY KEY,name TEXT NOT NULL,unit TEXT NOT NULL DEFAULT 'un',labor_cost NUMERIC(18,6) NOT NULL DEFAULT 0 CHECK(labor_cost>=0),fixed_cost NUMERIC(18,6) NOT NULL DEFAULT 0 CHECK(fixed_cost>=0),notes TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS tx_bom(id BIGSERIAL PRIMARY KEY,product_id BIGINT NOT NULL REFERENCES tx_products(id) ON DELETE CASCADE,material_id BIGINT NOT NULL REFERENCES tx_materials(id),qty NUMERIC(18,6) NOT NULL CHECK(qty>0),loss_pct NUMERIC(8,4) NOT NULL DEFAULT 0 CHECK(loss_pct>=0 AND loss_pct<100),UNIQUE(product_id,material_id));
CREATE TABLE IF NOT EXISTS tx_stock_moves(id BIGSERIAL PRIMARY KEY,material_id BIGINT NOT NULL REFERENCES tx_materials(id),kind TEXT NOT NULL CHECK(kind IN ('entrada','saida','ajuste_entrada','ajuste_saida','os_consumo')),qty NUMERIC(18,6) NOT NULL CHECK(qty>0),unit_cost NUMERIC(18,6) NOT NULL CHECK(unit_cost>=0),reason TEXT NOT NULL,ref_type TEXT,ref_id BIGINT,created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS tx_stock_os_unique ON tx_stock_moves(material_id,ref_type,ref_id) WHERE kind='os_consumo';
CREATE TABLE IF NOT EXISTS tx_settings(id INTEGER PRIMARY KEY DEFAULT 1 CHECK(id=1),fee_pct NUMERIC(8,4) NOT NULL DEFAULT 4 CHECK(fee_pct>=0 AND fee_pct<100),margin_pct NUMERIC(8,4) NOT NULL DEFAULT 25 CHECK(margin_pct>=0 AND margin_pct<100));
INSERT INTO tx_settings(id) VALUES (1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS tx_quotes(id BIGSERIAL PRIMARY KEY,client_id BIGINT NOT NULL REFERENCES tx_clients(id),product_id BIGINT NOT NULL REFERENCES tx_products(id),qty NUMERIC(18,6) NOT NULL CHECK(qty>0),fee_pct NUMERIC(8,4) NOT NULL,margin_pct NUMERIC(8,4) NOT NULL,cost_total NUMERIC(18,6) NOT NULL,sale_total NUMERIC(18,2) NOT NULL,status TEXT NOT NULL DEFAULT 'rascunho' CHECK(status IN ('rascunho','aprovado','recusado')),snapshot JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),approved_at TIMESTAMPTZ);
CREATE TABLE IF NOT EXISTS tx_orders(id BIGSERIAL PRIMARY KEY,quote_id BIGINT NOT NULL UNIQUE REFERENCES tx_quotes(id),status TEXT NOT NULL DEFAULT 'fila' CHECK(status IN ('fila','em_producao','concluida')),created_at TIMESTAMPTZ NOT NULL DEFAULT now(),completed_at TIMESTAMPTZ);
CREATE OR REPLACE FUNCTION tx_move_stock(p_material BIGINT,p_kind TEXT,p_qty NUMERIC,p_unitcost NUMERIC,p_reason TEXT,p_ref_type TEXT DEFAULT NULL,p_ref_id BIGINT DEFAULT NULL) RETURNS BIGINT LANGUAGE plpgsql AS $$
DECLARE m tx_materials%ROWTYPE; rid BIGINT; delta NUMERIC;
BEGIN
 IF p_qty IS NULL OR p_qty<=0 OR p_reason IS NULL OR length(btrim(p_reason))<3 OR p_kind NOT IN ('entrada','saida','ajuste_entrada','ajuste_saida','os_consumo') THEN RAISE EXCEPTION 'Movimentação inválida'; END IF;
 SELECT * INTO m FROM tx_materials WHERE id=p_material FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Insumo não encontrado'; END IF;
 delta:=CASE WHEN p_kind IN ('entrada','ajuste_entrada') THEN p_qty ELSE -p_qty END;
 IF m.stock+delta<0 THEN RAISE EXCEPTION 'Estoque insuficiente para %: disponível %, necessário %',m.name,m.stock,p_qty; END IF;
 IF p_kind='entrada' AND (p_unitcost IS NULL OR p_unitcost<0) THEN RAISE EXCEPTION 'Custo inválido'; END IF;
 UPDATE tx_materials SET stock=m.stock+delta,cost=CASE WHEN p_kind='entrada' THEN ROUND(((m.stock*m.cost)+(p_qty*p_unitcost))/(m.stock+p_qty),6) ELSE m.cost END WHERE id=p_material;
 INSERT INTO tx_stock_moves(material_id,kind,qty,unit_cost,reason,ref_type,ref_id) VALUES(p_material,p_kind,p_qty,CASE WHEN p_kind='entrada' THEN p_unitcost ELSE m.cost END,p_reason,p_ref_type,p_ref_id) RETURNING id INTO rid;
 RETURN rid;
END $$;
CREATE OR REPLACE FUNCTION tx_create_quote(p_client BIGINT,p_product BIGINT,p_qty NUMERIC,p_fee NUMERIC,p_margin NUMERIC) RETURNS BIGINT LANGUAGE plpgsql AS $$
DECLARE prod tx_products%ROWTYPE; basecost NUMERIC; total NUMERIC; snap JSONB; rid BIGINT;
BEGIN
 IF p_qty IS NULL OR p_qty<=0 OR p_fee<0 OR p_margin<0 OR p_fee+p_margin>=100 THEN RAISE EXCEPTION 'Quantidade, taxas ou margem inválidas'; END IF;
 IF NOT EXISTS(SELECT 1 FROM tx_clients WHERE id=p_client) THEN RAISE EXCEPTION 'Cliente inválido'; END IF;
 SELECT * INTO prod FROM tx_products WHERE id=p_product;
 IF NOT FOUND THEN RAISE EXCEPTION 'Produto inválido'; END IF;
 SELECT COALESCE(SUM(b.qty*(1+b.loss_pct/100)*m.cost),0) INTO basecost FROM tx_bom b JOIN tx_materials m ON m.id=b.material_id WHERE b.product_id=p_product;
 basecost:=basecost+prod.labor_cost+prod.fixed_cost;
 total:=round(basecost*p_qty/(1-(p_fee+p_margin)/100),2);
 SELECT jsonb_build_object('produto',prod.name,'labor_unit',prod.labor_cost,'fixed_unit',prod.fixed_cost,'materials',COALESCE(jsonb_agg(jsonb_build_object('id',m.id,'nome',m.name,'qty_per_unit',b.qty,'loss_pct',b.loss_pct,'cost_unit',m.cost)) FILTER(WHERE m.id IS NOT NULL),'[]'::jsonb)) INTO snap FROM tx_products p LEFT JOIN tx_bom b ON b.product_id=p.id LEFT JOIN tx_materials m ON m.id=b.material_id WHERE p.id=p_product GROUP BY p.id;
 INSERT INTO tx_quotes(client_id,product_id,qty,fee_pct,margin_pct,cost_total,sale_total,snapshot) VALUES(p_client,p_product,p_qty,p_fee,p_margin,round(basecost*p_qty,6),total,snap) RETURNING id INTO rid;
 RETURN rid;
END $$;
CREATE OR REPLACE FUNCTION tx_approve_quote(p_id BIGINT) RETURNS BIGINT LANGUAGE plpgsql AS $$
DECLARE q tx_quotes%ROWTYPE; oid BIGINT;
BEGIN
 SELECT * INTO q FROM tx_quotes WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR q.status='recusado' THEN RAISE EXCEPTION 'Orçamento não disponível'; END IF;
 UPDATE tx_quotes SET status='aprovado',approved_at=COALESCE(approved_at,now()) WHERE id=p_id;
 INSERT INTO tx_orders(quote_id) VALUES(p_id) ON CONFLICT(quote_id) DO UPDATE SET quote_id=EXCLUDED.quote_id RETURNING id INTO oid;
 RETURN oid;
END $$;
CREATE OR REPLACE FUNCTION tx_finish_order(p_id BIGINT) RETURNS BIGINT LANGUAGE plpgsql AS $$
DECLARE o tx_orders%ROWTYPE;q tx_quotes%ROWTYPE;item JSONB; req NUMERIC; mid BIGINT;
BEGIN
 SELECT * INTO o FROM tx_orders WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'OS não encontrada'; END IF;
 IF o.status='concluida' THEN RETURN p_id; END IF;
 SELECT * INTO q FROM tx_quotes WHERE id=o.quote_id;
 FOR item IN SELECT value FROM jsonb_array_elements(q.snapshot->'materials') LOOP
   mid:=(item->>'id')::BIGINT;
   req:=ROUND((item->>'qty_per_unit')::NUMERIC*q.qty*(1+(item->>'loss_pct')::NUMERIC/100),6);
   IF req>0 AND NOT EXISTS(SELECT 1 FROM tx_stock_moves WHERE material_id=mid AND kind='os_consumo' AND ref_type='os' AND ref_id=p_id) THEN
      PERFORM tx_move_stock(mid,'os_consumo',req,NULL,'Consumo previsto na conclusão da OS','os',p_id);
   END IF;
 END LOOP;
 UPDATE tx_orders SET status='concluida',completed_at=now() WHERE id=p_id;
 RETURN p_id;
END $$;
