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
test('gestão diária gera formulários com contas, títulos, estornos e paginação',()=>{const {ctx}=ui();ctx.component='daily-finance';ctx.route='/financeiro/gestao';ctx.page={canManageTeam:true,bankAccounts:[{id:1,name:'Banco'}],financeCategories:[],report:{month:'2026-10',page:1,last_page:3,totals:{total:50},entries:[],statement:[],titles:[{source_id:1,balance:'20'}]},manualPayments:[{id:4,title_id:1,amount:'5'}]};ctx.prepareForms();for(const key of ['account','category','title','transfer','manual1','manualReverse4','close','unmatch'])assert(ctx.forms.find(f=>f.key===key),key);assert.equal(ctx.makeTables()[1].data.total,50);});
test('prévia de importação preserva dados aprovados e alçada usa novo comando',()=>{const {ctx}=ui();ctx.component='daily-import';ctx.page={importModel:{kind:'clientes',preview:false,preview_hash:'hash',csv:'name\nCliente',request_id:crypto.randomUUID(),reason:'Importar clientes'}};ctx.prepareForms();assert.equal(ctx.forms.find(x=>x.key==='importConfirm').model.preview_hash,'hash');ctx.component='finance-approvals';ctx.page={policy:{limit:0},currentUserId:1,approvals:[{id:7,status:'aprovado',requested_by:1,path:'/financeiro/recebimentos',body:{amount:'10',request_id:'old'}}]};ctx.prepareForms();const f=ctx.forms.find(x=>x.key==='execute7');assert.equal(f.model.approval_id,7);assert.notEqual(f.model.request_id,'old');});
