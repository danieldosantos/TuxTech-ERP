'use strict';
const {Context,must,integer,today,D}=require('./core');
// A provision is retained even on timeout: the supplier may have processed the call.
async function reserve(engine,s,config){
 const db=await engine.pool.connect();try{await db.query('BEGIN');const c=await new Context(engine,db,s,{method:'GET'}).attach();await db.query('SELECT pg_advisory_xact_lock($1)',[String(820000000+c.cid)]);
 const current=await c.setting('assistant_config',{});must(current.enabled&&current.data_consent&&current.revision===config.revision,'Configuração da IA mudou; refaça a consulta.',null,409);
 const budget=integer(current.monthly_budget_cents??0,'monthly_budget_cents',0,100000000),unit=integer(current.call_provision_cents??0,'call_provision_cents',0,1000000),limit=integer(current.monthly_call_limit??0,'monthly_call_limit',0,100000);
 must(budget>0&&unit>0&&limit>0,'Configure orçamento, provisão por chamada e limite mensal da IA.',null,429);
 const month=today().slice(0,7),usage=(await db.query("SELECT count(*)::int calls,coalesce(sum((data->>'provision_cents')::bigint),0)::text cents FROM tx11_records WHERE company_id=$1 AND type='assistant_usage' AND data->>'month'=$2",[c.cid,month])).rows[0];
 must(Number(usage.calls)<limit&&Number(usage.cents)+unit<=budget,'Limite mensal da IA atingido. Nenhuma nova chamada foi enviada.',null,429);
 const record=await c.put('assistant_usage',{month,provision_cents:unit,user_id:c.user.id,provider:current.provider,model:current.model,state:'reserved',at:new Date().toISOString()});await db.query('COMMIT');return record;
 }catch(e){await db.query('ROLLBACK');throw e}finally{db.release()}
}
// Structured data only. No contact details, free notes, attachments or credentials leave here.
function minimize(value,key=''){
 if(/name|nome|customer|cliente$|party|title|titulo|email|phone|telefone|document|cpf|cnpj|address|endereco|note|nota$|reason|comment|instruction|token|secret|key|href|url/i.test(key))return '[omitido]';
 if(Array.isArray(value))return value.map(x=>minimize(x));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,minimize(v,k)]));
 return value;
}
function receipt(name,args,result){return {tool:name,filters:args,analytics:name==='analise_erp'?result:null,period:result.periodo||{de:args.de||null,ate:args.ate||null,criterio:'Sem recorte de datas: posição atual ou todo o histórico da consulta.'},coverage:result.cobertura||result.totais||{total:result.total??result.total_contas??null,returned:result.registros?.length??result.contas?.length??null,note:'Ausência de apontamento não comprova custo zero; consulte a cobertura da fonte.'},reference:result,links:result.href?[{title:'Fonte de referência',href:result.href}]:[]};}
function answer(sources){if(sources.length&&sources.every(s=>s.tool==='orientacao'))return sources.map(s=>{const g=s.reference;return g.steps?g.title+'\n\n'+g.steps.map((step,i)=>(i+1)+'. '+step).join('\n')+'\n\nAtenção: '+g.caution+'\n\n'+g.scope:'Módulos disponíveis: '+(g.modulos||[]).map(m=>m.title+' ('+m.route+')').join('; ');}).join('\n\n');if(!sources.length)return 'Não foi consultada uma fonte do ERP. Não há dados verificados para responder. Faça uma pergunta com indicador, período e filtro. A IA não altera preço, prazo, pagamento ou estoque.';
 return 'Consulta verificada no ERP. Os valores abaixo são produzidos pelo servidor; campos nulos indicam informação indisponível. Sugestões exigem revisão humana antes de qualquer ação externa.\n\n'+sources.map((s,i)=>'Fonte '+(i+1)+': '+s.tool+'\n\n```json\n'+JSON.stringify({periodo:s.period,filtros:s.filters,cobertura:s.coverage,resultado:s.reference},null,2)+'\n```').join('\n\n');}
async function priorities(c,args){c.allow('vendas','producao');const kind=args.tipo||'materiais';must(['materiais','custos','acompanhamento'].includes(kind),'Prioridade inválida.');if(kind==='acompanhamento'){c.allow('vendas');const page=await require('./crm').route(c,{method:'GET',path:'/crm/sem-acompanhamento',query:{}});return {registros:page.props.records.data,total:page.props.records.total,criterio:page.props.definition,href:'/crm/sem-acompanhamento'};}
 const orders=await c.list('order',x=>!['concluida','cancelada'].includes(x.status));must(orders.length<=200,'Mais de 200 OS abertas: use os relatórios com filtros para investigar.',null,422);
 if(kind==='materiais'){const rows=await require('./segment-planning').materials(c,orders);return {registros:rows.filter(x=>D(x.shortage).gt(0)),total_os:orders.length,criterio:'Mesmo cálculo de materiais do planejamento: ordem de prazo, reservas próprias e saldo disponível; compra prevista não é saldo recebido.',href:'/planejamento'};}
 const rows=[];for(const order of orders){const r=await require('./dispatch-reports').reportOrder(c,order);rows.push({...r,id:order.id,custo_estimado:r.modeled_cost,href:'/relatorios/os/'+order.id});}return {registros:rows,total_os:orders.length,incompletos:rows.filter(x=>x.custo_estimado==null).length,criterio:'OS abertas; custo e consumo conforme relatório individual, sem substituir custo desconhecido por zero. Revisar desvios e cobertura antes de decidir.',href:'/relatorios'};
}
module.exports={reserve,minimize,receipt,answer,priorities};
