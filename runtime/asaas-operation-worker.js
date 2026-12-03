'use strict';
const crypto=require('node:crypto');
const {must,D,Context}=require('./core');
const {request}=require('./asaas-client'),charges=require('./asaas-charge-worker'),lifecycle=require('./asaas-lifecycle');
const day=v=>v instanceof Date?v.toISOString().slice(0,10):String(v).slice(0,10);
async function tx(engine,fn){const db=await engine.pool.connect();try{await db.query('BEGIN');const r=await fn(db);await db.query('COMMIT');return r;}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}}
async function authorized(db,company,user,approver=false){return (await db.query(`SELECT 1 FROM tx11_memberships m JOIN tx11_users u ON u.id=m.user_id WHERE m.company_id=$1 AND m.user_id=$2 AND m.active AND u.verified_at IS NOT NULL AND (m.roles @> '["administrador"]'::jsonb OR m.roles @> $3::jsonb)`,[company,user,JSON.stringify([approver?'gestor':'financeiro'])])).rows.length>0;}
function validate(charge,customer,payment){
 must(payment&&/^pay_[A-Za-z0-9_]{1,140}$/.test(payment.id)&&payment.externalReference===charge.external_reference&&payment.customer===customer.external_id&&payment.billingType===charge.billing_type&&/^\d+(\.\d{1,2})?$/.test(String(payment.value))&&D(payment.value).eq(charge.amount)&&payment.dueDate===day(charge.due_date),'O recurso externo não corresponde à cobrança.',null,409);
}
async function claim(engine){return tx(engine,async db=>{
 const op=(await db.query(`SELECT o.* FROM tx11_asaas_operations o JOIN tx11_asaas_charges a ON a.company_id=o.company_id AND a.id=o.charge_id JOIN tx11_asaas_connections c ON c.company_id=a.company_id AND c.id=a.connection_id
 WHERE c.environment='sandbox' AND c.status='verified' AND c.receivables_enabled AND o.status IN ('queued','sending','uncertain','review') AND o.next_check<=now()
 AND (o.lease_until IS NULL OR o.lease_until<now()) AND (a.lease_until IS NULL OR a.lease_until<now()) ORDER BY o.next_check,o.id FOR UPDATE OF o,a SKIP LOCKED LIMIT 1`)).rows[0];if(!op)return null;
 const token=crypto.randomUUID();await db.query("UPDATE tx11_asaas_operations SET run_token=$2,lease_until=now()+interval '2 minutes' WHERE id=$1",[op.id,token]);
 const charge=(await db.query("UPDATE tx11_asaas_charges SET run_token=$3,lease_until=now()+interval '2 minutes' WHERE company_id=$1 AND id=$2 RETURNING *",[op.company_id,op.charge_id,token])).rows[0];
 const connection=(await db.query('SELECT * FROM tx11_asaas_connections WHERE company_id=$1 AND id=$2',[op.company_id,charge.connection_id])).rows[0];
 const customer=(await db.query('SELECT * FROM tx11_asaas_customers WHERE company_id=$1 AND id=$2',[op.company_id,charge.customer_link_id])).rows[0];
 return {...op,run_token:token,charge:{...charge,connection,customer},connection,customer};
 });}
async function start(engine,op,payment){return tx(engine,async db=>{
 await db.query('SELECT pg_advisory_xact_lock($1)',[String(820000000+Number(op.company_id))]);
 const current=(await db.query('SELECT * FROM tx11_asaas_operations WHERE company_id=$1 AND id=$2 AND run_token=$3 FOR UPDATE',[op.company_id,op.id,op.run_token])).rows[0];must(current&&['queued','review'].includes(current.status)&&!current.send_started,'Operação já iniciada ou substituída.',null,409);
 const conn=(await db.query('SELECT * FROM tx11_asaas_connections WHERE company_id=$1 AND id=$2 FOR UPDATE',[op.company_id,op.connection.id])).rows[0];must(conn&&conn.status==='verified'&&conn.receivables_enabled&&conn.environment==='sandbox'&&Number(conn.revision)===Number(op.connection.revision),'A conexão mudou.',null,409);
 must(await authorized(db,op.company_id,op.requested_by),'Solicitante perdeu o acesso.',null,403);
 if(['refund','adopt_refund'].includes(op.kind))must(op.approved_by&&Number(op.approved_by)!==Number(op.requested_by)&&await authorized(db,op.company_id,op.approved_by,true),'Aprovação indisponível.',null,403);
 validate(op.charge,op.customer,payment);
 const remote=lifecycle.refunds(payment),done=remote.filter(x=>x.status==='DONE').reduce((s,r)=>s.plus(r.value),D(0));
 if(op.kind==='cancel')must(!op.charge.payment_id&&!payment.deleted&&['PENDING','OVERDUE'].includes(payment.status)&&!remote.length,'Cobrança recebida ou incompatível com cancelamento.',null,409);
 if(op.kind==='refund'){const c=new Context(engine,db,{user:{id:op.requested_by,active_company_id:op.company_id}},{method:'POST'});await require('./daily-finance').open(c,require('./core').today());}
 if(op.kind==='refund')must(op.charge.payment_id&&op.charge.billing_type==='PIX'&&['RECEIVED','PARTIALLY_REFUNDED'].includes(payment.status)&&!remote.some(x=>x.status==='PENDING')&&done.eq(op.charge.refunded_total)&&done.plus(op.amount).lte(op.charge.amount),'Saldo ou estado externo mudou antes do estorno.',null,409);
 await db.query("UPDATE tx11_asaas_operations SET send_started=true,status='sending',snapshot=$3,updated_at=now() WHERE company_id=$1 AND id=$2",[op.company_id,op.id,{id:payment.id,externalReference:payment.externalReference,customer:payment.customer,billingType:payment.billingType,value:payment.value,dueDate:payment.dueDate,status:payment.status}]);
 });}
async function processOne(engine){
 if(process.env.TUXTECH_ASAAS_WORKER_ENABLED==='false')return {disabled:true};const op=await claim(engine);if(!op)return {processed:false};let result=null,error=null;
 try{
  const key=engine.decrypt(op.connection.api_key_cipher),api=(path,opts={})=>request('sandbox',key,path,{fetchImpl:engine.options?.asaasFetch||globalThis.fetch,...opts});
  let payment;
  try{payment=await api('/payments/'+(op.kind==='recover'?op.target_id:op.charge.external_id));}
  catch(e){if(op.kind==='cancel'&&op.provider_ack&&op.snapshot&&e.httpStatus===404)payment={...op.snapshot,deleted:true};else throw e;}
  validate(op.charge,op.customer,payment);
  if(op.kind==='recover'){
   must(await authorized(engine.pool,op.company_id,op.requested_by),'Solicitante perdeu o acesso.',null,403);
   const found=await api('/payments?'+new URLSearchParams({externalReference:op.charge.external_reference,limit:'2'}));must(Array.isArray(found.data)&&found.data.length===1&&!found.hasMore&&found.data[0].id===payment.id,'Duplicidade ou referência externa incompatível.',null,409);
   await tx(engine,async db=>{await db.query('SELECT pg_advisory_xact_lock($1)',[String(820000000+Number(op.company_id))]);await db.query("UPDATE tx11_asaas_charges SET external_id=$3,state='issued',next_check=now() WHERE company_id=$1 AND id=$2 AND run_token=$4",[op.company_id,op.charge_id,payment.id,op.run_token]);await db.query("UPDATE tx11_asaas_operations SET status='confirmed',result_code=NULL WHERE company_id=$1 AND id=$2 AND run_token=$3",[op.company_id,op.id,op.run_token]);});result={state:'recovered'};
  }else{
   if(op.kind==='cancel'&&!payment.deleted&&!['PENDING','OVERDUE'].includes(payment.status)){
    result=await charges.apply(engine,op.charge,payment,op.customer.external_id);await engine.pool.query("UPDATE tx11_asaas_operations SET status='failed',result_code='CANCEL_ALREADY_PAID' WHERE company_id=$1 AND id=$2",[op.company_id,op.id]);return {processed:true,...result,error:'CANCEL_ALREADY_PAID'};
   }
   if(op.kind==='adopt_refund'&&!op.send_started){await start(engine,op,payment);}
   if(op.kind==='cancel'&&payment.deleted){await engine.pool.query("UPDATE tx11_asaas_operations SET status='sending' WHERE company_id=$1 AND id=$2 AND run_token=$3",[op.company_id,op.id,op.run_token]);}
   else if(!op.send_started&&op.kind!=='adopt_refund'){
    await start(engine,op,payment);
    try{
     const response=await api('/payments/'+payment.id+(op.kind==='refund'?'/refund':''),{method:op.kind==='refund'?'POST':'DELETE',...(op.kind==='refund'?{body:{value:Number(op.amount),description:op.marker}}:{})});
     if(op.kind==='cancel'&&response.deleted===true&&response.id===payment.id)await engine.pool.query('UPDATE tx11_asaas_operations SET provider_ack=true WHERE company_id=$1 AND id=$2',[op.company_id,op.id]);
    }catch(e){
     const definitive=[400,422].includes(e.httpStatus);await engine.pool.query('UPDATE tx11_asaas_operations SET status=$3,result_code=$4,updated_at=now() WHERE company_id=$1 AND id=$2',[op.company_id,op.id,definitive?'failed':'uncertain',definitive?'OPERATION_REJECTED':'OPERATION_UNCERTAIN']);if(definitive)return {processed:true,error:'OPERATION_REJECTED'};
    }
    try{payment=await api('/payments/'+payment.id);}catch(e){const ack=(await engine.pool.query('SELECT provider_ack FROM tx11_asaas_operations WHERE company_id=$1 AND id=$2',[op.company_id,op.id])).rows[0];if(op.kind==='cancel'&&ack.provider_ack&&e.httpStatus===404)payment={...payment,deleted:true};else throw e;}
   }
   result=await charges.apply(engine,op.charge,payment,op.customer.external_id);
   const now=(await engine.pool.query('SELECT status FROM tx11_asaas_operations WHERE company_id=$1 AND id=$2',[op.company_id,op.id])).rows[0];
   if(['queued','sending','uncertain'].includes(now.status))await engine.pool.query("UPDATE tx11_asaas_operations SET status='uncertain',result_code='AWAITING_PROVIDER_CONFIRMATION' WHERE company_id=$1 AND id=$2",[op.company_id,op.id]);
  }
 }catch(e){error=e.status?'OPERATION_PRECONDITION':e.code==='AUTH_REJECTED'?'AUTH_REJECTED':'OPERATION_REVIEW';await engine.pool.query("UPDATE tx11_asaas_operations SET status=CASE WHEN send_started THEN 'uncertain' ELSE 'review' END,result_code=$3,updated_at=now() WHERE company_id=$1 AND id=$2 AND run_token=$4",[op.company_id,op.id,error,op.run_token]);}
 finally{await tx(engine,async db=>{await db.query("UPDATE tx11_asaas_operations SET run_token=NULL,lease_until=NULL,next_check=now()+interval '5 minutes' WHERE company_id=$1 AND id=$2 AND run_token=$3",[op.company_id,op.id,op.run_token]);await db.query('UPDATE tx11_asaas_charges SET run_token=NULL,lease_until=NULL WHERE company_id=$1 AND id=$2 AND run_token=$3',[op.company_id,op.charge_id,op.run_token]);});}
 return {processed:true,...result,error:error||result?.error||null};
}
module.exports={processOne,validate};
