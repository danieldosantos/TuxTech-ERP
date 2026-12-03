'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
function menu(groups){const app={computed:{navigationGroups(){return groups;}}};vm.runInNewContext(fs.readFileSync(path.join(root,'ui/modules/navigation.js'),'utf8'),{app});return app.computed.navigationGroups();}
test('menu preserva links autorizados, sem duplicar, e organiza a jornada',()=>{
 const format=require('../scripts/ui_template.cjs')(JSON.parse(fs.readFileSync(path.join(root,'02_FLOW_ERP.json'))));
 const script=format.split('<script>')[1].split('</script>')[0];
 const sandbox={module:{exports:{}},localStorage:{getItem(){return null;}},sessionStorage:{getItem(){return null;}},window:{},URL,URLSearchParams,setTimeout,clearTimeout,setInterval,clearInterval};vm.runInNewContext(script.replace('export default','module.exports ='),sandbox);
 const options=sandbox.module.exports,ctx={},data=options.data.call(ctx),groups=data.groups,actual=menu(groups),before=groups.flatMap(g=>g.items.map(i=>i[0])),after=actual.flatMap(g=>g.items.map(i=>i[0]));
 assert.deepEqual([...after].sort(),[...new Set(before)].sort());assert.equal(after.length,new Set(after).size);
 assert.deepEqual(Array.from(actual,g=>g.title),['Visão geral','Comercial','Produção e entregas','Estoque e compras','Financeiro','Atendimento','Relatórios e indicadores','Administração']);
 const commercial=actual.find(g=>g.title==='Comercial').items.map(i=>i[0]);assert(commercial.indexOf('/orcamentos')<commercial.indexOf('/vendas'));assert(actual.find(g=>g.title==='Atendimento').items.some(i=>i[0]==='/whatsapp'));
});
test('menu não adiciona links fora das permissões nem grupos vazios',()=>{const item=['/os','Ordens de serviço','production'];const result=menu([{title:'Antigo',items:[item]}]);assert.equal(result.length,1);assert.equal(result[0].title,'Produção e entregas');assert.equal(result[0].items[0],item);assert.equal(menu([]).length,0);});
test('novos links de módulos continuam acessíveis',()=>{const result=menu([{title:'Administração',items:[['/empresa','Empresa'],['/novo-modulo','Novo']] }]);assert.equal(result.flatMap(g=>g.items).length,2);});
