'use strict';
const {integer,today}=require('./core');
async function listing(c,r){
 const q=r.query||{},directions=[...(c.can('vendas')?['receber']:[]),...(c.can('estoque')?['pagar']:[])];
 async function page(type,key){const n=integer(q[key]??1,key,1,1000000),params=[c.cid,type,directions,String(q.q||'').slice(0,160)];const where="company_id=$1 AND type=$2 AND data->>'direction'=ANY($3::text[]) AND ($4='' OR strpos(lower(concat_ws(' ',data->>'number',data->>'title',data#>>'{party,name}',data->>'party_name',data->>'contract_number')),lower($4))>0)";
 const total=Number((await c.db.query('SELECT count(*)::int n FROM tx11_records WHERE '+where,params)).rows[0].n),rows=(await c.db.query('SELECT id,data,created_at FROM tx11_records WHERE '+where+' ORDER BY id DESC LIMIT 20 OFFSET $5',[...params,(n-1)*20])).rows.map(x=>({...x.data,id:Number(x.id),created_at:x.created_at}));const url=i=>{const query=new URLSearchParams(q);query.set(key,i);return '/contratos?'+query};return {data:rows,total,current_page:n,last_page:Math.max(1,Math.ceil(total/20)),links:[...(n>1?[{label:'Anterior',url:url(n-1)}]:[]),...(n*20<total?[{label:'Próxima',url:url(n+1)}]:[])]};}
 const recordsPage=await page('service_contract','page'),duesPage=await page('service_due','due_page');duesPage.data=duesPage.data.map(x=>({...x,status:x.status==='pendente'&&x.due_date<today()?'vencido':x.status}));return c.page('contracts/index',{records:recordsPage.data,dues:duesPage.data,recordsPage,duesPage,filters:{q:q.q||''},canWrite:true});
}
module.exports={listing};
