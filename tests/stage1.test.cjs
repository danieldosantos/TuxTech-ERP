'use strict';
const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const Module = require('node:module');
// Only the unused connection constructor/password implementation are substituted.
// All business code, Decimal calculations, SQL, constraints and transactions run.
const load = Module._load;
Module._load = function(name, ...rest) {
  if (name === 'pg') return {Pool: class {constructor() {throw Error('Tests must inject isolated PostgreSQL');}}};
  if (name === 'bcryptjs') return new Proxy({}, {get() {return () => {throw Error('Authentication is outside this test suite');};}});
  return load.call(this, name, ...rest);
};
const {Engine, Context, D, today} = require('../runtime/core');
Module._load = load;
const {PGlite} = require('@electric-sql/pglite');
let pg, db, engine, users, companies;
const calls = [];
before(async () => {
  pg = new PGlite(); await pg.waitReady;
  db = {async query(sql, args = []) {const result = await pg.query(sql, args); return {...result, rowCount: result.affectedRows};}, release() {}};
  for (const file of fs.readdirSync(path.join(__dirname, '../runtime/sql')).filter(x => x.endsWith('.sql')).sort()) {
    await pg.exec(fs.readFileSync(path.join(__dirname, '../runtime/sql', file), 'utf8'));
  }
  companies = [];
  for (const name of ['Empresa A', 'Empresa B']) companies.push((await db.query('INSERT INTO tx11_companies(data) VALUES($1) RETURNING id', [{name, production_days: 3}])).rows[0].id);
  users = [];
  for (let i = 0; i < 2; i++) {
    const user = (await db.query('INSERT INTO tx11_users(name,email,password_hash,verified_at,active_company_id) VALUES($1,$2,$3,now(),$4) RETURNING *', ['Operador ' + i, i + '@teste.invalid', 'not-used', companies[i]])).rows[0];
    users.push(user);
    await db.query('INSERT INTO tx11_memberships(company_id,user_id,roles) VALUES($1,$2,$3)', [companies[i], user.id, ['administrador']]);
  }
  engine = new Engine({pool: {...db, async connect() {return db;}}, key: 'stage1-test-key-do-not-use-in-production', publicUrl: 'https://erp.test.invalid'});
});
after(async () => {await pg?.close();});
function request(route, body = {}, {company = 0, method = 'POST'} = {}) {
  return {path: route, method, body, query: {}, headers: {'x-csrf-token': 'test', origin: 'https://erp.test.invalid'},
    session: {user: users[company], csrf: 'test', data: {}}};
}
const run = async (route, body, options) => (await engine.run(request(route, body, options))).data;
const command = extra => ({request_id: crypto.randomUUID(), reason: 'Conferência de regressão', ...extra});
async function context(company = 0) {return new Context(engine, db, {user: users[company]}, {method: 'POST'}).attach();}
async function seed(type, data, company = 0) {return (await context(company)).put(type, data);}
async function records(type, company = 0) {return (await context(company)).list(type);}
const money = (actual, expected) => assert(D(actual).eq(expected), `${actual} != ${expected}`);

test('compra parcial gera obrigação única, pagamento/estorno e repetição não duplicam estoque ou caixa', async () => {
  const unit = await seed('unidades', {name: 'Unidade', symbol: 'un', dimension: 'contagem', active: true});
  const supplier = await seed('fornecedores', {name: 'Fornecedor', active: true});
  const material = await seed('insumos', {name: 'Papel', active: true, minimum_stock: '0', storage_unit_id: unit.id, purchase_unit_id: unit.id, consumption_unit_id: unit.id});
  const create = command({supplier_id: supplier.id, expected_date: today(), payment_due_date: today(), freight: '10', other_costs: '0', items: [{material_id: material.id, quantity: '10', unit_price: '2'}]});
  const saved = await run('/compras', create); assert.deepEqual(await run('/compras', create), saved);
  const order = (await records('purchase')).find(x => x.supplier_id === supplier.id);
  assert.equal((await records('purchase')).length, 1);
  await run('/compras/' + order.id + '/situacao', command({action: 'confirmar'}));
  const item = (await records('purchase_item'))[0];
  const receipt = command({items: [{id: item.id, quantity: '4'}]});
  await run('/compras/' + order.id + '/recebimentos', receipt); await run('/compras/' + order.id + '/recebimentos', receipt);
  money((await require('../runtime/catalog-stock').balance(await context(), material.id)).physical, '4');
  const financial = await require('../runtime/commercial-finance').financial(await context());
  const dues = financial.dues.filter(x => x.source_type === 'purchase'); assert.equal(dues.length, 1); money(dues[0].amount, '30');
  money(require('../runtime/purchase-finance').schedule({total:'10.125000',payment_due_date:today()})[0].amount,'10.13');
  const payment = command({revision: 0, due_sequence: 1, amount: '12', paid_date: today()});
  await run('/compras/' + order.id + '/pagamentos', payment); await run('/compras/' + order.id + '/pagamentos', payment);
  assert.equal((await records('purchase_payment')).length, 1);
  money((await require('../runtime/purchase-finance').details(await context(), order))[0].balance, '18');
  const original = (await records('purchase_payment'))[0];
  await run('/compras/' + order.id + '/pagamentos', command({revision: 1, due_sequence: 1, reversal_id: original.id, amount: '12', paid_date: today()}));
  money((await require('../runtime/purchase-finance').details(await context(), order))[0].balance, '30');
  await assert.rejects(run('/compras/' + order.id + '/situacao', command({action: 'cancelar'})), /recebimento/);
  await assert.rejects(run('/compras/' + order.id + '/pagamentos', command({revision: 2, due_sequence: 1, amount: '31', paid_date: today()})), /saldo/);
  await assert.rejects(run('/compras/' + order.id, {}, {company: 1, method: 'GET'}), e => e.status === 404);
});

test('venda com entrada: OS não cancela antes do estorno e preserva consumo e histórico após cancelar', async () => {
  const order = await seed('order', {number: 'OS-TEST', title: 'Teste', status: 'em_producao', art_status: 'aprovada', customer: 'Cliente', amount: '100', finance_revision: 0,
    snapshot: {items: [], sale_total: '100', customer: {id: 1}}, payment_plan: {dues: [{sequence: 1, label: 'Entrada', amount: '20', due_date: today()}, {sequence: 2, label: 'Saldo', amount: '80', due_date: today()}]}});
  await run('/financeiro/recebimentos', command({source_type: 'order', source_id: order.id, due_sequence: 1, revision: 0, amount: '20', paid_date: today()}));
  await assert.rejects(run('/os/' + order.id + '/fluxo/cancel', command({confirmed: true})), /Estorne todos/);
  assert.equal((await (await context()).get('order', order.id)).status, 'em_producao');
  money((await require('../runtime/payment-plan').details(await context(), 'order', order))[0].paid, '20');
  const original = (await records('finance_payment'))[0];
  await run('/financeiro/recebimentos', command({source_type: 'order', source_id: order.id, due_sequence: 1, revision: 1, reversal_id: original.id, amount: '20', paid_date: today()}));
  const cancel = command({confirmed: true}); await run('/os/' + order.id + '/fluxo/cancel', cancel); await run('/os/' + order.id + '/fluxo/cancel', cancel);
  assert.equal((await (await context()).get('order', order.id)).status, 'cancelada');
  assert.equal((await records('finance_payment')).length, 2);
  money((await require('../runtime/commercial-finance').financial(await context())).received, '0');
});

test('reserva, consumo e estorno preservam saldo e bloqueiam estorno repetido e saldo de outra empresa', async () => {
  const c = await context(), stock = require('../runtime/catalog-stock');
  const unit = await seed('unidades', {name: 'Folha', symbol: 'fl', dimension: 'contagem', active: true});
  const mat = await seed('insumos', {name: 'Material teste', minimum_stock: '0', storage_unit_id: unit.id, active: true});
  await stock.movement(c, mat, {kind: 'entrada', quantity: '10', total_cost: '50', reason: 'Saldo inicial teste'});
  const order = await seed('order', {status: 'em_producao', art_status: 'aprovada', number: 'OS-CONSUMO', snapshot: {items: []}});
  await stock.reserve(c, mat, {quantity: '6', reference: 'Reserva teste'}, order.id);
  money((await stock.balance(c, mat.id)).available, '4');
  const consumption = command({material_id: mat.id, quantity: '2', kind: 'consumo', production_stage: 'Corte'});
  await run('/os/' + order.id + '/consumos', consumption); await run('/os/' + order.id + '/consumos', consumption);
  money((await stock.balance(c, mat.id)).physical, '8'); money((await stock.balance(c, mat.id)).reserved, '4');
  const row = (await records('consumption')).find(x => x.order_id === order.id);
  await run('/os/' + order.id + '/fluxo/reverse', command({consumption_id: row.id, confirmed: true}));
  money((await stock.balance(c, mat.id)).physical, '10');
  await assert.rejects(run('/os/' + order.id + '/fluxo/reverse', command({consumption_id: row.id, confirmed: true})), /já foi estornado/);
  await assert.rejects(run('/os/' + order.id + '/consumos', consumption, {company: 1}), e => e.status === 404);
});

test('dois formulários antigos não sobrescrevem cadastro; arquivar também incrementa revisão', async () => {
  const client = await seed('clientes', {name: 'Original', active: true, revision: 1});
  await run('/cadastros/clientes/' + client.id, command({name: 'Novo nome', person_type: 'pf', revision: 1}), {method: 'PUT'});
  await assert.rejects(run('/cadastros/clientes/' + client.id, command({name: 'Edição antiga', person_type: 'pf', revision: 1}), {method: 'PUT'}), e => e.status === 409);
  await run('/cadastros/clientes/' + client.id + '/status', command({active: false, revision: 2}), {method: 'PATCH'});
  assert.equal((await (await context()).get('clientes', client.id)).revision, 3);
  await assert.rejects(run('/cadastros/clientes/' + client.id + '/status', command({active: true, revision: 2}), {method: 'PATCH'}), e => e.status === 409);
});

test('relatório não publica total estimado completo quando há OS sem base de custo', async () => {
  const os = await seed('order', {number: 'OS-INCOMPLETA', title: 'Incompleta', customer: 'Cliente', status: 'fila', snapshot: {items: [], sale_total: '100', cost_total: '0', price: {fees_amount: '0'}}});
  await seed('time', {order_id: os.id, minutes: '10'});
  const report = await require('../runtime/dispatch-reports').report(await context(), {q: 'OS-INCOMPLETA'});
  assert.equal(report.totals.incomplete_count, 1); assert.equal(report.totals.modeled_cost, null); assert.equal(report.totals.estimated_profit, null);
});

test('instância excluída mantém leitura histórica, bloqueia envio/chamada/contato e permite conexão nova', async () => {
  await db.query('INSERT INTO tx11_whatsapp_instances(instance_name,company_id,deleted_at) VALUES($1,$2,now()),($3,$2,NULL)', ['old-stage1', companies[0], 'new-stage1']);
  const conv = (await db.query('INSERT INTO tx_wa_conversations(instance_name,remote_jid,phone) VALUES($1,$2,$3) RETURNING id', ['old-stage1', '5511999999999@s.whatsapp.net', '5511999999999'])).rows[0];
  const contact = (await db.query('INSERT INTO tx_wa_contacts(instance_name,phone,full_name) VALUES($1,$2,$3) RETURNING id', ['old-stage1', '5511999999999', 'Contato antigo'])).rows[0];
  assert.equal((await require('../runtime/attendance-access').check(await context(), conv.id)).instance_name, 'old-stage1');
  await assert.rejects(require('../runtime/whatsapp-media').send(await context(), {request_id: crypto.randomUUID(), conversation_id: conv.id, text: 'Não enviar', kind: 'text'}, () => {throw Error('Should never reach provider');}), /excluída/);
  await assert.rejects(run('/contatos/' + contact.id + '/conversa', command()), e => e.status === 404);
  await seed('voice_calls', {enabled: true, token: engine.encrypt('test-token'), instance_name: 'old-stage1'});
  await assert.rejects(run('/atendimento/chamadas/' + conv.id, command()), e => e.status === 404);
  await require('../runtime/whatsapp-outbox').active(await context(), 'new-stage1');
  await assert.rejects(require('../runtime/whatsapp-outbox').active(await context(1), 'new-stage1'), e => e.status === 409);
});

test('falha após envio remoto fica incerta, repetição/reload não reenviam e administrador reconcilia', async () => {
  const conv = (await db.query('INSERT INTO tx_wa_conversations(instance_name,remote_jid,phone) VALUES($1,$2,$3) RETURNING id', ['new-stage1', '5511888888888@s.whatsapp.net', '5511888888888'])).rows[0];
  const payload = {request_id: crypto.randomUUID(), conversation_id: conv.id, kind: 'text', text: 'Mensagem teste'};
  let remote = 0;
  const send = b => require('../runtime/whatsapp-media').send(contextValue, b, async () => {remote++; throw Error('Resposta perdida após aceitação remota');});
  const contextValue = await context();
  await assert.rejects(send(payload), /incerto/);
  await assert.rejects(send(payload), /incerto/);
  await assert.rejects(send({...payload, request_id: crypto.randomUUID()}), /incerta/);
  assert.equal(remote, 1);
  const row = (await db.query('SELECT * FROM tx11_wa_outbox WHERE request_id=$1', [payload.request_id])).rows[0];
  await assert.rejects(run('/atendimento/envios/' + row.id + '/reconciliar', command({status: 'confirmado_enviado', confirmed: true}), {company: 1}), e => e.status === 409);
  await run('/atendimento/envios/' + row.id + '/reconciliar', command({status: 'confirmado_enviado', confirmed: true}));
  const replay = await send(payload); assert.equal(replay.replay, true); assert.equal(remote, 1);
});

test('resposta perdida depois da persistência repete sucesso sem novo envio; colisão de comando é rejeitada', async () => {
  const conv = (await db.query('SELECT id FROM tx_wa_conversations WHERE instance_name=$1', ['new-stage1'])).rows[0];
  const payload = {request_id: crypto.randomUUID(), conversation_id: conv.id, kind: 'text', text: 'Confirmação teste'};
  let remote = 0;
  const c = await context(), transport = async () => {remote++; return {key: {id: 'remote-stage1'}};};
  await require('../runtime/whatsapp-media').send(c, payload, transport);
  await require('../runtime/whatsapp-media').send(c, payload, transport);
  assert.equal(remote, 1);
  assert.equal((await db.query('SELECT id FROM tx_wa_messages WHERE external_id=$1', ['remote-stage1'])).rows.length, 1);
  await assert.rejects(require('../runtime/whatsapp-media').send(c, {...payload, text: 'Outro texto'}, transport), /outra/);
});

test('perfil de produção recusa HTTP, segredo fraco e bypass de webhook', () => {
  const guard = require('../runtime/production-guard');
  const env = {TUXTECH_PRODUCTION: 'true', TUXTECH_PUBLIC_URL: 'https://erp.test.invalid'};
  for (const k of ['TUXTECH_PG_PASSWORD', 'TUXTECH_EDITOR_PASSWORD', 'NODE_RED_CREDENTIAL_SECRET', 'TUXTECH_SETUP_TOKEN', 'TUXTECH_EVOLUTION_API_KEY', 'TUXTECH_WEBHOOK_KEY']) env[k] = 'a'.repeat(48);
  guard.validate(env);
  assert.throws(() => guard.validate({...env, TUXTECH_PUBLIC_URL: 'http://localhost:1880'}), /HTTPS/);
  assert.throws(() => guard.validate({...env, TUXTECH_PG_PASSWORD: '12345'}), /credencial/);
  assert.throws(() => guard.validate({...env, TUXTECH_ALLOW_PRIVATE_WEBHOOK: 'true'}), /autenticação/);
});

test('compra legada sem vencimento exige conferência e não inventa atraso; alteração mantém saldo', async () => {
  const purchase = await seed('purchase', {number: 'CP-LEGADA', total: '50', status: 'enviado', supplier_name: 'Fornecedor legado'});
  const api = require('../runtime/purchase-finance');
  const before = (await api.details(await context(), purchase))[0];
  assert.equal(before.due_date, null); assert.equal(before.status, 'pendente'); assert.equal(before.needs_review, true);
  const due = command({revision: 0, payment_due_date: today()});
  await run('/compras/' + purchase.id + '/vencimento', due); await run('/compras/' + purchase.id + '/vencimento', due);
  const changed = await (await context()).get('purchase', purchase.id);
  assert.equal(changed.finance_revision, 1); assert.equal((await api.details(await context(), changed))[0].due_date, today());
  money((await api.details(await context(), changed))[0].balance, '50');
});

test('tentativa confirmada como não enviada exige novo comando explícito; sessão sem permissão não paga compra', async () => {
  const conv = (await db.query('SELECT id FROM tx_wa_conversations WHERE instance_name=$1', ['new-stage1'])).rows[0];
  const payload = {request_id: crypto.randomUUID(), conversation_id: conv.id, kind: 'text', text: 'Reconciliação negativa teste'};
  const c = await context();
  await assert.rejects(require('../runtime/whatsapp-media').send(c, payload, async () => {throw Error('timeout');}), /incerto/);
  const row = (await db.query('SELECT id FROM tx11_wa_outbox WHERE request_id=$1', [payload.request_id])).rows[0];
  await run('/atendimento/envios/' + row.id + '/reconciliar', command({status: 'confirmado_nao_enviado', confirmed: true}));
  let count = 0; const call = async () => {count++; return {key: {id: 'reconciled-new-attempt'}};};
  await assert.rejects(require('../runtime/whatsapp-media').send(c, payload, call), e => !!e.errors?.new_request_id);
  await require('../runtime/whatsapp-media').send(c, {...payload, request_id: crypto.randomUUID()}, call);
  assert.equal(count, 1);
  const purchasing = await seed('purchase', {number: 'CP-RESTRITA', total: '10', status: 'enviado', payment_due_date: today()});
  await db.query('UPDATE tx11_memberships SET roles=$1 WHERE company_id=$2 AND user_id=$3', [['producao'], companies[0], users[0].id]);
  try {await assert.rejects(run('/compras/' + purchasing.id + '/pagamentos', command({revision: 0, due_sequence: 1, amount: '10', paid_date: today()})), e => e.status === 403);}
  finally {await db.query('UPDATE tx11_memberships SET roles=$1 WHERE company_id=$2 AND user_id=$3', [['administrador'], companies[0], users[0].id]);}
});

test('webhook exige segredo também em IP privado e não confia em X-Forwarded-For', () => {
  const api = require('../runtime/webhook-auth'), secret = 'stage1-webhook-secret';
  const req = {socket: {remoteAddress: '172.20.0.3'}, headers: {}};
  assert.equal(api.authorized(req, secret), false);
  assert.equal(api.authorized({...req, headers: {'x-tuxtech-webhook-key': secret}}, secret), true);
  assert.equal(api.authorized({...req, headers: {'x-tuxtech-webhook-key': 'wrong', 'x-forwarded-for': '127.0.0.1'}}, secret), false);
  assert.equal(api.authorized(req, ''), false);
});
