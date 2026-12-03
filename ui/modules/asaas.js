const asaasData=app.data;
app.data=function(){const d=asaasData.call(this);const group=d.groups.find(g=>g.items.some(i=>i[0]==='/empresa'));group?.items.push(['/integracoes/asaas','Asaas · Integração','admin']);return {...d,asaasForm:{environment:'sandbox',name:'Conta Asaas',expected_document:'',api_key:'',webhook_token:''},asaasBusy:false,asaasMessage:'',asaasFailed:false};};
app.methods.asaasReset=function(){this.asaasForm={environment:'sandbox',name:'Conta Asaas',expected_document:'',api_key:'',webhook_token:''};this.asaasMessage='';this.asaasFailed=false;};
app.methods.asaasToken=function(){const bytes=crypto.getRandomValues(new Uint8Array(32));this.asaasForm.webhook_token=btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');};
app.methods.asaasCopyToken=async function(){try{if(!this.asaasForm.webhook_token)throw Error('Gere ou informe o token primeiro.');await navigator.clipboard.writeText(this.asaasForm.webhook_token);this.asaasMessage='Token copiado. Cole na configuração do webhook do Asaas e salve a conexão.';this.asaasFailed=false;}catch{this.asaasMessage='Não foi possível copiar. Selecione o campo do token e copie manualmente.';this.asaasFailed=true;}};
app.methods.asaasLabel=function(value){return {sandbox:'Homologação',production:'Produção',configured:'Aguardando teste',verified:'Titular conferido',error:'Falha no teste',paused:'Pausada',pending:'Aguardando processamento',running:'Processando',done:'Concluído',failed:'Falhou',cancelled:'Cancelado',received_for_review:'Recebido para revisão',verify_account:'Conferir titular'}[value]||value;};
app.methods.asaasAction=async function(action,connection){
 if(this.asaasBusy)return;
 if(action==='pausar'&&!await this.uxAsk({title:'Pausar conexão Asaas',description:'Impede novos testes e cancela os pendentes. O histórico e os eventos recebidos continuam preservados. Esta ação não cancela cobranças no Asaas.',confirmLabel:'Pausar conexão'}))return;
 const scope=this.sessionUser?.id+':'+this.page.activeCompanyId;
 this.asaasBusy=true;this.asaasFailed=false;this.asaasMessage='';
 const current=(this.page.connections||[]).find(c=>c.environment===this.asaasForm.environment);
 const body={...(action==='salvar'?this.asaasForm:{}),request_id:uuid(),revision:connection?.revision||current?.revision||0,reason:action==='salvar'?'Configuração Asaas revisada pelo administrador':action==='testar'?'Solicitada conferência do titular Asaas':'Pausa da conexão Asaas solicitada'};
 try{
  const result=await this.response(action==='salvar'?'/integracoes/asaas':'/integracoes/asaas/'+connection.id+'/'+action,'POST',body);
  this.asaasForm.api_key='';this.asaasForm.webhook_token='';
  await this.visit('/integracoes/asaas');
  if(scope===this.sessionUser?.id+':'+this.page.activeCompanyId)this.asaasMessage=result.saved;
 }catch(e){if(!e.staleResponse&&scope===this.sessionUser?.id+':'+this.page.activeCompanyId){this.asaasFailed=true;this.asaasMessage=e.message;}}
 finally{body.api_key='';body.webhook_token='';this.asaasBusy=false;}
};
const asaasVisit=app.methods.visit;
app.methods.visit=async function(...args){this.asaasForm.api_key='';this.asaasForm.webhook_token='';const result=await asaasVisit.apply(this,args);this.asaasReset();return result;};
const asaasClear=app.methods.clearPrivateView;
app.methods.clearPrivateView=function(){this.asaasReset();return asaasClear.apply(this,arguments);};
const asaasTitle=app.methods.titleForComponent;
app.methods.titleForComponent=function(){return this.component==='asaas/settings'?'Asaas · Integração':asaasTitle.call(this);};
