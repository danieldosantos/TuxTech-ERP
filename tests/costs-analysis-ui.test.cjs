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

test('análise mostra fórmula e cobertura e cópia só é oferecida ao administrador',()=>{
 const {ctx}=ui();ctx.component='cost-management';ctx.route='/custos/analise';ctx.page={report:{month:'2026-10',centers:[],expenses:[]},canCopy:false};ctx.prepareForms();assert(!ctx.forms.some(x=>x.key==='copyCosts'));assert(ctx.makeTables()[0].columns.includes('coverage_note'));ctx.page.canCopy=true;ctx.prepareForms();assert.equal(ctx.forms.find(x=>x.key==='copyCosts').model.source_month,'2026-10');
});
test('promessas oferecem saldo, responsável, data e cancelamento com revisão',()=>{
 const {ctx}=ui();ctx.component='collection-followup';ctx.route='/cobrancas/acompanhamentos';ctx.page={dues:[{source_key:'sale:1',number:'VD-1',balance:'100'}],members:[{id:1,name:'Pessoa'}],promises:[{id:3,revision:4,status:'aberta'}]};ctx.prepareForms();const form=ctx.forms.find(x=>x.key==='promise');assert(form.fields.some(x=>x.key==='owner_id'));assert(form.fields.some(x=>x.key==='promised_date'));assert.equal(ctx.forms.find(x=>x.key==='cancelPromise3').model.revision,4);assert(ctx.makeTables()[0].columns.includes('current_balance'));
});
