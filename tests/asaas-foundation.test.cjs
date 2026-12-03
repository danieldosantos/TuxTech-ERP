'use strict';
const {test,before,after,beforeEach}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),Module=require('node:module');
const original=Module._load;Module._load=function(name,...args){if(name==='pg')return {Pool:class{}};return original.call(this,name,...args);};
const {Engine,Context,hash}=require('../runtime/core');Module._load=original;
const {PGlite}=require('@electric-sql/pglite'),asaas=require('../runtime/asaas'),hooks=require('../runtime/asaas-webhooks'),worker=require('../runtime/asaas-worker'),client=require('../runtime/asaas-client');
let pg,db,engine,users,companies,calls;
const key='$aact_hmlg_'+ 'synthetic-key-for-isolated-tests-only',token='synthetic_webhook_token_abcdefghijklmnopqrstuvwxyz123456';
before(async()=>{
 pg=new PGlite();await pg.waitReady;
 for(const file of fs.readdirSync(path.join(__dirname,'../runtime/sql')).filter(f=>f.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(path.join(__dirname,'../runtime/sql',file),'utf8'));
 db={async query(sql,args=[]){const result=await pg.query(sql,args);return {...result,rowCount:result.affectedRows};},release(){}};
 companies=[];users=[];for(let i=0;i<2;i++){
  companies.push((await db.query('INSERT INTO tx11_companies(data) VALUES($1) RETURNING id',[{name:'Teste Asaas '+i}])).rows[0].id);
  users.push((await db.query('INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *',['Teste '+i,`asaas${i}@example.invalid`,'unused',companies[i]])).rows[0]);
  await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[i],users[i].id,'["administrador"]']);
 }
 engine=new Engine({pool:{...db,async connect(){return db;}},key:'asaas-isolated-key-not-for-production-1234',publicUrl:'https://erp.example.invalid'});
});
after(async()=>pg?.close());
beforeEach(async()=>{await pg.exec('TRUNCATE tx11_asaas_events,tx11_asaas_jobs,tx11_asaas_connections RESTART IDENTITY CASCADE');await db.query('UPDATE tx11_memberships SET active=true,roles=$1',['["administrador"]']);calls=[];engine.options.asaasFetch=async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify({cpfCnpj:'12345678901',name:'Titular sintético'}),{status:200});};});
async function context(index=0){return new Context(engine,db,{user:users[index]},{method:'POST'}).attach();}
async function run(c,path,body){await db.query('BEGIN');try{const result=await asaas.route(c,{method:'POST',path,body:{request_id:crypto.randomUUID(),reason:'Teste isolado da integração',...body}});await db.query('COMMIT');return result;}catch(e){await db.query('ROLLBACK');throw e;}}
async function configure(c=undefined,extra={}){c=c||await context();await run(c,'/integracoes/asaas',{revision:0,environment:'sandbox',name:'Conta teste',expected_document:'123.456.789-01',api_key:key,webhook_token:token,...extra});return (await db.query('SELECT * FROM tx11_asaas_connections WHERE company_id=$1',[c.cid])).rows[0];}
const event=(id='evt_synthetic')=>({id,event:'PAYMENT_RECEIVED',payment:{id:'pay_synthetic',value:100,netValue:98,status:'RECEIVED',creditCard:{number:'never-store'},customerData:{cpfCnpj:'never-store'}}});
test('salva segredo cifrado e só expõe metadados da empresa',async()=>{
 const c=await context(),connection=await configure(c);assert.notEqual(connection.api_key_cipher,key);assert.equal(engine.decrypt(connection.api_key_cipher),key);assert.equal(connection.webhook_token_hash,hash(token));
 const page=await asaas.route(c,{method:'GET',path:'/integracoes/asaas'}),serialized=JSON.stringify(page);for(const secret of [key,token,connection.api_key_cipher,connection.webhook_token_hash])assert(!serialized.includes(secret));
 const other=await asaas.route(await context(1),{method:'GET',path:'/integracoes/asaas'});assert.equal(other.props.connections.length,0);
});
test('permissão, ambiente, revisão e conexão de outra empresa são bloqueados',async()=>{
 const c=await context(),connection=await configure(c);c.roles=['vendas'];await assert.rejects(asaas.route(c,{method:'GET',path:'/integracoes/asaas'}),e=>e.status===403);c.roles=['administrador'];
 await assert.rejects(run(c,'/integracoes/asaas',{revision:0,environment:'sandbox',name:'Novo',expected_document:'12345678901'}),e=>e.status===409);
 await assert.rejects(run(await context(1),`/integracoes/asaas/${connection.id}/testar`,{revision:1}),e=>e.status===404);
 assert.throws(()=>client.validateKey('production',key));assert.throws(()=>client.validateKey('http://attacker.invalid',key));
});
test('teste durável faz somente GET fora da transação e confere identidade',async()=>{
 const c=await context(),connection=await configure(c);await run(c,`/integracoes/asaas/${connection.id}/testar`,{revision:1});await run(c,`/integracoes/asaas/${connection.id}/testar`,{revision:1});
 assert.equal((await db.query('SELECT * FROM tx11_asaas_jobs')).rows.length,1);
 const result=await worker.processOne(engine);assert.equal(result.code,'OK');assert.equal(calls.length,1);assert.equal(calls[0].options.method,'GET');assert.equal(calls[0].options.redirect,'error');assert.equal(calls[0].options.headers.access_token,key);assert(calls[0].url.startsWith(client.BASES.sandbox));
 assert.equal((await db.query('SELECT status FROM tx11_asaas_connections')).rows[0].status,'verified');assert.equal((await worker.processOne(engine)).processed,false);
});
test('titular divergente não é verificado',async()=>{
 const c=await context(),connection=await configure(c);engine.options.asaasFetch=async()=>new Response(JSON.stringify({cpfCnpj:'98765432100',name:'Outra conta'}));await run(c,`/integracoes/asaas/${connection.id}/testar`,{revision:1});
 assert.equal((await worker.processOne(engine)).code,'IDENTITY_MISMATCH');assert.equal((await db.query('SELECT verified_at FROM tx11_asaas_connections')).rows[0].verified_at,null);
});
test('token inválido é rejeitado; evento repetido só persiste uma vez, sem baixa',async()=>{
 const connection=await configure();await assert.rejects(hooks.receive(engine,connection.webhook_id,'invalid',event()),e=>e.status===403);
 const before=(await db.query('SELECT count(*)::int n FROM tx11_bank_entries')).rows[0].n;
 assert.equal((await hooks.receive(engine,connection.webhook_id,token,event())).duplicate,false);assert.equal((await hooks.receive(engine,connection.webhook_id,token,event())).duplicate,true);
 const rows=(await db.query('SELECT * FROM tx11_asaas_events')).rows;assert.equal(rows.length,1);assert.equal(rows[0].company_id,connection.company_id);assert(!JSON.stringify(rows[0].payload).includes('never-store'));assert.equal(rows[0].status,'received_for_review');
 assert.equal((await db.query('SELECT count(*)::int n FROM tx11_bank_entries')).rows[0].n,before);
 await assert.rejects(hooks.receive(engine,connection.webhook_id,token,{...event(),event:'PAYMENT_REFUNDED'}),e=>e.status===409);
});
test('rotação invalida token antigo e descarta resposta atrasada do worker',async()=>{
 const c=await context(),connection=await configure(c);await run(c,`/integracoes/asaas/${connection.id}/testar`,{revision:1});
 const newToken=token+'rotated';engine.options.asaasFetch=async()=>{await run(c,'/integracoes/asaas',{revision:1,environment:'sandbox',name:'Rotação',expected_document:'12345678901',api_key:key+'rotated',webhook_token:newToken});return new Response(JSON.stringify({cpfCnpj:'12345678901',name:'Resposta antiga'}));};
 assert.equal((await worker.processOne(engine)).discarded,true);assert.equal((await db.query('SELECT status FROM tx11_asaas_connections')).rows[0].status,'configured');
 await assert.rejects(hooks.receive(engine,connection.webhook_id,token,event()),e=>e.status===403);assert.equal((await hooks.receive(engine,connection.webhook_id,newToken,event())).received,true);
});
test('pausa cancela fila, mas conserva eventos autenticados',async()=>{
 const c=await context(),connection=await configure(c);await run(c,`/integracoes/asaas/${connection.id}/testar`,{revision:1});await run(c,`/integracoes/asaas/${connection.id}/pausar`,{revision:1});
 assert.equal((await worker.processOne(engine)).processed,false);assert.equal(calls.length,0);assert.equal((await db.query('SELECT status FROM tx11_asaas_jobs')).rows[0].status,'cancelled');assert.equal((await hooks.receive(engine,connection.webhook_id,token,event())).received,true);
});
test('remover vínculo cancela teste antes da chamada externa',async()=>{
 const c=await context(),connection=await configure(c);await run(c,`/integracoes/asaas/${connection.id}/testar`,{revision:1});await db.query('UPDATE tx11_memberships SET active=false WHERE user_id=$1',[c.user.id]);assert.equal((await worker.processOne(engine)).processed,false);assert.equal(calls.length,0);assert.equal((await db.query('SELECT status FROM tx11_asaas_jobs')).rows[0].status,'cancelled');
});
test('falha transitória de GET tem limite de tentativas e não grava erro do provedor',async()=>{
 const c=await context(),connection=await configure(c);await run(c,`/integracoes/asaas/${connection.id}/testar`,{revision:1});engine.options.asaasFetch=async()=>new Response('secret must never leak',{status:429});
 for(let attempt=1;attempt<=3;attempt++){const result=await worker.processOne(engine);assert.equal(result.status,attempt<3?'pending':'failed');await db.query("UPDATE tx11_asaas_jobs SET available_at=now()-interval '1 second'");}
 const job=(await db.query('SELECT * FROM tx11_asaas_jobs')).rows[0];assert.equal(job.attempts,3);assert.equal(job.result_code,'RATE_LIMITED');assert(!JSON.stringify(job).includes('secret'));
});
test('evento futuro e novos campos opcionais são aceitos sem guardar conteúdo arbitrário',async()=>{
 const connection=await configure();await hooks.receive(engine,connection.webhook_id,token,{id:'evt_future',event:'FUTURE_EVENT',newSecret:'discard',newResource:{huge:'discard'}});const payload=(await db.query('SELECT payload FROM tx11_asaas_events')).rows[0].payload;assert.deepEqual(payload,{id:'evt_future',event:'FUTURE_EVENT'});
});
test('cliente HTTP rejeita redirecionamento, erro de autenticação e resposta inválida sem vazar body',async()=>{
 await assert.rejects(client.commercialInfo('sandbox',key,{fetchImpl:async()=>new Response('secret',{status:401})}),e=>e.code==='AUTH_REJECTED'&&!e.message.includes('secret'));
 await assert.rejects(client.commercialInfo('sandbox',key,{fetchImpl:async()=>new Response('not-json')}),e=>e.code==='INVALID_RESPONSE');
 await assert.rejects(client.commercialInfo('sandbox',key,{fetchImpl:async()=>new Response('x'.repeat(262145))}),e=>e.code==='RESPONSE_TOO_LARGE');
});
test('evento com mesmo ID em duas conexões permanece isolado',async()=>{
 const one=await configure(),two=await configure(await context(1));await hooks.receive(engine,one.webhook_id,token,event());await hooks.receive(engine,two.webhook_id,token,event());const records=(await db.query('SELECT company_id FROM tx11_asaas_events ORDER BY company_id')).rows;assert.deepEqual(records.map(x=>x.company_id),companies);
});
test('lease abandonado na última tentativa não deixa comando rodando indefinidamente',async()=>{
 const c=await context(),connection=await configure(c);await run(c,`/integracoes/asaas/${connection.id}/testar`,{revision:1});await db.query("UPDATE tx11_asaas_jobs SET status='running',attempts=3,lease_until=now()-interval '1 second',run_token=$1",[crypto.randomUUID()]);assert.equal((await worker.processOne(engine)).processed,false);assert.equal((await db.query('SELECT status FROM tx11_asaas_jobs')).rows[0].status,'failed');assert.equal(calls.length,0);
});
test('revogação de vínculo durante a chamada descarta a resposta',async()=>{
 const c=await context(),connection=await configure(c);await run(c,`/integracoes/asaas/${connection.id}/testar`,{revision:1});engine.options.asaasFetch=async()=>{await db.query('UPDATE tx11_memberships SET active=false WHERE user_id=$1',[c.user.id]);return new Response(JSON.stringify({cpfCnpj:'12345678901',name:'Titular'}));};assert.equal((await worker.processOne(engine)).discarded,true);assert.equal((await db.query('SELECT verified_at FROM tx11_asaas_connections')).rows[0].verified_at,null);
});
test('produção exige HTTPS e o leitor do webhook rejeita corpo inválido/excessivo',async()=>{
 const c=await context(),url=engine.publicUrl;engine.publicUrl=new URL('http://localhost:1880');try{await assert.rejects(configure(c,{environment:'production',api_key:'$aact_prod_synthetic'}),e=>e.status===422);}finally{engine.publicUrl=url;}
 const {Readable}=require('node:stream');const request=raw=>{const req=Readable.from([Buffer.from(raw)]);req.headers={'content-type':'application/json'};return req;};
 await assert.rejects(hooks.readEvent(request('bad-json')),e=>e.status===400);await assert.rejects(hooks.readEvent(request('x'.repeat(262145))),e=>e.status===413);assert.deepEqual(await hooks.readEvent(request(JSON.stringify(event()))),event());
 await assert.rejects(hooks.receive(engine,'-'.repeat(36),token,event()),e=>e.status===403);
});
test('rota real do Engine exige CSRF e repete o mesmo comando sem duplicar conexão',async()=>{
 const session={user:users[0],csrf:'synthetic-csrf'},body={request_id:crypto.randomUUID(),revision:0,reason:'Configuração isolada pelo Engine',environment:'sandbox',name:'Teste Engine',expected_document:'12345678901',api_key:key,webhook_token:token};
 const request={method:'POST',path:'/integracoes/asaas',body,headers:{'x-csrf-token':session.csrf},session};
 await assert.rejects(engine.runRequest({...request,headers:{}}),e=>e.status===419);
 const one=await engine.runRequest(request),two=await engine.runRequest({...request});assert.deepEqual(one.data,two.data);assert.equal((await db.query('SELECT count(*)::int n FROM tx11_asaas_connections')).rows[0].n,1);
 const saved=(await db.query('SELECT response FROM tx11_commands WHERE company_id=$1 AND request_id=$2',[companies[0],body.request_id])).rows[0].response;assert(!JSON.stringify(saved).includes(key));assert(!JSON.stringify(saved).includes(token));
 const read=await engine.runRequest({method:'GET',path:'/integracoes/asaas',headers:{},session});assert.equal(read.data.component,'asaas/settings');
});
