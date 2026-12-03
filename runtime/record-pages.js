'use strict';
// Apenas listagens: relatórios, exportações e cálculos continuam com conjuntos completos.
async function page(c,type,req,options={}){
 const q=req.query||{},requested=Number(q.page),current=Number.isSafeInteger(requested)&&requested>0?requested:1,size=20;
 const params=[c.cid,type],where=['company_id=$1','type=$2'];
 const bind=value=>{params.push(value);return '$'+params.length};
 const status=q.status||options.defaultStatus;
 const statusExpression=options.dispatch?"COALESCE(NULLIF(dispatch_data->>'status',''),'aguardando')":options.quoteStatus&&status&&status!=='todos'&&status!=='ativos'&&status!=='arquivados'?"CASE WHEN COALESCE(data->>'status','') NOT IN ('aprovado','recusado') AND data->>'valid_until'<"+bind(require('./core').today())+" THEN 'expirado' ELSE data->>'status' END":"data->>'status'";
 if(status&&status!=='todos'){
  if(status==='ativos')where.push("data->'active' IS DISTINCT FROM 'false'::jsonb");
  else if(status==='arquivados')where.push("data->'active'='false'::jsonb");
  else where.push(statusExpression+'='+bind(status));
 }
 if(options.excludeReady)where.push("data->>'product_kind' IS DISTINCT FROM 'revenda'");
 if(options.onlyReady)where.push("data->>'product_kind'='revenda'");
 if(options.month)where.push("data->>'month'="+bind(options.month));
 let from='tx11_records',prefix='';
 if(options.dispatch){
  from="tx11_records r LEFT JOIN LATERAL (SELECT d.data AS dispatch_data FROM tx11_records d WHERE d.company_id=r.company_id AND d.type='dispatch' AND d.data->>'order_id'=r.id::text ORDER BY d.id DESC LIMIT 1) dispatch ON true";
  for(let i=0;i<where.length;i++)where[i]=where[i].replace(/\bdata\b/g,'r.data');
  where.push("r.data->>'status'='concluida'");
 }
 if(options.inventory){
  prefix=`movements AS (SELECT data->>'material_id' AS material_id,sum((data->>'quantity_delta')::numeric) AS physical,sum((data->>'value_delta')::numeric) AS value,max(id) AS last_id,(array_agg(data->>'unit_cost' ORDER BY id DESC))[1] AS unit_cost FROM tx11_records WHERE company_id=$1 AND type='movement' GROUP BY data->>'material_id'), reservations AS (SELECT data->>'material_id' AS material_id,sum((data->>'quantity')::numeric) AS reserved FROM tx11_records WHERE company_id=$1 AND type='reservation' AND COALESCE(data->>'released_at','')='' GROUP BY data->>'material_id'), `;
  from="tx11_records r LEFT JOIN movements mv ON mv.material_id=r.id::text LEFT JOIN reservations rv ON rv.material_id=r.id::text";
  for(let i=0;i<where.length;i++)where[i]=where[i].replace(/\bdata\b/g,'r.data');
  if(q.low==='1')where.push("COALESCE(mv.physical,0)-COALESCE(rv.reserved,0)<(r.data->>'minimum_stock')::numeric");
 }
 if(options.orders){
  from="tx11_records r LEFT JOIN LATERAL (SELECT p.data AS plan_data FROM tx11_records p WHERE p.company_id=r.company_id AND p.type='plan' AND p.data->>'order_id'=r.id::text ORDER BY p.id DESC LIMIT 1) plan ON true";
  // Qualifica os campos que também podem existir na relação lateral.
  for(let i=0;i<where.length;i++)where[i]=where[i].replace(/\bdata\b/g,'r.data');
  if(q.priority)where.push("COALESCE(NULLIF(plan_data->>'priority',''),NULLIF(r.data->>'priority',''),'normal')="+bind(q.priority));
  if(q.late==='1')where.push("NULLIF(r.data->>'due_date','')<"+bind(require('./core').today())+" AND COALESCE(r.data->>'status','') NOT IN ('concluida','cancelada')");
 }
 if(q.q){const search=require('./search'),alias=options.dispatch||options.inventory||options.orders?'r':'tx11_records';const data=alias+'.data';const values=['name','title','number','customer','party_name','supplier_name','product_name','code','sku','email','phone','document','symbol','contact_name','city'].map(k=>data+"->>'"+k+"'");values.push(data+"#>>'{party,name}'",data+"#>>'{snapshot,customer,name}'",`(SELECT related.data->>'name' FROM tx11_records related WHERE related.company_id=$1 AND related.type IN ('clientes','fornecedores') AND related.id::text=coalesce(${data}->>'customer_id',${data}->>'supplier_id',${data}#>>'{party,id}') LIMIT 1)`);where.push('strpos('+search.sql("concat_ws(' ',"+values.join(',')+')')+','+bind(search.normalize(q.q))+')>0');}
 const requestedParam=bind(current),sizeParam=bind(size);
 // Contagem e página na mesma instrução/snapshot, inclusive quando a página está vazia.
 const order=options.orders?"COALESCE(NULLIF(data->>'due_date',''),'9999'),id DESC":'id DESC';
 const sql=`WITH ${prefix}filtered AS MATERIALIZED (SELECT ${options.inventory?'r.*,mv.physical,mv.value,mv.last_id,mv.unit_cost,rv.reserved':'*'} FROM ${from} WHERE ${where.join(' AND ')}), totals AS (SELECT count(*)::integer AS total FROM filtered)
 SELECT totals.total,r.* FROM totals LEFT JOIN LATERAL (SELECT * FROM filtered ORDER BY ${order} LIMIT ${sizeParam} OFFSET ((${requestedParam}::bigint-1)*${sizeParam})) r ON true ORDER BY ${options.orders?"COALESCE(NULLIF(r.data->>'due_date',''),'9999'),r.id DESC":'r.id DESC'}`;
 const rows=(await c.db.query(sql,params)).rows,total=Number(rows[0]?.total||0),last=Math.max(1,Math.ceil(total/size));
 const url=n=>{const p=new URLSearchParams(q);p.set('page',n);return '/tuxtech/erp'+req.path+'?'+p};
 const visible=new Set([1,last,...Array.from({length:5},(_,i)=>current-2+i).filter(n=>n>0&&n<=last)]);
 const {D,str}=require('./core');
 return {data:rows.filter(r=>r.id!=null).map(r=>({...r.data,...(options.dispatch?{status:r.dispatch_data?.status||'aguardando'}:{}),...(options.inventory?{physical:str(r.physical||0),value:str(r.value||0),reserved:str(r.reserved||0),available:str(D(r.physical||0).minus(r.reserved||0)),average:D(r.physical||0).gt(0)?str(D(r.value||0).div(r.physical)):r.unit_cost||'0.000000',last_id:Number(r.last_id||0)}:{}),...(options.orders?{priority:r.plan_data?.priority||r.data.priority||'normal',assignee_id:r.plan_data?.assignee_id}:{}),id:Number(r.id),company_id:Number(r.company_id),created_at:r.created_at,updated_at:r.updated_at})),total,current_page:current,last_page:last,links:[{label:'Anterior',url:current>1?url(current-1):null},...[...visible].sort((a,b)=>a-b).map(n=>({label:String(n),url:url(n),active:n===current})),{label:'Próxima',url:current<last?url(current+1):null}]};
}
module.exports={page};
