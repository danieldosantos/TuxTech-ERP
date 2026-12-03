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

test('inventário oferece contagem, submissão e aprovação conforme estado e papel',()=>{
 const {ctx}=ui();ctx.component='stock-inventory';ctx.route='/estoque/inventarios/1';const inv={id:1,name:'Inventário',status:'aberta',revision:3,counted_by:1,lines:[{material_id:5,name:'Papel',physical:'10',counted:'8',excess_cost:'0'}]};ctx.page={session:inv,sessions:[inv],canCount:true,canApprove:false};ctx.prepareForms();assert.equal(ctx.forms.find(x=>x.key==='countInventory').model.revision,3);assert(ctx.forms.find(x=>x.key==='submitInventory'));assert(!ctx.forms.find(x=>x.key==='approveInventory'));assert(ctx.makeTables().some(x=>x.title==='Contagem e ajustes'));
 inv.status='aguardando_aprovacao';ctx.page.canApprove=true;ctx.page.canCount=false;ctx.prepareForms();assert(ctx.forms.find(x=>x.key==='approveInventory'));assert(!ctx.forms.find(x=>x.key==='countInventory'));assert(ctx.actionLinks.some(x=>x[1]==='/estoque/reposicao'));
});
test('estoque envia revisão da conversão e não oferece contagem direta',()=>{
 const {ctx}=ui();ctx.component='inventory/show';ctx.route='/estoque/1';ctx.page={canWrite:true,material:{id:1,purchase_unit_id:2,storage_unit_id:1},balance:{last_id:7},conversions:[{from_unit_id:2,to_unit_id:1,revision:4,source_quantity:'1',target_quantity:'500'}],movements:[],reservations:[],units:[]};ctx.prepareForms();const form=ctx.forms.find(x=>x.key==='conversion');assert.equal(form.transform({from_unit_id:2}).revision,4);assert(ctx.makeTables().some(x=>x.title==='Exemplos de conversão para armazenamento'));
});
