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


async function material(){const u=await seed('unidades',{name:'Folha',symbol:'fl',dimension:'contagem',active:true});return seed('insumos',{name:'Papel',active:true,storage_unit_id:u.id,purchase_unit_id:u.id,consumption_unit_id:u.id,minimum_stock:'10',purchase_price:'2',price_date:'2020-01-01',price_max_age_days:90,lead_time_days:5})}
async function approver(){const user=(await db.query("INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES('Aprovador','approve@teste.invalid','unused',now(),$1) RETURNING *",[companies[0]])).rows[0];await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[0],user.id,['gestor']]);return user;}
async function approve(id,body,user){const req=request('/estoque/inventarios/'+id+'/aprovar',body);req.session.user=user;return engine.run(req)}
test('inventário exige outro aprovador, preserva custo e rejeita reserva incompatível ou estoque alterado',async()=>{
 const stock=require('../runtime/catalog-stock'),mat=await material(),c=await context();await stock.movement(c,mat,{kind:'entrada',quantity:'10',total_cost:'20',reason:'Entrada inicial de teste'});
 await assert.rejects(run('/estoque/'+mat.id+'/movimentos',command({kind:'contagem',quantity:'8',expected_last_id:0})),/sessão de inventário/);
 await run('/estoque/inventarios',command({name:'Contagem física',items:[{material_id:mat.id}]}));let inv=(await records('inventory_session'))[0],base='/estoque/inventarios/'+inv.id;
 await assert.rejects(run(base+'/contar',command({revision:0,items:[{material_id:mat.id,counted:'9'},{material_id:mat.id,counted:'9'}]})),/todos|repetido/);
 await run(base+'/contar',command({revision:0,items:[{material_id:mat.id,counted:'8'}]}));await run(base+'/submeter',command({revision:1}));await assert.rejects(run(base+'/aprovar',command({revision:2})),/outro usuário/);
 await assert.rejects(run(base+'/aprovar',command({revision:2}),{company:1}),/encontrado/);
 const user=await approver();await stock.reserve(await context(),mat,{quantity:'9',reference:'Reserva da produção'},null);await assert.rejects(approve(inv.id,command({revision:2}),user),/reservas/);const reservation=(await records('reservation'))[0];await (await context()).put('reservation',{...reservation,released_at:new Date().toISOString()},reservation.id);
 const body=command({revision:2});await approve(inv.id,body,user);await approve(inv.id,body,user);const bal=await stock.balance(await context(),mat.id);money(bal.physical,8);money(bal.value,16);assert.equal((await records('movement')).filter(x=>x.inventory_session_id===inv.id).length,1);
 await run('/estoque/inventarios',command({name:'Contagem concorrente',items:[{material_id:mat.id}]}));inv=(await records('inventory_session'))[0];base='/estoque/inventarios/'+inv.id;await run(base+'/contar',command({revision:0,items:[{material_id:mat.id,counted:'7'}]}));await run(base+'/submeter',command({revision:1}));await stock.movement(await context(),mat,{kind:'entrada',quantity:'1',total_cost:'2',reason:'Recebimento durante contagem'});await assert.rejects(approve(inv.id,command({revision:2}),user),/Estoque mudou/);money((await stock.balance(await context(),mat.id)).physical,9);
});
test('reposição usa disponível e avisa preço antigo; conversões exigem revisão e preservam snapshots',async()=>{
 const mat=await material(),stock=require('../runtime/catalog-stock');const page=await run('/estoque/reposicao',{}, {method:'GET'});const row=page.props.rows.find(x=>x.material_id===mat.id);money(row.suggested_quantity,10);assert.match(row.price_warning,/desatualizado/);
 assert.match(stock.priceInfo({...mat,price_date:null}).warning,/sem data/);assert.equal(stock.priceInfo({...mat,price_date:today()}).warning,null);
 const box=await seed('unidades',{name:'Caixa',symbol:'cx',dimension:'embalagem',active:true}),base='/estoque/'+mat.id+'/conversoes',body={from_unit_id:box.id,source_quantity:'1',target_quantity:'500',kind:'embalagem',notes:'Uma caixa contém quinhentas folhas'};
 await run(base,command({...body,revision:0}));const snap=await stock.conversion(await context(),mat,box.id);money(stock.convert('2',snap),1000);
 await assert.rejects(run(base,command({...body,target_quantity:'400',revision:0})),/alterado|revisão|Atualize/i);await run(base,command({...body,target_quantity:'400',revision:1}));money(stock.convert('2',snap),1000);money(stock.convert('2',await stock.conversion(await context(),mat,box.id)),800);
});
