'use strict';
const crypto=require('node:crypto');
const {must,hash}=require('./core');
// Retain only operational correlation data; never persist arbitrary card/customer data.
function normalize(input){
 must(input&&typeof input==='object'&&!Array.isArray(input),'Evento inválido.',null,400);
 const valid=(v,max)=>typeof v==='string'&&v.length>0&&v.length<=max;
 must(valid(input.id,200)&&valid(input.event,120),'Identificador e tipo de evento são obrigatórios.',null,400);
 const result={id:input.id,event:input.event};
 if(typeof input.dateCreated==='string')result.dateCreated=input.dateCreated.slice(0,40);
 if(typeof input.account?.id==='string')result.account={id:input.account.id.slice(0,200)};
 for(const resource of ['payment','transfer','bill','subscription','checkout','authorization']){
  const source=input[resource];if(!source||typeof source!=='object'||Array.isArray(source))continue;
  const item={};for(const key of ['id','status','externalReference','customer','subscription','installment','paymentLink','paymentDate','confirmedDate','creditDate','estimatedCreditDate','billingType'])if(typeof source[key]==='string')item[key]=source[key].slice(0,200);
  for(const key of ['value','netValue','originalValue','interestValue'])if((typeof source[key]==='string'||typeof source[key]==='number')&&/^-?\d{1,15}(\.\d{1,6})?$/.test(String(source[key])))item[key]=String(source[key]);
  result[resource]=item;
 }
 return result;
}
async function receive(engine,id,token,body){
 must(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id),'Webhook não autorizado.',null,403);
 must(typeof token==='string'&&token.length<=255,'Webhook não autorizado.',null,403);
 const db=await engine.pool.connect();
 try{
  await db.query('BEGIN');
  const connection=(await db.query('SELECT id,company_id,webhook_token_hash FROM tx11_asaas_connections WHERE webhook_id=$1 FOR SHARE',[id])).rows[0];
  must(connection&&crypto.timingSafeEqual(Buffer.from(hash(token),'hex'),Buffer.from(connection.webhook_token_hash,'hex')),'Webhook não autorizado.',null,403);
  const event=normalize(body),digest=hash(JSON.stringify(event));
  const inserted=await db.query('INSERT INTO tx11_asaas_events(company_id,connection_id,event_id,event_type,payload,payload_hash) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(connection_id,event_id) DO NOTHING RETURNING id',[connection.company_id,connection.id,event.id,event.event,event,digest]);
  if(!inserted.rows.length){const old=(await db.query('SELECT payload_hash FROM tx11_asaas_events WHERE connection_id=$1 AND event_id=$2',[connection.id,event.id])).rows[0];must(old.payload_hash===digest,'Evento reapresentado com dados diferentes.',null,409);}
  await db.query('COMMIT');return {received:true,duplicate:!inserted.rows.length,status:'received_for_review'};
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
async function readEvent(req){
 const chunks=[];let size=0;
 must(String(req.headers['content-type']||'').startsWith('application/json'),'Use application/json.',null,415);
 // Middleware normally sees a stream, but also support a parser installed before it.
 if(req.body&&typeof req.body==='object'&&!Buffer.isBuffer(req.body)){
  must(Buffer.byteLength(JSON.stringify(req.body))<=262144,'Evento excede 256 KB.',null,413);return req.body;
 }
 for await(const chunk of req){size+=chunk.length;must(size<=262144,'Evento excede 256 KB.',null,413);chunks.push(chunk);}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{must(false,'JSON inválido.',null,400);}
}
module.exports={normalize,receive,readEvent};
