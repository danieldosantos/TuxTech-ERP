const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../runtime/whatsapp-instances.js'), 'utf8');
const must = (ok, message, field, status) => {if (!ok) throw Object.assign(new Error(message), {status});};
const exportsObject = {exports: {}};
vm.runInNewContext(source, {require: name => name === './core' ? {must, Context: class {}} : require(name),
  module: exportsObject, process, fetch, AbortSignal});
const api = exportsObject.exports;
process.env.TUXTECH_EVOLUTION_API_KEY = 'server-key';

function fixture(company = 1, shared = []) {
  const queries = [], calls = [];
  const db = {async query(sql, args = []) {
    queries.push(sql);
    if (sql.includes('pg_try_advisory_lock')) return {rows: [{locked: true}]};
    if (sql.startsWith('INSERT INTO')) {
      const row = {instance_name: args[0], company_id: args[1], evolution_token: args[2]};
      shared.push(row); return {rows: [row]};
    }
    if (sql.startsWith('UPDATE tx11_whatsapp_instances')) { shared.find(r => r.company_id === args[0] && r.instance_name === args[1]).deleted_at = new Date(); return {rows: []}; }
    if (sql.startsWith('SELECT')) return {rows: shared.filter(row => row.company_id === args[0] && (!sql.includes('deleted_at IS NULL') || !row.deleted_at) && (!sql.includes('instance_name=$2') || row.instance_name === args[1]))};
    return {rows: []};
  }, release() {}};
  const engine = {pool: {async connect() {return db;}}, encrypt: s => 'enc:' + s, decrypt: s => s.slice(4), key: 'webhook-test-key'};
  class Context {
    constructor() {this.engine = engine; this.db = db; this.cid = company; this.company = {name: 'São José & Filhos'}; this.user = {verified_at: true};}
    async attach() {} allow() {} async audit() {}
  }
  const call = async (...args) => {calls.push(args); if (args[0].includes('connectionState')) return {instance: {state: 'open'}}; return {};};
  return {engine, Context, call, shared, queries, calls};
}

test('empresa não consegue operar a instância de outra empresa', async () => {
  const f = fixture(2, [{instance_name: 'empresa1', company_id: 1}]);
  await assert.rejects(api.run(f.engine, {path: '/flowfuse/instances/connect', method: 'POST', body: {instance_name: 'empresa1'}}, {}, f), e => e.status === 404);
  assert.equal(f.calls.length, 0);
  assert(f.queries.includes('ROLLBACK'));
});

test('reserva persiste antes da chamada externa e repetição reutiliza instância', async () => {
  const f = fixture();
  const req = {path: '/flowfuse/instances/create', method: 'POST', body: {instance_name: 'nome-injetado'}};
  await assert.rejects(api.run(f.engine, req, {}, {...f, call: async () => {
    assert(f.queries.includes('COMMIT')); throw new Error('timeout');
  }}), /timeout/);
  const name = f.shared[0].instance_name;
  assert.match(name, /^sao-jose-filhos-1-[a-f0-9]{8}$/);
  await api.run(f.engine, req, {}, f);
  assert.equal(f.shared.length, 1);
  assert(f.calls[0][0].endsWith(name));
});

test('duas empresas recebem nomes e credenciais diferentes', async () => {
  const rows = [], a = fixture(1, rows), b = fixture(2, rows);
  const req = {path: '/flowfuse/instances/create', method: 'POST'};
  await api.run(a.engine, req, {}, a); await api.run(b.engine, req, {}, b);
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].instance_name, rows[1].instance_name);
  assert.notEqual(rows[0].evolution_token, rows[1].evolution_token);
});

test('criação configura webhook interno e usa token exclusivo nas operações', async () => {
  const f = fixture(), calls = [];
  const call = async (...args) => {
    calls.push(args);
    if (args[0].includes('connectionState')) return null;
    if (args[0].includes('connect/')) return {base64: 'YWJj'};
    return {};
  };
  const result = await api.run(f.engine, {path: '/flowfuse/instances/create', method: 'POST'}, {}, {...f, call});
  assert.equal(calls[1][1], 'POST'); assert.equal(calls[1][3], 'server-key');
  assert.equal(calls[1][2].webhook.url, 'http://node_red:1880/webhook/whatsapp');
  assert.deepEqual(Array.from(calls[1][2].webhook.events), ['MESSAGES_UPSERT']);
  assert.equal(calls[3][3], f.engine.decrypt(f.shared[0].evolution_token));
  assert.equal(result.qr, 'data:image/png;base64,YWJj');
  assert(!JSON.stringify(result).includes('server-key'));
});

test('instâncias existentes permanecem vinculadas, sem criar ou renomear', async () => {
  const f = fixture(1, [{instance_name: 'empresa1', company_id: 1}]);
  const result = await api.run(f.engine, {path: '/flowfuse/instances/create', method: 'POST'}, {}, f);
  assert.equal(result.instance_name, 'empresa1'); assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1][0], 'webhook/set/empresa1');
  assert.equal(f.calls[1][2].webhook.headers['x-tuxtech-webhook-key'], 'webhook-test-key');
});

test('recusa falta de permissão, método inválido e operação concorrente', async () => {
  for (const scenario of ['permission', 'method', 'lock']) {
    const f = fixture();
    if (scenario === 'permission') f.Context.prototype.allow = () => must(false, 'Sem permissão', null, 403);
    if (scenario === 'lock') {const db = await f.engine.pool.connect(); const query = db.query.bind(db);
      db.query = (sql, args) => sql.includes('pg_try_advisory_lock') ? {rows: [{locked: false}]} : query(sql, args);}
    await assert.rejects(api.run(f.engine, {path: '/flowfuse/instances/create', method: scenario === 'method' ? 'GET' : 'POST'}, {}, f));
    assert.equal(f.calls.length, 0); assert.equal(f.shared.length, 0);
  }
});

test('401/403 da Evolution não provocam adoção ou criação de instância', async () => {
  for (const status of [401, 403]) {
    const f = fixture(); let calls = 0;
    await assert.rejects(api.run(f.engine, {path: '/flowfuse/instances/create', method: 'POST'}, {}, {...f,
      call: (...args) => api.request(...args, async () => {calls++; return {status, ok: false};})}), e => e.status === 502);
    assert.equal(calls, 1);
  }
});

test('status conectado não gera QR e QR não aceita URL externa', async () => {
  const f = fixture(1, [{instance_name: 'empresa1', company_id: 1}]);
  const result = await api.run(f.engine, {path: '/flowfuse/instances/status', method: 'POST', body: {instance_name: 'empresa1'}}, {}, f);
  assert.equal(result.status, 'open'); assert.equal(result.qr, null); assert.equal(f.calls.length, 1);
  assert.equal(api.qrImage({base64: 'https://example.com/image.png'}), null);
});

test('webhook normaliza mensagens de mais de uma instância e SQL exige vínculo', () => {
  const flow = JSON.parse(fs.readFileSync(path.join(__dirname, '../02_FLOW_ERP.json'), 'utf8'));
  const normalize = new Function('msg', flow.find(n => n.id === 'b00128680df52072').func);
  for (const instance of ['empresa1', 'empresa-2-abc']) {
    const result = normalize({payload: {event: 'messages.upsert', instance, data: {key: {id: 'm1', fromMe: false, remoteJid: '5511999999999@s.whatsapp.net'}, message: {conversation: 'Oi'}}}});
    assert.equal(result[1].wa.instance, instance);
  }
  const sql = flow.find(n => n.id === '18255dc331656c8c').func;
  assert.match(sql, /FROM tx11_whatsapp_instances WHERE instance_name=\$1/);
});

 test('nome vazio ou sem caracteres compatíveis usa fallback e nomes longos são limitados', async () => {
  for (const name of ['', '公司', 'Á '.repeat(255)]) {
    const f = fixture();
    const Base = f.Context;
    f.Context = class extends Base { constructor() {super(); this.company = {name};} };
    const result = await api.run(f.engine, {path: '/flowfuse/instances/create', method: 'POST'}, {}, f);
    assert.match(result.instance_name, /^[a-z0-9-]+-1-[a-f0-9]{8}$/);
    assert(result.instance_name.length <= 91);
    if (name !== 'Á '.repeat(255)) assert(result.instance_name.startsWith('empresa-1-'));
  }
});

 test('exclusão preserva vínculo histórico, oculta conexão e permite nova criação', async () => {
  for (const response of [{status: 'SUCCESS', error: false}, null]) {
    const f = fixture(1, [{instance_name: 'antiga', company_id: 1}]);
    const req = {path: '/flowfuse/instances/delete', method: 'POST', body: {instance_name: 'antiga'}};
    const result = await api.run(f.engine, req, {}, {...f, call: async (route, method) => {
      assert.equal(route, 'instance/delete/antiga'); assert.equal(method, 'DELETE'); return response;
    }});
    assert.equal(result.deleted, true); assert(f.shared[0].deleted_at);
    const list = await api.run(f.engine, {path: '/flowfuse/instances', method: 'GET'}, {}, f);
    assert.equal(list.instances.length, 0);
    await api.run(f.engine, {path: '/flowfuse/instances/create', method: 'POST'}, {}, f);
    assert.equal(f.shared.length, 2);
  }
});
 test('exclusão bloqueia outra empresa e mantém vínculo em falha externa', async () => {
  const f = fixture(1, [{instance_name: 'antiga', company_id: 1}]);
  const req = {path: '/flowfuse/instances/delete', method: 'POST', body: {instance_name: 'antiga'}};
  await assert.rejects(api.run(f.engine, req, {}, {...f, call: async () => ({error: true})}));
  assert(!f.shared[0].deleted_at);
  const other = fixture(2, f.shared);
  await assert.rejects(api.run(other.engine, req, {}, other), e => e.status === 404);
  assert.equal(other.calls.length, 0);
});
