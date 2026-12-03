'use strict';
const {test,before,beforeEach,after}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),Module=require('node:module');
const load=Module._load;Module._load=function(name,...args){if(name==='pg')return {Pool:class{}};return load.call(this,name,...args);};
const {Engine,Context,D,today,hash}=require('../runtime/core');Module._load=load;
const {PGlite}=require('@electric-sql/pglite'),worker=require('../runtime/asaas-charge-worker'),hooks=require('../runtime/asaas-webhooks'),client=require('../runtime/asaas-client');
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
 const p={customers:new Map(),payments:new Map(),posts:[],customerTimeout:false,paymentTimeout:false,noRecovery:false,received:false,confirmed:false};
 p.fetch=async(raw,options)=>{
  const url=new URL(raw),resource=url.pathname.replace('/v3','');let data;
  assert.equal(url.origin,'https://api-sandbox.asaas.com');assert.equal(options.headers.access_token,apiKey);assert.equal(options.redirect,'error');
  if(options.method==='POST'){
   const b=JSON.parse(options.body);p.posts.push({resource,body:b});
   if(resource==='/customers'){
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
test('intenção repetida conserva um registro; emissões são Pix com saldo e cliente vinculados',async()=>{
 const one=await charge(),two=await charge();assert.equal(one.redirect,two.redirect);assert.equal((await db.query('SELECT count(*)::int n FROM tx11_asaas_charges')).rows[0].n,1);
 const result=await cycle();assert.equal(result.state,'issued');const row=await current();assert.equal(row.payment_code,'SANDBOX-PIX-CODE');assert.equal(row.amount,'100.00');assert.equal(row.external_id,'pay_1');assert.equal(provider.posts.length,2);assert.equal(provider.posts[1].body.value,100);
 await cycle();assert.equal(provider.posts.length,2);
});
test('boleto obtém linha digitável; vínculos e produção são validados',async()=>{
 await charge({billing_type:'BOLETO'});assert.equal((await cycle()).state,'issued');assert.match((await current()).payment_code,/^\d{47}$/);
 await assert.rejects(run('/financeiro/asaas/1',{},1,'GET'),e=>e.status===404);
 await db.query("UPDATE tx11_asaas_connections SET environment='production'");await assert.rejects(charge(),e=>e.status===409);
 await assert.rejects(client.request('production','$aact_prod_synthetic-key-valid-length','/payments',{method:'POST',body:{},fetchImpl:async()=>{throw Error('must not reach provider');}}),e=>e.code==='MUTATION_DISABLED');
});
test('recebimento R$100 quita R$100, discrimina tarifa R$2 e caixa líquido R$98 uma única vez',async()=>{
 await charge();provider.received=true;const result=await cycle();assert.equal(result.state,'settled');assert(D((await balances())[0].balance).eq(0));
 const entries=(await db.query('SELECT * FROM tx11_bank_entries ORDER BY id')).rows;assert.equal(entries.length,2);assert.deepEqual(entries.map(x=>x.amount),['100.00','-2.00']);assert(D(entries.reduce((s,x)=>s.plus(x.amount),D(0))).eq(98));
 await cycle();assert.equal((await db.query("SELECT count(*)::int n FROM tx11_records WHERE type='finance_payment'")).rows[0].n,1);assert.equal((await db.query('SELECT count(*)::int n FROM tx11_bank_entries')).rows[0].n,2);
});
test('CONFIRMED não produz caixa; RECEIVED posterior baixa sem duplicar',async()=>{
 await charge();provider.confirmed=true;assert.equal((await cycle()).state,'issued');assert.equal((await db.query('SELECT count(*)::int n FROM tx11_bank_entries')).rows[0].n,0);assert(D((await balances())[0].balance).eq(100));
 provider.payments.get('pay_1').status='RECEIVED';assert.equal((await cycle()).state,'settled');assert(D((await balances())[0].balance).eq(0));
});
test('resposta perdida ao criar cliente é conciliada sem novo POST',async()=>{
 await charge();provider.customerTimeout=true;assert.equal((await cycle()).error,'CUSTOMER_UNCERTAIN');assert.equal(provider.posts.filter(x=>x.resource==='/customers').length,1);
 assert.equal((await cycle()).state,'issued');assert.equal(provider.posts.filter(x=>x.resource==='/customers').length,1);assert.equal(provider.posts.filter(x=>x.resource==='/payments').length,1);
});
test('resposta perdida ao criar cobrança é reconciliada sem novo POST',async()=>{
 await charge();provider.paymentTimeout=true;assert.equal((await cycle()).error,'CHARGE_UNCERTAIN');assert.equal((await current()).state,'uncertain');
 assert.equal((await cycle()).state,'issued');assert.equal(provider.posts.filter(x=>x.resource==='/payments').length,1);
});
test('cobrança incerta ausente da consulta nunca é reenviada automaticamente',async()=>{
 await charge();provider.paymentTimeout=true;await cycle();provider.noRecovery=true;for(let i=0;i<3;i++)assert.equal((await cycle()).error,'CHARGE_UNCERTAIN');assert.equal(provider.posts.filter(x=>x.resource==='/payments').length,1);
});
test('competência fechada preserva evento/saldo e permite conciliar após reabertura',async()=>{
 await charge();provider.received=true;await db.query('INSERT INTO tx11_finance_closings(company_id,month,closed_by) VALUES($1,$2,$3)',[companies[0],today().slice(0,7),users[0].id]);assert.equal((await cycle()).error,'FINANCE_REVIEW');assert(D((await balances())[0].balance).eq(100));assert.equal((await db.query('SELECT count(*)::int n FROM tx11_bank_entries')).rows[0].n,0);
 await db.query('DELETE FROM tx11_finance_closings');assert.equal((await cycle()).state,'settled');assert(D((await balances())[0].balance).eq(0));
});
test('financeiro manual, compensação e cancelamento são bloqueados com cobrança ativa',async()=>{
 await charge();const c=await ctx();
 await assert.rejects(c.put('finance_payment',{source_type:'sale',source_id:sale.id,due_sequence:1,amount:'100',paid_date:today()}),e=>e.status===409);
 await assert.rejects(c.put('financial_settlement',{source_type:'sale',source_id:sale.id,sequence:1,amount:'100'}),e=>e.status===409);
 await assert.rejects(c.put('sale',{...sale,status:'cancelado'},sale.id),e=>e.status===409);
 await c.put('sale',{...sale,title:'Apenas descrição revisada'},sale.id);
});
test('cadastro estrangeiro/CPF inválido, revisão antiga e conta de outra empresa são rejeitados',async()=>{
 await assert.rejects(charge({finance_revision:9}),e=>e.status===409);
 const c=await ctx();await c.put('clientes',{...customer,document:'11111111111'},customer.id);await assert.rejects(charge(),e=>e.status===422);
 await assert.rejects(run('/financeiro/asaas/configurar',{connection_id:connection.id,revision:1,enabled:true,confirmed:true,bank_account_id:accounts[1],income_category_id:income[0],fee_category_id:fees[0]}),e=>e.status===404);
});
test('webhook repetido apenas solicita conferência; consulta autenticada é a fonte financeira',async()=>{
 await charge();await cycle();const event={id:'evt_received',event:'PAYMENT_RECEIVED',payment:{id:'pay_1',value:999,netValue:999,status:'RECEIVED'}};
 await hooks.receive(engine,connection.webhook_id,webhookToken,event);await hooks.receive(engine,connection.webhook_id,webhookToken,event);assert.equal((await worker.processOne(engine)).state,'issued');assert(D((await balances())[0].balance).eq(100));
 provider.payments.get('pay_1').status='RECEIVED';await cycle();assert(D((await balances())[0].balance).eq(0));assert.equal((await db.query('SELECT count(*)::int n FROM tx11_asaas_events')).rows[0].n,1);
});
test('valor remoto divergente e líquido desconhecido não viram quitação',async()=>{
 await charge();await cycle();const payment=provider.payments.get('pay_1');payment.value=101;payment.status='RECEIVED';assert.equal((await cycle()).error,'PROVIDER_DATA_INVALID');assert(D((await balances())[0].balance).eq(100));
 payment.value=100;payment.netValue=null;assert.equal((await cycle()).error,'FINANCE_REVIEW');assert.equal((await db.query('SELECT count(*)::int n FROM tx11_bank_entries')).rows[0].n,0);
});
test('entrada paga limita cobrança ao saldo e parcelas de R$100 fecham em centavos',async()=>{
 const c=await ctx();await c.put('finance_payment',{source_type:'sale',source_id:sale.id,due_sequence:1,amount:'30.00',paid_date:today()});await charge();await cycle();assert.equal(provider.posts.find(x=>x.resource==='/payments').body.value,70);
});
test('três parcelas R$33,33/R$33,33/R$33,34 mantêm soma e um cliente remoto',async()=>{
 const c=await ctx();sale={...sale,payment_plan:{dues:[{sequence:1,amount:'33.33',due_date:today()},{sequence:2,amount:'33.33',due_date:today()},{sequence:3,amount:'33.34',due_date:today()}]}};await c.put('sale',sale,sale.id);
 for(let seq=1;seq<=3;seq++){await charge({due_sequence:seq});assert.equal((await worker.processOne(engine)).state,'issued');await db.query("UPDATE tx11_asaas_charges SET next_check=now()+interval '1 hour' WHERE external_id IS NOT NULL");}
 assert.equal(provider.posts.filter(x=>x.resource==='/customers').length,1);assert(D(provider.posts.filter(x=>x.resource==='/payments').reduce((s,x)=>s.plus(x.body.value),D(0))).eq(100));
});
test('remoção da permissão impede emissão e pausa não apaga cobrança já criada',async()=>{
 await charge();await db.query('UPDATE tx11_memberships SET active=false WHERE user_id=$1',[users[0].id]);await cycle();assert.equal(provider.posts.length,0);await db.query('UPDATE tx11_memberships SET active=true WHERE user_id=$1',[users[0].id]);await cycle();assert.equal(provider.posts.filter(x=>x.resource==='/payments').length,1);
 await db.query("UPDATE tx11_asaas_connections SET status='paused'");assert.equal((await cycle()).processed,false);assert.equal((await current()).external_id,'pay_1');
});
test('estorno externo após baixa permanece em revisão, sem apagar caixa ou gerar segunda baixa',async()=>{
 await charge();provider.received=true;await cycle();provider.payments.get('pay_1').status='REFUNDED';assert.equal((await cycle()).error,'SETTLED_CHANGED');assert.equal((await db.query('SELECT count(*)::int n FROM tx11_bank_entries')).rows[0].n,2);assert(D((await balances())[0].balance).eq(0));
});
test('links externos arbitrários são descartados',()=>{assert.equal(worker.safeUrl('https://attacker.invalid/pay'),null);assert.equal(worker.safeUrl('javascript:alert(1)'),null);assert.equal(worker.safeUrl('https://sandbox.asaas.com/i/test'),'https://sandbox.asaas.com/i/test');});
test('interrupção após a fronteira de envio nunca repete POST sem resposta conhecida',async()=>{
 await charge();await db.query("UPDATE tx11_asaas_charges SET state='sending',send_started=true,lease_until=now()-interval '1 second'");assert.equal((await cycle()).error,'CHARGE_UNCERTAIN');assert.equal(provider.posts.filter(x=>x.resource==='/payments').length,0);
});
test('pausa durante criação preserva ID externo e adia a baixa até retomada',async()=>{
 await charge();provider.received=true;const originalFetch=provider.fetch;engine.options.asaasFetch=async(url,options)=>{const response=await originalFetch(url,options);if(options.method==='POST'&&new URL(url).pathname==='/v3/payments')await db.query("UPDATE tx11_asaas_connections SET status='paused'");return response;};
 assert.equal((await cycle()).error,'FINANCE_REVIEW');assert.equal((await current()).external_id,'pay_1');assert.equal((await db.query('SELECT count(*)::int n FROM tx11_bank_entries')).rows[0].n,0);
 await db.query("UPDATE tx11_asaas_connections SET status='verified'");assert.equal((await cycle()).state,'settled');assert.equal(provider.posts.filter(x=>x.resource==='/payments').length,1);
});
test('os endpoints reais de configuração exigem confirmação e respeitam o opt-in',async()=>{
 await assert.rejects(run('/financeiro/asaas/configurar',{connection_id:connection.id,revision:1,enabled:true,bank_account_id:accounts[0],income_category_id:income[0],fee_category_id:fees[0]}),e=>e.status===422);
 await run('/financeiro/asaas/configurar',{connection_id:connection.id,revision:1,enabled:false});await assert.rejects(charge(),e=>e.status===409);
 await run('/financeiro/asaas/configurar',{connection_id:connection.id,revision:2,enabled:true,confirmed:true,bank_account_id:accounts[0],income_category_id:income[0],fee_category_id:fees[0]});await charge();assert.equal((await cycle()).state,'issued');
});
test('listagem paginada e detalhe não expõem credenciais; usuário de vendas não acessa cobranças',async()=>{
 await charge();const page=await run('/financeiro/asaas',{},0,'GET');assert.equal(page.component,'asaas/receivables');assert.equal(page.props.charges.length,1);assert(!JSON.stringify(page).includes(apiKey));
 await db.query('UPDATE tx11_memberships SET roles=$2 WHERE user_id=$1',[users[0].id,'["vendas"]']);await assert.rejects(run('/financeiro/asaas',{},0,'GET'),e=>e.status===403);
});
test('duas parcelas que aguardaram o mesmo cliente incerto podem avançar sem duplicar o cadastro',async()=>{
 const c=await ctx();await c.put('sale',{...sale,payment_plan:{dues:[{sequence:1,amount:'50',due_date:today()},{sequence:2,amount:'50',due_date:today()}]}},sale.id);
 await charge({due_sequence:1});await charge({due_sequence:2});provider.customerTimeout=true;await worker.processOne(engine);assert.equal((await worker.processOne(engine)).state,'issued');
 await db.query("UPDATE tx11_asaas_charges SET next_check=CASE WHEN external_id IS NULL THEN now()-interval '1 minute' ELSE now()+interval '1 hour' END");assert.equal((await worker.processOne(engine)).state,'issued');assert.equal(provider.posts.filter(x=>x.resource==='/customers').length,1);assert.equal(provider.posts.filter(x=>x.resource==='/payments').length,2);
});
test('OS usa a mesma alocação por parcela sem alterar estoque ou gerar comissão nova',async()=>{
 const order=await seed('order',{...sale,id:undefined,status:'fila',number:'OS-TESTE',quote_id:null});await charge({source_type:'order',source_id:order.id});provider.received=true;assert.equal((await cycle()).state,'settled');
 const payments=(await db.query("SELECT data FROM tx11_records WHERE type='finance_payment'")).rows;assert.equal(payments.length,1);assert.equal(payments[0].data.source_type,'order');assert.equal(payments[0].data.source_id,order.id);assert.equal((await db.query("SELECT count(*)::int n FROM tx11_records WHERE type IN ('movement','commission')")).rows[0].n,0);
});
