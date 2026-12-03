'use strict';
const crypto=require('node:crypto');
const {Context,must,text,integer,hash}=require('./core');
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const scopes=['orders:read','quotes:write','events:write'];
async function route(c,r){if(!r.path.startsWith('/integracoes/api'))return;c.allow('administrador');if(r.path==='/integracoes/api'&&r.method==='GET')return {credentials:(await c.db.query('SELECT id,name,scopes,expires_at,revoked_at FROM tx11_api_credentials WHERE company_id=$1 ORDER BY id DESC',[c.cid])).rows};
 if(r.path==='/integracoes/api'&&r.method==='POST'){const b=r.body||{};must(Array.isArray(b.scopes)&&b.scopes.length&&b.scopes.every(x=>scopes.includes(x)),'Informe escopos válidos.','scopes');const token=crypto.randomBytes(32).toString('base64url'),days=integer(b.days??30,'days',1,90);const row=(await c.db.query("INSERT INTO tx11_api_credentials(company_id,user_id,name,token_hash,scopes,expires_at) VALUES($1,$2,$3,$4,$5,now()+($6||' days')::interval) RETURNING id,expires_at",[c.cid,c.user.id,text(b.name,'name',3,100),hash(token),JSON.stringify([...new Set(b.scopes)]),String(days)])).rows[0];await c.audit('integracao.credencial_criada','api:'+row.id,{scopes:b.scopes,days});return {credential_id:Number(row.id),token,expires_at:row.expires_at,note:'Exibido uma vez; mantenha em cofre de segredos.'};}
 const m=r.path.match(/^\/integracoes\/api\/(\d+)\/revogar$/);must(m&&r.method==='POST','Rota não encontrada.',null,404);const result=await c.db.query('UPDATE tx11_api_credentials SET revoked_at=coalesce(revoked_at,now()) WHERE company_id=$1 AND id=$2 RETURNING id',[c.cid,m[1]]);must(result.rows.length,'Credencial não encontrada.',null,404);await c.audit('integracao.credencial_revogada','api:'+m[1],{});return {revoked:true};
}
function signature(token,timestamp,command,raw){return crypto.createHmac('sha256',token).update(timestamp+'\n'+command+'\n'+raw).digest('hex');}
function verify(token,headers,raw){const timestamp=String(headers['x-event-timestamp']||''),command=String(headers['idempotency-key']||''),sent=String(headers['x-event-signature']||'');must(/^\d{10}$/.test(timestamp)&&Math.abs(Date.now()/1000-Number(timestamp))<=300,'Assinatura expirada.',null,401);const expected=signature(token,timestamp,command,raw);must(/^[a-f0-9]{64}$/.test(sent)&&crypto.timingSafeEqual(Buffer.from(expected),Buffer.from(sent)),'Assinatura inválida.',null,401);}
async function execute(engine,req){
 const token=String(req.headers.authorization||'').match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];must(token,'Credencial obrigatória.',null,401);
 await engine.rate('api:'+hash(token),60,1);
 const db=require('./observability').instrument(await engine.pool.connect(),req);try{const writing=req.method==='POST';await db.query(writing?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 const credential=(await db.query('SELECT * FROM tx11_api_credentials WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now()',[hash(token)])).rows[0];must(credential,'Credencial expirada ou revogada.',null,401);
 const user=(await db.query('SELECT * FROM tx11_users WHERE id=$1',[credential.user_id])).rows[0];must(user&&user.verified_at,'Titular indisponível.',null,403);
 const c=await new Context(engine,db,{user:{...user,active_company_id:Number(credential.company_id)}},{method:req.method}).attach();
 const allowed=scope=>must(credential.scopes.includes(scope),'Escopo insuficiente.',null,403);
 let result;
 if(req.path==='/orders'&&req.method==='GET'){allowed('orders:read');c.allow('vendas','producao');const page=integer(req.query?.page??1,'page',1,1000000);const rows=(await db.query("SELECT id,data->>'number' number,data->>'status' status,data->>'due_date' due_date FROM tx11_records WHERE company_id=$1 AND type='order' ORDER BY id DESC LIMIT 50 OFFSET $2",[c.cid,(page-1)*50])).rows;result={data:rows,page,page_size:50,has_next:rows.length===50};}
 else if(writing&&['/quotes','/events'].includes(req.path)){
 allowed(req.path==='/quotes'?'quotes:write':'events:write');c.allow('vendas');const key=text(req.headers['idempotency-key'],'idempotency-key',8,100);must(/^[A-Za-z0-9_-]+$/.test(key),'Chave de comando inválida.');
 if(req.path==='/events')verify(token,req.headers,req.rawBody||'');
 await db.query('SELECT pg_advisory_xact_lock($1)',[String(820000000+c.cid)]);
 // Recheck after the mutation lock: a completed revocation wins over queued writes.
 must((await db.query('SELECT id FROM tx11_api_credentials WHERE id=$1 AND revoked_at IS NULL AND expires_at>now()',[credential.id])).rows.length,'Credencial revogada.',null,401);
 const digest=hash(req.path+'\n'+JSON.stringify(canonical(req.body||{}))),old=(await db.query('SELECT * FROM tx11_api_commands WHERE company_id=$1 AND credential_id=$2 AND command_id=$3',[c.cid,credential.id,key])).rows[0];
 if(old){must(old.request_hash===digest,'Chave reutilizada com dados diferentes.',null,409);result=old.response;}
 else{if(req.path==='/quotes'){const b=req.body||{};must(!b.override_policy,'A API não pode substituir política de preço.','override_policy',403);result=await require('./quotes').route(c,{method:'POST',path:'/orcamentos',body:{...b,request_id:crypto.randomUUID(),expected_revision:0}});}
 else{const b=req.body||{};must(Object.keys(b).every(k=>['event_id','type','reference'].includes(k)),'Campos de evento inválidos.');const eventId=text(b.event_id,'event_id',1,100),eventType=text(b.type,'type',1,100),reference=text(b.reference,'reference',1,200),existing=(await db.query("SELECT id,data FROM tx11_records WHERE company_id=$1 AND type='integration_event' AND data->>'credential_id'=$2 AND data->>'event_id'=$3",[c.cid,String(credential.id),eventId])).rows[0];must(!existing||(existing.data.type===eventType&&existing.data.reference===reference),'Evento reutilizado com dados diferentes.',null,409);const event=existing?{...existing.data,id:Number(existing.id)}:await c.put('integration_event',{credential_id:Number(credential.id),event_id:eventId,type:eventType,reference,status:'recebido_para_revisao'});result={event_id:event.id,status:event.status,note:'Evento registrado; não cria ou altera pedidos automaticamente.'};}
 await db.query('INSERT INTO tx11_api_commands(company_id,credential_id,command_id,request_hash,response) VALUES($1,$2,$3,$4,$5)',[c.cid,credential.id,key,digest,result]);await c.audit('integracao.comando','api:'+credential.id,{path:req.path,command:key});}
 }else must(false,'Rota da API não encontrada.',null,404);
 await db.query('COMMIT');return result;
 }catch(e){await db.query('ROLLBACK');throw e}finally{db.release()}
}
module.exports={route,execute,signature,verify};
