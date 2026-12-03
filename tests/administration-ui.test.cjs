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

test('auditoria oferece exportação e tabelas paginadas; menus de administração existem',()=>{
 const {ctx}=ui();ctx.component='administration-audit';ctx.route='/administracao/auditoria';ctx.page={events:{data:[],total:0},filters:{action:'teste'}};assert(ctx.makeTables()[0].columns.includes('payload'));assert(ctx.actionLinks.some(x=>x[1].includes('/administracao/auditoria/exportar?action=teste')));assert(ctx.groups.some(g=>g.items.some(x=>x[0]==='/administracao/auditoria'&&x[2]==='admin')));
});
test('revogação depende de confirmação e respostas rápidas dependem do administrador',()=>{
 const {ctx}=ui();ctx.component='security-sessions';ctx.route='/seguranca/sessoes';ctx.page={sessions:[],requiresPasswordConfirmation:true};ctx.prepareForms();assert(!ctx.forms.some(x=>x.key==='revokeSessions'));ctx.page.requiresPasswordConfirmation=false;ctx.prepareForms();assert(ctx.forms.some(x=>x.key==='revokeSessions'));ctx.component='quick-replies';ctx.route='/atendimento/respostas';ctx.page={replies:[{id:1,title:'Olá',revision:4}],queues:['Produção'],canManage:false};ctx.prepareForms();assert(!ctx.forms.some(x=>x.key==='newReply'));ctx.page.canManage=true;ctx.prepareForms();assert(ctx.forms.some(x=>x.key==='newReply'));assert.equal(ctx.forms.find(x=>x.key==='reply1').model.revision,4);
});
