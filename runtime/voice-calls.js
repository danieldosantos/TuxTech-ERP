'use strict';
const {must,text,integer}=require('./core');
const safe=x=>({enabled:!!x.enabled,instance_name:x.instance_name||'',has_token:!!x.token,revision:x.revision||0});
async function route(c,r){
 if(r.path==='/atendimento/chamadas/config'){
  c.allow('administrador');must(r.method==='GET','Método inválido.',null,405);const cfg=await c.setting('voice_calls',{});
  if(!cfg.enabled||!cfg.token)return {voice:{enabled:false}};
  must((await c.db.query('SELECT 1 FROM tx11_whatsapp_instances WHERE company_id=$1 AND instance_name=$2 AND deleted_at IS NULL',[c.cid,cfg.instance_name])).rows.length,'Instância de chamadas não vinculada à empresa.',null,409);
  return {voice:{enabled:true,token:c.engine.decrypt(cfg.token),instance_name:cfg.instance_name}};
 }
 if(r.path==='/empresa/chamadas'){
  c.allow('administrador');const old=await c.setting('voice_calls',{});
  if(r.method==='GET')return c.page('calls/settings',{record:safe(old)});
  must(r.method==='POST','Método inválido.',null,405);const b=r.body||{};c.revision(b,old.revision||0);
  const instance=text(b.instance_name,'instance_name',1,160);
  must((await c.db.query('SELECT 1 FROM tx11_whatsapp_instances WHERE company_id=$1 AND instance_name=$2 AND deleted_at IS NULL',[c.cid,instance])).rows.length,'Selecione uma instância WhatsApp vinculada a esta empresa.','instance_name');
  const token=b.token?c.engine.encrypt(text(b.token,'token',8,2000)):(old.instance_name===instance?old.token:null);
  must(!b.enabled||token,'Informe o token do dispositivo WavoIP.','token');
  await c.put('voice_calls',{instance_name:instance,token,enabled:b.enabled===true,revision:(old.revision||0)+1},old.id);
  await c.audit('chamadas.configuradas','empresa:'+c.cid,{enabled:b.enabled===true,instance_name:instance});return c.saved('/empresa/chamadas');
 }
 const match=r.path.match(/^\/atendimento\/chamadas\/(\d+)$/);if(!match)return;
 c.allow('vendas');must(r.method==='POST','Método inválido.',null,405);
 c.allow('administrador');const id=integer(match[1],'conversation_id',1,Number.MAX_SAFE_INTEGER),cfg=await c.setting('voice_calls',{});
 const row=(await c.db.query('SELECT c.* FROM tx_wa_conversations c JOIN tx11_whatsapp_instances i ON i.instance_name=c.instance_name WHERE c.id=$1 AND i.company_id=$2 AND i.deleted_at IS NULL',[id,c.cid])).rows[0];
 must(row,'Conversa não encontrada.',null,404);must(row.status!=='encerrada','Reabra o atendimento antes de preparar uma chamada.',null,409);
 must(cfg.enabled&&cfg.token,'O administrador precisa configurar as chamadas em Minha empresa.',null,503);
 must(row.instance_name===cfg.instance_name,'As chamadas estão configuradas para outra instância WhatsApp.',null,409);
 const number=String(row.phone||'').replace(/\D/g,'');must(/^\d{10,15}$/.test(number),'Número de telefone inválido.',null,422);
 await c.audit('chamada.discador_preparado','conversa:'+id,{number,instance_name:row.instance_name});
 return {voice:{number,token:c.engine.decrypt(cfg.token),name:row.client_name||row.display_name||number}};
}
module.exports={route,safe};
