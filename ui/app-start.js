
export default { data(){this.$ff=(function(){let csrfToken = '';
const uuid=()=>{if(crypto.randomUUID)return crypto.randomUUID();const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const h=Array.from(b,x=>x.toString(16).padStart(2,'0'));return h.slice(0,4).join('')+'-'+h.slice(4,6).join('')+'-'+h.slice(6,8).join('')+'-'+h.slice(8,10).join('')+'-'+h.slice(10).join('')};
function erpFetch(url, options={}) {
  return window.fetch(url, {...options, credentials:'same-origin', headers:{Accept:'application/json', ...(csrfToken?{'X-CSRF-TOKEN':csrfToken}:{}), ...options.headers}});
}
const field = (key,label,type='text',extra={}) => ({key,label,type,...extra});
const decimal=(key,label,extra={})=>field(key,label,'decimal',extra);
const select=(key,label,options,extra={})=>field(key,label,'select',{options,...extra});
const lookup=(key,label,source,extra={})=>field(key,label,'select',{source,...extra});
const reason=()=>field('reason','Motivo / justificativa','textarea',{required:true,minLength:5,maxLength:1000});
const request=()=>({request_id:uuid(),reason:''});
const parameters=[decimal('tax_percent','Impostos sobre venda (%)'),decimal('payment_percent','Taxas de pagamento (%)'),decimal('other_percent','Outras taxas (%)'),decimal('target_margin','Margem desejada (%)'),decimal('minimum_margin','Margem mínima (%)')];
const materialRecipeFields=[lookup('material_id','Insumo','materials'),lookup('unit_id','Unidade de consumo','units'),select('mode','Cálculo de consumo',{quantidade:'Quantidade',area:'Área',folha:'Corte em folha',rendimento:'Rendimento de tinta'}),decimal('quantity','Quantidade ou peças por produto'),decimal('loss_percent','Perda adicional (%)'),decimal('width_mm','Largura da peça (mm)',{when:['mode',['area','folha']]}),decimal('height_mm','Altura da peça (mm)',{when:['mode',['area','folha']]}),decimal('sheet_width_mm','Largura da folha (mm)',{when:['mode',['folha']]}),decimal('sheet_height_mm','Altura da folha (mm)',{when:['mode',['folha']]}),decimal('margin_mm','Margem por borda (mm)',{when:['mode',['folha']]}),decimal('gap_mm','Espaço entre peças (mm)',{when:['mode',['folha']]}),field('rotate','Permitir rotação','checkbox',{when:['mode',['folha']]}),field('profile','Perfil de impressão','text',{when:['mode',['rendimento']]}),decimal('yield_pages','Rendimento em páginas',{when:['mode',['rendimento']]}),decimal('coverage_percent','Cobertura prevista (%)',{when:['mode',['rendimento']]}),decimal('baseline_coverage_percent','Cobertura de referência (%)',{when:['mode',['rendimento']]})];
const defaultsMaterial=()=>({material_id:'',unit_id:'',mode:'quantidade',quantity:'1',loss_percent:'0',rotate:true,width_mm:'',height_mm:'',sheet_width_mm:'',sheet_height_mm:'',margin_mm:'0',gap_mm:'0',profile:'',yield_pages:'',coverage_percent:'',baseline_coverage_percent:''});
const arrayField=(key,label,fields,create,max=100)=>field(key,label,'array',{fields,create,max});
const app = {
  data(){return {
    route:'/dashboard',component:'',page:{},forms:[],sessionUser:null,booting:true,busy:false,errors:{},notice:'',failed:false,
    appearance:localStorage.getItem('tuxtech-v11-appearance')||'light',sidebarOpen:false,sidebarCollapsed:false,filters:{},preview:null,
    companyWaResult:null,instances:[],instanceForm:{instance_name:'',reason:''},roleNames:{administrador:'Administrador',vendas:'Vendas',estoque:'Estoque',producao:'Produção'},
    groups:[
      {title:'Visão geral',items:[['/dashboard','Início']]},
      {title:'Vendas',items:[['/cadastros/clientes','Clientes','clientes'],['/vendas','Vendas','contracts'],['/servicos','Serviços','contracts'],['/contratos','Contratos','contracts'],['/contatos','Contatos','quote'],['/produtos','Produtos','products'],['/orcamentos','Orçamentos','quote'],['/precificacao','Precificação','quote'],['/whatsapp','Atendimento WhatsApp','quote']]},
      {title:'Produção e entregas',items:[['/os','Ordens de serviço','production'],['/producao','Kanban de produção','production'],['/producao-cadastros/produtos','Produtos e fichas','cost'],['/producao-cadastros/operacoes','Operações','cost'],['/expedicao','Expedição','dispatch']]},
      {title:'Estoque e compras',items:[['/estoque','Estoque','insumos'],['/cadastros/insumos','Insumos','insumos'],['/compras','Compras','stock'],['/cadastros/fornecedores','Fornecedores','fornecedores'],['/cadastros/unidades','Unidades de medida','unidades']]},
      {title:'Custos e análise',items:[['/producao-cadastros/despesas','Custos fixos','cost'],['/relatorios/comercial','Vendas e serviços','quote'],['/relatorios/financeiro','Financeiro','contracts'],['/cobrancas','Cobrança','quote'],['/relatorios','Produção e custos','quote']]},
      {title:'Administração',items:[['/empresa','Minha empresa'],['/equipe','Equipe','admin'],['/integracoes/email','E-mail da empresa','admin'],['/settings/profile','Meu perfil'],['/settings/security','Segurança']]}
    ]
  }},
  computed:{
    publicPage(){return ['quotes/approval','quotes/approval-error','quotes/approval-success','orders/art-approval','invitation'].includes(this.component)},
    navigationGroups(){return this.groups.map(g=>({...g,items:g.items.filter(i=>this.allowed(i[2]))})).filter(g=>g.items.length)},
    activeMenuRoute(){const current=this.route.split('?')[0].replace(/\/+$/,'')||'/';return this.navigationGroups.flatMap(g=>g.items.map(item=>item[0])).filter(path=>current===path||current.startsWith(path+'/')).sort((a,b)=>b.length-a.length)[0]||''},
    activeCompany(){return this.page.companies?.find(c=>c.id===this.page.activeCompanyId)},
    currentTitle(){return this.groups.flatMap(g=>g.items).filter(i=>this.route.split('?')[0]===i[0] || this.route.startsWith(i[0]+'/')).sort((a,b)=>b[0].length-a[0].length)[0]?.[1] || this.titleForComponent()},
    tables(){return this.makeTables()},
    detailRows(){const p=this.page;const obj=p.record||p.order||p.material||p.company||p.policy;return obj?this.displayRows(obj):[]},
    statuses(){return {fila:'Fila',em_producao:'Em produção',aguardando_material:'Aguardando material',aguardando_aprovacao:'Aguardando aprovação',concluida:'Concluída',cancelada:'Cancelada'}},
    canWork(){return this.page.canProduce && !['concluida','cancelada'].includes(this.page.order?.status)},
    actionLinks(){const p=this.page,c=this.component,links=[];
      if(c==='catalogs/index' && p.canWrite)links.push(['Adicionar '+p.definition.singular,'/cadastros/'+p.catalog+'/novo']);
      if(c==='catalogs/show' && p.canWrite && p.record.active)links.push(['Editar cadastro','/cadastros/'+p.catalog+'/'+p.record.id+'/editar']);
      if(c==='purchasing/index')links.push(['Nova compra','/compras/nova']);
      if(c==='production-costs/index' && p.canWrite)links.push(['Adicionar cadastro','/producao-cadastros/'+p.kind+'/novo'+(p.kind==='despesas'?'?month='+encodeURIComponent(p.filters?.month||p.month):'')]);
      if(c==='production-costs/show' && p.canWrite && p.record.active){links.push(['Editar cadastro','/producao-cadastros/'+p.kind+'/'+p.record.id+'/editar']);if(p.kind==='produtos')links.push(['Editar ficha','/produtos/'+p.record.id+'/ficha']);}
      if(c==='quotes/show'&&p.orderId)links.push(['Abrir OS','/os/'+p.orderId]);if(c==='catalogs/show'&&p.catalog==='insumos')links.push(['Abrir estoque','/estoque/'+p.record.id]);if(c==='quotes/index')links.push(['Novo orçamento','/orcamentos/novo']);
      if(c==='quotes/show' && !['aprovado','recusado','expirado'].includes(p.quote.status))links.push(['Criar revisão','/orcamentos/'+p.quote.id+'/revisar']);
      if(c==='orders/index')links.push(['Abrir Kanban','/producao']);
      if(c==='orders/show' && p.order.status==='concluida')links.push(['Abrir expedição','/expedicao/'+p.order.id]);
      if(c==='dispatch/show' && p.canOpenOrder)links.push(['Abrir OS','/os/'+p.order.id]);
      return links;
    }
  },
  methods:{
    allowed(role){if(!role)return true;const p=this.page;return role==='admin'?p.canManageTeam:role==='quote'?p.canQuote:role==='stock'?p.canManageStock:role==='cost'?p.canReadProductionCosts:role==='dispatch'?p.canDispatch:role==='production'?(p.canQuote||p.canReadProductionCosts):(p.catalogPermissions||[]).includes(role)},
    toggleAppearance(){this.appearance=this.appearance==='dark'?'light':'dark';localStorage.setItem('tuxtech-v11-appearance',this.appearance)},
    titleForComponent(){return {'auth/login':'Entrar','auth/register':'Criar conta','auth/verify-email':'Confirmar e-mail','auth/forgot-password':'Recuperar senha','auth/reset-password':'Nova senha','auth/confirm-password':'Confirmar senha','auth/two-factor-challenge':'Verificação em duas etapas','quotes/approval':'Aprovação do orçamento','orders/art-approval':'Aprovação da arte',invitation:'Convite para equipe'}[this.component]||'TuxTech'},
    path(url){if(!url)return this.route;const u=new URL(url,location.origin);if(u.origin!==location.origin)throw Error('Endereço fora do ERP');let p=u.pathname.replace(/^\/tuxtech\/erp(?=\/|$)/,'');return (p||'/')+u.search},
    endpoint(url){return '/tuxtech/erp'+this.path(url)},
    async response(url,method='GET',body){const options={method,headers:{'X-TuxTech-FlowFuse':'1','X-TuxTech-Return-To':this.endpoint(this.route)}};if(body!==undefined){if(body instanceof FormData)options.body=body;else{options.headers['Content-Type']='application/json';options.body=JSON.stringify(body)}}const r=await erpFetch(this.endpoint(url),options);const j=await r.json();csrfToken=r.headers.get('X-CSRF-Token')||j._flowfuse_csrf||j.csrf||csrfToken;if(!r.ok){if(j.component)return j;const error=Error(j.message||'Não foi possível completar a operação.');error.status=r.status;error.fields=j.errors||{};throw error}return j},
    async bootstrap(){try{const s=await this.response('/flowfuse/session');this.sessionUser=s.user;const requested=new URL(location.href).searchParams.get('erp');await this.visit(requested|| (s.user?(s.user.email_verified_at?'/dashboard':'/email/verify'):'/login'),true)}catch(e){this.failed=true;this.notice=e.message}finally{this.booting=false}},
    async visit(url,initial=false){if(this.busy)return;this.companyWaResult=null;this.busy=true;this.sidebarOpen=false;this.failed=false;this.notice='';this.errors={};try{const path=this.path(url);this.route=path;if(path==='/whatsapp'){const context=await this.response('/empresa');if(context.redirect){this.busy=false;await this.visit(context.redirect,initial);return}this.page=context.props||{};this.sessionUser=this.page.auth?.user||this.sessionUser;this.component='whatsapp';this.tab='whatsapp';await this.waLoad();document.title=this.currentTitle+' — TuxTech';if(!initial){const u=new URL(location.href);u.searchParams.set('erp',this.endpoint(path));history.replaceState({},'',u)}return}this.tab='erp';const j=await this.response(path);if(j.redirect){this.busy=false;await this.visit(j.redirect,initial);return}this.component=j.component||'';this.page=j.props||{};this.sessionUser=this.page.auth?.user||this.sessionUser;this.filters={...(this.page.filters||{}),...(this.page.q!==undefined?{q:this.page.q}:{}),...(this.page.status!==undefined?{status:this.page.status}:{})};delete this.filters.start;delete this.filters.until;this.preview=this.page.preview||null;this.prepareForms();if(this.component==='company'&&this.page.canEdit){const instances=await this.response('/flowfuse/instances');this.instances=instances.instances}document.title=this.currentTitle+' — TuxTech';if(!initial){const u=new URL(location.href);u.searchParams.set('erp',this.endpoint(path));history.replaceState({},'',u)}this.$nextTick(()=>this.$refs.workspace?.scrollIntoView({block:'start',behavior:'instant'}));}catch(e){this.failed=true;this.notice=e.message;this.errors=e.fields||{};if(e.status===423){this.busy=false;await this.visit('/user/confirm-password',true)}if(e.status===401){this.sessionUser=null;this.busy=false;await this.visit('/login',true)}}finally{this.busy=false}},
    cleanAdjustments(value){if(Array.isArray(value))return value.map(v=>this.cleanAdjustments(v)).filter(v=>Object.keys(v).some(k=>k!=='index'));if(value&&typeof value==='object'){const out={};for(const [key,v]of Object.entries(value)){if(v===undefined||v===null||v==='')continue;const clean=this.cleanAdjustments(v);if(clean&&typeof clean==='object'&&!Object.keys(clean).length)continue;out[key]=clean;}return out;}return typeof value==='string'&&/^\d+,\d+$/.test(value)?value.replace(',','.'):value;},
    normalize(model,fields){const result={...model};for(const f of fields){if(f.type==='decimal' && typeof result[f.key]==='string')result[f.key]=result[f.key].replace(',','.');if(f.type==='array')result[f.key]=(result[f.key]||[]).map(row=>this.normalize(row,f.fields));if(f.type==='quote-adjustments')result[f.key]=this.cleanAdjustments(result[f.key]||{});}return result},
    formData(obj,data=new FormData(),prefix=''){for(const [key,value] of Object.entries(obj)){const name=prefix?prefix+'['+key+']':key;if(value instanceof File)data.append(name,value);else if(value && typeof value==='object')this.formData(value,data,name);else if(value!==null && value!==undefined)data.append(name,typeof value==='boolean'?(value?'1':'0'):String(value));}return data},
    async submit(form){if(this.busy)return;this.busy=true;this.notice='';this.failed=false;this.errors={};try{let data=this.normalize(form.model,form.fields);if(form.transform)data=form.transform(data);let method=form.method||'POST';if(form.fields.some(f=>f.type==='file')){if(method!=='POST'){data._method=method;method='POST'}data=this.formData(data)}const j=await this.response(typeof form.endpoint==='function'?form.endpoint(data):form.endpoint,method,data);if(j.two_factor){this.busy=false;await this.visit('/two-factor-challenge');return}if(j.preview){this.preview=j.preview;this.notice='Simulação atualizada.';return}if(j.user)this.sessionUser=j.user;this.busy=false;const next=j.redirect || form.reload || this.route;await this.visit(next);this.notice=j.saved||'Operação registrada.';for(const k of ['approvalLink','artLink','invitationLink','portalLink'])if(j[k])this.page[k]=j[k];if(form.key==='login' || form.key==='register'){this.busy=false;await this.bootstrap()}}catch(e){this.failed=true;this.notice=e.message;this.errors=e.fields||{};if(e.status===419){const s=await this.response('/flowfuse/session');csrfToken=s.csrf;this.notice='Sua sessão mudou. Confira os dados e envie novamente.'}}finally{this.busy=false}},
    async command(url,data={},method='POST'){await this.submit({key:'command',model:data,fields:[],endpoint:url,method})},
    async logout(){this.busy=true;try{await this.response('/logout','POST',{});this.sessionUser=null;this.page={};this.component='';this.waConversations=[];this.waMessages=[];this.twoFactor={qr:'',secret:'',codes:[]};this.busy=false;await this.bootstrap()}finally{this.busy=false}},
    options(field){if(field.options)return Object.entries(field.options).map(([id,name])=>({id,name}));let rows=field.source?this.page[field.source]:field.lookup?this.page.lookups?.[field.lookup]:[];return (rows||[]).map(x=>({id:x.id,name:x.name||x.material_name||x.filename||('#'+x.id),symbol:x.symbol}))},
    filterOptions(key){if(key==='priority')return {normal:'Normal',alta:'Alta',urgente:'Urgente'};if(key!=='status')return null;const c=this.component;if(['catalogs/index','production-costs/index'].includes(c))return {ativos:'Ativos',arquivados:'Arquivados',todos:'Todos'};if(c==='purchasing/index')return {rascunho:'Rascunho',enviado:'Confirmado',parcial:'Recebido parcialmente',recebido:'Recebido',cancelado:'Cancelado'};if(c==='quotes/index')return {rascunho:'Rascunho',revisao:'Em revisão',liberado:'Liberado',enviado:'Enviado',aprovado:'Aprovado',recusado:'Recusado',expirado:'Expirado'};if(c==='dispatch/index')return {aguardando:'Aguardando separação',separado:'Separado',enviado:'Enviado',retirado:'Retirado',entregue:'Entregue'};return this.statuses},
    visibleField(f,model){return !f.when || f.when[1].includes(model[f.when[0]])},
    addLine(form,field){if(form.model[field.key].length<(field.max||100))form.model[field.key].push(field.create())},
    async applyFilters(){const params=new URLSearchParams();for(const [k,v] of Object.entries(this.filters)){if(v!=='' && v!==null && v!==undefined)params.set(k,typeof v==='boolean'?(v?'1':'0'):String(v))}await this.visit(this.route.split('?')[0]+'?'+params)},
    recordRows(data){return Array.isArray(data)?data:(data?.data||[])},
    display(value){if(value===null || value===undefined || value==='')return 'Não informado';if(typeof value==='boolean')return value?'Sim':'Não';if(typeof value==='object')return Object.entries(value).filter(([k])=>!['path','proof_path','sha256','token_hash'].includes(k)).map(([k,v])=>this.label(k)+': '+this.display(v)).join(' · ');return String(value)},
    decimal(value){if(value===null || value===undefined || value==='')return '—';return String(value).replace('.',',')},
    date(value){return value?new Date(value).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):'Não informado'},
    label(key){return {q:'Busca',late:'Somente atrasadas',low:'Abaixo do mínimo',from:'De',to:'Até',name:'Nome',title:'Título',status:'Situação',number:'Número',revision:'Revisão',active:'Ativo',document:'Documento',phone:'Telefone',email:'E-mail',due_date:'Prazo',valid_until:'Validade',created_at:'Criado em',updated_at:'Atualizado em',month:'Competência',amount:'Valor',hourly_rate:'Custo por hora',notes:'Observações',reason:'Motivo',quantity:'Quantidade',physical:'Físico',reserved:'Reservado',available:'Disponível',average:'Custo médio',value:'Valor em estoque',symbol:'Unidade',supplier_name:'Fornecedor',customer:'Cliente',actor:'Responsável',action:'Ação',material_name:'Insumo',quantity_delta:'Quantidade',unit_cost:'Custo unitário',value_delta:'Valor',balance_after:'Saldo após',kind:'Tipo',reference:'Referência',from_status:'Situação anterior',to_status:'Nova situação',version:'Versão',recipe_version:'Versão da ficha',total:'Total',sale_total:'Preço',cost_total:'Custo',received_quantity:'Recebido',freight:'Frete',other_costs:'Outros custos',shipping_cost:'Frete',recipient:'Destinatário',method:'Forma de entrega',address:'Endereço',carrier:'Transportadora',tracking:'Rastreio',received_by:'Recebido por',priority:'Prioridade',assignee:'Responsável',worked_on:'Dia trabalhado',worker:'Profissional',stage:'Etapa',minutes:'Minutos',production_stage:'Etapa',unit_symbol:'Unidade',total_cost:'Custo total',planned_cost:'Custo previsto',recorded_cost:'Custos registrados',modeled_cost:'Custo reestimado',estimated_profit:'Resultado estimado',estimated_margin:'Margem estimada (%)',revenue:'Receita contratada',rework_percent:'Retrabalho (%)',selling_price:'Preço de venda',discount:'Desconto',market_price:'Preço de mercado',business_percent:'Parcela empresarial (%)',excluded_amount:'Valor excluído',contact_name:'Pessoa de contato',postal_code:'CEP',street:'Rua',complement:'Complemento',district:'Bairro',city:'Cidade',state:'UF',source:'Origem',sku:'Código',category:'Categoria',purchase_price:'Preço de compra',minimum_stock:'Estoque mínimo',loss_percent:'Perda prevista (%)',width_mm:'Largura (mm)',height_mm:'Altura (mm)',dimension:'Grandeza',tax_percent:'Impostos (%)',payment_percent:'Pagamento (%)',other_percent:'Outras taxas (%)',target_margin:'Margem desejada (%)',minimum_margin:'Margem mínima (%)',production_days:'Dias de produção'}[key]||key.replaceAll('_',' ')},
    displayRows(obj){return Object.entries(obj).filter(([k,v])=>!['id','company_id','user_id','request_id','snapshot','definition','password','remember_token','token_hash','two_factor_secret','two_factor_recovery_codes'].includes(k)&&typeof v!=='object').map(([key,value])=>({key,label:this.label(key),value:this.display(value)}))},
    openRecord(table,row){if(table.path)this.visit(table.path(row))},
    download(url){window.open(this.endpoint(url),'_blank','noopener')},
    recipeVersions(row){return this.page.products?.find(x=>String(x.id)===String(row.product_id))?.recipes||[]},
    selectRecipe(row){row.version=String(this.recipeVersions(row)[0]?.version||'');row.adjustments={};},
    recipeFor(row){return this.recipeVersions(row).find(x=>String(x.version)===String(row.version))?.definition},
    ensureAdjustments(row){if(!row.adjustments)row.adjustments={};if(!row.adjustments.materials)row.adjustments.materials=[];if(!row.adjustments.operations)row.adjustments.operations=[];if(!row.adjustments.extras)row.adjustments.extras=[];return row.adjustments},
    adjustMaterial(row,index){const a=this.ensureAdjustments(row);let entry=a.materials.find(x=>x.index===index);if(!entry){entry={index};a.materials.push(entry)}return entry},
    adjustOperation(row,index){const a=this.ensureAdjustments(row);let entry=a.operations.find(x=>x.index===index);if(!entry){entry={index};a.operations.push(entry)}return entry},
    adjustExtra(row,index){const a=this.ensureAdjustments(row);let entry=a.extras.find(x=>x.index===index);if(!entry){entry={index};a.extras.push(entry)}return entry}
  },
  mounted(){this.bootstrap();},
  beforeUnmount(){legacy.beforeUnmount.call(this)}
};



const legacy = {

  data() {

      return {
        waMetrics:{encerrados:[],avaliacoes:[],atualmente_encerrados:0,total_avaliacoes:0},waMetricsLoading:false,waMetricsError:'',waMetricsTimer:null,waLoading:false,waError:'',waNotice:'',waConversations:[],waMessages:[],waSelected:null,waSelectedName:'',waSearch:'',waFilter:'todas',waStatusFilter:'ativas',waTargetQueue:'Comercial',waQueues:['Comercial','Orçamentos','Financeiro','Produção','Suporte'],waBusy:false,waText:'',waKind:'text',waFile:null,waTimer:null,waRefreshTimer:null,waKnownMessageIds:{},waUnread:{},waSoundEnabled:false,waLastSignal:null,waInitialLoaded:false,waContactVisible:false,waContactSaved:false,waContactBusy:false,waContactError:'',waContactPhone:'',waContactAttachments:[],waContact:{full_name:'',email:'',instagram:'',facebook:'',linkedin:'',other_social:'',notes:''},

      tab: 'home', sidebarOpen:false, formOpen:false, editingId:null, searchText:'', sortKey:'', sortAsc:true, pageNumber:1, pageSize:10, statusFilter:'all', loading: false, saving: false, failed: false,

      notice: '', rows: [], stats: {}, form: {},

      clients: [], suppliers: [], materials: [], products: [],

      selectedProduct: '',
        navIcons:{home:'▦',clients:'♙',suppliers:'▤',materials:'◫',stock:'▥',products:'◇',bom:'▧',quotes:'▣',orders:'⚙',settings:'⚑',whatsapp:'✉'},

      tabs: [

        {id:'home',label:'Painel'}, {id:'clients',label:'Clientes'},

        {id:'suppliers',label:'Fornecedores'}, {id:'materials',label:'Insumos'},

        {id:'stock',label:'Estoque'}, {id:'products',label:'Produtos'},

        {id:'bom',label:'Composição'}, {id:'quotes',label:'Orçamentos'},

        {id:'orders',label:'Produção'}, {id:'settings',label:'Parâmetros'}, {id:'whatsapp',label:'Atendimento WhatsApp'}

      ],

      indicators: [

        {key:'clients',label:'Clientes'}, {key:'products',label:'Produtos'},

        {key:'low_stock',label:'Estoque abaixo do mínimo'},

        {key:'quotes',label:'Orçamentos'}, {key:'orders',label:'OS em andamento'}

      ],

      descriptions: {
          whatsapp:'Converse com os clientes pelo WhatsApp e consulte mensagens recebidas.',

        clients:'Cadastre seus clientes e dados de contato.',

        suppliers:'Cadastre fornecedores de matéria-prima e serviços.',

        materials:'Use o custo por unidade de consumo. O fator converte a unidade de compra.',

        stock:'Movimentações são registradas no histórico. Não é permitido saldo negativo por padrão.',

        products:'Cadastre produtos com custos diretos de mão de obra e rateio fixo.',

        bom:'Defina os insumos e as perdas previstos por unidade de produto.',

        quotes:'O cálculo aplica taxas e margem sobre o preço de venda. Verifique os valores antes de aprovar.',

        orders:'Ao concluir, este MVP baixa o consumo previsto. Consumo real ainda não implementado.',

        settings:'Parâmetros padrão editáveis. Não são taxas obrigatórias.'

      },

      configs: {

        clients: {save:'save_client',fields:[{key:'name',label:'Nome',required:true},{key:'document',label:'CPF/CNPJ'},{key:'phone',label:'Telefone / WhatsApp'},{key:'email',label:'E-mail',type:'email'},{key:'address',label:'Endereço'},{key:'notes',label:'Observações'}],columns:[['id','ID'],['name','Nome'],['document','Documento'],['phone','Telefone'],['email','E-mail']]},

        suppliers: {save:'save_supplier',fields:[{key:'name',label:'Nome',required:true},{key:'document',label:'CPF/CNPJ'},{key:'phone',label:'Telefone'},{key:'email',label:'E-mail',type:'email'},{key:'notes',label:'Observações'}],columns:[['id','ID'],['name','Nome'],['document','Documento'],['phone','Telefone'],['email','E-mail']]},

        materials: {save:'save_material',fields:[{key:'name',label:'Insumo',required:true},{key:'unit',label:'Unidade de consumo',required:true},{key:'purchase_unit',label:'Unidade de compra',required:true},{key:'factor',label:'Fator de conversão',type:'number',min:'0.000001',required:true},{key:'cost',label:'Custo por unidade de consumo (R$)',type:'number',min:0,required:true},{key:'minimum',label:'Estoque mínimo',type:'number',min:0,required:true},{key:'supplier_id',label:'Fornecedor',type:'select',source:'suppliers'}],columns:[['id','ID'],['name','Insumo'],['unit','Unidade'],['stock','Saldo'],['minimum','Mínimo'],['cost','Custo médio','money']]},

        stock: {save:'stock',fields:[{key:'material_id',label:'Insumo',type:'select',source:'materials',required:true},{key:'kind',label:'Operação',type:'choice',options:[{value:'entrada',label:'Entrada de compra'},{value:'saida',label:'Saída'},{value:'ajuste_entrada',label:'Ajuste positivo'},{value:'ajuste_saida',label:'Ajuste negativo'}]},{key:'qty',label:'Quantidade em unidade de consumo',type:'number',min:'0.000001',required:true},{key:'unit_cost',label:'Custo unitário da entrada (R$)',type:'number',min:0},{key:'reason',label:'Justificativa',required:true}],columns:[['id','ID'],['created_at','Data','date'],['material_name','Insumo'],['kind','Operação'],['qty','Quantidade'],['reason','Motivo']]},

        products: {save:'save_product',fields:[{key:'name',label:'Nome',required:true},{key:'unit',label:'Unidade de venda',required:true},{key:'labor_cost',label:'Mão de obra por unidade (R$)',type:'number',min:0},{key:'fixed_cost',label:'Rateio fixo por unidade (R$)',type:'number',min:0},{key:'notes',label:'Observações'}],columns:[['id','ID'],['name','Produto'],['unit','Unidade'],['labor_cost','Mão de obra','money'],['fixed_cost','Rateio','money']]},

        bom: {save:'add_bom',fields:[{key:'product_id',label:'Produto',type:'select',source:'products',required:true},{key:'material_id',label:'Insumo',type:'select',source:'materials',required:true},{key:'qty',label:'Consumo por unidade de produto',type:'number',min:'0.000001',required:true},{key:'loss_pct',label:'Perda prevista (%)',type:'number',min:0,max:99.99}],columns:[['material_name','Insumo'],['qty','Quantidade'],['loss_pct','Perda (%)'],['material_cost','Custo atual','money']]},

        quotes: {save:'create_quote',fields:[{key:'client_id',label:'Cliente',type:'select',source:'clients',required:true},{key:'product_id',label:'Produto',type:'select',source:'products',required:true},{key:'qty',label:'Quantidade',type:'number',min:'0.000001',required:true},{key:'fee_pct',label:'Taxas sobre venda (%)',type:'number',min:0,max:99},{key:'margin_pct',label:'Margem sobre venda (%)',type:'number',min:0,max:99}],columns:[['id','Orçamento'],['client_name','Cliente'],['product_name','Produto'],['qty','Qtd.'],['cost_total','Custo','money'],['sale_total','Preço','money'],['status','Status']]},

        orders: {columns:[['id','OS'],['client_name','Cliente'],['product_name','Produto'],['qty','Qtd.'],['status','Status']]},

        settings: {save:'update_settings',fields:[{key:'fee_pct',label:'Taxas sobre venda (%)',type:'number',min:0,max:99},{key:'margin_pct',label:'Margem sobre venda (%)',type:'number',min:0,max:99}],columns:[]}

      }

    }

  },

  computed: {
    waClosed7d(){return (this.waMetrics.encerrados||[]).reduce((n,d)=>n+(Number(d.total)||0),0)},
    waMaxClosed(){return Math.max(1,...(this.waMetrics.encerrados||[]).map(d=>Number(d.total)||0))},
    waPositiveRate(){const t=Number(this.waMetrics.total_avaliacoes)||0;return t?Math.round(100*this.waRating(1)/t):0},
    waDonutCss(){const good=this.waRating(1),bad=this.waRating(2),neutral=this.waRating(3),total=good+bad+neutral;if(!total)return '#e2e8f0';const g=good/total*100,b=(good+bad)/total*100;return `conic-gradient(#42ad50 0% ${g}%,#e45656 ${g}% ${b}%,#94a3b8 ${b}% 100%)`},

    waSelectedConversation(){return this.waConversations.find(c=>Number(c.id)===Number(this.waSelected))||null},
    waFiltered(){return this.waConversations.filter(c=>{const q=c.queue_name||'Comercial';const norm=v=>String(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();const k=norm(this.waSearch||'');return (this.waFilter==='todas'||q===this.waFilter) && (this.waStatusFilter==='todas'||(this.waStatusFilter==='ativas' ? c.status!=='encerrada':c.status===this.waStatusFilter)) && (!k || norm(String(c.display_name||'')+' '+String(c.client_name||'')+' '+String(c.phone||'')).includes(k))})},

    config() { return this.configs[this.tab] || {} },

    fields() { return this.config.fields || [] },

    columns() { return (this.config.columns || []).map(col => ({key:col[0],label:col[1],format:col[2] || ''})) },

    editable() { return Boolean(this.config.save) },

    hasActions() { return this.tab === 'quotes' || this.tab === 'orders' },
    canEditModule() { return ['clients','suppliers','materials','products'].includes(this.tab) },

    currentTitle() { const item = this.tabs.find(x=>x.id===this.tab); return item ? item.label : 'Painel' },

    filteredRows() { const term=this.searchText.trim().toLocaleLowerCase('pt-BR'); const list=Array.isArray(this.rows)?this.rows:[]; const subset=list.filter(rec=>(this.statusFilter==='all'||String(rec.status||'')===this.statusFilter) && (!term || this.columns.some(col=>String(rec[col.key]??'').toLocaleLowerCase('pt-BR').includes(term)))); if(!this.sortKey)return subset; const key=this.sortKey;const factor=this.sortAsc?1:-1;return subset.slice().sort((a,b)=>{const aa=a[key],bb=b[key];const na=Number(aa),nb=Number(bb);if(aa!=null&&bb!=null&&String(aa).trim()!==''&&String(bb).trim()!==''&&Number.isFinite(na)&&Number.isFinite(nb))return (na-nb)*factor;return String(aa??'').localeCompare(String(bb??''),'pt-BR',{numeric:true})*factor}) },
    pageCount(){return Math.max(1,Math.ceil(this.filteredRows.length/this.pageSize))},
    pagedRows(){const safePage=Math.min(this.pageNumber,this.pageCount);return this.filteredRows.slice((safePage-1)*this.pageSize,safePage*this.pageSize)},
    hasStatusColumn(){return this.columns.some(c=>c.key==='status')},
    availableStatuses(){return [...new Set((this.rows||[]).map(r=>r.status).filter(Boolean))].sort()},
    formTitle() { return this.editingId ? 'Editar cadastro' : this.tab==='settings' ? 'Configurar preços' : this.tab==='stock' ? 'Nova movimentação' : this.tab==='quotes' ? 'Novo orçamento' : 'Novo cadastro' }

  },

  mounted() {
    this.resetForm();
    this.waLoadMetrics();
    this.waMetricsTimer=setInterval(()=>{if(this.tab==='home' && document.visibilityState==='visible')this.waLoadMetrics()},30000);
    // Contingência para evento perdido após desconexão do navegador.
    this.waTimer = setInterval(() => {
      if (this.tab === 'whatsapp' && !this.waLoading && !this.waBusy && document.visibilityState === 'visible') {
        this.waLoad(true);
      }
    }, 15000);
  },
  beforeUnmount() {
    if (this.waMetricsTimer) clearInterval(this.waMetricsTimer);
    if (this.waTimer) clearInterval(this.waTimer);
    if (this.waRefreshTimer) clearTimeout(this.waRefreshTimer);
  },
  watch: {
    msg: {
      handler(value) {
        const signal=value && value.payload;
        if (!signal || signal.type !== 'tuxtech_whatsapp_changed') return;
        if (signal.eventId && signal.eventId === this.waLastSignal) return;
        this.waLastSignal=signal.eventId || null;
        if (this.tab === 'whatsapp') {
          if (this.waRefreshTimer) clearTimeout(this.waRefreshTimer);
          this.waRefreshTimer=setTimeout(() => this.waLoad(true), 250);
        } else {
          this.waUnread = {...this.waUnread, global: (this.waUnread.global||0)+1};
        }
      },
      deep: false
    }
  },
    methods: {
      async waContactRequest(path,body){const opt=body===undefined?{credentials:'same-origin',cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),credentials:'same-origin'};const r=await erpFetch(path,opt);const j=await r.json();if(!r.ok||!j.ok)throw Error(j.error||('HTTP '+r.status));return j.data},
      async waContactLoad(){if(!this.waSelected)return;const id=this.waSelected;try{const d=await this.waContactRequest('/tuxtech/contacts/'+encodeURIComponent(id));if(this.waSelected!==id)return;this.waContactPhone=d.phone;this.waContactSaved=Number(d.contact_id)>0;this.waContact={full_name:d.full_name||'',email:d.email||'',instagram:d.instagram||'',facebook:d.facebook||'',linkedin:d.linkedin||'',other_social:d.other_social||'',notes:d.notes||''};this.waContactAttachments=Array.isArray(d.attachments)?d.attachments:[]}catch(e){this.waContactError=e.message}},
      async waContactOpen(){if(!this.waSelected)return;this.waContactError='';this.waContactVisible=true;await this.waContactLoad()},
      async waContactSave(){if(!this.waSelected||this.waContactBusy)return;this.waContactError='';this.waContactBusy=true;try{await this.waContactRequest('/tuxtech/contacts/save',{conversation_id:this.waSelected,...this.waContact});await this.waContactLoad();await this.waLoad(true)}catch(e){this.waContactError=e.message}finally{this.waContactBusy=false}},
      async waContactUpload(ev){const file=ev.target.files?.[0];ev.target.value='';if(!file||!this.waContactSaved)return;this.waContactError='';if(file.size>2097152){this.waContactError='Arquivo acima do limite de 2 MB';return};this.waContactBusy=true;try{const base64=await new Promise((resolve,reject)=>{const rd=new FileReader();rd.onload=()=>resolve(String(rd.result).split(',')[1]||'');rd.onerror=()=>reject(Error('Falha ao ler o arquivo'));rd.readAsDataURL(file)});await this.waContactRequest('/tuxtech/contacts/attach',{conversation_id:this.waSelected,filename:file.name,mimetype:file.type||'application/octet-stream',base64});await this.waContactLoad()}catch(e){this.waContactError=e.message}finally{this.waContactBusy=false}},
      waContactDownload(f){if(!this.waSelected)return;window.open('/tuxtech/contact-attachment/'+encodeURIComponent(this.waSelected)+'/'+encodeURIComponent(f.id),'_blank','noopener,noreferrer')},
      async waContactDelete(f){if(!this.waSelected||this.waContactBusy||!confirm('Excluir este anexo?'))return;this.waContactBusy=true;this.waContactError='';try{await this.waContactRequest('/tuxtech/contacts/delete-attachment',{conversation_id:this.waSelected,attachment_id:f.id});await this.waContactLoad()}catch(e){this.waContactError=e.message}finally{this.waContactBusy=false}},

      waRating(r){const x=(this.waMetrics.avaliacoes||[]).find(v=>Number(v.rating)===r);return x?(Number(x.total)||0):0},
      async waLoadMetrics(){if(this.waMetricsLoading)return;this.waMetricsLoading=true;this.waMetricsError='';try{const r=await erpFetch('/tuxtech/wa/metrics',{cache:'no-store',credentials:'same-origin'});const j=await r.json();if(!r.ok||!j.ok)throw new Error(j.error||('HTTP '+r.status));this.waMetrics={encerrados:Array.isArray(j.data?.encerrados)?j.data.encerrados:[],avaliacoes:Array.isArray(j.data?.avaliacoes)?j.data.avaliacoes:[],atualmente_encerrados:Number(j.data?.atualmente_encerrados)||0,total_avaliacoes:Number(j.data?.total_avaliacoes)||0}}catch(e){this.waMetricsError=e.message}finally{this.waMetricsLoading=false}},

      async waGet(url){const r=await erpFetch(url,{credentials:'same-origin',cache:'no-store'});const j=await r.json();if(!r.ok||!j.ok)throw Error(j.message||j.error||('Erro HTTP '+r.status));return Array.isArray(j.data)?j.data:[]},
      async waLoad(silent=false){
        if(this.waLoading) return;
        this.waLoading=true;
        if(!silent) this.waError='';
        try {
          const previous=new Map(this.waConversations.map(c=>[String(c.id),c.last_message_at]));
          const fresh=await this.waGet('/tuxtech/wa/conversations');
          if(this.waInitialLoaded){
            let added=0;
            for(const c of fresh){
              const id=String(c.id), older=previous.get(id);
              if(older !== undefined && String(older) !== String(c.last_message_at)){
                if(c.id !== this.waSelected){this.waUnread={...this.waUnread,[id]:(this.waUnread[id]||0)+1};added++}
              } else if(older === undefined){added++}
            }
            if(added && this.waSoundEnabled) this.waPlaySound();
          }
          this.waConversations=fresh;
          this.waInitialLoaded=true;
          this.waUnread={...this.waUnread,global:0};
          if(this.waSelected){const c=fresh.find(x=>x.id===this.waSelected);if(c)await this.waOpen(c,true)}
        } catch(e){if(!silent)this.waError=e.message;else console.warn('WhatsApp: falha ao sincronizar',e)}
        finally {this.waLoading=false}
      },
      async waOpen(c,silent=false){
        const changed=this.waSelected!==c.id;
        this.waSelected=c.id;
        this.waSelectedName=c.client_name||c.display_name||c.phone||'Contato';
        this.waTargetQueue=c.queue_name||'Comercial';
        this.waUnread={...this.waUnread,[String(c.id)]:0};
        if(!silent)this.waError='';
        try{
          const rows=await this.waGet('/tuxtech/wa/messages?conversation_id='+encodeURIComponent(c.id));
          const oldLast=this.waMessages.length?this.waMessages[this.waMessages.length-1].id:null;
          this.waMessages=rows.reverse();
          const newLast=this.waMessages.length?this.waMessages[this.waMessages.length-1].id:null;
          if(changed||oldLast!==newLast){this.$nextTick(()=>{const el=this.$el?.querySelector('.tux-wa-thread');if(el)el.scrollTop=el.scrollHeight})}
        }catch(e){if(!silent)this.waError=e.message}
      },
      waPlaySound(){try{const C=window.AudioContext||window.webkitAudioContext;if(!C)return;const ctx=new C();const osc=ctx.createOscillator();const gain=ctx.createGain();osc.frequency.value=740;gain.gain.value=0.045;osc.connect(gain);gain.connect(ctx.destination);osc.start();osc.stop(ctx.currentTime+0.12);osc.onended=()=>ctx.close()}catch(e){}},
      async waPost(url,data){const r=await erpFetch(url,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify(data)});let j;try{j=await r.json()}catch(e){throw Error('Resposta inválida do servidor ('+r.status+')')}if(!r.ok||!j.ok)throw Error(j.message||j.error||('Erro HTTP '+r.status));return j},
      waChooseFile(e){this.waFile=e.target.files?.[0]||null},
      async waSend(){if(!this.waSelectedConversation||this.waBusy)return;this.waError='';this.waNotice='';this.waBusy=true;try{let data={conversation_id:this.waSelected,kind:this.waKind,text:this.waText.trim()};if(this.waKind!=='text'){if(!this.waFile)throw Error('Selecione um arquivo');if(this.waFile.size>(this.waKind==='audio'||this.waKind==='video'?16:2)*1024*1024)throw Error('Arquivo acima do limite de '+(this.waKind==='audio'||this.waKind==='video'?16:2)+' MB');let f=this.waFile;data.fileName=f.name;data.mimetype=f.type||'application/octet-stream';data.media=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(Error('Erro ao ler arquivo'));reader.readAsDataURL(f)})}await this.waPost('/tuxtech/wa/send',data);this.waText='';this.waFile=null;this.waKind='text';this.waNotice='Mensagem enviada para a Evolution API';await this.waLoad()}catch(e){this.waError=e.message}finally{this.waBusy=false}},
      async waManage(action){if(!this.waSelectedConversation||this.waBusy)return;if(action==='close'&&!confirm('Finalizar este atendimento e enviar automaticamente a pesquisa de avaliação (Bom / Ruim / Indiferente) ao cliente?'))return;this.waBusy=true;this.waError='';this.waNotice='';try{await this.waPost('/tuxtech/wa/manage',{conversation_id:this.waSelected,action,queue_name:this.waTargetQueue});this.waNotice=action==='transfer'?'Conversa transferida':action==='close'?'Atendimento finalizado e pesquisa confirmada pela Evolution API.':'Atendimento reaberto';await this.waLoad()}catch(e){this.waError=e.message}finally{this.waBusy=false}},
      waDate(value){try{return new Date(value).toLocaleString('pt-BR')}catch(e){return ''}},


    changeSort(key){if(this.sortKey===key)this.sortAsc=!this.sortAsc;else{this.sortKey=key;this.sortAsc=true}this.pageNumber=1},
    statusClass(value){const v=String(value||'').toLowerCase();if(['concluida','aprovado','aprovada','entregue'].includes(v))return 'tux-status-ok';if(['cancelada','cancelado','recusado'].includes(v))return 'tux-status-danger';if(['rascunho','aguardando'].includes(v))return 'tux-status-muted';return 'tux-status-progress'},
    resetForm() {

      this.form={name:'',document:'',phone:'',email:'',address:'',notes:'',unit:'un',purchase_unit:'un',factor:1,cost:0,minimum:0,supplier_id:'',material_id:'',product_id:'',client_id:'',kind:'entrada',qty:1,unit_cost:0,reason:'Movimentação registrada no ERP',labor_cost:0,fixed_cost:0,loss_pct:0,fee_pct:4,margin_pct:25}

    },

    openNew(){this.editingId=null;this.resetForm();this.formOpen=true},
    closeForm(){this.editingId=null;this.resetForm();this.formOpen=false},
    editRecord(record){
      if(!this.canEditModule || this.loading || this.saving) return;
      this.resetForm();
      this.editingId=record.id;
      for(const field of this.fields){if(Object.prototype.hasOwnProperty.call(record,field.key))this.form[field.key]=record[field.key] ?? '';}
      this.formOpen=true;
      this.$nextTick(()=>{const panel=this.$el && this.$el.querySelector('.tux-form-panel');if(panel)panel.scrollIntoView({behavior:'smooth',block:'nearest'});});
    },
    fieldOptions(field) { return this[field.source] || [] },

    navigate(next) {
      if (next === this.tab) return;
      // V4.6: a rolagem agora pertence ao documento, não a tux-main.
      this.tab=next; this.rows=[]; this.notice=''; this.failed=false;
      this.$nextTick(() => { const pane=this.$el && this.$el.querySelector('.tux-workspace'); if(pane) pane.scrollTop=0; });
      this.searchText=''; this.sortKey=''; this.statusFilter='all';
      this.pageNumber=1; this.formOpen=(next==='settings'); this.editingId=null; this.resetForm();
      this.$nextTick(() => {
        this.resetPageScroll();
        (next==='whatsapp' ? this.waLoad() : this.refresh()).finally(() => this.$nextTick(() => this.resetPageScroll()));
      });
    },
    resetPageScroll() {
      // Reposiciona o scroll real, inclusive quando o Dashboard usa um wrapper.
      const root=this.$el;
      let node=root;
      while (node && node !== document.body) {
        if (node.scrollTop > 0) node.scrollTop=0;
        node=node.parentElement;
      }
      if (document.scrollingElement) document.scrollingElement.scrollTop=0;
      document.documentElement.scrollTop=0;
      document.body.scrollTop=0;
      window.scrollTo({top:0,left:0,behavior:'instant'});
    },

    async api(action,data={}) {

      const controller=new AbortController(); const timer=setTimeout(()=>controller.abort(),12000)

      try {

        const res=await erpFetch('/tuxtech/api/'+encodeURIComponent(action),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:controller.signal})

        const txt=await res.text(); let json

        try { json=JSON.parse(txt) } catch(e) { throw new Error('A API não retornou JSON (HTTP '+res.status+')') }

        if (!res.ok || json.ok!==true) throw new Error(json.error || 'Falha HTTP '+res.status)

        return json.data

      } catch(err) { if(err.name==='AbortError') throw new Error('Tempo limite de 12 segundos excedido'); throw err }

      finally { clearTimeout(timer) }

    },

    async loadCatalogs() {

      const values=await Promise.all(['clients','suppliers','materials','products'].map(t=>this.api(t)))

      this.clients=values[0] || []; this.suppliers=values[1] || []; this.materials=values[2] || []; this.products=values[3] || []

    },

    async refresh() {

      if(this.loading || this.saving) return

      this.loading=true; this.notice=''; this.failed=false; const current=this.tab

      try {

        if(current==='home'){this.stats=(await this.api('summary'))[0] || {};await this.waLoadMetrics()}

        else if(current==='settings') { const s=(await this.api('settings'))[0]; if(s){this.form.fee_pct=s.fee_pct;this.form.margin_pct=s.margin_pct} }

        else if(current==='bom'){await this.loadCatalogs();this.rows=this.selectedProduct ? await this.api('bom',{product_id:this.selectedProduct}):[]}

        else {

          if(['materials','stock','quotes'].includes(current)) await this.loadCatalogs()

          this.rows=await this.api(current==='stock'?'movements':current)

          if(current==='quotes') { const s=(await this.api('settings'))[0];if(s){this.form.fee_pct=s.fee_pct;this.form.margin_pct=s.margin_pct} }

        }

      } catch(err){this.failed=true;this.notice='Não foi possível carregar: '+err.message}

      finally{this.loading=false}

    },

    async loadBom() {

      try{this.rows=this.selectedProduct ? await this.api('bom',{product_id:this.selectedProduct}):[];this.failed=false;this.notice=''}

      catch(err){this.failed=true;this.notice='Erro na composição: '+err.message}

    },

    async save() {

      if(!this.editable || this.saving || this.loading) return

      if(this.tab==='quotes' && Number(this.form.fee_pct)+Number(this.form.margin_pct)>=100){this.failed=true;this.notice='Taxas + margem devem somar menos de 100%';return}

      this.saving=true;this.notice='';this.failed=false

      try {

        const oldTab=this.tab; const p=this.form.product_id

        const updateActions={clients:'update_client',suppliers:'update_supplier',materials:'update_material',products:'update_product'};
        const action=this.editingId ? updateActions[this.tab] : this.config.save;
        if(!action)throw new Error('Edição indisponível neste módulo');
        await this.api(action,this.editingId ? {...this.form,id:this.editingId} : {...this.form})

        this.resetForm();this.editingId=null;if(oldTab==='bom')this.selectedProduct=p;this.formOpen=false

        this.saving=false;await this.refresh()

        if(!this.failed)this.notice='✓ Alterações registradas no PostgreSQL.'

      } catch(err) {this.failed=true;this.notice='Erro ao salvar: '+err.message}

      finally {this.saving=false}

    },

    canAct(record){return this.tab==='quotes' ? record.status==='rascunho' : record.status!=='concluida' && record.status!=='cancelada'},

    async perform(record) {

      const quote=this.tab==='quotes';const question=quote?'Aprovar orçamento e criar a OS?':'Concluir a OS e baixar os materiais previstos do estoque?'

      if(!await this.uxAsk({title:'Confirmar operação',description:question,confirmLabel:'Confirmar'}))return

      try {this.saving=true;await this.api(quote?'approve_quote':'finish_order',{id:record.id});this.saving=false;await this.refresh();if(!this.failed)this.notice='✓ Operação confirmada no banco.'}

      catch(err){this.failed=true;this.notice='Erro na operação: '+err.message}

      finally{this.saving=false}

    },

    formatValue(v,type){if(v==null)return '—';if(type==='money')return Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});if(type==='date')return new Date(v).toLocaleString('pt-BR');return String(v)}

  }

}


// Formulários nativos do Dashboard; toda autorização e cálculo são repetidos no Node-RED.
app.methods.prepareForms=function(){
 const p=this.page,c=this.component,r=this.route.split('?')[0],today=new Date().toISOString().slice(0,10),month=today.slice(0,7);this.forms=[];
 const add=(key,title,endpoint,model,fields,method='POST',extra={})=>this.forms.push({key,title,endpoint,model,fields,method,...extra});
 const text=(k,l)=>field(k,l),check=(k,l)=>field(k,l,'checkbox'),date=(k,l)=>field(k,l,'date'),pass=(k,l)=>field(k,l,'password',{required:true});
 const roles=()=>field('roles','Permissões','multiselect',{options:this.roleNames});
 if(c.startsWith('auth/')){
  if(c==='auth/login')add('login','Entrar','/login',{email:'',password:'',remember:false},[field('email','E-mail','email',{required:true}),pass('password','Senha'),check('remember','Manter conectado')]);
  if(c==='auth/register')add('register','Criar conta','/register',{name:'',email:'',password:'',password_confirmation:''},[text('name','Nome'),field('email','E-mail','email'),pass('password','Senha'),pass('password_confirmation','Confirmar senha'),text('setup_token','Código de instalação (primeiro administrador)'),text('invite_token','Código do convite (novos integrantes)')]);
  if(c==='auth/forgot-password')add('forgot','Enviar recuperação','/forgot-password',{email:''},[field('email','E-mail','email')]);
  if(c==='auth/reset-password')add('reset','Redefinir senha','/reset-password',{email:p.email||'',token:p.token||r.split('/').pop(),password:'',password_confirmation:''},[field('email','E-mail','email'),pass('password','Nova senha'),pass('password_confirmation','Confirmar senha')]);
  if(c==='auth/verify-email')add('verify','Reenviar confirmação','/email/verification-notification',{},[]);
  if(c==='auth/confirm-password')add('confirm','Confirmar identidade','/user/confirm-password',{password:''},[pass('password','Senha atual')]);
  if(c==='auth/two-factor-challenge')add('challenge','Verificar acesso','/two-factor-challenge',{code:'',recovery_code:''},[text('code','Código do autenticador'),text('recovery_code','Ou código de recuperação')], 'POST',{transform:d=>d.recovery_code?{recovery_code:d.recovery_code}:{code:d.code}});
 }
 if(c==='catalogs/form'){const model={};for(const f of p.fields)model[f.key]=p.record?.[f.key]??f.default??'';if(p.record){model.reason='';model.revision=p.record.revision||0;}add('catalog','Salvar cadastro','/cadastros/'+p.catalog+(p.record?'/'+p.record.id:''),model,[...p.fields,...(p.record?[reason()]:[])],p.record?'PUT':'POST');}
 if(c==='catalogs/show'&&p.canWrite)add('status',p.record.active?'Arquivar cadastro':'Reativar cadastro',r+'/status',{active:!p.record.active,revision:p.record.revision||0,reason:''},[reason()],'PATCH');
 if(c==='inventory/index'&&p.canAdmin)add('stockPolicy','Política de estoque','/estoque/politica',{allow_negative_stock:p.allowNegative,reason:''},[check('allow_negative_stock','Permitir saldo negativo'),reason()],'PUT');
 if(c==='inventory/show'&&p.canWrite){
  add('movement','Movimentar / contar estoque',r+'/movimentos',{...request(),kind:'entrada',unit_id:p.material.storage_unit_id,quantity:'',total_cost:'',reference:'',negative_exception:false,expected_last_id:p.balance.last_id},[select('kind','Movimento',{entrada:'Entrada',saida:'Saída'}),lookup('unit_id','Unidade','units'),decimal('quantity','Quantidade'),decimal('total_cost','Custo total da entrada'),text('reference','Referência'),check('negative_exception','Exceção autorizada de saldo negativo'),reason()]);
  add('conversion','Cadastrar conversão',r+'/conversoes',{from_unit_id:p.material.purchase_unit_id,source_quantity:'1',target_quantity:'',kind:'embalagem',notes:''},[lookup('from_unit_id','Unidade de origem','units'),decimal('source_quantity','Quantidade de origem'),decimal('target_quantity','Quantidade correspondente em armazenamento'),select('kind','Tipo',{embalagem:'Embalagem',medida:'Equivalência de medidas',densidade:'Densidade medida',rendimento:'Rendimento'}),text('notes','Justificativa da equivalência (mínimo 5 caracteres)')]);
  add('reserve','Reservar estoque',r+'/reservas',{request_id:uuid(),quantity:'',reference:''},[decimal('quantity','Quantidade reservada'),text('reference','Referência')]);
  for(const row of this.recordRows(p.reservations).filter(x=>!x.released_at))add('release-'+row.id,'Liberar reserva #'+row.id,'/estoque/reservas/'+row.id+'/liberar',{reason:''},[reason()]);
  for(const row of this.recordRows(p.movements).filter(x=>x.kind!=='estorno'&&!x.reversal_of))add('reverse-'+row.id,'Estornar movimento #'+row.id,'/estoque/movimentos/'+row.id+'/estornar',{reason:''},[reason()]);
 }
 if(c==='purchasing/form'||c==='purchasing/create')add('purchase','Criar compra','/compras',{request_id:p.requestId,supplier_id:'',expected_date:'',freight:'0',other_costs:'0',notes:'',items:[]},[lookup('supplier_id','Fornecedor','suppliers'),date('expected_date','Previsão de recebimento'),decimal('freight','Frete'),decimal('other_costs','Outros custos'),text('notes','Observações'),arrayField('items','Itens de compra',[lookup('material_id','Insumo','materials'),decimal('quantity','Quantidade na unidade de compra'),decimal('unit_price','Preço unitário')],()=>({material_id:'',quantity:'1',unit_price:''}))]);
 if(c==='purchasing/show'){
  if(p.order.status==='rascunho')add('confirm','Confirmar compra',r+'/situacao',{...request(),action:'confirmar'},[reason()]);
  if(['rascunho','enviado','parcial'].includes(p.order.status))add('cancel','Cancelar saldo da compra',r+'/situacao',{...request(),action:'cancelar'},[reason()]);
  if(['enviado','parcial'].includes(p.order.status))add('receive','Recebimento parcial / total',r+'/recebimentos',{request_id:p.requestId,notes:'',items:p.items.map(i=>({id:i.id,name:i.material_name,quantity:'0'}))},[text('notes','Observações'),arrayField('items','Itens recebidos',[decimal('quantity','Quantidade recebida agora')],()=>({}),0)]);
 }
 if(c==='production-costs/form'){
  const fs=[text('name','Nome'),text('notes','Observações')];if(p.kind==='despesas')fs.push(field('month','Competência','month'),field('cost_center','Centro de custo'),decimal('amount','Valor mensal'),decimal('business_percent','Parcela empresarial (%)'),decimal('excluded_amount','Valor excluído'));if(p.kind==='operacoes')fs.push(decimal('hourly_rate','Custo por hora'));if(p.kind==='produtos')fs.push(text('sku','Código interno'));if(p.record)fs.push(reason());
  add('cost','Salvar cadastro','/producao-cadastros/'+p.kind+(p.record?'/'+p.record.id:''),{name:'',notes:'',month:p.month,amount:'',business_percent:'100',excluded_amount:'0',hourly_rate:'',sku:'',...p.record,revision:p.record?.revision||1,reason:''},fs,p.record?'PUT':'POST');
 }
 if(c==='production-costs/index'&&p.kind==='despesas'&&p.canWrite)add('capacity','Capacidade produtiva','/custos/capacidade',{month:p.filters.month,productive_hours:p.summary?.hours||'',revision:p.summary?.revision||0,reason:''},[field('month','Competência','month'),decimal('productive_hours','Horas produtivas mensais'),reason()],'PUT');
 if(c==='production-costs/show'&&p.canWrite)add('costStatus',p.record.active?'Arquivar':'Reativar',r+'/status',{active:!p.record.active,revision:p.record.revision||0,reason:''},[reason()],'PATCH');
 if(c==='production-costs/recipe')add('recipe','Salvar nova versão da ficha',r,{expected_version:p.recipe?.version||0,notes:'',rework_percent:'0',materials:[],operations:[],extras:[],...p.recipe?.definition,reason:''},[decimal('rework_percent','Retrabalho (%)'),text('notes','Observações'),arrayField('materials','Materiais',materialRecipeFields,defaultsMaterial),arrayField('operations','Operações',[lookup('operation_id','Operação','operations'),decimal('setup_minutes','Preparação por lote (min)'),decimal('minutes_per_unit','Tempo por unidade (min)')],()=>({operation_id:'',setup_minutes:'0',minutes_per_unit:'1'})),arrayField('extras','Custos adicionais',[text('name','Descrição'),select('basis','Base',{unidade:'Por unidade',lote:'Por lote'}),decimal('amount','Valor')],()=>({name:'',basis:'lote',amount:''})),reason()]);
 if((c==='quotes/policy'||c==='pricing/policy')&&p.canWrite)add('policy','Salvar precificação','/precificacao',{revision:0,tax_percent:'0',payment_percent:'0',other_percent:'0',target_margin:'30',minimum_margin:'10',...p.policy,reason:''},[...parameters,reason()],'PUT');
 if(c==='quotes/form'){
  const initial=p.initial||{};add('quote','Salvar orçamento',p.quote?'/orcamentos/'+p.quote.id+'/revisoes':'/orcamentos',{request_id:p.requestId,expected_revision:p.quote?.revision||0,customer_id:'',title:'',valid_until:p.defaultValidity,month,policy_revision:p.policy?.revision,override_policy:false,override_reason:'',parameters:{...p.policy},items:[],selling_price:'',discount:'0',market_price:'',shipping_cost:'0',shipping_charge:'0',...initial,request_id:p.requestId,expected_revision:p.quote?.revision||0,policy_revision:p.policy?.revision,reason:''},[lookup('customer_id','Cliente','customers'),text('title','Título'),date('valid_until','Validade'),field('month','Competência de custos','month'),arrayField('items','Produtos',[lookup('product_id','Produto','products'),field('version','Versão da ficha','recipe-version'),decimal('quantity','Quantidade'),field('adjustments','Personalizar ficha neste orçamento','quote-adjustments')],()=>({product_id:'',version:'',quantity:'1',adjustments:{}})),decimal('selling_price','Preço de venda manual (opcional)'),decimal('discount','Desconto'),decimal('market_price','Referência de mercado'),decimal('shipping_cost','Custo do frete'),decimal('shipping_charge','Frete cobrado'),...(p.canOverride?[check('override_policy','Usar parâmetros específicos'),text('override_reason','Justificativa dos parâmetros'),field('parameters','Parâmetros específicos','object',{fields:parameters})]:[]),reason()], 'POST',{transform:d=>({...d,parameters:this.normalize(d.parameters,parameters)})});
 }
 if(c==='quotes/show'){
  if(!['aprovado','recusado','expirado'].includes(p.quote.status)){add('releaseQuote','Liberar orçamento',r+'/liberar',{revision:p.quote.revision,reason:''},[reason()]);add('linkQuote','Gerar link público de aprovação',r+'/aprovar/link',{revision:p.quote.revision},[]);add('revokeQuote','Revogar link público',r+'/aprovar/cancelar',{revision:p.quote.revision},[]);}
 }
 if(c==='quotes/approval')add('approve','Responder proposta',r,{decision:'aprovado',name:'',email:'',confirmed:false,observations:''},[select('decision','Decisão',{aprovado:'Aprovar proposta',recusado:'Recusar proposta'}),text('name','Seu nome'),field('email','E-mail','email'),text('observations','Observações'),check('confirmed','Li a proposta e confirmo minha decisão')]);
 if(c==='orders/show'&&this.canWork){const w=p.workflow,base=r+'/fluxo/';
  add('transition','Alterar etapa',r+'/situacao',{...request(),expected_status:p.order.status,status:'em_producao'},[select('status','Nova etapa',{fila:'Fila',em_producao:'Em produção',aguardando_material:'Aguardando material',aguardando_aprovacao:'Aguardando aprovação'}),reason()]);
  add('plan','Planejar produção',base+'plan',{...request(),assignee_id:w.plan?.assignee_id||'',priority:w.plan?.priority||'normal',production_days:w.plan?.production_days||w.defaultDays,urgent_date:'',capacity_confirmed:false,revision:w.plan?.revision||0},[lookup('assignee_id','Responsável','workflowTeam'),select('priority','Prioridade',{normal:'Normal',alta:'Alta',urgente:'Urgente'}),field('production_days','Dias de produção','number'),date('urgent_date','Prazo urgente'),check('capacity_confirmed','Confirmei a capacidade para o prazo'),reason()]);p.workflowTeam=w.team;
  add('art','Enviar nova versão da arte',base+'art',{...request(),expected_version:w.arts?.[0]?.version||0,file:null},[field('file','Arquivo de arte','file',{accept:'.pdf,.png,.jpg,.jpeg,.webp'}),text('notes','Observações'),reason()]);
  add('artLink','Gerar aprovação pública de arte',r+'/arte/link',{},[]);
  if(w.canAdmin)add('substitute','Substituir insumo na OS',base+'substitute',{...request(),material_revision:p.order.material_revision||0,original_material_id:'',replacement_material_id:'',quantity:'',specification_unchanged:true,customer_approved:false,approval_reference:'',confirmed:false},[lookup('original_material_id','Insumo da composição atual','executionMaterials'),lookup('replacement_material_id','Insumo substituto','materials'),decimal('quantity','Quantidade do substituto na unidade de armazenamento'),check('specification_unchanged','Substituto equivalente: mantém especificação, qualidade e prazo'),check('customer_approved','Cliente aprovou a mudança de especificação'),text('approval_reference','Referência da aprovação do cliente (se houver mudança)'),check('confirmed','Autorizo ajustar as reservas e a composição somente desta OS'),reason()]);p.executionMaterials=(p.plannedMaterials||[]).map(x=>({...x,id:x.material_id}));
  add('orderReserve','Reservar material para esta OS',base+'reserve',{...request(),material_id:'',quantity:''},[lookup('material_id','Material','materials'),decimal('quantity','Quantidade na unidade de armazenamento'),reason()]);
  for(const x of w.reservations||[])if(!x.released_at)add('orderRelease'+x.id,'Liberar reserva #'+x.id,base+'release',{...request(),reservation_id:x.id},[reason()]);
  add('consume','Registrar consumo real / perda',r+'/consumos',{...request(),material_id:'',kind:'consumo',production_stage:'',quantity:'',negative_exception:false},[lookup('material_id','Material','materials'),select('kind','Tipo',{consumo:'Consumo',perda:'Perda'}),text('production_stage','Etapa'),decimal('quantity','Quantidade'),check('negative_exception','Exceção de estoque autorizada'),reason()]);
  add('checkAdd','Adicionar item ao checklist',base+'check_add',{...request(),label:''},[text('label','Descrição'),reason()]);
  for(const x of w.checklist||[])add('check'+x.id,x.label,base+'check',{...request(),item_id:x.id,checked:!x.checked},[check('checked','Concluído'),reason()]);
  add('time','Apontar tempo trabalhado',base+'time',{...request(),worker_id:'',worked_on:today,stage:'',minutes:'',notes:''},[lookup('worker_id','Profissional','workflowTeam'),date('worked_on','Dia'),text('stage','Etapa'),decimal('minutes','Minutos'),text('notes','Observações'),reason()]);
  add('complete','Concluir produção',r+'/concluir',{...request(),confirmed_consumption:false,negative_exception:false,remaining:[]},[check('confirmed_consumption','Conferi o consumo real e as perdas'),check('negative_exception','Exceção de estoque autorizada'),arrayField('remaining','Consumos restantes',[lookup('material_id','Material','materials'),decimal('quantity','Quantidade'),select('kind','Tipo',{consumo:'Consumo',perda:'Perda'}),text('production_stage','Etapa')],()=>({material_id:'',quantity:'',kind:'consumo',production_stage:''})),reason()]);
  add('cancelOrder','Cancelar OS',base+'cancel',{...request(),confirmed:false},[check('confirmed','Confirmo o cancelamento e liberação das reservas'),reason()]);
  if(w.canAdmin)add('calendar','Calendário produtivo','/producao/calendario',{weekdays:w.calendar.weekdays,holidays:w.calendar.holidays,revision:w.calendar.revision,reason:''},[field('weekdays','Dias úteis','multiselect',{options:{7:'Domingo',1:'Segunda',2:'Terça',3:'Quarta',4:'Quinta',5:'Sexta',6:'Sábado'}}),field('holidays','Feriados (uma data por linha)','lines'),reason()]);
 }
 if(c==='orders/show'&&p.canProduce)for(const x of p.consumptions||[])if(!p.workflow.reversed?.includes(x.stock_movement_id))add('undoConsumption'+x.id,'Estornar consumo #'+x.id,r+'/fluxo/reverse',{...request(),consumption_id:x.id,confirmed:false},[check('confirmed','Confirmo o estorno'),reason()]);
 if(c==='orders/art-approval'&&!p.decision)add('artDecision','Responder arte',p.submitUrl||this.route,{decision:'aprovada',name:'',email:'',notes:'',confirmed:false},[select('decision','Decisão',{aprovada:'Aprovar arte',recusada:'Solicitar ajuste'}),text('name','Seu nome'),field('email','E-mail','email'),text('notes','Observações'),check('confirmed','Conferi e confirmo minha decisão')]);
 if(c==='dispatch/show'&&p.canWrite){const rev=p.dispatch?.revision||0;
  add('configure','Dados de expedição',r+'/configure',{...request(),revision:rev,method:'entrega',recipient:'',address:'',carrier:'',tracking:'',shipping_cost:'',...p.dispatch},[select('method','Forma',{entrega:'Entrega',retirada:'Retirada'}),text('recipient','Destinatário'),field('address','Endereço','textarea'),text('carrier','Transportadora'),text('tracking','Rastreio'),decimal('shipping_cost','Custo efetivo do frete'),reason()]);
  add('dispatchTransition','Separar / despachar / entregar',r+'/transition',{...request(),revision:rev,status:'separado',confirmed:false,items_checked:false,packed:false,received_by:'',proof:null},[select('status','Nova situação',{separado:'Separado',enviado:'Enviado',retirado:'Retirado',entregue:'Entregue'}),check('items_checked','Itens conferidos'),check('packed','Embalagem conferida'),check('confirmed','Confirmo a operação'),text('received_by','Recebido por'),field('proof','Comprovante para entrega','file',{accept:'.pdf,.png,.jpg,.jpeg,.webp'}),reason()]);
  add('dispatchNote','Registrar ocorrência',r+'/note',{...request(),revision:rev},[reason()]);
 }
 if(c==='reports/show'&&p.canWrite){add('extraCost','Registrar custo real',r+'/custos',{...request(),kind:'outro',amount:'',description:'',incurred_on:today,confirmed:false},[select('kind','Tipo',{operacao:'Operação',servico:'Serviço terceirizado',outro:'Outro'}),decimal('amount','Valor'),text('description','Descrição'),date('incurred_on','Competência'),check('confirmed','Confirmo este custo'),reason()]);for(const x of p.report?.entries||[])if(!x.reversal_of)add('costReverse'+x.id,'Estornar custo #'+x.id,r+'/custos',{...request(),reversal_of:x.id,confirmed:false,incurred_on:today},[check('confirmed','Confirmo o estorno'),reason()]);}
 if(c==='company'){
  if(p.canEdit){add('company','Salvar empresa','/empresa',{...p.company},[text('name','Nome'),text('document','CNPJ'),field('email','E-mail','email'),text('phone','Telefone'),field('production_days','Prazo padrão de produção (dias)','number')],'PUT');}
  add('switch','Trocar empresa','/empresa/selecionar',{company_id:p.activeCompanyId},[lookup('company_id','Empresa','companies')]);add('newCompany','Criar outra empresa','/flowfuse/company',{name:'',document:'',email:'',phone:'',production_days:5},[text('name','Nome'),text('document','Documento'),field('email','E-mail','email'),text('phone','Telefone'),field('production_days','Dias de produção','number')]);
 }
 if(c==='team'){add('invite','Convidar integrante','/equipe/convites',{email:'',roles:[]},[field('email','E-mail','email'),roles()]);for(const x of p.members||[])add('member'+x.id,'Permissões de '+x.name,'/equipe/'+x.id,{roles:x.roles,active:x.active,reason:''},[roles(),check('active','Acesso ativo'),reason()],'PUT');for(const x of p.invitations||[])add('revoke'+x.id,'Revogar convite '+x.email,'/equipe/convites/'+x.id,{},[],'DELETE');}
 if(c==='invitation'&&p.valid&&p.matches&&this.sessionUser)add('acceptInvitation','Aceitar convite',r,{},[]);
 if(c==='settings/profile'){add('profile','Salvar perfil','/settings/profile',{name:this.sessionUser?.name,email:this.sessionUser?.email},[text('name','Nome'),field('email','E-mail','email')],'PATCH');add('deleteAccount','Excluir minha conta','/settings/profile',{password:''},[pass('password','Senha atual para confirmar exclusão permanente')],'DELETE');}
 if(c==='settings/security'){
  add('password','Trocar senha','/settings/password',{current_password:'',password:'',password_confirmation:''},[pass('current_password','Senha atual'),pass('password','Nova senha'),pass('password_confirmation','Confirmar nova senha')],'PUT');
  add('twoFactor',p.twoFactorEnabled?'Desativar autenticação em duas etapas':'Ativar autenticação em duas etapas','/user/two-factor-authentication',{},[],p.twoFactorEnabled?'DELETE':'POST');
  if(p.twoFactorEnabled||p.requiresConfirmation)add('twoFactorConfirm','Confirmar código do autenticador','/user/confirmed-two-factor-authentication',{code:''},[text('code','Código')]);
  for(const x of p.passkeys||[])add('deletePasskey'+x.id,'Remover chave '+x.name,'/user/passkeys/'+x.id,{},[],'DELETE');
 }
};
app.methods.passkey=async function(register=false,confirm=false){try{if(!window.PublicKeyCredential||!navigator.credentials)throw Error('Este navegador não oferece chaves de acesso.');const base=register?'/user/passkeys':confirm?'/passkeys/confirm':'/passkeys/login';const result=await this.response(base+(register?'/options':'/options'));const options=register?PublicKeyCredential.parseCreationOptionsFromJSON(result.options):PublicKeyCredential.parseRequestOptionsFromJSON(result.options);const credential=await navigator.credentials[register?'create':'get']({publicKey:options});if(!credential)throw Error('Operação cancelada');await this.response(base,'POST',{credential:credential.toJSON(),...(register?{name:this.passkeyName||'Minha chave'}:{})});if(register)await this.visit('/settings/security');else await this.bootstrap();this.notice=register?'Chave de acesso registrada.':'Identidade confirmada.'}catch(e){this.failed=true;this.notice=e.message;if(e.status===423)await this.visit('/user/confirm-password')}};
app.methods.makeTables=function(){const p=this.page,c=this.component,t=[];const add=(title,data,columns,path)=>{if(data)t.push({title,data,columns,path})};
 if(p.records&&c!=='inventory/index')add('Registros',p.records,['name','number','title','status','active','amount','hourly_rate'],x=>c==='catalogs/index'?'/cadastros/'+p.catalog+'/'+x.id:c==='production-costs/index'?'/producao-cadastros/'+p.kind+'/'+x.id:c==='quotes/index'?'/orcamentos/'+x.id:'/compras/'+x.id);
 if(c==='purchasing/index')add('Compras',p.orders,['number','supplier_name','status','total','expected_date'],x=>'/compras/'+x.id);
 if(c==='inventory/index')add('Saldos',p.materials||p.records,['name','physical','reserved','available','average','minimum_stock'],x=>'/estoque/'+x.id);
 if(c==='inventory/show'){add('Movimentos',p.movements,['id','kind','quantity_delta','unit_cost','value_delta','balance_after','reason','created_at']);add('Conversões',p.conversions,['id','kind','source_quantity','target_quantity','notes']);add('Reservas',p.reservations,['id','quantity','reference','released_at']);}
 if(c==='orders/index'||c==='dispatch/index')add('Ordens',p.orders,['number','title','customer','status','due_date'],x=>(c==='dispatch/index'?'/expedicao/':'/os/')+x.id);
 if(c==='orders/show'){add('Materiais orçados',p.originalMaterials||p.plannedMaterials,['name','quantity','symbol','planned_cost']);add('Composição de execução',p.plannedMaterials,['name','quantity','symbol','planned_cost']);add('Substituições autorizadas',p.substitutions,['original_name','replacement_name','remaining_original_quantity','replacement_quantity','original_planned_cost','replacement_estimated_cost','estimated_difference','reason','actor','approval_reference']);add('Consumo real',p.consumptions,['id','material_name','kind','quantity','unit_symbol','total_cost','production_stage','reason']);add('Artes',p.workflow?.arts,['id','version','filename','decision','notes','created_at']);add('Checklist',p.workflow?.checklist,['id','label','checked']);add('Apontamentos',p.workflow?.times,['worker','worked_on','stage','minutes','notes']);add('Reservas da OS',p.workflow?.reservations,['id','name','quantity','released_at']);add('Histórico de produção',p.workflow?.events,['kind','reason','actor','created_at']);}
 if(c==='purchasing/show'){add('Itens',p.items,['material_name','quantity','received_quantity','unit_price','allocated_costs']);add('Recebimentos',p.receipts,['id','created_at','notes']);}
 if(c==='dispatch/show')add('Itens para conferência',p.items,['name','quantity']);
 if(c==='team'){add('Integrantes',p.members,['name','email','roles','active']);add('Convites',p.invitations,['email','roles','expires_at']);}
 if(c==='company')add('Instâncias vinculadas',this.instances,['instance_name','created_at']);
 if(c==='reports/index'){add('Ordens no período',p.report?.orders,['number','title','customer','status','revenue','recorded_cost','estimated_profit'],x=>'/relatorios/os/'+x.id);add('Estoque abaixo do mínimo',p.report?.inventory?.low,['name','physical','reserved','available','minimum_stock']);add('Materiais consumidos',p.report?.inventory?.consumed,['name','quantity','total_cost']);}
 if(c==='reports/show'){add('Materiais',p.report?.materials,['name','planned_quantity','actual_quantity','planned_cost','recorded_cost']);add('Custos reais',p.report?.entries,['id','kind','description','amount','incurred_on','reason']);add('Horas realizadas',p.report?.times,['worker','worked_on','stage','minutes']);}
 if(p.versions)add('Versões',p.versions,['version','revision','reason','created_at'],x=>this.route.split('?')[0]+'?version='+x.version);
 add('Histórico',p.history,['action','reason','actor','created_at']);add('Transições',p.events,['from_status','to_status','reason','actor','created_at']);add('Capacidade: histórico',p.capacityHistory,['hours','before','reason','actor','created_at']);add('Materiais do fornecedor',p.relatedMaterials,['name','active'],x=>'/cadastros/insumos/'+x.id);return t;
};

app.methods.generateRecoveryCodes=async function(){try{const codes=await this.response('/user/two-factor-recovery-codes','POST',{});this.twoFactor.codes=codes;this.notice='Guarde estes códigos. Eles serão exibidos somente nesta geração.'}catch(e){this.notice=e.message;this.failed=true;if(e.status===423)await this.visit('/user/confirm-password')}};

// Shared by the generated dashboard and the active dashboard update.
app.methods.startContactConversation=async function(contact){
 if(this.busy)return;
 this.busy=true;this.failed=false;this.notice='';
 try{
  const result=await this.response('/contatos/'+encodeURIComponent(contact.id)+'/conversa','POST',{});
  this.busy=false;
  await this.visit(result.redirect);
 }catch(e){this.failed=true;this.notice=e.message}
 finally{this.busy=false}
};
const visitBeforeContacts=app.methods.visit;
app.methods.visit=async function(url,initial=false){
 const path=this.path(url);
 if(path.split('?')[0]!=='/whatsapp')return visitBeforeContacts.call(this,url,initial);
 if(this.busy)return;
 this.busy=true;this.sidebarOpen=false;this.failed=false;this.notice='';this.errors={};
 try{
  this.route=path;this.component='whatsapp';this.tab='whatsapp';this.forms=[];this.preview=null;
  // Keep shared permissions and company context without showing the previous page's records.
  const waMenuContext=await this.response('/empresa');if(waMenuContext.redirect){this.busy=false;await this.visit(waMenuContext.redirect,initial);return}this.page=waMenuContext.props||{};this.sessionUser=this.page.auth?.user||this.sessionUser;
  const shared=['auth','companies','activeCompanyId','canManageTeam','canQuote','canManageStock','canReadProductionCosts','canDispatch','catalogPermissions'];
  this.page=Object.fromEntries(shared.filter(k=>k in this.page).map(k=>[k,this.page[k]]));
  const id=new URLSearchParams(path.split('?')[1]||'').get('conversation_id');
  if(id){this.waSearch='';this.waFilter='todas';this.waStatusFilter='ativas';this.waSelected=null;this.waMessages=[]}
  await this.waLoad(false);
  if(this.waError)throw Error(this.waError);
  if(id){
   let conversation=this.waConversations.find(c=>String(c.id)===String(id));
   if(!conversation){
    const selected=await this.waGet('/tuxtech/wa/conversations?conversation_id='+encodeURIComponent(id));
    conversation=selected.find(c=>String(c.id)===String(id));
    if(conversation)this.waConversations=[conversation,...this.waConversations];
   }
   if(!conversation)throw Error('Conversa não encontrada. Atualize o atendimento.');
   await this.waOpen(conversation);
  }
  document.title='Atendimento WhatsApp — TuxTech';
  if(!initial){const u=new URL(location.href);u.searchParams.set('erp',this.endpoint(path));history.replaceState({},'',u)}
  this.$nextTick(()=>this.$refs.workspace?.scrollIntoView({block:'start',behavior:'instant'}));
 }catch(e){this.failed=true;this.notice=e.message}
 finally{this.busy=false}
};

// Reconnect the existing metrics to the V11 dashboard lifecycle.
const visitBeforeAttendanceMetrics=app.methods.visit;
app.methods.visit=async function(url,initial=false){
 await visitBeforeAttendanceMetrics.call(this,url,initial);
 if(this.sessionUser&&this.component==='dashboard'&&this.page.canQuote)await this.waLoadMetrics();
};
const mountedBeforeAttendanceMetrics=app.mounted;
app.mounted=function(){
 mountedBeforeAttendanceMetrics.call(this);
 this.waMetricsTimer=setInterval(()=>{
  if(this.sessionUser&&this.component==='dashboard'&&this.page.canQuote&&document.visibilityState==='visible')this.waLoadMetrics();
 },30000);
};
const unmountBeforeAttendanceMetrics=app.beforeUnmount;
app.beforeUnmount=function(){
 if(this.waMetricsTimer)clearInterval(this.waMetricsTimer);
 unmountBeforeAttendanceMetrics?.call(this);
};
app.methods.waLoadMetrics=async function(){
 if(this.waMetricsLoading)return;
 this.waMetricsLoading=true;this.waMetricsError='';
 try{
  const r=await erpFetch('/tuxtech/wa/metrics',{cache:'no-store',credentials:'same-origin'});
  const j=await r.json();
  if(!r.ok||!j.ok)throw Error(j.error||j.message||('HTTP '+r.status));
  if(!Array.isArray(j.data?.encerrados)||!Array.isArray(j.data?.avaliacoes))throw Error('Resposta dos indicadores em formato inesperado.');
  this.waMetrics={encerrados:j.data.encerrados,avaliacoes:j.data.avaliacoes,atualmente_encerrados:Number(j.data.atualmente_encerrados)||0,total_avaliacoes:Number(j.data.total_avaliacoes)||0};
 }catch(e){this.waMetricsError=e.message}
 finally{this.waMetricsLoading=false}
};

app.methods.loadTwoFactor=async function(){try{const qr=await this.response('/user/two-factor-qr-code');const secret=await this.response('/user/two-factor-secret-key');const codes=await this.response('/user/two-factor-recovery-codes');this.twoFactor={qr:qr.svg||'',secret:secret.secretKey||'',codes:Array.isArray(codes)?codes:[]}}catch(e){this.notice=e.message;this.failed=true}};
const originalData=app.data;app.data=function(){return {...legacy.data.call(this),...originalData.call(this),calculation:{version:1,quantity:'1',month:new Date().toISOString().slice(0,7)},twoFactor:{qr:'',secret:'',codes:[]},passkeyName:''}};app.methods={...legacy.methods,...app.methods};app.watch=legacy.watch;const kanbanData=app.data;
app.data=function(){return {...kanbanData.call(this),kanbanDragged:null,kanbanTarget:null,kanbanSuppressClick:false}};
app.methods.kanbanCanMove=function(order,status){const allowed={fila:['em_producao','aguardando_material','aguardando_aprovacao'],em_producao:['fila','aguardando_material','aguardando_aprovacao'],aguardando_material:['em_producao'],aguardando_aprovacao:['em_producao']};return !!this.page.canProduce&&!this.busy&&!!allowed[order?.status]?.includes(status)};
app.methods.kanbanStart=function(event,order){if(!this.page.canProduce||this.busy||['concluida','cancelada'].includes(order.status)){event.preventDefault();return}this.kanbanDragged={id:order.id,status:order.status};this.kanbanSuppressClick=true;event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',String(order.id))};
app.methods.kanbanEnd=function(){this.kanbanDragged=null;this.kanbanTarget=null;setTimeout(()=>{this.kanbanSuppressClick=false},100)};
app.methods.kanbanOver=function(event,status){if(this.kanbanCanMove(this.kanbanDragged,status)){event.preventDefault();event.dataTransfer.dropEffect='move';this.kanbanTarget=status}};
app.methods.kanbanOpen=function(order){if(!this.kanbanSuppressClick&&!this.busy)this.visit('/os/'+order.id)};
app.methods.kanbanDrop=async function(event,status){const dragged=this.kanbanDragged;if(!this.kanbanCanMove(dragged,status))return;event.preventDefault();this.busy=true;this.failed=false;this.notice='';this.errors={};try{await this.response('/os/'+dragged.id+'/situacao','POST',{request_id:uuid(),status,expected_status:dragged.status,reason:'Movimentação pelo arrastar e soltar no Kanban'});this.busy=false;await this.visit(this.route);this.notice='OS movida para '+this.statuses[status]+'.'}catch(e){this.failed=true;this.notice=e.message;this.errors=e.fields||{};}finally{this.busy=false;this.kanbanEnd()}};

const navigationData=app.data;
app.data=function(){return {...navigationData.call(this),navigationLoading:false,pendingNavigation:null}};
const navigationVisit=app.methods.visit;
app.methods.visit=async function(url,initial=false){
 if(this.busy){if(this.navigationLoading)this.pendingNavigation={url,initial};return}
 this.navigationLoading=true;
 try{return await navigationVisit.call(this,url,initial)}finally{
  this.navigationLoading=false;const next=this.pendingNavigation;this.pendingNavigation=null;
  if(next&&this.sessionUser)await this.visit(next.url,next.initial);
 }
};

const loginData=app.data;
app.data=function(){return {...loginData.call(this),loginShowPassword:false}};

// Structured presentation of domain snapshots; never concatenate nested records.
const readableLabels={services:'Serviços da proposta',term:'Vigência',billing:'Cobrança',start_date:'Início',end_date:'Término',first_due:'Primeiro vencimento',charges:'Número de cobranças',schedule:'Prévia das cobranças',services_finite_total:'Serviços com total definido',proposal_total:'Total contratado',recurring_monthly:'Mensalidades',has_indefinite:'Há recorrência sem término',has_services:'Inclui serviços',stages:'Etapas de fabricação',stage_name:'Etapa',instructions:'Instruções de execução',simulation_note:'Observação da simulação',items:'Itens',pricing:'Formação do preço',price:'Preço',payment_plan:'Condições de pagamento',dues:'Parcelas',materials:'Insumos',operations:'Operações',definition:'Ficha do produto',parameters:'Parâmetros comerciais',fee_breakdown:'Taxas',fixed:'Custos fixos',expenses:'Despesas',extras:'Serviços adicionais',conversion:'Conversão de unidades',layout:'Aproveitamento da folha',customer:'Cliente',cost:'Custo',final:'Preço final',profit:'Resultado previsto',minimum:'Preço mínimo',suggested:'Preço sugerido',break_even:'Ponto de equilíbrio',total:'Total',unit_cost:'Custo unitário',labor_total:'Mão de obra',materials_total:'Total de insumos',fixed_allocated:'Custos fixos rateados',extras_total:'Serviços adicionais',production_total:'Custo de produção',merchandise_price:'Preço dos produtos',shipping_charge:'Frete cobrado',calculated_at:'Calculado em',override_reason:'Justificativa comercial',policy_revision:'Revisão da política',quantity:'Quantidade',storage_quantity:'Quantidade em estoque',input_quantity:'Quantidade utilizada',setup_minutes:'Tempo de preparação (min)',minutes_per_unit:'Tempo por unidade (min)',hourly_cost:'Custo por hora',mode:'Forma de consumo',profile:'Perfil de impressão',usable_width_mm:'Largura útil (mm)',usable_height_mm:'Altura útil (mm)',pieces_per_sheet:'Peças por folha',columns:'Colunas',rows:'Linhas',required_pieces:'Peças com perdas e retrabalho',rounded_pieces:'Peças arredondadas',sheets:'Folhas necessárias',unused_positions:'Posições não utilizadas',rounding:'Arredondamento',volumes:'Volumes',retry_count:'Novas tentativas',delivery_id:'Entrega',details:'Descrição e providências',actor_id:'Responsável (ID)',per_sheet:'Peças por folha',margin_mm:'Margem (mm)',gap_mm:'Espaçamento (mm)',rotate:'Permitir rotação',sheet_width_mm:'Largura da folha (mm)',sheet_height_mm:'Altura da folha (mm)',width_mm:'Largura (mm)',height_mm:'Altura (mm)',source_quantity:'Quantidade de origem',target_quantity:'Quantidade de destino',from_symbol:'Unidade de origem',to_symbol:'Unidade de destino',customization_reason:'Motivo da personalização',type:'Tipo',method:'Forma de pagamento',installments:'Número de parcelas',label:'Descrição',due_date:'Vencimento',warnings:'Avisos',market_difference:'Diferença para o mercado',requires_exception:'Exige autorização',margin_before_discount:'Margem antes do desconto'};
const readableLabelBefore=app.methods.label;
app.methods.label=function(key){return readableLabels[key]||readableLabelBefore.call(this,key).replaceAll('_',' ')};
const readableCellBefore=app.methods.formatCell;
app.methods.formatCell=function(value,key=''){
 if(value&&typeof value==='object')return Array.isArray(value)?`${value.length} registro(s)`:value.name||value.title||value.number||'Detalhes abaixo';
 if(/^(final|price|minimum|suggested|break_even|production_total|merchandise_price|shipping_charge|labor_total|materials_total|extras_total|fixed_allocated|paid|balance)$/.test(key))return this.formatNumber(value,true);
 if(typeof value==='number'||(typeof value==='string'&&/^-?\d+\.\d+$/.test(value)))return /(?:cost|profit|amount|price|total|value|average)/.test(key)?this.formatNumber(value,true):this.formatNumber(value);
 return readableCellBefore.call(this,value,key);
};
app.methods.readableGroups=function(value,title){
 const groups=[],hidden=/^(id|.*_id|request_id|company_id|seed_batch|simulation|password|remember_token|.*token.*|.*secret.*|sha256|path|proof_path|policy_revision)$/;
 const walk=(obj,name)=>{
  if(obj===null||obj===undefined)return;
  if(Array.isArray(obj)){obj.forEach((entry,i)=>walk(entry,`${name} · ${entry?.product_name||entry?.name||entry?.label||i+1}`));return;}
  if(typeof obj!=='object'){groups.push({title:name,rows:[{label:'Informação',value:this.formatCell(obj)}]});return;}
  const productFields=['price','pricing','cost_total','sale_total','shipping_cost','shipping_charge','production_total','merchandise_price'];const omitProducts=Array.isArray(obj.items)&&!obj.items.length&&obj.services?.length;
  const rows=Object.entries(obj).filter(([k,v])=>!hidden.test(k)&&!(omitProducts&&productFields.includes(k))&&v!==null&&v!==''&&typeof v!=='object').map(([k,v])=>({label:this.label(k),value:this.formatCell(v,k)}));
  if(rows.length)groups.push({title:name,rows});
  for(const [k,v]of Object.entries(obj))if(!hidden.test(k)&&!(omitProducts&&productFields.includes(k))&&v&&typeof v==='object'){
   if(k==='pricing'&&obj.price&&JSON.stringify(v)===JSON.stringify(obj.price))continue;
   walk(v,`${name} / ${this.label(k)}`);
  }
 };
 walk(value,title);return groups;
};
const readableDisplayBefore=app.methods.display;
app.methods.display=function(value){return value&&typeof value==='object'?this.formatCell(value):readableDisplayBefore.call(this,value)};

const assistantDataBefore=app.data;
app.data=function(){const d=assistantDataBefore.call(this);d.groups.find(g=>g.title==='Administração').items.splice(1,0,['/assistente','Assistente IA']);return {...d,aiQuestion:'',aiMessages:[],aiLoading:false,aiError:''}};
app.methods.aiAsk=async function(){if(this.aiLoading||!this.aiQuestion.trim())return;const question=this.aiQuestion.trim();this.aiQuestion='';this.aiLoading=true;this.aiError='';const cid=this.page.activeCompanyId;this.aiMessages.push({role:'user',content:question});try{const r=await this.response('/assistente/perguntar','POST',{question});if(this.component==='assistant/chat'&&this.page.activeCompanyId===cid)this.aiMessages.push({role:'assistant',content:r.answer,sources:r.sources,at:r.queried_at})}catch(e){if(this.page.activeCompanyId===cid)this.aiError=e.message}finally{this.aiLoading=false}};
const assistantFormsBefore=app.methods.prepareForms;
app.methods.prepareForms=function(){assistantFormsBefore.call(this);if(this.component==='assistant/settings'){const r=this.page.record||{};this.forms.push({key:'assistantSettings',title:'Salvar configuração do Assistente IA',endpoint:'/empresa/ia',model:{provider:'gemini',model:'',base_url:'',api_key:'',enabled:false,data_consent:false,revision:0,...r},fields:[select('provider','Provedor',{gemini:'Google Gemini',openai:'OpenAI',grok:'xAI / Grok',groq:'Groq',compativel:'Outra API compatível com Chat Completions'}),field('model','Identificador do modelo disponível na sua conta'),field('base_url','URL base (somente outro provedor)','url',{when:['provider',['compativel']]}),field('api_key','Chave da API (vazio mantém a atual no mesmo provedor)','password'),field('data_consent','Autorizo o processamento das consultas e dados necessários pelo provedor escolhido','checkbox'),field('monthly_budget_cents','Orçamento mensal provisionado em centavos','number'),field('call_provision_cents','Provisão por chamada em centavos (validar com o provedor)','number'),field('monthly_call_limit','Limite mensal de chamadas ao provedor','number'),field('enabled','Ativar assistente para esta empresa','checkbox')]})}};
const assistantVisitBefore=app.methods.visit;
app.methods.visit=async function(...args){this.aiMessages=[];this.aiError='';this.aiQuestion='';return assistantVisitBefore.apply(this,args)};

// Only these generated tags are rendered. Provider HTML and URLs remain text.
app.methods.aiMarkdown=function(value){
 const escape=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
 const inline=s=>{const codes=[];let out=escape(s).replace(/`([^`]+)`/g,(_,code)=>{codes.push('<code>'+code+'</code>');return '\u0000'+(codes.length-1)+'\u0000'});out=out.replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>').replace(/\*([^*]+)\*/g,'<em>$1</em>');return out.replace(/\u0000(\d+)\u0000/g,(_,i)=>codes[Number(i)]||'');};
 const lines=String(value||'').slice(0,16000).replace(/&#(?:x20|32);/gi,' ').replace(/\\([*|`>#_.-])/g,'$1').replace(/\r\n?/g,'\n').split('\n');let out=[],i=0;
 const cells=s=>s.trim().replace(/^\|/,'').replace(/\|$/,'').split('|').map(x=>x.trim());
 while(i<lines.length){const line=lines[i];if(!line.trim()){i++;continue}
  if(line.trim().startsWith('```')){const code=[];i++;while(i<lines.length&&!lines[i].trim().startsWith('```'))code.push(lines[i++]);if(i<lines.length)i++;out.push('<pre><code>'+escape(code.join('\n'))+'</code></pre>');continue;}
  if(i+1<lines.length&&line.includes('|')&&cells(lines[i+1]).every(x=>/^:?-{3,}:?$/.test(x))){const header=cells(line);out.push('<div class="ff-ai-table"><table><thead><tr>'+header.map(x=>'<th>'+inline(x)+'</th>').join('')+'</tr></thead><tbody>');i+=2;while(i<lines.length&&lines[i].includes('|')&&lines[i].trim()){const row=cells(lines[i++]);out.push('<tr>'+header.map((_,n)=>'<td>'+inline(row[n]||'')+'</td>').join('')+'</tr>')}out.push('</tbody></table></div>');continue;}
  const heading=line.match(/^\s*(#{1,6})\s+(.+)$/);if(heading){out.push('<h'+Math.min(heading[1].length+1,6)+'>'+inline(heading[2])+'</h'+Math.min(heading[1].length+1,6)+'>');i++;continue;}
  if(/^\s*>\s?/.test(line)){const quote=[];while(i<lines.length&&/^\s*>/.test(lines[i]))quote.push(inline(lines[i++].replace(/^\s*>\s?/,'')));out.push('<blockquote>'+quote.join('<br>')+'</blockquote>');continue;}
  const list=line.match(/^\s*(?:[-*+] |\d+\. )(.+)$/);if(list){const ordered=/^\s*\d+\./.test(line),tag=ordered?'ol':'ul',pattern=ordered?/^\s*\d+\. (.+)$/:/^\s*[-*+] (.+)$/;out.push('<'+tag+'>');while(i<lines.length&&pattern.test(lines[i]))out.push('<li>'+inline(lines[i++].match(pattern)[1])+'</li>');out.push('</'+tag+'>');continue;}
  out.push('<p>'+inline(line)+'</p>');i++;
 }
 return out.join('');
};

const recipeBuilderData=app.data;
app.data=function(){return {...recipeBuilderData.call(this),recipeStage:'all',recipeCloneSource:'',recipeSimulationMonth:new Date().toISOString().slice(0,7)}};
const recipeBuilderForms=app.methods.prepareForms;
app.methods.prepareForms=function(){recipeBuilderForms.call(this);if(this.component!=='production-costs/recipe')return;this.recipeStage='all';this.recipeCloneSource='';const f=this.forms.find(x=>x.key==='recipe');if(!f)return;f.model.stages||=[];f.fields.unshift(arrayField('stages','Etapas de fabricação',[field('name','Nome da etapa'),field('notes','Instruções da etapa','textarea')],()=>({id:uuid(),name:'Nova etapa',notes:''}),30));for(const field of f.fields){if(['materials','operations','extras'].includes(field.key)){field.fields.unshift({key:'stage_id',label:'Etapa (opcional)',type:'select',source:'recipeStages'});field.fields.push({key:'instructions',label:'Instruções de execução (opcional)',type:'textarea'});}if(field.key==='notes')field.type='textarea';if(field.key==='extras'){const old=field.create;field.create=()=>({...old(),basis:'unidade'});}if(field.key==='materials')field.label='Insumos necessários para 1 produto';if(field.key==='operations')field.label='Operações para 1 produto';}for(const field of f.fields.find(x=>x.key==='materials').fields){if(field.key==='mode')field.options={quantidade:'Quantidade por produto',area:'Área utilizada por produto',folha:'Peças cortadas em folha',rendimento:'Rendimento de tinta'};if(field.key==='quantity')field.label='Quantidade necessária para 1 produto';}};
const recipeBuilderOptions=app.methods.options;
app.methods.options=function(field){if(field.source==='recipeStages')return (this.forms.find(f=>f.key==='recipe')?.model.stages||[]).map(x=>({id:x.id,name:x.name}));return recipeBuilderOptions.call(this,field)};
app.methods.recipeLineVisible=function(field,row){return this.component!=='production-costs/recipe'||field.key==='stages'||this.recipeStage==='all'||String(row.stage_id||'')===this.recipeStage};
app.methods.recipeAdd=function(form,field){if((form.model[field.key]||[]).length>=(field.max||100)){this.notice='Limite de componentes atingido.';return}const row=field.create();if(['materials','operations','extras'].includes(field.key)&&this.recipeStage!=='all')row.stage_id=this.recipeStage;form.model[field.key].push(row);this.preview=null};
app.methods.recipeDuplicate=function(form,field,index){const rows=form.model[field.key];if(rows.length>=(field.max||100))return;const copy=JSON.parse(JSON.stringify(rows[index]));if(field.key==='stages'){const old=copy.id;copy.id=uuid();copy.name+=' (cópia)';for(const key of ['materials','operations','extras']){const originals=form.model[key].filter(x=>x.stage_id===old);if(form.model[key].length+originals.length>100){this.notice='A cópia excederia o limite de componentes.';return}}for(const key of ['materials','operations','extras'])form.model[key].push(...form.model[key].filter(x=>x.stage_id===old).map(x=>({...JSON.parse(JSON.stringify(x)),stage_id:copy.id})));}rows.splice(index+1,0,copy);this.preview=null};
app.methods.recipeMove=function(form,field,index,direction){const rows=form.model[field.key],to=index+direction;if(to<0||to>=rows.length)return;const [row]=rows.splice(index,1);rows.splice(to,0,row);this.preview=null};
app.methods.recipeRemove=function(form,field,index){const row=form.model[field.key][index];if(field.key==='stages'){for(const key of ['materials','operations','extras'])for(const line of form.model[key])if(line.stage_id===row.id)line.stage_id='';if(this.recipeStage===row.id)this.recipeStage='all';}form.model[field.key].splice(index,1);this.preview=null};
app.methods.recipeSimulate=async function(){const form=this.forms.find(f=>f.key==='recipe');if(!form||this.busy)return;this.preview=null;await this.submit({...form,endpoint:this.route.split('?')[0]+'/simular',transform:data=>({...data,month:this.recipeSimulationMonth})})};
app.methods.recipeClone=async function(){if(!this.recipeCloneSource||this.busy)return;this.busy=true;try{const source=await this.response('/produtos/'+this.recipeCloneSource+'/ficha');const definition=source.props?.recipe?.definition;if(!definition)throw Error('O produto escolhido não possui ficha.');const form=this.forms.find(f=>f.key==='recipe');form.model={...JSON.parse(JSON.stringify(definition)),expected_version:form.model.expected_version,reason:''};form.model.stages||=[];this.recipeStage='all';this.preview=null;this.notice='Ficha copiada para edição. Confira os componentes e salve uma nova versão para este produto.'}catch(e){this.notice=e.message;this.failed=true}finally{this.busy=false}};

// Shared presentation helpers; stored values and business rules stay unchanged.
const uiStatusNames={aberta:'Aberta',encerrada:'Encerrada',em_negociacao:'Em negociação',aguardando_cliente:'Aguardando cliente',rascunho:'Rascunho',enviado:'Enviado',parcial:'Recebido parcialmente',recebido:'Recebido',cancelado:'Cancelado',cancelada:'Cancelada',fila:'Na fila',em_producao:'Em produção',aguardando_material:'Aguardando material',aguardando_aprovacao:'Aguardando aprovação',concluida:'Concluída',aprovado:'Aprovado',aprovada:'Aprovada',recusado:'Recusado',recusada:'Recusada',expirado:'Expirado',revisao:'Em revisão',liberado:'Liberado',aguardando:'Aguardando',separado:'Separado',em_transporte:'Em transporte',entregue:'Entregue',retirado:'Retirado',normal:'Normal',alta:'Alta',urgente:'Urgente',administrador:'Administrador',vendas:'Vendas',estoque:'Estoque',producao:'Produção'};
app.methods.statusTone=function(value){return /^(cancelad[oa]|recusad[oa]|expirado|urgente)$/.test(String(value))?'danger':/^(aprovad[oa]|concluida|entregue|retirado|recebido|aberta)$/.test(String(value))?'success':'neutral'};
app.methods.actionTone=function(title){return /^(Cancelar|Estornar|Arquivar|Revogar|Remover|Desativar)/i.test(title)?'ff-action-danger':/^(Salvar|Criar|Adicionar cadastro|Adicionar cliente|Adicionar fornecedor|Adicionar insumo|Nova compra|Novo orçamento|Enviar|Confirmar|Concluir|Liberar orçamento|Registrar chave)/i.test(title)?'ff-action-primary':'ff-action-secondary'};
app.methods.fieldError=function(key){return Object.entries(this.errors||{}).filter(([k])=>k===key||k.startsWith(key+'.')).flatMap(([,v])=>Array.isArray(v)?v:[v]).join(' ')};
app.methods.formatNumber=function(value,money=false){if(value===null||value===undefined||value==='')return '—';const n=Number(value);if(!Number.isFinite(n))return String(value);return new Intl.NumberFormat('pt-BR',money?{style:'currency',currency:'BRL'}:{maximumFractionDigits:6}).format(n)};
app.methods.formatCell=function(value,key=''){
 if(value===null||value===undefined||value==='')return '—';
 if(['status','from_status','to_status','priority','decision'].includes(key))return uiStatusNames[value]||String(value).replaceAll('_',' ');
 if(key==='roles'&&Array.isArray(value))return value.map(v=>uiStatusNames[v]||v).join(', ');
 if(key==='active')return value?'Ativo':'Arquivado';
 if(key==='checked')return value?'Concluído':'Pendente';
 if(/^(amount|hourly_rate|unit_price|unit_cost|total|average|value|revenue|selling_price|discount|market_price|purchase_price|excluded_amount|freight|other_costs|allocated_costs)$/.test(key)||/(?:^|_)(?:cost|profit)$/.test(key))return this.formatNumber(value,true);
 if(/(?:_at|_date)$/.test(key)||['valid_until','worked_on','incurred_on'].includes(key)){
  const s=String(value);if(/^\d{4}-\d{2}-\d{2}$/.test(s))return s.split('-').reverse().join('/');
  const d=new Date(value);return Number.isNaN(d.getTime())?'—':d.toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
 }
 if(/(?:quantity|percent|margin)$/.test(key)||['physical','reserved','available','minimum_stock','minutes','hours'].includes(key))return this.formatNumber(value)+(/(?:percent|margin)$/.test(key)?'%':'');
 if(value&&typeof value==='object')return Array.isArray(value)?(value.length?value.length+' registro(s)':'Nenhum registro'):String(value.name||value.title||value.number||'Detalhes disponíveis');
 return this.display(value);
};
app.methods.decimal=function(value){return this.formatNumber(value)};
const uiOriginalDetails=app.methods.displayRows;
app.methods.displayRows=function(obj){return uiOriginalDetails.call(this,obj).map(row=>({...row,value:this.formatCell(obj[row.key],row.key)}))};
const uiOriginalSubmit=app.methods.submit;
app.methods.submit=async function(form){await uiOriginalSubmit.call(this,form);if(Object.keys(this.errors||{}).length)this.$nextTick(()=>this.$el?.querySelector('.ff-field-invalid input,.ff-field-invalid select,.ff-field-invalid textarea')?.focus())};

const productionLabelBefore=app.methods.label;app.methods.label=function(key){return ({quote_number:'Orçamento de origem',quote_revision:'Versão',planned_cost:'Custo previsto',original_name:'Insumo original',replacement_name:'Substituto',remaining_original_quantity:'Qtd original substituída',replacement_quantity:'Qtd substituto',original_planned_cost:'Custo orçado substituído',replacement_estimated_cost:'Custo estimado substituto',estimated_difference:'Diferença de custo',approval_reference:'Aprovação do cliente'})[key]||productionLabelBefore.call(this,key)};

const uiStage2Data=app.data;
app.data=function(){return {...uiStage2Data.call(this),uiListRoutes:{},uiTableStates:{},uiBackToList:'',uiSkipListRestore:false}};
const uiStage2Tables=app.methods.makeTables;
app.methods.makeTables=function(){
 const tables=uiStage2Tables.call(this),p=this.page,c=this.component;
 for(const table of tables){
  if(table.title==='Registros'){
   if(c==='catalogs/index')table.columns=({clientes:['name','document','phone','email','active'],fornecedores:['name','document','contact_name','phone','active'],unidades:['name','symbol','dimension','active'],insumos:['sku','name','category','purchase_price','minimum_stock','active']})[p.catalog]||['name','active'];
   if(c==='production-costs/index')table.columns=({produtos:['sku','name','active'],operacoes:['name','hourly_rate','active'],despesas:['name','month','amount','business_percent','excluded_amount','active']})[p.kind]||['name','active'];
   if(c==='quotes/index')table.columns=['number','title','sale_total','valid_until','status','revision'];
   table.title=c==='quotes/index'?'Orçamentos':c==='catalogs/index'?(p.definition?.plural||'Cadastros'):c==='production-costs/index'?({produtos:'Produtos',operacoes:'Operações',despesas:'Despesas'})[p.kind]:'Registros';
  }
  if(c==='orders/index'&&table.title==='Ordens')table.columns=['number','quote_number','quote_revision','title','customer','status','priority','assignee','due_date'];
 }
 return tables;
};
app.methods.uiTableState=function(table){const key=(this.page.activeCompanyId||'')+'|'+this.route+'|'+table.title;return this.uiTableStates[key]||(this.uiTableStates[key]={q:'',page:1})};
app.methods.tableFilteredRows=function(table){const rows=this.recordRows(table.data);if(!Array.isArray(table.data))return rows;const normalize=v=>String(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR').replace(/\s+/g,' ').trim();const q=normalize(this.uiTableState(table).q);return q?rows.filter(row=>table.columns.some(col=>normalize(this.formatCell(row[col],col)).includes(q))):rows};
app.methods.tablePage=function(table){if(!Array.isArray(table.data))return Number(table.data.current_page)||1;const state=this.uiTableState(table),last=Math.max(1,Math.ceil(this.tableFilteredRows(table).length/20));return Math.max(1,Math.min(last,state.page))};
app.methods.tableVisibleRows=function(table){const rows=this.tableFilteredRows(table);return Array.isArray(table.data)?rows.slice((this.tablePage(table)-1)*20,this.tablePage(table)*20):rows};
app.methods.tableSummary=function(table){const total=Array.isArray(table.data)?this.tableFilteredRows(table).length:Number(table.data.total)||0,page=this.tablePage(table),rows=this.tableVisibleRows(table).length;return total?`${(page-1)*20+1}–${(page-1)*20+rows} de ${total} registros`:'Nenhum registro encontrado'};
app.methods.tableChangePage=function(table,delta){const state=this.uiTableState(table);state.page=Math.max(1,Math.min(Math.ceil(this.tableFilteredRows(table).length/20)||1,this.tablePage(table)+delta))};
app.methods.pageLinks=function(table){const data=table.data,current=Number(data.current_page)||1;return (data.links||[]).filter(link=>link.url&&(link.label==='Anterior'||link.label==='Próxima'||Math.abs(Number(link.label)-current)<=2))};
app.methods.clearListFilters=async function(){const base=this.route.split('?')[0],key=(this.page.activeCompanyId||'')+'|'+base;delete this.uiListRoutes[key];const month=this.filters.month;this.uiSkipListRestore=true;try{await this.visit(base+(month?'?month='+encodeURIComponent(month):''))}finally{this.uiSkipListRestore=false}};
const uiStage2Visit=app.methods.visit;
app.methods.visit=async function(url,initial=false){
 if(this.busy)return;
 const previous=this.route,company=this.page.activeCompanyId||'',isList=p=>/^\/(cadastros\/[^/]+|producao-cadastros\/[^/]+|orcamentos|compras|estoque|os|expedicao|relatorios|contatos)$/.test(p.split('?')[0]);
 if(!this.uiSkipListRestore&&isList(previous))this.uiListRoutes[company+'|'+previous.split('?')[0]]=previous;
 let target=this.path(url),base=target.split('?')[0];
 if(!this.uiSkipListRestore&&!initial&&!target.includes('?')&&isList(target)&&this.uiListRoutes[company+'|'+base])target=this.uiListRoutes[company+'|'+base];
 await uiStage2Visit.call(this,target,initial);
 if(!this.failed){this.uiBackToList=isList(target)?'':Object.entries(this.uiListRoutes).filter(([key])=>key.startsWith((this.page.activeCompanyId||'')+'|')).map(([,saved])=>saved).find(saved=>base.startsWith(saved.split('?')[0]+'/'))||'';}
};
const uiStage2Logout=app.methods.logout;
app.methods.logout=async function(){this.uiListRoutes={};this.uiTableStates={};this.uiBackToList='';return uiStage2Logout.call(this)};
const uiStage2Label=app.methods.label;
app.methods.label=function(key){return ({sale_total:'Total do orçamento',purchase_price:'Preço de compra',business_percent:'Parcela empresarial (%)',excluded_amount:'Valor excluído',dimension:'Grandeza',assignee:'Responsável'})[key]||uiStage2Label.call(this,key)};
const uiStage2Cell=app.methods.formatCell;
app.methods.formatCell=function(value,key){return ['sale_total','cost_total'].includes(key)?this.formatNumber(value,true):uiStage2Cell.call(this,value,key)};

const uiStage3Data=app.data;
app.data=function(){return {...uiStage3Data.call(this),uiSectionByRoute:{}}};
const uiStage3Groups={
 'orders/show':[['resumo','Resumo'],['materiais','Materiais e consumo'],['arte','Arte'],['checklist','Checklist'],['tempos','Tempos'],['historico','Histórico']],
 'inventory/show':[['resumo','Saldo'],['movimentos','Movimentações'],['reservas','Reservas'],['conversoes','Conversões'],['historico','Histórico']],
 'purchasing/show':[['resumo','Resumo'],['itens','Itens e recebimentos'],['acoes','Confirmar / cancelar'],['historico','Histórico']],
 'purchasing/form':[['dados','Dados da compra'],['itens','Itens'],['valores','Frete e custos']],
 'purchasing/create':[['dados','Dados da compra'],['itens','Itens'],['valores','Frete e custos']],
 'quotes/show':[['resumo','Resumo'],['proposta','Proposta e custos'],['acoes','Liberação e links'],['historico','Versões e histórico']],
 'quotes/form':[['dados','Cliente e validade'],['itens','Produtos'],['valores','Valores e parâmetros'],['resumo','Simulação']]
};
app.methods.sectionTabs=function(){return uiStage3Groups[this.component]||[]};
app.methods.sectionKey=function(){return (this.page.activeCompanyId||'')+'|'+this.route.split('?')[0]+'|'+this.component};
app.methods.activeSection=function(){return this.uiSectionByRoute[this.sectionKey()]||this.sectionTabs()[0]?.[0]||''};
app.methods.selectSection=function(key){if(this.sectionTabs().some(t=>t[0]===key))this.uiSectionByRoute[this.sectionKey()]=key};
app.methods.sectionVisible=function(key){return !this.sectionTabs().length||this.activeSection()===key};
app.methods.formSection=function(form){
 const k=form.key,c=this.component;
 if(c==='orders/show'){
  if(/^(orderReserve|orderRelease|consume|undoConsumption|complete)/.test(k))return 'materiais';
  if(/^(art|artLink)/.test(k))return 'arte';
  if(/^check/.test(k))return 'checklist';
  if(k==='time')return 'tempos';return 'resumo';
 }
 if(c==='inventory/show'){if(k==='conversion')return 'conversoes';if(/^(reserve|release)/.test(k))return 'reservas';return 'movimentos'}
 if(c==='purchasing/show')return k==='receive'?'itens':'acoes';
 if(c==='quotes/show')return 'acoes';
 return '';
};
app.methods.formSectionVisible=function(form){const group=this.formSection(form);return !group||this.sectionVisible(group)};
app.methods.tableSection=function(table){
 const title=table.title.toLocaleLowerCase('pt-BR'),c=this.component;
 if(/histórico|transições|versões/.test(title))return 'historico';
 if(c==='orders/show'){if(/arte/.test(title))return 'arte';if(/checklist/.test(title))return 'checklist';if(/apontamento/.test(title))return 'tempos';if(/materia|consumo|reserva/.test(title))return 'materiais'}
 if(c==='inventory/show'){if(/movimento/.test(title))return 'movimentos';if(/convers/.test(title))return 'conversoes';if(/reserva/.test(title))return 'reservas'}
 if(c==='purchasing/show')return 'itens';return 'resumo';
};
app.methods.tableSectionVisible=function(table){return this.sectionVisible(this.tableSection(table))};
app.methods.fieldSection=function(field){
 if(this.component==='quotes/form'){
  if(field.key==='items')return 'itens';
  if(['selling_price','discount','market_price','shipping_cost','shipping_charge','override_policy','override_reason','parameters','reason'].includes(field.key))return 'valores';
  return 'dados';
 }
 if(['purchasing/form','purchasing/create'].includes(this.component)){if(field.key==='items')return 'itens';if(['freight','other_costs'].includes(field.key))return 'valores';return 'dados'}
 return '';
};
app.methods.fieldSectionVisible=function(field){const group=this.fieldSection(field);return !group||this.sectionVisible(group)};
app.methods.sectionOverview=function(){
 const p=this.page,c=this.component;
 if(c==='orders/show')return [['OS',p.order?.number],['Cliente',p.order?.customer],['Etapa',this.formatCell(p.order?.status,'status')],['Prazo',this.formatCell(p.order?.due_date,'due_date')],['Responsável',p.workflow?.team?.find(x=>String(x.id)===String(p.workflow?.plan?.assignee_id))?.name||'Não definido']];
 if(c==='inventory/show')return [['Insumo',p.material?.name],['Disponível',this.formatCell(p.balance?.available,'available')],['Reservado',this.formatCell(p.balance?.reserved,'reserved')]];
 if(c==='purchasing/show')return [['Compra',p.order?.number],['Fornecedor',p.order?.supplier_name],['Situação',this.formatCell(p.order?.status,'status')]];
 if(c==='quotes/show')return [['Orçamento',p.quote?.number],['Situação',this.formatCell(p.quote?.status,'status')],['Total',this.formatCell(p.quote?.sale_total,'sale_total')],['Validade',this.formatCell(p.quote?.valid_until,'valid_until')]];
 return [];
};
const uiStage3Submit=app.methods.submit;
app.methods.submit=async function(form){
 await uiStage3Submit.call(this,form);
 const error=Object.keys(this.errors||{})[0];
 if(error&&this.sectionTabs().length){const field=form.fields?.find(f=>f.key===error.split('.')[0]);this.selectSection(field?this.fieldSection(field)||this.formSection(form):this.formSection(form));this.$nextTick(()=>this.$el?.querySelector('.ff-field-invalid input,.ff-field-invalid select,.ff-field-invalid textarea')?.focus())}
 if(!this.failed&&this.component==='quotes/form'&&this.preview)this.selectSection('resumo');
};

const uiStage4Data=app.data;
app.data=function(){return {...uiStage4Data.call(this),waSyncAt:null,waSyncError:''}};
app.methods.waStatusCount=function(status){return (this.waConversations||[]).filter(c=>status==='todas'||(status==='ativas'?c.status!=='encerrada':c.status==='encerrada')).length};
app.methods.waResetFilters=function(){this.waSearch='';this.waFilter='todas';this.waStatusFilter='ativas'};
app.methods.waSyncLabel=function(){if(this.waLoading)return 'Atualizando conversas…';if(this.waSyncError)return 'Falha na sincronização · tente Atualizar';return this.waSyncAt?'Última sincronização: '+new Date(this.waSyncAt).toLocaleTimeString('pt-BR')+' · a cada 15 s':'Aguardando primeira sincronização'};
const uiStage4Get=app.methods.waGet;
app.methods.waGet=async function(url,...args){const conversations=url.split('?')[0]==='/tuxtech/wa/conversations';try{const result=await uiStage4Get.call(this,url,...args);if(conversations){this.waSyncAt=Date.now();this.waSyncError=''}return result}catch(e){if(conversations)this.waSyncError=e.message;throw e}};
app.methods.waSendShortcut=function(event){if(!(event.ctrlKey||event.metaKey)||event.key!=='Enter'||event.isComposing)return;event.preventDefault();if(this.waBusy||!this.waSelectedConversation||this.waSelectedConversation.status==='encerrada')return;if(this.waKind==='text'?!this.waText.trim():!this.waFile)return;return this.waSend()};
app.methods.dashboardShortcuts=function(){const routes=['/whatsapp','/contatos','/orcamentos','/os','/relatorios'];return (this.navigationGroups||[]).flatMap(g=>g.items).filter(i=>routes.includes(i[0]))};
app.methods.reportCards=function(){const r=this.page.report;if(!r)return [];const index=this.component==='reports/index',t=index?r.totals:r;const incomplete=index?(r.orders||[]).filter(o=>o.modeled_cost==null||o.estimated_profit==null).length:0;return [['Receita',t.revenue,'revenue'],['Custos registrados',t.recorded_cost,'recorded_cost'],['Custo estimado'+(incomplete?' (indisponível)':''),t.modeled_cost,'modeled_cost'],['Resultado estimado'+(incomplete?' (indisponível)':''),t.estimated_profit,'estimated_profit'],...(!index?[['Margem estimada',t.estimated_margin,'estimated_margin'],['Perdas de material',t.loss_cost,'loss_cost']]:[])].map(([title,value,key])=>({title,value:this.formatCell(value,key),negative:value!=null&&Number(value)<0}))};
app.methods.reportNote=function(){const r=this.page.report;if(!r)return '';if(this.component==='reports/show')return r.note||'Resultado estimado conforme os custos disponíveis.';const missing=(r.orders||[]).filter(o=>o.modeled_cost==null||o.estimated_profit==null).length;return 'Receita e custos das '+(r.orders||[]).length+' ordens do filtro. Custos registrados são lançamentos efetivos; custo e resultado estimados dependem dos dados de produção.'+(missing?' '+missing+' ordem(ns) sem estimativa completa: os totais estimados ficam indisponíveis até a conferência.':'')};
app.methods.reportBreakdown=function(){const r=this.page.report;if(this.component!=='reports/show'||!r)return [];return [['Material previsto',r.material_planned,'planned_cost'],['Material consumido, incluindo perdas',r.material_actual,'actual_cost'],['Tempo previsto (min)',r.time?.planned_minutes,'minutes'],['Tempo realizado (min)',r.time?.actual_minutes,'minutes'],['Mão de obra estimada com os tempos',r.time?.valued_labor,'actual_cost'],['Custos fixos estimados com os tempos',r.time?.valued_fixed,'actual_cost'],['Taxas estimadas',r.estimated_fees,'actual_cost'],['Frete considerado',r.shipping?.value,'actual_cost'],['Serviços considerados',r.extras?.value,'actual_cost']].map(([title,value,key])=>[title,this.formatCell(value,key)])};
const uiStage4Cell=app.methods.formatCell,uiStage4Label=app.methods.label;
app.methods.formatCell=function(value,key){return key==='difference'&&this.component==='reports/show'?this.formatNumber(value,true):uiStage4Cell.call(this,value,key)};
app.methods.label=function(key){return ({loss_quantity:'Quantidade perdida',loss_cost:'Custo das perdas',actual_quantity:'Consumo total',actual_cost:'Custo consumido',difference:'Diferença de custo',symbol:'Unidade'})[key]||uiStage4Label.call(this,key)};
const uiStage4Tables=app.methods.makeTables;
app.methods.makeTables=function(){const tables=uiStage4Tables.call(this);if(this.component==='reports/show'){const materials=tables.find(t=>t.title==='Materiais');if(materials)materials.cols=['name','symbol','planned_quantity','actual_quantity','loss_quantity','planned_cost','actual_cost','loss_cost','difference']}return tables};

const uiStage5Data=app.data;
app.data=function(){return {...uiStage5Data.call(this),uiMobileChat:false}};
app.methods.uiFocusWorkspace=function(){this.$nextTick(()=>this.$refs.workspace?.focus())};
app.methods.uiCloseMenu=function(){this.sidebarOpen=false;this.$nextTick(()=>this.$el?.querySelector('[data-menu-toggle]')?.focus())};
app.methods.uiToggleMenu=function(){if(this.sidebarOpen){this.uiCloseMenu();return}this.sidebarOpen=true;this.$nextTick(()=>this.$el?.querySelector('.ff-sidebar button')?.focus())};
app.methods.uiKeyboard=function(event){if(event.isComposing)return;if(event.key==='Escape'&&this.sidebarOpen){event.preventDefault();this.uiCloseMenu();return}if(event.key!=='Tab'||!this.sidebarOpen||!globalThis.matchMedia?.('(max-width:850px)').matches)return;const buttons=Array.from(this.$el?.querySelectorAll('.ff-sidebar button:not(:disabled),.ff-sidebar a[href]')||[]).filter(el=>el.getClientRects().length);if(!buttons.length)return;const first=buttons[0],last=buttons[buttons.length-1];if(event.shiftKey&&event.target===first){event.preventDefault();last.focus()}else if(!event.shiftKey&&event.target===last){event.preventDefault();first.focus()}};
app.methods.uiChatBack=function(){this.uiMobileChat=false;this.$nextTick(()=>this.$el?.querySelector('.tux-wa-contact.active')?.focus())};
const uiStage5Open=app.methods.waOpen;
app.methods.waOpen=async function(conversation,silent=false){await uiStage5Open.call(this,conversation,silent);if(!silent&&Number(this.waSelected)===Number(conversation.id)){this.uiMobileChat=true;if(globalThis.matchMedia?.('(max-width:700px)').matches)this.$nextTick(()=>this.$el?.querySelector('.ff-chat-back')?.focus())}};
const uiStage5Visit=app.methods.visit;
app.methods.visit=async function(...args){const menuWasOpen=this.sidebarOpen;await uiStage5Visit.call(this,...args);if(menuWasOpen&&!this.sidebarOpen)this.uiFocusWorkspace()};

const readyFormsBefore=app.methods.prepareForms;
app.methods.prepareForms=function(){readyFormsBefore.call(this);const p=this.page,c=this.component,r=this.route.split('?')[0];if(p.readyProducts){if(c==='catalogs/form'){const form=this.forms.find(f=>f.key==='catalog');form.endpoint='/produtos'+(p.record?'/'+p.record.id:'');form.model.revision=p.record?.revision||0}if(c==='catalogs/show'){const form=this.forms.find(f=>f.key==='status');if(form)form.model.revision=p.record.revision}}
 if(c==='orders/show'&&p.readyOnly){this.forms=this.forms.filter(f=>['orderReserve','complete','cancelOrder'].includes(f.key)||f.key.startsWith('orderRelease'));const complete=this.forms.find(f=>f.key==='complete');if(complete){complete.title='Separar produtos e concluir pedido';complete.fields=complete.fields.filter(f=>f.key!=='remaining');complete.fields.find(f=>f.key==='confirmed_consumption').label='Conferi os produtos e confirmo a saída do estoque'}}
};
const readyActionsBefore=app.computed.actionLinks;
app.computed.actionLinks=function(){if(!this.page.readyProducts)return readyActionsBefore.call(this);const p=this.page;if(this.component==='catalogs/index')return p.canWrite?[['Novo produto','/produtos/novo']]:[];if(this.component==='catalogs/show')return [...(p.canWrite&&p.record.active?[['Editar produto','/produtos/'+p.record.id+'/editar']]:[]),['Estoque e movimentações','/estoque/'+p.record.stock_material_id],...(p.canQuote?[['Criar orçamento','/orcamentos/novo']]:[])];return []};
const readyTablesBefore=app.methods.makeTables;
app.methods.makeTables=function(){const tables=readyTablesBefore.call(this);if(this.page.readyProducts&&this.component==='catalogs/index'){const t=tables.find(t=>t.data===this.page.records);if(t){t.title='Produtos';t.columns=['sku','name','purchase_price','selling_price','physical','reserved','available','active'];t.path=x=>'/produtos/'+x.id}}return tables};
const readyVisibleBefore=app.methods.visibleField;
app.methods.visibleField=function(f,model){if(this.component==='quotes/form'&&['version','adjustments'].includes(f.key)&&this.page.products?.find(p=>Number(p.id)===Number(model.product_id))?.product_kind==='revenda')return false;return readyVisibleBefore.call(this,f,model)};
const readySectionsBefore=app.methods.sectionTabs;
app.methods.sectionTabs=function(){return this.component==='orders/show'&&this.page.readyOnly?[['resumo','Resumo'],['materiais','Produtos e saídas'],['historico','Histórico']]:readySectionsBefore.call(this)};
const readyAllowedBefore=app.methods.allowed;
app.methods.allowed=function(role){return role==='products'?this.page.canQuote||this.page.canManageStock||this.page.canReadProductionCosts:readyAllowedBefore.call(this,role)};

const waAttachData=app.data;
app.data=function(){return {...waAttachData.call(this),waAttachMenu:false,waAttachPreview:''}};
app.methods.waRemoveFile=function(){if(this.waAttachPreview)URL.revokeObjectURL(this.waAttachPreview);this.waAttachPreview='';this.waFile=null;this.waKind='text';this.waAttachMenu=false};
app.methods.waPickAttachment=function(kind,event){this.waAttachMenu=false;const input=event.target.closest('.tux-wa-composer').querySelector('[data-wa-picker]');input.dataset.kind=kind;input.accept=kind==='visual'?'image/jpeg,image/png,image/webp,video/mp4,video/webm':kind==='audio'?'audio/ogg,audio/mpeg,audio/mp4,audio/webm':'.pdf,.doc,.docx,.xls,.xlsx,.txt';input.click()};
app.methods.waChooseFile=function(event){const file=event.target.files?.[0];if(!file)return;const group=event.target.dataset.kind;event.target.value='';const kind=group==='visual'?(file.type.startsWith('video/')?'video':'image'):group;const limit=['audio','video'].includes(kind)?16:2;this.waError='';if(file.size>limit*1024*1024){this.waError='Arquivo acima do limite de '+limit+' MB.';return}this.waRemoveFile();this.waFile=file;this.waKind=kind;if(['image','video','audio'].includes(kind))this.waAttachPreview=URL.createObjectURL(file)};
const waAttachSend=app.methods.waSend;
app.methods.waSend=async function(){await waAttachSend.call(this);if(!this.waFile)this.waRemoveFile()};
const waAttachOpen=app.methods.waOpen;
app.methods.waOpen=async function(c,silent=false){if(Number(c.id)!==Number(this.waSelected))this.waRemoveFile();return waAttachOpen.call(this,c,silent)};
const waAttachUnmount=app.beforeUnmount;
app.beforeUnmount=function(){this.waRemoveFile();waAttachUnmount?.call(this)};

const waMediaData=app.data;
app.data=function(){return {...waMediaData.call(this),waAttachments:{}}};
app.methods.waHasAttachment=function(m){return !!m.media?.kind||['image','document','audio','video','nao_texto'].includes(m.message_type)||/^\[(image|document|audio|video)\]/.test(m.content||'')};
app.methods.waClearAttachments=function(){for(const a of Object.values(this.waAttachments))if(a.url)URL.revokeObjectURL(a.url);this.waAttachments={}};
app.methods.waLoadAttachment=async function(m){if(this.waAttachments[m.id]?.loading||this.waAttachments[m.id]?.url)return;this.waAttachments={...this.waAttachments,[m.id]:{loading:true}};const conversation=this.waSelected;try{const r=await erpFetch('/tuxtech/erp/midias-whatsapp/'+m.id+'?download=1',{credentials:'same-origin'});if(!r.ok){const j=await r.json();throw Error(j.message||'Não foi possível carregar o anexo.')}const blob=await r.blob();if(conversation!==this.waSelected)return;this.waAttachments={...this.waAttachments,[m.id]:{url:URL.createObjectURL(blob),type:blob.type,loading:false}}}catch(e){if(conversation===this.waSelected)this.waAttachments={...this.waAttachments,[m.id]:{error:e.message,loading:false}}}};
const waMediaOpen=app.methods.waOpen;
app.methods.waOpen=async function(c,silent=false){if(Number(c.id)!==Number(this.waSelected))this.waClearAttachments();await waMediaOpen.call(this,c,silent);for(const m of this.waMessages.filter(m=>m.message_type==='image').slice(-10))if(!this.waAttachments[m.id])this.waLoadAttachment(m)};
const waMediaUnmount=app.beforeUnmount;
app.beforeUnmount=function(){this.waClearAttachments();waMediaUnmount?.call(this)};

const waReliableGet=app.methods.waGet;
app.methods.waGet=async function(url,...args){try{const result=await waReliableGet.call(this,url,...args);if(url.startsWith('/tuxtech/wa/messages'))this.waSyncError='';return result}catch(e){this.waSyncError='Não foi possível sincronizar. Tentaremos novamente automaticamente.';throw e}};
app.methods.waOpen=async function(c,silent=false){
 const changed=Number(this.waSelected)!==Number(c.id);if(changed){this.waRemoveFile?.();this.waClearAttachments?.()}this.waSelected=c.id;this.waSelectedName=c.client_name||c.display_name||c.phone||'Contato';
 if(changed||!silent)this.waTargetQueue=c.queue_name||'Comercial';this.waUnread={...this.waUnread,[String(c.id)]:0};
 if(!silent)this.waError='';
 const el=this.$el?.querySelector('.tux-wa-thread');const top=el?.scrollTop||0;const atBottom=!el||el.scrollHeight-el.clientHeight-top<80;
 try{const rows=await this.waGet('/tuxtech/wa/messages?conversation_id='+encodeURIComponent(c.id));if(Number(this.waSelected)!==Number(c.id))return;const oldLast=this.waMessages.at(-1)?.id;this.waMessages=rows.reverse();const newLast=this.waMessages.at(-1)?.id;
 this.$nextTick(()=>{if(Number(this.waSelected)!==Number(c.id))return;const thread=this.$el?.querySelector('.tux-wa-thread');if(!thread)return;if(changed||(oldLast!==newLast&&atBottom))thread.scrollTop=thread.scrollHeight;else thread.scrollTop=top});
 for(const m of this.waMessages.filter(m=>m.message_type==='image').slice(-10))if(!this.waAttachments?.[m.id])this.waLoadAttachment?.(m);
 }catch(e){if(!silent)this.waError=e.message}
};
const waReliableMounted=app.mounted;
app.mounted=function(){waReliableMounted.call(this);this.waResumeSync=()=>{if(document.visibilityState!=='visible'||!this.sessionUser)return;if(this.component==='whatsapp'&&!this.waBusy)this.waLoad(true);if(this.component==='dashboard'&&this.page.canQuote)this.waLoadMetrics()};window.addEventListener('online',this.waResumeSync);document.addEventListener('visibilitychange',this.waResumeSync)};
const waReliableUnmount=app.beforeUnmount;
app.beforeUnmount=function(){window.removeEventListener('online',this.waResumeSync);document.removeEventListener('visibilitychange',this.waResumeSync);waReliableUnmount?.call(this)};

const waRichData=app.data;
app.data=function(){return {...waRichData.call(this),waEmojiOpen:false,waRecording:false,waRecordSeconds:0,waEmojis:['😀','😃','😄','😁','😂','🥰','😍','😊','😉','😎','🤔','😢','😭','😮','👍','👎','👏','🙌','🙏','🤝','❤️','💚','💙','🔥','✨','🎉','✅','❌','📦','📄','💰','🕐'],waRecorder:null}};
app.methods.waAddEmoji=function(emoji,event){const input=event.target.closest('.tux-wa-composer').querySelector('textarea');const start=input.selectionStart??this.waText.length,end=input.selectionEnd??start;this.waText=this.waText.slice(0,start)+emoji+this.waText.slice(end);this.$nextTick(()=>{input.focus();input.setSelectionRange(start+emoji.length,start+emoji.length)})};
const waRichPicker=app.methods.waPickAttachment;
app.methods.waPickAttachment=function(kind,event){if(!['sticker','gif'].includes(kind))return waRichPicker.call(this,kind,event);this.waAttachMenu=false;const input=event.target.closest('.tux-wa-composer').querySelector('[data-wa-picker]');input.dataset.kind=kind;input.accept=kind==='sticker'?'image/webp,image/png,image/jpeg':'image/gif';input.click()};
const waRichChoose=app.methods.waChooseFile;
app.methods.waChooseFile=function(event){const kind=event.target.dataset.kind;if(!['sticker','gif'].includes(kind))return waRichChoose.call(this,event);const file=event.target.files?.[0];event.target.value='';if(!file)return;if(file.size>2*1024*1024){this.waError='Figurinhas e GIFs devem ter até 2 MB.';return}this.waRemoveFile();this.waFile=file;this.waKind=kind;this.waAttachPreview=URL.createObjectURL(file)};
app.methods.waStopRecording=function(cancel=false){this.waRecordCancelled=cancel;if(this.waRecorder?.state==='recording')this.waRecorder.stop();this.waRecordStream?.getTracks().forEach(t=>t.stop());clearInterval(this.waRecordTimer);this.waRecording=false};
app.methods.waStartRecording=async function(){if(this.waBusy||this.waRecording)return;this.waError='';try{if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw Error('Este navegador não permite gravar áudio. Use localhost ou HTTPS.');const stream=await navigator.mediaDevices.getUserMedia({audio:true});if(!this.sessionUser||this.component!=='whatsapp'){stream.getTracks().forEach(t=>t.stop());return}const mime=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4'].find(t=>MediaRecorder.isTypeSupported(t));if(!mime){stream.getTracks().forEach(t=>t.stop());throw Error('Formato de gravação não suportado.')}const recorder=new MediaRecorder(stream,{mimeType:mime}),chunks=[];let size=0;this.waRecordStream=stream;this.waRecorder=recorder;this.waRecording=true;this.waRecordCancelled=false;this.waRecordSeconds=0;const conversation=this.waSelected;recorder.ondataavailable=e=>{size+=e.data.size;chunks.push(e.data);if(size>16*1024*1024)this.waStopRecording(true)};recorder.onstop=()=>{stream.getTracks().forEach(t=>t.stop());clearInterval(this.waRecordTimer);this.waRecording=false;if(this.waRecordCancelled||conversation!==this.waSelected)return;this.waRemoveFile();const type=mime.split(';')[0];this.waFile=new File(chunks,'audio-'+Date.now()+(type==='audio/mp4'?'.m4a':type==='audio/ogg'?'.ogg':'.webm'),{type});this.waKind='audio';this.waAttachPreview=URL.createObjectURL(this.waFile)};recorder.start(1000);this.waRecordTimer=setInterval(()=>{this.waRecordSeconds++;if(this.waRecordSeconds>=600)this.waStopRecording()},1000)}catch(e){this.waError=e.name==='NotAllowedError'?'Permita o acesso ao microfone para gravar áudio.':e.message}};
const waRichRemove=app.methods.waRemoveFile;
const waRichSend=app.methods.waSend;
app.methods.waSend=async function(){if(this.waRecording)return;return waRichSend.call(this)};
app.methods.waRemoveFile=function(){if(this.waRecording)this.waStopRecording(true);this.waEmojiOpen=false;waRichRemove.call(this)};
const waRichUnmount=app.beforeUnmount;
app.beforeUnmount=function(){this.waStopRecording(true);waRichUnmount?.call(this)};

const waStickerData=app.data;
app.data=function(){return {...waStickerData.call(this),waStickerGallery:false,waStickers:[],waStickerLoading:false,waStickerError:''}};
app.methods.waStickerRequest=async function(path,method='GET',body){const response=await erpFetch('/tuxtech/erp/figurinhas'+path,{method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const data=await response.json();if(!response.ok)throw Error(data.message||'Não foi possível acessar as figurinhas.');return data};
app.methods.waShowStickers=async function(){this.waAttachMenu=false;this.waStickerGallery=true;this.waStickerError='';this.waStickerLoading=true;try{this.waStickers=(await this.waStickerRequest('')).stickers}catch(e){this.waStickerError=e.message}finally{this.waStickerLoading=false}};
const waStickerPick=app.methods.waPickAttachment;
app.methods.waPickAttachment=function(kind,event){if(kind==='sticker')return this.waShowStickers();return waStickerPick.call(this,kind,event)};
app.methods.waCreateSticker=function(event){const input=event.target.closest('.tux-wa-composer').querySelector('[data-wa-sticker-create]');input.click()};
app.methods.waSaveSticker=async function(event){const file=event.target.files?.[0];event.target.value='';if(!file)return;this.waStickerError='';if(file.size>2*1024*1024){this.waStickerError='Imagem acima de 2 MB.';return}this.waStickerLoading=true;try{const media=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('Não foi possível ler a imagem.'));reader.readAsDataURL(file)});await this.waStickerRequest('','POST',{media,name:file.name.replace(/\.[^.]+$/,'')});await this.waShowStickers()}catch(e){this.waStickerError=e.message}finally{this.waStickerLoading=false}};
app.methods.waSelectSticker=function(sticker){this.waRemoveFile();const raw=atob(sticker.base64.replace(/\s/g,''));this.waFile=new File([Uint8Array.from(raw,c=>c.charCodeAt(0))],sticker.name+'.webp',{type:'image/webp'});this.waKind='sticker';this.waAttachPreview=URL.createObjectURL(this.waFile);this.waStickerGallery=false};
app.methods.waDeleteSticker=async function(sticker){if(!confirm('Remover esta figurinha da galeria da empresa?'))return;this.waStickerLoading=true;try{await this.waStickerRequest('/'+sticker.id,'DELETE');await this.waShowStickers()}catch(e){this.waStickerError=e.message}finally{this.waStickerLoading=false}};

const waAutoMediaData=app.data;
app.data=function(){return {...waAutoMediaData.call(this),waAutoMediaRunning:false}};
const waAutoMediaOpen=app.methods.waOpen;
app.methods.waOpen=async function(c,silent=false){await waAutoMediaOpen.call(this,c,silent);this.waAutoLoadMedia()};
app.methods.waAutoLoadMedia=function(){if(this.waAutoMediaRunning)return;const conversation=this.waSelected;this.waAutoMediaRunning=true;let cursor=0;const pending=this.waMessages.filter(m=>this.waHasAttachment(m)&&!this.waAttachments[m.id]);const worker=async()=>{while(cursor<pending.length&&conversation===this.waSelected){const message=pending[cursor++];await this.waLoadAttachment(message)}};Promise.all([worker(),worker()]).finally(()=>{this.waAutoMediaRunning=false;if(conversation!==this.waSelected)this.waAutoLoadMedia()})};

const serviceFormsBefore=app.methods.prepareForms;
app.methods.prepareForms=function(){serviceFormsBefore.call(this);const c=this.component,p=this.page,r=this.route.split('?')[0],d=new Date().toISOString().slice(0,10);const add=(key,title,endpoint,model,fields)=>this.forms.push({key,title,endpoint,model:{...request(),...model},fields});
if(c==='services/form')add('service','Salvar serviço',p.record?'/servicos/'+p.record.id:'/servicos',{name:'',description:'',price:'',...p.record},[field('name','Nome do serviço'),field('description','Descrição','textarea'),decimal('price','Preço de referência')]);
if(c==='contracts/form'){const old=p.record||{};add('serviceContract','Salvar rascunho',old.id?'/contratos/'+old.id+'/editar':'/contratos',{title:'',direction:'receber',customer_id:old.direction==='receber'?old.party.id:'',supplier_id:old.direction==='pagar'?old.party.id:'',term:old.end_date?'determinado':'indeterminado',start_date:d,end_date:'',first_due:d,billing:'mensal',installments:'12',terms:'',items:[],...old},[field('title','Título'),select('direction','Natureza',{receber:'A receber do cliente',pagar:'A pagar ao fornecedor'}),lookup('customer_id','Cliente','customers',{when:['direction',['receber']]}),lookup('supplier_id','Fornecedor','suppliers',{when:['direction',['pagar']]}),select('term','Vigência',{indeterminado:'Prazo indeterminado',determinado:'Prazo determinado'}),field('start_date','Início','date'),field('end_date','Fim','date',{when:['term',['determinado']]}),select('billing','Cobrança',{unica:'Pagamento único',parcelas:'Parcelas mensais fixas',mensal:'Recorrência mensal'}),field('first_due','Primeiro vencimento','date'),field('installments','Quantidade de parcelas','number',{when:['billing',['parcelas']]}),arrayField('items','Serviços contratados',[lookup('service_id','Serviço','services'),decimal('quantity','Quantidade'),decimal('price','Preço unitário contratado')],()=>({service_id:'',quantity:'1',price:''}),30),field('terms','Condições do contrato','textarea',{maxLength:15000})]);}
if(c==='contracts/show'){const record=p.record,model={revision:record.revision};if(record.status==='rascunho')add('activateContract','Ativar contrato',r+'/ativar',{...model,confirmed:false},[field('confirmed','Conferi os dados e confirmo a ativação','checkbox'),reason()]);if(record.status==='ativo'){add('contractService','Alterar situação do serviço',r+'/servico',{...model,service_status:record.service_status},[select('service_status','Situação do serviço',{aguardando:'Aguardando liberação',ativo:'Ativo',suspenso:'Suspenso',finalizado:'Finalizado'}),reason()]);add('contractAmendment','Registrar aditivo de condições',r+'/aditivo',{...model,text:''},[field('text','Texto do aditivo','textarea',{maxLength:15000}),reason()]);for(const action of ['encerrar','cancelar'])add('contract'+action,action==='encerrar'?'Encerrar contrato':'Cancelar contrato',r+'/'+action,{...model,confirmed:false},[field('confirmed','Confirmo; cobranças futuras não pagas serão canceladas','checkbox'),reason()]);}
if(p.dues.some(x=>x.status!=='cancelado'&&Number(x.paid)<Number(x.amount)))add('contractPayment',record.direction==='receber'?'Registrar recebimento':'Registrar pagamento',r+'/pagamentos',{...model,due_id:'',amount:'',paid_date:d,reference:''},[lookup('due_id','Parcela','dues'),decimal('amount','Valor pago'),field('paid_date','Data do pagamento','date'),field('reference','Referência do pagamento'),reason()]);if(p.payments.some(x=>!x.reversal_id))add('contractReversal','Estornar pagamento',r+'/pagamentos',{...model,due_id:'',reversal_id:'',amount:'1',paid_date:d},[lookup('due_id','Parcela','dues'),lookup('reversal_id','Pagamento original','payments'),field('paid_date','Data do estorno','date'),reason()]);}
};
const serviceTablesBefore=app.methods.makeTables;
app.methods.makeTables=function(){const p=this.page,c=this.component;if(c==='services/index')return [{title:'Serviços',data:p.recordsPage||p.records,columns:['name','price','active'],path:x=>'/servicos/'+x.id+'/editar'}];if(c==='contracts/index')return [{title:'Contratos',data:p.recordsPage?{...p.recordsPage,data:p.recordsPage.data.map(x=>({...x,party_name:x.party?.name}))}:p.records.map(x=>({...x,party_name:x.party.name})),columns:['number','title','direction','party_name','status','service_status','amount','start_date','end_date'],path:x=>'/contratos/'+x.id},{title:'Cobranças e pagamentos previstos',data:p.duesPage||p.dues,columns:['contract_number','party_name','direction','due_date','amount','paid','status']}];if(c==='contracts/show')return [{title:'Serviços contratados',data:p.record.items,columns:['name','quantity','price']},{title:'Parcelas',data:p.dues,columns:['id','sequence','due_date','amount','paid','status']},{title:'Pagamentos e estornos',data:p.payments,columns:['id','due_id','paid_date','amount','reference','reversal_id','actor']},{title:'Aditivos',data:p.record.amendments,columns:['created_at','text','actor']},{title:'Histórico',data:p.history,columns:['created_at','action','actor','reason']}];return serviceTablesBefore.call(this)};
const serviceActionsBefore=app.computed.actionLinks;
app.computed.actionLinks=function(){if(this.component==='services/index')return [['Novo serviço','/servicos/novo']];if(this.component==='contracts/index')return [['Novo contrato','/contratos/novo']];if(this.component==='contracts/show')return [['Voltar aos contratos','/contratos'],...(this.page.record.status==='rascunho'?[['Editar rascunho','/contratos/'+this.page.record.id+'/editar']]:[])];return serviceActionsBefore.call(this)};
const serviceAllowedBefore=app.methods.allowed;
app.methods.allowed=function(role){return role==='contracts'?this.page.canQuote||this.page.canManageStock:serviceAllowedBefore.call(this,role)};
const serviceOptionsBefore=app.methods.options;
app.methods.options=function(f){if(this.component.startsWith('contracts/')&&['dues','payments'].includes(f.source))return (this.page[f.source]||[]).map(x=>({id:x.id,name:f.source==='dues'?'#'+x.id+' · '+x.due_date+' · R$ '+x.amount:'#'+x.id+' · parcela '+x.due_id+' · R$ '+x.amount}));return serviceOptionsBefore.call(this,f)};

const brMoneyKey=key=>/^(price|paid|amount|entry_amount|hourly_rate|unit_price|unit_cost|total|average|value|revenue|selling_price|discount|market_price|purchase_price|excluded_amount|freight|other_costs|allocated_costs|sale_total|cost_total|shipping_charge)$/.test(key)||/(?:^|_)(?:cost|profit)$/.test(key);
const brCanonical=value=>{const s=String(value??'').trim();if(!s)return '';if(s.includes(',')){if(!/^-?(?:\d+|\d{1,3}(?:\.\d{3})+),\d{0,6}$/.test(s))return s;return s.replaceAll('.','').replace(',','.')}return s};
const brNumberBefore=app.methods.formatNumber;
app.methods.formatNumber=function(value,money=false){return brNumberBefore.call(this,brCanonical(value),money)};
const brCellBefore=app.methods.formatCell;
app.methods.formatCell=function(value,key=''){return brMoneyKey(key)?this.formatNumber(value,true):brCellBefore.call(this,value,key)};
const brNormalizeBefore=app.methods.normalize;
app.methods.normalize=function(model,fields){const copy={...model};for(const f of fields){if(f.type==='decimal'){copy[f.key]=brCanonical(copy[f.key]);if(brDirtyInputs.get(model)?.has(f.key)&&brMoneyKey(f.key)&&/\.\d{3,}$/.test(copy[f.key])){const e=new Error('Informe '+f.label+' com até duas casas decimais.');e.fields={[f.key]:[e.message]};throw e}}if(f.type==='object')copy[f.key]=this.normalize(copy[f.key]||{},f.fields||[])}return brNormalizeBefore.call(this,copy,fields)};
const brActiveInputs=new WeakMap(),brDirtyInputs=new WeakMap();
app.methods.brInputSet=function(model,key,value){model[key]=value;if(!brDirtyInputs.has(model))brDirtyInputs.set(model,new Set());brDirtyInputs.get(model).add(key)};
app.methods.brInputValue=function(model,key){if(brActiveInputs.get(model)?.has(key))return model[key]??'';const raw=brCanonical(model[key]);if(raw===''||(brDirtyInputs.get(model)?.has(key)&&brMoneyKey(key)&&/\.\d{3,}$/.test(raw))||!/^\d+(?:\.\d{1,6})?$/.test(raw))return model[key]??'';return new Intl.NumberFormat('pt-BR',brMoneyKey(key)?{minimumFractionDigits:2,maximumFractionDigits:2,useGrouping:false}:{maximumFractionDigits:6,useGrouping:false}).format(Number(raw))};
app.methods.brInputFocus=function(model,key){if(!brActiveInputs.has(model))brActiveInputs.set(model,new Set());brActiveInputs.get(model).add(key);this.$forceUpdate?.()};
app.methods.brInputBlur=function(model,key){brActiveInputs.get(model)?.delete(key);this.$forceUpdate?.()};
const brCleanBefore=app.methods.cleanAdjustments;
app.methods.cleanAdjustments=function(value){return brCleanBefore.call(this,typeof value==='string'&&/^[\d.,]+$/.test(value)?brCanonical(value):value)};
const brOptionsBefore=app.methods.options;
app.methods.options=function(f){return brOptionsBefore.call(this,f).map(x=>({...x,name:['dues','payments'].includes(f.source)?x.name.replace(/R\$ ([\d.]+)/g,(_,n)=>this.formatNumber(n,true)):x.name}))};

const financeFormsBefore=app.methods.prepareForms;
app.methods.prepareForms=function(){financeFormsBefore.call(this);const c=this.component,p=this.page,r=this.route.split('?')[0],d=new Date().toISOString().slice(0,10),add=(key,title,endpoint,model,fields,extra={})=>this.forms.push({key,title,endpoint,model:{...request(),...model},fields,...extra});
if(c==='sales/form')add('directSale','Confirmar venda de produtos prontos','/vendas',{customer_id:'',title:'',valid_until:d,month:d.slice(0,7),policy_revision:p.policy.revision,items:[],selling_price:'',discount:'0',market_price:'',shipping_cost:'0',shipping_charge:'0',payment_due_date:d,confirmed:false},[lookup('customer_id','Cliente','customers'),field('title','Descrição da venda'),field('payment_due_date','Vencimento do recebimento','date'),arrayField('items','Produtos',[lookup('product_id','Produto pronto','products'),decimal('quantity','Quantidade')],()=>({product_id:'',quantity:'1',version:0,adjustments:{}})),decimal('selling_price','Valor de venda (vazio usa preços cadastrados)'),decimal('discount','Desconto'),decimal('shipping_cost','Custo do frete'),decimal('shipping_charge','Frete incluído na venda'),field('confirmed','Confirmo a venda e os valores','checkbox'),reason()]);
if(c==='sales/show'&&p.record.status==='confirmado'&&p.canWrite)for(const action of ['entregar','cancelar'])add('sale'+action,action==='entregar'?'Confirmar entrega e saída de estoque':'Cancelar venda',r+'/'+action,{revision:p.record.revision,confirmed:false},[field('confirmed',action==='entregar'?'Confirme a entrega e a baixa dos produtos':'Confirme o cancelamento','checkbox'),reason()]);
if((c==='sales/show'||c==='orders/show')&&p.canQuote){const type=c==='sales/show'?'sale':'order',source=c==='sales/show'?p.record:p.order;if(source&&!['cancelado','cancelada'].includes(source.status)){const base={source_type:type,source_id:source.id,revision:source.finance_revision||0,paid_date:d};add('saleDue','Definir vencimento do recebimento','/financeiro/vencimento',{...base,payment_due_date:source.payment_due_date||d},[field('payment_due_date','Vencimento','date'),reason()]);add('saleReceipt','Registrar recebimento da venda','/financeiro/recebimentos',{...base,amount:'',reference:''},[decimal('amount','Valor recebido'),field('paid_date','Data do recebimento','date'),field('reference','Referência'),reason()]);for(const payment of (p.payments||[]).filter(x=>!x.reversal_id&&!p.payments.some(y=>Number(y.reversal_id)===x.id)))add('saleReversal'+payment.id,'Estornar recebimento #'+payment.id,'/financeiro/recebimentos',{...base,reversal_id:payment.id,amount:'0'},[field('paid_date','Data do estorno','date'),reason()]);}}
};
const financeTablesBefore=app.methods.makeTables;
app.methods.makeTables=function(){const p=this.page,c=this.component;if(c==='sales/index')return [{title:'Vendas sem produção',data:p.records,columns:['number','title','customer','amount','payment_due_date','status'],path:x=>'/vendas/'+x.id}];if(c==='sales/show')return [{title:'Produtos vendidos',data:p.record.snapshot.items,columns:['product_name','quantity','selling_price','total']},{title:'Recebimentos e estornos',data:p.payments,columns:['id','paid_date','amount','reference','reversal_id','actor']}];if(c==='finance/index')return [{title:'Contas a receber e a pagar',data:p.report.dues,columns:['number','party_name','source_type','direction','due_date','amount','paid','balance','status'],path:x=>x.href},{title:'Recebimentos, pagamentos e estornos',data:p.report.cash,columns:['number','party_name','direction','paid_date','amount','actor'],path:x=>x.href}];if(c==='commercial/index')return [{title:'Vendas de produtos',data:p.report.sales,columns:['number','title','party_name','kind','amount','created_at','status'],path:x=>x.href},{title:'Cobranças de serviços a receber',data:p.report.services,columns:['number','party_name','sequence','due_date','amount','paid','status'],path:x=>x.href}];return financeTablesBefore.call(this)};
const financeActionsBefore=app.computed.actionLinks;
app.computed.actionLinks=function(){const c=this.component;if(c==='sales/index')return this.page.canQuote?[['Nova venda','/vendas/novo']]:[];if(c==='sales/show')return [['Voltar às vendas','/vendas']];const existing=financeActionsBefore.call(this);if(c==='quotes/show'&&this.page.saleId)return [...existing,['Abrir venda','/vendas/'+this.page.saleId]];return existing};
const financeLabelBefore=app.methods.label;
app.methods.label=function(key){return ({price:'Preço',paid:'Pago',balance:'Saldo em aberto',sequence:'Parcela',source_type:'Origem',direction:'Natureza',party_name:'Cliente / fornecedor',payment_due_date:'Vencimento',paid_date:'Data do pagamento',service_status:'Situação do serviço',finance_revision:'Revisão financeira'})[key]||financeLabelBefore.call(this,key)};
const financeCellBefore=app.methods.formatCell;
app.methods.formatCell=function(value,key){if(key==='direction')return value==='pagar'?'A pagar':'A receber';if(key==='source_type')return ({sale:'Venda de produto pronto',order:'Venda vinculada à OS',contract:'Contrato de serviço'})[value]||value;if(key==='balance')return this.formatNumber(value,true);return financeCellBefore.call(this,value,key)};

app.methods.financeUrl=function(path,mode){return path+'?'+new URLSearchParams({...this.filters,...(mode?{mode}:{})}).toString()};

const paymentFormsBefore=app.methods.prepareForms;
app.methods.prepareForms=function(){paymentFormsBefore.call(this);const d=new Date().toISOString().slice(0,10);for(const form of this.forms){if(['quote','directSale'].includes(form.key)){form.model.payment_terms={kind:'unica',method:'outro',installments:'1',first_due:form.model.payment_due_date||d,entry_amount:'',entry_date:d,...form.model.payment_terms};form.fields.push(field('payment_terms','Condições de pagamento','object',{fields:[select('kind','Pagamento',{unica:'Parcela única',parcelado:'Parcelado',entrada:'Entrada + parcelas'}),select('method','Forma de pagamento',{pix:'Pix',dinheiro:'Dinheiro',cartao:'Cartão',boleto:'Boleto',transferencia:'Transferência',outro:'Outro'}),field('first_due','Primeiro vencimento das parcelas','date'),field('installments','Quantidade de parcelas do saldo','number',{when:['kind',['parcelado','entrada']]}),decimal('entry_amount','Valor da entrada',{when:['kind',['entrada']]}),field('entry_date','Vencimento da entrada','date',{when:['kind',['entrada']]})]}));if(form.key==='directSale')form.fields=form.fields.filter(x=>x.key!=='payment_due_date')}
if(['sales/show','orders/show'].includes(this.component)){const source=this.component==='sales/show'?this.page.record:this.page.order;if(source?.payment_plan){if(form.key==='saleReceipt')form.fields.unshift(lookup('due_sequence','Parcela a receber','installmentOptions'));if(form.key.startsWith('saleReversal')){const payment=this.page.payments.find(x=>x.id===Number(form.key.replace('saleReversal','')));form.model.due_sequence=payment.due_sequence;}}}}
if(['sales/show','orders/show'].includes(this.component)){const source=this.component==='sales/show'?this.page.record:this.page.order;if(source?.payment_plan)this.forms=this.forms.filter(x=>x.key!=='saleDue')}
};
const paymentOptionsBefore=app.methods.options;
app.methods.options=function(f){return f.source==='installmentOptions'?(this.page.installmentRows||[]).filter(x=>Number(x.balance)>0).map(x=>({id:x.sequence,name:x.label+' · '+x.due_date+' · saldo '+this.formatNumber(x.balance,true)})):paymentOptionsBefore.call(this,f)};
const paymentTablesBefore=app.methods.makeTables;
app.methods.makeTables=function(){const tables=paymentTablesBefore.call(this),c=this.component,p=this.page;if(['sales/show','orders/show'].includes(c)&&p.installmentRows?.length)tables.unshift({title:'Parcelas e recebimentos da venda',data:p.installmentRows,columns:['sequence','label','due_date','amount','paid','balance','status']});const plan=p.snapshot?.payment_plan||p.proposal?.payment_plan;if(c.startsWith('quotes/')&&plan)tables.unshift({title:'Condições de pagamento acordadas',data:plan.dues,columns:['label','due_date','amount']});return tables};

const collectionsDataBefore=app.data;
app.data=function(){return {...collectionsDataBefore.call(this),collectionKeys:[],collectionContact:'',collectionConfirmed:false}};
const collectionsVisitBefore=app.methods.visit;
app.methods.visit=async function(...args){await collectionsVisitBefore.apply(this,args);if(this.component.startsWith('collections/')){this.collectionKeys=[];this.collectionContact='';this.collectionConfirmed=false}};
app.methods.collectionDraft=async function(){if(this.busy)return;this.busy=true;this.failed=false;this.notice='';try{const result=await this.response('/cobrancas/'+this.page.customer.id+'/mensagem','POST',{request_id:uuid(),keys:this.collectionKeys,contact_id:this.collectionContact,confirmed:this.collectionConfirmed});this.busy=false;await this.visit(result.redirect);if(this.waError||String(this.waSelected)!==String(result.conversation_id))throw Error('Não foi possível abrir o destinatário. Nenhuma mensagem foi enviada.');this.waClearAttachments?.();this.waText=result.draft;this.waKind='text';this.notice='Cobrança preparada. Confira a mensagem e clique em Enviar no atendimento.'}catch(e){this.failed=true;this.notice=e.message}finally{this.busy=false}};
const collectionsTablesBefore=app.methods.makeTables;
app.methods.makeTables=function(){if(this.component==='collections/index')return [{title:'Clientes com saldo em aberto',data:this.page.records,columns:['name','count','balance','overdue_amount'],path:x=>'/cobrancas/'+x.id}];return collectionsTablesBefore.call(this)};
const collectionsLabelsBefore=app.methods.label;
app.methods.label=function(key){return ({overdue_amount:'Total vencido',count:'Pendências'})[key]||collectionsLabelsBefore.call(this,key)};
const collectionsCellBefore=app.methods.formatCell;
app.methods.formatCell=function(value,key){return key==='overdue_amount'?this.formatNumber(value,true):collectionsCellBefore.call(this,value,key)};

const mailDataBefore=app.data;
app.data=function(){return {...mailDataBefore.call(this),collectionEmail:null,collectionEmailConfirmed:false}};
app.methods.collectionEmailPreview=async function(){if(this.busy)return;this.busy=true;this.collectionEmail=null;this.collectionEmailConfirmed=false;try{const result=await this.response('/cobrancas/'+this.page.customer.id+'/email/preparar','POST',{request_id:uuid(),keys:this.collectionKeys});this.collectionEmail=result.preview_email}catch(e){this.failed=true;this.notice=e.message}finally{this.busy=false}};
app.methods.collectionEmailSend=async function(){if(this.busy||!this.collectionEmail)return;this.busy=true;try{const result=await this.response('/cobrancas/'+this.page.customer.id+'/email/enviar','POST',{request_id:uuid(),...this.collectionEmail,confirmed:this.collectionEmailConfirmed});this.busy=false;this.collectionEmail=null;await this.visit(result.redirect);this.notice=result.saved}catch(e){this.failed=true;this.notice=e.message}finally{this.busy=false}};
const mailFormsBefore=app.methods.prepareForms;
app.methods.prepareForms=function(){mailFormsBefore.call(this);if(this.component==='email/settings'){const old=this.page.record||{};this.forms.push({key:'companyEmail',title:'Salvar servidor de e-mail da empresa',endpoint:'/integracoes/email',model:{request_id:uuid(),revision:0,host:'',port:'587',security:'starttls',user:'',password:'',from:'',from_name:this.activeCompany?.name||'',enabled:false,...old},fields:[field('host','Servidor SMTP'),field('port','Porta','number'),select('security','Segurança',{starttls:'STARTTLS (normalmente 587)',tls:'TLS direto (normalmente 465)'}),field('user','Usuário SMTP'),field('password','Senha / senha de aplicativo (vazio mantém a atual)','password'),field('from','E-mail remetente','email'),field('from_name','Nome do remetente'),field('enabled','Ativar envio de cobranças','checkbox')]})}};
const mailTablesBefore=app.methods.makeTables;
app.methods.makeTables=function(){return this.component==='email/history'?[{title:'Histórico de cobranças por e-mail',data:this.page.records,columns:['created_at','to','subject','status','actor','processed_at','error_code']}]:mailTablesBefore.call(this)};
const mailVisitBefore=app.methods.visit;
app.methods.visit=async function(...args){this.collectionEmail=null;this.collectionEmailConfirmed=false;return mailVisitBefore.apply(this,args)};

const localCompanyFormsBefore=app.methods.prepareForms;
app.methods.prepareForms=function(){localCompanyFormsBefore.call(this);if(this.component==='auth/register'){const form=this.forms.find(x=>x.key==='register');if(form){if(this.page.localRegistration!==false)form.fields=form.fields.filter(x=>!['setup_token','invite_token'].includes(x.key));form.title='Cadastrar empresa e administrador';form.fields.unshift(field('company_name','Nome da empresa'),field('company_document','CNPJ'),field('company_contact_name','Responsável pelo contato'),field('company_phone','Telefone de contato com DDD'),field('company_email','E-mail de contato da empresa','email'));form.model={company_name:'',company_document:'',company_contact_name:'',company_phone:'',company_email:'',...form.model};}}
if(this.component==='company')for(const form of this.forms)if(['company','newCompany'].includes(form.key)){form.fields=form.fields.map(x=>x.key==='document'?{...x,label:'CNPJ'}:x.key==='phone'?{...x,label:'Telefone de contato com DDD'}:x);form.fields.push(field('contact_name','Responsável pelo contato'));}
if(this.component==='auth/register'&&this.page.registrationClosed)this.forms=[];
if(this.component==='team'){this.forms=this.forms.filter(x=>x.key!=='invite');this.forms.unshift({key:'localUser',title:'Cadastrar usuário do setor',endpoint:'/equipe/usuarios',model:{name:'',email:'',password:'',password_confirmation:'',roles:[]},fields:[field('name','Nome do usuário'),field('email','E-mail para login','email'),field('password','Senha (mínimo 12 caracteres)','password'),field('password_confirmation','Confirmar senha','password'),field('roles','Permissões do setor','multiselect',{options:this.roleNames})]});}
};

let sessionNavigationView;
const sessionNavigationData=app.data;
app.data=function(){sessionNavigationView=this;return sessionNavigationData.call(this)};
app.methods.clearPrivateView=function(){this.waClearAttachments?.();if(this.waRecorder?.state==='recording')this.waRecorder.stop();this.waStream?.getTracks?.().forEach(t=>t.stop());this.sessionUser=null;this.page={};this.forms=[];this.preview=null;this.filters={};this.instances=[];this.companyWaResult=null;this.waSelected=null;this.waConversations=[];this.waMessages=[];this.waText='';this.waFile=null;this.waKind='text';this.waAttachments={};this.collectionEmail=null;this.collectionKeys=[];this.twoFactor={qr:'',secret:'',codes:[]};this.sidebarOpen=false;this.component='auth/login';this.tab='erp';this.route='/login';this.failed=false;this.notice='';this.errors={};this.prepareForms();};
app.methods.forceLogin=function(){this.clearPrivateView();const url=new URL(location.href);url.searchParams.set('erp',this.endpoint('/login'));location.replace(url.toString())};
const sessionNavigationFetch=erpFetch;
erpFetch=async function(url,options){const response=await sessionNavigationFetch(url,options);const path=new URL(url,location.origin).pathname;const publicAuth=/\/(login|register|two-factor-challenge|confirm-password)$/.test(path);if(response.status===401&&!publicAuth&&sessionNavigationView)sessionNavigationView.forceLogin();return response};
app.methods.logout=async function(){if(this.busy)return;this.clearPrivateView();this.busy=true;try{await this.response('/logout','POST',{});this.forceLogin()}catch(e){this.failed=true;this.notice='Não foi possível confirmar a saída. Tente sair novamente. '+e.message}finally{this.busy=false}};
app.methods.bootstrap=async function(){try{const s=await this.response('/flowfuse/session');this.sessionUser=s.user;const requested=new URL(location.href).searchParams.get('erp'),path=requested?this.path(requested):'';const publicRoute=/^\/(login|register|forgot-password|reset-password(?:\/|$)|email\/verify(?:\/|$)|orcamentos\/aprovar\/|arte\/\d+$|convites\/)/.test(path);const next=s.user?(path||(s.user.email_verified_at?'/dashboard':'/email/verify')):publicRoute?path:'/login';if(!s.user){this.clearPrivateView();const url=new URL(location.href);url.searchParams.set('erp',this.endpoint(next));history.replaceState({},'',url)}this.busy=false;await this.visit(next,true)}catch(e){this.failed=true;this.notice=e.message}finally{this.booting=false}};

const quoteWaData=app.data;
app.data=function(){return {...quoteWaData.call(this),quoteWaContact:'',waQuoteProposal:null,waQuoteSending:false}};
app.methods.quoteWaPrepare=async function(){if(this.busy)return;this.busy=true;this.failed=false;try{const result=await this.response('/orcamentos/'+this.page.quote.id+'/atendimento/preparar','POST',{request_id:uuid(),revision:this.page.quote.revision,contact_id:this.quoteWaContact});this.busy=false;await this.visit(result.redirect);if(Number(this.waSelected)!==Number(result.conversation_id))throw Error('Não foi possível abrir a conversa. Nada foi enviado.');this.waQuoteProposal={...result.proposal,conversation_id:Number(result.conversation_id)};this.notice='Proposta preparada. Confira número, versão e destinatário; clique em Enviar proposta PDF.'}catch(e){this.notice=e.message;this.failed=true}finally{this.busy=false}};
app.methods.quoteWaSend=async function(){if(!this.waQuoteProposal||this.waQuoteSending||Number(this.waSelected)!==this.waQuoteProposal.conversation_id)return;this.waQuoteSending=true;try{await this.response('/atendimento/orcamentos/enviar','POST',{dispatch_id:this.waQuoteProposal.id,confirmed:true});this.waQuoteProposal=null;await this.waLoad();this.waNotice='Proposta enviada. Use Orçamentos desta conversa para registrar a decisão do cliente.'}catch(e){this.waError=e.message;this.waQuoteProposal=null}finally{this.waQuoteSending=false}};
const quoteWaForms=app.methods.prepareForms;
app.methods.prepareForms=function(){quoteWaForms.call(this);if(this.component==='quotes/attendance'){this.quoteWaContact='';const p=this.page;p.dispatches=(p.dispatches||[]).map(x=>({...x,name:x.number+' · versão '+x.version+' · '+x.status}));p.messages=(p.messages||[]).map(x=>({...x,name:new Date(x.sent_at).toLocaleString('pt-BR')+' · '+x.content.slice(0,180)}));const eligible=p.dispatches.filter(x=>x.status==='enviado'&&!x.decision&&Number(x.version)===Number(p.quote.revision));p.quoteWaDispatches=eligible;if(eligible.length)this.forms.push({key:'quoteWaDecision',title:'Registrar decisão recebida pelo WhatsApp',endpoint:'/orcamentos/'+p.quote.id+'/atendimento/decisao',model:{request_id:uuid(),revision:p.quote.revision,dispatch_id:eligible[0].id,message_id:'',decision:'',reason:'',confirmed:false},fields:[lookup('dispatch_id','Proposta enviada','quoteWaDispatches'),lookup('message_id','Mensagem recebida do cliente','messages'),select('decision','Decisão confirmada pelo atendente',{aprovado:'Aprovar proposta',recusado:'Recusar proposta',revisao:'Solicitar revisão'}),reason(),field('confirmed','Conferi a mensagem, o cliente e a versão da proposta','checkbox')]})}};
const quoteWaTables=app.methods.makeTables;
app.methods.makeTables=function(){if(this.component==='quotes/attendance-index')return [{title:'Propostas desta conversa',data:this.page.records,columns:['number','version','status','sent_at'],path:x=>x.href}];if(this.component==='quotes/attendance')return [{title:'Envios e decisões',data:this.page.dispatches,columns:['number','version','status','sent_at','actor']}];return quoteWaTables.call(this)};
const quoteWaActions=app.computed.actionLinks;
app.computed.actionLinks=function(){const links=quoteWaActions.call(this);if(this.component==='quotes/show')return [...links,['Enviar / registrar resposta pelo atendimento','/orcamentos/'+this.page.quote.id+'/atendimento']];return links};

const quoteServicesForms=app.methods.prepareForms;
app.methods.prepareForms=function(){quoteServicesForms.call(this);if(this.component!=='quotes/form')return;const f=this.forms.find(x=>x.key==='quote'),d=new Date().toISOString().slice(0,10);if(!f)return;f.model.services||=[];const pay=()=>({kind:'unica',method:'pix',first_due:d,installments:'1',entry_amount:'',entry_date:d});const fields=[lookup('service_id','Serviço','services'),decimal('quantity','Quantidade'),decimal('price','Preço unitário acordado'),select('term','Vigência',{unico:'Serviço pontual',determinado:'Prazo determinado',indeterminado:'Prazo indeterminado'}),dateField('start_date','Início'),dateField('end_date','Término',{when:['term',['determinado']]}),select('billing','Cobrança',{unica:'Valor único (à vista ou parcelado)',mensal:'Mensalidade recorrente'}),field('payment_terms','Pagamento do serviço','object',{fields:[select('kind','Plano',{unica:'À vista',parcelado:'Parcelado',entrada:'Entrada + parcelas'}),select('method','Forma de pagamento',{pix:'Pix',dinheiro:'Dinheiro',cartao:'Cartão',boleto:'Boleto',transferencia:'Transferência',outro:'Outro'}),dateField('first_due','Primeiro vencimento'),field('installments','Parcelas do saldo','number'),decimal('entry_amount','Entrada'),dateField('entry_date','Vencimento da entrada')]}),field('terms','Escopo e condições negociadas','textarea',{minLength:10,maxLength:15000})];f.fields.splice(f.fields.findIndex(x=>x.key==='items')+1,0,arrayField('services','Serviços da proposta',fields,()=>({service_id:'',quantity:'1',price:'',term:'unico',billing:'unica',start_date:d,end_date:'',payment_terms:pay(),terms:''}),30));for(const x of f.fields)if(x.key==='payment_terms')x.label='Pagamento dos produtos';};
function dateField(key,label,extra={}){return field(key,label,'date',extra)}
app.methods.selectQuotedService=function(row){const s=this.page.services?.find(x=>String(x.id)===String(row.service_id));if(s){row.price=Number(s.price).toFixed(2);if(!row.terms)row.terms=s.description||'Prestação do serviço conforme o escopo e as condições acordadas nesta proposta.'}};
const quoteServicesTabs=app.methods.sectionTabs;
app.methods.sectionTabs=function(){return this.component==='quotes/form'?[['dados','Cliente e validade'],['itens','Produtos e serviços'],['valores','Valores dos produtos'],['pagamento','Pagamento dos produtos'],['resumo','Simulação e resumo']]:quoteServicesTabs.call(this)};
const quoteServicesSection=app.methods.fieldSection;
app.methods.fieldSection=function(f){if(this.component==='quotes/form'){if(f.key==='services')return 'itens';if(f.key==='payment_terms')return 'pagamento';}return quoteServicesSection.call(this,f)};
const quoteServicesVisible=app.methods.visibleField;
app.methods.visibleField=function(f,m){if(this.component==='quotes/form'&&Array.isArray(m.items)&&['parameters','override_reason'].includes(f.key)&&!m.override_policy)return false;if(f.key==='payment_terms'&&Array.isArray(m.items)&&!m.items.length)return false;return quoteServicesVisible.call(this,f,m)};
app.methods.paymentCalendar=function(owner){if(owner.service_id){const index=this.forms.find(f=>f.key==='quote')?.model.services.indexOf(owner),s=this.preview?.services?.[index];return s?.payment_plan?.dues||s?.schedule||[];}return this.preview?.payment_plan?.dues||[]};
const quoteServicesTables=app.methods.makeTables;
app.methods.makeTables=function(){const list=quoteServicesTables.call(this);const s=this.page.snapshot?.services||this.page.proposal?.services;if(s?.length)list.unshift({title:'Serviços propostos',data:s,columns:['name','quantity','price','term','billing','start_date','end_date','amount','total']});if(this.page.serviceContracts?.length)list.push({title:'Contratos gerados',data:this.page.serviceContracts,columns:['number','title','status'],path:x=>'/contratos/'+x.id});return list};
const serviceQuoteCell=app.methods.formatCell;
app.methods.formatCell=function(value,key){if(key==='term')return {unico:'Serviço pontual',determinado:'Prazo determinado',indeterminado:'Prazo indeterminado'}[value]||value;if(key==='billing')return {unica:'Valor único',mensal:'Mensalidade',parcelas:'Parcelado'}[value]||value;return serviceQuoteCell.call(this,value,key)};

const quoteLayoutForms=app.methods.prepareForms;
app.methods.prepareForms=function(){quoteLayoutForms.call(this);if(this.component!=='quotes/form')return;const form=this.forms.find(f=>f.key==='quote');if(!form)return;const helps={selling_price:'Deixe em branco para calcular pela ficha e pela margem da empresa.',discount:'Desconto em reais aplicado aos produtos.',market_price:'Valor de referência para comparar com a proposta.',shipping_cost:'Despesa da empresa com transporte.',shipping_charge:'Parte do preço final destinada ao frete.',override_policy:'Ative somente para negociar impostos, taxas e margens diferentes do padrão da empresa.',override_reason:'Explique por que esta proposta usa parâmetros diferentes.',reason:'Descreva o motivo com pelo menos 5 caracteres. Exemplo: Proposta solicitada pelo cliente.'};for(const f of form.fields)if(helps[f.key])f.help=helps[f.key];};
app.methods.waIsSticker=function(m){return m.message_type==='sticker'||m.media?.kind==='sticker'};
app.methods.waMediaCaption=function(m){const text=m.content||'';if(!this.waHasAttachment(m))return text;return text.replace(/^\*[^\n]+:\*\s*/,'').replace(/^(Figurinha|Áudio|Imagem|Vídeo):?\s*$/i,'').trim()};
app.methods.waAcceptDroppedFile=function(event){if(this.waBusy||this.waRecording||!this.waSelectedConversation||this.waSelectedConversation.status==='encerrada')return;const files=event.dataTransfer?.files||event.clipboardData?.files;if(!files?.length)return;event.preventDefault();const file=files[0],kind=file.type.startsWith('image/')?'visual':file.type.startsWith('video/')?'visual':file.type.startsWith('audio/')?'audio':'document';this.waChooseFile({target:{files:[file],dataset:{kind},value:''}});if(files.length>1)this.waNotice='Prepare um arquivo por vez. Confira a prévia antes de enviar.'};
app.methods.waGrowInput=function(event){const input=event.target;input.style.height='auto';input.style.height=Math.min(140,input.scrollHeight)+'px'};
app.methods.waSendShortcut=function(event){if(event.key!=='Enter'||event.shiftKey||event.isComposing||event.keyCode===229)return;event.preventDefault();if(event.repeat||this.waBusy||this.waRecording||!this.waSelectedConversation||this.waSelectedConversation.status==='encerrada')return;if(this.waKind==='text'?!this.waText.trim():!this.waFile)return;const result=this.waSend();Promise.resolve(result).then(()=>{if(!this.waText)this.$nextTick(()=>{const input=this.$el?.querySelector('.tux-wa-composer>textarea');if(input){input.style.height='44px';input.focus()}})}).catch(()=>{});return result};

const waMeterData=app.data;
app.data=function(){return {...waMeterData.call(this),waAudioLevels:Array(24).fill(4)}};
app.methods.waClearMeter=function(){cancelAnimationFrame(this._waMeterFrame);this._waMeterFrame=null;this._waMeterSource?.disconnect();this._waMeterSource=null;this._waMeterContext?.close().catch(()=>{});this._waMeterContext=null;this.waAudioLevels=Array(24).fill(4)};
const waMeterStart=app.methods.waStartRecording;
app.methods.waStartRecording=async function(){await waMeterStart.call(this);if(!this.waRecording||!this.waRecordStream)return;try{const Audio=window.AudioContext||window.webkitAudioContext;if(!Audio)return;this.waClearMeter();const ctx=new Audio(),source=ctx.createMediaStreamSource(this.waRecordStream),analyser=ctx.createAnalyser();this._waMeterContext=ctx;this._waMeterSource=source;analyser.fftSize=256;source.connect(analyser);await ctx.resume();if(!this.waRecording){this.waClearMeter();return}const buffer=new Uint8Array(analyser.fftSize);let last=0;const tick=time=>{if(!this.waRecording){this.waClearMeter();return}if(time-last>=70){analyser.getByteTimeDomainData(buffer);let sum=0;for(const sample of buffer){const v=(sample-128)/128;sum+=v*v}const level=Math.min(32,4+Math.sqrt(sum/buffer.length)*110);this.waAudioLevels=[...this.waAudioLevels.slice(1),level];last=time}this._waMeterFrame=requestAnimationFrame(tick)};this._waMeterFrame=requestAnimationFrame(tick)}catch{this.waClearMeter()}};
const waMeterStop=app.methods.waStopRecording;
app.methods.waStopRecording=function(cancel=false){this.waClearMeter();return waMeterStop.call(this,cancel)};

const waLayoutMounted=app.mounted,waLayoutUnmount=app.beforeUnmount;
 app.mounted=function(){waLayoutMounted?.call(this);const fit=()=>{if(this.component!=='whatsapp')return;const el=this.$el;if(el?.style)el.style.setProperty('--wa-window-height',Math.max(360,window.innerHeight-el.getBoundingClientRect().top-12)+'px')};this._waFit=fit;window.addEventListener('resize',fit);this.$watch('component',()=>this.$nextTick(fit));this.$nextTick(fit);};
 app.beforeUnmount=function(){window.removeEventListener('resize',this._waFit);waLayoutUnmount?.call(this)};
 const voiceData=app.data;
app.data=function(){return {...voiceData.call(this),waCallLoading:false,waCallState:null,waRejecting:false}};
const voiceForms=app.methods.prepareForms;
app.methods.prepareForms=function(){voiceForms.call(this);if(this.component!=='calls/settings')return;const r=this.page.record||{};this.forms.push({key:'voiceCalls',title:'Salvar chamadas WhatsApp',endpoint:'/empresa/chamadas',model:{...r,token:''},fields:[field('instance_name','Nome da instância Evolution desta empresa'),field('token','Token do dispositivo WavoIP (vazio mantém o atual)','password',{help:'Use o mesmo dispositivo configurado na Evolution. Nunca use a chave da API Evolution neste campo.'}),field('enabled','Ativar chamadas via WavoIP','checkbox')]})};
app.methods.waVoiceCleanup=function(){for(const off of this._waVoiceListeners||[])off?.();this._waVoiceListeners=[];this._waVoiceApi=null;this.waCallState=null;this._waVoiceModule?.destroy();this._waVoiceModule=null};
app.methods.waVoiceState=function(call,status){const phone=String(call?.peer?.phone||'').replace(/\D/g,'');const contact=this.waConversations?.find(c=>String(c.phone||'').replace(/\D/g,'')===phone);this.waCallState={id:call?.id,status,phone:phone||'Número não informado',name:contact?.client_name||contact?.display_name||call?.peer?.displayName||''};this._waVoiceApi?.widget.open()};
app.methods.waRejectCall=async function(){if(this.waRejecting)return;const offers=this._waVoiceApi?.call.getOffers()||[],offer=offers.find(x=>x.id===this.waCallState?.id)||offers[0];if(!offer){this.waCallState=null;return}this.waRejecting=true;this.waError='';try{const result=await offer.reject();if(result?.err)throw Error(typeof result.err==='string'?result.err:result.err.message||'WavoIP não confirmou a recusa.');const remaining=this._waVoiceApi?.call.getOffers()?.filter(x=>x.id!==offer.id)||[];if(remaining.length)this.waVoiceState(remaining[0],'Recebendo chamada');else this.waCallState=null;}catch(e){this.waError=e.message||'Não foi possível recusar a chamada.'}finally{this.waRejecting=false}};
app.methods.waStopLocalRing=function(){if(this._waVoiceApi?.call.getCallActive()){this._waVoiceApi.widget.open();this.waError='Há uma ligação ativa. Finalize pelo painel de chamadas.';return}this.waVoiceCleanup()};
app.methods.waVoiceEnsure=async function(){
 if(this._waVoiceApi)return this._waVoiceApi;if(this._waVoicePending)return this._waVoicePending;
 const cid=this.activeCompany?.id,uid=this.sessionUser?.id,current=()=>!!this.sessionUser&&this.activeCompany?.id===cid&&this.sessionUser.id===uid;
 this._waVoicePending=(async()=>{if(!window.isSecureContext)throw Error('Abra o ERP por HTTPS ou localhost para usar chamadas.');const access=await this.response('/atendimento/acessos');if(!access.admin)return null;const {voice}=await this.response('/atendimento/chamadas/config');if(!voice.enabled)return null;if(!current())return null;
 const sdk=await import('https://cdn.jsdelivr.net/npm/@wavoip/wavoip-webphone@1.9.1/dist/index.es.js');if(!current())return null;this._waVoiceModule=sdk.default;
 const api=await sdk.default.render({theme:this.appearance==='dark'?'dark':'light',platform:'tuxtech-erp',position:'top-right',widget:{startOpen:false,showWidgetButton:false},settingsMenu:{deviceMenu:{show:false,showAddDevices:false,showEnableDevicesButton:false,showRemoveDevicesButton:false}}});
 if(!current()){sdk.default.destroy();return null}this._waVoiceApi=api;
 for(const device of api.device.get())if(device.token)api.device.remove(device.token);
 this._waVoiceListeners=[api.on('offer:received',offer=>this.waVoiceState(offer,'Recebendo chamada')),api.on('call:started',call=>this.waVoiceState(call,'Chamando')),api.on('call:accepted',call=>this.waVoiceState(call,'Em ligação')),api.on('call:ended',()=>{this.waCallState=null})];
 api.device.add(voice.token,false);api.device.enable(voice.token);
 const call=api.call.getCallActive()||api.call.getCallOutgoing()||api.call.getOffers()?.[0];if(call)this.waVoiceState(call,'Chamada em andamento');return api;
 })();try{return await this._waVoicePending}finally{this._waVoicePending=null}
};
app.methods.waCallPanel=async function(){if(this.waCallLoading)return;this.waCallLoading=true;try{const api=await this.waVoiceEnsure();if(!api)throw Error('O administrador precisa ativar as chamadas em Minha empresa.');api.widget.open()}catch(e){this.waError=e.message}finally{this.waCallLoading=false}};
app.methods.waOpenCalls=async function(){if(this.waCallLoading||this.waRecording||!this.waSelected)return;this.waCallLoading=true;try{const api=await this.waVoiceEnsure();if(!api)throw Error('O administrador precisa ativar as chamadas em Minha empresa.');if(api.call.getCallActive()||api.call.getCallOutgoing()||api.call.getOffers()?.length){api.widget.open();return}const result=await this.response('/atendimento/chamadas/'+this.waSelected,'POST',{});api.call.setInput(result.voice.number);api.widget.open()}catch(e){this.waError=e.message}finally{this.waCallLoading=false}};
const voiceLogout=app.methods.logout;
app.methods.logout=async function(...args){this.waVoiceCleanup();return voiceLogout.apply(this,args)};
const voiceUnmount=app.beforeUnmount;
app.beforeUnmount=function(){this.waVoiceCleanup();voiceUnmount?.call(this)};
const voiceMounted=app.mounted;
app.mounted=function(){voiceMounted?.call(this);const connect=()=>{if(this.sessionUser&&this.component==='whatsapp')this.waVoiceEnsure().catch(e=>{this.waError=e.message})};this.$watch('component',connect);this.$watch(()=>this.activeCompany?.id,()=>{this.waVoiceCleanup();connect()});this.$watch('sessionUser',user=>{if(!user)this.waVoiceCleanup()});this.$nextTick(connect)};

app.methods.modernNavIcon=function(route){const icons={"person":"M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0","box":"m3 7 9-5 9 5v10l-9 5-9-5V7Zm0 0 9 5 9-5M12 12v10","file":"M14 2H6v20h12V6l-4-4Zm0 0v5h5M8 12h8M8 16h8","chat":"M21 11a9 9 0 0 1-9 9H3l2-5a9 9 0 1 1 16-4Z","chart":"M3 3v18h18M7 16v-5m5 5V7m5 9V4","grid":"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z","wallet":"M3 5h17v16H3V5Zm0 0V3h15M15 11h6v5h-6z"};return icons[/whatsapp|assistente|contatos/.test(route)?'chat':/clientes|fornecedores|equipe|perfil/.test(route)?'person':/financeiro|cobrancas|custos|compras/.test(route)?'wallet':/relatorios/.test(route)?'chart':/produtos|insumos|estoque/.test(route)?'box':/orcamentos|contratos|os|expedicao/.test(route)?'file':'grid']};
const accessForms=app.methods.prepareForms;
app.methods.prepareForms=function(){accessForms.call(this);if(this.component!=='team')return;const choices=Object.fromEntries(['Comercial','Orçamentos','Financeiro','Produção','Suporte'].map(x=>[x,x]));for(const form of this.forms){if(form.key==='localUser'||form.key.startsWith('member')){const uid=Number(form.key.replace('member',''));form.model.queues=this.page.attendancePermissions?.find(x=>Number(x.user_id)===uid)?.queues||[];form.fields.push(field('queues','Filas de atendimento permitidas','multiselect',{options:choices,help:'Administrador acessa todas. Outros usuários sem fila não acessam conversas. Conversas atribuídas ficam exclusivas do responsável até finalizar ou transferir.'}))}}};
const accessData=app.data;
app.data=function(){return {...accessData.call(this),waResponsibleMembers:[],waResponsibleId:'',waAccessAdmin:false,waAssignBusy:false}};
const accessLoad=app.methods.waLoad;
app.methods.waLoad=async function(...args){const result=await accessLoad.apply(this,args);try{const p=await this.response('/atendimento/acessos');this.waAccessAdmin=p.admin;this.waQueues=p.queues;if(!this.waConversations.some(c=>Number(c.id)===Number(this.waSelected))){this.waSelected=null;this.waMessages=[];this.waResponsibleMembers=[];this.waClearAttachments?.()}}catch(e){this.waError=e.message}return result};
const accessOpen=app.methods.waOpen;
app.methods.waOpen=async function(c,...args){const result=await accessOpen.call(this,c,...args);try{const data=await this.response('/atendimento/conversas/'+c.id+'/responsavel');if(Number(this.waSelected)===Number(c.id)){this.waResponsibleMembers=data.members;this.waResponsibleId=c.responsible_user_id||''}}catch(e){this.waError=e.message;this.waSelected=null;this.waMessages=[];this.waClearAttachments?.()}return result};
app.methods.waAssignResponsible=async function(){if(this.waAssignBusy||!this.waSelected)return;this.waAssignBusy=true;try{await this.response('/atendimento/conversas/'+this.waSelected+'/responsavel','POST',{user_id:this.waResponsibleId||null});await this.waLoad(false)}catch(e){this.waError=e.message}finally{this.waAssignBusy=false}};

app.methods.attendanceDuration=function(value){if(value===null||value===undefined)return 'Sem medição';const s=Math.max(0,Math.round(Number(value)));return (Math.floor(s/3600)?Math.floor(s/3600)+'h ':'')+Math.floor(s%3600/60)+'min '+s%60+'s'};
app.methods.attendanceColumn=function(key){return {queue_name:'Fila',name:'Atendente',attended:'Ciclos com participação',tma:'Tempo médio',total_seconds:'Tempo total',responses:'Respostas',good:'Bom',bad:'Ruim',neutral:'Indiferente',positive:'Positivas',opened:'Abertas agora',unassigned:'Sem responsável',assigned:'Com responsável',day:'Data',closed:'Finalizados'}[key]||key};
app.methods.attendancePositive=function(){const rows=this.page.satisfaction||[],total=rows.reduce((n,x)=>n+x.responses,0);return total?(100*rows.reduce((n,x)=>n+x.good,0)/total).toLocaleString('pt-BR',{maximumFractionDigits:1})+'%':'Sem respostas'};
const attendanceTitle=app.computed.currentTitle;
app.computed.currentTitle=function(){return this.component==='attendance/report'?'Painel de atendimento':attendanceTitle.call(this)};
const attendanceNav=app.computed.navigationGroups;
app.computed.navigationGroups=function(){const groups=attendanceNav.call(this).map(g=>({...g,items:[...g.items]}));if(this.page.canManageTeam){const group=groups.find(g=>g.items.some(i=>i[0].startsWith('/relatorios')))||groups.at(-1);if(group&&!group.items.some(i=>i[0]==='/relatorios/atendimento'))group.items.push(['/relatorios/atendimento','Painel de atendimento'])}return groups};
const attendanceActive=app.computed.activeMenuRoute;
app.computed.activeMenuRoute=function(){return this.route.split('?')[0]==='/relatorios/atendimento'?'/relatorios/atendimento':attendanceActive.call(this)};

const attendanceChartData=app.data;
app.data=function(){return {...attendanceChartData.call(this),attendanceSurveyQueue:'',attendanceRefreshing:false}};
app.methods.attendanceDays=function(){const rows=this.page.daily||[],f=this.page.filters||{},start=Date.parse(f.from+'T12:00:00Z'),end=Date.parse(f.to+'T12:00:00Z');if(!Number.isFinite(start)||!Number.isFinite(end))return [];if((end-start)/86400000>89){const months={};for(const r of rows){const [d,m,y]=r.day.split('/');const key=y+'-'+m;months[key]=(months[key]||0)+r.closed}return Object.entries(months).sort().map(([key,closed])=>({day:key.slice(5)+'/'+key.slice(0,4),closed}))}const totals=Object.fromEntries(rows.map(r=>[r.day,r.closed]));const result=[];for(let t=start;t<=end;t+=86400000){const iso=new Date(t).toISOString().slice(0,10),key=iso.slice(8)+'/'+iso.slice(5,7)+'/'+iso.slice(0,4);result.push({day:key.slice(0,5),full:key,closed:totals[key]||0})}return result};
app.methods.attendanceMax=function(rows,key){return Math.max(1,...rows.map(x=>Number(x[key])||0))};
app.methods.attendanceRatings=function(){const rows=(this.page.satisfaction||[]).filter(x=>!this.attendanceSurveyQueue||x.queue_name===this.attendanceSurveyQueue);return [{label:'Bom',key:'good',color:'#43ad55'},{label:'Ruim',key:'bad',color:'#e95b5b'},{label:'Indiferente',key:'neutral',color:'#94a3b8'}].map(x=>({...x,total:rows.reduce((n,r)=>n+Number(r[x.key]||0),0)}))};
app.methods.attendanceDonut=function(){const ratings=this.attendanceRatings(),total=ratings.reduce((n,r)=>n+r.total,0);if(!total)return 'var(--tx-border)';let cursor=0;return 'conic-gradient('+ratings.map(r=>{const start=cursor;cursor+=r.total/total*100;return r.color+' '+start+'% '+cursor+'%'}).join(',')+')'};
app.methods.attendanceRefresh=async function(){if(this.busy||this.attendanceRefreshing)return;this.attendanceRefreshing=true;try{const r=await this.response(this.route);if(this.component==='attendance/report')this.page=r.props}catch(e){this.failed=true;this.notice=e.message}finally{this.attendanceRefreshing=false}};
const attendanceChartMounted=app.mounted,attendanceChartUnmount=app.beforeUnmount;
app.mounted=function(){attendanceChartMounted?.call(this);this._attendanceChartTimer=setInterval(()=>{if(this.sessionUser&&this.component==='attendance/report'&&document.visibilityState==='visible')this.attendanceRefresh()},30000)};
app.beforeUnmount=function(){clearInterval(this._attendanceChartTimer);attendanceChartUnmount?.call(this)};

app.methods.companyWhatsApp=async function(action,instance_name){
 if(this.busy)return;
 this.busy=true;this.failed=false;this.notice='';this.companyWaResult=null;const page=this.page;
 try{const result=await this.response('/flowfuse/instances/'+action,'POST',{instance_name});
 if(this.page!==page||this.component!=='company')return;
 this.companyWaResult=result.deleted?null:result;if(result.deleted)this.notice='Instância excluída. Você pode criar uma nova conexão.';const list=await this.response('/flowfuse/instances');
 if(this.page===page&&this.component==='company')this.instances=list.instances;
 }catch(e){if(this.page===page){this.failed=true;this.notice=e.message}}finally{this.busy=false}
};

// Etapa 1: keep the identity of an attempt across a lost response/reload.
const stage1Post=app.methods.waPost,stage1Requests=new Map();
app.methods.waPost=async function(url,data){
 if(url!=='/tuxtech/wa/send')return stage1Post.call(this,url,data);
 const signature=JSON.stringify([this.sessionUser?.id,this.page.activeCompanyId,data]);let h=2166136261;
 for(let i=0;i<signature.length;i++)h=Math.imul(h^signature.charCodeAt(i),16777619);
 const key='tuxtech-send-'+this.sessionUser?.id+'-'+this.page.activeCompanyId+'-'+data.conversation_id+'-'+(h>>>0).toString(16);
 let id=stage1Requests.get(key);try{id=id||sessionStorage.getItem(key)}catch(_){}id=id||uuid();stage1Requests.set(key,id);try{sessionStorage.setItem(key,id)}catch(_){}
 const response=await erpFetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,request_id:id})});
 let result;try{result=await response.json()}catch(_){throw Error('Resposta perdida. Confira a conversa antes de tentar novamente.')}
 if(!response.ok||!result.ok){if(result.errors?.new_request_id){stage1Requests.delete(key);try{sessionStorage.removeItem(key)}catch(_){}}throw Error(result.message||result.error||'Não foi possível confirmar o envio.')}
 stage1Requests.delete(key);try{sessionStorage.removeItem(key)}catch(_){}return result;
};
const stage1Forms=app.methods.prepareForms;
app.methods.prepareForms=function(){
 stage1Forms.call(this);const p=this.page,r=this.route.split('?')[0],d=new Date().toISOString().slice(0,10);
 if(this.component==='purchasing/form')for(const form of this.forms)if(form.key==='purchase'){form.model.payment_due_date=d;form.fields.splice(2,0,field('payment_due_date','Vencimento da compra','date'))}
 if(this.component==='purchasing/show'&&!['rascunho','cancelado'].includes(p.order.status)){
  this.forms.push({key:'purchaseDue',title:'Conferir vencimento da compra',endpoint:r+'/vencimento',model:{...request(),revision:p.order.finance_revision||0,payment_due_date:p.payables?.[0]?.due_date||''},fields:[field('payment_due_date','Vencimento acordado com o fornecedor','date'),reason()]});
  const dues=(p.payables||[]).filter(x=>Number(x.balance)>0);
  if(dues.length)this.forms.push({key:'purchasePayment',title:'Registrar pagamento da compra',endpoint:r+'/pagamentos',model:{...request(),revision:p.order.finance_revision||0,due_sequence:dues[0].sequence,amount:'',paid_date:d,reference:''},fields:[select('due_sequence','Parcela',Object.fromEntries(dues.map(x=>[x.sequence,x.label+' · '+x.due_date+' · saldo '+this.formatNumber(x.balance,true)]))),decimal('amount','Valor pago'),field('paid_date','Data do pagamento','date'),field('reference','Referência / comprovante'),reason()]});
  const reversed=new Set((p.payments||[]).map(x=>Number(x.reversal_id)));
  for(const pay of p.payments||[])if(!pay.reversal_id&&!reversed.has(pay.id))this.forms.push({key:'purchaseReverse'+pay.id,title:'Estornar pagamento #'+pay.id,endpoint:r+'/pagamentos',model:{...request(),revision:p.order.finance_revision||0,due_sequence:pay.due_sequence,reversal_id:pay.id,amount:pay.amount,paid_date:d},fields:[field('paid_date','Data do estorno','date'),reason()]});
 }
 if(this.component==='company'&&p.canEdit)for(const row of p.outbox||[])if(['enviando','incerto'].includes(row.status))this.forms.push({key:'waResolve'+row.id,title:'Conferir envio WhatsApp #'+row.id+' · '+row.summary,endpoint:'/atendimento/envios/'+row.id+'/reconciliar',model:{...request(),status:'',confirmed:false},fields:[select('status','Resultado verificado no WhatsApp',{confirmado_enviado:'Mensagem encontrada no WhatsApp',confirmado_nao_enviado:'Confirmei que a mensagem não foi enviada'}),field('confirmed','Conferi no WhatsApp antes de resolver esta tentativa','checkbox'),reason()]});
};
const stage1Tables=app.methods.makeTables;
app.methods.makeTables=function(){const tables=stage1Tables.call(this);if(this.component==='purchasing/show'){tables.push({title:'Contas a pagar da compra',data:this.page.payables,columns:['sequence','due_date','amount','paid','balance','status']},{title:'Pagamentos e estornos',data:this.page.payments,columns:['id','paid_date','amount','reference','reversal_id','actor']})}if(this.component==='company'&&this.page.canEdit)tables.push({title:'Envios WhatsApp (até 100; pendências primeiro)',data:this.page.outbox,columns:['id','instance_name','summary','status','actor','updated_at']});return tables};
const stage1Cell=app.methods.formatCell;
app.methods.formatCell=function(value,key){if(key==='source_type'&&value==='purchase')return 'Compra';if(['modeled_cost','estimated_profit'].includes(key)&&value==null)return 'Indisponível';return stage1Cell.call(this,value,key)};
