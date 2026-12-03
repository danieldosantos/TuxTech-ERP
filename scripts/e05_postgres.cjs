'use strict';
// Only an EMPTY dedicated homolog_e05_* database is accepted. No production fallback.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),output=path.join(root,'artifacts/E05_POSTGRES.json');
const evidence={started_at:new Date().toISOString(),state:'blocked',human_review:'pending',complete_acceptance:false,cases:[]};
let pool;
async function main(){
 if(!process.argv.includes('--confirm-empty-homologation')||!process.env.E05_DATABASE_URL){evidence.reason='Informe E05_DATABASE_URL para banco vazio homolog_e05_* e --confirm-empty-homologation.';return;}
 const url=new URL(process.env.E05_DATABASE_URL);assert(/^homolog_e05_[a-z0-9_]+$/.test(url.pathname.slice(1)),'Nome de banco de homologação obrigatório');
 const {Pool}=require('pg');pool=new Pool({connectionString:process.env.E05_DATABASE_URL,max:12,connectionTimeoutMillis:5000,statement_timeout:15000});
 const info=(await pool.query('SELECT current_database() db,version() version')).rows[0];assert(/^homolog_e05_/.test(info.db));evidence.server=info;
 assert.equal((await pool.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Use banco vazio; nenhuma tabela será apagada');
 evidence.state='running';
 const sqlDir=path.join(root,'runtime/sql');for(const file of fs.readdirSync(sqlDir).filter(x=>x.endsWith('.sql')).sort())await pool.query(fs.readFileSync(path.join(sqlDir,file),'utf8'));
 global.fetch=async()=>{throw Error('Comunicação externa proibida no E05')};
 const {Engine,Context,D,today}=require('../runtime/core');
 const engine=new Engine({pool,key:crypto.randomBytes(32).toString('hex'),publicUrl:'https://e05.invalid',mailSink:async()=>{throw Error('Envio proibido')}});
 const companies=[],users=[];for(let i=0;i<2;i++){
  companies.push((await pool.query('INSERT INTO tx11_companies(data) VALUES($1) RETURNING id',[{name:'E05 empresa '+i}])).rows[0].id);
  users.push((await pool.query('INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *',['E05 operador '+i,i+'@e05.invalid','unused',companies[i]])).rows[0]);
  await pool.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[i],users[i].id,JSON.stringify(['administrador'])]);
 }
 // Second operator is also authorized in A for concurrent requests; B remains distinct.
 await pool.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)',[companies[0],users[1].id,JSON.stringify(['administrador'])]);
 const context=async()=>new Context(engine,pool,{user:users[0]},{method:'POST'}).attach();
 const seed=async(type,data)=>(await context()).put(type,data);
 const rows=async(type)=>(await context()).list(type);
 const command=x=>({request_id:crypto.randomUUID(),reason:'E05 homologação isolada',...x});
 const run=async(route,body,operator=0,method='POST')=>engine.run({path:route,method,body,query:{},headers:{origin:'https://e05.invalid','x-csrf-token':'e05'},session:{user:{...users[operator],active_company_id:companies[0]},csrf:'e05',data:{}}});
 async function scenario(name,fn){const start=Date.now();try{const result=await fn();evidence.cases.push({name,passed:true,ms:Date.now()-start,...result});}catch(e){evidence.cases.push({name,passed:false,error_type:e.name,status:e.status||null});throw e;}}
 async function repeated(name,route,body,verify){return scenario(name,async()=>{
  const result=await Promise.all([run(route,body,0),run(route,body,1)]);assert.deepEqual(result[0].data,result[1].data);
  // Discard successful response and repeat the durable command: lost-response simulation.
  assert.deepEqual((await run(route,body,1)).data,result[0].data);
  return {request_id:body.request_id,...await verify()};
 });}
 const stock=require('../runtime/catalog-stock'),unit=await seed('unidades',{name:'Unidade',symbol:'un',dimension:'contagem',active:true});
 const material=await seed('insumos',{name:'E05 material',storage_unit_id:unit.id,minimum_stock:'0',active:true});
 await stock.movement(await context(),material,{kind:'entrada',quantity:'10',total_cost:'50',reason:'Saldo E05'});
 const order=await seed('order',{status:'em_producao',art_status:'aprovada',number:'E05-OS',snapshot:{items:[]}});
 await repeated('reserva simultânea repetida','/estoque/'+material.id+'/reservas',command({quantity:'6',reference:'E05',order_id:order.id}),async()=>{const b=await stock.balance(await context(),material.id);assert(D(b.reserved).eq(6));assert(D(b.available).eq(4));return {material_id:material.id,balance:b};});
 await repeated('consumo simultâneo repetido','/os/'+order.id+'/consumos',command({material_id:material.id,quantity:'2',kind:'consumo',production_stage:'Corte'}),async()=>{const b=await stock.balance(await context(),material.id);assert(D(b.physical).eq(8));assert.equal((await rows('consumption')).length,1);return {order_id:order.id,balance:b};});
 const customer=await seed('clientes',{name:'Cliente E05',active:true,revision:1});
 const sale=await seed('sale',{status:'confirmado',number:'E05-VD',customer_id:customer.id,amount:'100',snapshot:{sale_total:'100',customer:{id:customer.id,name:customer.name},items:[]},payment_plan:{dues:[{sequence:1,amount:'100',due_date:today()}]},finance_revision:0});
 await repeated('baixa simultânea repetida','/financeiro/recebimentos',command({source_type:'sale',source_id:sale.id,revision:0,due_sequence:1,amount:'40',paid_date:today()}),async()=>{assert.equal((await rows('finance_payment')).length,1);return {sale_id:sale.id,received:'40'};});
 const credit=await seed('financial_credit',{party_type:'clientes',party_id:customer.id,direction:'receber',amount:'20',source_type:'sale',source_id:sale.id,origin:'E05 crédito sintético'});
 const current=await (await context()).get('sale',sale.id);
 await repeated('crédito simultâneo repetido','/financeiro/acordos/sale/'+sale.id+'/usar-credito',command({revision:current.finance_revision||0,credit_id:credit.id,due_sequence:1,amount:'12'}),async()=>{const b=await require('../runtime/finance-agreements').creditBalance(await context(),credit.id);assert(D(b.balance).eq(8));assert.equal((await rows('credit_usage')).length,1);return {credit_id:credit.id,balance:b.balance};});
 await scenario('duas edições antigas conflitantes',async()=>{const bodies=[command({name:'E05 edição A',person_type:'pf',revision:1}),command({name:'E05 edição B',person_type:'pf',revision:1})];const result=await Promise.allSettled(bodies.map((b,i)=>run('/cadastros/clientes/'+customer.id,b,i,'PUT')));assert.equal(result.filter(x=>x.status==='fulfilled').length,1);assert.equal(result.find(x=>x.status==='rejected').reason.status,409);return {request_ids:bodies.map(x=>x.request_id),customer_id:customer.id,statuses:[200,409]};});
 await scenario('aprovação simultânea por outro responsável',async()=>{
 const id=(await pool.query('INSERT INTO tx11_approvals(company_id,requested_by,path,body,fingerprint,reason) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',[companies[0],users[0].id,'/e05',{},'e05','Teste E05'])).rows[0].id;
 const body=command({status:'aprovado'});const result=await Promise.all([run('/financeiro/aprovacoes/'+id,body,1),run('/financeiro/aprovacoes/'+id,body,1)]);assert.deepEqual(result[0].data,result[1].data);const row=(await pool.query('SELECT status,reviewed_by FROM tx11_approvals WHERE id=$1',[id])).rows[0];assert.equal(row.status,'aprovado');assert.equal(Number(row.reviewed_by),Number(users[1].id));return {approval_id:id,request_id:body.request_id};});
 await scenario('empresa e papel restringem identificadores',async()=>{
  const foreign={path:'/os/'+order.id,method:'GET',body:{},query:{},headers:{},session:{user:users[1],csrf:'e05',data:{}}};
  await assert.rejects(engine.run(foreign),e=>e.status===404);
  await pool.query('UPDATE tx11_memberships SET roles=$3 WHERE company_id=$1 AND user_id=$2',[companies[0],users[1].id,JSON.stringify(['estoque'])]);
  try{await assert.rejects(run('/financeiro/gestao',{},1,'GET'),e=>e.status===403);}finally{await pool.query('UPDATE tx11_memberships SET roles=$3 WHERE company_id=$1 AND user_id=$2',[companies[0],users[1].id,JSON.stringify(['administrador'])]);}
  return {order_id:order.id,other_company_status:404,stock_finance_status:403};
 });
 await scenario('sessão revogada não autentica novamente',async()=>{
  const session=await engine.createSession(users[0].id),request={headers:{cookie:'tx11_session='+session.cookie}};
  assert((await engine.session(request)).user);await pool.query('DELETE FROM tx11_sessions WHERE token_hash=$1',[session.token_hash]);assert.equal(await engine.session(request),null);return {revoked:true};
 });
 await scenario('leituras tratadas sem bloqueio de escrita',async()=>{
  let locks=0;const instrumented={...pool,connect:async()=>{const client=await pool.connect();return {query:async(sql,args)=>{if(/pg_advisory_xact_lock/i.test(String(sql)))locks++;return client.query(sql,args);},release:()=>client.release()};}};
  const reader=new Engine({pool:instrumented,key:engine.key,publicUrl:'https://e05.invalid'});
  const routes=['/estoque','/os','/financeiro/gestao'];for(const route of routes)await reader.run({path:route,method:'GET',body:{},query:{},headers:{},session:{user:users[0],csrf:'e05',data:{}}});assert.equal(locks,0);return {routes,write_locks:locks};
 });
 await scenario('reservas diferentes disputam saldo disponível',async()=>{
  const b=await stock.balance(await context(),material.id),amount=b.available;assert(D(amount).gt(0));const bodies=[command({quantity:amount,reference:'E05 disputa A'}),command({quantity:amount,reference:'E05 disputa B'})];
  const result=await Promise.allSettled(bodies.map((body,i)=>run('/estoque/'+material.id+'/reservas',body,i)));assert.equal(result.filter(x=>x.status==='fulfilled').length,1);assert.equal(result.find(x=>x.status==='rejected').reason.status,422);
  const after=await stock.balance(await context(),material.id);assert(D(after.available).eq(0));return {request_ids:bodies.map(x=>x.request_id),before:b,after};
 });
 await scenario('integração simultânea e revogação',async()=>{
 const credential=(await run('/integracoes/api',{name:'E05 API',days:1,scopes:['events:write']})).data;
 const integration=require('../runtime/integrations'),body={event_id:'e05-event',type:'pedido',reference:'e05'},rawBody=JSON.stringify(body),timestamp=String(Math.floor(Date.now()/1000)),key=crypto.randomUUID();
 const req={method:'POST',path:'/events',body,rawBody,query:{},headers:{authorization:'Bearer '+credential.token,'idempotency-key':key,'x-event-timestamp':timestamp,'x-event-signature':integration.signature(credential.token,timestamp,key,rawBody)}};
 const result=await Promise.all([integration.execute(engine,req),integration.execute(engine,req)]);assert.deepEqual(result[0],result[1]);assert.equal((await rows('integration_event')).length,1);
 await run('/integracoes/api/'+credential.credential_id+'/revogar',{});await assert.rejects(integration.execute(engine,req),e=>e.status===401);
 const second=(await run('/integracoes/api',{name:'E05 vínculo',days:1,scopes:['events:write']})).data;req.headers.authorization='Bearer '+second.token;req.headers['x-event-signature']=integration.signature(second.token,timestamp,key,rawBody);
 // Explicit membership removal must invalidate an otherwise valid credential.
 await pool.query('UPDATE tx11_memberships SET active=false WHERE company_id=$1 AND user_id=$2',[companies[0],users[0].id]);await assert.rejects(integration.execute(engine,req),e=>e.status===403);return {idempotency_key:key,event_count:1,membership_revoked:true};});
 evidence.state='technical_checks_passed';
}
main().catch(e=>{evidence.state='failed';evidence.error_type=e.name;evidence.error_code=e.code||null;evidence.error_message=String(e.message).replace(/postgres(?:ql)?:\/\/\S+/g,'[database-url]');process.exitCode=1;}).finally(async()=>{await pool?.end();evidence.finished_at=new Date().toISOString();fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(evidence,null,2)+'\n',{mode:0o600});console.log('E05 PostgreSQL: '+evidence.state);if(evidence.state==='blocked')process.exitCode=2;});
