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

test('documentos validam CPF, CNPJ numérico e exemplo alfanumérico oficial',()=>{
 const docs=require('../runtime/documents');assert(docs.cpf('52998224725'));assert(!docs.cpf('52998224724'));assert(!docs.cpf('11111111111'));assert(docs.cnpj('11222333000181'));assert(docs.cnpj('00000000000191'));assert(docs.cnpj('12ABC34501DE35'));assert(!docs.cnpj('12ABC34501DE36'));assert(!docs.cnpj('11111111111111'));assert.throws(()=>docs.validate({document:'52998224725!',person_type:'pf'}),/inválido/);
});
test('cadastro normaliza, rejeita duplicidade mesmo arquivada e preserva país estrangeiro',async()=>{
 await run('/cadastros/clientes',command({name:'Cliente brasileiro',person_type:'pf',document:'529.982.247-25'}));let client=(await records('clientes'))[0];assert.equal(client.document,'52998224725');await run('/cadastros/clientes/'+client.id+'/status',command({active:false,revision:1}));await assert.rejects(run('/cadastros/clientes',command({name:'Outra pessoa',person_type:'pf',document:'52998224725'})),e=>e.status===409);
 for(const country of ['PT','US'])await run('/cadastros/clientes',command({name:'Cliente estrangeiro '+country,person_type:'estrangeiro',document:'AB-123456',country}));await assert.rejects(run('/cadastros/clientes',command({name:'Duplicado',person_type:'estrangeiro',document:'ab123456',country:'PT'})),e=>e.status===409);await assert.rejects(run('/cadastros/clientes',command({name:'Sem país',person_type:'estrangeiro',document:'AB123'})),/país/);
 const legacy=await seed('clientes',{name:'Legado',person_type:'pf',document:'123',active:true,revision:1});await run('/cadastros/clientes/'+legacy.id,command({name:'Legado conferido',person_type:'pf',document:'123',revision:1}));assert.equal((await (await context()).get('clientes',legacy.id)).document_needs_review,true);await assert.rejects(run('/cadastros/clientes/'+legacy.id,command({name:'Legado',person_type:'pf',document:'1234',revision:2})),/inválido/);
});
test('empresa e importação aplicam a validação; prévia inválida não grava lote',async()=>{
 const company={name:'Empresa teste',document:'12.ABC.345/01DE-35',contact_name:'Responsável',phone:'11999999999',production_days:5};await run('/empresa',company,{method:'PUT'});await assert.rejects(run('/empresa',{...company,document:'12ABC34501DE36'},{method:'PUT'}),/inválido/);
 await assert.rejects(run('/importacao',command({kind:'fornecedores',preview:true,csv:'name;person_type;document\nFornecedor;pj;11222333000182'})),/inválido/);assert.equal((await records('fornecedores')).length,0);
 const preview=await run('/importacao',command({kind:'fornecedores',preview:true,csv:'name;person_type;country;document\nFornecedor;estrangeiro;PT;PT-456'}));await run('/importacao',preview.props.importModel);assert.equal((await records('fornecedores'))[0].country,'PT');
});
test('leituras seguras usam snapshot sem bloqueio de escrita; mutações mantêm serialização',async()=>{
 const original=db.query,sql=[];db.query=async function(query,args){sql.push(query);return original.call(this,query,args)};try{await run('/cadastros/clientes',{}, {method:'GET'});assert(sql.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'));assert(!sql.some(x=>x.includes('pg_advisory_xact_lock')));sql.length=0;await run('/cadastros/fornecedores',command({name:'Novo fornecedor',person_type:'pj',document:'11.222.333/0001-81'}));assert(sql.some(x=>x.includes('pg_advisory_xact_lock')));}finally{db.query=original}
});
