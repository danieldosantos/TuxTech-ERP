'use strict';
const crypto = require('crypto');
const {Context, must} = require('./core');

async function request(route, method, body, token, fetcher = fetch) {
  let response;
  try {
    response = await fetcher('http://evolution_api:8080/' + route, {
      method, headers: {apikey: token, 'Content-Type': 'application/json'},
      ...(body === undefined ? {} : {body: JSON.stringify(body)}),
      signal: AbortSignal.timeout(20000)
    });
  } catch (_) {
    must(false, 'Evolution indisponível. Tente novamente; o vínculo da empresa foi preservado.', null, 502);
  }
  if (response.status === 404) return null;
  must(response.ok, 'Evolution não confirmou a operação (HTTP ' + response.status + '). Tente novamente ou confira a API.', null, 502);
  return response.json();
}

function qrImage(data) {
  const value = data?.base64 || data?.qrcode?.base64 || '';
  const raw = String(value).replace(/^data:image\/png;base64,/, '');
  return raw.length <= 1000000 && /^[A-Za-z0-9+/]+={0,2}$/.test(raw)
    ? 'data:image/png;base64,' + raw : null;
}

async function operate(c, row, action, call) {
  const name = encodeURIComponent(row.instance_name);
  const token = row.evolution_token ? c.engine.decrypt(row.evolution_token)
    : process.env.TUXTECH_EVOLUTION_API_KEY || process.env.EVOLUTION_API_KEY;
  // The Evolution auth guard rejects a not-yet-created instance token with 401.
  // Probe existence with the server key, then verify ownership with its dedicated token.
  const serverKey = process.env.TUXTECH_EVOLUTION_API_KEY || process.env.EVOLUTION_API_KEY;
  let state = await call('instance/connectionState/' + name, 'GET', undefined, serverKey);
  if (state && row.evolution_token) {
    state = await call('instance/connectionState/' + name, 'GET', undefined, token);
    must(state, 'Instância indisponível. Tente novamente.', null, 409);
  }
  if (!state) {
    must(action === 'create' && row.evolution_token,
      'Instância ausente na Evolution. Use Criar ou recuperar WhatsApp para retomar a criação.', null, 409);
    const result = await call('instance/create', 'POST', {
      instanceName: row.instance_name, token, integration: 'WHATSAPP-BAILEYS', qrcode: false,
      webhook: {enabled: true, url: 'http://node_red:1880/webhook/whatsapp',
        byEvents: false, base64: false, headers: {'x-tuxtech-webhook-key': process.env.TUXTECH_WEBHOOK_KEY || c.engine.key}, events: ['MESSAGES_UPSERT']}
    }, process.env.TUXTECH_EVOLUTION_API_KEY || process.env.EVOLUTION_API_KEY);
    must(result, 'Não foi possível criar a instância na Evolution.', null, 502);
    await c.audit('whatsapp.criada', 'empresa:' + c.cid, {instance_name: row.instance_name});
    state = {instance: {state: 'close'}};
  }
  const status = state.instance?.state || state.state || 'unknown';
  if (action === 'status') return {instance_name: row.instance_name, status, qr: null};
  // Reapply the dedicated webhook when reconnecting, including existing linked instances.
  const configured = await call('webhook/set/' + name, 'POST', {
    webhook: {enabled: true, url: 'http://node_red:1880/webhook/whatsapp',
      byEvents: false, base64: false, headers: {'x-tuxtech-webhook-key': process.env.TUXTECH_WEBHOOK_KEY || c.engine.key}, events: ['MESSAGES_UPSERT']}
  }, token);
  must(configured, 'Não foi possível configurar o recebimento de mensagens.', null, 502);
  if (status === 'open') return {instance_name: row.instance_name, status, qr: null};
  const connection = await call('instance/connect/' + name, 'GET', undefined, token);
  must(connection, 'Não foi possível conectar a instância.', null, 502);
  return {instance_name: row.instance_name, status, qr: qrImage(connection)};
}

async function run(engine, req, session, options = {}) {
  const db = await engine.pool.connect();
  const c = new (options.Context || Context)(engine, db, session, req);
  let locked = false, transaction = false, discard = false;
  try {
    await c.attach();
    c.allow('administrador');
    must(c.user.verified_at, 'Confirme seu e-mail.', null, 403);
    if (req.path === '/flowfuse/instances' && req.method === 'GET') {
      return {instances: (await db.query('SELECT instance_name,created_at,display_name,display_revision FROM tx11_whatsapp_instances WHERE company_id=$1 AND deleted_at IS NULL ORDER BY created_at,instance_name', [c.cid])).rows};
    }
    if(req.path==='/flowfuse/instances/rename'){
      must(req.method==='POST','Método inválido.',null,405);
      const name=String(req.body?.display_name||'').trim(),revision=Number(req.body?.revision);
      must(name.length>=2&&name.length<=80,'Informe nome de 2 a 80 caracteres.','display_name');
      must(Number.isSafeInteger(revision)&&revision>=0,'Informe a revisão atual da conexão.','revision');
      const result=await db.query('UPDATE tx11_whatsapp_instances SET display_name=$1,display_revision=display_revision+1 WHERE company_id=$2 AND instance_name=$3 AND deleted_at IS NULL AND display_revision=$4 RETURNING instance_name,display_name,display_revision',[name,c.cid,String(req.body?.instance_name||''),revision]);
      must(result.rows.length,'Conexão alterada, excluída ou de outra empresa. Atualize antes de renomear.',null,409);
      await c.audit('whatsapp.renomeada','empresa:'+c.cid,{instance_name:result.rows[0].instance_name,display_name:name});
      return {...result.rows[0],saved:'Nome da conexão atualizado.'};
    }
    const match = req.path.match(/^\/flowfuse\/instances\/(create|connect|status|delete)$/);
    must(match && req.method === 'POST', 'Método ou operação inválida. Crie o WhatsApp pelo painel da empresa.', null, 405);
    const action = match[1];
    must(process.env.TUXTECH_EVOLUTION_API_KEY || process.env.EVOLUTION_API_KEY,
      'Configure a chave da Evolution na instalação.', null, 503);
    // One in-flight operation per company; different companies may connect concurrently.
    const lock = await db.query('SELECT pg_try_advisory_lock($1,$2) AS locked', [81111003, c.cid]);
    must(lock.rows[0].locked, 'Já existe uma operação WhatsApp nesta empresa. Aguarde e tente novamente.', null, 409);
    locked = true;
    await db.query('BEGIN'); transaction = true;
    let row;
    if (action === 'create') {
      row = (await db.query('SELECT * FROM tx11_whatsapp_instances WHERE company_id=$1 AND deleted_at IS NULL ORDER BY created_at,instance_name LIMIT 1', [c.cid])).rows[0];
      if (!row) {
        const companyName = String(c.company?.name || '').normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '').toLowerCase()
          .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
          .slice(0, 80).replace(/-+$/g, '') || 'empresa';
        const name = companyName + '-' + c.cid + '-' + crypto.randomBytes(4).toString('hex');
        const secret = engine.encrypt(crypto.randomBytes(32).toString('hex'));
        row = (await db.query('INSERT INTO tx11_whatsapp_instances(instance_name,company_id,evolution_token) VALUES($1,$2,$3) RETURNING *', [name, c.cid, secret])).rows[0];
      }
    } else {
      row = (await db.query('SELECT * FROM tx11_whatsapp_instances WHERE company_id=$1 AND instance_name=$2 AND deleted_at IS NULL', [c.cid, String(req.body?.instance_name || '')])).rows[0];
    }
    must(row, 'Instância não encontrada nesta empresa.', null, 404);
    // Commit the reservation before remote side effects: retries retain the same identity/token.
    await db.query('COMMIT'); transaction = false;
    if (action === 'delete') {
      const call = options.call || request;
      const result = await call('instance/delete/' + encodeURIComponent(row.instance_name), 'DELETE', undefined,
        process.env.TUXTECH_EVOLUTION_API_KEY || process.env.EVOLUTION_API_KEY);
      must(result === null || (result && result.error !== true && (!result.status || result.status === 'SUCCESS')),
        'A Evolution não confirmou a exclusão. Tente novamente.', null, 502);
      // Keep the company binding for historical conversations; hide the retired connection.
      await db.query('UPDATE tx11_whatsapp_instances SET deleted_at=now(),evolution_token=NULL WHERE company_id=$1 AND instance_name=$2', [c.cid, row.instance_name]);
      await c.audit('whatsapp.excluida', 'empresa:' + c.cid, {instance_name: row.instance_name});
      return {instance_name: row.instance_name, deleted: true};
    }
    return await operate(c, row, action, options.call || request);
  } finally {
    try {
      if (transaction) await db.query('ROLLBACK');
      if (locked) await db.query('SELECT pg_advisory_unlock($1,$2)', [81111003, c.cid]);
    } catch (_) { discard = true; }
    db.release(discard);
  }
}
module.exports = {run, operate, request, qrImage};
