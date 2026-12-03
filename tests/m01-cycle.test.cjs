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


const evidence={scope:'isolated-pglite-engine-not-live-http',external_calls:0,permissions:[],scenarios:[]};
async function scenario(id,expected,fn){const start=Date.now();try{await fn();evidence.scenarios.push({id,expected,obtained:'Conferências aprovadas',ok:true,ms:Date.now()-start});}catch(e){evidence.scenarios.push({id,expected,obtained:e.message,ok:false,ms:Date.now()-start});throw e;}}
after(()=>{fs.mkdirSync(path.join(__dirname,'../artifacts'),{recursive:true});fs.writeFileSync(path.join(__dirname,'../artifacts/M01_CICLO_ISOLADO.json'),JSON.stringify(evidence,null,2)+'\n');});
test('M01: ciclo integrado em competência isolada, repetição, recuperação e permissões',async()=>{
 const c=await context(),stock=require('../runtime/catalog-stock');let account,catPay,catReceive,unit,mat,purchase,os,sale,operation,resource;
 const userFor=async(name,role)=>{const u=(await db.query('INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *',[name,name+'@example.invalid','unused',companies[0]])).rows[0];await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[0],u.id,[role]]);return u;};
 const stockUser=await userFor('m01-estoque','estoque'),manager=await userFor('m01-gestor','gestor');
 const sales=await userFor('m01-vendas','vendas'),qa=await userFor('m01-qualidade','qualidade'),production=await userFor('m01-producao','producao'),finance=await userFor('m01-financeiro','financeiro');
 const as=async(user,route,body={},method='POST')=>{const r=request(route,body,{method});r.session.user=user;return (await engine.run(r)).data;};
 await scenario('S01','Compra parcial gera estoque 6 e obrigação única de 20; resposta perdida não duplica',async()=>{
  await run('/financeiro/contas',command({name:'Banco M01',kind:'banco'}));account=(await db.query('SELECT id FROM tx11_bank_accounts')).rows[0].id;
  for(const direction of ['pagar','receber'])await run('/financeiro/categorias',command({name:'M01 '+direction,direction}));
  const cats=(await db.query('SELECT * FROM tx11_finance_categories')).rows;catPay=cats.find(x=>x.direction==='pagar').id;catReceive=cats.find(x=>x.direction==='receber').id;
  unit=await seed('unidades',{name:'Unidade M01',symbol:'m01un',dimension:'contagem',active:true});const supplier=await seed('fornecedores',{name:'Fornecedor M01',active:true});
  mat=await seed('insumos',{name:'Material M01',active:true,minimum_stock:'0',storage_unit_id:unit.id,purchase_unit_id:unit.id,consumption_unit_id:unit.id});
  await run('/compras',command({supplier_id:supplier.id,expected_date:today(),payment_due_date:today(),freight:'0',other_costs:'0',items:[{material_id:mat.id,quantity:'10',unit_price:'2'}]}));purchase=(await records('purchase'))[0];
  await run('/compras/'+purchase.id+'/situacao',command({action:'confirmar'}));const item=(await records('purchase_item'))[0];const body=command({items:[{id:item.id,quantity:'6'}]});
  // Commit ocorre; o consumidor perde a resposta e repete o mesmo corpo/comando.
  await run('/compras/'+purchase.id+'/recebimentos',body);const moves=(await records('movement')).length;await run('/compras/'+purchase.id+'/recebimentos',body);assert.equal((await records('movement')).length,moves);money((await stock.balance(c,mat.id)).physical,6);
  const dues=await require('../runtime/purchase-finance').details(c,await c.get('purchase',purchase.id));assert.equal(dues.length,1);money(dues[0].amount,20);
  await run('/compras/'+purchase.id+'/pagamentos',command({revision:0,due_sequence:1,amount:'20',paid_date:today(),bank_account_id:account,category_id:catPay}));
 });
 await scenario('S02','Venda com entrada, entrega e devolução parcial criam reembolso sem duplicação',async()=>{
  sale=await seed('sale',{number:'VD-M01',amount:'30',snapshot:{sale_total:'30',items:[{materials:[{material_id:mat.id,storage_quantity:'2'}]}]},status:'confirmado',revision:1,customer:'Cliente M01',payment_due_date:today()});
  const entry=command({source_type:'sale',source_id:sale.id,revision:0,amount:'10',paid_date:today(),bank_account_id:account,category_id:catReceive});await run('/financeiro/recebimentos',entry);await run('/financeiro/recebimentos',entry);
  await assert.rejects(as(sales,'/financeiro/recebimentos',command({...entry,request_id:crypto.randomUUID(),revision:1})),e=>e.status===403);
  await run('/financeiro/recebimentos',command({source_type:'sale',source_id:sale.id,revision:1,amount:'20',paid_date:today(),bank_account_id:account,category_id:catReceive}));
  await run('/vendas/'+sale.id+'/entregar',command({revision:1,confirmed:true}));const move=(await records('movement')).find(x=>x.sale_id===sale.id);
  const ret=command({source_type:'sale',source_id:sale.id,movement_id:move.id,quantity:'1',amount:'15',due_date:today(),paid_date:today(),category_id:catPay});await run('/devolucoes',ret);await run('/devolucoes',ret);assert.equal((await records('goods_return')).length,1);
  const title=(await records('goods_return'))[0].title_id;await run('/financeiro/titulos/'+title+'/pagamentos',command({amount:'15',paid_date:today(),bank_account_id:account}));money((await stock.balance(c,mat.id)).physical,5);
 });
 await scenario('S03','Reserva, perda e estorno deixam consumo líquido correto e proíbem repetição diferente',async()=>{
  os=await seed('order',{number:'OS-M01',title:'Produção M01',status:'em_producao',art_status:'aprovada',customer:'Cliente M01',snapshot:{customer:{id:1,name:'Cliente M01'},sale_total:'100',cost_total:'6',price:{fees_amount:'0'},items:[{product_name:'Impresso M01',quantity:'3',materials:[{material_id:mat.id,name:mat.name,symbol:unit.symbol,storage_quantity:'3',cost:'6'}],operations:[{name:'Impressão',minutes:'10'}]}]}});
  await run('/os/'+os.id+'/fluxo/reserve',command({material_id:mat.id,quantity:'3'}));
  await run('/os/'+os.id+'/consumos',command({material_id:mat.id,kind:'perda',production_stage:'Acerto M01',quantity:'1'}));const loss=(await records('consumption'))[0];const reversal=command({consumption_id:loss.id,confirmed:true});await run('/os/'+os.id+'/fluxo/reverse',reversal);await run('/os/'+os.id+'/fluxo/reverse',reversal);await assert.rejects(run('/os/'+os.id+'/fluxo/reverse',{...reversal,request_id:crypto.randomUUID()}),/estornado/);
  const consumption=command({material_id:mat.id,kind:'consumo',production_stage:'Impressão M01',quantity:'3'});await run('/os/'+os.id+'/consumos',consumption);await run('/os/'+os.id+'/consumos',consumption);money((await stock.balance(c,mat.id)).physical,2);money((await stock.balance(c,mat.id)).reserved,0);
 });
 await scenario('S04','Produção e qualidade segregadas; entrega de 1+2 mantém quantidade e comprovantes',async()=>{
  await run('/planejamento/recursos',command({name:'Máquina M01',daily_minutes:'120'}));resource=(await records('work_center'))[0];await run('/planejamento/capacidade',command({resource_id:resource.id,day:today(),minutes:'120',revision:0}));await run('/operacoes/'+os.id+'/iniciar',command());operation=(await records('execution_operation'))[0];
  const action=async(act,extra={})=>{operation=await c.get('execution_operation',operation.id);return as(production,'/operacoes/'+os.id+'/operacao/'+operation.id+'/'+act,command({revision:operation.revision,...extra}));};
  await action('agendar',{resource_id:resource.id,day:today(),minutes:'10'});await action('iniciar');await action('pausar');await action('iniciar');await action('concluir',{worker_id:production.id,worked_on:today(),minutes:'10',quantity:'3'});
  const lot=(await records('quality_lot'))[0],inspection=command({revision:0,decision:'aprovado',inspection:'Cor e acabamento conferidos no M01'});
  await assert.rejects(as(production,'/operacoes/'+os.id+'/lote/'+lot.id+'/inspecao',inspection),e=>e.status===403);await as(qa,'/operacoes/'+os.id+'/lote/'+lot.id+'/inspecao',inspection);
  for(const quantity of ['1','2']){const create=command({items:[{item_index:0,quantity}],recipient:'Cliente M01',method:'retirada',address:'Local de homologação'});await run('/entregas/'+os.id+'/nova',create);await run('/entregas/'+os.id+'/nova',create);const delivery=(await records('partial_delivery'))[0];await run('/entregas/'+os.id+'/'+delivery.id+'/enviar',command({revision:0}));const receipt=command({revision:1,received_by:'Conferente M01',proof:{filename:'M01.pdf',content:Buffer.from('%PDF-1.7\nM01 comprovante fictício')}});await run('/entregas/'+os.id+'/'+delivery.id+'/receber',receipt);await run('/entregas/'+os.id+'/'+delivery.id+'/receber',receipt);}
  await seed('plan',{order_id:os.id,assignee_id:production.id,revision:0,production_days:1});await seed('check',{order_id:os.id,checked:true,label:'Inspeção final M01'});await run('/os/'+os.id+'/concluir',command({confirmed_consumption:true,remaining:[]}));
  const balances=await require('../runtime/segment-deliveries').balances(c,os);money(balances[0].delivered,3);assert.equal((await records('partial_delivery')).length,2);
 });
 await scenario('S05','Isolamento nega documento e operação de outra empresa; qualidade não recebe custo',async()=>{
  await assert.rejects(run('/os/'+os.id,{}, {company:1,method:'GET'}),e=>e.status===404);await assert.rejects(run('/compras/'+purchase.id,{}, {company:1,method:'GET'}),e=>e.status===404);
  await assert.rejects(run('/os/'+os.id+'/fluxo/reserve',command({material_id:mat.id,quantity:'1'}),{company:1}),e=>e.status===404);
  const matrix=[['administrador',users[0],'/administracao/auditoria',true],['vendas',sales,'/orcamentos',true],['vendas',sales,'/financeiro/gestao',false],['estoque',stockUser,'/estoque',true],['estoque',stockUser,'/qualidade',false],['producao',production,'/operacoes/'+os.id,true],['producao',production,'/financeiro/gestao',false],['qualidade',qa,'/qualidade',true],['qualidade',qa,'/relatorios/financeiro',false],['financeiro',finance,'/financeiro/gestao',true],['financeiro',finance,'/administracao/auditoria',false],['gestor',manager,'/financeiro/aprovacoes',true],['gestor',manager,'/administracao/auditoria',false]];
  for(const [role,user,route,allowed]of matrix){if(allowed){await as(user,route,{},'GET');}else await assert.rejects(as(user,route,{},'GET'),e=>e.status===403);evidence.permissions.push({role,method:'GET',route,expected:allowed?'permitido':'negado 403',ok:true});}
  const view=await as(qa,'/operacoes/'+os.id,{},'GET');assert(!view.props.order.snapshot);await assert.rejects(as(qa,'/relatorios/financeiro',{},'GET'),e=>e.status===403);
 });
 await scenario('S06','Caixa líquido -5; extrato concilia, fecha e reabre com histórico e bloqueio retroativo',async()=>{
  const entries=(await db.query('SELECT * FROM tx11_bank_entries ORDER BY id')).rows;money(entries.reduce((a,x)=>a.plus(x.amount),D(0)),-5);
  const csv='external_id;posted_date;amount;description\n'+entries.map(x=>x.id+';'+today()+';'+x.amount+';M01').join('\n');const preview=await run('/importacao',command({kind:'extrato',csv,bank_account_id:account,preview:true}));await run('/importacao',preview.props.importModel);await run('/importacao',preview.props.importModel);
  for(const row of (await db.query('SELECT * FROM tx11_bank_statement')).rows){const body=command({statement_id:row.id,entry_ids:[Number(row.external_id)]});await run('/financeiro/conciliar',body);await run('/financeiro/conciliar',body);}
  await run('/financeiro/competencia',command({month:today().slice(0,7),action:'encerrar'}));await assert.rejects(run('/financeiro/titulos',command({description:'Bloqueio M01',direction:'pagar',amount:'1',competence:today(),due_date:today(),category_id:catPay})),/encerrada/);
  await run('/financeiro/competencia',command({month:today().slice(0,7),action:'reabrir'}));assert.equal((await db.query('SELECT count(*)::int n FROM tx11_finance_closings')).rows[0].n,0);
 });
 await scenario('S07','Falha antes do commit reverte entrada; retomada aplica uma vez',async()=>{
  const before=(await stock.balance(c,mat.id)).physical;const body=command({kind:'entrada',quantity:'1',unit_id:unit.id,total_cost:'2'});const original=db.query;let failed=false;
  db.query=async function(sql,args){if(!failed&&sql.startsWith('INSERT INTO tx11_commands')){failed=true;throw Error('M01 falha de persistência simulada');}return original.call(this,sql,args);};
  try{await assert.rejects(run('/estoque/'+mat.id+'/movimentos',body),/falha de persistência/);}finally{db.query=original;}
  money((await stock.balance(c,mat.id)).physical,before);await run('/estoque/'+mat.id+'/movimentos',body);await run('/estoque/'+mat.id+'/movimentos',body);money((await stock.balance(c,mat.id)).physical,D(before).plus(1));
 });
 await scenario('S08','Cópia independente abre comprovantes e descriptografa envelope com chave preservada',async()=>{
  const plain=crypto.randomBytes(32).toString('hex');await seed('m01_probe',{envelope:engine.encrypt(plain)});const started=Date.now(),blob=await pg.dumpDataDir('gzip'),copy=new PGlite({loadDataDir:blob});await copy.waitReady;
  try{const copyDb={async query(sql,args=[]){return copy.query(sql,args);}},restored=new Engine({pool:copyDb,key:engine.key,publicUrl:'https://erp.test.invalid'});const files=(await copy.query('SELECT id,company_id,sha256 FROM tx11_files')).rows;assert.equal(files.length,2);
   for(const row of files){const doc=await restored.download({db:copyDb,cid:Number(row.company_id)},row.id);assert.equal(crypto.createHash('sha256').update(doc.binary).digest('hex'),row.sha256);await assert.rejects(restored.download({db:copyDb,cid:Number(companies[1])},row.id),e=>e.status===404);}
   const probe=(await copy.query("SELECT data FROM tx11_records WHERE type='m01_probe'")).rows[0];assert.equal(restored.decrypt(probe.data.envelope),plain);const wrong=new Engine({pool:copyDb,key:'m01-chave-errada-nao-deve-descriptografar',publicUrl:'https://erp.test.invalid'});assert.throws(()=>wrong.decrypt(probe.data.envelope));
   assert.deepEqual((await copy.query('SELECT amount,source_type,source_id FROM tx11_bank_entries ORDER BY id')).rows,(await db.query('SELECT amount,source_type,source_id FROM tx11_bank_entries ORDER BY id')).rows);
   evidence.synthetic_restore_ms=Date.now()-started;evidence.rto_rpo='Metas serão propostas após medir restauração Docker; PGlite não representa RTO de produção';
  }finally{await copy.close();}
 });
 assert.equal((await db.query("SELECT count(*)::int n FROM tx_wa_messages WHERE direction='saida'")).rows[0].n,0);
});
