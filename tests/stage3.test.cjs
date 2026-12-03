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

let fixture={};
test('planejamento não duplica estoque livre; agendamento respeita capacidade e sequência',async()=>{
 const c=await context(),stock=require('../runtime/catalog-stock');const unit=await seed('unidades',{name:'Unidade',symbol:'un',dimension:'contagem',active:true});const mat=await seed('insumos',{name:'Papel',active:true,storage_unit_id:unit.id,purchase_unit_id:unit.id,consumption_unit_id:unit.id,minimum_stock:'0'});await stock.movement(c,mat,{kind:'entrada',quantity:'5',unit_id:unit.id,total_cost:'10',reason:'Saldo inicial da produção'});
 const customer=await seed('clientes',{name:'Cliente piloto sintético',active:true}),snapshot={items:[{product_name:'Convites',quantity:'10',materials:[{material_id:mat.id,name:mat.name,symbol:'un',storage_quantity:'10',cost:'20'}],operations:[{name:'Impressão',minutes:'10'},{name:'Acabamento',minutes:'20'}],minutes:'30',labor_total:'15',fixed_allocated:'0',extras_total:'0'}],sale_total:'100',cost_total:'35',price:{fees_amount:'0'},customer:{id:customer.id}};const order=await seed('order',{number:'OS-PILOTO',title:'Piloto sintético',customer:'Cliente piloto sintético',customer_id:customer.id,status:'em_producao',art_status:'aprovada',due_date:today(),snapshot});
 const body=command();await run('/operacoes/'+order.id+'/iniciar',body);await run('/operacoes/'+order.id+'/iniciar',body);let ops=await records('execution_operation');assert.equal(ops.length,2);ops.sort((a,b)=>a.sequence-b.sequence);
 const plan=await require('../runtime/segment-planning').report(c);money(plan.materials[0].shortage,5);
 await run('/planejamento/recursos',command({name:'Impressora',daily_minutes:'60'}));const resource=(await records('work_center'))[0];await run('/planejamento/capacidade',command({resource_id:resource.id,day:today(),minutes:'60',revision:0}));
 const action=(op,a,extra)=>run('/operacoes/'+order.id+'/operacao/'+op.id+'/'+a,command({revision:op.revision,...extra}));
 await assert.rejects(action(ops[0],'agendar',{resource_id:resource.id,day:today(),minutes:'61'}),/Capacidade/);for(const op of ops)await action(op,'agendar',{resource_id:resource.id,day:today(),minutes:op.planned_minutes});
 ops=(await records('execution_operation')).sort((a,b)=>a.sequence-b.sequence);await assert.rejects(action(ops[1],'iniciar'),/anteriores/);await assert.rejects(action(ops[0],'iniciar'),/materiais/);
 await stock.movement(c,mat,{kind:'entrada',quantity:'5',unit_id:unit.id,total_cost:'10',reason:'Reposição para o piloto'});await action(ops[0],'iniciar');let op=await c.get('execution_operation',ops[0].id);await action(op,'concluir',{worker_id:users[0].id,worked_on:today(),minutes:'10'});op=await c.get('execution_operation',ops[1].id);await action(op,'iniciar');op=await c.get('execution_operation',op.id);await action(op,'concluir',{worker_id:users[0].id,worked_on:today(),minutes:'20',quantity:'4'});
 fixture={order,mat,unit,resource,customer,opId:op.id};
});

test('qualidade bloqueia expedição, retrabalho preserva tempo; entregas parciais não repetem quantidades',async()=>{
 const {order,resource,opId}=fixture,c=await context(),base='/operacoes/'+order.id;let lot=(await records('quality_lot'))[0];await assert.rejects(run('/entregas/'+order.id+'/nova',command({items:[{item_index:0,quantity:'4'}],recipient:'Cliente',method:'entrega',address:'Rua do piloto'})),/liberada/);
 await run(base+'/lote/'+lot.id+'/inspecao',command({revision:0,decision:'reprovado',inspection:'Impressão fora do padrão'}));const again=async(quantity)=>{let op=await c.get('execution_operation',opId);await run(base+'/operacao/'+opId+'/reabrir',command({revision:op.revision}));op=await c.get('execution_operation',opId);await run(base+'/operacao/'+opId+'/agendar',command({revision:op.revision,resource_id:resource.id,day:today(),minutes:'10'}));op=await c.get('execution_operation',opId);await run(base+'/operacao/'+opId+'/iniciar',command({revision:op.revision}));op=await c.get('execution_operation',opId);await run(base+'/operacao/'+opId+'/concluir',command({revision:op.revision,worker_id:users[0].id,worked_on:today(),minutes:'10',quantity}));return (await records('quality_lot'))[0];};
 lot=await again('4');assert.equal((await c.get('execution_operation',opId)).rework_count,1);await run(base+'/lote/'+lot.id+'/inspecao',command({revision:0,decision:'aprovado',inspection:'Acabamento e cor conferidos'}));
 const create=command({items:[{item_index:0,quantity:'4'}],recipient:'Cliente',method:'entrega',address:'Rua do piloto'});await run('/entregas/'+order.id+'/nova',create);await run('/entregas/'+order.id+'/nova',create);assert.equal((await records('partial_delivery')).length,1);await assert.rejects(run('/entregas/'+order.id+'/nova',{...create,request_id:crypto.randomUUID()}),/alocada/);
 const delivery=(await records('partial_delivery'))[0];await run('/entregas/'+order.id+'/'+delivery.id+'/enviar',command({revision:0}));const receipt=command({revision:1,received_by:'Cliente do piloto',proof:{filename:'recibo.pdf',content:Buffer.from('%PDF-1.7 recibo')}});await run('/entregas/'+order.id+'/'+delivery.id+'/receber',receipt);await run('/entregas/'+order.id+'/'+delivery.id+'/receber',receipt);let balances=await require('../runtime/segment-deliveries').balances(c,order);money(balances[0].delivered,4);
 await assert.rejects(c.put('order',{...order,status:'concluida'},order.id),/qualidade/);
 lot=await again('6');await run(base+'/lote/'+lot.id+'/inspecao',command({revision:0,decision:'aprovado',inspection:'Lote final conferido'}));await run('/os/'+order.id+'/consumos',command({material_id:fixture.mat.id,kind:'consumo',production_stage:'Acabamento',quantity:'10'}));await seed('plan',{order_id:order.id,assignee_id:users[0].id,revision:0,production_days:1});await seed('check',{order_id:order.id,checked:true,title:'Inspeção final'});await run('/os/'+order.id+'/concluir',command({confirmed_consumption:true,remaining:[]}));
 await assert.rejects(run('/expedicao/'+order.id+'/configure',command({revision:0})),/parciais/);
 const model=await require('../runtime/report-model')(c,await c.get('order',order.id));money(model.time.actual_minutes,50);assert.equal((await records('time')).length,4);money((await records('time')).filter(x=>x.rework).reduce((a,x)=>a.plus(x.minutes),D(0)),10);
});

test('portal expira/revoga e não expõe custo, credenciais, notas ou outro pedido',async()=>{
 const {order}=fixture;const link=await run('/os/'+order.id+'/portal/criar',command({days:7}));const u=new URL(link.portalLink),r=request(u.pathname.replace('/tuxtech/erp',''),{}, {method:'GET'});r.query={token:u.searchParams.get('token')};r.ip='teste';const page=(await engine.run(r)).data;assert.equal(page.component,'segment-portal');assert.equal(page.props.order.number,order.number);const raw=JSON.stringify(page);for(const field of ['cost_total','planned_cost','fees_amount','token_hash','reason','inspection','bankAccounts'])assert(!raw.includes(field),field);
 await assert.rejects(engine.run({...r,path:'/portal/pedido/'+(order.id+1)}),e=>e.status===410);await run('/os/'+order.id+'/portal/revogar',command());await assert.rejects(engine.run(r),e=>e.status===410);const renewed=await run('/os/'+order.id+'/portal/criar',command({days:1}));const token=new URL(renewed.portalLink).searchParams.get('token');await db.query("UPDATE tx11_tokens SET expires_at=now()-interval '1 second' WHERE company_id=$1 AND kind='customer_portal' AND target_id=$2",[companies[0],order.id]);await assert.rejects(engine.run({...r,query:{token}}),e=>e.status===410);
 await assert.rejects(run('/operacoes/'+order.id,{}, {method:'GET',company:1}),e=>e.status===404);
});

test('ações de atendimento são deduplicadas e não enviam mensagens',async()=>{
 await run('/atendimento/acoes/atualizar',command());let tasks=await records('attention_task');const before=tasks.length;await require('../runtime/segment-attention').schedule({...db,async connect(){return db}});await run('/atendimento/acoes/atualizar',command());assert.equal((await records('attention_task')).length,before);const task=tasks.find(x=>x.kind==='entrega');assert(task);await run('/atendimento/acoes/'+task.id,command({revision:task.revision}));await run('/atendimento/acoes/atualizar',command());assert.equal((await (await context()).get('attention_task',task.id)).status,'concluida');assert.equal((await db.query("SELECT count(*)::int n FROM tx_wa_messages WHERE direction='saida'")).rows[0].n,0);
});

test('pilotos: sem dados não há metas; linha de base é observada; IA e relatório usam números idênticos',async()=>{
 const metrics=require('../runtime/pilot-metrics'),c=await context();const empty=await metrics.report(c);assert.equal(empty.coverage.pilots,0);assert(empty.metrics.every(x=>x.value===null));await assert.rejects(run('/pilotos/linha-base',command({from:today(),to:today()})),/observações reais/);
 const {customer,order}=fixture;await run('/pilotos/clientes',command({customer_id:customer.id,active:true,revision:0,authorization:'Piloto sintético de regressão'}));const quote=await seed('quote',{customer_id:customer.id,status:'aprovado',number:'OR-TEST'});await (await context()).audit('orcamento.liberado','orcamento:'+quote.id);
 const q={from:today(),to:today()},report=await metrics.report(c,q),ai=await require('../runtime/assistant').execute(c,'indicadores_piloto',{de:today(),ate:today()});assert.deepEqual(ai,report);money(report.metrics.find(x=>x.key==='conversion').value,100);money(report.metrics.find(x=>x.key==='on_time').value,0);money(report.metrics.find(x=>x.key==='rework').value,100);assert.equal(report.coverage.inspected_orders,1);
 await run('/pilotos/linha-base',command(q));const baseline=(await records('pilot_baseline'))[0],deadline=new Date(Date.now()+7*86400000).toISOString().slice(0,10);await run('/pilotos/metas',command({baseline_id:baseline.id,metric:'on_time',target:'80',deadline}));assert.equal((await records('pilot_target'))[0].baseline_value,report.metrics.find(x=>x.key==='on_time').value);
 const financial=await require('../runtime/assistant').execute(c,'financeiro',{}),screen=await run('/relatorios/financeiro',{}, {method:'GET'});assert.equal(financial.totais.a_receber,screen.props.report.receivable);
});

test('recurso conserva reservas de capacidade de cada execução; novos limites não apagam uso passado',async()=>{
 const c=await context(),cap=await require('../runtime/segment-planning').capacity(c,fixture.resource,today());money(cap.scheduled,50);money(cap.actual_minutes,50);await assert.rejects(run('/planejamento/capacidade',command({resource_id:fixture.resource.id,day:today(),minutes:'49',revision:1})),/capacidade/);
 await assert.rejects(run('/os/'+fixture.order.id+'/fluxo/cancel',command({confirmed:true})),/encerrada/);
 const model=await require('../runtime/report-model')(c,await c.get('order',fixture.order.id));assert.equal(model.dispatch_status,'parcial');money(model.material_actual,20);
});

test('qualidade tem acesso à inspeção sem snapshot comercial; estoque não aprova lote e arte executada é preservada',async()=>{
 const c=await context(),order=await seed('order',{number:'OS-QC',title:'Permissões',status:'em_producao',art_status:'aprovada',snapshot:{items:[{product_name:'Teste',quantity:'1',materials:[],operations:[]}],sale_total:'100',cost_total:'80',price:{fees_amount:'0'}}});await run('/operacoes/'+order.id+'/iniciar',command());
 const qa=(await db.query('INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *',['Qualidade','qualidade@teste.invalid','unused',companies[0]])).rows[0];await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[0],qa.id,['qualidade']]);const req=request('/operacoes/'+order.id,{}, {method:'GET'});req.session.user=qa;const result=(await engine.run(req)).data;assert.equal(result.props.order.snapshot,undefined);assert.equal(result.props.canInspect,true);assert.equal(result.props.canPlan,false);
 let op=(await records('execution_operation')).find(x=>x.order_id===order.id);await run('/operacoes/'+order.id+'/operacao/'+op.id+'/agendar',command({revision:0,resource_id:fixture.resource.id,day:today(),minutes:'5'}));op=await c.get('execution_operation',op.id);await run('/operacoes/'+order.id+'/operacao/'+op.id+'/iniciar',command({revision:op.revision}));await assert.rejects(run('/os/'+order.id+'/fluxo/art',command({file:{filename:'arte.pdf',content:Buffer.from('%PDF-1.7')}})),/roteiro/);await db.query('UPDATE tx11_memberships SET roles=$3 WHERE company_id=$1 AND user_id=$2',[companies[0],qa.id,['estoque']]);const denied=request('/operacoes/'+order.id+'/lote/1/inspecao',command({revision:0,decision:'aprovado',inspection:'Conferência sem permissão'}));denied.session.user=qa;await assert.rejects(engine.run(denied),e=>e.status===403);
});

test('demanda concorrente não promete o mesmo material a duas OS',async()=>{
 const c=await context(),stock=require('../runtime/catalog-stock'),unit=fixture.unit,mat=await seed('insumos',{name:'Material concorrente',active:true,storage_unit_id:unit.id,purchase_unit_id:unit.id,consumption_unit_id:unit.id});await stock.movement(c,mat,{kind:'entrada',quantity:'5',unit_id:unit.id,total_cost:'10',reason:'Estoque compartilhado entre pedidos'});const orders=[];
 for(let i=0;i<2;i++)orders.push(await seed('order',{number:'OS-CONCORRENTE-'+i,status:'em_producao',art_status:'aprovada',due_date:today(),snapshot:{items:[{product_name:'Peça',quantity:'4',materials:[{material_id:mat.id,name:mat.name,storage_quantity:'4',cost:'8'}],operations:[{name:'Conferir',minutes:'2'}]}]}}));
 const needs=await require('../runtime/segment-planning').materials(c,orders);money(needs[0].allocated,4);money(needs[1].allocated,1);money(needs[1].shortage,3);
 const ops=[];for(const o of orders){await run('/operacoes/'+o.id+'/iniciar',command());const op=(await records('execution_operation')).find(x=>x.order_id===o.id);await run('/operacoes/'+o.id+'/operacao/'+op.id+'/agendar',command({revision:0,resource_id:fixture.resource.id,day:today(),minutes:'2'}));ops.push(await c.get('execution_operation',op.id));}
 await run('/operacoes/'+orders[0].id+'/operacao/'+ops[0].id+'/iniciar',command({revision:ops[0].revision}));await assert.rejects(run('/operacoes/'+orders[1].id+'/operacao/'+ops[1].id+'/iniciar',command({revision:ops[1].revision})),/insuficientes/);money((await stock.balance(c,mat.id)).reserved,4);
});

test('entrega final atualiza indicador e resolve acompanhamento sem reescrever linha de base',async()=>{
 const {order}=fixture;await run('/entregas/'+order.id+'/nova',command({items:[{item_index:0,quantity:'6'}],recipient:'Cliente piloto',method:'retirada',address:'Balcão da empresa'}));const delivery=(await records('partial_delivery'))[0];await run('/entregas/'+order.id+'/'+delivery.id+'/enviar',command({revision:0}));await run('/entregas/'+order.id+'/'+delivery.id+'/receber',command({revision:1,received_by:'Cliente piloto',proof:{filename:'final.pdf',content:Buffer.from('%PDF-1.7 entrega final')}}));const report=await require('../runtime/pilot-metrics').report(await context(),{from:today(),to:today()});money(report.metrics.find(x=>x.key==='on_time').value,100);const baseline=(await records('pilot_baseline'))[0];money(baseline.report.metrics.find(x=>x.key==='on_time').value,0);const task=(await records('attention_task')).find(x=>x.order_id===order.id&&x.kind==='entrega');assert.equal(task.status,'resolvida');assert.equal((await require('../runtime/report-model')(await context(),await (await context()).get('order',order.id))).dispatch_status,'entregue');
});
