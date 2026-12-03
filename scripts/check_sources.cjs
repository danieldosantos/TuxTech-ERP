'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.join(__dirname, '..');
function walk(dir) {
  for (const item of fs.readdirSync(dir, {withFileTypes: true})) {
    const file = path.join(dir, item.name);
    if (item.isDirectory()) walk(file);
    else if (file.endsWith('.js')) new vm.Script(fs.readFileSync(file, 'utf8'), {filename: file});
  }
}
walk(path.join(root, 'runtime'));
const flow = JSON.parse(fs.readFileSync(path.join(root, '02_FLOW_ERP.json'), 'utf8'));
const AsyncFunction = Object.getPrototypeOf(async function() {}).constructor;
for (const node of flow) {
  if (node.type === 'function') new AsyncFunction('msg', 'node', 'env', node.func);
  if (node.type === 'ui-template' && node.format?.includes('<script>')) {
    const script = node.format.split('<script>')[1].split('</script>')[0];
    new vm.Script(script.replace('export default', 'module.exports ='), {filename: node.id + '.vue'});
  }
}
console.log('Sintaxe válida: runtime, funções Node-RED e scripts da interface.');

const assembled=require('./ui_template.cjs')(flow);new vm.Script(assembled.split('<script>')[1].split('</script>')[0].replace('export default','module.exports ='),{filename:'modular-ui.vue'});
