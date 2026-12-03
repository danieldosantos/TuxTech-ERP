'use strict';
const crypto=require('node:crypto');
const {Context,must,D,date,today,str}=require('./core');
const {request}=require('./asaas-client');
const receivables=require('./asaas-receivables'),finance=require('./daily-finance');
async function tx(engine,fn){const db=await engine.pool.connect();try{await db.query('BEGIN');const result=await fn(db);await db.query('COMMIT');return result;}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}}
function problem(code){const error=new Error(code);error.code=code;return error;}
const day=value=>value instanceof Date?value.toISOString().slice(0,10):String(value).slice(0,10);
function context(engine,db,charge){const c=new Context(engine,db,{user:{id:null,name:'Asaas · conciliação',active_company_id:charge.company_id}},{method:'POST',body:{bank_account_id:charge.bank_account_id,category_id:charge.income_category_id}});c.roles=['financeiro'];c.asaasPosting=true;return c;}
function idOK(value,prefix){return typeof value==='string'&&new RegExp('^'+prefix+'_[A-Za-z0-9_]+$').test(value)&&value.length<=150;}
function safeUrl(value){try{const u=new URL(value);return u.protocol==='https:'&&(u.hostname==='asaas.com'||u.hostname.endsWith('.asaas.com'))&&!u.username&&!u.password?u.href:null;}catch{return null;}}
function money(value){if(!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(String(value)))throw problem('PROVIDER_DATA_INVALID');return D(value);}
async function claim(engine){return tx(engine,async db=>{
 const row=(await db.query(`SELECT a.* FROM tx11_asaas_charges a JOIN tx11_asaas_connections c ON c.company_id=a.company_id AND c.id=a.connection_id
  WHERE c.environment='sandbox' AND c.status='verified' AND c.receivables_enabled AND a.state NOT IN ('failed','released') AND NOT EXISTS(SELECT 1 FROM tx11_asaas_operations o WHERE o.charge_id=a.id AND o.status IN ('queued','sending','uncertain','review'))
  AND (a.lease_until IS NULL OR a.lease_until<now()) AND (a.next_check<=now() OR EXISTS(
   SELECT 1 FROM tx11_asaas_events e WHERE e.connection_id=a.connection_id AND e.reconciled_at IS NULL AND e.payload#>>'{payment,id}'=a.external_id))
  ORDER BY a.next_check,a.id FOR UPDATE OF a SKIP LOCKED LIMIT 1`)).rows[0];
 if(!row)return null;
 const runToken=crypto.randomUUID();await db.query("UPDATE tx11_asaas_charges SET run_token=$2,lease_until=now()+interval '2 minutes' WHERE id=$1",[row.id,runToken]);
 const connection=(await db.query('SELECT * FROM tx11_asaas_connections WHERE company_id=$1 AND id=$2',[row.company_id,row.connection_id])).rows[0];
 const customer=(await db.query('SELECT * FROM tx11_asaas_customers WHERE company_id=$1 AND id=$2 AND connection_id=$3',[row.company_id,row.customer_link_id,row.connection_id])).rows[0];
 const cursor=(await db.query("SELECT max(id) id FROM tx11_asaas_events WHERE connection_id=$1 AND reconciled_at IS NULL AND payload#>>'{payment,id}'=$2",[row.connection_id,row.external_id])).rows[0].id;
 return {...row,run_token:runToken,connection,customer,eventCursor:cursor};
 });}
async function authorizeSend(engine,charge,resource){return tx(engine,async db=>{
 await db.query('SELECT pg_advisory_xact_lock($1)',[String(820000000+Number(charge.company_id))]);
 const c=context(engine,db,charge),connection=(await db.query('SELECT * FROM tx11_asaas_connections WHERE company_id=$1 AND id=$2 FOR UPDATE',[charge.company_id,charge.connection_id])).rows[0];
 must(connection&&Number(connection.revision)===Number(charge.connection.revision),'A configuração mudou.',null,409);await receivables.mapping(c,connection);
 const user=(await db.query("SELECT 1 FROM tx11_memberships m JOIN tx11_users u ON u.id=m.user_id WHERE m.company_id=$1 AND m.user_id=$2 AND m.active AND u.verified_at IS NOT NULL AND (m.roles @> '[\"financeiro\"]'::jsonb OR m.roles @> '[\"administrador\"]'::jsonb)",[charge.company_id,charge.requested_by])).rows.length;must(user,'Solicitante sem permissão atual.',null,403);
 const {row}=await receivables.due(c,charge.source_type,charge.source_id,charge.due_sequence);must(D(row.balance).eq(charge.amount),'Saldo da parcela mudou.',null,409);
 const current=(await db.query('SELECT * FROM tx11_asaas_charges WHERE company_id=$1 AND id=$2 AND run_token=$3 FOR UPDATE',[charge.company_id,charge.id,charge.run_token])).rows[0];must(current,'Tentativa substituída.',null,409);
 if(resource==='customer'){
  const result=await db.query("UPDATE tx11_asaas_customers SET state='sending',updated_at=now() WHERE company_id=$1 AND id=$2 AND state='queued' RETURNING id",[charge.company_id,charge.customer_link_id]);return !!result.rows.length;
 }
 const result=await db.query("UPDATE tx11_asaas_charges SET state='sending',send_started=true,updated_at=now() WHERE company_id=$1 AND id=$2 AND run_token=$3 AND NOT send_started RETURNING id",[charge.company_id,charge.id,charge.run_token]);return !!result.rows.length;
 });}
async function findRemote(api,resource,reference){
 const data=await api('/'+resource+'?'+new URLSearchParams({externalReference:reference,limit:'2',offset:'0'}));
 if(!Array.isArray(data.data)||data.hasMore||data.data.length>1)throw problem('AMBIGUOUS_REMOTE');
 if(data.data.length&&data.data[0].externalReference!==reference)throw problem('PROVIDER_DATA_INVALID');return data.data[0]||null;
}
async function ensureCustomer(engine,charge,api){
 const customer=charge.customer;if(customer.state==='failed')throw problem('CUSTOMER_FAILED');
 if(customer.external_id)return customer.external_id;
 let remote=await findRemote(api,'customers',customer.external_reference);
 if(!remote){
  if(customer.state!=='queued')throw problem('CUSTOMER_UNCERTAIN');
  if(!await authorizeSend(engine,charge,'customer'))throw problem('CUSTOMER_UNCERTAIN');
  try{remote=await api('/customers',{method:'POST',body:{...customer.payload,externalReference:customer.external_reference}});}
  catch(e){const definitive=e.httpStatus===400||e.httpStatus===422;await engine.pool.query('UPDATE tx11_asaas_customers SET state=$3,error_code=$4,updated_at=now() WHERE company_id=$1 AND id=$2',[charge.company_id,customer.id,definitive?'failed':'uncertain',definitive?'REQUEST_REJECTED':'CUSTOMER_UNCERTAIN']);throw problem(definitive?'CUSTOMER_FAILED':'CUSTOMER_UNCERTAIN');}
 }
 if(!idOK(remote.id,'cus')||remote.deleted||String(remote.cpfCnpj||'').replace(/\D/g,'')!==customer.payload.cpfCnpj)throw problem('PROVIDER_DATA_INVALID');
 await engine.pool.query("UPDATE tx11_asaas_customers SET external_id=$3,state='linked',error_code=NULL,updated_at=now() WHERE company_id=$1 AND id=$2",[charge.company_id,customer.id,remote.id]);return remote.id;
}
async function apply(engine,charge,payment,customerId){return tx(engine,async db=>{
 await db.query('SELECT pg_advisory_xact_lock($1)',[String(820000000+Number(charge.company_id))]);
 const current=(await db.query('SELECT * FROM tx11_asaas_charges WHERE company_id=$1 AND id=$2 AND run_token=$3 FOR UPDATE',[charge.company_id,charge.id,charge.run_token])).rows[0];if(!current)return {discarded:true};
 const connection=(await db.query('SELECT environment,status,receivables_enabled FROM tx11_asaas_connections WHERE company_id=$1 AND id=$2',[charge.company_id,charge.connection_id])).rows[0];
 // Keep a known external ID even if the operator paused during the network call.
 must(idOK(payment.id,'pay'),'ID de cobrança inválido.',null,409);
 await db.query('UPDATE tx11_asaas_charges SET external_id=$3 WHERE company_id=$1 AND id=$2',[charge.company_id,charge.id,payment.id]);
 const valid=payment.externalReference===charge.external_reference&&payment.customer===customerId&&payment.billingType===charge.billing_type&&money(payment.value).eq(charge.amount)&&String(payment.dueDate)===day(charge.due_date);
 if(!valid)throw problem('PROVIDER_DATA_INVALID');
 const net=payment.netValue===null||payment.netValue===undefined?null:money(payment.netValue);if(net&&(net.gt(charge.amount)||net.lt(0)))throw problem('PROVIDER_DATA_INVALID');
 const restored=current.state==='cancelled'&&!payment.deleted;
 let state=current.payment_id?'settled':'issued',error=null;
 const status=String(payment.status||'UNKNOWN').slice(0,100);
 if(!['PENDING','OVERDUE','CONFIRMED','RECEIVED'].includes(status)||payment.deleted){state='review';error='PROVIDER_REVIEW';}
 if(current.payment_id&&status!=='RECEIVED'){state='review';error='SETTLED_CHANGED';}
 if(restored){state='review';error='REMOTE_RESTORED';}
 if(status==='RECEIVED'&&!current.payment_id&&!payment.deleted&&!restored){
  try{
   await db.query('SAVEPOINT asaas_posting');
   must(connection.environment==='sandbox'&&connection.status==='verified'&&connection.receivables_enabled,'Conexão pausada.',null,409);
   const c=context(engine,db,charge),{source,row}=await receivables.due(c,charge.source_type,charge.source_id,charge.due_sequence);
   must(D(row.balance).eq(charge.amount),'Saldo divergente.',null,409);must(net!==null,'Tarifa desconhecida.',null,409);
   const paidDate=date(payment.paymentDate,'payment_date'),creditDate=date(payment.creditDate||payment.paymentDate,'credit_date');must(paidDate<=today()&&creditDate<=today(),'Data futura.',null,409);
   await finance.open(c,paidDate);await finance.open(c,creditDate);await finance.account(c,charge.bank_account_id);await finance.category(c,charge.income_category_id,'receber');await finance.category(c,charge.fee_category_id,'pagar');
   const recorded=await c.put('finance_payment',{source_type:charge.source_type,source_id:Number(charge.source_id),due_sequence:charge.due_sequence,amount:str(charge.amount),paid_date:paidDate,reference:'Asaas Sandbox · '+payment.id,reason:'Recebimento conciliado por consulta autenticada ao Asaas Sandbox',actor:'Asaas · conciliação',asaas_charge_id:Number(charge.id)});
   await db.query("UPDATE tx11_bank_entries SET paid_date=$3 WHERE company_id=$1 AND source_type='finance_payment' AND source_id=$2",[charge.company_id,recorded.id,creditDate]);
   const fee=D(charge.amount).minus(net);if(fee.gt(0))await db.query("INSERT INTO tx11_bank_entries(company_id,account_id,category_id,amount,paid_date,description,source_type,source_id) VALUES($1,$2,$3,$4,$5,$6,'asaas_fee',$7)",[charge.company_id,charge.bank_account_id,charge.fee_category_id,fee.negated().toFixed(2),creditDate,'Tarifa Asaas Sandbox · '+payment.id,charge.id]);
   await c.put(charge.source_type,{...source,finance_revision:(source.finance_revision||0)+1},source.id);
   await db.query('UPDATE tx11_asaas_charges SET payment_id=$3 WHERE company_id=$1 AND id=$2',[charge.company_id,charge.id,recorded.id]);
   await c.audit('asaas.recebimento_conciliado',charge.source_type+':'+charge.source_id,{charge_id:Number(charge.id),payment_id:recorded.id,gross:D(charge.amount).toFixed(2),fee:fee.toFixed(2),net:net.toFixed(2),environment:'sandbox'},'Resultado consultado no Asaas; sem depender apenas do webhook.');
   await db.query('RELEASE SAVEPOINT asaas_posting');state='settled';
  }catch(e){await db.query('ROLLBACK TO SAVEPOINT asaas_posting');state='review';error='FINANCE_REVIEW';}
 }
 if(current.payment_id&&net!==null&&current.provider_net!==null&&!net.eq(current.provider_net)){state='review';error='SETTLED_CHANGED';}
 await db.query(`UPDATE tx11_asaas_charges SET state=$3,provider_status=$4,provider_net=$5,invoice_url=$6,bank_slip_url=$7,error_code=$8,next_check=now()+interval '15 minutes',updated_at=now() WHERE company_id=$1 AND id=$2`,[charge.company_id,charge.id,state,status,net?.toFixed(2)??null,safeUrl(payment.invoiceUrl),safeUrl(payment.bankSlipUrl),error]);
 if(charge.eventCursor)await db.query('UPDATE tx11_asaas_events SET reconciled_at=now() WHERE connection_id=$1 AND id<=$2 AND payload#>>\'{payment,id}\'=$3',[charge.connection_id,charge.eventCursor,payment.id]);
 const lifecycle=await require('./asaas-lifecycle').reconcile(context(engine,db,charge),current,payment);
 return lifecycle||{state,error};
 });}
async function processOne(engine){
 if(process.env.TUXTECH_ASAAS_WORKER_ENABLED==='false')return {disabled:true};const charge=await claim(engine);if(!charge)return {processed:false};
 let error=null,result;
 try{
  const key=engine.decrypt(charge.connection.api_key_cipher),api=(resource,options={})=>request('sandbox',key,resource,{fetchImpl:engine.options?.asaasFetch||globalThis.fetch,...options});
  const customerId=await ensureCustomer(engine,charge,api);
  let payment;
  try{payment=charge.external_id?await api('/payments/'+charge.external_id):await findRemote(api,'payments',charge.external_reference);}
  catch(e){if(e.httpStatus===404&&charge.state==='cancelled'){await engine.pool.query("UPDATE tx11_asaas_events SET reconciled_at=now() WHERE connection_id=$1 AND payload#>>'{payment,id}'=$2 AND event_type='PAYMENT_DELETED'",[charge.connection_id,charge.external_id]);return {processed:true,state:'cancelled'};}throw e;}
  if(!payment){
   if(charge.send_started)throw problem('CHARGE_UNCERTAIN');
   if(!await authorizeSend(engine,charge,'charge'))throw problem('CHARGE_UNCERTAIN');
   try{payment=await api('/payments',{method:'POST',body:{customer:customerId,billingType:charge.billing_type,value:Number(charge.amount),dueDate:day(charge.due_date),externalReference:charge.external_reference,description:'ERP · '+charge.source_type+' '+charge.source_id+' · parcela '+charge.due_sequence,interest:{value:0},fine:{value:0},discount:{value:0,type:'FIXED'}}});}
   catch(e){throw problem(e.httpStatus===400||e.httpStatus===422?'REQUEST_REJECTED':'CHARGE_UNCERTAIN');}
  }
  result=await apply(engine,charge,payment,customerId);
  if(result?.state==='issued'&&idOK(payment.id,'pay')&&['PENDING','OVERDUE'].includes(payment.status)){
   try{
    const code=await api('/payments/'+payment.id+(charge.billing_type==='PIX'?'/pixQrCode':'/identificationField'));
    const text=charge.billing_type==='PIX'?code.payload:code.identificationField;
    if(typeof text==='string'&&text.length<=4096){const image=charge.billing_type==='PIX'&&typeof code.encodedImage==='string'&&code.encodedImage.length<=180000&&/^[A-Za-z0-9+/=]+$/.test(code.encodedImage)?code.encodedImage:null;await engine.pool.query('UPDATE tx11_asaas_charges SET payment_code=$3,qr_image=$4 WHERE company_id=$1 AND id=$2 AND run_token=$5',[charge.company_id,charge.id,text,image,charge.run_token]);}
   }catch{/* Code retrieval is read-only and can be requested again without reissuing. */}
  }
 }catch(e){
  const codes=['AUTH_REJECTED','RATE_LIMITED','NETWORK_UNAVAILABLE','INVALID_RESPONSE','RESPONSE_TOO_LARGE','CUSTOMER_UNCERTAIN','CUSTOMER_FAILED','CHARGE_UNCERTAIN','REQUEST_REJECTED','AMBIGUOUS_REMOTE','PROVIDER_DATA_INVALID'];error=codes.includes(e.code)?e.code:'OPERATION_REVIEW';
  // An inconclusive read must never reset the durable send boundary.
  await engine.pool.query(`UPDATE tx11_asaas_charges SET state=CASE WHEN external_id IS NOT NULL THEN 'review' WHEN $3 IN ('REQUEST_REJECTED','CUSTOMER_FAILED') THEN 'failed' WHEN state IN ('sending','uncertain') OR $3 IN ('CUSTOMER_UNCERTAIN','CHARGE_UNCERTAIN') THEN 'uncertain' ELSE 'review' END,error_code=$3,updated_at=now() WHERE company_id=$1 AND id=$2 AND run_token=$4`,[charge.company_id,charge.id,error,charge.run_token]);
 }finally{
  await engine.pool.query("UPDATE tx11_asaas_charges SET run_token=NULL,lease_until=NULL,next_check=now()+interval '15 minutes' WHERE company_id=$1 AND id=$2 AND run_token=$3",[charge.company_id,charge.id,charge.run_token]);
 }
 return {processed:true,...result,error:error||result?.error||null};
}
module.exports={processOne,apply,safeUrl};
