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
let material,supplier,purchase,quote,unit;
test('M07: cotação compara custo entregue e converte oferta em compra uma única vez',async()=>{
 unit=await seed('unidades',{name:'Unidade',symbol:'un',dimension:'contagem',active:true});material=await seed('insumos',{name:'Papel M07',active:true,purchase_unit_id:unit.id,storage_unit_id:unit.id,minimum_stock:'20'});supplier=await seed('fornecedores',{name:'Fornecedor M07',active:true});
 await run('/suprimentos/cotacoes',command({name:'Compra de papel',material_id:material.id,quantity:'10'}));quote=(await records('purchase_quote'))[0];
 await run('/suprimentos/cotacoes/'+quote.id+'/oferta',command({revision:0,supplier_id:supplier.id,unit_price:'9',freight:'10',other_costs:'0',expected_date:today(),valid_until:today(),payment_due_date:today(),payment_condition:'Três parcelas a combinar',reference:'Oferta 123'}));const offer=(await records('purchase_offer'))[0];money(offer.total,'100');money(offer.delivered_unit_cost,'10');
 const body=command({revision:1,offer_id:offer.id}),route='/suprimentos/cotacoes/'+quote.id+'/comprar';await run(route,body);await run(route,body);assert.equal((await records('purchase')).length,1);purchase=(await records('purchase'))[0];money(purchase.total,'100');assert.equal(purchase.offer_snapshot.reference,'Oferta 123');
});
test('M07: recebe seis de dez; encerra quatro com abatimento documentado e sem caixa',async()=>{
 await run('/compras/'+purchase.id+'/situacao',command({action:'confirmar'}));let pending=await require('../runtime/procurement').incoming(await context(),material.id);money(pending,'10');const item=(await records('purchase_item'))[0];await run('/compras/'+purchase.id+'/recebimentos',command({items:[{id:item.id,quantity:'6'}]}));money(await require('../runtime/procurement').incoming(await context(),material.id),'4');const view=(await get('/suprimentos/compras/'+purchase.id)).props,body=command({fingerprint:view.fingerprint,reduction_amount:'40',origin_reference:'ACORDO ENCERRAMENTO 001'});await run('/suprimentos/compras/'+purchase.id+'/encerrar',body);await run('/suprimentos/compras/'+purchase.id+'/encerrar',body);money((await require('../runtime/catalog-stock').balance(await context(),material.id)).physical,'6');money(await require('../runtime/procurement').incoming(await context(),material.id),'0');const dues=await require('../runtime/finance-agreements').rows(await context(),'purchase',await (await context()).get('purchase',purchase.id));money(dues.reduce((a,x)=>D(a).plus(x.balance),'0'),'60');assert.equal((await records('purchase_payment')).length,0);money((await records('purchase_item'))[0].closed_quantity,'4');await assert.rejects(run('/compras/'+purchase.id+'/recebimentos',command({items:[{id:item.id,quantity:'4'}]})),e=>e.status===409||e.status===422);
});
test('M07: transferência preserva físico e custo total; reserva impede movimentação indevida',async()=>{
 await run('/estoque/locais',command({name:'Prateleira A'}));const local=(await records('stock_location'))[0],state=()=>require('../runtime/stock-locations').state(contextCached,material.id),contextCached=await context();let s=await state();const before=s.global,body=command({material_id:material.id,from_location_id:0,to_location_id:local.id,quantity:'4',location_revision:s.last_id,stock_revision:s.global.last_id});await run('/estoque/locais/transferir',body);await run('/estoque/locais/transferir',body);s=await state();money(s.global.physical,before.physical);money(s.global.value,before.value);money(s.rows.find(x=>x.location_id===local.id).physical,'4');assert.equal((await records('stock_transfer')).length,1);
 const order=await seed('order',{status:'producao',number:'OS-M07'});await require('../runtime/catalog-stock').reserve(contextCached,material,{quantity:'3',location_id:local.id,reference:'Reserva M07'},order.id);s=await state();await assert.rejects(run('/estoque/locais/transferir',command({material_id:material.id,from_location_id:local.id,to_location_id:0,quantity:'2',location_revision:s.last_id,stock_revision:s.global.last_id})),e=>e.status===409);await require('../runtime/catalog-stock').movement(contextCached,material,{kind:'saida',quantity:'3',unit_id:unit.id,reason:'Consumo de reserva no local',location_id:local.id},{order_id:order.id});s=await state();money(s.rows.find(x=>x.location_id===local.id).physical,'1');money(s.global.reserved,'0');
});
test('M07: sobras classificam saldo existente e não criam novas unidades',async()=>{
 const before=await require('../runtime/catalog-stock').balance(await context(),material.id);await run('/estoque/sobras',command({material_id:material.id,location_id:0,quantity:'1',width_mm:'500',height_mm:'300',condition:'Apta após inspeção',origin_reference:'CORTE OS 123'}));const after=await require('../runtime/catalog-stock').balance(await context(),material.id);money(after.physical,before.physical);money(D(before.available).minus(after.available),'1');const remnant=(await records('stock_remnant'))[0];await run('/estoque/sobras/'+remnant.id+'/liberar',command({revision:0}));money((await require('../runtime/catalog-stock').balance(await context(),material.id)).available,before.available);
});
test('M07: isolamento de empresa e formulário de encerramento obsoleto são negados',async()=>{
 await assert.rejects(run('/suprimentos/compras/'+purchase.id,{}, {method:'GET',company:1}),e=>e.status===404);await assert.rejects(run('/estoque/locais/'+material.id,{}, {method:'GET',company:1}),e=>e.status===404);await assert.rejects(run('/suprimentos/compras/'+purchase.id+'/encerrar',command({fingerprint:'old',reduction_amount:'0',origin_reference:'DOC 456'})),e=>e.status===409);
});
test('M07: alçada bloqueia confirmação e autoaprovação; outro gestor aprova',async()=>{
 const p=await seed('purchase',{status:'rascunho',supplier_id:supplier.id,total:'500',number:'CP-ALCADA',events:[]});await run('/suprimentos/politica',command({revision:0,enabled:true,limit:'100'}));await assert.rejects(run('/compras/'+p.id+'/situacao',command({action:'confirmar'})),e=>e.status===409);let view=(await get('/suprimentos/compras/'+p.id)).props;await run('/suprimentos/compras/'+p.id+'/solicitar-aprovacao',command({fingerprint:view.fingerprint}));const approval=(await records('purchase_approval'))[0];await assert.rejects(run('/suprimentos/compras/'+p.id+'/aprovar',command({fingerprint:view.fingerprint,approval_id:approval.id})),e=>e.status===403);
 const other=(await db.query('INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *',['Gestor distinto','gestor@m07.invalid','unused',companies[0]])).rows[0];await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[0],other.id,['gestor']]);const req=request('/suprimentos/compras/'+p.id+'/aprovar',command({fingerprint:view.fingerprint,approval_id:approval.id}));req.session.user=other;await engine.run(req);await run('/compras/'+p.id+'/situacao',command({action:'confirmar'}));assert.equal((await (await context()).get('purchase',p.id)).status,'enviado');
});
test('M07: inventário detecta transferência concorrente sem mudança de saldo global',async()=>{
 await run('/estoque/inventarios',command({name:'Inventário concorrente M07',items:[{material_id:material.id}]}));let inv=(await records('inventory_session'))[0];await run('/estoque/inventarios/'+inv.id+'/contar',command({revision:0,items:[{material_id:material.id,counted:'3',excess_cost:'0'}]}));await run('/estoque/inventarios/'+inv.id+'/submeter',command({revision:1}));const s=await require('../runtime/stock-locations').state(await context(),material.id),location=(await records('stock_location'))[0];await run('/estoque/locais/transferir',command({material_id:material.id,from_location_id:0,to_location_id:location.id,quantity:'1',location_revision:s.last_id,stock_revision:s.global.last_id}));const other=(await db.query("SELECT * FROM tx11_users WHERE email='gestor@m07.invalid'")).rows[0],req=request('/estoque/inventarios/'+inv.id+'/aprovar',command({revision:2}));req.session.user=other;await assert.rejects(engine.run(req),e=>e.status===409);money((await require('../runtime/catalog-stock').balance(await context(),material.id)).physical,'3');
});
test('M07: encerrar sem abatimento conserva obrigação integral e conversão histórica',async()=>{
 const box=await seed('unidades',{name:'Caixa',symbol:'cx',dimension:'embalagem',active:true}),mat=await seed('insumos',{name:'Caixas de folhas',active:true,purchase_unit_id:box.id,storage_unit_id:unit.id}),conversion=await seed('conversion',{material_id:mat.id,from_unit_id:box.id,to_unit_id:unit.id,from_symbol:'cx',to_symbol:'un',source_quantity:'1',target_quantity:'500',revision:1});await run('/compras',command({supplier_id:supplier.id,items:[{material_id:mat.id,quantity:'10',unit_price:'10'}]}));const p=(await records('purchase'))[0];await run('/compras/'+p.id+'/situacao',command({action:'confirmar'}));await (await context()).put('conversion',{...conversion,target_quantity:'600',revision:2},conversion.id);const item=(await records('purchase_item')).find(x=>x.order_id===p.id);await run('/compras/'+p.id+'/recebimentos',command({items:[{id:item.id,quantity:'6'}]}));money((await require('../runtime/catalog-stock').balance(await context(),mat.id)).physical,'3000');const view=(await get('/suprimentos/compras/'+p.id)).props;await run('/suprimentos/compras/'+p.id+'/encerrar',command({fingerprint:view.fingerprint,reduction_amount:'0',origin_reference:'ACORDO COM MULTA 002'}));const detail=await require('../runtime/purchase-finance').details(await context(),await (await context()).get('purchase',p.id));money(detail.reduce((a,x)=>D(a).plus(x.balance),'0'),'100');
});
test('M07: alçada financeira aprova encerramento inteiro, sem abatimento antecipado',async()=>{
 const p=await seed('purchase',{status:'parcial',supplier_id:supplier.id,supplier_name:supplier.name,total:'100',number:'CP-FIN-ALCADA',payable_plan:[{sequence:1,amount:'100',due_date:today()}],finance_revision:0});await seed('purchase_item',{order_id:p.id,material_id:material.id,quantity:'10',received_quantity:'6',subtotal:'100',allocated_costs:'0',received_cost:'60',conversion:{source_quantity:'1',target_quantity:'1'}});const other=(await db.query('INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *',['Financeiro distinto','finance@m07.invalid','unused',companies[0]])).rows[0];await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[0],other.id,['financeiro']]);const fingerprint=(await get('/suprimentos/compras/'+p.id)).props.fingerprint,body=command({fingerprint,reduction_amount:'40',origin_reference:'ALCADA FINANCEIRA 001'}),route='/suprimentos/compras/'+p.id+'/encerrar';let req=request(route,body);req.session.user=other;await engine.run(req);assert.equal((await (await context()).get('purchase',p.id)).status,'parcial');assert.equal((await records('financial_return')).filter(x=>x.source_id===p.id).length,0);const approval=(await db.query('SELECT * FROM tx11_approvals WHERE company_id=$1 ORDER BY id DESC',[companies[0]])).rows[0];assert.equal(approval.path,route);await run('/financeiro/aprovacoes/'+approval.id,command({status:'aprovado'}));req=request(route,{...body,request_id:crypto.randomUUID(),approval_id:approval.id});req.session.user=other;await engine.run(req);assert.equal((await (await context()).get('purchase',p.id)).status,'encerrado');assert.equal((await records('financial_return')).filter(x=>x.source_id===p.id).length,1);
});
