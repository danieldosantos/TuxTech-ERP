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
const costs=require('../runtime/purchases-costs');
let sheetUnit,areaUnit,paper,lona,card,folder,banner,machine,roll;
const month=()=>today().slice(0,7);
const graphic=extra=>command({expected_version:1,machine_id:machine.id,bleed_mm:'3',colors_front:4,colors_back:4,setup_sheets:2,finishing_basis:'perimetro',finishing_rate:'0.5',...extra});
async function recipe(product,material,unit,dimensions){await run('/produtos/'+product.id+'/ficha',command({expected_version:0,materials:[{material_id:material.id,unit_id:unit.id,mode:unit.dimension==='area'?'area':'folha',quantity:'1',loss_percent:'0',rotate:true,margin_mm:'5',gap_mm:'2',...dimensions}],operations:[],extras:[]}));}
test('M03: cartão, folder e banner com memória decimal explícita',async()=>{
 sheetUnit=await seed('unidades',{name:'Folha',symbol:'fl',dimension:'contagem',active:true});areaUnit=await seed('unidades',{name:'Metro quadrado',symbol:'m²',dimension:'area',base_factor:'1',active:true});
 paper=await seed('insumos',{name:'Papel',active:true,purchase_unit_id:sheetUnit.id,storage_unit_id:sheetUnit.id,purchase_price:'1',price_date:today()});lona=await seed('insumos',{name:'Lona',active:true,purchase_unit_id:areaUnit.id,storage_unit_id:areaUnit.id,purchase_price:'10',price_date:today()});
 card=await seed('produtos',{name:'Cartão',active:true});folder=await seed('produtos',{name:'Folder',active:true});banner=await seed('produtos',{name:'Banner',active:true});
 await run('/custos/capacidade',command({month:month(),productive_hours:'160',revision:0}));
 await run('/orcamento-grafico/maquinas',command({revision:0,name:'Digital A',mode:'folha',usable_width_mm:'320',max_height_mm:'450',max_colors:4,duplex:true,rate:'0.1',minimum_charge:'5',setup_charge:'2',price_date:today()}));machine=(await records('graphic_machine'))[0];
 await run('/orcamento-grafico/maquinas',command({revision:0,name:'Plotter',mode:'bobina',usable_width_mm:'1000',max_colors:4,rate:'2',price_date:today()}));roll=(await records('graphic_machine'))[0];
 await recipe(card,paper,sheetUnit,{width_mm:'90',height_mm:'50',sheet_width_mm:'210',sheet_height_mm:'297'});await run('/produtos/'+card.id+'/ficha/grafica',graphic());
 let e=await costs.estimate(await context(),card.id,2,'100',month());money(e.materials[0].input_quantity,'15');money(e.graphic.printing_cost,'7');money(e.graphic.finishing_cost,'14');money(e.total,'36');assert.equal(e.graphic.technical_approval,null);assert(e.graphic.formula.includes('encaixe misto'));assert.equal(e.materials[0].cost_date,today());
 await recipe(folder,paper,sheetUnit,{width_mm:'150',height_mm:'210',sheet_width_mm:'320',sheet_height_mm:'450'});await run('/produtos/'+folder.id+'/ficha/grafica',graphic({finishing_basis:'nenhum'}));e=await costs.estimate(await context(),folder.id,2,'100',month());money(e.materials[0].input_quantity,'52');money(e.graphic.billable_units,'104');money(e.total,'64.4');
 await recipe(banner,lona,areaUnit,{width_mm:'2500',height_mm:'1000'});await run('/produtos/'+banner.id+'/ficha/grafica',graphic({machine_id:roll.id,bleed_mm:'0',colors_back:0,setup_sheets:0,setup_length_m:'1',allow_seams:true,overlap_mm:'50'}));e=await costs.estimate(await context(),banner.id,2,'2',month());money(e.materials[0].input_quantity,'7');money(e.graphic.panels,'3');money(e.total,'91');
});
test('M03: incompatibilidade, custo desconhecido, limites e isolamento',async()=>{
 await assert.rejects(run('/produtos/'+banner.id+'/ficha/grafica',graphic({expected_version:2,machine_id:roll.id,colors_back:0,allow_seams:false})),e=>e.status===422);
 await assert.rejects(run('/produtos/'+card.id+'/ficha/grafica',graphic({expected_version:2,colors_front:5})),e=>e.status===422);
 await assert.rejects(run('/produtos/'+banner.id+'/ficha/grafica',graphic({expected_version:2,machine_id:roll.id,colors_back:0,allow_seams:true,overlap_mm:'1000'})),e=>e.status===422);
 await run('/orcamento-grafico/maquinas',command({...machine,id:undefined,revision:0,name:'Sem tarifa',rate:''}));const unknown=(await records('graphic_machine'))[0];
 const result=await run('/orcamento-grafico/comparar',{product_id:card.id,version:2,quantities:'1;100;501',machine_ids:[machine.id,unknown.id,roll.id],month:month()});assert.equal(result.preview.graphic_rows.length,9);assert.equal(result.preview.graphic_rows.filter(x=>x.status==='calculado').length,3);assert(result.preview.graphic_rows.filter(x=>x.status!=='calculado').every(x=>x.cost===null&&x.error));
 await assert.rejects(run('/orcamento-grafico/comparar',{product_id:card.id,version:2,quantities:'0',machine_ids:[machine.id],month:month()}),e=>e.status===422);
 await assert.rejects(run('/produtos/'+card.id+'/ficha/grafica',{}, {method:'GET',company:1}),e=>e.status===404);
 await assert.rejects(run('/orcamento-grafico/maquinas/'+machine.id,command({...machine,revision:0})),e=>e.status===409);
});
test('M03: revisão preserva tarifa anterior; comparação e aprovação identificam a versão',async()=>{
 const baseline=await costs.estimate(await context(),card.id,2,'100',month());await run('/orcamento-grafico/maquinas/'+machine.id,command({...machine,rate:'2',revision:1}));money((await costs.estimate(await context(),card.id,2,'100',month())).total,baseline.total);
 await run('/produtos/'+card.id+'/ficha/grafica',graphic({expected_version:2}));const changed=await costs.estimate(await context(),card.id,3,'100',month());assert(D(changed.total).gt(baseline.total));
 const diff=await run('/produtos/'+card.id+'/ficha/comparar',command({from_version:2,to_version:3}));assert(diff.preview.graphic_diff.some(x=>x.field==='graphic.machine.rate'));
 const approval=command({expected_version:3,notes:'Conferência sintética do teste, sem homologação humana'});await run('/produtos/'+card.id+'/ficha/aprovar-tecnica',approval);await run('/produtos/'+card.id+'/ficha/aprovar-tecnica',approval);assert.equal((await records('technical_approval')).length,1);
 const approved=await costs.estimate(await context(),card.id,3,'100',month());assert.equal(approved.graphic.technical_approval.approved_by,users[0].id);assert.equal(approved.graphic.technical_approval.version,3);assert.equal((await costs.estimate(await context(),card.id,2,'100',month())).graphic.technical_approval,null);
});
test('M03: proposta, parcelas e projeção pública preservam o valor aprovado',async()=>{
 const customer=await seed('clientes',{name:'Cliente gráfico',active:true});const input=command({customer_id:customer.id,title:'Cartão gráfico de teste',valid_until:today(),month:month(),policy_revision:0,expected_revision:0,items:[{product_id:card.id,version:2,quantity:'101'}],services:[],discount:'0',shipping_cost:'0',shipping_charge:'0',payment_terms:{kind:'parcelado',method:'outro',first_due:today(),installments:3}});
 await run('/orcamentos',input);const q=(await records('quote'))[0];await assert.rejects(run('/orcamentos/'+q.id+'/liberar',command({revision:1})),e=>e.status===409&&e.message.includes('aprovação técnica'));
 await run('/orcamentos/'+q.id+'/revisoes',{...input,request_id:crypto.randomUUID(),expected_revision:1,items:[{product_id:card.id,version:3,quantity:'101'}]});let v=(await records('quote_version'))[0];const original=JSON.stringify(v.snapshot);money(v.snapshot.payment_plan.dues.reduce((a,x)=>D(a).plus(x.amount),'0'),v.snapshot.sale_total);
 const publicView=require('../runtime/quotes').commercial({...q,title:input.title},v,{name:'Empresa teste'});money(publicView.total,v.snapshot.sale_total);assert(publicView.items[0].specification.includes('90 × 50'));assert(!JSON.stringify(publicView).includes('printing_cost'));assert(!JSON.stringify(publicView).includes('machine_revision'));
 await run('/orcamentos/'+q.id+'/liberar',command({revision:2}));await run('/produtos/'+card.id+'/ficha/grafica',graphic({expected_version:3,bleed_mm:'4'}));v=(await records('quote_version'))[0];assert.equal(JSON.stringify(v.snapshot),original);money((await costs.estimate(await context(),card.id,2,'100',month())).total,'36');
});
test('M03: PDF real contém especificação e valor público, sem memória interna',async()=>{
 const quote=(await records('quote'))[0],v=(await records('quote_version'))[0],projection=require('../runtime/quotes').commercial(quote,v,{name:'Empresa de teste M03'});const pdf=await require('../runtime/proposal-pdf')(projection);assert.equal(pdf.binary.subarray(0,5).toString(),'%PDF-');assert(pdf.binary.length>1000);assert.equal(pdf.mime,'application/pdf');
 // PDFKit sem compressão permite conferir o texto realmente escrito pelo renderizador.
 const Original=require('pdfkit'),texts=[];class Document extends Original{constructor(options){super({...options,compress:false});}text(value,...args){if(typeof value==='string')texts.push(value);return super.text(value,...args);}}
 const old=Module._load;Module._load=function(name,...args){return name==='pdfkit'?Document:old.call(this,name,...args);};try{const rendered=await require('../runtime/proposal-pdf')(projection);assert(rendered.binary.length>1000);}finally{Module._load=old;}
 assert(texts.includes(projection.items[0].specification));assert(texts.includes('Total contratado: '+Number(projection.total).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})));for(const due of projection.payment_plan.dues)assert(texts.some(t=>t.includes(due.label)&&t.includes(Number(due.amount).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}))));assert(!texts.some(t=>/Tarifa versionada|Custo de impressão|Acabamento gráfico/.test(t)));
});
test('M03: limites de sangria, perda e troca de cor cobram unidades inteiras',async()=>{
 const c=await context(),old=(await c.list('recipe',x=>x.product_id===card.id&&x.version===2))[0];const virtual=Object.create(c);virtual.list=async(type,predicate=()=>true)=>type==='recipe'?[{...old,definition:{...old.definition,materials:old.definition.materials.map(x=>({...x,loss_percent:'10'}))}}].filter(predicate):c.list(type,predicate);
 const e=await costs.estimate(virtual,card.id,2,'101',month());money(e.materials[0].layout.rounded_pieces,'112');money(e.materials[0].layout.production_sheets,'14');money(e.materials[0].input_quantity,'16');
 const graphicModule=require('../runtime/graphic-costs');assert.throws(()=>graphicModule.prepare({...old.definition,graphic:{...old.definition.graphic,bleed_mm:'200'}}),e=>e.status===422);const colorDefinition=graphicModule.prepare({...old.definition,graphic:{...old.definition.graphic,machine:{...old.definition.graphic.machine,click_mode:'cor',minimum_charge:'0',setup_charge:'0'}}});money(graphicModule.charge(colorDefinition,e.materials,'101').billable_units,'128');
});
test('M03: vendedor consulta e simula, mas não altera tarifas nem aprova fichas',async()=>{
 const user=(await db.query('INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *',['Vendedor M03','vendas@m03.invalid','unused',companies[0]])).rows[0];await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[0],user.id,['vendas']]);
 const get=request('/orcamento-grafico',{}, {method:'GET'});get.session.user=user;assert.equal((await engine.run(get)).data.props.canWrite,false);
 for(const [route,body]of [['/orcamento-grafico/maquinas/'+machine.id,command({...machine,revision:2})],['/produtos/'+card.id+'/ficha/aprovar-tecnica',command({expected_version:4,notes:'Tentativa sem alçada de aprovação'})]]){const req=request(route,body);req.session.user=user;await assert.rejects(engine.run(req),e=>e.status===403);}
});
test('M03: aprovação pública gera OS preservada após nova ficha',async()=>{
 const q=(await records('quote'))[0],link=await run('/orcamentos/'+q.id+'/aprovar/link',command({revision:q.revision})),token=link.approvalLink.split('/').pop();await run('/orcamentos/aprovar/'+token,{decision:'aprovado',name:'Cliente sintético M03',email:'cliente@m03.invalid',confirmed:true});const order=(await records('order'))[0];assert(order);assert.equal(order.snapshot.items[0].graphic.technical_approval.version,3);money(order.snapshot.payment_plan.dues.reduce((a,x)=>D(a).plus(x.amount),'0'),order.snapshot.sale_total);const frozen=JSON.stringify(order.snapshot);
 await run('/produtos/'+card.id+'/ficha/grafica',graphic({expected_version:4,bleed_mm:'4.5'}));assert.equal(JSON.stringify((await records('order'))[0].snapshot),frozen);await assert.rejects(run('/orcamentos/aprovar/'+token,{decision:'aprovado',name:'Cliente sintético M03',email:'cliente@m03.invalid',confirmed:true}),e=>e.status===409);assert.equal((await records('order')).length,1);
});
