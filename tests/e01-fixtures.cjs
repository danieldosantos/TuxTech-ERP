'use strict';
const definitions=[
 ['planejamento','/planejamento','segment-planning','producao'],
 ['ordens','/os','orders/index','producao'],
 ['os-detalhe','/os/1','orders/show','producao'],
 ['qualidade','/qualidade','segment-quality','qualidade'],
 ['entregas','/entregas/1','segment-deliveries','estoque'],
 ['compras','/compras','purchasing/index','estoque'],
 ['compra-detalhe','/compras/1','purchasing/show','estoque'],
 ['estoque','/estoque','inventory/index','estoque'],
 ['parcelas','/financeiro/acordos/purchase/1','finance-agreements/show','financeiro'],
 ['atendimento','/atendimento/historico','attention-history','vendas'],
 ['portal','/cliente','customer-portal/index','cliente'],
 ['contratos','/contratos','contracts/index','financeiro'],
 ['servicos','/servicos','services/index','vendas'],
 ['propostas','/orcamentos','quotes/index','vendas']
];
const scenarios=['vazio','preenchido','paginado','legado-longo'];
function fixture(def,scenario){const [id,route,component,profile]=def,empty=scenario==='vazio',long=scenario==='legado-longo',count=empty?0:scenario==='paginado'?45:3;
 const rows=Array.from({length:count},(_,i)=>({id:i+1,number:'E01-'+(i+1),name:long?'E01 '+('TextoSemEspacos'.repeat(28)):'E01 Material '+(i+1),title:long?'Descrição '.repeat(45):'E01 Pedido '+(i+1),customer:'Cliente sintético',supplier_name:'Fornecedor sintético',party:{name:'Cliente sintético'},party_name:'Cliente sintético',status:'parcial',direction:'receber',quantity:'10',received_quantity:'6',unit_price:'10.00',total:'100.00',amount:'100.00',paid:'10',balance:'90',sequence:i+1,due_date:long?null:'2026-10-20',expected_date:null,physical:'10',reserved:'4',available:'6',average:null,minimum_stock:'2',revision:1,remaining:'10',allocated:'0',shortage:'6',symbol:'fl',incoming:[{purchase_id:1,expected_date:null,quantity:null,needs_review:true}],href:'/os/'+(i+1),phone:'5511000000000',display_name:'Contato controlado',content:long?'Mensagem '.repeat(40):'E01 Solicitação',queue_name:'Comercial',sent_at:long?null:'2026-10-18T12:00:00Z',active:true,price:'100',notes:{legacy:true}}));
 const paged={data:rows.slice(0,20),total:count,current_page:1,last_page:Math.max(1,Math.ceil(count/20)),links:count>20?[{label:'Próxima',url:route+'?page=2'}]:[]};
 const p={activeCompanyId:1,canQuote:profile==='vendas',canManageStock:profile==='estoque',canManageFinance:profile==='financeiro',canManageTeam:false,canPlan:profile==='producao',canWrite:true,bankAccounts:[],financeCategories:[],filters:{q:''}};
 if(id==='planejamento')p.report={materials:rows,orders:rows,capacity:rows.map(r=>({...r,resource:r.name,day:r.due_date,scheduled:'60',actual_minutes:null})),resources:[],from:'2026-10-18',to:'2026-10-18'};
 if(['ordens','compras'].includes(id))p.orders=paged;
 if(id==='compra-detalhe')Object.assign(p,{order:{id:1,number:'CP-E01',status:'parcial',total:'100',revision:1},items:rows,receipts:rows,history:[],requestId:'synthetic'});
 if(id==='os-detalhe')Object.assign(p,{order:{id:1,number:'OS-E01',title:'Pedido sintético',status:'fila',snapshot:{items:[],price:{},sale_total:'100'}},workflow:{arts:[],checklist:[],times:rows.map(x=>({...x,minutes:'60',worker:'Operador',worked_on:'2026-10-18'})),team:[],reservations:[],events:[],plan:{}},plannedMaterials:rows,originalMaterials:rows,consumptions:[],substitutions:[],canProduce:false});
 if(id==='qualidade')Object.assign(p,{lots:rows.map(x=>({...x,state:'aguardando',good_quantity:'10'})),canInspect:true});
 if(id==='entregas')Object.assign(p,{order:{id:1,status:'em_producao'},canShip:true,items:[],deliveries:rows.map(x=>({...x,status:'enviado',revision:1})),incidents:[]});
 if(id==='estoque')p.materials=paged;
 if(id==='parcelas')Object.assign(p,{source_type:'purchase',record:{id:1,number:'CP-E01',finance_revision:1,total:'100'},dues:rows,credits:[],agreements:[],returns:[],usages:[],physical:[]});
 if(id==='atendimento')Object.assign(p,{records:paged,queues:['Comercial'],filters:{q:'',from:'',to:'',queue:'',status:'',direction:'',instance:''},definition:'Histórico sintético para validação de interface.'});
 if(id==='portal')Object.assign(p,{publicPortal:true,orders:rows,repurchases:[],customer:{name:'Cliente sintético'}});
 if(id==='contratos')Object.assign(p,{records:paged.data,dues:rows,recordsPage:paged,duesPage:paged});
 if(['servicos','propostas'].includes(id))Object.assign(p,{records:id==='servicos'?paged.data:paged,recordsPage:paged});
 return {id,route,component,profile,scenario,page:p};
}
module.exports={definitions,scenarios,fixture};
