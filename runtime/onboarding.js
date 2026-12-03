'use strict';
const {must,text,choice,reason,today}=require('./core');
const blueprints=[
 {key:'cartao',label:'Cartão de visita',product_name:'Cartão de visita 90 × 50 mm',material_name:'Papel para cartão',operation_name:'Impressão e corte de cartão',resource_name:'Impressora de cartões',width_mm:'90',height_mm:'50',sheet_width_mm:'210',sheet_height_mm:'297',dimension:'contagem'},
 {key:'convite',label:'Convite',product_name:'Convite 100 × 150 mm',material_name:'Papel para convite',operation_name:'Impressão e acabamento de convite',resource_name:'Impressora de convites',width_mm:'100',height_mm:'150',sheet_width_mm:'320',sheet_height_mm:'450',dimension:'contagem'},
 {key:'banner',label:'Banner',product_name:'Banner 1 × 1 m',material_name:'Lona para banner',operation_name:'Impressão e acabamento de banner',resource_name:'Plotter de banners',width_mm:'1000',height_mm:'1000',sheet_width_mm:'',sheet_height_mm:'',dimension:'area'}
];
async function progress(c){
 const rows=(await c.db.query("SELECT type,count(*)::int n FROM tx11_records WHERE company_id=$1 AND coalesce(data->>'active','true')<>'false' GROUP BY type",[c.cid])).rows;const counts=Object.fromEntries(rows.map(x=>[x.type,x.n]));
 const definitions=[['company','Empresa cadastrada','/empresa',!!c.company.name],['material','Cadastrar insumo','/cadastros/insumos/novo',!!counts.insumos],['resource','Cadastrar máquina / recurso','/planejamento',!!counts.work_center],['product','Criar produto com ficha','/producao-cadastros/produtos',false],['cost','Informar custos e capacidade','/producao-cadastros/despesas',false],['customer','Cadastrar cliente','/cadastros/clientes/novo',!!counts.clientes],['quote','Salvar primeira proposta','/orcamentos/novo',!!counts.quote]];
 const recipes=(await c.db.query("SELECT count(*)::int n FROM tx11_records r JOIN tx11_records p ON p.id=(r.data->>'product_id')::bigint AND p.company_id=r.company_id AND p.type='produtos' WHERE r.company_id=$1 AND r.type='recipe' AND coalesce(p.data->>'active','true')<>'false'",[c.cid])).rows[0].n;
 definitions[3][3]=recipes>0;const costs=await require('./purchases-costs').summary(c,today().slice(0,7));definitions[4][3]=!!costs.hours&&costs.expenses.length>0;
 const steps=definitions.map(([key,title,href,done])=>({key,title,href,done}));return {steps,completed:steps.filter(x=>x.done).length,total:steps.length,month:today().slice(0,7)};
}
async function state(c){return (await c.list('onboarding_draft',x=>Number(x.user_id)===Number(c.user.id)))[0]||{revision:0,draft:{},user_id:c.user.id};}
function draft(input){const result={};choice(input.blueprint,blueprints.map(x=>x.key),'blueprint');result.blueprint=input.blueprint;for(const key of ['product_name','material_name','operation_name','resource_name'])result[key]=String(input[key]||'').trim().slice(0,160);for(const key of ['unit_id','purchase_price','hourly_rate','daily_minutes','setup_minutes','minutes_per_unit','width_mm','height_mm','sheet_width_mm','sheet_height_mm','margin_mm','gap_mm','loss_percent'])result[key]=String(input[key]??'').slice(0,30);return result;}
async function route(c,r){
 if(r.path==='/dashboard'&&r.method==='GET'){return c.page('dashboard',c.can('administrador')?{onboarding:await progress(c),canSetup:true}:{steps:[],canSetup:false});}
 if(!/^\/implantacao(?:\/|$)/.test(r.path))return;c.allow('administrador');const old=await state(c);
 if(r.method==='GET'){must(r.path==='/implantacao','Rota não encontrada.',null,404);return c.page('onboarding',{onboarding:await progress(c),draft:old.draft,revision:old.revision,blueprints,units:await c.list('unidades',x=>x.active),lastCreated:old.last_created||null});}
 must(r.method==='POST'&&r.path==='/implantacao/modelo','Operação inválida.',null,405);const b=r.body||{};must(b.request_id,'Atualize o formulário.','request_id');c.revision(b,old.revision);const model=draft(b),action=choice(b.action,['rascunho','criar'],'action');let created=null;
 if(action==='criar'){
  reason(b);for(const key of ['product_name','material_name','operation_name','resource_name'])text(model[key],key,2,160);
  const blueprint=blueprints.find(x=>x.key===model.blueprint),unit=await c.active('unidades',model.unit_id);must(unit.dimension===blueprint.dimension,'Selecione a unidade indicada para o modelo.','unit_id');
  for(const [type,key]of [['produtos','product_name'],['insumos','material_name'],['operacoes','operation_name'],['work_center','resource_name']])must(!(await c.list(type,x=>String(x.name).trim().toLocaleLowerCase()===model[key].toLocaleLowerCase())).length,'Já existe um cadastro com esse nome. Escolha outro nome; o existente será preservado.',key,409);
  must(Number(model.purchase_price.replace(',','.'))>0,'Informe o custo por unidade selecionada.','purchase_price');must(Number(model.hourly_rate.replace(',','.'))>0,'Informe o custo por hora da operação.','hourly_rate');
  const call=async(mod,path,body)=>require(mod).route(c,{...r,path,body:{request_id:b.request_id,reason:b.reason,...body}}),id=response=>Number(response.redirect.split('/').at(-1));
  const material=id(await call('./catalog-stock','/cadastros/insumos',{name:model.material_name,category:blueprint.key==='banner'?'outro':'papel',purchase_unit_id:unit.id,storage_unit_id:unit.id,consumption_unit_id:unit.id,purchase_price:model.purchase_price,price_date:today(),minimum_stock:'0',loss_percent:model.loss_percent,notes:'Criado pelo assistente; custo por '+unit.symbol+'. Modelo deve ser revisado antes do uso.'}));
  const operation=id(await call('./purchases-costs','/producao-cadastros/operacoes',{name:model.operation_name,hourly_rate:model.hourly_rate}));
  await call('./segment-operations','/planejamento/recursos',{name:model.resource_name,daily_minutes:model.daily_minutes});
  const resource=(await c.list('work_center',x=>x.name===model.resource_name))[0].id;
  const product=id(await call('./purchases-costs','/producao-cadastros/produtos',{name:model.product_name,notes:'Modelo inicial editável; validar materiais, tempos e acabamento.'}));
  const line={material_id:material,unit_id:unit.id,mode:blueprint.key==='banner'?'area':'folha',quantity:'1',loss_percent:model.loss_percent,width_mm:model.width_mm,height_mm:model.height_mm,sheet_width_mm:model.sheet_width_mm,sheet_height_mm:model.sheet_height_mm,margin_mm:model.margin_mm,gap_mm:model.gap_mm,rotate:true};
  await call('./purchases-costs','/produtos/'+product+'/ficha',{expected_version:0,rework_percent:'0',materials:[line],operations:[{operation_id:operation,setup_minutes:model.setup_minutes,minutes_per_unit:model.minutes_per_unit}],extras:[]});
  created={material_id:material,operation_id:operation,resource_id:resource,product_id:product,product_name:model.product_name};await c.audit('implantacao.modelo_criado','produtos:'+product,created,b.reason);
 }
 await c.put('onboarding_draft',{user_id:c.user.id,revision:old.revision+1,draft:model,last_created:created||old.last_created||null},old.id);return c.saved('/implantacao');
}
module.exports={route,progress,blueprints};
