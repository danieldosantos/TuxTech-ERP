'use strict';
const {D,str,sum,must,number,text,reason,choice}=require('./core');
const stock=require('./catalog-stock'),costs=require('./purchases-costs');
const ready=p=>p.product_kind==='revenda';
const onlyReady=o=>o.snapshot.items.length>0&&o.snapshot.items.every(i=>i.product_kind==='revenda');
const originalEstimate=costs.estimate;
costs.estimate=async function(c,id,version,qty,mo,adjustments={}){
 const p=await c.active('produtos',id,'product_id');if(!ready(p))return originalEstimate(c,id,version,qty,mo,adjustments);
 must(!Object.values(adjustments).some(v=>Array.isArray(v)?v.length:v!==undefined&&v!==null&&v!==''),'Produtos prontos não possuem personalização de ficha.','adjustments');
 const quantity=number(qty,'quantity',true),mat=await c.active('insumos',p.stock_material_id),unit=await c.active('unidades',mat.storage_unit_id),bal=await stock.balance(c,mat.id);
 if(unit.dimension==='contagem')must(D(quantity).isInteger(),'Use quantidade inteira para esta unidade.','quantity');
 const cost=D(bal.physical).gt(0)?bal.average:mat.purchase_price;must(cost!==null&&cost!==undefined,'Informe preço de compra ou entrada com custo.','purchase_price');
 const total=str(D(cost).times(quantity)),conversion=await stock.conversion(c,mat,unit.id);
 return {product_id:p.id,product_name:p.name,product_kind:'revenda',quantity,version:0,recipe_version_id:null,month:mo,definition:{notes:p.notes||'',materials:[],operations:[],extras:[],rework_percent:'0'},materials:[{material_id:mat.id,name:p.name,mode:'quantidade',input_quantity:quantity,storage_quantity:quantity,unit_cost:str(cost),symbol:unit.symbol,cost:total,source:D(bal.physical).gt(0)?'Custo médio do estoque':'Preço de compra',loss_percent:'0',conversion}],operations:[],extras:[],fixed:{total:'0',hours:null},fixed_allocated:'0',minutes:'0',materials_total:total,labor_total:'0',extras_total:'0',total,unit_cost:str(cost),selling_price:p.selling_price,available:bal.available,rework_percent:'0',calculated_at:new Date().toISOString()};
};
function priceInput(items,params,input,shipping){
 if(input.selling_price!==''&&input.selling_price!=null||!items.some(i=>i.product_kind==='revenda'))return input;
 const calculate=require('./quotes').calculate;
 const total=sum(items.map(i=>i.product_kind==='revenda'&&i.selling_price!=null?D(i.selling_price).times(i.quantity):calculate(i.total,params,{discount:'0'}).suggested)).plus(calculate(shipping,params,{discount:'0'}).suggested);
 return {...input,selling_price:D(total).times(100).ceil().div(100).toFixed(2)};
}
async function consumeReadyLines(c,o,b){
 const planned=await require('./production').planned({...o,snapshot:{...o.snapshot,items:o.snapshot.items.filter(i=>i.product_kind==='revenda')}}),reversed=new Set((await c.list('movement',x=>x.reversal_of)).map(x=>Number(x.reversal_of)));
 for(const line of planned){const used=sum((await c.list('consumption',x=>Number(x.order_id)===o.id&&Number(x.material_id)===line.material_id&&x.kind==='consumo'&&!reversed.has(Number(x.stock_movement_id)))).map(x=>x.quantity));must(used.lte(line.quantity),'Saída já registrada supera o pedido.','quantity');const left=D(line.quantity).minus(used);if(left.isZero())continue;
  const mat=await c.active('insumos',line.material_id),movement=await stock.movement(c,mat,{...b,kind:'saida',quantity:str(left),unit_id:mat.storage_unit_id,reference:o.number},{order_id:o.id,production_kind:'consumo',production_stage:'Separação de produtos'});
  await c.put('consumption',{order_id:o.id,material_id:mat.id,material_name:mat.name,stock_movement_id:movement.id,kind:'consumo',quantity:str(left),unit_symbol:line.symbol,unit_cost:movement.unit_cost,total_cost:str(D(movement.value_delta).negated()),production_stage:'Separação de produtos',reason:b.reason,actor:c.user.name});
 }
}
async function completeReady(c,o,b){
 c.allow('estoque','producao');must(!['concluida','cancelada'].includes(o.status),'Pedido já encerrado.','status',409);reason(b);must(b.confirmed_consumption===true,'Confirme a saída dos produtos.','confirmed_consumption');
 await consumeReadyLines(c,o,b);
 for(const res of await c.list('reservation',x=>Number(x.order_id)===o.id&&!x.released_at))await c.put('reservation',{...res,released_at:new Date().toISOString()},res.id);
 await c.put('order',{...o,status:'concluida',completed_at:new Date().toISOString()},o.id);await c.audit('produtos.separados','os:'+o.id,{},b.reason);return c.saved('/os/'+o.id);
}
async function route(c,r){const {path:p,method:m,body:b={},query:q={}}=r;
 const oldRoute=p.match(/^\/(?:producao-cadastros\/produtos|cadastros\/insumos)\/(\d+)(?:\/(editar|status))?$/);
 if(oldRoute){const type=p.startsWith('/cadastros/')?'insumos':'produtos',item=await c.get(type,oldRoute[1]);if(item.product_kind==='revenda'){c.allow('vendas','estoque','producao');const product=type==='produtos'?item:(await c.list('produtos',x=>x.stock_material_id===item.id))[0];must(product,'Produto não encontrado.',null,404);if(m==='GET')return {redirect:'/produtos/'+product.id+(oldRoute[2]==='editar'?'/editar':'')};must(false,'Altere este cadastro pela aba Produtos.',null,422)}}
 if(/^\/produtos\/\d+\/ficha$/.test(p)){const product=await c.get('produtos',p.split('/')[2]);if(ready(product))must(false,'Produto pronto não possui ficha de fabricação.',null,422);return}
 const os=p.match(/^\/os\/(\d+)(?:\/(concluir|fluxo\/reserve|fluxo\/release|fluxo\/cancel))?$/);
 if(os){const o=await c.get('order',os[1]);if(!onlyReady(o))return;if(m==='GET'){c.allow('vendas','estoque','producao');const result=await require('./production').show(c,o);result.props.readyOnly=true;result.props.canProduce=c.can('estoque','producao');return result}if(os[2]==='fluxo/cancel'){c.allow('estoque','producao');must(!['concluida','cancelada'].includes(o.status),'Pedido encerrado.','status');reason(b);must(b.confirmed===true,'Confirme o cancelamento.','confirmed');for(const res of await c.list('reservation',x=>Number(x.order_id)===o.id&&!x.released_at))await c.put('reservation',{...res,released_at:new Date().toISOString()},res.id);await c.put('order',{...o,status:'cancelada'},o.id);await c.audit('produtos.cancelado','os:'+o.id,{},b.reason);return c.saved('/os/'+o.id)}if(os[2]==='concluir')return completeReady(c,o,b);if(os[2]==='fluxo/reserve'){c.allow('estoque','producao');must(!['concluida','cancelada'].includes(o.status),'Pedido encerrado.','status');reason(b);const mat=await c.active('insumos',b.material_id);must((await require('./production').planned(o)).some(x=>x.material_id===mat.id),'Produto não pertence ao pedido.','material_id');await stock.reserve(c,mat,{...b,reference:o.number},o.id);return c.saved('/os/'+o.id)}if(os[2]==='fluxo/release'){c.allow('estoque','producao');reason(b);const res=await c.get('reservation',b.reservation_id);must(Number(res.order_id)===o.id&&!res.released_at,'Reserva inválida.','reservation_id');await c.put('reservation',{...res,released_at:new Date().toISOString()},res.id);return c.saved('/os/'+o.id)}return}
 const match=p.match(/^\/produtos(?:\/(novo|\d+)(?:\/(editar|status))?)?$/);if(!match)return;
 c.allow('vendas','estoque','producao');const [,id,action]=match,old=id&&id!=='novo'?await c.get('produtos',id):null;if(old)must(ready(old),'Abra este produto em Produtos e fichas.',null,404);
 const canWrite=c.can('estoque'),definition={title:'Produtos',singular:'produto'},base={catalog:'revenda',definition,canWrite};
 if(m==='GET'){
  if(!id){const records=await require('./record-pages').page(c,'produtos',r,{defaultStatus:'ativos',onlyReady:true});for(const product of records.data)Object.assign(product,await stock.balance(c,product.stock_material_id));return c.page('catalogs/index',{...base,readyProducts:true,records,filters:{q:q.q||'',status:q.status||'ativos'}})}
  if(id==='novo'||action==='editar'){c.allow('estoque');return c.page('catalogs/form',{...base,readyProducts:true,record:old,fields:[{key:'name',label:'Nome',required:true},{key:'sku',label:'Código'},{key:'unit_id',label:'Unidade',type:'select',required:true,lookup:'units'},{key:'supplier_id',label:'Fornecedor',type:'select',lookup:'suppliers'},{key:'purchase_price',label:'Preço de compra por unidade',type:'decimal',required:true},{key:'selling_price',label:'Preço de venda por unidade',type:'decimal',required:true},{key:'minimum_stock',label:'Estoque mínimo',type:'decimal',default:'0'},{key:'notes',label:'Observações',type:'textarea'}],lookups:{units:await c.list('unidades',x=>x.active),suppliers:await c.list('fornecedores',x=>x.active)}})}
  return c.page('catalogs/show',{...base,readyProducts:true,record:old,balance:await stock.balance(c,old.stock_material_id),history:await c.history('produtos:'+old.id),policy:await require('./quotes').policy(c)})
 }
 c.allow('estoque');if(old){reason(b);c.revision(b,old.revision)}
 if(action==='status'){must(typeof b.active==='boolean','Informe o estado.','active');await c.put('produtos',{...old,active:b.active,revision:old.revision+1},old.id);const mat=await c.get('insumos',old.stock_material_id);await c.put('insumos',{...mat,active:b.active},mat.id);await c.audit('produtos.status','produtos:'+old.id,{active:b.active},b.reason);return c.saved('/produtos/'+old.id)}
 const name=text(b.name,'name',2,255),sku=String(b.sku||'').trim().slice(0,60),unit=await c.active('unidades',b.unit_id,'unit_id');if(sku)must(!(await c.list('produtos',x=>x.sku===sku&&x.id!==old?.id)).length,'Código já utilizado.','sku');const supplier=b.supplier_id?(await c.active('fornecedores',b.supplier_id,'supplier_id')).id:null;
 const purchase=number(b.purchase_price,'purchase_price'),sale=require('./quotes').money(b.selling_price,'selling_price'),minimum=number(b.minimum_stock||'0','minimum_stock');
 const material=old?await c.get('insumos',old.stock_material_id):null;if(old&&Number(old.unit_id)!==unit.id)must(!(await c.list('movement',x=>Number(x.material_id)===material.id)).length&&!(await c.list('reservation',x=>Number(x.material_id)===material.id)).length&&!(await c.list('quote_version',x=>x.snapshot.items.some(i=>Number(i.product_id)===old.id))).length,'Unidade em uso: cadastre outro produto.','unit_id');
 const mat=await c.put('insumos',{...material,name,sku,product_kind:'revenda',category:'outro',purchase_unit_id:unit.id,storage_unit_id:unit.id,consumption_unit_id:unit.id,supplier_id:supplier,purchase_price:purchase,minimum_stock:minimum,loss_percent:'0',notes:String(b.notes||'').slice(0,5000),active:old?.active??true,revision:(material?.revision||0)+1},material?.id);
 const product=await c.put('produtos',{name,sku,product_kind:'revenda',stock_material_id:mat.id,unit_id:unit.id,supplier_id:supplier,purchase_price:purchase,selling_price:sale,minimum_stock:minimum,notes:mat.notes,active:mat.active,revision:(old?.revision||0)+1},old?.id);await c.audit('produtos.salvo','produtos:'+product.id,{before:old,after:product},b.reason||'');return c.saved('/produtos/'+product.id);
}
module.exports={route,priceInput,ready,onlyReady,completeReady,consumeReadyLines};
