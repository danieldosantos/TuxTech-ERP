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



const get=p=>run(p,{}, {method:'GET'});
let conv,otherConv,order,quick,rule;
const config=extra=>command({name:'Aviso de produção',order_id:order.id,field:'status',target_state:'em_producao',channel:'interno',recipient_user_id:users[0].id,body:'Pedido {pedido}: {estado}',weekdays:[1,2,3,4,5,6,7],start_time:'00:00',end_time:'23:59',review_required:false,active:true,revision:0,...extra});
test('M10: resposta rápida só é inserida na fila/conexão autorizadas; nada é enviado',async()=>{
 await db.query('INSERT INTO tx11_whatsapp_instances(instance_name,company_id) VALUES($1,$2),($3,$4)',['M10-A',companies[0],'M10-B',companies[1]]);conv=(await db.query('INSERT INTO tx_wa_conversations(instance_name,remote_jid,phone,queue_name) VALUES($1,$2,$3,$4) RETURNING *',['M10-A','5511000000001@s.whatsapp.net','5511000000001','Comercial'])).rows[0];otherConv=(await db.query('INSERT INTO tx_wa_conversations(instance_name,remote_jid,phone,queue_name) VALUES($1,$2,$3,$4) RETURNING *',['M10-B','5511000000002@s.whatsapp.net','5511000000002','Comercial'])).rows[0];quick=await seed('quick_reply',{title:'Saudação',body:'Olá, como posso ajudar?',queue:'Comercial',active:true,revision:1});const result=await run('/atendimento/respostas/'+quick.id+'/inserir',{conversation_id:conv.id});assert.equal(result.draft,quick.body);assert.equal((await db.query('SELECT count(*)::int n FROM tx11_wa_outbox')).rows[0].n,0);await assert.rejects(run('/atendimento/respostas/'+quick.id+'/inserir',{conversation_id:otherConv.id}),e=>e.status===404);await db.query("UPDATE tx_wa_conversations SET queue_name='Suporte' WHERE id=$1",[conv.id]);await assert.rejects(run('/atendimento/respostas/'+quick.id+'/inserir',{conversation_id:conv.id}),e=>e.status===409);await db.query("UPDATE tx_wa_conversations SET queue_name='Comercial' WHERE id=$1",[conv.id]);
});
test('M10: histórico paginado e indicadores usam tempos registrados e definições explícitas',async()=>{
 const clock=Date.now(),start=new Date(clock-600000).toISOString(),reply=new Date(clock-480000).toISOString();await db.query('UPDATE tx11_attendance_sessions SET started_at=$1 WHERE conversation_id=$2',[start,conv.id]);for(const [id,direction,content,at] of [['m10-in','entrada','Preciso de orçamento',start],['m10-out','saida','Vamos conferir o orçamento',reply]])await db.query('INSERT INTO tx_wa_messages(conversation_id,external_id,direction,content,sent_at) VALUES($1,$2,$3,$4,$5)',[conv.id,id,direction,content,at]);const history=(await get('/atendimento/historico')).props;assert.equal(history.records.total,2);assert(history.definition.includes('não comprova entrega'));const metrics=(await get('/atendimento/indicadores')).props;assert.equal(metrics.data.answered,1);money(metrics.data.first_response_seconds,'120');assert(metrics.definition.includes('não comprova autoria humana'));
});
test('M10: evento repetido cria uma ação; novo ciclo de estado cria outra',async()=>{
 order=await seed('order',{number:'OS-M10',title:'Pedido de teste',status:'fila',art_status:'aprovada',snapshot:{items:[]}});await run('/atendimento/automacoes/regra',config({}));rule=(await records('automation_rule'))[0];const c=await context();let o=await c.get('order',order.id);await c.put('order',{...o,status:'em_producao'},o.id);await c.put('order',{...o,status:'em_producao'},o.id);assert.equal((await records('automation_action')).length,1);await require('../runtime/attention-automation').processInternal(c);await require('../runtime/attention-automation').processInternal(c);assert.equal((await records('automation_attempt')).length,1);assert.equal((await records('automation_action'))[0].status,'aviso_interno');await c.put('order',{...o,status:'fila'},o.id);await c.put('order',{...o,status:'em_producao'},o.id);assert.equal((await records('automation_action')).length,2);
});
test('M10: suspensão bloqueia execução e permite cancelar ação pendente',async()=>{
 const job=(await records('automation_action'))[0];await run('/atendimento/automacoes/'+rule.id+'/pausar',command({revision:1}));await require('../runtime/attention-automation').processInternal(await context());const current=await (await context()).get('automation_action',job.id);assert.equal(current.status,'programada');await run('/atendimento/automacoes/'+job.id+'/cancelar',command({revision:job.revision}));assert.equal((await (await context()).get('automation_action',job.id)).status,'cancelada');assert((await get('/atendimento/automacoes')).props.actions.some(x=>x.blocked_reason==='Regra suspensa'));
});
test('M10: aviso externo exige revisão e janela; preparar não chama o provedor',async()=>{
 await run('/atendimento/automacoes/regra',config({name:'WhatsApp controlado',channel:'whatsapp',conversation_id:conv.id,review_required:true,target_state:'aguardando_material'}));const c=await context(),o=await c.get('order',order.id);await c.put('order',{...o,status:'aguardando_material'},o.id);let job=(await records('automation_action'))[0];await assert.rejects(run('/atendimento/automacoes/'+job.id+'/preparar',command({revision:0})),e=>e.status===409);await run('/atendimento/automacoes/'+job.id+'/revisar',command({revision:0}));const result=await run('/atendimento/automacoes/'+job.id+'/preparar',command({revision:1}));assert.equal(result.conversation_id,Number(conv.id));assert(result.draft.includes('OS-M10'));assert.equal((await db.query('SELECT count(*)::int n FROM tx11_wa_outbox')).rows[0].n,0);await assert.rejects(run('/atendimento/automacoes/'+job.id+'/preparar',command({revision:2})),e=>e.status===409);
});
test('M10: falha após envio fica incerta e nunca é reenviada automaticamente',async()=>{
 const c=await context(),body={request_id:crypto.randomUUID(),conversation_id:conv.id,text:'Mensagem controlada M10'},outbox=require('../runtime/whatsapp-outbox');let invoked=0;await assert.rejects(outbox.send(c,body,async()=>{invoked++;throw Error('Resposta do provedor perdida');}),e=>e.status===409);await assert.rejects(outbox.send(c,body,async()=>{invoked++;}),e=>e.status===409);assert.equal(invoked,1);const rows=(await get('/atendimento/automacoes')).props.outbox;assert.equal(rows[0].status,'incerto');assert(!('delivered' in rows[0]));
});
test('M10: janela respeita horário de São Paulo e dias permitidos',()=>{
 const fn=require('../runtime/attention-automation').nextWindow,window={weekdays:[1],start_time:'08:00',end_time:'18:00'};assert.equal(fn(window,new Date('2026-10-18T15:00:00Z')),'2026-10-19T11:00:00.000Z');assert.equal(fn(window,new Date('2026-10-19T12:00:00Z')),'2026-10-19T12:00:00.000Z');
});
test('M10: filtros e inserção respeitam fila, responsável e empresa de usuário não administrador',async()=>{
 const employee=(await db.query('INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *',['Atendente M10','attendant@m10.invalid','unused',companies[0]])).rows[0];await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[0],employee.id,['vendas']]);await seed('attendance_access',{user_id:Number(employee.id),queues:['Comercial']});const asEmployee=async(path,body={},method='GET')=>{const req=request(path,body,{method});req.session.user=employee;return (await engine.run(req)).data;};assert.equal((await asEmployee('/atendimento/historico')).props.records.total,2);assert.equal((await asEmployee('/atendimento/indicadores')).props.data.answered,1);await db.query('UPDATE tx_wa_conversations SET responsible_user_id=$1 WHERE id=$2',[users[0].id,conv.id]);assert.equal((await asEmployee('/atendimento/historico')).props.records.total,0);await assert.rejects(asEmployee('/atendimento/respostas/'+quick.id+'/inserir',{conversation_id:conv.id},'POST'),e=>e.status===404);await db.query("UPDATE tx_wa_conversations SET responsible_user_id=NULL,queue_name='Suporte' WHERE id=$1",[conv.id]);assert.equal((await asEmployee('/atendimento/historico')).props.records.total,0);await assert.rejects(asEmployee('/atendimento/automacoes/regra',config({}), 'POST'),e=>e.status===403);await db.query("UPDATE tx_wa_conversations SET queue_name='Comercial' WHERE id=$1",[conv.id]);const req=request('/atendimento/historico',{}, {method:'GET'});req.query={instance:'M10-B'};req.session.user=employee;assert.equal((await engine.run(req)).data.props.records.total,0);
});
test('M10: mudança de entrega parcial tem evento próprio sem duplicação',async()=>{
 await run('/atendimento/automacoes/regra',config({name:'Entrega concluída',field:'delivery_status',target_state:'entregue'}));const c=await context(),delivery=await seed('partial_delivery',{order_id:order.id,status:'enviado',items:[],revision:0});await c.put('partial_delivery',{...delivery,status:'entregue'},delivery.id);await c.put('partial_delivery',{...delivery,status:'entregue'},delivery.id);const actions=(await records('automation_action')).filter(x=>x.source_type==='partial_delivery'&&x.source_id===delivery.id);assert.equal(actions.length,1);assert(actions[0].body.includes('entregue'));assert(actions[0].event_key.includes('partial_delivery'));
});
test('M10: executor externo desativado por padrão; autorizado usa tentativa durável sem duplicação',async()=>{
 const automation=require('../runtime/attention-automation');assert.equal((await automation.dispatch(engine)).disabled,true);await run('/atendimento/automacoes/regra',config({name:'E-mail controlado autorizado',channel:'email',recipient:'controlled@example.invalid',target_state:'fila',communication_authorized:true,authorization_reference:'Homologação com destinatário sintético'}));const c=await context(),o=await c.get('order',order.id);await c.put('order',{...o,status:'fila'},o.id);let called=0;const fake=async({c,job})=>{called++;assert.equal((await c.get('automation_action',job.id)).status,'enviando');assert((await c.list('automation_attempt',x=>x.action_id===job.id&&x.outcome==='enviando')).length);return {id:'synthetic-provider-acceptance'};};await automation.dispatch(engine,{testDeliver:fake});await automation.dispatch(engine,{testDeliver:fake});assert.equal(called,1);assert((await records('automation_action')).some(x=>x.status==='aceito_pelo_canal'&&x.provider_id==='synthetic-provider-acceptance'));
});
test('M10: falha do executor externo permanece incerta; repetição não invoca transporte',async()=>{
 await run('/atendimento/automacoes/regra',config({name:'E-mail com resposta perdida',channel:'email',recipient:'controlled@example.invalid',target_state:'aguardando_aprovacao',communication_authorized:true,authorization_reference:'Teste sintético sem envio real'}));const c=await context(),o=await c.get('order',order.id);await c.put('order',{...o,status:'aguardando_aprovacao'},o.id);let called=0;const fake=async()=>{called++;throw Error('Timeout depois do efeito externo simulado');};await require('../runtime/attention-automation').dispatch(engine,{testDeliver:fake});await require('../runtime/attention-automation').dispatch(engine,{testDeliver:fake});assert.equal(called,1);assert((await records('automation_action')).some(x=>x.status==='incerto'));assert((await records('automation_attempt')).some(x=>x.outcome==='incerto'));
});
test('M10: SMTP não configurado bloqueia antes do envio mesmo com executor habilitado',async()=>{
 await run('/atendimento/automacoes/regra',config({name:'SMTP ausente',channel:'email',recipient:'controlled@example.invalid',target_state:'em_producao',communication_authorized:true,authorization_reference:'Teste isolado sem servidor SMTP'}));const c=await context(),o=await c.get('order',order.id);await c.put('order',{...o,status:'em_producao'},o.id);const previous=process.env.TUXTECH_AUTOMATION_SEND;process.env.TUXTECH_AUTOMATION_SEND='true';try{await require('../runtime/attention-automation').dispatch(engine);}finally{if(previous===undefined)delete process.env.TUXTECH_AUTOMATION_SEND;else process.env.TUXTECH_AUTOMATION_SEND=previous;}const action=(await records('automation_action'))[0];assert.equal(action.status,'bloqueada_antes_envio');assert((await records('automation_attempt')).some(x=>x.action_id===action.id&&x.outcome==='bloqueada_antes_envio'));
});

test('Ficha do atendimento vincula cliente e registro, preservando os limites de empresa e fila', async () => {
 const path = '/atendimento/conversas/'+conv.id+'/cliente';
 const customer = await seed('clientes',{name:'Ótica Central',phone:'(51) 99999-1234',active:true});
 const unrelated = await seed('clientes',{name:'Outro cliente',active:true});
 const external = await seed('clientes',{name:'Ótica Externa',active:true},1);
 const quote = await seed('quote',{customer_id:customer.id,number:'OR-FICHA',title:'Orçamento',status:'rascunho'});
 const contract = await seed('service_contract',{party:{id:customer.id},direction:'receber',title:'Manutenção'});
 const supplier = await seed('service_contract',{party:{id:customer.id},direction:'pagar',title:'Compra de manutenção'});
 const unrelatedQuote = await seed('quote',{customer_id:unrelated.id,number:'OR-OUTRO'});
 const externalQuote = await seed('quote',{customer_id:external.id,number:'OR-EXTERNO'},1);
 const operator = (await db.query(
  'INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *',
  ['Atendente sem fila','ficha@m10.invalid','unused',companies[0]]
 )).rows[0];
 await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[0],operator.id,['vendas']]);

 const searchRequest = request(path+'/buscar',{}, {method:'GET'});
 searchRequest.query.q = 'ótica';
 const searchResult = (await engine.run(searchRequest)).data;
 assert.deepEqual(searchResult.customers.map(row=>row.id),[customer.id]);
 searchRequest.query.q = '999991234';
 assert.deepEqual((await engine.run(searchRequest)).data.customers.map(row=>row.id),[customer.id]);

 const restricted = request(path,{}, {method:'GET'});
 restricted.session.user = operator;
 await assert.rejects(engine.run(restricted),error=>error.status===404);
 await assert.rejects(run(path,{}, {company:1,method:'GET'}),error=>error.status===404);
 await assert.rejects(run(path,{revision:0,customer_id:external.id}),error=>error.status===404);
 assert.equal((await get(path)).customer,null);

 assert.equal((await run(path,{revision:0,customer_id:customer.id})).revision,1);
 const ficha = await get(path);
 assert.equal(ficha.customer.id,customer.id);
 assert.deepEqual(ficha.records.map(row=>row.id),[contract.id,quote.id]);
 assert(!ficha.records.some(row=>row.id===supplier.id));
 await assert.rejects(run(path,{revision:0,customer_id:customer.id}),error=>error.status===409);
 for (const record of [unrelatedQuote,externalQuote]) {
  await assert.rejects(run(path,{revision:1,customer_id:customer.id,record_id:record.id}),error=>error.status===422);
 }
 await run(path,{revision:1,customer_id:customer.id,record_id:quote.id});
 assert.equal((await get(path)).linkedRecordId,quote.id);
 await run(path,{revision:2,customer_id:null,record_id:null});
 const cleared = await get(path);
 assert.equal(cleared.customer,null);
 assert.equal(cleared.linkedRecordId,null);

 const history = request('/atendimento/historico',{}, {method:'GET'});
 history.query.conversation_id = conv.id;
 const historyResult = (await engine.run(history)).data.props;
 assert(historyResult.records.data.length);
 assert(historyResult.records.data.every(message=>String(message.conversation_id)===String(conv.id)));
});
