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
let unit,material,product,customer,quote,opp;
const month=()=>today().slice(0,7),get=async(route,query={},company=0)=>{const r=request(route,{}, {method:'GET',company});r.query=query;return (await engine.run(r)).data;};
const opportunity=(extra={})=>command({revision:0,title:'Recompra de cartões',customer_id:customer.id,owner_id:users[0].id,origin:'Indicação',stage:'proposta',quote_id:quote.id,next_action:'',next_date:'',...extra});
const quoteInput=()=>command({customer_id:customer.id,title:'Primeira proposta comercial',valid_until:today(),month:month(),expected_revision:0,policy_revision:0,items:[{product_id:product.id,version:1,quantity:'10'}],services:[],selling_price:'100',discount:'10',shipping_cost:'0',shipping_charge:'10',payment_terms:{kind:'entrada',method:'outro',entry_amount:'20',entry_date:today(),installments:2,first_due:today()}});
async function approve(q){await run('/orcamentos/'+q.id+'/liberar',command({revision:q.revision}));const link=await run('/orcamentos/'+q.id+'/aprovar/link',command({revision:q.revision}));return run('/orcamentos/aprovar/'+link.approvalLink.split('/').pop(),{decision:'aprovado',name:'Cliente sintético M04',email:'cliente@m04.invalid',confirmed:true});}
test('M04: propostas sem acompanhamento, funil, histórico e filtros no servidor',async()=>{
 unit=await seed('unidades',{name:'Folha',symbol:'fl',dimension:'contagem',active:true});material=await seed('insumos',{name:'Papel CRM',active:true,purchase_unit_id:unit.id,storage_unit_id:unit.id,purchase_price:'1',price_date:today()});product=await seed('produtos',{name:'Produto CRM',active:true});customer=await seed('clientes',{name:'Cliente CRM',active:true});await run('/custos/capacidade',command({revision:0,month:month(),productive_hours:'160'}));await run('/produtos/'+product.id+'/ficha',command({expected_version:0,materials:[{material_id:material.id,unit_id:unit.id,mode:'quantidade',quantity:'1',loss_percent:'0'}],operations:[],extras:[]}));
 await run('/orcamentos',quoteInput());quote=(await records('quote'))[0];assert.equal((await get('/crm/sem-acompanhamento')).props.records.total,1);
 const cmd=opportunity();await run('/crm',cmd);await run('/crm',cmd);opp=(await records('crm_opportunity'))[0];assert.equal((await records('crm_opportunity')).length,1);let page=await get('/crm',{followup:'sem_acao'});assert.equal(page.props.metrics.missing_followup,1);assert.equal(page.props.records.total,1);assert.equal(page.props.metrics.conversion,null);
 await run('/crm/'+opp.id,opportunity({revision:1,stage:'negociacao',next_action:'Confirmar prazo e quantidade',next_date:today()}));assert.equal((await get('/crm/sem-acompanhamento')).props.records.total,0);await assert.rejects(run('/crm/'+opp.id,opportunity({revision:1})),e=>e.status===409);
 await run('/crm/'+opp.id+'/nota',command({revision:2,note:'Cliente pediu prazo para decidir'}));const detail=await get('/crm/'+opp.id);assert.equal(detail.props.record.revision,3);assert(detail.props.history.some(x=>x.payload.note));assert(detail.props.events.some(x=>x.subject==='orcamento:'+quote.id));assert(detail.props.documents.some(x=>x.type==='quote'));
});
test('M04: cliente, responsável e proposta não podem atravessar empresas',async()=>{
 await assert.rejects(get('/crm/'+opp.id,{},1),e=>e.status===404);await assert.rejects(get('/crm/propostas/'+quote.id+'/recomprar',{},1),e=>e.status===404);await assert.rejects(run('/crm',opportunity({quote_id:null,owner_id:users[1].id})),e=>e.status===422);
 const otherCustomer=await seed('clientes',{name:'Outro cliente',active:true});await assert.rejects(run('/crm',opportunity({customer_id:otherCustomer.id})),e=>e.status===422);await assert.rejects(run('/crm',opportunity()),e=>e.status===409);await assert.rejects(run('/crm/'+opp.id,opportunity({revision:3,stage:'ganho'})),e=>e.status===422);
});
test('M04: confirmação gera comissão parcelada e oportunidade ganha; repetição não duplica OS',async()=>{
 await run('/comissoes/configuracao',command({revision:0,enabled:true,percentage:'10',beneficiary_id:users[0].id}));await approve(quote);const order=(await records('order'))[0],comm=(await records('commission'))[0],dues=await records('commission_due');assert(order);money(comm.base,'80');money(comm.total,'8');assert.equal(comm.beneficiary_id,users[0].id);assert.equal(dues.length,3);money(dues.reduce((v,x)=>D(v).plus(x.amount),'0'),'8');assert.deepEqual(dues.sort((a,b)=>a.sequence-b.sequence).map(x=>x.due_date),order.payment_plan.dues.map(x=>x.due_date));assert.equal((await get('/crm/'+opp.id)).props.record.stage,'ganho');const metrics=(await get('/crm')).props.metrics;assert.equal(metrics.conversion,100);
 const ctx=await context(),v=(await records('quote_version'))[0];await require('../runtime/quotes').recordDecision(ctx,await ctx.get('quote',quote.id),v,'aprovado',{observations:'Repetição sintética'});assert.equal((await records('order')).length,1);assert.equal((await records('commission')).length,1);
});
test('M04: recompra recalcula custos atuais, usa última ficha e preserva origem',async()=>{
 const old=JSON.stringify((await records('quote_version'))[0].snapshot);await (await context()).put('insumos',{...material,purchase_price:'3'},material.id);await run('/produtos/'+product.id+'/ficha',command({expected_version:1,materials:[{material_id:material.id,unit_id:unit.id,mode:'quantidade',quantity:'2',loss_percent:'0'}],operations:[],extras:[]}));const form=await get('/crm/propostas/'+quote.id+'/recomprar'),input=form.props.initial;assert.equal(input.items[0].version,2);assert.equal(input.selling_price,'');assert.equal(input.discount,'0');assert.equal(input.payment_terms,null);assert.equal(input.reprice_current,true);assert.equal(input.source_quote_id,quote.id);
 const cmd={...input,request_id:crypto.randomUUID(),reason:'Recompra conferida pelo vendedor'};await run('/orcamentos',cmd);const copy=(await records('quote'))[0],v=(await records('quote_version'))[0];assert.notEqual(copy.id,quote.id);assert.equal(copy.source_quote_id,quote.id);money(v.snapshot.cost_total,'60');assert.equal(JSON.stringify((await records('quote_version')).find(x=>Number(x.quote_id)===quote.id).snapshot),old);assert.equal((await records('order')).length,1);
});
test('M04: perda exige motivo, indicadores e paginação não truncam o conjunto',async()=>{
 await assert.rejects(run('/crm',opportunity({quote_id:null,stage:'perdido',loss_reason:''})),e=>e.status===422);
 for(let i=0;i<23;i++)await run('/crm',opportunity({quote_id:null,title:'Oportunidade '+i,stage:i===0?'perdido':'novo',loss_reason:i===0?'Preço fora do orçamento':''}));let page=await get('/crm');assert.equal(page.props.records.data.length,20);assert.equal(page.props.metrics.total,24);assert.equal(page.props.metrics.won,1);assert.equal(page.props.metrics.lost,1);assert.equal(page.props.metrics.conversion,50);assert.equal(page.props.metrics.incomplete_values,23);page=await get('/crm',{page:'2'});assert.equal(page.props.records.data.length,4);assert.equal(page.props.metrics.total,24);assert.equal((await get('/crm',{from:'2000-01-01',to:'2000-12-31'})).props.metrics.total,0);
});
test('M04: devolução reduz parcelas; cancelamento zera comissão sem alterar original',async()=>{
 const c=await context(),order=(await records('order'))[0],commission=(await records('commission'))[0];await seed('goods_return',{source_type:'order',source_id:order.id,amount:'22.50'});await require('../runtime/commissions').reconcile(c,'order',order);let dues=await records('commission_due');money(dues.reduce((v,x)=>D(v).plus(x.amount),'0'),'6');await require('../runtime/commissions').reconcile(c,'order',order);assert.equal((await records('commission_adjustment')).length,1);
 await c.put('order',{...order,status:'cancelada'},order.id);dues=await records('commission_due');money(dues.reduce((v,x)=>D(v).plus(x.amount),'0'),'0');money((await c.get('commission',commission.id)).total,'8');assert.equal((await records('commission_adjustment')).length,2);const report=await get('/comissoes');money(report.props.summary.total,'0');money(report.props.summary.original,'8');
});
test('M04: venda pronta confirma comissão uma única vez e tolera centavos em muitas parcelas',async()=>{
 const c=await context(),ready=await seed('produtos',{name:'Pronto CRM',active:true,product_kind:'revenda',stock_material_id:material.id,selling_price:'10'});const input={...quoteInput(),request_id:crypto.randomUUID(),title:'Venda pronta parcelada CRM',items:[{product_id:ready.id,quantity:'1'}],selling_price:'10',discount:'0',shipping_charge:'0',payment_terms:{kind:'parcelado',method:'outro',installments:7,first_due:today()}};await run('/orcamentos',input);const q=(await records('quote'))[0];await approve(q);const sale=(await records('sale'))[0],comm=(await records('commission')).find(x=>x.source_type==='sale'&&x.source_id===sale.id);assert(comm);money(comm.total,'1');const dues=(await records('commission_due')).filter(x=>x.commission_id===comm.id);assert.equal(dues.length,7);assert(dues.every(x=>D(x.amount).gte(0)));money(dues.reduce((v,x)=>D(v).plus(x.amount),'0'),'1');await c.put('sale',{...sale,revision:2},sale.id);assert.equal((await records('commission')).filter(x=>x.source_type==='sale'&&x.source_id===sale.id).length,1);await c.put('sale',{...sale,status:'cancelado'},sale.id);money((await records('commission_due')).filter(x=>x.commission_id===comm.id).reduce((v,x)=>D(v).plus(x.amount),'0'),'0');
});
test('M04: vendedor opera CRM, estoque não consulta; configuração de comissão é administrativa',async()=>{
 const identities=[];for(const role of ['vendas','estoque','financeiro']){const u=(await db.query('INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *',[role,role+'@m04.invalid','unused',companies[0]])).rows[0];await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[0],u.id,[role]]);identities.push(u);}
 for(const [i,u]of identities.entries()){const req=request('/crm',{}, {method:'GET'});req.session.user=u;if(i===0)assert.equal((await engine.run(req)).data.component,'crm/index');else await assert.rejects(engine.run(req),e=>e.status===403);}
 const req=request('/comissoes/configuracao',command({revision:1,enabled:true,percentage:'15',beneficiary_id:users[0].id}));req.session.user=identities[2];await assert.rejects(engine.run(req),e=>e.status===403);req.path='/comissoes';req.method='GET';assert.equal((await engine.run(req)).data.props.canWrite,false);
 const id=(await records('commission'))[0].id;await assert.rejects(get('/comissoes/'+id,{},1),e=>e.status===404);assert.equal((await get('/comissoes/'+id)).component,'commissions/show');
});
test('M04: recompra gráfica atualiza tarifa sem reutilizar aprovação da tarifa anterior',async()=>{
 await run('/orcamento-grafico/maquinas',command({revision:0,name:'Digital CRM',mode:'folha',usable_width_mm:'320',max_height_mm:'450',max_colors:4,duplex:true,rate:'0.1'}));const machine=(await records('graphic_machine'))[0],p=await seed('produtos',{name:'Cartão gráfico CRM',active:true});await run('/produtos/'+p.id+'/ficha',command({expected_version:0,materials:[{material_id:material.id,unit_id:unit.id,mode:'folha',quantity:'1',loss_percent:'0',width_mm:'90',height_mm:'50',sheet_width_mm:'210',sheet_height_mm:'297',margin_mm:'5',gap_mm:'2',rotate:true}],operations:[],extras:[]}));await run('/produtos/'+p.id+'/ficha/grafica',command({expected_version:1,machine_id:machine.id,colors_front:4,colors_back:0,bleed_mm:'3'}));await run('/produtos/'+p.id+'/ficha/aprovar-tecnica',command({expected_version:2,notes:'Aprovação sintética para teste de recompra'}));await run('/orcamentos',{...quoteInput(),request_id:crypto.randomUUID(),items:[{product_id:p.id,version:2,quantity:'100'}],selling_price:'',discount:'0',shipping_charge:'0'});const source=(await records('quote'))[0],v=(await records('quote_version'))[0];assert(v.snapshot.items[0].graphic.technical_approval);
 await run('/orcamento-grafico/maquinas/'+machine.id,command({...machine,revision:1,rate:'2'}));const initial=(await get('/crm/propostas/'+source.id+'/recomprar')).props.initial;await run('/orcamentos',{...initial,request_id:crypto.randomUUID(),reason:'Recompra com tarifa atual conferida'});const copy=(await records('quote'))[0],snapshot=(await records('quote_version'))[0].snapshot;assert(D(snapshot.cost_total).gt(v.snapshot.cost_total));assert.equal(snapshot.items[0].graphic.technical_approval,null);await assert.rejects(run('/orcamentos/'+copy.id+'/liberar',command({revision:1})),e=>e.status===409&&e.message.includes('aprovação técnica'));assert.equal((await records('quote_version')).find(x=>Number(x.quote_id)===source.id).snapshot.items[0].graphic.rate,v.snapshot.items[0].graphic.rate);
});
