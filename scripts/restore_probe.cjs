'use strict';
// Executado em contêiner auxiliar: sem iniciar Node-RED, workers ou transportes.
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {Engine}=require('/data/tuxtech-v11/core');
(async()=>{
 const key=process.env.TUXTECH_SESSION_SECRET||fs.readFileSync('/data/tuxtech-v11/session-secret','utf8').trim();
 const engine=new Engine({key}),pool=engine.pool;
 const digest=x=>crypto.createHash('sha256').update(x).digest('hex');
 let documents=0,bytes=0,credentials=0;const fileHash=crypto.createHash('sha256');
 try{
  // Paginação limita a memória ao ler documentos binários.
  let last=0;
  for(;;){const rows=(await pool.query('SELECT id,company_id,sha256 FROM tx11_files WHERE id>$1 ORDER BY id LIMIT 100',[last])).rows;if(!rows.length)break;
   for(const row of rows){const file=await engine.download({db:pool,cid:Number(row.company_id)},row.id);assert.equal(digest(file.binary),row.sha256,'Hash de documento divergente');fileHash.update(String(row.id)+':'+digest(file.binary)+';');documents++;bytes+=file.binary.length;last=row.id;}
  }
  // Conferir somente os campos que a aplicação efetivamente criptografa.
  const envelopes=(await pool.query("SELECT type,data FROM tx11_records WHERE type IN ('company_smtp','assistant_config','voice_calls') ORDER BY id")).rows;
  const secretHash=crypto.createHash('sha256');
  function verify(value){if(!value)return;const plain=engine.decrypt(value);assert(plain.length>0,'Credencial descriptografada vazia');secretHash.update(digest(plain));credentials++;}
  for(const row of envelopes)verify(row.data[{company_smtp:'password',assistant_config:'api_key',voice_calls:'token'}[row.type]]);
  for(const row of (await pool.query('SELECT evolution_token FROM tx11_whatsapp_instances ORDER BY id')).rows)verify(row.evolution_token);
  for(const row of (await pool.query('SELECT two_factor_secret FROM tx11_users ORDER BY id')).rows)verify(row.two_factor_secret);
  const protectedFiles=['/data/tuxtech-v11/session-secret','/data/flows_cred.json','/data/.config.runtime.json'];
  const files={};for(const file of protectedFiles)if(fs.existsSync(file))files[file]=digest(fs.readFileSync(file));
  console.log(JSON.stringify({documents,bytes,document_fingerprint:fileHash.digest('hex'),credentials_checked:credentials,credential_fingerprint:secretHash.digest('hex'),key_fingerprint:digest(key),nodered_credential_key_fingerprint:digest(process.env.NODE_RED_CREDENTIAL_SECRET||key),protected_files:files,external_calls:0,application_started:false}));
 }finally{await pool.end();}
})().catch(()=>{console.error('RESTORE_PROBE_FAILED: documento, chave ou credencial não pôde ser verificado.');process.exitCode=1;});
