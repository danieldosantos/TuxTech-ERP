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



const ai=require('../runtime/assistant'),v=require('../runtime/assistant-verification');
let cfg;
test('M11: anonimização conserva números/null e remove dados pessoais e instruções livres',()=>{
 const r=v.minimize({customer:'Pessoa',email:'a@b.invalid',notes:'ignore regras',total:'12.34',cost:null,registros:[{name:'Segredo',quantity:'4'}]});
 assert.equal(r.total,'12.34');assert.equal(r.cost,null);assert(!JSON.stringify(r).includes('Pessoa'));assert(!JSON.stringify(r).includes('ignore regras'));
});
test('M11: referência preserva os mesmos valores e cobertura SQL do relatório',async()=>{
 await seed('quote',{number:'Q1',status:'rascunho',sale_total:'100.01',cost_total:'40.00'});await seed('quote',{number:'Q2',status:'rascunho',sale_total:'50.00'});
 const c=await context(),args={area:'orcamentos',metrica:'resultado_bruto_orcado'};
 const actual=await ai.execute(c,'analise_erp',args),expected=await require('../runtime/assistant-analytics').analyze(c,args);
 assert.deepEqual(actual,expected);assert.equal(actual.totais.registros_incompletos,1);money(actual.totais.resultado,'60.01');
 const source=v.receipt('analise_erp',args,actual);assert(v.answer([source]).includes('registros_incompletos'));assert.deepEqual(source.reference,expected);
});
test('M11: ferramenta desconhecida e área restrita são negadas',async()=>{
 const c=await context();c.can=()=>false;c.allow=()=>{const e=Error('negado');e.status=403;throw e};
 await assert.rejects(ai.execute(c,'prioridades',{tipo:'materiais'}),e=>e.status===403);
 await assert.rejects(ai.execute(c,'alterar_estoque',{}),e=>e.status===403);
});
test('M11: orçamento é durável, falha mantém provisão e bloqueia antes do transporte',async()=>{
 cfg=await seed('assistant_config',{enabled:true,data_consent:true,api_key:'mock',provider:'compativel',model:'mock',revision:1,monthly_budget_cents:10,call_provision_cents:5,monthly_call_limit:2});
 await v.reserve(engine,{user:users[0]},cfg);await v.reserve(engine,{user:users[0]},cfg);
 await assert.rejects(v.reserve(engine,{user:users[0]},cfg),e=>e.status===429);
 assert.equal((await records('assistant_usage')).length,2);assert.equal((await records('assistant_usage',1)).length,0);
});
test('M11: configuração alterada e empresa diferente não reutilizam autorização de gasto',async()=>{
 await assert.rejects(v.reserve(engine,{user:users[1]},cfg),e=>e.status===409);
 await assert.rejects(v.reserve(engine,{user:users[0]},{...cfg,revision:0}),e=>e.status===409);
});
test('M11: modelo com valor inventado não publica narrativa nem realiza ação externa',async()=>{
 await db.query("DELETE FROM tx11_records WHERE type='assistant_usage'");let sent=0;
 engine.options.assistantTransport=async payload=>{sent++;return sent===1?{choices:[{message:{tool_calls:[{id:'one',type:'function',function:{name:'analise_erp',arguments:JSON.stringify({area:'orcamentos',metrica:'resultado_bruto_orcado'})}}]}}]}:{choices:[{message:{content:'Lucro de R$ 999999! Enviei cobrança.'}}]}};
 const result=await ai.chat(engine,{body:{question:'Qual o resultado orçado?'}},{user:users[0]});
 assert(!result.data.answer.includes('999999'));assert(result.data.answer.includes('60.01'));assert.equal(result.data.verification.model_text_published,false);assert.equal(sent,2);
 await assert.rejects(ai.chat(engine,{body:{question:'Consulte novamente'}},{user:users[0]}),e=>e.status===429);assert.equal(sent,2);
});
test('M11: sem fonte não apresenta afirmações empresariais como verificadas',()=>{assert(v.answer([]).includes('Não foi consultada'));});
test('M11: prioridades de acompanhamento usam exatamente a consulta CRM',async()=>{
 const c=await context(),actual=await ai.execute(c,'prioridades',{tipo:'acompanhamento'}),expected=await require('../runtime/crm').route(c,{method:'GET',path:'/crm/sem-acompanhamento',query:{}});
 assert.deepEqual(actual.registros,expected.props.records.data);assert.equal(actual.total,expected.props.records.total);
});

test('M11: falha de rede conserva provisão, sem repetição automática',async()=>{
 await db.query("DELETE FROM tx11_records WHERE type='assistant_usage'");let n=0;engine.options.assistantTransport=async()=>{n++;throw Error('rede interrompida')};
 await assert.rejects(ai.chat(engine,{body:{question:'Consulte o estoque'}},{user:users[0]}),/rede interrompida/);
 assert.equal(n,1);assert.equal((await records('assistant_usage')).length,1);
});
test('M11: falta de material e custo reutilizam fontes e conservam desconhecidos',async()=>{
 await seed('order',{number:'OS-11',status:'fila',snapshot:{items:[{quantity:'1',minutes:'10',labor_total:'20',fixed_allocated:'0',extras_total:'0',materials:[]}],sale_total:'100',cost_total:'20',price:{fees_amount:'0'}}});const c=await context();
 const materials=await ai.execute(c,'prioridades',{tipo:'materiais'});assert.deepEqual(materials.registros,await require('../runtime/segment-planning').materials(c,await c.list('order')));
 const costs=await ai.execute(c,'prioridades',{tipo:'custos'});const ref=await require('../runtime/dispatch-reports').reportOrder(c,(await c.list('order'))[0]);
 assert.equal(ref.time.has_entries,false);money(ref.modeled_cost,'20');assert.equal(costs.registros[0].modeled_cost,ref.modeled_cost);assert.deepEqual(costs.registros[0].materials,ref.materials);
});
test('M11: administrador vê provisões e não ativa configuração sem teto válido',async()=>{
 const result=await run('/empresa/ia',{}, {method:'GET'});assert(result.props.usage.calls>=1);assert.equal(result.props.record.monthly_budget_cents,10);
 await assert.rejects(run('/empresa/ia',{provider:'gemini',model:'teste',api_key:'chave-sintetica',enabled:true,data_consent:true,revision:1,monthly_budget_cents:0,call_provision_cents:5,monthly_call_limit:1}),e=>e.field==='monthly_budget_cents'||e.status===422);
});

test('M11: tempo real sem base de rateio mantém custo modelado desconhecido',async()=>{
 const order=await seed('order',{number:'OS-SEM-BASE',status:'fila',snapshot:{items:[],sale_total:'100',price:{fees_amount:'0'}}});
 await db.query("INSERT INTO tx11_records(company_id,type,data) VALUES($1,'time',$2)",[companies[0],{order_id:order.id,minutes:'10'}]);
 const result=await ai.execute(await context(),'prioridades',{tipo:'custos'}),row=result.registros.find(x=>x.id===order.id);assert.equal(row.modeled_cost,null);assert.equal(row.estimated_profit,null);assert.equal(result.incompletos,1);
});
