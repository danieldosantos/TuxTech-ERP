'use strict';
const {test,before,beforeEach,after}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),Module=require('node:module');
const load=Module._load;Module._load=function(name,...args){if(name==='pg')return {Pool:class{}};return load.call(this,name,...args);};
const {Engine,Context,D,today,hash}=require('../runtime/core');Module._load=load;
const {PGlite}=require('@electric-sql/pglite'),worker=require('../runtime/asaas-charge-worker'),hooks=require('../runtime/asaas-webhooks'),client=require('../runtime/asaas-client'),operationWorker=require('../runtime/asaas-operation-worker');
let pg,db,engine,users=[],companies=[],accounts=[],income=[],fees=[],connection,customer,sale,provider;
const apiKey='$aact_hmlg_synthetic-key-for-tests-only',webhookToken='synthetic_webhook_token_abcdefghijklmnopqrstuvwxyz123456';
before(async()=>{
 pg=new PGlite();await pg.waitReady;for(const file of fs.readdirSync(path.join(__dirname,'../runtime/sql')).filter(f=>f.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(path.join(__dirname,'../runtime/sql',file),'utf8'));
 db={async query(sql,args=[]){const result=await pg.query(sql,args);return {...result,rowCount:result.affectedRows};},release(){}};
 for(let i=0;i<2;i++){
  companies.push((await db.query('INSERT INTO tx11_companies(data) VALUES($1) RETURNING id',[{name:'Empresa de homologação '+i}])).rows[0].id);
  users.push((await db.query('INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *',['Financeiro '+i,`recebivel${i}@example.invalid`,'unused',companies[i]])).rows[0]);
  await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[i],users[i].id,'["administrador"]']);
  accounts.push((await db.query("INSERT INTO tx11_bank_accounts(company_id,name,kind) VALUES($1,'Asaas Sandbox','banco') RETURNING id",[companies[i]])).rows[0].id);
  income.push((await db.query("INSERT INTO tx11_finance_categories(company_id,name,direction) VALUES($1,'Recebimentos','receber') RETURNING id",[companies[i]])).rows[0].id);
  fees.push((await db.query("INSERT INTO tx11_finance_categories(company_id,name,direction) VALUES($1,'Tarifas','pagar') RETURNING id",[companies[i]])).rows[0].id);
 }
 users.push((await db.query('INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *',['Aprovador','aprovador@example.invalid','unused',companies[0]])).rows[0]);
 await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[0],users[2].id,'["financeiro","gestor"]']);
 engine=new Engine({pool:{...db,async connect(){return db;}},key:'receivables-isolated-test-master-key-12345',publicUrl:'https://erp.example.invalid'});
});
after(()=>pg?.close());
async function seed(type,data,index=0){return {...data,id:Number((await db.query('INSERT INTO tx11_records(company_id,type,data) VALUES($1,$2,$3) RETURNING id',[companies[index],type,data])).rows[0].id)};}
async function ctx(index=0){return new Context(engine,db,{user:users[index]},{method:'POST',body:{bank_account_id:accounts[index],category_id:income[index]}}).attach();}
async function run(route,body={},index=0,method='POST'){
 const session={user:users[index],csrf:'synthetic-csrf'};return (await engine.runRequest({method,path:route,query:{},body:method==='GET'?{}:{request_id:crypto.randomUUID(),reason:'Teste de recebíveis em homologação',...body},headers:{'x-csrf-token':session.csrf},session})).data;
}
async function charge(body={}){return run('/financeiro/asaas',{connection_id:connection.id,source_type:'sale',source_id:sale.id,due_sequence:1,billing_type:'PIX',due_date:today(),finance_revision:0,...body});}
async function current(){return (await db.query('SELECT * FROM tx11_asaas_charges ORDER BY id LIMIT 1')).rows[0];}
async function ready(){await db.query("UPDATE tx11_asaas_charges SET next_check=now()-interval '1 second'");}
async function cycle(){await ready();return worker.processOne(engine);}
async function balances(){return require('../runtime/finance-agreements').rows(await ctx(),'sale',await (await ctx()).get('sale',sale.id));}
function mockProvider(){
 const p={deletes:[],refundTimeout:false,deleteTimeout:false,refundPending:false,refundRejected:false,customers:new Map(),payments:new Map(),posts:[],customerTimeout:false,paymentTimeout:false,noRecovery:false,received:false,confirmed:false};
 p.fetch=async(raw,options)=>{
  const url=new URL(raw),resource=url.pathname.replace('/v3','');let data;
  assert.equal(url.origin,'https://api-sandbox.asaas.com');assert.equal(options.headers.access_token,apiKey);assert.equal(options.redirect,'error');
  if(options.method==='DELETE'){
   const payment=p.payments.get(resource.split('/')[2]);p.deletes.push(payment.id);payment.deleted=true;
   if(p.deleteTimeout){p.deleteTimeout=false;throw Error('lost delete response');}
   data={id:payment.id,deleted:true};
  }else if(options.method==='POST'){
   const b=JSON.parse(options.body);p.posts.push({resource,body:b});
   if(resource.endsWith('/refund')){
    if(p.refundRejected)return new Response('{}',{status:400});
    const payment=p.payments.get(resource.split('/')[2]);payment.refunds=payment.refunds||[];
    payment.refunds.push({dateCreated:today()+' 10:00:00',value:b.value,description:b.description,status:p.refundPending?'PENDING':'DONE',transactionReceiptUrl:'https://www.asaas.com/comprovantes/test'});
    const done=payment.refunds.filter(r=>r.status==='DONE').reduce((sum,r)=>sum+r.value,0);payment.status=done>=payment.value?'REFUNDED':done>0?'PARTIALLY_REFUNDED':'REFUND_IN_PROGRESS';
    data=payment;if(p.refundTimeout){p.refundTimeout=false;throw Error('lost refund response');}
   }else if(resource==='/customers'){
    data={...b,id:'cus_'+(p.customers.size+1)};p.customers.set(data.id,data);assert.equal(b.notificationDisabled,true);assert.equal(b.email,undefined);assert.equal(b.mobilePhone,undefined);
    if(p.customerTimeout){p.customerTimeout=false;throw Error('simulated lost customer response');}
   }else if(resource==='/payments'){
    data={...b,id:'pay_'+(p.payments.size+1),status:p.received?'RECEIVED':p.confirmed?'CONFIRMED':'PENDING',netValue:Number(D(b.value).minus(2).toFixed(2)),paymentDate:today(),creditDate:today(),invoiceUrl:'https://sandbox.asaas.com/i/test',bankSlipUrl:'https://sandbox.asaas.com/b/pdf'};p.payments.set(data.id,data);
    if(p.paymentTimeout){p.paymentTimeout=false;throw Error('simulated lost payment response');}
   }else throw Error('Unexpected external mutation '+resource);
  }else if(resource==='/customers')data={data:[...p.customers.values()].filter(x=>x.externalReference===url.searchParams.get('externalReference')),hasMore:false};
  else if(resource==='/payments')data={data:p.noRecovery?[]:[...p.payments.values()].filter(x=>x.externalReference===url.searchParams.get('externalReference')),hasMore:false};
  else if(resource.endsWith('/pixQrCode'))data={payload:'SANDBOX-PIX-CODE',encodedImage:'aGVsbG8='};
  else if(resource.endsWith('/identificationField'))data={identificationField:'12345678901234567890123456789012345678901234567'};
  else if(resource.startsWith('/payments/'))data=p.payments.get(resource.split('/')[2]);
  else throw Error('Unexpected GET '+resource);
  return new Response(JSON.stringify(data),{status:200});
 };return p;
}
beforeEach(async()=>{
 await pg.exec('TRUNCATE tx11_asaas_connections,tx11_asaas_events,tx11_asaas_jobs,tx11_records,tx11_bank_entries,tx11_finance_closings RESTART IDENTITY CASCADE');
 await db.query('UPDATE tx11_memberships SET active=true,roles=$1',['["administrador"]']);await db.query('UPDATE tx11_bank_accounts SET active=true');
 connection=(await db.query("INSERT INTO tx11_asaas_connections(company_id,environment,name,expected_document,api_key_cipher,webhook_token_hash,webhook_id,status,verified_at,created_by,receivables_enabled,bank_account_id,income_category_id,fee_category_id) VALUES($1,'sandbox','Conta teste','52998224725',$2,$3,$4,'verified',now(),$5,true,$6,$7,$8) RETURNING *",[companies[0],engine.encrypt(apiKey),hash(webhookToken),crypto.randomUUID(),users[0].id,accounts[0],income[0],fees[0]])).rows[0];
 customer=await seed('clientes',{name:'Cliente sintético',document:'52998224725',person_type:'pf',active:true});
 sale=await seed('sale',{status:'confirmado',number:'VD-TESTE',title:'Venda sintética',customer_id:customer.id,customer:customer.name,amount:'100.00',finance_revision:0,snapshot:{sale_total:'100.00',customer:{id:customer.id,name:customer.name},items:[]},payment_plan:{dues:[{sequence:1,amount:'100.00',due_date:today()}]}});
 provider=mockProvider();engine.options.asaasFetch=provider.fetch;
});

async function life(action,body={}){const a=await current();return run('/financeiro/asaas/'+a.id+'/'+action,{revision:a.lifecycle_revision,...body});}
async function latestOperation(){return (await db.query('SELECT * FROM tx11_asaas_operations ORDER BY id DESC LIMIT 1')).rows[0];}
async function approve(){const op=await latestOperation();return run('/financeiro/asaas/operacoes/'+op.id+'/aprovar',{},2);}
async function opCycle(){await db.query("UPDATE tx11_asaas_operations SET next_check=now()-interval '1 second'");return operationWorker.processOne(engine);}
async function paid(){await charge();provider.received=true;assert.equal((await cycle()).state,'settled');}
const refundPosts=()=>provider.posts.filter(p=>p.resource.endsWith('/refund')).length;
test('cancelamento confirmado libera o saldo sem cancelar documento ou apagar histórico',async()=>{
 await charge();await cycle();await life('cancelar');assert.equal((await opCycle()).state,'cancelled');assert.equal(provider.deletes.length,1);assert.equal((await latestOperation()).status,'confirmed');assert(D((await balances())[0].balance).eq(100));
 const c=await ctx();await c.put('sale',{...await c.get('sale',sale.id),status:'cancelado'},sale.id);assert.equal((await c.get('sale',sale.id)).status,'cancelado');
});
test('cancelamento após resposta perdida só consulta, sem segundo DELETE',async()=>{
 await charge();await cycle();await life('cancelar');provider.deleteTimeout=true;assert.equal((await opCycle()).state,'cancelled');await opCycle();assert.equal(provider.deletes.length,1);
});
test('pagamento ocorrido antes do DELETE impede cancelamento e concilia recebimento',async()=>{
 await charge();await cycle();await life('cancelar');provider.payments.get('pay_1').status='RECEIVED';assert.equal((await opCycle()).error,'CANCEL_ALREADY_PAID');assert.equal(provider.deletes.length,0);assert(D((await balances())[0].balance).eq(0));
});
test('solicitante não aprova o próprio reembolso e outra empresa não decide',async()=>{
 await paid();await life('estornar',{amount:'30',disposition:'reopen'});const op=await latestOperation();assert.equal(op.status,'awaiting_approval');
 await assert.rejects(run('/financeiro/asaas/operacoes/'+op.id+'/aprovar'),e=>e.status===403);await assert.rejects(run('/financeiro/asaas/operacoes/'+op.id+'/aprovar',{},1),e=>e.status===404);assert.equal((await opCycle()).processed,false);assert.equal(refundPosts(),0);
});
test('estorno parcial reabre só o valor devolvido e preserva tarifa original',async()=>{
 await paid();await life('estornar',{amount:'30',disposition:'reopen'});await approve();assert.equal((await opCycle()).state,'partially_refunded');assert.equal((await latestOperation()).status,'confirmed');assert(D((await balances())[0].balance).eq(30));
 const entries=(await db.query('SELECT amount FROM tx11_bank_entries ORDER BY id')).rows;assert.deepEqual(entries.map(x=>x.amount),['100.00','-2.00','-30.00']);assert.equal((await current()).refunded_total,'30.00');
 await cycle();await opCycle();assert.equal(refundPosts(),1);assert.equal((await db.query('SELECT count(*)::int n FROM tx11_asaas_refund_effects')).rows[0].n,1);
});
test('estorno parcial com abatimento não cria dívida nem crédito duplicado',async()=>{
 await paid();await life('estornar',{amount:'30',disposition:'abatement'});await approve();assert.equal((await opCycle()).state,'partially_refunded');const due=(await balances())[0];assert(D(due.balance).eq(0));assert(D(due.cash_paid).eq(70));assert(D(due.noncash_settled).eq(30));assert.equal((await db.query("SELECT count(*)::int n FROM tx11_records WHERE type='financial_credit'")).rows[0].n,0);
});
test('reembolso total reabre parcela, permite cancelar venda e mantém custo da tarifa',async()=>{
 await paid();await life('estornar',{amount:'100',disposition:'reopen'});await approve();assert.equal((await opCycle()).state,'refunded');assert(D((await balances())[0].balance).eq(100));
 const c=await ctx(),old=await c.get('sale',sale.id);await c.put('sale',{...old,status:'cancelado'},sale.id);assert.equal((await c.get('sale',sale.id)).status,'cancelado');
 assert(D((await db.query('SELECT sum(amount) total FROM tx11_bank_entries')).rows[0].total).eq(-2));
});
test('PENDING não altera caixa, DONE posterior ajusta sem reenviar',async()=>{
 await paid();provider.refundPending=true;await life('estornar',{amount:'40',disposition:'reopen'});await approve();await opCycle();assert.equal((await latestOperation()).status,'uncertain');assert(D((await balances())[0].balance).eq(0));
 provider.payments.get('pay_1').refunds[0].status='DONE';provider.payments.get('pay_1').status='PARTIALLY_REFUNDED';assert.equal((await opCycle()).state,'partially_refunded');assert(D((await balances())[0].balance).eq(40));assert.equal(refundPosts(),1);
});
test('resposta perdida de estorno com DONE é conciliada uma vez',async()=>{
 await paid();await life('estornar',{amount:'25',disposition:'reopen'});await approve();provider.refundTimeout=true;assert.equal((await opCycle()).state,'partially_refunded');await cycle();assert.equal(refundPosts(),1);assert(D((await balances())[0].balance).eq(25));
});
test('resultado incerto sem estorno no recurso nunca repete POST',async()=>{
 await paid();await life('estornar',{amount:'25',disposition:'reopen'});await approve();const original=provider.fetch;engine.options.asaasFetch=async(url,options)=>{if(options.method==='POST'&&url.endsWith('/refund')){provider.posts.push({resource:'/payments/pay_1/refund',body:JSON.parse(options.body)});throw Error('lost before outcome known');}return original(url,options);};
 await opCycle();await opCycle();assert.equal(refundPosts(),1);assert.equal((await latestOperation()).status,'uncertain');assert(D((await balances())[0].balance).eq(0));
});
test('estorno acima do saldo é bloqueado; segunda intenção pendente não reserva outra saída',async()=>{
 await paid();await assert.rejects(life('estornar',{amount:'101',disposition:'reopen'}),e=>e.status===409);await life('estornar',{amount:'70',disposition:'reopen'});await assert.rejects(life('estornar',{amount:'20',disposition:'reopen'}),e=>e.status===409);assert.equal(refundPosts(),0);
});
test('liberação só ocorre antes da fronteira de envio; permite uma nova intenção',async()=>{
 await charge();await life('liberar-sem-envio',{confirmed:true});assert.equal((await current()).state,'released');await charge({billing_type:'BOLETO'});assert.equal((await db.query('SELECT count(*)::int n FROM tx11_asaas_charges')).rows[0].n,2);assert.equal(provider.posts.length,0);
});
test('intenção incerta não é liberada por afirmação manual de ausência',async()=>{
 await charge();provider.paymentTimeout=true;await cycle();await assert.rejects(life('liberar-sem-envio',{confirmed:true}),e=>e.status===409);
});
test('revogação do aprovador antes do envio bloqueia reembolso',async()=>{
 await paid();await life('estornar',{amount:'20',disposition:'reopen'});await approve();await db.query('UPDATE tx11_memberships SET active=false WHERE user_id=$1',[users[2].id]);await opCycle();assert.equal(refundPosts(),0);assert.equal((await latestOperation()).status,'review');
});
test('estorno externo exige adoção aprovada e nunca faz nova transferência',async()=>{
 await paid();const payment=provider.payments.get('pay_1');payment.refunds=[{dateCreated:today()+' 09:00:00',status:'DONE',value:15,description:'Estorno pelo painel',transactionReceiptUrl:null}];payment.status='PARTIALLY_REFUNDED';assert.equal((await cycle()).error,'EXTERNAL_REFUND_REVIEW');
 const remote=(await current()).provider_refunds[0];await life('reconhecer-estorno',{refund_key:remote.key,amount:'15',disposition:'reopen'});await approve();assert.equal((await opCycle()).state,'partially_refunded');assert(D((await balances())[0].balance).eq(15));assert.equal(refundPosts(),0);
 await assert.rejects(life('reconhecer-estorno',{refund_key:remote.key,amount:'15',disposition:'reopen'}),e=>e.status===409);
});
test('Pix estornado duas vezes parcialmente fecha R$100 sem arredondamento extra',async()=>{
 await paid();for(const amount of ['33.33','66.67']){await life('estornar',{amount,disposition:'reopen'});await approve();await opCycle();}assert.equal((await current()).state,'refunded');assert.equal((await current()).refunded_total,'100.00');assert(D((await balances())[0].balance).eq(100));
});
test('novo recebimento do saldo reaberto gera nova intenção sem reusar cobrança antiga',async()=>{
 await paid();await life('estornar',{amount:'30',disposition:'reopen'});await approve();await opCycle();const c=await ctx(),source=await c.get('sale',sale.id);await charge({finance_revision:source.finance_revision});assert.equal((await db.query('SELECT count(*)::int n FROM tx11_asaas_charges')).rows[0].n,2);
});
test('recusa de estorno não altera recebimento; outro gestor pode rejeitar solicitação',async()=>{
 await paid();await life('estornar',{amount:'20',disposition:'reopen'});let op=await latestOperation();await run('/financeiro/asaas/operacoes/'+op.id+'/rejeitar',{},2);assert.equal((await latestOperation()).status,'rejected');assert.equal((await opCycle()).processed,false);
 await life('estornar',{amount:'20',disposition:'reopen'});await approve();provider.refundRejected=true;assert.equal((await opCycle()).error,'OPERATION_REJECTED');assert.equal((await latestOperation()).status,'failed');assert(D((await balances())[0].balance).eq(0));
});
test('DONE em competência fechada preserva efeito pendente e aplica após reabertura sem novo estorno',async()=>{
 await paid();provider.refundPending=true;await life('estornar',{amount:'20',disposition:'reopen'});await approve();await opCycle();
 await db.query('INSERT INTO tx11_finance_closings(company_id,month,closed_by) VALUES($1,$2,$3)',[companies[0],today().slice(0,7),users[0].id]);provider.payments.get('pay_1').refunds[0].status='DONE';provider.payments.get('pay_1').status='PARTIALLY_REFUNDED';await opCycle();assert.equal((await latestOperation()).result_code,'REFUND_FINANCE_REVIEW');assert(D((await balances())[0].balance).eq(0));
 await db.query('DELETE FROM tx11_finance_closings');assert.equal((await opCycle()).state,'partially_refunded');assert(D((await balances())[0].balance).eq(20));assert.equal(refundPosts(),1);
});
test('vínculo assistido confere ID/ref/cliente/valor, sem emitir outra cobrança',async()=>{
 await charge();provider.paymentTimeout=true;await cycle();const a=await current();assert.equal(a.external_id,null);await life('vincular',{external_id:'pay_1'});assert.equal((await opCycle()).state,'recovered');assert.equal((await current()).external_id,'pay_1');assert.equal(provider.posts.filter(x=>x.resource==='/payments').length,1);
});
test('vínculo assistido rejeita valor externo adulterado',async()=>{
 await charge();provider.paymentTimeout=true;await cycle();provider.payments.get('pay_1').value=101;await life('vincular',{external_id:'pay_1'});assert.equal((await opCycle()).error,'OPERATION_PRECONDITION');assert.equal((await current()).external_id,null);
});
test('cobrança cancelada e reemitida restaurada externamente é sinalizada sem conflito de índice',async()=>{
 await charge();await cycle();await life('cancelar');await opCycle();const c=await ctx();await charge({finance_revision:(await c.get('sale',sale.id)).finance_revision});
 provider.payments.get('pay_1').deleted=false;await db.query("UPDATE tx11_asaas_charges SET next_check=CASE WHEN id=1 THEN now()-interval '1 hour' ELSE now()+interval '1 hour' END");assert.equal((await worker.processOne(engine)).error,'REMOTE_RESTORED');assert.equal((await current()).state,'review');
});
test('o recebimento original e os ajustes do estorno não podem ser estornados manualmente',async()=>{
 await paid();await life('estornar',{amount:'20',disposition:'abatement'});await approve();await opCycle();const c=await ctx(),a=await current();await assert.rejects(c.put('finance_payment',{source_type:'sale',source_id:sale.id,amount:'100',reversal_id:a.payment_id,paid_date:today()}),e=>e.status===409);
 const adjustment=(await db.query("SELECT id,data FROM tx11_records WHERE type='financial_settlement'")).rows[0];await assert.rejects(c.put('financial_settlement',{...adjustment.data,amount:'-20',reversal_of:Number(adjustment.id)}),e=>e.status===409);
});
test('abatimento concilia detalhe da venda, consulta SQL e financeiro gerencial com a mesma definição',async()=>{
 await paid();await life('estornar',{amount:'30',disposition:'abatement'});await approve();await opCycle();const c=await ctx(),source=await c.get('sale',sale.id);const details=await require('../runtime/payment-plan').details(c,'sale',source);assert(D(details[0].balance).eq(0));const sql=(await db.query("SELECT balance FROM tx11_finance_dues WHERE company_id=$1 AND source_type='sale' AND source_id=$2",[companies[0],sale.id])).rows[0];assert(D(sql.balance).eq(details[0].balance));
});
test('gestor sem papel financeiro consegue conferir e decidir a solicitação, sem emitir cobrança',async()=>{
 await paid();await life('estornar',{amount:'10',disposition:'reopen'});await db.query('UPDATE tx11_memberships SET roles=$2 WHERE user_id=$1',[users[2].id,'["gestor"]']);const a=await current();const page=await run('/financeiro/asaas/'+a.id,{},2,'GET');assert.equal(page.props.canFinance,false);assert.equal(page.props.canDecide,true);await approve();assert.equal((await latestOperation()).status,'queued');await assert.rejects(run('/financeiro/asaas',{},2),e=>e.status===403);
});
test('abatimento ajusta comissão existente proporcionalmente e não gera comissão nova',async()=>{
 const commission=await seed('commission',{source_type:'sale',source_id:sale.id,total:'10.00',sale_total:'100.00'});await seed('commission_due',{commission_id:commission.id,sequence:1,original_amount:'10.00',amount:'10.00'});await paid();await life('estornar',{amount:'30',disposition:'abatement'});await approve();await opCycle();const rows=(await db.query("SELECT data FROM tx11_records WHERE type='commission_due'")).rows;assert(D(rows[0].data.amount).eq(7));assert.equal((await db.query("SELECT count(*)::int n FROM tx11_records WHERE type='commission'")).rows[0].n,1);
});
test('exclusão externa de cobrança com indicação de recebimento não é tratada como dívida cancelada',async()=>{
 await charge();await cycle();provider.payments.get('pay_1').deleted=true;provider.payments.get('pay_1').status='RECEIVED';assert.equal((await cycle()).error,'DELETED_WITH_PAYMENT_REVIEW');assert.equal((await current()).state,'review');
});
test('estorno CANCELLED no provedor não reduz o recebimento',async()=>{
 await paid();provider.refundPending=true;await life('estornar',{amount:'20',disposition:'reopen'});await approve();await opCycle();provider.payments.get('pay_1').refunds[0].status='CANCELLED';provider.payments.get('pay_1').status='RECEIVED';await opCycle();assert.equal((await latestOperation()).status,'failed');assert(D((await balances())[0].balance).eq(0));assert.equal((await db.query('SELECT count(*)::int n FROM tx11_asaas_refund_effects')).rows[0].n,0);
});
test('cadastro recusado conclusivamente pode ser corrigido em nova intenção, sem apagar a tentativa anterior',async()=>{
 await charge();const original=provider.fetch;let rejected=false;engine.options.asaasFetch=async(url,options)=>{if(!rejected&&options.method==='POST'&&new URL(url).pathname==='/v3/customers'){rejected=true;return new Response('{}',{status:400});}return original(url,options);};await cycle();assert.equal((await current()).state,'failed');
 const c=await ctx();await c.put('clientes',{...customer,name:'Nome corrigido'},customer.id);await charge();await db.query("UPDATE tx11_asaas_charges SET next_check=CASE WHEN state='failed' THEN now()+interval '1 hour' ELSE now()-interval '1 hour' END");assert.equal((await worker.processOne(engine)).state,'issued');assert.equal(provider.customers.size,1);assert.equal([...provider.customers.values()][0].name,'Nome corrigido');assert.equal((await db.query('SELECT count(*)::int n FROM tx11_asaas_charges')).rows[0].n,2);
});
test('GET 404 depois de cancelamento confirmado mantém encerramento; 404 incerto não é prova de cancelamento',async()=>{
 await charge();await cycle();await life('cancelar');await opCycle();const original=provider.fetch;engine.options.asaasFetch=async(url,options)=>{if(options.method==='GET'&&new URL(url).pathname==='/v3/payments/pay_1')return new Response('{}',{status:404});return original(url,options);};assert.equal((await cycle()).state,'cancelled');assert.equal((await current()).state,'cancelled');assert.equal(provider.deletes.length,1);
});
test('GET 404 após DELETE sem resposta não confirma cancelamento nem dispara outro DELETE',async()=>{
 await charge();await cycle();await life('cancelar');let reads=0,deletes=0;const original=provider.fetch;engine.options.asaasFetch=async(url,options)=>{if(new URL(url).pathname==='/v3/payments/pay_1'){if(options.method==='DELETE'){deletes++;throw Error('outcome unknown');}if(options.method==='GET'&&++reads>1)return new Response('{}',{status:404});}return original(url,options);};await opCycle();await opCycle();assert.equal((await latestOperation()).status,'uncertain');assert.notEqual((await current()).state,'cancelled');assert.equal(deletes,1);
});
