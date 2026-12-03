// Shared interaction policy; assembled inside the existing app factory.
const experienceData=app.data;
app.data=function(){return {...experienceData.call(this),uxDialog:null,uxOperationState:'idle',uxLastError:null,uxDrafts:{}}};
app.methods.uxAsk=function({title,description,confirmLabel='Confirmar'}){
 if(this.uxDialog)return Promise.resolve(false);
 return new Promise(resolve=>{this.uxDialog={title,description,confirmLabel,resolve,returnFocus:typeof document!=='undefined'?document.activeElement:null};this.$nextTick(()=>this.$refs.uxDialog?.querySelector('[data-dialog-cancel]')?.focus())});
};
app.methods.uxClose=function(accepted){const dialog=this.uxDialog;if(!dialog)return;this.uxDialog=null;dialog.resolve(accepted);this.$nextTick(()=>dialog.returnFocus?.isConnected&&dialog.returnFocus.focus());};
app.methods.uxAccept=function(){this.uxClose(true)};
app.methods.uxCancel=function(){this.uxClose(false)};
app.methods.uxDialogKey=function(event){if(event.key==='Escape'){event.preventDefault();this.uxCancel();return}if(event.key!=='Tab')return;const nodes=[...event.currentTarget.querySelectorAll('button:not([disabled]),[href],input:not([disabled]),[tabindex="0"]')];if(!nodes.length)return;const first=nodes[0],last=nodes[nodes.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}};
app.methods.uxDraftKey=function(){return [this.sessionUser?.id,this.page.activeCompanyId,this.route].join(':')};
app.methods.uxSafeDraft=function(form){if(!/^(?:\/cadastros\/|\/producao-cadastros\/|\/compras(?:\/|$)|\/orcamentos(?:\/|$)|\/os\/|\/operacoes\/|\/entregas\/|\/estoque\/)/.test(this.route))return null;
 const safe=(v,key='')=>{if(/password|senha|secret|token|credential|csrf|file|proof|attachment/i.test(key))return undefined;if(typeof File!=='undefined'&&v instanceof File)return undefined;if(Array.isArray(v))return v.map(x=>safe(x));if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,safe(x,k)]).filter(([,x])=>x!==undefined));return v};return safe(form.model);
};
const experienceResponse=app.methods.response;
app.methods.response=async function(url,method='GET',...args){try{return await experienceResponse.call(this,url,method,...args)}catch(e){if(method!=='GET')this.uxLastError={status:e.status||0};throw e}};
const experienceVisit=app.methods.visit;
app.methods.visit=async function(...args){
 if(!this.busy&&this.uxOperationState!=='processing'&&this.sessionUser){const rows={};for(const form of this.forms||[]){const model=this.uxSafeDraft(form);if(model)rows[form.key]=model}if(Object.keys(rows).length)this.uxDrafts[this.uxDraftKey()]=rows;}
 const result=await experienceVisit.apply(this,args);
 if(!this.failed&&this.uxOperationState!=='processing'){this.uxOperationState='idle';this.uxLastError=null;const drafts=this.uxDrafts[this.uxDraftKey()];if(drafts){for(const form of this.forms||[])if(drafts[form.key])Object.assign(form.model,drafts[form.key]);this.notice='Rascunho recuperado. Confira os dados e a revisão antes de salvar.';}}
 return result;
};
const experienceSubmit=app.methods.submit;
app.methods.submit=async function(form){if(this.busy||this.uxDialog)return;
 const endpoint=typeof form.endpoint==='string'?form.endpoint:'';
 if((/\/(?:cancelar|cancel|revogar-outras|estornar)(?:$|\?)/.test(endpoint)||form.method==='DELETE'||form.model?.active===false||['cancelar','estornar','cancel'].includes(form.model?.action)||/^(cancel|revoke|reverse|delete|costReverse|purchaseReverse|saleReverse)/i.test(form.key))&&!await this.uxAsk({title:form.title||'Confirmar cancelamento',description:'Confira o registro e a justificativa. Esta ação será validada pelo servidor e ficará no histórico. Cancelar esta confirmação mantém o formulário preenchido.',confirmLabel:'Confirmar ação'}))return;
 const key=this.uxDraftKey();this.uxLastError=null;this.uxOperationState='processing';
 try{await experienceSubmit.call(this,form);if(this.failed){this.uxComplements[form.key]=true;const status=this.uxLastError?.status;this.uxOperationState=status===409?'conflict':status===0||status>=500?'uncertain':'error';if(this.uxOperationState==='conflict')this.notice+=' Seus dados foram mantidos. Confira a versão atual antes de reaplicar a alteração.';if(this.uxOperationState==='uncertain')this.notice+=' O resultado precisa ser conferido no registro ou histórico antes de repetir a ação.';}else{delete this.uxDrafts[key];this.uxOperationState='success';}}
 finally{if(this.uxOperationState==='processing')this.uxOperationState='idle';}
};
const experienceCompanyWhatsApp=app.methods.companyWhatsApp;
app.methods.companyWhatsApp=async function(action,name){if(action==='delete'&&!await this.uxAsk({title:'Excluir conexão WhatsApp',description:'O WhatsApp será desconectado e a instância removida da Evolution. O histórico salvo no ERP permanece. Para voltar a operar, será necessário criar e conectar novamente.',confirmLabel:'Excluir conexão'}))return;return experienceCompanyWhatsApp.call(this,action,name)};
const experienceLogout=app.methods.logout;app.methods.logout=async function(){this.uxDrafts={};return experienceLogout.call(this)};
app.methods.uxConnectionName=function(instance){const stored=(this.instances||[]).find(x=>x.instance_name===instance?.instance_name);return instance?.display_name||stored?.display_name||instance?.friendly_name||'WhatsApp da empresa'};
const experienceLabel=app.methods.label;app.methods.label=function(key){return ({instance_name:'Conexão WhatsApp',connection_name:'Conexão WhatsApp',technical_identifier:'Identificador técnico',created_at:'Criado em',current:'Sessão atual',revision:'Versão do registro',retry_count:'Novas tentativas',owner_id:'Responsável',effective_status:'Situação atual',current_balance:'Saldo atual',cost_center:'Centro de custo',eligible_cost:'Custo elegível',planned_hours:'Horas planejadas',recorded_hours:'Horas apontadas',unrecorded_capacity:'Capacidade sem apontamento (h)',over_capacity:'Horas acima do planejado',coverage_note:'Cobertura dos dados',formula:'Como é calculado',promised_date:'Data prometida',at:'Quando',action:'Ação',subject:'Registro',actor:'Responsável',user_id:'ID do responsável',payload:'Dados registrados',body:'Mensagem',queue:'Fila',active:'Ativo',expires_at:'Válido até'})[key]||experienceLabel.call(this,key)};
const experienceTables=app.methods.makeTables;app.methods.makeTables=function(){const tables=experienceTables.call(this);if(this.component==='company')for(const table of tables){const cols=table.columns||table.cols;if(cols?.includes('instance_name')){const key=table.columns?'columns':'cols';table[key]=cols.map(x=>x==='instance_name'?'connection_name':x);table.data=this.recordRows(table.data).map(x=>({...x,connection_name:this.uxConnectionName(x)}));}}return tables;};

const experienceDate=app.methods.date;app.methods.date=function(value){if(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)){const [year,month,day]=value.split('-');return day+'/'+month+'/'+year}return experienceDate.call(this,value)};
const experienceCell=app.methods.formatCell;app.methods.formatCell=function(value,key){if(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&/(?:date$|_on$|^day$)/.test(key))return this.date(value);if(/status|state|decision/.test(key)){const names={uncertain:'Resultado incerto',incerto:'Resultado incerto',aguardando_aprovacao:'Aguardando aprovação',sem_saldo_aberto:'Sem saldo aberto',promessa_vencida:'Promessa vencida',pending:'Pendente',confirmed:'Confirmado',failed:'Falhou',aberta:'Aberta',aprovado:'Aprovado',reprovado:'Reprovado',separado:'Separado',ocorrencia:'Ocorrência de entrega'};if(names[value])return names[value]}return experienceCell.call(this,value,key)};
