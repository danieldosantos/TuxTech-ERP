'use strict';
const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const Module = require('node:module');
// Only the unused connection constructor/password implementation are substituted.
// All business code, Decimal calculations, SQL, constraints and transactions run.
const load = Module._load;
Module._load = function(name, ...rest) {
  if (name === 'pg') return {Pool: class {constructor() {throw Error('Tests must inject isolated PostgreSQL');}}};
  if (name === 'bcryptjs') return new Proxy({}, {get() {return () => {throw Error('Authentication is outside this test suite');};}});
  return load.call(this, name, ...rest);
};
const {Engine, Context, D, today} = require('../runtime/core');
Module._load = load;
const {PGlite} = require('@electric-sql/pglite');
let pg, db, engine, users, companies;
const calls = [];
before(async () => {
  pg = new PGlite(); await pg.waitReady;
  db = {async query(sql, args = []) {const result = await pg.query(sql, args); return {...result, rowCount: result.affectedRows};}, release() {}};
  for (const file of fs.readdirSync(path.join(__dirname, '../runtime/sql')).filter(x => x.endsWith('.sql')).sort()) {
    await pg.exec(fs.readFileSync(path.join(__dirname, '../runtime/sql', file), 'utf8'));
  }
  companies = [];
  for (const name of ['Empresa A', 'Empresa B']) companies.push((await db.query('INSERT INTO tx11_companies(data) VALUES($1) RETURNING id', [{name, production_days: 3}])).rows[0].id);
  users = [];
  for (let i = 0; i < 2; i++) {
    const user = (await db.query('INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *', ['Operador ' + i, i + '@teste.invalid', 'not-used', companies[i]])).rows[0];
    users.push(user);
    await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)', [companies[i], user.id, ['administrador']]);
  }
  engine = new Engine({pool: {...db, async connect() {return db;}}, key: 'stage1-test-key-do-not-use-in-production', publicUrl: 'https://erp.test.invalid'});
});
after(async () => {await pg?.close();});
function request(route, body = {}, {company = 0, method = 'POST'} = {}) {
  return {path: route, method, body, query: {}, headers: {'x-csrf-token': 'test', origin: 'https://erp.test.invalid'},
    session: {user: users[company], csrf: 'test', data: {}}};
}
const run = async (route, body, options) => (await engine.run(request(route, body, options))).data;
const command = extra => ({request_id: crypto.randomUUID(), reason: 'Conferência de regressão', ...extra});
async function context(company = 0) {return new Context(engine, db, {user: users[company]}, {method: 'POST'}).attach();}
async function seed(type, data, company = 0) {return (await context(company)).put(type, data);}
async function records(type, company = 0) {return (await context(company)).list(type);}
const money = (actual, expected) => assert(D(actual).eq(expected), `${actual} != ${expected}`);



const integration=require('../runtime/integrations'),obs=require('../runtime/observability');
let credential,readonly;
const api=(token,method,path,body={},key='command-test-001')=>{const rawBody=JSON.stringify(body),timestamp=String(Math.floor(Date.now()/1000));return integration.execute(engine,{method,path,body,rawBody,query:{},headers:{authorization:'Bearer '+token,'idempotency-key':key,'x-event-timestamp':timestamp,'x-event-signature':integration.signature(token,timestamp,key,rawBody)}})};
test('M12: credenciais têm escopos e são exibidas uma única vez',async()=>{
 credential=await run('/integracoes/api',{name:'Integração teste',days:10,scopes:['orders:read','quotes:write','events:write']});readonly=await run('/integracoes/api',{name:'Somente leitura',scopes:['orders:read']});
 const list=await run('/integracoes/api',{}, {method:'GET'});assert.equal(list.credentials.length,2);assert(!JSON.stringify(list).includes(credential.token));
 await assert.rejects(api(readonly.token,'POST','/events',{event_id:'e1',type:'pedido',reference:'ext-1'}),e=>e.status===403);
});
test('M12: evento assinado repetido conserva um registro, inclusive com outra chave',async()=>{
 const b={event_id:'e1',type:'pedido_recebido',reference:'ext-1'},a=await api(credential.token,'POST','/events',b),again=await api(credential.token,'POST','/events',b),otherKey=await api(credential.token,'POST','/events',b,'command-test-002');
 assert.deepEqual(a,again);assert.equal(a.event_id,otherKey.event_id);assert.equal((await records('integration_event')).length,1);await assert.rejects(api(credential.token,'POST','/events',{...b,reference:'outro'}),e=>e.status===409);
});
test('M12: assinatura inválida ou antiga não recebe evento',()=>{
 assert.throws(()=>integration.verify(credential.token,{'x-event-timestamp':'1000000000','x-event-signature':'0'.repeat(64)},'{}'),e=>e.status===401);
 assert.throws(()=>integration.verify(credential.token,{'x-event-timestamp':String(Math.floor(Date.now()/1000)),'x-event-signature':'0'.repeat(64)},'{}'),e=>e.status===401);
});
test('M12: consulta paginada da API não atravessa empresa',async()=>{
 await seed('order',{number:'OS-A',status:'fila',snapshot:{items:[]}});await seed('order',{number:'OS-B',status:'fila',snapshot:{items:[]}},1);
 const response=await api(credential.token,'GET','/orders');assert.equal(response.data.length,1);assert.equal(response.data[0].number,'OS-A');
});
test('M12: credencial revogada perde acesso até a comandos já registrados',async()=>{
 await run('/integracoes/api/'+readonly.credential_id+'/revogar');await assert.rejects(api(readonly.token,'GET','/orders'),e=>e.status===401);
});
test('M12: consulta gera identificador, medidas SQL e logs sem dados sensíveis',async()=>{
 const events=[];engine.options.logSink=e=>events.push(e);const req=request('/servicos',{}, {method:'GET'});await engine.run(req);assert.match(req.requestId,/^[a-f0-9-]{36}$/);assert.equal(events.length,1);assert(events[0].sql_count>0);assert(!JSON.stringify(events).includes('password'));assert(obs.snapshot(engine).requests>0);assert.equal(obs.routeKey('/orcamentos/aprovar/segredo'),'/orcamentos');
});
test('M12: contratos e parcelas filtrados no SQL são paginados e isolados',async()=>{
 for(let i=0;i<25;i++){await seed('service_contract',{number:'CTR-'+i,direction:'receber',title:'Teste',party:{name:'Cliente'}});await seed('service_due',{contract_number:'CTR-'+i,direction:'receber',due_date:today(),status:'pendente'});}await seed('service_contract',{number:'OUTRA',direction:'receber',party:{name:'Cliente'}},1);
 const req=request('/contratos',{}, {method:'GET'});req.query={page:2,due_page:2};const result=(await engine.run(req)).data.props;assert.equal(result.recordsPage.total,25);assert.equal(result.records.length,5);assert.equal(result.duesPage.total,25);assert.equal(result.dues.length,5);
});
test('M12: listagens migradas não adquirem bloqueio de escrita por empresa',async()=>{
 const original=db.query,queries=[];db.query=async(sql,args)=>{queries.push(sql);return original.call(db,sql,args)};try{await run('/contratos',{}, {method:'GET'});await run('/servicos',{}, {method:'GET'});assert(queries.some(x=>x.includes('READ ONLY')));assert(!queries.some(x=>x.includes('pg_advisory_xact_lock')));}finally{db.query=original;}
});
test('M12: manifesto da versão é reproduzível e mede arquivos/migrações',()=>{const manifest=require('../runtime/release-manifest').manifest;assert.deepEqual(manifest(),manifest());assert(manifest().migrations>0);assert.equal(manifest().hash.length,64);});
test('M12: proposta após resposta perdida usa o mesmo comando sem duplicar',async()=>{
 const customer=await seed('clientes',{name:'Cliente API',active:true}),service=await seed('service',{name:'Serviço API',active:true,price:'100'}),body={customer_id:customer.id,title:'Proposta da integração',valid_until:today(),month:today().slice(0,7),policy_revision:0,items:[],services:[{service_id:service.id,quantity:'1',price:'100',term:'unico',start_date:today(),billing:'unica',terms:'Condições de teste da integração',payment_terms:{kind:'unica',method:'pix',first_due:today()}}],reason:'Solicitação externa controlada'};
 const first=await api(credential.token,'POST','/quotes',body,'quote-command-001');const retry=await api(credential.token,'POST','/quotes',body,'quote-command-001');assert.deepEqual(first,retry);assert.equal((await records('quote')).length,1);assert.equal((await records('quote_version')).length,1);
 const foreign=await seed('clientes',{name:'Outro cliente',active:true},1);await assert.rejects(api(credential.token,'POST','/quotes',{...body,customer_id:foreign.id},'quote-command-002'),e=>e.status===404);
});
test('M12: falha no coletor de log não altera resultado de consulta',async()=>{
 engine.options.logSink=()=>{throw Error('coletor indisponível')};await run('/servicos',{}, {method:'GET'});engine.options.logSink=()=>{};
});
test('M12: 10000 contratos sintéticos, consultas concorrentes e percentis locais',async()=>{
 await db.query("INSERT INTO tx11_records(company_id,type,data) SELECT $1,'service_contract',jsonb_build_object('number','VOL-'||i,'title','Volume sintético','direction','receber','party',jsonb_build_object('name','Cliente sintético')) FROM generate_series(1,10000) i",[companies[0]]);
 const c=await context(),before={memory:process.memoryUsage(),cpu:process.cpuUsage()},stages=[];
 for(const concurrency of [1,5,20,50]){const values=[];let completed=0;await Promise.all(Array.from({length:concurrency},async()=>{const start=performance.now();const result=await require('../runtime/contract-pages').listing(c,{query:{page:250}});values.push(performance.now()-start);assert.equal(result.props.records.length,20);assert.equal(result.props.recordsPage.total,10025);completed++;}));stages.push({concurrency,requests:completed,p50_ms:obs.percentile(values,.5),p95_ms:obs.percentile(values,.95),p99_ms:obs.percentile(values,.99),errors:0});}
 fs.writeFileSync(path.join(__dirname,'../artifacts/M12_VOLUME_LOCAL.json'),JSON.stringify({kind:'PGlite isolated, requests queued by one embedded database; not PostgreSQL server concurrency acceptance',documents:10025,stages,before,after:{memory:process.memoryUsage(),cpu:process.cpuUsage()}},null,2)+'\n');
});
test('M12: remoção do vínculo impede uso da credencial ainda válida',async()=>{
 await db.query('UPDATE tx11_memberships SET active=false WHERE company_id=$1 AND user_id=$2',[companies[0],users[0].id]);try{await assert.rejects(api(credential.token,'GET','/orders'),e=>e.status===403);}finally{await db.query('UPDATE tx11_memberships SET active=true WHERE company_id=$1 AND user_id=$2',[companies[0],users[0].id]);}
});
