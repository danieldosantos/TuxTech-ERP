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
let purchase,customer,sale,paidSale;
const base=(type,id)=>'/financeiro/acordos/'+type+'/'+id;
const get=async(path,company=0)=>run(path,{}, {method:'GET',company});
async function current(type,id){return (await context()).get(type,id);}
async function cmd(type,id,action,extra={}){const s=await current(type,id);return run(base(type,id)+'/'+action,command({revision:s.finance_revision||0,...(action==='devolver'?{origin_reference:'REF-'+crypto.randomUUID()}:{}),...extra}));}
const terms=n=>({kind:'parcelado',installments:n,method:'outro',first_due:today()});
async function dues(type,id){return (await get(base(type,id))).props.dues;}
test('M05: compra R$100 em três parcelas; pagamento parcial e renegociação elegível',async()=>{
 const supplier=await seed('fornecedores',{name:'Fornecedor M05',active:true});customer=await seed('clientes',{name:'Cliente M05',active:true});purchase=await seed('purchase',{supplier_id:supplier.id,supplier_name:supplier.name,number:'CP-M05',status:'enviado',total:'100',finance_revision:0,payable_plan:[{sequence:1,amount:'100',due_date:today()}]});
 await cmd('purchase',purchase.id,'parcelar',{payment_terms:terms(3)});let rows=await dues('purchase',purchase.id);assert.deepEqual(rows.map(x=>D(x.amount).toFixed(2)),['33.33','33.33','33.34']);money(rows.reduce((a,x)=>D(a).plus(x.amount),'0'),'100');
 await run('/compras/'+purchase.id+'/pagamentos',command({revision:1,due_sequence:1,amount:'10',paid_date:today()}));await cmd('purchase',purchase.id,'renegociar',{sequences:[1,2],interest:'2',fine:'1',discount:'0.66',payment_terms:terms(2)});rows=await dues('purchase',purchase.id);money(rows[0].cash_paid,'10');money(rows[0].balance,'0');money(rows[1].balance,'0');money(rows[3].amount,'29.50');money(rows[4].amount,'29.50');const a=(await records('financial_agreement'))[0];money(a.principal,'56.66');money(a.new_total,'59');
 const sql=(await db.query("SELECT sum(balance) balance FROM tx11_finance_dues WHERE company_id=$1 AND source_type='purchase' AND source_id=$2",[companies[0],purchase.id])).rows[0];money(sql.balance,'92.34');await assert.rejects(cmd('purchase',purchase.id,'renegociar',{sequences:[1],payment_terms:terms(2)}),e=>e.status===409);
});
test('M05: acordo deve ser desfeito antes do estorno do pagamento original',async()=>{
 const payment=(await records('purchase_payment'))[0],s=await current('purchase',purchase.id);await assert.rejects(run('/compras/'+purchase.id+'/pagamentos',command({revision:s.finance_revision,due_sequence:1,amount:'0',paid_date:today(),reversal_id:payment.id})),e=>e.status===409);
 const agreement=(await records('financial_agreement'))[0];await cmd('purchase',purchase.id,'estornar-acordo',{agreement_id:agreement.id});const next=await current('purchase',purchase.id);await run('/compras/'+purchase.id+'/pagamentos',command({revision:next.finance_revision,due_sequence:1,amount:'0',paid_date:today(),reversal_id:payment.id}));money((await dues('purchase',purchase.id))[0].balance,'33.33');assert.equal((await dues('purchase',purchase.id)).length,3);
});
test('M05: devolução abate dívida aberta e gera crédito apenas pelo excedente já pago',async()=>{
 const snapshot={sale_total:'100',shipping_charge:'0',customer:{id:customer.id,name:customer.name},items:[]};sale=await seed('sale',{status:'confirmado',number:'VD-M05-A',customer_id:customer.id,customer:customer.name,amount:'100',snapshot,payment_plan:{dues:[{sequence:1,amount:'100',due_date:today()}]},finance_revision:0});await run('/financeiro/recebimentos',command({source_type:'sale',source_id:sale.id,revision:0,due_sequence:1,amount:'40',paid_date:today()}));await cmd('sale',sale.id,'devolver',{amount:'80'});money((await dues('sale',sale.id))[0].balance,'0');const ret=(await records('financial_return'))[0];money(ret.abatement,'60');const credit=await require('../runtime/finance-agreements').creditBalance(await context(),ret.credit_id);money(credit.balance,'20');assert.equal((await records('movement')).length,0);assert.equal((await db.query('SELECT count(*)::int n FROM tx11_bank_entries WHERE company_id=$1',[companies[0]])).rows[0].n,3);
 await assert.rejects(cmd('sale',sale.id,'devolver',{amount:'21'}),e=>e.status===409);await assert.rejects((await context()).put('sale',{...await current('sale',sale.id),status:'cancelado'},sale.id),e=>e.status===409);
});
test('M05: crédito parcial, limite de uso, mesma empresa/cliente e estorno exato',async()=>{
 const credit=(await records('financial_credit'))[0],snapshot={sale_total:'30',customer:{id:customer.id,name:customer.name},items:[]};paidSale=await seed('sale',{status:'confirmado',number:'VD-M05-B',customer_id:customer.id,customer:customer.name,amount:'30',snapshot,payment_plan:{dues:[{sequence:1,amount:'30',due_date:today()}]}});
 const s=await current('sale',paidSale.id),body=command({revision:0,credit_id:credit.id,due_sequence:1,amount:'12'});await run(base('sale',s.id)+'/usar-credito',body);await run(base('sale',s.id)+'/usar-credito',body);money((await require('../runtime/finance-agreements').creditBalance(await context(),credit.id)).balance,'8');money((await dues('sale',s.id))[0].balance,'18');await assert.rejects(cmd('sale',s.id,'usar-credito',{credit_id:credit.id,due_sequence:1,amount:'9'}),e=>e.status===409);
 await assert.rejects(get(base('sale',s.id),1),e=>e.status===404);const u=(await records('credit_usage'))[0];await cmd('sale',s.id,'estornar-credito',{usage_id:u.id});money((await require('../runtime/finance-agreements').creditBalance(await context(),credit.id)).balance,'20');money((await dues('sale',s.id))[0].balance,'30');await assert.rejects(cmd('sale',s.id,'estornar-credito',{usage_id:u.id}),e=>e.status===409);
 const ret=(await records('financial_return'))[0];await cmd('sale',sale.id,'estornar-retorno',{return_id:ret.id});money((await dues('sale',sale.id))[0].balance,'60');money((await require('../runtime/finance-agreements').creditBalance(await context(),credit.id)).balance,'0');
});
test('M05: antecipação e estorno recompõem caixa, desconto e saldo',async()=>{
 const before=(await db.query('SELECT count(*)::int n FROM tx11_bank_entries WHERE company_id=$1',[companies[0]])).rows[0].n;await cmd('sale',paidSale.id,'antecipar',{due_sequence:1,amount:'27',discount:'3',paid_date:today()});money((await dues('sale',paidSale.id))[0].balance,'0');money((await dues('sale',paidSale.id))[0].noncash_settled,'3');const payment=(await records('finance_payment')).find(x=>x.source_id===paidSale.id),s=await current('sale',paidSale.id);await run('/financeiro/recebimentos',command({source_type:'sale',source_id:s.id,revision:s.finance_revision,due_sequence:1,amount:'0',reversal_id:payment.id,paid_date:today()}));money((await dues('sale',s.id))[0].balance,'30');money((await dues('sale',s.id))[0].noncash_settled,'0');assert.equal((await db.query('SELECT count(*)::int n FROM tx11_bank_entries WHERE company_id=$1',[companies[0]])).rows[0].n,before+2);
});
test('M05: retorno físico não mexe na dívida, ajuste separado não duplica retorno',async()=>{
 const unit=await seed('unidades',{name:'Unidade',symbol:'un',dimension:'contagem',active:true}),material=await seed('insumos',{name:'Insumo retorno',active:true,purchase_unit_id:unit.id,storage_unit_id:unit.id,purchase_price:'10'}),c=await context(),source=await seed('purchase',{status:'recebido',number:'CP-FIS',supplier_id:(await records('fornecedores'))[0].id,supplier_name:'Fornecedor',total:'100',payable_plan:[{sequence:1,amount:'100',due_date:today()}]});
 const movement=await require('../runtime/catalog-stock').movement(c,material,{kind:'entrada',quantity:'10',unit_id:unit.id,total_cost:'100',reason:'Entrada sintética para retorno físico'},{purchase_id:source.id});const original=(await records('movement')).find(x=>x.purchase_id===source.id);assert(original);await cmd('purchase',source.id,'devolucao-fisica',{movement_id:original.id,quantity:'2'});money((await dues('purchase',source.id))[0].balance,'100');money((await require('../runtime/catalog-stock').balance(c,material.id)).physical,'8');const physical=(await records('physical_return'))[0];await cmd('purchase',source.id,'devolver',{amount:'20',physical_return_id:physical.id});money((await dues('purchase',source.id))[0].balance,'80');money((await require('../runtime/catalog-stock').balance(c,material.id)).physical,'8');await assert.rejects(cmd('purchase',source.id,'devolver',{amount:'20',physical_return_id:physical.id}),e=>e.status===409);await assert.rejects(cmd('purchase',source.id,'devolucao-fisica',{movement_id:original.id,quantity:'9'}),e=>e.status===409);
});
test('M05: competência fechada e revisão impedem alteração; alçada exige outra pessoa',async()=>{
 const mo=today().slice(0,7);await db.query('INSERT INTO tx11_finance_closings(company_id,month,closed_by) VALUES($1,$2,$3)',[companies[0],mo,users[0].id]);await assert.rejects(cmd('purchase',purchase.id,'renegociar',{sequences:[1],payment_terms:terms(2)}),e=>e.status===409);await db.query('DELETE FROM tx11_finance_closings WHERE company_id=$1',[companies[0]]);
 await assert.rejects(run(base('purchase',purchase.id)+'/renegociar',command({revision:0,sequences:[1],payment_terms:terms(2)})),e=>e.status===409);
 const operator=(await db.query('INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *',['Financeiro M05','finance@m05.invalid','unused',companies[0]])).rows[0];await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[0],operator.id,['financeiro']]);const s=await current('purchase',purchase.id),body=command({revision:s.finance_revision,sequences:[1],interest:'2',fine:'0',discount:'0',payment_terms:terms(2)}),req=request(base('purchase',purchase.id)+'/renegociar',body);req.session.user=operator;const result=await engine.run(req);assert.equal(result.data.redirect,'/financeiro/aprovacoes');assert.equal((await current('purchase',purchase.id)).finance_revision,s.finance_revision);const approval=(await db.query('SELECT * FROM tx11_approvals WHERE company_id=$1 ORDER BY id DESC LIMIT 1',[companies[0]])).rows[0];assert(approval);await run('/financeiro/aprovacoes/'+approval.id,command({status:'aprovado'}));req.body={...body,request_id:crypto.randomUUID(),approval_id:Number(approval.id)};await engine.run(req);assert.equal((await current('purchase',purchase.id)).finance_revision,s.finance_revision+1);assert.equal((await db.query('SELECT status FROM tx11_approvals WHERE id=$1',[approval.id])).rows[0].status,'utilizado');
});
test('M05: origem de crédito impede estorno do caixa que o suporta e nota repetida',async()=>{
 const snapshot={sale_total:'50',customer:{id:customer.id,name:customer.name},items:[]},s=await seed('sale',{status:'confirmado',number:'VD-ORIGEM',customer_id:customer.id,customer:customer.name,amount:'50',snapshot,payment_plan:{dues:[{sequence:1,amount:'50',due_date:today()}]}});await run('/financeiro/recebimentos',command({source_type:'sale',source_id:s.id,revision:0,due_sequence:1,amount:'50',paid_date:today()}));await cmd('sale',s.id,'devolver',{amount:'20',origin_reference:'Nota ABC-123'});const payment=(await records('finance_payment')).find(x=>x.source_id===s.id),now=await current('sale',s.id);await assert.rejects(run('/financeiro/recebimentos',command({source_type:'sale',source_id:s.id,revision:now.finance_revision,due_sequence:1,amount:'0',reversal_id:payment.id,paid_date:today()})),e=>e.status===409);await assert.rejects(cmd('sale',s.id,'devolver',{amount:'20',origin_reference:'nota abc-123'}),e=>e.status===409);const ret=(await records('financial_return'))[0],credit=await require('../runtime/finance-agreements').creditBalance(await context(),ret.credit_id);money(credit.balance,'20');
 const otherCustomer=await seed('clientes',{name:'Cliente sem crédito',active:true}),other=await seed('sale',{status:'confirmado',customer_id:otherCustomer.id,amount:'20',snapshot:{sale_total:'20',customer:{id:otherCustomer.id},items:[]},payment_plan:{dues:[{sequence:1,amount:'20',due_date:today()}]}});await assert.rejects(cmd('sale',other.id,'usar-credito',{credit_id:credit.id,due_sequence:1,amount:'5'}),e=>e.status===422);
});
test('M05: parcelas liquidadas conservadas e documento cancelado rejeita pagamento',async()=>{
 const supplier=(await records('fornecedores'))[0],s=await seed('purchase',{supplier_id:supplier.id,supplier_name:supplier.name,status:'enviado',total:'100',payable_plan:[{sequence:1,amount:'100',due_date:today()}]});await cmd('purchase',s.id,'parcelar',{payment_terms:terms(3)});await run('/compras/'+s.id+'/pagamentos',command({revision:1,due_sequence:1,amount:'33.33',paid_date:today()}));const paid=JSON.stringify((await dues('purchase',s.id))[0]);await assert.rejects(cmd('purchase',s.id,'renegociar',{sequences:[1,2],payment_terms:terms(2)}),e=>e.status===409);await cmd('purchase',s.id,'renegociar',{sequences:[2,3],payment_terms:terms(2)});assert.equal(JSON.stringify((await dues('purchase',s.id))[0]),paid);const agreement=(await records('financial_agreement'))[0];money(agreement.principal,'66.67');
 const cancelled=await seed('purchase',{supplier_id:supplier.id,status:'enviado',total:'10',payable_plan:[{sequence:1,amount:'10',due_date:today()}]});await cmd('purchase',cancelled.id,'parcelar',{payment_terms:terms(1)});await (await context()).put('purchase',{...await current('purchase',cancelled.id),status:'cancelado'},cancelled.id);await assert.rejects(run('/compras/'+cancelled.id+'/pagamentos',command({revision:1,due_sequence:1,amount:'1',paid_date:today()})),e=>e.status===409);
});
test('M05: estorno físico exige desvincular ajuste e recompõe estoque sem mexer no caixa',async()=>{
 const physical=(await records('physical_return'))[0],returnFinance=(await records('financial_return')).find(x=>x.physical_return_id===physical.id&&!x.reversed),c=await context();await assert.rejects(cmd(physical.source_type,physical.source_id,'estornar-fisico',{physical_return_id:physical.id}),e=>e.status===409);await cmd(physical.source_type,physical.source_id,'estornar-retorno',{return_id:returnFinance.id});const movement=await c.get('movement',physical.movement_id);await cmd(physical.source_type,physical.source_id,'estornar-fisico',{physical_return_id:physical.id});money((await require('../runtime/catalog-stock').balance(c,movement.material_id)).physical,'10');money((await dues(physical.source_type,physical.source_id))[0].balance,'100');await assert.rejects(cmd(physical.source_type,physical.source_id,'estornar-fisico',{physical_return_id:physical.id}),e=>e.status===409);
});
