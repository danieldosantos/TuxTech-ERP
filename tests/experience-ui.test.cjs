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

test('datas sem horário não mudam de dia e rótulos usam linguagem de negócio',()=>{
 const {ctx}=ui();assert.equal(ctx.date('2026-10-18'),'18/10/2026');assert.equal(ctx.formatCell('2026-10-18','due_date'),'18/10/2026');assert.equal(ctx.label('instance_name'),'Conexão WhatsApp');assert.equal(ctx.formatCell('incerto','status'),'Resultado incerto');
});
test('rascunhos excluem segredos e arquivos e são separados por usuário, empresa e rota',()=>{
 const {ctx}=ui();ctx.route='/compras/nova';ctx.page={activeCompanyId:1};const draft=ctx.uxSafeDraft({model:{title:'Compra',password:'secret',proof:{data:'file'},items:[{quantity:'2'}],request_id:'command'}});assert.equal(draft.title,'Compra');assert(!('password' in draft));assert(!('proof' in draft));const key=ctx.uxDraftKey();ctx.page.activeCompanyId=2;assert.notEqual(ctx.uxDraftKey(),key);ctx.route='/settings/security';assert.equal(ctx.uxSafeDraft({model:{name:'Teste'}}),null);
});
test('confirmação permite cancelar ou aceitar e devolve foco sem executar ação por conta própria',async()=>{
 const {ctx}=ui();ctx.$nextTick=fn=>fn();let focus=0;ctx.$refs={uxDialog:{querySelector:()=>({focus(){focus++}})}};const result=ctx.uxAsk({title:'Excluir conexão',description:'Preserva histórico.'});assert(ctx.uxDialog);assert.equal(focus,1);ctx.uxCancel();assert.equal(await result,false);assert.equal(ctx.uxDialog,null);const accepted=ctx.uxAsk({title:'Confirmar',description:'Confira os dados.'});ctx.uxAccept();assert.equal(await accepted,true);
});
