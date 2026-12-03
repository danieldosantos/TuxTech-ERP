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
let resource,order,op,policyRevision=0;
const configure=extra=>run('/pcp/calendario',command({resource_id:resource.id,revision:policyRevision++,weekdays:[1,2,3,4,5,6,7],holidays:[],wip_limit:1,require_qualification:true,require_intervals:true,time_tolerance_percent:'10',loss_tolerance_percent:'5',...extra}));
const opPath=(op,action)=>'/operacoes/'+op.order_id+'/operacao/'+op.id+'/'+action;
async function current(){return (await context()).get('execution_operation',op.id);}
test('M08: calendário próprio bloqueia indisponibilidade mesmo com capacidade avulsa',async()=>{
 resource=await seed('work_center',{name:'Impressora M08',daily_minutes:'480',active:true});order=await seed('order',{number:'OS-M08',status:'em_producao',art_status:'aprovada',snapshot:{items:[{product_name:'Cartões',quantity:'10',materials:[],operations:[{name:'Impressão',minutes:'30'}]}]}});await run('/operacoes/'+order.id+'/iniciar',command({}));op=(await records('execution_operation'))[0];await configure({holidays:[{day:today()}]});await seed('resource_capacity',{resource_id:resource.id,day:today(),minutes:'480',revision:1});money((await require('../runtime/segment-planning').capacity(await context(),resource,today())).available,'0');await assert.rejects(run(opPath(op,'agendar'),command({revision:0,resource_id:resource.id,day:today(),minutes:'30',worker_id:users[0].id})),e=>e.status===409);await configure({});
});
test('M08: habilitação, bloqueio, WIP e sequência persistente são validados no servidor',async()=>{
 await assert.rejects(run(opPath(op,'agendar'),command({revision:0,resource_id:resource.id,day:today(),minutes:'30',worker_id:users[0].id})),e=>e.status===403);await run('/pcp/habilitacao',command({resource_id:resource.id,worker_id:users[0].id,active:true,revision:0}));await run(opPath(op,'agendar'),command({revision:0,resource_id:resource.id,day:today(),minutes:'30',worker_id:users[0].id}));await run(opPath(op,'fila'),command({revision:1,queue_position:3}));await run(opPath(op,'bloqueio'),command({revision:2,blocked:true}));await assert.rejects(run(opPath(op,'iniciar'),command({revision:3,worker_id:users[0].id})),e=>e.status===409);await run(opPath(op,'bloqueio'),command({revision:3,blocked:false}));await run(opPath(op,'iniciar'),command({revision:4,worker_id:users[0].id}));const second=await seed('execution_operation',{...op,id:undefined,operation_key:'competing-M08',order_id:order.id,resource_id:resource.id,scheduled_day:today(),state:'pendente',revision:0});await assert.rejects(run(opPath(second,'iniciar'),command({revision:0,worker_id:users[0].id})),e=>e.status===409);assert.equal((await get('/pcp')).props.operations.find(x=>x.id===op.id).queue_position,3);
 // Remove the synthetic competing operation from subsequent quality flow.
 await (await context()).put('execution_operation',{...second,state:'cancelada'},second.id);
});
test('M08: urgência informa OS afetadas e excesso sem alterar prazo ou reservas',async()=>{
 const before=await (await context()).get('order',order.id),bookings=await records('operation_booking');const result=await run('/pcp/urgencia',command({resource_id:resource.id,day:today(),minutes:'500'}));money(result.preview.excess,'50');assert(result.preview.affected.some(x=>x.order_id===order.id));assert.deepEqual(await (await context()).get('order',order.id),before);assert.deepEqual(await records('operation_booking'),bookings);
});
test('M08: parada padronizada, tolerância, intervalo e comando repetido preservam apontamento único',async()=>{
 let s=await current();await assert.rejects(run(opPath(op,'pausar'),command({revision:s.revision})),e=>e.status===422);await run(opPath(op,'pausar'),command({revision:s.revision,pause_code:'manutencao'}));s=await current();const finish={revision:s.revision,worker_id:users[0].id,worked_on:today(),minutes:'40',start_time:'08:00',end_time:'08:40',quantity:'6',scrap:'1',loss_code:'qualidade'};await assert.rejects(run(opPath(op,'concluir'),command(finish)),e=>e.status===422);const body=command({...finish,deviation_reason:'Reimpressão para corrigir registro'});await run(opPath(op,'concluir'),body);await run(opPath(op,'concluir'),body);assert.equal((await records('time')).length,1);assert.equal((await records('operation_result')).length,1);assert.equal((await records('operation_stop'))[0].code,'manutencao');money((await records('operation_result'))[0].scrap,'1');
});
test('M08: sobreposição do operador ou máquina é rejeitada; fronteira adjacente aceita',async()=>{
 const c=await context(),base={order_id:order.id,operation_id:op.id,attempt:2,worker_id:users[0].id,worked_on:today(),minutes:'20',stage:'Impressão',reason:'Intervalo de regressão'};await assert.rejects(c.put('time',{...base,start_time:'08:30',end_time:'08:50'}),e=>e.status===409);await c.put('time',{...base,start_time:'08:40',end_time:'09:00'});await assert.rejects(c.put('time',{...base,start_time:'09:00',end_time:'09:30'}),e=>e.status===422);await assert.rejects(c.put('time',{...base}),e=>e.status===422);
});
test('M08: lote reprovado não sai; quantidades e evidência preservadas por empresa',async()=>{
 const lot=(await records('quality_lot'))[0];await run('/operacoes/'+order.id+'/lote/'+lot.id+'/inspecao',command({revision:0,decision:'reprovado',inspection:'Cor fora do padrão técnico',evidence:{filename:'inspecao.pdf',content:Buffer.from('%PDF-1.4\nEvidência de teste')}}));const evidence=(await records('quality_evidence'))[0];const download=await get('/qualidade/evidencias/'+evidence.id);assert.equal(download.mime,'application/pdf');await assert.rejects(run('/qualidade/evidencias/'+evidence.id,{}, {method:'GET',company:1}),e=>e.status===404);const view=(await get('/chao-fabrica/'+order.id)).props;money(view.quantitySummary[0].good,'0');money(view.quantitySummary[0].rejected,'6');money(view.quantitySummary[0].scrap,'1');money(view.quantitySummary[0].remaining,'10');await assert.rejects(run('/entregas/'+order.id+'/nova',command({recipient:'Cliente',method:'retirada',address:'Balcão',items:[{item_index:0,quantity:'1'}]})),e=>e.status===409);await assert.rejects(run('/chao-fabrica/'+order.id,{}, {method:'GET',company:1}),e=>e.status===404);
});
test('M08: QR real contém apenas link autenticado; usuário de outra empresa não acessa',async()=>{
 const qr=await get('/chao-fabrica/'+order.id+'/qr');assert.equal(qr.mime,'image/svg+xml');assert(qr.binary.toString().includes('<svg'));assert(!qr.binary.toString().includes('token'));await assert.rejects(run('/chao-fabrica/'+order.id+'/qr',{}, {method:'GET',company:1}),e=>e.status===404);
});
test('M08: tolerância de consumo exige causa e justificativa sem duplicar movimento',async()=>{
 const unit=await seed('unidades',{name:'Folha M08',symbol:'fl',dimension:'contagem',active:true}),material=await seed('insumos',{name:'Papel de teste M08',active:true,storage_unit_id:unit.id,purchase_unit_id:unit.id}),c=await context();await require('../runtime/catalog-stock').movement(c,material,{kind:'entrada',quantity:'20',unit_id:unit.id,total_cost:'20',reason:'Entrada controlada para teste'});const s=await c.get('order',order.id);s.snapshot.items[0].materials=[{material_id:material.id,name:material.name,symbol:'fl',storage_quantity:'10',cost:'10'}];await c.put('order',s,s.id);await require('../runtime/production').consume(c,s,{material_id:material.id,kind:'consumo',production_stage:'Impressão',quantity:'10',reason:'Consumo esperado'});const value={material_id:material.id,kind:'perda',production_stage:'Impressão',quantity:'1'};await assert.rejects(run('/os/'+s.id+'/consumos',command(value)),e=>e.status===422);await assert.rejects(run('/os/'+s.id+'/consumos',command({...value,loss_code:'qualidade'})),e=>e.status===422);const body=command({...value,loss_code:'qualidade',deviation_reason:'Perda por ajuste de registro'});await run('/os/'+s.id+'/consumos',body);await run('/os/'+s.id+'/consumos',body);assert.equal((await records('consumption')).length,2);money((await require('../runtime/catalog-stock').balance(c,material.id)).physical,'9');
});
test('M08: entrega parcial repetida não gera consumo nem custo novamente',async()=>{
 const lot=await seed('quality_lot',{order_id:order.id,operation_id:op.id,item_index:0,item_name:'Cartões',quantity:'10',decision:'aprovado',revision:0}),before=await records('movement'),times=await records('time'),consumption=await records('consumption');const body=command({recipient:'Cliente de teste',method:'retirada',address:'Balcão',items:[{item_index:0,quantity:'6'}]});await run('/entregas/'+order.id+'/nova',body);await run('/entregas/'+order.id+'/nova',body);const delivery=(await records('partial_delivery'))[0];await run('/entregas/'+order.id+'/'+delivery.id+'/enviar',command({revision:0}));await run('/entregas/'+order.id+'/nova',command({recipient:'Cliente de teste',method:'retirada',address:'Balcão',items:[{item_index:0,quantity:'4'}]}));assert.equal((await records('partial_delivery')).length,2);assert.deepEqual(await records('movement'),before);assert.deepEqual(await records('time'),times);assert.deepEqual(await records('consumption'),consumption);money((await get('/entregas/'+order.id)).props.items[0].available,'0');
});
