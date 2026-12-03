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


test('cópia de competência é atômica, auditada, sem duplicação e separada do caixa',async()=>{
 await seed('despesas',{name:'Aluguel',month:'2026-08',amount:'1000',business_percent:'50',excluded_amount:'100',cost_center:'Estrutura',active:true,revision:1});await seed('capacity',{month:'2026-08',productive_hours:'100',revision:1});await seed('time',{worked_on:'2026-08-01',minutes:'120'});
 const report=await require('../runtime/cost-management').report(await context(),'2026-08');money(report.total,400);money(report.hourly_rate,4);money(report.recorded_hours,2);money(report.unrecorded_capacity,98);money(report.centers[0].eligible_cost,400);
 const body=command({source_month:'2026-08',target_month:'2026-09'});await run('/custos/copiar-competencia',body);await run('/custos/copiar-competencia',body);assert.equal((await records('despesas')).filter(x=>x.month==='2026-09').length,1);assert.equal((await records('capacity')).filter(x=>x.month==='2026-09').length,1);await assert.rejects(run('/custos/copiar-competencia',command({source_month:'2026-08',target_month:'2026-09'})),/Destino já possui/);
 const entry=(await db.query('SELECT count(*)::int n FROM tx11_bank_entries WHERE company_id=$1',[companies[0]])).rows[0];assert.equal(entry.n,0);await assert.rejects(run('/custos/copiar-competencia',command({source_month:'2026-08',target_month:'2026-10'}),{company:1}),/sem dados/);
});
test('promessa revalida saldo, responsável e empresa e não altera parcelas',async()=>{
 const customer=await seed('clientes',{name:'Cliente de cobrança',active:true});const sale=await seed('sale',{number:'VD-TESTE',title:'Venda',customer:'Cliente de cobrança',customer_id:customer.id,amount:'100',status:'confirmado',snapshot:{sale_total:'100',customer:{id:customer.id}}});
 let page=await run('/cobrancas/acompanhamentos',{}, {method:'GET'}),due=page.props.dues.find(x=>x.number==='VD-TESTE');assert(due);
 const body=command({source_key:due.source_key,amount:'50',promised_date:today(),owner_id:users[0].id,notes:'Cliente confirmou pagamento por telefone.'});await assert.rejects(run('/cobrancas/acompanhamentos',{...body,request_id:crypto.randomUUID(),amount:'101'}),/supera/);await assert.rejects(run('/cobrancas/acompanhamentos',{...body,request_id:crypto.randomUUID(),owner_id:users[1].id}),/não pertence/);await assert.rejects(run('/cobrancas/acompanhamentos',body,{company:1}),/outra empresa/);
 await run('/cobrancas/acompanhamentos',body);await run('/cobrancas/acompanhamentos',body);assert.equal((await records('collection_promise')).length,1);await assert.rejects(run('/cobrancas/acompanhamentos',{...body,request_id:crypto.randomUUID()}),/anterior/);
 const c=await context();await c.put('sale',{...sale,status:'cancelado'},sale.id);page=await run('/cobrancas/acompanhamentos',{}, {method:'GET'});assert.equal(page.props.promises[0].effective_status,'sem_saldo_aberto');assert.equal((await records('finance_payment')).length,0);assert.equal((await records('sale'))[0].amount,'100');
 const promise=(await records('collection_promise'))[0];await assert.rejects(run('/cobrancas/acompanhamentos/'+promise.id+'/cancelar',command({revision:9})),/alterado|revisão|Atualize/i);await run('/cobrancas/acompanhamentos/'+promise.id+'/cancelar',command({revision:0}));page=await run('/cobrancas/acompanhamentos',{}, {method:'GET'});assert.equal(page.props.promises[0].effective_status,'cancelada');
});
