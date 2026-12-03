'use strict';
const crypto=require('node:crypto');
const {must,D,str,hash,reason,choice,today,date}=require('./core');
const finance=require('./daily-finance');
const day=v=>v instanceof Date?v.toISOString().slice(0,10):String(v).slice(0,10);
function refunds(payment){
 if(payment.refunds==null)return [];
 must(Array.isArray(payment.refunds)&&payment.refunds.length<=1000,'Lista de estornos inválida.',null,409);
 const seen=new Set();return payment.refunds.map(r=>{
  const value=String(r.value),created=String(r.dateCreated||''),description=String(r.description||'');
  must(/^\d{1,12}(\.\d{1,2})?$/.test(value)&&D(value).gt(0)&&/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}:\d{2})?$/.test(created)&&description.length<=1000&&['DONE','PENDING','CANCELLED'].includes(r.status),'Estorno com dados incompletos.',null,409);date(created.slice(0,10),'refund_date');
  const key=hash(JSON.stringify([created,D(value).toFixed(2),description]));must(!seen.has(key),'Estornos indistinguíveis exigem revisão no provedor.',null,409);seen.add(key);
  const receipt=require('./asaas-charge-worker').safeUrl(r.transactionReceiptUrl);
  return {key,value:D(value).toFixed(2),created,description,status:r.status,receipt};
 });
}
async function history(c,id){return (await c.db.query('SELECT id,kind,amount,disposition,status,requested_by,approved_by,reason,refund_key,result_code,confirmed_day,created_at FROM tx11_asaas_operations WHERE company_id=$1 AND charge_id=$2 ORDER BY id DESC LIMIT 50',[c.cid,id])).rows;}
async function route(c,r){
 const m=r.path.match(/^\/financeiro\/asaas\/(\d+)\/(cancelar|estornar|reconhecer-estorno|vincular|liberar-sem-envio)$/),decision=r.path.match(/^\/financeiro\/asaas\/operacoes\/(\d+)\/(aprovar|rejeitar)$/);
 if(!m&&!decision)return;c.allow('financeiro','gestor');must(r.method==='POST','Método inválido.',null,405);const b=r.body||{};must(b.request_id,'Atualize o formulário.','request_id');reason(b);
 if(decision){
  c.allow('gestor');const op=(await c.db.query('SELECT * FROM tx11_asaas_operations WHERE company_id=$1 AND id=$2 FOR UPDATE',[c.cid,decision[1]])).rows[0];must(op,'Operação não encontrada.',null,404);
  must(op.status==='awaiting_approval'||decision[2]==='rejeitar'&&op.status==='review'&&!op.send_started,'Operação já decidida ou enviada.',null,409);
  must(Number(op.requested_by)!==Number(c.user.id),'Outra pessoa deve decidir esta solicitação.',null,403);
  await c.db.query('UPDATE tx11_asaas_operations SET status=$3,approved_by=$4,decision_reason=$5,updated_at=now() WHERE company_id=$1 AND id=$2',[c.cid,op.id,decision[2]==='aprovar'?'queued':'rejected',c.user.id,b.reason]);
  await c.audit('asaas.operacao_decidida','asaas-operation:'+op.id,{decision:decision[2]},b.reason);return {redirect:'/financeiro/asaas/'+op.charge_id,saved:'Decisão registrada. O resultado externo ainda será conferido.'};
 }
 c.allow('financeiro');const charge=(await c.db.query('SELECT * FROM tx11_asaas_charges WHERE company_id=$1 AND id=$2 FOR UPDATE',[c.cid,m[1]])).rows[0];must(charge,'Cobrança não encontrada.',null,404);c.revision(b,charge.lifecycle_revision);
 const active=(await c.db.query("SELECT * FROM tx11_asaas_operations WHERE company_id=$1 AND charge_id=$2 AND status IN ('awaiting_approval','queued','sending','uncertain','review')",[c.cid,charge.id])).rows[0];
 must(!active,'Já existe uma operação pendente para esta cobrança. Consulte seu resultado antes de repetir.',null,409);
 if(m[2]==='liberar-sem-envio'){
  must(b.confirmed===true&&!charge.send_started&&!charge.external_id&&(!charge.lease_until||new Date(charge.lease_until)<new Date()),'Só é possível liberar uma intenção comprovadamente não enviada e sem executor ativo.',null,409);
  await c.db.query("UPDATE tx11_asaas_charges SET state='released',run_token=NULL,lease_until=NULL,lifecycle_revision=lifecycle_revision+1,updated_at=now() WHERE company_id=$1 AND id=$2",[c.cid,charge.id]);
  await c.audit('asaas.intencao_nao_enviada_liberada','asaas-charge:'+charge.id,{},b.reason);return {redirect:'/financeiro/asaas/'+charge.id,saved:'Intenção local liberada. Nenhuma chamada de emissão/cancelamento foi feita.'};
 }
 const connection=(await c.db.query('SELECT * FROM tx11_asaas_connections WHERE company_id=$1 AND id=$2',[c.cid,charge.connection_id])).rows[0];await require('./asaas-receivables').mapping(c,connection);
 let kind=m[2]==='cancelar'?'cancel':m[2]==='vincular'?'recover':m[2]==='reconhecer-estorno'?'adopt_refund':'refund',amount='0.00',disposition='reopen',refundKey=null,targetId=null;
 if(kind==='recover'){must((await c.db.query('SELECT 1 FROM tx11_asaas_customers WHERE company_id=$1 AND id=$2 AND external_id IS NOT NULL',[c.cid,charge.customer_link_id])).rows.length,'Recupere o vínculo do cliente por consulta antes de vincular a cobrança.',null,409);targetId=String(b.external_id||'');must(/^pay_[A-Za-z0-9_]{1,140}$/.test(targetId)&&!charge.external_id,'Informe um ID Asaas para uma cobrança ainda sem vínculo externo.','external_id');}
 else must(charge.external_id,'Primeiro recupere o vínculo externo da cobrança.',null,409);
 if(kind==='cancel')must(!charge.payment_id&&['PENDING','OVERDUE'].includes(charge.provider_status),'A cobrança já possui recebimento ou não está aberta. Use o estorno quando aplicável.',null,409);
 if(['refund','adopt_refund'].includes(kind)){
  await finance.open(c,today());
  must(charge.payment_id,'Concilie o recebimento original antes do estorno.',null,409);
  if(kind==='refund')must(charge.billing_type==='PIX','Esta etapa inicia estorno de Pix. Para boleto, use o fluxo permitido pelo provedor e reconheça o estorno confirmado.','billing_type');
  disposition=choice(b.disposition,['reopen','abatement'],'disposition');amount=finance.money(b.amount);must(D(amount).lte(D(charge.amount).minus(charge.refunded_total)),'Estorno supera o principal ainda não devolvido.','amount',409);
  if(kind==='adopt_refund'){refundKey=String(b.refund_key||'');must(/^[a-f0-9]{64}$/.test(refundKey),'Selecione o estorno externo.','refund_key');const remote=(charge.provider_refunds||[]).find(x=>x.key===refundKey);must(remote&&remote.status==='DONE'&&D(remote.value).eq(amount),'Estorno externo ainda não confirmado ou divergente.',null,409);}
 }
 if(refundKey)must(!(await c.db.query('SELECT 1 FROM tx11_asaas_refund_effects WHERE charge_id=$1 AND refund_key=$2',[charge.id,refundKey])).rows.length,'Estorno já reconhecido.',null,409);
 const op=(await c.db.query(`INSERT INTO tx11_asaas_operations(company_id,charge_id,kind,amount,disposition,marker,refund_key,target_id,reason,requested_by,status)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,[c.cid,charge.id,kind,amount,disposition,'TUXTECH:'+crypto.randomUUID(),refundKey,targetId,b.reason,c.user.id,['refund','adopt_refund'].includes(kind)?'awaiting_approval':'queued'])).rows[0];
 await c.db.query('UPDATE tx11_asaas_charges SET lifecycle_revision=lifecycle_revision+1 WHERE company_id=$1 AND id=$2',[c.cid,charge.id]);await c.audit('asaas.operacao_solicitada','asaas-operation:'+op.id,{charge_id:Number(charge.id),kind,amount,disposition},b.reason);
 return {redirect:'/financeiro/asaas/'+charge.id,saved:['refund','adopt_refund'].includes(kind)?'Solicitação aguardando aprovação de outro gestor/administrador.':'Operação enfileirada; o resultado será conferido no Asaas.'};
}
async function reconcile(c,charge,payment){
 const list=refunds(payment),done=list.filter(r=>r.status==='DONE'),doneTotal=done.reduce((s,r)=>s.plus(r.value),D(0));
 must(doneTotal.lte(charge.amount),'Estornos externos superam o principal.',null,409);
 await c.db.query('UPDATE tx11_asaas_charges SET provider_refunds=$3 WHERE company_id=$1 AND id=$2',[c.cid,charge.id,list]);
 const ops=(await c.db.query("SELECT * FROM tx11_asaas_operations WHERE company_id=$1 AND charge_id=$2 AND kind IN ('refund','adopt_refund') AND status IN ('sending','uncertain','review') ORDER BY id FOR UPDATE",[c.cid,charge.id])).rows;
 for(const op of ops){
  const matches=list.filter(r=>op.kind==='adopt_refund'?r.key===op.refund_key:r.description===op.marker);if(!matches.length)continue;
  must(matches.length===1&&D(matches[0].value).eq(op.amount),'Estorno não corresponde à intenção.',null,409);const remote=matches[0];
  if(remote.status==='CANCELLED'){await c.db.query("UPDATE tx11_asaas_operations SET status='failed',result_code='REFUND_CANCELLED',updated_at=now() WHERE id=$1",[op.id]);continue;}
  if(remote.status!=='DONE')continue;
  if(!op.confirmed_day){await c.db.query('UPDATE tx11_asaas_operations SET confirmed_day=$2 WHERE id=$1',[op.id,today()]);op.confirmed_day=today();}
  const postedDate=day(op.confirmed_day);date(postedDate,'posting_date');
  try{
   await c.db.query('SAVEPOINT asaas_refund');
   const existing=(await c.db.query('SELECT id FROM tx11_asaas_refund_effects WHERE charge_id=$1 AND refund_key=$2',[charge.id,remote.key])).rows[0];must(!existing,'Estorno já reconhecido.',null,409);
   must(charge.payment_id,'Recebimento original não conciliado.',null,409);await finance.open(c,postedDate);await finance.account(c,charge.bank_account_id);await finance.category(c,charge.income_category_id,'receber');
   const source=await c.get(charge.source_type,charge.source_id),original=await c.get('finance_payment',charge.payment_id);
   must(Number(original.asaas_charge_id)===Number(charge.id),'Recebimento original incompatível.',null,409);
   const negative=await c.put('finance_payment',{source_type:charge.source_type,source_id:Number(charge.source_id),due_sequence:charge.due_sequence,amount:str(D(op.amount).negated()),paid_date:postedDate,reference:'Estorno Asaas Sandbox · '+payment.id,reason:op.reason,actor:'Asaas · conciliação',asaas_charge_id:Number(charge.id),asaas_refund_key:remote.key,original_payment_id:original.id});
   let settlement=null,ret=null;
   if(op.disposition==='abatement'){
    settlement=await c.put('financial_settlement',{source_type:charge.source_type,source_id:Number(charge.source_id),sequence:charge.due_sequence,amount:str(op.amount),kind:'devolucao_asaas',reference:op.marker,date:postedDate,asaas_refund_key:remote.key});
    ret=await c.put('financial_return',{source_type:charge.source_type,source_id:Number(charge.source_id),amount:str(op.amount),origin_reference:op.marker,settlements:[settlement.id],credit_id:null,reversed:false,reason:op.reason,asaas_refund_key:remote.key});
   }
   await c.db.query('INSERT INTO tx11_asaas_refund_effects(company_id,charge_id,operation_id,refund_key,amount,payment_id,settlement_id,return_id,posted_date,receipt_url) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[c.cid,charge.id,op.id,remote.key,op.amount,negative.id,settlement?.id||null,ret?.id||null,postedDate,remote.receipt]);
   await c.put(charge.source_type,{...source,m05:true,payment_plan:source.payment_plan||{dues:[{sequence:1,amount:source.amount??source.snapshot?.sale_total,due_date:source.payment_due_date||null}]},finance_revision:(source.finance_revision||0)+1},source.id);
   await c.db.query("UPDATE tx11_asaas_operations SET status='confirmed',refund_key=$2,result_code=NULL,updated_at=now() WHERE id=$1",[op.id,remote.key]);
   await c.audit('asaas.estorno_conciliado',charge.source_type+':'+charge.source_id,{operation_id:Number(op.id),amount:op.amount,disposition:op.disposition,original_payment_id:original.id,negative_payment_id:negative.id,date_basis:'observacao_DONE'},op.reason);
   await c.db.query('RELEASE SAVEPOINT asaas_refund');
  }catch(e){await c.db.query('ROLLBACK TO SAVEPOINT asaas_refund');await c.db.query("UPDATE tx11_asaas_operations SET status='review',result_code='REFUND_FINANCE_REVIEW',updated_at=now() WHERE id=$1",[op.id]);}
 }
 const applied=D((await c.db.query('SELECT coalesce(sum(amount),0) total FROM tx11_asaas_refund_effects WHERE company_id=$1 AND charge_id=$2',[c.cid,charge.id])).rows[0].total);
 let state=null,code=null;
 if(applied.gt(doneTotal)){state='review';code='REFUND_HISTORY_CHANGED';}
 else if(!doneTotal.eq(applied)){state='review';code='EXTERNAL_REFUND_REVIEW';}
 else if(applied.gt(0)){state=applied.eq(charge.amount)?'refunded':'partially_refunded';}
 if(payment.deleted&&!charge.payment_id&&doneTotal.isZero()&&['PENDING','OVERDUE','DELETED'].includes(payment.status)){
  state='cancelled';await c.db.query("UPDATE tx11_asaas_operations SET status='confirmed',result_code=NULL,updated_at=now() WHERE company_id=$1 AND charge_id=$2 AND kind='cancel' AND status IN ('sending','uncertain','review')",[c.cid,charge.id]);
 }
 if(payment.deleted&&!charge.payment_id&&!['PENDING','OVERDUE','DELETED'].includes(payment.status)){state='review';code='DELETED_WITH_PAYMENT_REVIEW';}
 if(['cancelled','refunded'].includes(charge.state)&&!payment.deleted&&applied.isZero()){state='review';code='REMOTE_RESTORED';}
 await c.db.query('UPDATE tx11_asaas_charges SET refunded_total=$3 WHERE company_id=$1 AND id=$2',[c.cid,charge.id,applied.toFixed(2)]);
 if(state)await c.db.query('UPDATE tx11_asaas_charges SET state=$3,error_code=$4,payment_code=NULL,qr_image=NULL,lifecycle_revision=lifecycle_revision+CASE WHEN $5 THEN 1 ELSE 0 END WHERE company_id=$1 AND id=$2',[c.cid,charge.id,state,code,charge.state!==state||charge.error_code!==code||!D(charge.refunded_total||0).eq(applied)]);
 return state?{state,error:code}:null;
}
module.exports={route,history,refunds,reconcile};
