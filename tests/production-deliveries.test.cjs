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


test('corte uniforme explica limites, rotação e arredondamentos sem aceitar dimensões inválidas',()=>{
 const {sheet}=require('../runtime/purchases-costs');const base={sheet_width_mm:'100',sheet_height_mm:'60',width_mm:'30',height_mm:'50',margin_mm:'0',gap_mm:'0',rotate:true};
 const result=sheet(base);money(result.pieces_per_sheet,4);assert.equal(result.rotated,true);money(result.columns,2);money(result.rows,2);assert.match(result.method,/sem encaixe misto/);assert.match(result.rounding,/cima/);
 money(sheet({...base,rotate:false}).pieces_per_sheet,3);money(sheet({...base,width_mm:'100',height_mm:'60'}).pieces_per_sheet,1);
 for(const change of [{width_mm:'0'},{height_mm:'-1'},{gap_mm:'-1'},{margin_mm:'30'},{width_mm:'101',height_mm:'101'},{rotate:'false'}])assert.throws(()=>sheet({...base,...change}));
 money(sheet({...base,sheet_width_mm:'100',sheet_height_mm:'100',width_mm:'30',height_mm:'30',gap_mm:'5'}).pieces_per_sheet,9);
});
test('ocorrência e nova tentativa preservam alocação, revisão, histórico e isolamento',async()=>{
 const order=await seed('order',{number:'OS-ENTREGA',art_status:'aprovada',status:'em_producao',snapshot:{items:[{product_name:'Produto',quantity:'10',materials:[],operations:[]}]}});
 await seed('quality_lot',{order_id:order.id,item_index:0,quantity:'10',decision:'aprovado'});
 const base='/entregas/'+order.id;await assert.rejects(run(base+'/nova',command({items:[{item_index:0,quantity:'4'}],recipient:'Cliente',method:'entrega',address:'Endereço',volumes:0})),/inteiro/);
 await run(base+'/nova',command({items:[{item_index:0,quantity:'4'}],recipient:'Cliente',method:'entrega',address:'Endereço',volumes:2}));
 let d=(await records('partial_delivery'))[0];assert.equal(d.volumes,2);
 await run(base+'/'+d.id+'/enviar',command({revision:0}));
 const incident=command({revision:1,kind:'destinatario_ausente',details:'Cliente ausente; combinar retorno.'});await run(base+'/'+d.id+'/ocorrencia',incident);await run(base+'/'+d.id+'/ocorrencia',incident);
 d=(await records('partial_delivery'))[0];assert.equal(d.status,'ocorrencia');assert.equal(d.incidents.length,1);
 await assert.rejects(run(base+'/'+d.id+'/retentar',command({revision:1})),/alterado|revisão|Atualize/i);
 await assert.rejects(run(base+'/'+d.id+'/retentar',command({revision:2}),{company:1}),/encontrado/);
 const balances=await require('../runtime/segment-deliveries').balances(await context(),order);money(balances[0].allocated,4);money(balances[0].available,6);money(balances[0].delivered,0);
 await run(base+'/'+d.id+'/retentar',command({revision:2}));d=(await records('partial_delivery'))[0];assert.equal(d.status,'enviado');assert.equal(d.retry_count,1);assert.equal(d.incidents.length,1);
 const page=await run(base,{}, {method:'GET'});assert.equal(page.props.incidents.length,1);
});
