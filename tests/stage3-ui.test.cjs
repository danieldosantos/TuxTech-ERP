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
test('operações oferecem revisão, capacidade e inspeção; portal público não mostra navegação interna',()=>{
 const {ctx}=ui();ctx.component='segment-operations';ctx.route='/operacoes/1';ctx.page={order:{id:1,status:'em_producao'},canPlan:true,canInspect:true,operations:[{id:2,revision:3,item_index:0,item_name:'Convites',sequence:1,name:'Imprimir',state:'pendente',planned_minutes:'20',quantity:'10'}],lots:[{id:4,item_index:0,revision:0,decision:'pendente',item_name:'Convites',quantity:'4'}],resources:[{id:1,name:'Impressora'}],materials:[]};ctx.prepareForms();const schedule=ctx.forms.find(x=>x.key==='schedule2');assert.equal(schedule.model.revision,3);assert(ctx.forms.find(x=>x.key==='inspect4'));assert(ctx.makeTables().some(x=>x.title==='Lotes e inspeções'));ctx.component='segment-portal';assert.equal(ctx.publicPage,true);
});
test('entrega parcial usa campos de itens suportados e exige comprovante no recebimento',()=>{
 const {ctx}=ui();ctx.component='segment-deliveries';ctx.route='/entregas/1';ctx.page={order:{id:1,status:'em_producao'},canShip:true,items:[{item_index:0,name:'Convites',available:'4'}],deliveries:[{id:3,revision:1,status:'enviado'}]};ctx.prepareForms();assert.equal(ctx.forms.find(x=>x.key==='partialCreate').fields.find(x=>x.key==='items').type,'array');assert(ctx.forms.find(x=>x.key==='receive3').fields.some(x=>x.type==='file'));
});
test('sem linha de base não há formulário de metas; novos papéis e menus existem',()=>{
 const {ctx}=ui();ctx.component='pilot-metrics';ctx.route='/relatorios/piloto';ctx.page={canManageTeam:true,report:{from:'2026-10-01',to:'2026-10-17',metrics:[]},baselines:[],pilots:[]};ctx.prepareForms();assert(!ctx.forms.some(x=>x.key==='target'));assert(ctx.forms.some(x=>x.key==='baseline'));assert(ctx.roleNames.qualidade);assert(ctx.groups.some(x=>x.items.some(y=>y[0]==='/qualidade')));
});

test('expedição oferece volumes, ocorrência e nova tentativa com revisão atual',()=>{
 const {ctx}=ui();ctx.component='segment-deliveries';ctx.route='/entregas/1';ctx.page={order:{id:1,status:'em_producao'},canShip:true,items:[{item_index:0,name:'Convites',available:'4'}],deliveries:[{id:3,revision:2,status:'ocorrencia'},{id:4,revision:1,status:'enviado'}],incidents:[]};ctx.prepareForms();assert(ctx.forms.find(x=>x.key==='partialCreate').fields.some(x=>x.key==='volumes'));assert.equal(ctx.forms.find(x=>x.key==='retry3').model.revision,2);assert(ctx.forms.find(x=>x.key==='incident4').fields.some(x=>x.key==='kind'));assert(ctx.makeTables().some(x=>x.title==='Ocorrências de entrega'));
});
