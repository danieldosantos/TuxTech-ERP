'use strict';
const {must,integer}=require('./core');

async function route(c,r){
 if(!/^\/contatos(?:\/|$)/.test(r.path))return;
 c.allow('vendas');
 if(r.path==='/contatos'){
  must(r.method==='GET','Método inválido.',null,405);
  const pendingContacts=await require('./catalog-contacts').refresh(c);const search=String(r.query?.q||'').trim().slice(0,160);
  const contacts=(await c.db.query(`SELECT wc.id,wc.instance_name,wc.phone,wc.full_name,wc.email,wc.updated_at,
   conversation.id AS conversation_id,conversation.status
   FROM tx_wa_contacts wc
   JOIN tx11_whatsapp_instances wi ON wi.instance_name=wc.instance_name AND wi.company_id=$1 AND wi.deleted_at IS NULL
   LEFT JOIN LATERAL (SELECT id,status FROM tx_wa_conversations
    WHERE instance_name=wc.instance_name AND phone=wc.phone ORDER BY last_message_at DESC,id DESC LIMIT 1) conversation ON true
   WHERE $2='' OR strpos(${require('./search').sql("concat_ws(' ',wc.full_name,wc.phone,wc.email)")},$2)>0
   ORDER BY lower(COALESCE(NULLIF(wc.full_name,''),wc.phone)),wc.id`,[c.cid,require('./search').normalize(search)])).rows;
  return c.page('contacts/index',{contacts,pendingContacts:pendingContacts.filter(x=>require('./search').matches({name:x.full_name,phone:x.raw_phone,email:x.email},search)),q:search});
 }
 const match=r.path.match(/^\/contatos\/(\d+)\/conversa$/);
 must(match,'Rota não encontrada.',null,404);
 must(r.method==='POST','Método inválido.',null,405);
 const id=integer(match[1],'contact_id',1,Number.MAX_SAFE_INTEGER);
 const contact=(await c.db.query(`SELECT wc.* FROM tx_wa_contacts wc
  JOIN tx11_whatsapp_instances wi ON wi.instance_name=wc.instance_name AND wi.company_id=$1 AND wi.deleted_at IS NULL
  WHERE wc.id=$2 FOR UPDATE OF wc`,[c.cid,id])).rows[0];
 must(contact,'Contato não encontrado.',null,404);
 must(/^\d{8,15}$/.test(contact.phone),'O contato precisa de um telefone válido com DDI e DDD.','phone');
 // Reuse the saved conversation, including its history. Opening the chat sends no message.
 let conversation=(await c.db.query(`SELECT id FROM tx_wa_conversations
  WHERE instance_name=$1 AND phone=$2 ORDER BY last_message_at DESC,id DESC LIMIT 1 FOR UPDATE`,[contact.instance_name,contact.phone])).rows[0];
 if(conversation){await require('./attendance-access').check(c,conversation.id);
  conversation=(await c.db.query(`UPDATE tx_wa_conversations SET
   status=CASE WHEN status='encerrada' THEN 'aberta' ELSE status END,
   display_name=COALESCE(NULLIF($2,''),display_name) WHERE id=$1 RETURNING id`,[conversation.id,contact.full_name])).rows[0];
 }else{
  conversation=(await c.db.query(`INSERT INTO tx_wa_conversations(instance_name,remote_jid,phone,display_name)
   VALUES($1,$2,$3,$4) ON CONFLICT(instance_name,remote_jid) DO UPDATE SET
   status=CASE WHEN tx_wa_conversations.status='encerrada' THEN 'aberta' ELSE tx_wa_conversations.status END
   RETURNING id`,[contact.instance_name,contact.phone+'@s.whatsapp.net',contact.phone,contact.full_name])).rows[0];
 }
 await c.audit('whatsapp.conversa_aberta','contato:'+id,{conversation_id:conversation.id});
 await require('./attendance-access').check(c,conversation.id);
 return {conversation_id:conversation.id,redirect:'/whatsapp?conversation_id='+conversation.id};
}
module.exports={route};
