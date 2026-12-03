'use strict';
// Same ordered fragments used by the Node-RED frontend chain, for test tooling.
module.exports=function(flow){const parts=flow.filter(n=>n.type==='template'&&n.z==='tx_ui_modular').sort((a,b)=>a.field.localeCompare(b.field));if(parts.length)return parts.map(n=>n.template).join('');return flow.find(n=>n.id==='357b10c709683e50').format;};
