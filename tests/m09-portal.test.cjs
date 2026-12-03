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



let customerA,customerB,orderA,orderB,accountA,accountB,visitorA={},visitorB={},artA,artB,artFile,quote;
const get=p=>run(p,{}, {method:'GET'});
async function visit(actor,path,body={},method='GET',query={}){if(!actor.session)actor.session=await engine.createSession(null,{},db);const result=await engine.run({path,method,body,query,ip:'127.0.0.1',headers:{'x-csrf-token':actor.session.csrf,origin:'https://erp.test.invalid'},session:actor.session});actor.session=result.session;return result.data;}
async function grant(account,order,extra={}){const old=(await records('portal_grant')).find(x=>x.account_id===account.id&&x.order_id===order.id);return run('/portal-clientes/permissao',command({account_id:account.id,order_id:order.id,revision:old?.revision||0,active:true,arts:true,documents:true,approve_art:true,repurchase:true,...extra}));}
async function invite(account,actor){const result=await run('/portal-clientes/convite',command({account_id:account.id,revision:account.revision})),token=result.portalLink.split('/').pop();await visit(actor,'/cliente/ativar/'+token,{password:'Portal-Synthetic-2026',password_confirmation:'Portal-Synthetic-2026'},'POST');return token;}
test('M09: provisionamento e ativação reais; sessão exclusiva do portal, sem credenciais na listagem',async()=>{
 customerA=await seed('clientes',{name:'Cliente Alpha',active:true});customerB=await seed('clientes',{name:'Cliente Beta',active:true});for(const customer of [customerA,customerB])await run('/portal-clientes/conta',command({customer_id:customer.id,email:(customer.id===customerA.id?'alpha':'beta')+'@example.invalid'}));[accountB,accountA]=await records('portal_account');const token=await invite(accountA,visitorA);await invite(accountB,visitorB);await assert.rejects(visit(visitorA,'/cliente/ativar/'+token),e=>e.status===410);const old=visitorA.session;await visit(visitorA,'/cliente/login',{company_id:companies[0],email:accountA.email,password:'Portal-Synthetic-2026'},'POST');await visit(visitorB,'/cliente/login',{company_id:companies[0],email:accountB.email,password:'Portal-Synthetic-2026'},'POST');assert.notEqual(visitorA.session.token_hash,old.token_hash);assert.equal(visitorA.session.user,null);assert.equal((await db.query('SELECT 1 FROM tx11_sessions WHERE token_hash=$1',[old.token_hash])).rowCount,0);const management=await get('/portal-clientes');assert(!JSON.stringify(management).includes('password_hash'));assert(!JSON.stringify(management).includes('$2b$'));
});
test('M09: autorização explícita por pedido; A não vê pedido, arte ou PDF de B',async()=>{
 const snapshot={items:[{product_name:'Cartões',quantity:'10',materials:[],definition:{notes:''}}],customer:{id:customerA.id,name:customerA.name},title:'Cartões Alpha',valid_until:today(),price:{selling_price:'100',discount:'0'},shipping_charge:'0',sale_total:'100'};quote=await seed('quote',{customer_id:customerA.id,number:'OR-M09',title:'Cartões Alpha',revision:1,status:'aprovado'});const v=await seed('quote_version',{quote_id:quote.id,version:1,snapshot,seller:{name:'Empresa de teste'}});orderA=await seed('order',{customer_id:customerA.id,number:'OS-ALPHA',title:'Cartões Alpha',status:'aguardando_aprovacao',art_status:'aguardando',snapshot,quote_id:quote.id});orderB=await seed('order',{customer_id:customerB.id,number:'OS-BETA',title:'Pedido Beta confidencial',status:'fila',snapshot:{items:[],customer:{id:customerB.id,name:customerB.name}}});const c=await context();artFile=await engine.file(c,{filename:'arte-alpha.pdf',content:Buffer.from('%PDF-1.4\nArte Alpha')});artA=await seed('art',{order_id:orderA.id,version:1,file_id:artFile,filename:'arte-alpha.pdf',decision:null});artB=await seed('art',{order_id:orderB.id,version:1,file_id:artFile,filename:'arte-beta.pdf',decision:null});assert.equal((await visit(visitorA,'/cliente')).props.orders.length,0);await grant(accountA,orderA);await grant(accountB,orderB);await assert.rejects(grant(accountA,orderB),e=>e.status===403);const index=await visit(visitorA,'/cliente');assert.equal(index.props.orders.length,1);assert(!JSON.stringify(index).includes('BETA'));await assert.rejects(visit(visitorA,'/cliente/pedidos/'+orderB.id),e=>e.status===404);await assert.rejects(visit(visitorA,'/cliente/pedidos/'+orderA.id+'/arte/'+artB.id+'/arquivo'),e=>e.status===404);await assert.rejects(visit(visitorA,'/cliente/pedidos/'+orderB.id+'/proposta/'+v.id+'/pdf'),e=>e.status===404);assert.equal((await visit(visitorA,'/cliente/pedidos/'+orderA.id+'/proposta/'+v.id+'/pdf')).mime,'application/pdf');
});
async function artModel(){const view=await visit(visitorA,'/cliente/pedidos/'+orderA.id);return view.props.arts[0];}
test('M09: comentário e aprovação prendem versão/arquivo; repetição não duplica',async()=>{
 const art=await artModel(),base='/cliente/pedidos/'+orderA.id+'/arte/'+art.id,model={version:art.version,file_id:art.file_id,sha256:art.sha256};const comment=command({...model,note:'Conferir o alinhamento desta versão'});await visit(visitorA,base+'/comentar',comment,'POST');await visit(visitorA,base+'/comentar',comment,'POST');assert.equal((await records('portal_comment')).length,1);await assert.rejects(visit(visitorA,base+'/decidir',command({...model,file_id:999,confirmed:true,decision:'aprovada'}),'POST'),e=>e.status===409);const approve=command({...model,confirmed:true,decision:'aprovada'});await visit(visitorA,base+'/decidir',approve,'POST');await visit(visitorA,base+'/decidir',approve,'POST');const source=await (await context()).get('art',art.id);assert.equal(source.decision,'aprovada');assert.equal(source.customer_email,accountA.email);assert((await records('audit')).some(x=>x.action==='portal.decisao'&&x.payload.sha256===art.sha256));
});
test('M09: revisão nova pede decisão própria; histórico anterior permanece',async()=>{
 await run('/os/'+orderA.id+'/fluxo/art',command({expected_version:1,file:{filename:'arte-alpha-v2.pdf',content:Buffer.from('%PDF-1.4\nNova arte')}}));const view=await visit(visitorA,'/cliente/pedidos/'+orderA.id),art=view.props.arts[0];assert.equal(art.version,2);assert.equal(art.decision,'pendente');assert.equal(view.props.arts[1].decision,'aprovada');assert.equal(view.props.comments[0].version,1);await assert.rejects(visit(visitorA,'/cliente/pedidos/'+orderA.id+'/arte/'+artA.id+'/decidir',command({version:1,file_id:artFile,sha256:view.props.arts[1].sha256,decision:'aprovada',confirmed:true}),'POST'),e=>e.status===409);
});
test('M09: recompra cria novo documento e mantém original intacto',async()=>{
 const before=await (await context()).get('order',orderA.id),body=command({notes:'Solicito 20 unidades com conferência de preço atual'});await visit(visitorA,'/cliente/pedidos/'+orderA.id+'/recomprar',body,'POST');await visit(visitorA,'/cliente/pedidos/'+orderA.id+'/recomprar',body,'POST');assert.equal((await records('repurchase_request')).length,1);assert.deepEqual(await (await context()).get('order',orderA.id),before);assert.equal((await records('quote')).length,1);assert.equal((await visit(visitorA,'/cliente')).props.repurchases.length,1);
});
test('M09: revogar permissão impede arquivos/comentários; conta revogada invalida sessão',async()=>{
 await grant(accountA,orderA,{active:false});assert.equal((await visit(visitorA,'/cliente')).props.orders.length,0);await assert.rejects(visit(visitorA,'/cliente/pedidos/'+orderA.id+'/arte/'+artA.id+'/arquivo'),e=>e.status===404);await assert.rejects(visit(visitorA,'/cliente/pedidos/'+orderA.id+'/recomprar',command({notes:'Nova tentativa'}),'POST'),e=>e.status===404);const current=await (await context()).get('portal_account',accountA.id);await run('/portal-clientes/revogar',command({account_id:accountA.id,revision:current.revision}));await assert.rejects(visit(visitorA,'/cliente'),e=>e.status===401);await assert.rejects(visit(visitorA,'/cliente/login',{company_id:companies[0],email:accountA.email,password:'Portal-Synthetic-2026'},'POST'),e=>e.status===401);
});
test('M09: revogação do link legado continua independente do login',async()=>{
 const result=await run('/os/'+orderB.id+'/portal/criar',command({days:7})),url=new URL(result.portalLink);await visit({},'/portal/pedido/'+orderB.id,{},'GET',{token:url.searchParams.get('token')});await run('/os/'+orderB.id+'/portal/revogar',command({}));await assert.rejects(visit({},'/portal/pedido/'+orderB.id,{},'GET',{token:url.searchParams.get('token')}),e=>e.status===410);assert.equal((await visit(visitorB,'/cliente')).props.orders.length,1);const req={path:'/cliente/sair',method:'POST',body:{},query:{},session:visitorB.session,headers:{'x-csrf-token':'wrong',origin:'https://erp.test.invalid'}};await assert.rejects(engine.run(req),e=>e.status===419);
});
test('M09: permissão por tipo e identidade histórica protegem arquivos das propostas',async()=>{
 const foreign=await seed('quote_version',{quote_id:quote.id,version:2,snapshot:{customer:{id:customerB.id,name:customerB.name}}});await grant(accountB,orderB,{arts:false,documents:false,repurchase:false});await assert.rejects(visit(visitorB,'/cliente/pedidos/'+orderB.id+'/arte/'+artB.id+'/arquivo'),e=>e.status===404);await assert.rejects(visit(visitorB,'/cliente/pedidos/'+orderB.id+'/recomprar',command({notes:'Pedido não permitido'}),'POST'),e=>e.status===403);const other=await seed('order',{customer_id:customerB.id,status:'fila',snapshot:{items:[]}},1);await assert.rejects(visit(visitorB,'/cliente/pedidos/'+other.id),e=>e.status===404);
 // A second authorized account of Alpha proves historical customer identity is checked independently of the quote ID.
 await run('/portal-clientes/conta',command({customer_id:customerA.id,email:'alpha-extra@example.invalid'}));const a=(await records('portal_account'))[0],v={};await invite(a,v);await visit(v,'/cliente/login',{company_id:companies[0],email:a.email,password:'Portal-Synthetic-2026'},'POST');await grant(a,orderA);const view=await visit(v,'/cliente/pedidos/'+orderA.id);assert(!view.props.versions.some(x=>x.id===foreign.id));await assert.rejects(visit(v,'/cliente/pedidos/'+orderA.id+'/proposta/'+foreign.id+'/pdf'),e=>e.status===404);
});
test('M09: sessão do cliente não dá acesso ao ERP e convite de troca invalida login anterior',async()=>{
 await assert.rejects(visit(visitorB,'/estoque'),e=>e.status===401);const a=await (await context()).get('portal_account',accountB.id),newVisitor={};await invite(a,newVisitor);await assert.rejects(visit(visitorB,'/cliente'),e=>e.status===401);await visit(newVisitor,'/cliente/login',{company_id:companies[0],email:accountB.email,password:'Portal-Synthetic-2026'},'POST');assert.equal((await visit(newVisitor,'/cliente')).props.orders.length,1);await visit(newVisitor,'/cliente/sair',{},'POST');await assert.rejects(visit(newVisitor,'/cliente'),e=>e.status===401);
});
