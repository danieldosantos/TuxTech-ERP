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


test('competência: despesas, receita, transferências, extrato, conciliação, fechamento, isolamento e repetição',async()=>{
 for(const name of ['Banco','Caixa'])await run('/financeiro/contas',command({name,kind:name==='Banco'?'banco':'caixa'}));
 const accounts=(await db.query('SELECT * FROM tx11_bank_accounts WHERE company_id=$1 ORDER BY id',[companies[0]])).rows;
 for(const direction of ['pagar','receber'])await run('/financeiro/categorias',command({name:direction,direction}));
 const cats=(await db.query('SELECT * FROM tx11_finance_categories WHERE company_id=$1 ORDER BY id',[companies[0]])).rows;
 for(const [direction,amount]of [['pagar','30'],['receber','100']]){
  await run('/financeiro/titulos',command({description:'Título '+direction,direction,amount,competence:today(),due_date:today(),category_id:cats.find(x=>x.direction===direction).id}));
 }
 const titles=(await db.query('SELECT * FROM tx11_finance_titles ORDER BY id')).rows;
 for(const t of titles){const body=command({amount:t.amount,paid_date:today(),bank_account_id:accounts[0].id});await run('/financeiro/titulos/'+t.id+'/pagamentos',body);await run('/financeiro/titulos/'+t.id+'/pagamentos',body)}
 for(let i=0;i<2;i++)await run('/financeiro/transferencias',command({from_account_id:accounts[0].id,to_account_id:accounts[1].id,amount:'5',paid_date:today()}));
 let entries=(await db.query('SELECT * FROM tx11_bank_entries WHERE company_id=$1 ORDER BY id',[companies[0]])).rows;assert.equal(entries.length,6);money(entries.reduce((n,x)=>n.plus(x.amount),D(0)),70);
 const raw='external_id;posted_date;amount;description\n'+entries.filter(x=>x.account_id===accounts[0].id).map(e=>e.id+';'+today()+';'+e.amount+';Extrato '+e.id).join('\n');
 const preview=await run('/importacao',command({kind:'extrato',csv:raw,bank_account_id:accounts[0].id,preview:true}));assert.equal(preview.props.previewCount,4);
 const commit=preview.props.importModel;await run('/importacao',commit);await run('/importacao',commit);
 const statements=(await db.query('SELECT * FROM tx11_bank_statement WHERE company_id=$1',[companies[0]])).rows;
 for(const s of statements)await run('/financeiro/conciliar',command({statement_id:s.id,entry_ids:[Number(s.external_id)]}));
 await assert.rejects(run('/financeiro/conciliar',command({statement_id:statements[0].id,entry_ids:[entries[0].id]}),{company:1}),e=>e.status===404);
 await run('/financeiro/competencia',command({month:today().slice(0,7),action:'encerrar'}));
 await assert.rejects(run('/financeiro/transferencias',command({from_account_id:accounts[0].id,to_account_id:accounts[1].id,amount:'1',paid_date:today()})),/encerrada/);
 const report=await run('/financeiro/gestao',{}, {method:'GET'});money(report.props.report.balances.find(x=>x.name==='Banco').balance,60);money(report.props.report.balances.find(x=>x.name==='Caixa').balance,10);assert.equal(report.props.report.closed,true);
 const dues=await run('/relatorios/financeiro',{}, {method:'GET'});assert.equal(dues.props.report.dues.total,2);money(dues.props.report.payable,0);
 await run('/financeiro/competencia',command({month:today().slice(0,7),action:'reabrir'}));
});

test('alçadas: aprovador diferente, execução única, valores aprovados imutáveis, papel sem financeiro bloqueado',async()=>{
 const extra=[];for(const [name,roles]of [['Financeiro',['financeiro']],['Gestor',['gestor']],['Vendas',['vendas']]]){const u=(await db.query('INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *',[name,name+'@teste.invalid','unused',companies[0]])).rows[0];await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[0],u.id,roles]);extra.push(u)}
 const post=async(u,path,body)=>{const r=request(path,body);r.session.user=u;return (await engine.run(r)).data};
 const account=(await db.query('SELECT id FROM tx11_bank_accounts WHERE company_id=$1 ORDER BY id',[companies[0]])).rows[0].id,category=(await db.query("SELECT id FROM tx11_finance_categories WHERE company_id=$1 AND direction='pagar'",[companies[0]])).rows[0].id;
 await run('/financeiro/titulos',command({description:'Alçada de despesa',direction:'pagar',amount:'10',competence:today(),due_date:today(),category_id:category}));const t=(await db.query('SELECT id FROM tx11_finance_titles ORDER BY id DESC LIMIT 1')).rows[0];const path='/financeiro/titulos/'+t.id+'/pagamentos',body=command({amount:'10',paid_date:today(),bank_account_id:account});
 await assert.rejects(post(extra[2],path,body),e=>e.status===403);assert.equal((await post(extra[0],path,body)).redirect,'/financeiro/aprovacoes');
 const a=(await db.query('SELECT * FROM tx11_approvals ORDER BY id DESC LIMIT 1')).rows[0];await assert.rejects(post(extra[0],'/financeiro/aprovacoes/'+a.id,command({status:'aprovado'})),e=>e.status===403);
 await post(extra[1],'/financeiro/aprovacoes/'+a.id,command({status:'aprovado'}));
 await assert.rejects(post(extra[0],path,{...body,request_id:crypto.randomUUID(),approval_id:a.id,amount:'9'}),e=>e.status===409);
 const approved={...body,request_id:crypto.randomUUID(),approval_id:a.id};await post(extra[0],path,approved);await post(extra[0],path,approved);await assert.rejects(post(extra[0],path,{...approved,request_id:crypto.randomUUID()}),e=>e.status===409);
});

test('importação: prévia sem gravação, conflito rejeitado, CSV citado e alteração após prévia bloqueada',async()=>{
 const b=command({kind:'clientes',csv:'name;email;document;phone\n"Cliente; especial";csv@teste.invalid;52998224725;11999999999',preview:true});const preview=await run('/importacao',b);assert.equal(preview.props.previewCount,1);assert.equal((await records('clientes')).length,0);await assert.rejects(run('/importacao',{...preview.props.importModel,csv:b.csv.replace('especial','alterado')}),/prévia/);await run('/importacao',preview.props.importModel);await run('/importacao',preview.props.importModel);assert.equal((await records('clientes')).length,1);await assert.rejects(run('/importacao',{...b,request_id:crypto.randomUUID()}),/existente/);
});

test('devolução parcial preserva original, cria título, impede excesso e estorno integral posterior',async()=>{
 const unit=await seed('unidades',{name:'Unidade',symbol:'un',dimension:'contagem',active:true});const mat=await seed('insumos',{name:'Produto',active:true,storage_unit_id:unit.id,purchase_unit_id:unit.id,consumption_unit_id:unit.id});const stock=require('../runtime/catalog-stock');const c=await context();await stock.movement(c,mat,{kind:'entrada',quantity:'10',unit_id:unit.id,total_cost:'20',reason:'Saldo inicial de teste'});
 const sale=await seed('sale',{number:'VD-TEST',amount:'50',snapshot:{sale_total:'50'},status:'entregue',customer:'Cliente',payment_due_date:today()});
 const account=(await db.query('SELECT id FROM tx11_bank_accounts ORDER BY id LIMIT 1')).rows[0].id;const category=(await db.query("SELECT id FROM tx11_finance_categories WHERE direction='receber' ORDER BY id LIMIT 1")).rows[0].id;
 await run('/financeiro/recebimentos',command({source_type:'sale',source_id:sale.id,revision:0,amount:'50',paid_date:today(),bank_account_id:account,category_id:category}));
 const move=await stock.movement(c,mat,{kind:'saida',quantity:'5',unit_id:unit.id,reason:'Venda teste de devolução'},{sale_id:sale.id});const expense=(await db.query("SELECT id FROM tx11_finance_categories WHERE direction='pagar' ORDER BY id LIMIT 1")).rows[0].id;
 const body=command({source_type:'sale',source_id:sale.id,movement_id:move.id,quantity:'2',amount:'20',paid_date:today(),due_date:today(),category_id:expense});await run('/devolucoes',body);await run('/devolucoes',body);money((await stock.balance(c,mat.id)).physical,7);assert.equal((await records('goods_return')).length,1);await assert.rejects(run('/devolucoes',{...body,request_id:crypto.randomUUID(),quantity:'4'}),/supera/);await assert.rejects(stock.reverse(c,move.id,command()),/devolução/);
});

test('compra e serviço integram caixa; totais SQL incluem outras páginas e migração é repetível',async()=>{
 const account=(await db.query('SELECT id FROM tx11_bank_accounts ORDER BY id LIMIT 1')).rows[0].id,cats=(await db.query('SELECT * FROM tx11_finance_categories ORDER BY id')).rows;
 const purchase=await seed('purchase',{number:'CP-TEST',status:'recebido',total:'40',payable_total:'40',payable_plan:[{sequence:1,amount:'40',due_date:today()}],finance_revision:0});
 await run('/compras/'+purchase.id+'/pagamentos',command({revision:0,due_sequence:1,amount:'40',paid_date:today(),bank_account_id:account,category_id:cats.find(x=>x.direction==='pagar').id}));
 const contract=await seed('service_contract',{number:'CTR-TEST',status:'ativo',direction:'receber',revision:1,party:{id:1,name:'Cliente'},billing:'unica',first_due:today(),amount:'25'});const due=await seed('service_due',{contract_id:contract.id,contract_number:contract.number,direction:'receber',status:'pendente',amount:'25',paid:'0',due_date:today(),sequence:1});
 await run('/contratos/'+contract.id+'/pagamentos',command({revision:1,due_id:due.id,amount:'25',paid_date:today(),bank_account_id:account,category_id:cats.find(x=>x.direction==='receber').id}));
 for(let i=0;i<25;i++)await run('/financeiro/titulos',command({description:'Parcela SQL '+i,direction:'pagar',amount:'1',competence:today(),due_date:today(),category_id:cats.find(x=>x.direction==='pagar').id}));
 const r=await run('/relatorios/financeiro',{}, {method:'GET'});assert.equal(r.props.report.dues.data.length,20);assert(r.props.report.dues.total>25);money(r.props.report.payable,'45');
 const before=(await db.query('SELECT count(*)::int n FROM tx11_bank_entries')).rows[0].n;await pg.exec(fs.readFileSync(path.join(__dirname,'../runtime/sql/15_DAILY_MANAGEMENT.sql'),'utf8'));assert.equal((await db.query('SELECT count(*)::int n FROM tx11_bank_entries')).rows[0].n,before);
});

test('cópia isolada PostgreSQL preserva documentos, financeiro e chaves de descriptografia',async()=>{
 const bytes=Buffer.from('%PDF-1.7\ndocumento da homologação');await db.query('INSERT INTO tx11_files(company_id,filename,mime,sha256,content) VALUES($1,$2,$3,$4,$5)',[companies[0],'contrato.pdf','application/pdf',crypto.createHash('sha256').update(bytes).digest('hex'),bytes]);const envelope=engine.encrypt('credencial de homologação');await seed('restore_probe',{envelope});
 const blob=await pg.dumpDataDir('gzip');const copy=new PGlite({loadDataDir:blob});await copy.waitReady;try{const doc=(await copy.query("SELECT content FROM tx11_files WHERE filename='contrato.pdf'")).rows[0];assert.deepEqual(Buffer.from(doc.content),bytes);const probe=(await copy.query("SELECT data FROM tx11_records WHERE type='restore_probe'")).rows[0];assert.equal(engine.decrypt(probe.data.envelope),'credencial de homologação');const a=(await db.query('SELECT count(*)::int n,sum(amount)::text amount FROM tx11_bank_entries')).rows[0],b=(await copy.query('SELECT count(*)::int n,sum(amount)::text amount FROM tx11_bank_entries')).rows[0];assert.deepEqual(a,b);}finally{await copy.close()}
});

test('classificação de pagamento estornado atualiza o par sem alterar o saldo líquido',async()=>{
 const accounts=(await db.query('SELECT id FROM tx11_bank_accounts ORDER BY id')).rows,cats=(await db.query("SELECT id FROM tx11_finance_categories WHERE direction='pagar' ORDER BY id")).rows;await run('/financeiro/titulos',command({description:'Estorno para classificação',direction:'pagar',amount:'6',competence:today(),due_date:today(),category_id:cats[0].id}));const title=(await db.query('SELECT id FROM tx11_finance_titles ORDER BY id DESC LIMIT 1')).rows[0];await run('/financeiro/titulos/'+title.id+'/pagamentos',command({amount:'6',paid_date:today(),bank_account_id:accounts[0].id}));const pay=(await records('manual_payment')).find(x=>Number(x.title_id)===Number(title.id));await run('/financeiro/titulos/'+title.id+'/pagamentos',command({amount:'6',paid_date:today(),reversal_id:pay.id}));const entry=(await db.query("SELECT * FROM tx11_bank_entries WHERE source_type='manual_payment' AND source_id=$1",[pay.id])).rows[0];await run('/financeiro/lancamentos/'+entry.id+'/classificar',command({bank_account_id:accounts[1].id,category_id:cats[0].id}));const pair=(await db.query('SELECT * FROM tx11_bank_entries WHERE id=$1 OR reversal_of=$1',[entry.id])).rows;assert.equal(pair.length,2);assert(pair.every(x=>x.account_id===accounts[1].id));money(sumForTest(pair),0);
});
function sumForTest(rows){return rows.reduce((n,x)=>n.plus(x.amount),D(0));}
