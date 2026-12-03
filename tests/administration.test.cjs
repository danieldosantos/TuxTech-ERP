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


test('auditoria filtra e pagina por empresa; exportação protege segredos e histórico rejeita alterações',async()=>{
 const c=await context();await c.audit('integracao.teste','empresa:teste',{before:{smtp_password:'never-export-me',nested:{api_key:'hidden',name:'Visível'}},after:{token:'hidden-token'}},'Conferência do histórico');await (await context(1)).audit('integracao.teste','empresa:teste',{value:'outra empresa'});
 const req=request('/administracao/auditoria',{}, {method:'GET'});req.query={action:'integracao.teste',subject:'empresa:teste'};let result=(await engine.run(req)).data;assert.equal(result.props.events.total,1);const event=result.props.events.data[0];assert.equal(event.payload.before.smtp_password,'[protegido]');assert.equal(event.payload.before.nested.name,'Visível');
 req.path='/administracao/auditoria/exportar';const csv=(await engine.run(req)).data.binary.toString();assert(!csv.includes('never-export-me'));assert(!csv.includes('hidden-token'));assert(csv.includes('[protegido]'));assert(!csv.includes('outra empresa'));
 await assert.rejects(c.put('audit',{action:'alterado'},event.id),/não pode/);await assert.rejects(db.query("UPDATE tx11_records SET data='{}' WHERE id=$1",[event.id]),/nao pode/);await assert.rejects(db.query('DELETE FROM tx11_records WHERE id=$1',[event.id]),/nao pode/);
 const original=users[0];const seller=(await db.query("INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES('Vendedor','seller-admin-test@teste.invalid','unused',now(),$1) RETURNING *",[companies[0]])).rows[0];await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[0],seller.id,['vendas']]);users[0]=seller;await assert.rejects(run('/administracao/auditoria',{}, {method:'GET'}),/permissão|permissões|autorizad|Acesso/i);users[0]=original;
});
test('respostas rápidas respeitam empresa, fila, papel e revisão sem enviar mensagens',async()=>{
 await run('/atendimento/respostas',command({title:'Prazo',body:'Vamos conferir a previsão do seu pedido.',queue:'Produção',active:true}));await run('/atendimento/respostas',command({title:'Saudação',body:'Olá, como podemos ajudar?',queue:'',active:true}));const seller=(await db.query("SELECT * FROM tx11_users WHERE email='seller-admin-test@teste.invalid'")).rows[0];const original=users[0];users[0]=seller;
 let page=await run('/atendimento/respostas',{}, {method:'GET'});assert.equal(page.props.replies.length,1);await assert.rejects(run('/atendimento/respostas',command({title:'Negado',body:'Não cadastrar',queue:'',active:true})),/permissão|permissões|autorizad|Acesso/i);
 const c=await context();await require('../runtime/attendance-access').save(c,seller.id,['Produção']);page=await run('/atendimento/respostas',{}, {method:'GET'});assert.equal(page.props.replies.length,2);users[0]=original;const reply=(await records('quick_reply'))[0];await assert.rejects(run('/atendimento/respostas/'+reply.id,command({...reply,revision:0})),/alterado|revisão|Atualize/i);assert.equal((await run('/atendimento/respostas',{}, {company:1,method:'GET'})).props.replies.length,0);
});
test('sessões não expõem hashes e revogação exige confirmação recente sem afetar outros usuários',async()=>{
 const a=await engine.createSession(users[0].id,{},db),b=await engine.createSession(users[0].id,{},db),other=await engine.createSession(users[1].id,{},db);const req=request('/seguranca/sessoes',{}, {method:'GET'});req.session=a;let page=(await engine.run(req)).data;assert.equal(page.props.sessions.length,2);assert(!JSON.stringify(page).includes(a.token_hash));assert(!JSON.stringify(page).includes(a.csrf));assert(page.props.sessions.some(x=>x.current));req.path='/seguranca/sessoes/revogar-outras';req.method='POST';req.body=command();req.headers['x-csrf-token']=a.csrf;await assert.rejects(engine.run(req),/Confirme sua senha/);a.data.confirmedAt=Date.now();await engine.run(req);assert.equal((await db.query('SELECT count(*)::int n FROM tx11_sessions WHERE user_id=$1',[users[0].id])).rows[0].n,1);assert.equal((await db.query('SELECT count(*)::int n FROM tx11_sessions WHERE user_id=$1',[users[1].id])).rows[0].n,1);assert((await db.query('SELECT 1 FROM tx11_sessions WHERE token_hash=$1',[a.token_hash])).rows.length);
});
