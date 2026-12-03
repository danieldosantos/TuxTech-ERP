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


let unit,area,product;
const model=extra=>command({blueprint:'cartao',action:'criar',revision:0,product_name:'Cartão modelo',material_name:'Papel modelo',operation_name:'Corte modelo',resource_name:'Impressora modelo',unit_id:unit.id,purchase_price:'1.00',hourly_rate:'30',daily_minutes:'480',setup_minutes:'5',minutes_per_unit:'0.1',width_mm:'90',height_mm:'50',sheet_width_mm:'210',sheet_height_mm:'297',margin_mm:'5',gap_mm:'2',loss_percent:'2',...extra});
test('M02: progresso real, rascunho persistente por usuário/empresa e revisão concorrente',async()=>{
 unit=await seed('unidades',{name:'Folha',symbol:'fl',dimension:'contagem',active:true});area=await seed('unidades',{name:'Metro quadrado',symbol:'m²',dimension:'area',base_factor:'1',active:true});
 let page=await run('/dashboard',{}, {method:'GET'});assert.equal(page.props.onboarding.completed,1);assert.equal(page.props.onboarding.steps.find(x=>x.key==='quote').done,false);
 await run('/implantacao/modelo',model({action:'rascunho',purchase_price:'',password:'não deve persistir',file:'não deve persistir'}));page=await run('/implantacao',{}, {method:'GET'});assert.equal(page.props.draft.product_name,'Cartão modelo');assert.equal(page.props.revision,1);assert(!('password' in page.props.draft));assert(!('file' in page.props.draft));
 await assert.rejects(run('/implantacao/modelo',model({action:'rascunho',revision:0})),e=>e.status===409);
 const other=await run('/implantacao',{}, {method:'GET',company:1});assert.deepEqual(other.props.draft,{});assert.equal(other.props.revision,0);
});
test('M02: criação atômica, repetição sem duplicar, duplicidade preserva existentes',async()=>{
 const body=model({revision:1});await run('/implantacao/modelo',body);await run('/implantacao/modelo',body);
 for(const type of ['insumos','operacoes','work_center','produtos','recipe'])assert.equal((await records(type)).length,1,type);
 product=(await records('produtos'))[0];assert.equal((await records('recipe'))[0].version,1);
 const page=await run('/implantacao',{}, {method:'GET'});assert.equal(page.props.lastCreated.product_id,product.id);assert.equal(page.props.onboarding.completed,4);
 await assert.rejects(run('/implantacao/modelo',model({revision:2})),e=>e.status===409);assert.equal((await records('produtos')).length,1);
 const before=(await db.query('SELECT count(*)::int n FROM tx11_records')).rows[0].n;
 await assert.rejects(run('/implantacao/modelo',model({revision:2,product_name:'Modelo inválido',material_name:'Material inválido',operation_name:'Operação inválida',resource_name:'Recurso inválido',sheet_width_mm:'1'})),/margens|cabe/);
 assert.equal((await db.query('SELECT count(*)::int n FROM tx11_records')).rows[0].n,before);assert.equal((await run('/implantacao',{}, {method:'GET'})).props.revision,2);
});
test('M02: primeiro orçamento com modelo sem alterar código e progresso completo',async()=>{
 await run('/producao-cadastros/despesas',command({name:'Custo inicial',month:today().slice(0,7),amount:'100',business_percent:'100',excluded_amount:'0'}));await run('/custos/capacidade',command({month:today().slice(0,7),productive_hours:'160',revision:0}));
 await run('/cadastros/clientes',command({name:'Cliente inicial',person_type:'pf'}));const customer=(await records('clientes'))[0];
 const quote=command({customer_id:customer.id,title:'Primeira proposta guiada',valid_until:today(),month:today().slice(0,7),policy_revision:0,expected_revision:0,items:[{product_id:product.id,version:1,quantity:'100'}],services:[],discount:'0',shipping_cost:'0',shipping_charge:'0',selling_price:'120'});
 await run('/orcamentos',quote);await run('/orcamentos',quote);assert.equal((await records('quote')).length,1);
 const page=await run('/implantacao',{}, {method:'GET'});assert.equal(page.props.onboarding.completed,page.props.onboarding.total);assert(page.props.onboarding.steps.every(x=>x.done));
});
test('M02: banner usa área, modelo não cria estoque nem pagamento',async()=>{
 await run('/implantacao/modelo',model({revision:2,blueprint:'banner',product_name:'Banner inicial',material_name:'Lona inicial',operation_name:'Impressão lona',resource_name:'Plotter inicial',unit_id:area.id,width_mm:'1000',height_mm:'1000'}));const recipe=(await records('recipe'))[0];assert.equal(recipe.definition.materials[0].mode,'area');const estimate=await require('../runtime/purchases-costs').estimate(await context(),recipe.product_id,1,'1',today().slice(0,7));money(estimate.materials[0].storage_quantity,'1.02');assert.equal((await records('movement')).length,0);assert.equal((await records('finance_payment')).length,0);
});
test('M02: papel operacional não implanta; IDs de outra empresa são rejeitados',async()=>{
 const user=(await db.query('INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *',['Vendas','vendas@m02.invalid','unused',companies[0]])).rows[0];await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[0],user.id,['vendas']]);const req=request('/implantacao',{}, {method:'GET'});req.session.user=user;await assert.rejects(engine.run(req),e=>e.status===403);const dashboard=await engine.run({...req,path:'/dashboard'});assert.equal(dashboard.data.props.canSetup,false);assert(!dashboard.data.props.onboarding);
 await assert.rejects(run('/implantacao/modelo',model({revision:0}),{company:1}),e=>e.status===404);
});
