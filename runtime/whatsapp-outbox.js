'use strict';
const crypto = require('node:crypto');
const {must, text, choice} = require('./core');
const active = async (c, instance) => {
  const row = (await c.db.query('SELECT instance_name FROM tx11_whatsapp_instances WHERE company_id=$1 AND instance_name=$2 AND deleted_at IS NULL', [c.cid, instance])).rows[0];
  must(row, 'Conexão WhatsApp excluída ou indisponível. O histórico permanece disponível.', null, 409);
  return row;
};
async function send(c, b, deliver) {
  must(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(b.request_id || ''),
    'Atualize o atendimento para identificar o envio.', 'request_id');
  const lock = (await c.db.query('SELECT pg_try_advisory_lock($1,$2) AS locked', [81111003, c.cid])).rows[0];
  must(lock?.locked, 'Há uma operação WhatsApp em andamento. Aguarde.', null, 409);
  let attempt;
  try {
    const body = {...b}; delete body.request_id;
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify(Object.keys(body).sort().map(k => [k, body[k]]))).digest('hex');
    const old = (await c.db.query('SELECT * FROM tx11_wa_outbox WHERE company_id=$1 AND request_id=$2', [c.cid, b.request_id])).rows[0];
    if (old) {
      must(old.request_hash === fingerprint, 'Identificador já usado para outra mensagem.', 'request_id', 409);
      if(old.status==='confirmado_nao_enviado')must(false,'Tentativa reconciliada como não enviada. Clique novamente em Enviar para iniciar uma nova tentativa.', 'new_request_id',409);
      if (['enviado', 'confirmado_enviado'].includes(old.status)) return {ok: true, replay: true, attempt_id: Number(old.id)};
      must(false, 'Envio pendente ou incerto #' + old.id + '. Confira a conversa e reconcilie em Minha empresa antes de iniciar outro envio.', null, 409);
    }
    const unresolved = (await c.db.query("SELECT id FROM tx11_wa_outbox WHERE company_id=$1 AND request_hash=$2 AND status IN ('enviando','incerto') LIMIT 1", [c.cid, fingerprint])).rows[0];
    must(!unresolved, 'Já existe tentativa incerta desta mensagem. Confira o histórico de envios em Minha empresa.', null, 409);
    const conversation = (await c.db.query('SELECT instance_name FROM tx_wa_conversations WHERE id=$1', [b.conversation_id])).rows[0];
    must(conversation, 'Conversa não encontrada.', null, 404);
    await active(c, conversation.instance_name);
    // Autocommit on the dedicated middleware connection, before any external effect.
    attempt = (await c.db.query("INSERT INTO tx11_wa_outbox(company_id,request_id,request_hash,conversation_id,instance_name,status,summary,actor) VALUES($1,$2,$3,$4,$5,'enviando',$6,$7) RETURNING *",
      [c.cid, b.request_id, fingerprint, b.conversation_id, conversation.instance_name, String(b.text || b.fileName || b.kind || '').slice(0, 300), c.user.name])).rows[0];
    await deliver();
    await c.db.query("UPDATE tx11_wa_outbox SET status='enviado',updated_at=now() WHERE company_id=$1 AND id=$2", [c.cid, attempt.id]);
    return {ok: true, attempt_id: Number(attempt.id)};
  } catch (e) {
    if (attempt) {
      try { await c.db.query("UPDATE tx11_wa_outbox SET status='incerto',updated_at=now() WHERE company_id=$1 AND id=$2", [c.cid, attempt.id]); } catch (_) {}
      must(false, 'Resultado do envio incerto #' + attempt.id + '. Confira no WhatsApp antes de repetir. Reconcilie em Minha empresa.', null, 409);
    }
    throw e;
  } finally {
    try { await c.db.query('SELECT pg_advisory_unlock($1,$2)', [81111003, c.cid]); }
    catch (e) { c.db._tuxtechDiscard = true; throw e; }
  }
}
async function history(c) {
  c.allow('administrador');
  return (await c.db.query('SELECT id,conversation_id,instance_name,status,summary,actor,created_at,updated_at FROM tx11_wa_outbox WHERE company_id=$1 ORDER BY CASE WHEN status IN (\'incerto\',\'enviando\') THEN 0 ELSE 1 END,id DESC LIMIT 100', [c.cid])).rows;
}
async function route(c, r) {
  const match = r.path.match(/^\/atendimento\/envios\/(\d+)\/reconciliar$/);
  if (!match) return;
  c.allow('administrador'); must(r.method === 'POST', 'Método inválido.', null, 405);
  const b = r.body || {}, why = text(b.reason, 'reason', 5, 1000);
  must(b.confirmed === true, 'Confira o WhatsApp e confirme a reconciliação.', 'confirmed');
  const status = choice(b.status, ['confirmado_enviado', 'confirmado_nao_enviado'], 'status');
  const lock = (await c.db.query('SELECT pg_try_advisory_lock($1,$2) AS locked', [81111003, c.cid])).rows[0];
  must(lock?.locked, 'Envio ainda em andamento. Aguarde.', null, 409);
  try {
    const result = await c.db.query("UPDATE tx11_wa_outbox SET status=$3,resolution=$4,resolved_by=$5,updated_at=now() WHERE company_id=$1 AND id=$2 AND status IN ('enviando','incerto') RETURNING id", [c.cid, match[1], status, why, c.user.id]);
    must(result.rowCount, 'Tentativa não encontrada ou já reconciliada.', null, 409);
    await c.audit('whatsapp.envio_reconciliado', 'envio:' + match[1], {status}, why);
  } finally { await c.db.query('SELECT pg_advisory_unlock($1,$2)', [81111003, c.cid]); }
  return c.saved('/empresa');
}
module.exports = {send, active, history, route};
