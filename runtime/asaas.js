'use strict';
const crypto=require('node:crypto');
const {must,text,choice,integer,reason,hash}=require('./core');
const {validateKey}=require('./asaas-client');
const columns='id,environment,name,revision,status,verified_at,account_name,last_error,webhook_id,updated_at';
const messages=Object.freeze({INVALID_KEY:'A chave não corresponde ao ambiente selecionado.',AUTH_REJECTED:'Acesso recusado pelo Asaas. Confira a chave, permissões e restrições de IP.',RATE_LIMITED:'Limite do Asaas atingido. Aguarde a nova tentativa.',PROVIDER_ERROR:'O Asaas não respondeu com sucesso.',NETWORK_UNAVAILABLE:'Sem resposta do Asaas. O teste será repetido com limite de tentativas.',INVALID_RESPONSE:'Resposta inesperada do Asaas.',RESPONSE_TOO_LARGE:'Resposta do Asaas excedeu o limite.',IDENTITY_MISMATCH:'O CPF/CNPJ da conta Asaas difere do titular informado.',KEY_UNAVAILABLE:'Não foi possível abrir a credencial. Confira a chave de criptografia da instalação.'});
function webhookUrl(engine,id){return new URL('/tuxtech/webhooks/asaas/'+id,engine.publicUrl).href;}
function publicConnection(engine,row){return {...row,id:Number(row.id),revision:Number(row.revision),webhook_url:webhookUrl(engine,row.webhook_id),last_error:row.last_error?messages[row.last_error]||'Teste não concluído.':null};}
async function route(c,r){
 if(!/^\/integracoes\/asaas(?:\/|$)/.test(r.path))return;
 c.allow('administrador');
 if(r.method==='GET'){
  must(r.path==='/integracoes/asaas','Rota não encontrada.',null,404);
  const connections=(await c.db.query('SELECT '+columns+' FROM tx11_asaas_connections WHERE company_id=$1 ORDER BY environment',[c.cid])).rows.map(row=>publicConnection(c.engine,row));
  const jobs=(await c.db.query('SELECT id,connection_id,kind,status,attempts,result_code,created_at,updated_at FROM tx11_asaas_jobs WHERE company_id=$1 ORDER BY id DESC LIMIT 20',[c.cid])).rows.map(x=>({...x,result_code:x.result_code==='OK'?'Titular conferido':x.result_code?messages[x.result_code]||'Operação cancelada.':null}));
  const events=(await c.db.query('SELECT id,connection_id,event_type,status,received_at,reconciled_at FROM tx11_asaas_events WHERE company_id=$1 ORDER BY id DESC LIMIT 20',[c.cid])).rows.map(e=>({...e,status:e.reconciled_at?'reconciled':e.status}));
  return c.page('asaas/settings',{connections,jobs,events,workerEnabled:process.env.TUXTECH_ASAAS_WORKER_ENABLED!=='false',note:'Conexão por empresa e ambiente. Cobranças Pix/boleto de homologação estão em Financeiro → Asaas; produção permanece bloqueada para emissão.'});
 }
 must(r.method==='POST','Método inválido.',null,405);const b=r.body||{};must(b.request_id,'Atualize o formulário.','request_id');reason(b);
 if(r.path==='/integracoes/asaas'){
  const environment=choice(b.environment,['sandbox','production'],'environment');
  if(environment==='production')must(c.engine.publicUrl.protocol==='https:','Configure a URL pública HTTPS antes de cadastrar produção.','environment');
  const old=(await c.db.query('SELECT * FROM tx11_asaas_connections WHERE company_id=$1 AND environment=$2 FOR UPDATE',[c.cid,environment])).rows[0];
  c.revision(b,Number(old?.revision||0));
  const name=text(b.name,'name',2,120),expected=String(b.expected_document||'').replace(/[.\-/\s]/g,'');
  must(/^([0-9]{11}|[0-9]{14})$/.test(expected),'Informe CPF/CNPJ do titular da conta Asaas.','expected_document');
  if(old)must(old.expected_document===expected,'Para outro titular, mantenha o histórico e solicite uma nova conexão. Esta tela só permite rotação de chave do mesmo titular.','expected_document',409);
  let cipher=old?.api_key_cipher;
  if(b.api_key){try{validateKey(environment,b.api_key);}catch{must(false,messages.INVALID_KEY,'api_key');}cipher=c.engine.encrypt(b.api_key);}
  must(cipher,'Informe a chave da API.','api_key');
  let tokenHash=old?.webhook_token_hash;
  if(b.webhook_token){must(typeof b.webhook_token==='string'&&/^[A-Za-z0-9_-]{43,255}$/.test(b.webhook_token)&&!b.webhook_token.startsWith('$aact'),'Use um token aleatório de 43 a 255 caracteres (letras, números, _ ou -).','webhook_token');tokenHash=hash(b.webhook_token);}
  must(tokenHash,'Gere e informe um token exclusivo do webhook.','webhook_token');
  let row;
  if(old){row=(await c.db.query("UPDATE tx11_asaas_connections SET name=$3,api_key_cipher=$4,webhook_token_hash=$5,revision=revision+1,status='configured',verified_at=NULL,account_name=NULL,last_error=NULL,updated_at=now() WHERE company_id=$1 AND id=$2 RETURNING id",[c.cid,old.id,name,cipher,tokenHash])).rows[0];await c.db.query("UPDATE tx11_asaas_jobs SET status='cancelled',run_token=NULL,lease_until=NULL,updated_at=now() WHERE company_id=$1 AND connection_id=$2 AND status IN ('pending','running')",[c.cid,old.id]);}
  else row=(await c.db.query('INSERT INTO tx11_asaas_connections(company_id,environment,name,expected_document,api_key_cipher,webhook_token_hash,webhook_id,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',[c.cid,environment,name,expected,cipher,tokenHash,crypto.randomUUID(),c.user.id])).rows[0];
  await c.audit('asaas.configurada','asaas:'+row.id,{environment},b.reason);
  return {redirect:'/integracoes/asaas',saved:'Conexão salva. Configure o webhook no Asaas e solicite o teste de titular. Nenhuma cobrança foi emitida.'};
 }
 const match=r.path.match(/^\/integracoes\/asaas\/(\d+)\/(testar|pausar)$/);must(match,'Rota não encontrada.',null,404);
 const id=integer(match[1],'id',1,Number.MAX_SAFE_INTEGER),connection=(await c.db.query('SELECT * FROM tx11_asaas_connections WHERE company_id=$1 AND id=$2 FOR UPDATE',[c.cid,id])).rows[0];
 must(connection,'Conexão não encontrada.',null,404);c.revision(b,Number(connection.revision));
 if(match[2]==='pausar'){
  await c.db.query("UPDATE tx11_asaas_connections SET status='paused',revision=revision+1,verified_at=NULL,updated_at=now() WHERE company_id=$1 AND id=$2",[c.cid,id]);
  await c.db.query("UPDATE tx11_asaas_jobs SET status='cancelled',run_token=NULL,lease_until=NULL,updated_at=now() WHERE company_id=$1 AND connection_id=$2 AND status IN ('pending','running')",[c.cid,id]);
 }else{
  must(connection.status!=='paused','Salve a configuração novamente para retomar os testes.',null,409);
  await c.db.query("INSERT INTO tx11_asaas_jobs(company_id,connection_id,credential_revision,kind,requested_by) VALUES($1,$2,$3,'verify_account',$4) ON CONFLICT DO NOTHING",[c.cid,id,connection.revision,c.user.id]);
 }
 await c.audit('asaas.'+match[2],'asaas:'+id,{},b.reason);
 return {redirect:'/integracoes/asaas',saved:match[2]==='pausar'?'Conexão pausada. Eventos autenticados continuam preservados para revisão.':'Teste enfileirado. Atualize a tela em alguns segundos para conferir o resultado.'};
}
module.exports={route,messages,publicConnection};
