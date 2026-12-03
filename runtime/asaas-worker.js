'use strict';
const crypto=require('node:crypto');
const {commercialInfo}=require('./asaas-client');
async function transaction(engine,fn){const db=await engine.pool.connect();try{await db.query('BEGIN');const result=await fn(db);await db.query('COMMIT');return result;}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}}
async function processOne(engine){
 if(process.env.TUXTECH_ASAAS_WORKER_ENABLED==='false')return {disabled:true};
 const token=crypto.randomUUID();
 const job=await transaction(engine,async db=>{
  await db.query("UPDATE tx11_asaas_jobs SET status='failed',result_code='NETWORK_UNAVAILABLE',run_token=NULL,lease_until=NULL,updated_at=now() WHERE status='running' AND lease_until<now() AND attempts>=3");
  await db.query(`UPDATE tx11_asaas_jobs j SET status='cancelled',run_token=NULL,lease_until=NULL,updated_at=now()
   WHERE j.status IN ('pending','running') AND NOT EXISTS (
    SELECT 1 FROM tx11_asaas_connections c JOIN tx11_memberships m ON m.company_id=c.company_id AND m.user_id=j.requested_by AND m.active
    JOIN tx11_users u ON u.id=m.user_id AND u.verified_at IS NOT NULL
    WHERE c.id=j.connection_id AND c.company_id=j.company_id AND c.revision=j.credential_revision AND c.status<>'paused' AND m.roles @> '["administrador"]'::jsonb)`);
  // Only a bounded GET is retried. Future external mutations must never use this policy.
  const row=(await db.query(`SELECT j.id FROM tx11_asaas_jobs j
   JOIN tx11_asaas_connections c ON c.company_id=j.company_id AND c.id=j.connection_id AND c.revision=j.credential_revision
   JOIN tx11_memberships m ON m.company_id=j.company_id AND m.user_id=j.requested_by AND m.active
   JOIN tx11_users u ON u.id=m.user_id AND u.verified_at IS NOT NULL
   WHERE c.status<>'paused' AND m.roles @> '["administrador"]'::jsonb AND j.attempts<3
   AND ((j.status='pending' AND j.available_at<=now()) OR (j.status='running' AND j.lease_until<now()))
   ORDER BY j.id FOR UPDATE OF j SKIP LOCKED LIMIT 1`)).rows[0];
  if(!row)return null;
  const claimed=(await db.query("UPDATE tx11_asaas_jobs SET status='running',attempts=attempts+1,run_token=$2,lease_until=now()+interval '1 minute',updated_at=now() WHERE id=$1 RETURNING *",[row.id,token])).rows[0];
  const connection=(await db.query('SELECT * FROM tx11_asaas_connections WHERE company_id=$1 AND id=$2',[claimed.company_id,claimed.connection_id])).rows[0];
  return {...claimed,connection};
 });
 if(!job)return {processed:false};
 let info=null,code='OK',retryable=false;
 try{
  let key;try{key=engine.decrypt(job.connection.api_key_cipher);}catch{throw {code:'KEY_UNAVAILABLE'};}
  info=await commercialInfo(job.connection.environment,key,{fetchImpl:engine.options?.asaasFetch||globalThis.fetch});
  if(info.document!==job.connection.expected_document){info=null;code='IDENTITY_MISMATCH';}
 }catch(e){code=['INVALID_KEY','AUTH_REJECTED','RATE_LIMITED','PROVIDER_ERROR','NETWORK_UNAVAILABLE','INVALID_RESPONSE','RESPONSE_TOO_LARGE','KEY_UNAVAILABLE'].includes(e.code)?e.code:'PROVIDER_ERROR';retryable=e.retryable===true;}
 return transaction(engine,async db=>{
  // Rotation/pause/revocation wins over a delayed response. No network call holds this lock.
  const connection=(await db.query('SELECT id,revision,status FROM tx11_asaas_connections WHERE company_id=$1 AND id=$2 FOR UPDATE',[job.company_id,job.connection_id])).rows[0];
  const current=(await db.query("SELECT id FROM tx11_asaas_jobs WHERE id=$1 AND status='running' AND run_token=$2 FOR UPDATE",[job.id,token])).rows[0];
  if(!current)return {processed:true,discarded:true};
  const authorized=(await db.query("SELECT 1 FROM tx11_memberships m JOIN tx11_users u ON u.id=m.user_id WHERE m.company_id=$1 AND m.user_id=$2 AND m.active AND m.roles @> '[\"administrador\"]'::jsonb AND u.verified_at IS NOT NULL",[job.company_id,job.requested_by])).rows.length;
  if(!authorized||!connection||Number(connection.revision)!==Number(job.credential_revision)||connection.status==='paused'){
   await db.query("UPDATE tx11_asaas_jobs SET status='cancelled',run_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1",[job.id]);return {processed:true,discarded:true};
  }
  const retry=retryable&&job.attempts<3,status=code==='OK'?'done':retry?'pending':'failed';
  await db.query("UPDATE tx11_asaas_jobs SET status=$2,result_code=$3,run_token=NULL,lease_until=NULL,available_at=now()+($4||' seconds')::interval,updated_at=now() WHERE id=$1",[job.id,status,code,String(30*2**(job.attempts-1))]);
  await db.query("UPDATE tx11_asaas_connections SET status=$3,verified_at=CASE WHEN $3='verified' THEN now() ELSE NULL END,account_name=$4,last_error=$5,updated_at=now() WHERE company_id=$1 AND id=$2",[job.company_id,job.connection_id,code==='OK'?'verified':'error',info?.name||null,code==='OK'?null:code]);
  return {processed:true,status,code};
 });
}
module.exports={processOne};
