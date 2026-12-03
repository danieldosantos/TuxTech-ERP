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


async function proofPdf(){return new Promise((resolve,reject)=>{const doc=new (require('pdfkit'))(),chunks=[];doc.on('data',b=>chunks.push(b));doc.on('error',reject);doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.text('Comprovante sintético E02 — homologação isolada');doc.end();});}
const evidence={competence:today().slice(0,7),human_acceptance:'pending',scope:'isolated-pglite-engine-not-live-http',external_calls:0,permissions:[],scenarios:[]};
async function snapshot(){const c=await context(),materials=await records('insumos'),stocks=[];for(const m of materials)stocks.push({id:m.id,name:m.name,...await require('../runtime/catalog-stock').balance(c,m.id)});const entries=(await db.query('SELECT id,amount,source_type,source_id,reversal_of FROM tx11_bank_entries WHERE company_id=$1 ORDER BY id',[c.cid])).rows,dues=(await db.query('SELECT * FROM tx11_finance_dues WHERE company_id=$1 ORDER BY source_key',[c.cid])).rows,credits=[];for(const cr of await records('financial_credit'))credits.push(await require('../runtime/finance-agreements').creditBalance(c,cr.id));const documents=(await db.query("SELECT id,type,data FROM tx11_records WHERE company_id=$1 AND type IN ('purchase','purchase_item','sale','order','consumption','movement','reservation','finance_payment','purchase_payment','financial_return','financial_credit','credit_usage','execution_operation','quality_lot','partial_delivery') ORDER BY id",[c.cid])).rows;const commands=(await db.query('SELECT request_id,request_hash FROM tx11_commands WHERE company_id=$1 ORDER BY created_at,request_id',[c.cid])).rows;const audit=(await db.query("SELECT id,data->>'action' action,data->>'subject' subject,data->>'reason' reason FROM tx11_records WHERE company_id=$1 AND type='audit' ORDER BY id",[c.cid])).rows;return {commands,audit,stocks,dues,credits,bank_entries:entries,cash_net:entries.reduce((a,x)=>a.plus(x.amount),D(0)).toFixed(2),payable_open:dues.filter(x=>x.direction==='pagar').reduce((a,x)=>a.plus(x.balance),D(0)).toFixed(2),receivable_open:dues.filter(x=>x.direction==='receber').reduce((a,x)=>a.plus(x.balance),D(0)).toFixed(2),documents};}
async function scenario(id,expected,fn){const start=Date.now(),before=await snapshot();try{await fn();evidence.scenarios.push({id,expected,obtained:'Conferências de saldos/vínculos aprovadas',ok:true,before,after:await snapshot(),ms:Date.now()-start});}catch(e){evidence.scenarios.push({id,expected,obtained:e.message,ok:false,before,after:await snapshot(),ms:Date.now()-start});throw e;}}

after(()=>{fs.mkdirSync(path.join(__dirname,'../artifacts'),{recursive:true});fs.writeFileSync(path.join(__dirname,'../artifacts/E02_CICLO_ISOLADO.json'),JSON.stringify(evidence,null,2)+'\n');});
test('E02: ciclo integrado em competência isolada, repetição, recuperação e permissões',async()=>{
 const c=await context(),stock=require('../runtime/catalog-stock');let customer,creditTarget,account,catPay,catReceive,unit,mat,purchase,os,sale,operation,resource;
 const userFor=async(name,role)=>{const u=(await db.query('INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *',[name,name+'@example.invalid','unused',companies[0]])).rows[0];await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[0],u.id,[role]]);return u;};
 const stockUser=await userFor('e02-estoque','estoque'),manager=await userFor('e02-gestor','gestor');
 const sales=await userFor('e02-vendas','vendas'),qa=await userFor('e02-qualidade','qualidade'),production=await userFor('e02-producao','producao'),finance=await userFor('e02-financeiro','financeiro');
 const as=async(user,route,body={},method='POST')=>{const r=request(route,body,{method});r.session.user=user;return (await engine.run(r)).data;};
 await scenario('S01','Compra parcial gera estoque 6 e obrigação 20, abatimento 8, obrigação paga 12 e encerramento de quatro unidades; repetição não duplica',async()=>{
  await run('/financeiro/contas',command({name:'Banco E02',kind:'banco'}));account=(await db.query('SELECT id FROM tx11_bank_accounts')).rows[0].id;
  for(const direction of ['pagar','receber'])await run('/financeiro/categorias',command({name:'E02 '+direction,direction}));
  const cats=(await db.query('SELECT * FROM tx11_finance_categories')).rows;catPay=cats.find(x=>x.direction==='pagar').id;catReceive=cats.find(x=>x.direction==='receber').id;
  customer=await seed('clientes',{name:'Cliente E02',active:true});unit=await seed('unidades',{name:'Unidade E02',symbol:'e02un',dimension:'contagem',active:true});const supplier=await seed('fornecedores',{name:'Fornecedor E02',active:true});
  mat=await seed('insumos',{name:'Material E02',active:true,minimum_stock:'0',storage_unit_id:unit.id,purchase_unit_id:unit.id,consumption_unit_id:unit.id});
  await run('/compras',command({supplier_id:supplier.id,expected_date:today(),payment_due_date:today(),freight:'0',other_costs:'0',items:[{material_id:mat.id,quantity:'10',unit_price:'2'}]}));purchase=(await records('purchase'))[0];
  await run('/compras/'+purchase.id+'/situacao',command({action:'confirmar'}));const item=(await records('purchase_item'))[0];const body=command({items:[{id:item.id,quantity:'6'}]});
  // Commit ocorre; o consumidor perde a resposta e repete o mesmo corpo/comando.
  await run('/compras/'+purchase.id+'/recebimentos',body);const moves=(await records('movement')).length;await run('/compras/'+purchase.id+'/recebimentos',body);assert.equal((await records('movement')).length,moves);money((await stock.balance(c,mat.id)).physical,6);
  const dues=await require('../runtime/purchase-finance').details(c,await c.get('purchase',purchase.id));assert.equal(dues.length,1);money(dues[0].amount,20);
  const view=(await run('/suprimentos/compras/'+purchase.id,{}, {method:'GET'})).props,closure=command({fingerprint:view.fingerprint,reduction_amount:'8',origin_reference:'E02 ENCERRAMENTO 4 UNIDADES'});await run('/suprimentos/compras/'+purchase.id+'/encerrar',closure);await run('/suprimentos/compras/'+purchase.id+'/encerrar',closure);money((await records('purchase_item'))[0].closed_quantity,'4');const fresh=await c.get('purchase',purchase.id);const parts=await require('../runtime/finance-agreements').rows(c,'purchase',fresh);money(parts.reduce((n,x)=>n.plus(x.balance),D(0)),'12');await run('/compras/'+purchase.id+'/pagamentos',command({revision:fresh.finance_revision||0,due_sequence:1,amount:'12',paid_date:today(),bank_account_id:account,category_id:catPay}));
 });
 await scenario('S02','Venda com entrada, entrega e devolução parcial criam reembolso sem duplicação',async()=>{
  sale=await seed('sale',{number:'VD-E02',amount:'30',customer_id:customer.id,snapshot:{customer:{id:customer.id,name:customer.name},sale_total:'30',items:[{materials:[{material_id:mat.id,storage_quantity:'2'}]}]},status:'confirmado',revision:1,customer:'Cliente E02',payment_due_date:today()});
  const entry=command({source_type:'sale',source_id:sale.id,revision:0,amount:'10',paid_date:today(),bank_account_id:account,category_id:catReceive});await run('/financeiro/recebimentos',entry);await run('/financeiro/recebimentos',entry);
  await assert.rejects(as(sales,'/financeiro/recebimentos',command({...entry,request_id:crypto.randomUUID(),revision:1})),e=>e.status===403);
  await run('/financeiro/recebimentos',command({source_type:'sale',source_id:sale.id,revision:1,amount:'20',paid_date:today(),bank_account_id:account,category_id:catReceive}));
  await run('/vendas/'+sale.id+'/entregar',command({revision:1,confirmed:true}));const move=(await records('movement')).find(x=>x.sale_id===sale.id);
  const ret=command({source_type:'sale',source_id:sale.id,movement_id:move.id,quantity:'1',amount:'15',due_date:today(),paid_date:today(),category_id:catPay});await run('/devolucoes',ret);await run('/devolucoes',ret);assert.equal((await records('goods_return')).length,1);
  const title=(await records('goods_return'))[0].title_id;await run('/financeiro/titulos/'+title+'/pagamentos',command({amount:'15',paid_date:today(),bank_account_id:account}));money((await stock.balance(c,mat.id)).physical,5);
 });
 await scenario('S03','Reserva, perda e estorno deixam consumo líquido correto e proíbem repetição diferente',async()=>{
  os=await seed('order',{number:'OS-E02',title:'Produção E02',status:'em_producao',art_status:'aprovada',customer:'Cliente E02',snapshot:{customer:{id:customer.id,name:customer.name},sale_total:'100',cost_total:'6',price:{fees_amount:'0'},items:[{product_name:'Impresso E02',quantity:'3',materials:[{material_id:mat.id,name:mat.name,symbol:unit.symbol,storage_quantity:'3',cost:'6'}],operations:[{name:'Impressão',minutes:'10'}]}]}});
  await run('/os/'+os.id+'/fluxo/reserve',command({material_id:mat.id,quantity:'3'}));
  await run('/os/'+os.id+'/consumos',command({material_id:mat.id,kind:'perda',production_stage:'Acerto E02',quantity:'1'}));const loss=(await records('consumption'))[0];const reversal=command({consumption_id:loss.id,confirmed:true});await run('/os/'+os.id+'/fluxo/reverse',reversal);await run('/os/'+os.id+'/fluxo/reverse',reversal);await assert.rejects(run('/os/'+os.id+'/fluxo/reverse',{...reversal,request_id:crypto.randomUUID()}),/estornado/);
  const consumption=command({material_id:mat.id,kind:'consumo',production_stage:'Impressão E02',quantity:'3'});await run('/os/'+os.id+'/consumos',consumption);await run('/os/'+os.id+'/consumos',consumption);money((await stock.balance(c,mat.id)).physical,2);money((await stock.balance(c,mat.id)).reserved,0);
 });
 await scenario('S04','Produção e qualidade segregadas; entrega de 1+2 mantém quantidade e comprovantes',async()=>{
  await run('/planejamento/recursos',command({name:'Máquina E02',daily_minutes:'120'}));resource=(await records('work_center'))[0];await run('/planejamento/capacidade',command({resource_id:resource.id,day:today(),minutes:'120',revision:0}));await run('/operacoes/'+os.id+'/iniciar',command());operation=(await records('execution_operation'))[0];
  const action=async(act,extra={})=>{operation=await c.get('execution_operation',operation.id);return as(production,'/operacoes/'+os.id+'/operacao/'+operation.id+'/'+act,command({revision:operation.revision,...extra}));};
  await action('agendar',{resource_id:resource.id,day:today(),minutes:'10'});await action('iniciar');await action('pausar');await action('iniciar');await action('concluir',{worker_id:production.id,worked_on:today(),minutes:'10',quantity:'3'});
  let lot=(await records('quality_lot'))[0];await as(qa,'/operacoes/'+os.id+'/lote/'+lot.id+'/inspecao',command({revision:0,decision:'reprovado',inspection:'Reprovação sintética de cor'}));await assert.rejects(run('/entregas/'+os.id+'/nova',command({items:[{item_index:0,quantity:'1'}],recipient:'Cliente E02',method:'retirada',address:'Balcão'})),e=>e.status===409);await action('reabrir');await action('agendar',{resource_id:resource.id,day:today(),minutes:'10'});await action('iniciar');await action('concluir',{worker_id:production.id,worked_on:today(),minutes:'10',quantity:'3'});lot=(await records('quality_lot'))[0];assert.equal((await c.get('execution_operation',operation.id)).rework_count,1);const inspection=command({revision:0,decision:'aprovado',inspection:'Cor e acabamento conferidos no E02'});
  await assert.rejects(as(production,'/operacoes/'+os.id+'/lote/'+lot.id+'/inspecao',inspection),e=>e.status===403);await as(qa,'/operacoes/'+os.id+'/lote/'+lot.id+'/inspecao',inspection);
  for(const quantity of ['1','2']){const create=command({items:[{item_index:0,quantity}],recipient:'Cliente E02',method:'retirada',address:'Local de homologação'});await run('/entregas/'+os.id+'/nova',create);await run('/entregas/'+os.id+'/nova',create);const delivery=(await records('partial_delivery'))[0];await run('/entregas/'+os.id+'/'+delivery.id+'/enviar',command({revision:0}));const receipt=command({revision:1,received_by:'Conferente E02',proof:{filename:'E02.pdf',content:await proofPdf()}});await run('/entregas/'+os.id+'/'+delivery.id+'/receber',receipt);await run('/entregas/'+os.id+'/'+delivery.id+'/receber',receipt);}
  await seed('plan',{order_id:os.id,assignee_id:production.id,revision:0,production_days:1});await seed('check',{order_id:os.id,checked:true,label:'Inspeção final E02'});await run('/os/'+os.id+'/concluir',command({confirmed_consumption:true,remaining:[]}));
  const balances=await require('../runtime/segment-deliveries').balances(c,os);money(balances[0].delivered,3);money((await stock.balance(c,mat.id)).physical,'2');assert.deepEqual((await c.get('order',os.id)).snapshot,os.snapshot);assert.equal((await records('partial_delivery')).length,2);
 });
 await scenario('S05','Isolamento nega documento e operação de outra empresa; qualidade não recebe custo',async()=>{
  await assert.rejects(run('/os/'+os.id,{}, {company:1,method:'GET'}),e=>e.status===404);await assert.rejects(run('/compras/'+purchase.id,{}, {company:1,method:'GET'}),e=>e.status===404);
  await assert.rejects(run('/os/'+os.id+'/fluxo/reserve',command({material_id:mat.id,quantity:'1'}),{company:1}),e=>e.status===404);
  const matrix=[['administrador',users[0],'/administracao/auditoria',true],['vendas',sales,'/orcamentos',true],['vendas',sales,'/financeiro/gestao',false],['estoque',stockUser,'/estoque',true],['estoque',stockUser,'/qualidade',false],['producao',production,'/operacoes/'+os.id,true],['producao',production,'/financeiro/gestao',false],['qualidade',qa,'/qualidade',true],['qualidade',qa,'/relatorios/financeiro',false],['financeiro',finance,'/financeiro/gestao',true],['financeiro',finance,'/administracao/auditoria',false],['gestor',manager,'/financeiro/aprovacoes',true],['gestor',manager,'/administracao/auditoria',false]];
  for(const [role,user,route,allowed]of matrix){if(allowed){await as(user,route,{},'GET');}else await assert.rejects(as(user,route,{},'GET'),e=>e.status===403);evidence.permissions.push({role,method:'GET',route,expected:allowed?'permitido':'negado 403',ok:true});}
  const view=await as(qa,'/operacoes/'+os.id,{},'GET');assert(!view.props.order.snapshot);await assert.rejects(as(qa,'/relatorios/financeiro',{},'GET'),e=>e.status===403);
 });
 await scenario('S06','Venda com entrada 40 e saldo 60; devolução 80 abate 60 e cria crédito 20; uso 12/estorno recompõe 20',async()=>{
 const terms={dues:[{sequence:1,label:'Entrada',amount:'40',due_date:today()},{sequence:2,label:'Saldo',amount:'60',due_date:today()}]};const source=await seed('sale',{number:'VD-E02-CREDITO',status:'confirmado',customer_id:customer.id,customer:customer.name,amount:'100',snapshot:{customer:{id:customer.id,name:customer.name},sale_total:'100',items:[]},payment_plan:terms});
 await run('/financeiro/recebimentos',command({source_type:'sale',source_id:source.id,revision:0,due_sequence:1,amount:'40',paid_date:today(),bank_account_id:account,category_id:catReceive}));const current=await c.get('sale',source.id);const ret=command({revision:current.finance_revision,amount:'80',origin_reference:'E02 DEVOLUCAO COMERCIAL'});await run('/financeiro/acordos/sale/'+source.id+'/devolver',ret);await run('/financeiro/acordos/sale/'+source.id+'/devolver',ret);const credit=(await records('financial_credit')).find(x=>x.source_id===source.id);money((await require('../runtime/finance-agreements').creditBalance(c,credit.id)).balance,'20');
 creditTarget=await seed('sale',{number:'VD-E02-COMPENSACAO',status:'confirmado',customer_id:customer.id,customer:customer.name,amount:'30',snapshot:{customer:{id:customer.id,name:customer.name},sale_total:'30',items:[]},payment_plan:{dues:[{sequence:1,amount:'30',due_date:today()}]}});const base='/financeiro/acordos/sale/'+creditTarget.id,usage=command({revision:0,credit_id:credit.id,due_sequence:1,amount:'12'});await run(base+'/usar-credito',usage);await run(base+'/usar-credito',usage);money((await require('../runtime/finance-agreements').creditBalance(c,credit.id)).balance,'8');await assert.rejects(run(base+'/usar-credito',command({revision:1,credit_id:credit.id,due_sequence:1,amount:'9'})),e=>e.status===409);const used=(await records('credit_usage'))[0];await run(base+'/estornar-credito',command({revision:1,usage_id:used.id}));money((await require('../runtime/finance-agreements').creditBalance(c,credit.id)).balance,'20');
 });
 await scenario('S07','OS com entrada 20 bloqueia cancelamento; estorno explícito gera caixa líquido zero e permite cancelar',async()=>{
 const cancelled=await seed('order',{number:'OS-E02-CANCELAR',title:'Cancelamento',status:'em_producao',art_status:'aprovada',customer_id:customer.id,customer:customer.name,amount:'100',snapshot:{customer:{id:customer.id},sale_total:'100',price:{fees_amount:'0'},items:[]},payment_plan:{dues:[{sequence:1,amount:'20',due_date:today()},{sequence:2,amount:'80',due_date:today()}]}});
 await run('/financeiro/recebimentos',command({source_type:'order',source_id:cancelled.id,revision:0,due_sequence:1,amount:'20',paid_date:today(),bank_account_id:account,category_id:catReceive}));await assert.rejects(run('/os/'+cancelled.id+'/fluxo/cancel',command({confirmed:true})),e=>e.status===409);const payment=(await records('finance_payment')).find(x=>x.source_type==='order'&&x.source_id===cancelled.id);const reverse=command({source_type:'order',source_id:cancelled.id,revision:1,due_sequence:1,amount:'20',reversal_id:payment.id,paid_date:today(),bank_account_id:account,category_id:catReceive});await run('/financeiro/recebimentos',reverse);await run('/financeiro/recebimentos',reverse);const body=command({confirmed:true});await run('/os/'+cancelled.id+'/fluxo/cancel',body);await run('/os/'+cancelled.id+'/fluxo/cancel',body);assert.equal((await c.get('order',cancelled.id)).status,'cancelada');
 });
 await scenario('S08','Pagamento 7 aguarda alçada, outro gestor aprova; execução repetida gera uma única baixa',async()=>{
 await run('/financeiro/aprovacoes/politica',command({revision:0,limit:'5'}));const source=await c.get('sale',creditTarget.id),body=command({source_type:'sale',source_id:source.id,revision:source.finance_revision||0,due_sequence:1,amount:'7',paid_date:today(),bank_account_id:account,category_id:catReceive});const n=(await records('finance_payment')).length;await as(finance,'/financeiro/recebimentos',body);assert.equal((await records('finance_payment')).length,n);const approval=(await db.query('SELECT * FROM tx11_approvals ORDER BY id DESC LIMIT 1')).rows[0];await assert.rejects(as(finance,'/financeiro/aprovacoes/'+approval.id,command({status:'aprovado'})),e=>e.status===403);await as(manager,'/financeiro/aprovacoes/'+approval.id,command({status:'aprovado'}));const approved={...body,request_id:crypto.randomUUID(),approval_id:Number(approval.id)};await as(finance,'/financeiro/recebimentos',approved);await as(finance,'/financeiro/recebimentos',approved);assert.equal((await records('finance_payment')).length,n+1);
 });
 await scenario('S09','Caixa líquido 50; extrato concilia, fecha e reabre com histórico e bloqueio retroativo',async()=>{
  const entries=(await db.query('SELECT * FROM tx11_bank_entries ORDER BY id')).rows;money(entries.reduce((a,x)=>a.plus(x.amount),D(0)),50);
  const expectedAmounts=['-12','10','20','-15','40','20','-20','7'];assert.equal(entries.length,expectedAmounts.length);entries.forEach((entry,i)=>money(entry.amount,expectedAmounts[i]));const csv='external_id;posted_date;amount;description\n'+entries.map((x,i)=>x.id+';'+today()+';'+expectedAmounts[i]+';E02 extrato de referência').join('\n');const preview=await run('/importacao',command({kind:'extrato',csv,bank_account_id:account,preview:true}));await run('/importacao',preview.props.importModel);await run('/importacao',preview.props.importModel);
  for(const row of (await db.query('SELECT * FROM tx11_bank_statement')).rows){const body=command({statement_id:row.id,entry_ids:[Number(row.external_id)]});await run('/financeiro/conciliar',body);await run('/financeiro/conciliar',body);}
  await run('/financeiro/competencia',command({month:today().slice(0,7),action:'encerrar'}));await assert.rejects(run('/financeiro/titulos',command({description:'Bloqueio E02',direction:'pagar',amount:'1',competence:today(),due_date:today(),category_id:catPay})),/encerrada/);
  await run('/financeiro/competencia',command({month:today().slice(0,7),action:'reabrir'}));assert.equal((await db.query('SELECT count(*)::int n FROM tx11_finance_closings')).rows[0].n,0);await assert.rejects(as(sales,'/financeiro/competencia',command({month:today().slice(0,7),action:'encerrar'})),e=>e.status===403);
 });
 await scenario('S10','Falha antes do commit reverte entrada; retomada aplica uma vez',async()=>{
  const before=(await stock.balance(c,mat.id)).physical;const body=command({kind:'entrada',quantity:'1',unit_id:unit.id,total_cost:'2'});const original=db.query;let failed=false;
  db.query=async function(sql,args){if(!failed&&sql.startsWith('INSERT INTO tx11_commands')){failed=true;throw Error('E02 falha de persistência simulada');}return original.call(this,sql,args);};
  try{await assert.rejects(run('/estoque/'+mat.id+'/movimentos',body),/falha de persistência/);}finally{db.query=original;}
  money((await stock.balance(c,mat.id)).physical,before);await run('/estoque/'+mat.id+'/movimentos',body);await run('/estoque/'+mat.id+'/movimentos',body);money((await stock.balance(c,mat.id)).physical,D(before).plus(1));
 });
 await scenario('S11','Cópia independente abre comprovantes e descriptografa envelope com chave preservada',async()=>{
  const plain=crypto.randomBytes(32).toString('hex');await seed('e02_probe',{envelope:engine.encrypt(plain)});const started=Date.now(),blob=await pg.dumpDataDir('gzip'),copy=new PGlite({loadDataDir:blob});await copy.waitReady;
  try{const copyDb={async query(sql,args=[]){return copy.query(sql,args);}},restored=new Engine({pool:copyDb,key:engine.key,publicUrl:'https://erp.test.invalid'});const files=(await copy.query('SELECT id,company_id,sha256 FROM tx11_files')).rows;assert.equal(files.length,2);
   for(const row of files){const doc=await restored.download({db:copyDb,cid:Number(row.company_id)},row.id);assert.equal(crypto.createHash('sha256').update(doc.binary).digest('hex'),row.sha256);await assert.rejects(restored.download({db:copyDb,cid:Number(companies[1])},row.id),e=>e.status===404);}
   const probe=(await copy.query("SELECT data FROM tx11_records WHERE type='e02_probe'")).rows[0];assert.equal(restored.decrypt(probe.data.envelope),plain);const wrong=new Engine({pool:copyDb,key:'e02-chave-errada-nao-deve-descriptografar',publicUrl:'https://erp.test.invalid'});assert.throws(()=>wrong.decrypt(probe.data.envelope));
   assert.deepEqual((await copy.query('SELECT amount,source_type,source_id FROM tx11_bank_entries ORDER BY id')).rows,(await db.query('SELECT amount,source_type,source_id FROM tx11_bank_entries ORDER BY id')).rows);
   evidence.synthetic_restore_ms=Date.now()-started;evidence.rto_rpo='Metas serão propostas após medir restauração Docker; PGlite não representa RTO de produção';
  }finally{await copy.close();}
 });
 const final=await snapshot();money(final.cash_net,'50');money(final.payable_open,'0');money(final.receivable_open,'123');money(final.stocks[0].physical,'3');money(final.stocks[0].reserved,'0');money(final.stocks[0].available,'3');money(final.credits[0].balance,'20');assert.equal(final.bank_entries.length,8);evidence.final=final;if(process.env.TUXTECH_E03_REHEARSAL==='1')await require('./e03-recovery-helper.cjs')({pg,db,engine,users,companies});
 assert.equal((await db.query("SELECT count(*)::int n FROM tx_wa_messages WHERE direction='saida'")).rows[0].n,0);
});
