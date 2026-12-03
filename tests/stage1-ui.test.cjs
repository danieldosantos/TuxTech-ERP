'use strict';
const {test} = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path'), crypto = require('node:crypto');
function ui() {
  const flow = JSON.parse(fs.readFileSync(path.join(__dirname, '../02_FLOW_ERP.json'), 'utf8'));
  const script = require('../scripts/ui_template.cjs')(flow).split('<script>')[1].split('</script>')[0];
  const state = new Map(), storage = {getItem: key => state.get(key), setItem: (key, value) => state.set(key, value), removeItem: key => state.delete(key)};
  const sandbox = {module: {exports: {}}, localStorage: storage, sessionStorage: storage, crypto: crypto.webcrypto,
    URL, URLSearchParams, structuredClone, window: {}, location: {href: 'https://erp.test.invalid', origin: 'https://erp.test.invalid'}, setInterval, clearInterval, setTimeout, clearTimeout, TextEncoder};
  vm.runInNewContext(script.replace('export default', 'module.exports ='), sandbox);
  const opts = sandbox.module.exports, ctx = {};
  Object.assign(ctx, opts.data.call(ctx));
  for (const [key, fn] of Object.entries(opts.methods)) ctx[key] = fn.bind(ctx);
  for (const [key, fn] of Object.entries(opts.computed)) Object.defineProperty(ctx, key, {get: () => fn.call(ctx)});
  ctx.sessionUser = {id: 1, name: 'Operador'};
  return {ctx, sandbox};
}
test('interface oferece vencimento, pagamento e estorno da compra com revisão e comando', () => {
  const {ctx} = ui(); ctx.route = '/compras/1'; ctx.component = 'purchasing/show';
  ctx.page = {order: {id: 1, status: 'enviado', finance_revision: 2}, items: [], events: [],
    payables: [{sequence: 1, label: 'Compra', due_date: '2026-10-17', amount: '30', balance: '20'}],
    payments: [{id: 2, due_sequence: 1, amount: '10'}], requestId: crypto.randomUUID()};
  ctx.prepareForms();
  for (const key of ['cancel', 'receive', 'purchasePayment', 'purchaseReverse2']) {
    const form = ctx.forms.find(f => f.key === key); assert(form, key); assert(form.model.request_id);
  }
  assert.equal(ctx.forms.find(f => f.key === 'purchasePayment').model.revision, 2);
  assert(ctx.makeTables().some(t => t.title === 'Contas a pagar da compra'));
});
test('interface carrega revisão cadastral e permite reconciliação explícita de envio incerto', () => {
  const {ctx} = ui(); ctx.route = '/cadastros/clientes/1/editar'; ctx.component = 'catalogs/form';
  ctx.page = {catalog: 'clientes', fields: [{key: 'name'}], record: {id: 1, name: 'Cliente', revision: 7}};
  ctx.prepareForms(); assert.equal(ctx.forms.find(f => f.key === 'catalog').model.revision, 7);
  ctx.route = '/empresa'; ctx.component = 'company'; ctx.page = {company: {}, canEdit: true, outbox: [{id: 1, status: 'incerto', summary: 'Teste'}]};
  ctx.prepareForms(); const form = ctx.forms.find(f => f.key === 'waResolve1');
  assert(form); assert.equal(form.model.confirmed, false); assert.equal(form.model.status, '');
  assert.equal(ctx.formatCell(null, 'estimated_profit'), 'Indisponível');
});
test('interface reutiliza identificador após resposta perdida e cria outro só após sucesso confirmado', async () => {
  const {ctx, sandbox} = ui(); ctx.page = {activeCompanyId: 1}; const requests = [];
  sandbox.window.fetch = async (url, options) => {requests.push(JSON.parse(options.body)); if (requests.length === 1) throw Error('Resposta perdida'); return {ok: true, json: async () => ({ok: true})};};
  const data = {conversation_id: 1, kind: 'text', text: 'Teste de rede'};
  await assert.rejects(ctx.waPost('/tuxtech/wa/send', data), /perdida/);
  await ctx.waPost('/tuxtech/wa/send', data);
  await ctx.waPost('/tuxtech/wa/send', data);
  assert.equal(requests[0].request_id, requests[1].request_id);
  assert.notEqual(requests[1].request_id, requests[2].request_id);
});
