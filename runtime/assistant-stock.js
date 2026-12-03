'use strict';
const {must,text,choice,integer}=require('./core');
async function query(c,a){
 c.allow('estoque','vendas','producao');
 const search=a.busca?text(a.busca,'busca',1,100):'',page=integer(a.pagina??1,'pagina',1,100000),order=choice(a.ordem||'valor_total',['valor_total','custo_unitario','disponivel','nome'],'ordem');
 const sql=`WITH materials AS (
 SELECT id,data->>'name' AS name,data->>'active' AS active,
 (coalesce(nullif(data->>'minimum_stock',''),'0'))::numeric AS minimum_stock,
 data->>'storage_unit_id' AS unit_id FROM tx11_records
 WHERE company_id=$1 AND type='insumos' AND ($2='' OR strpos(lower(data->>'name'),lower($2))>0)
 ), movements AS (
 SELECT (data->>'material_id')::bigint AS material_id,
 sum(coalesce(nullif(data->>'quantity_delta',''),'0')::numeric) AS physical,
 sum(coalesce(nullif(data->>'value_delta',''),'0')::numeric) AS value
 FROM tx11_records WHERE company_id=$1 AND type='movement' GROUP BY 1
 ), reserves AS (
 SELECT (data->>'material_id')::bigint AS material_id,
 sum(coalesce(nullif(data->>'quantity',''),'0')::numeric) AS reserved
 FROM tx11_records WHERE company_id=$1 AND type='reservation' AND nullif(data->>'released_at','') IS NULL GROUP BY 1
 ), balances AS (
 SELECT m.id,m.name,m.active,m.minimum_stock,u.data->>'symbol' AS symbol,
 coalesce(v.physical,0) AS physical,coalesce(v.value,0) AS value,coalesce(r.reserved,0) AS reserved,
 coalesce(v.physical,0)-coalesce(r.reserved,0) AS available,
 CASE WHEN coalesce(v.physical,0)>0 THEN trunc(v.value/v.physical,6) ELSE coalesce((SELECT nullif(last.data->>'unit_cost','')::numeric FROM tx11_records last WHERE last.company_id=$1 AND last.type='movement' AND last.data->>'material_id'=m.id::text ORDER BY last.id DESC LIMIT 1),0) END AS average
 FROM materials m LEFT JOIN movements v ON v.material_id=m.id LEFT JOIN reserves r ON r.material_id=m.id
 LEFT JOIN tx11_records u ON u.company_id=$1 AND u.type='unidades' AND u.id::text=m.unit_id
 )`;
 const params=[c.cid,search];const totals=(await c.db.query(sql+' SELECT count(*)::integer AS total,coalesce(sum(value),0)::text AS valor_total,count(*) FILTER (WHERE available<minimum_stock)::integer AS abaixo_minimo FROM balances',params)).rows[0];
 const sort={valor_total:'value DESC',custo_unitario:'average DESC',disponivel:'available ASC',nome:'name ASC'}[order];
 const rows=(await c.db.query(sql+' SELECT * FROM balances ORDER BY '+sort+',id ASC LIMIT 20 OFFSET $3',[...params,(page-1)*20])).rows.map(r=>({...r,id:Number(r.id),href:'/estoque/'+r.id}));
 return {registros:rows,total:totals.total,pagina:page,por_pagina:20,retornados:rows.length,tem_proxima:page*20<totals.total,totais:{valor_total:totals.valor_total,abaixo_minimo:totals.abaixo_minimo},ordem:order,comparacao_completa:true,filtro:{busca:search},escopo:'Ordenação e totais calculados no banco sobre TODOS os materiais da empresa que atendem ao filtro. 20 é apenas o tamanho da página. Valor total é o valor contábil do estoque, não preço de venda nem margem. Disponível compara unidades individuais; não some quantidades de grandezas diferentes.'};
}
module.exports={query};
