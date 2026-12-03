'use strict';
const crypto=require('node:crypto');
const {must,choice,integer,date,today,D,reason}=require('./core');
const finance=require('./daily-finance');
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
async function due(c,type,id,sequence){
 const source=await c.get(choice(type,['sale','order'],'source_type'),id);
 must(!['cancelado','cancelada','rascunho'].includes(source.status),'Documento cancelado ou não confirmado.',null,409);
 const rows=await require('./finance-agreements').rows(c,type,source),row=rows.find(x=>Number(x.sequence)===Number(sequence));
 must(row,'Parcela não encontrada.','due_sequence',404);return {source,row};
}
async function mapping(c,connection){
 must(connection.environment==='sandbox','Emissão em produção ainda não foi homologada.',null,409);
 must(connection.receivables_enabled&&connection.status==='verified','Habilite e confira a conexão de homologação antes de emitir.',null,409);
 await finance.account(c,connection.bank_account_id);await finance.category(c,connection.income_category_id,'receber');await finance.category(c,connection.fee_category_id,'pagar');
}
const publicColumns='id,connection_id,source_type,source_id,due_sequence,amount,due_date,billing_type,state,provider_status,provider_net,external_id,invoice_url,bank_slip_url,payment_code,qr_image,error_code,payment_id,lifecycle_revision,refunded_total,provider_refunds,send_started,created_at,updated_at';
async function route(c,r){
 if(!/^\/financeiro\/asaas(?:\/|$)/.test(r.path))return;c.allow(...(r.method==='GET'&&/^\/financeiro\/asaas\/\d+$/.test(r.path)?['financeiro','gestor']:['financeiro']));const b=r.body||{};
 if(r.method==='GET'){
  const match=r.path.match(/^\/financeiro\/asaas\/(\d+)$/);
  if(match){const charge=(await c.db.query('SELECT '+publicColumns+' FROM tx11_asaas_charges WHERE company_id=$1 AND id=$2',[c.cid,match[1]])).rows[0];must(charge,'Cobrança não encontrada.',null,404);return c.page('asaas/charge',{charge,operations:await require('./asaas-lifecycle').history(c,charge.id),currentUserId:Number(c.user.id),canDecide:c.can('gestor'),canFinance:c.can('financeiro')});}
  must(r.path==='/financeiro/asaas','Rota não encontrada.',null,404);
  const q=String(r.query?.q||'').slice(0,120),page=integer(r.query?.page||1,'page',1,100000);
  const connections=(await c.db.query('SELECT id,name,environment,status,revision,receivables_enabled,bank_account_id,income_category_id,fee_category_id FROM tx11_asaas_connections WHERE company_id=$1 ORDER BY id',[c.cid])).rows;
  const eligible=(await c.db.query(`SELECT d.*,coalesce((r.data->>'finance_revision')::int,0) finance_revision FROM tx11_finance_dues d JOIN tx11_records r ON r.company_id=d.company_id AND r.type=d.source_type AND r.id=d.source_id
   WHERE d.company_id=$1 AND d.source_type IN ('sale','order') AND d.balance>0 AND concat_ws(' ',d.number,d.title,d.party_name) ILIKE $2
   AND NOT EXISTS(SELECT 1 FROM tx11_asaas_charges a WHERE a.company_id=d.company_id AND a.source_type=d.source_type AND a.source_id=d.source_id AND a.due_sequence=split_part(d.source_key,':',3)::int AND a.state IN ('queued','sending','uncertain','issued','review'))
   ORDER BY d.due_date NULLS LAST,d.source_key LIMIT 50`,[c.cid,'%'+q.replace(/[\\%_]/g,'\\$&')+'%'])).rows;
  const charges=(await c.db.query('SELECT '+publicColumns+' FROM tx11_asaas_charges WHERE company_id=$1 ORDER BY id DESC LIMIT 21 OFFSET $2',[c.cid,(page-1)*20])).rows;
  return c.page('asaas/receivables',{connections,eligible,charges:charges.slice(0,20),hasNext:charges.length>20,page,query:q,today:today(),canConfigure:c.can('administrador')});
 }
 must(r.method==='POST','Método inválido.',null,405);must(b.request_id,'Atualize o formulário.','request_id');reason(b);
 if(r.path==='/financeiro/asaas/configurar'){
  c.allow('administrador');const connection=(await c.db.query('SELECT * FROM tx11_asaas_connections WHERE company_id=$1 AND id=$2 FOR UPDATE',[c.cid,integer(b.connection_id,'connection_id',1)])).rows[0];must(connection,'Conexão não encontrada.',null,404);c.revision(b,connection.revision);
  must(connection.environment==='sandbox','Produção permanece bloqueada nesta etapa.',null,409);const enabled=b.enabled===true;
  if(enabled){must(b.confirmed===true,'Confirme o uso desta empresa como ambiente de homologação.','confirmed');await finance.account(c,b.bank_account_id);await finance.category(c,b.income_category_id,'receber');await finance.category(c,b.fee_category_id,'pagar');}
  await c.db.query('UPDATE tx11_asaas_connections SET receivables_enabled=$3,bank_account_id=$4,income_category_id=$5,fee_category_id=$6,revision=revision+1,updated_at=now() WHERE company_id=$1 AND id=$2',[c.cid,connection.id,enabled,enabled?b.bank_account_id:connection.bank_account_id,enabled?b.income_category_id:connection.income_category_id,enabled?b.fee_category_id:connection.fee_category_id]);
  await c.audit('asaas.recebiveis_configurados','asaas:'+connection.id,{enabled},b.reason);return {redirect:'/financeiro/asaas',saved:'Configuração de homologação atualizada. Não foram emitidas cobranças.'};
 }
 const refresh=r.path.match(/^\/financeiro\/asaas\/(\d+)\/conciliar$/);
 if(refresh){const row=(await c.db.query('SELECT id,state FROM tx11_asaas_charges WHERE company_id=$1 AND id=$2',[c.cid,refresh[1]])).rows[0];must(row,'Cobrança não encontrada.',null,404);must(row.state!=='failed','A emissão foi recusada. Esta versão não reenvia uma intenção recusada; solicite revisão técnica dos dados antes de uma nova emissão.',null,409);await c.db.query('UPDATE tx11_asaas_charges SET next_check=now() WHERE company_id=$1 AND id=$2',[c.cid,row.id]);await c.db.query("UPDATE tx11_asaas_operations SET next_check=now() WHERE company_id=$1 AND charge_id=$2 AND status IN ('queued','sending','uncertain','review')",[c.cid,row.id]);await c.audit('asaas.conciliacao_solicitada','asaas-charge:'+row.id,{},b.reason);return {redirect:'/financeiro/asaas/'+row.id,saved:'Consulta solicitada. Uma tentativa incerta não será reenviada automaticamente.'};}
 must(r.path==='/financeiro/asaas','Rota não encontrada.',null,404);
 const type=choice(b.source_type,['sale','order'],'source_type'),id=integer(b.source_id,'source_id',1),seq=integer(b.due_sequence,'due_sequence',1,1000000),billing=choice(b.billing_type,['PIX','BOLETO'],'billing_type');
 const connection=(await c.db.query('SELECT * FROM tx11_asaas_connections WHERE company_id=$1 AND id=$2 FOR UPDATE',[c.cid,integer(b.connection_id,'connection_id',1)])).rows[0];must(connection,'Conexão não encontrada.',null,404);await mapping(c,connection);
 const old=(await c.db.query("SELECT id,billing_type,connection_id FROM tx11_asaas_charges WHERE company_id=$1 AND source_type=$2 AND source_id=$3 AND due_sequence=$4 AND state IN ('queued','sending','uncertain','issued','review')",[c.cid,type,id,seq])).rows[0];
 if(old){must(old.billing_type===billing&&Number(old.connection_id)===Number(connection.id),'Esta parcela já possui outra intenção de cobrança.',null,409);return {redirect:'/financeiro/asaas/'+old.id,saved:'A cobrança já está registrada; nenhuma duplicação foi solicitada.'};}
 const {source,row}=await due(c,type,id,seq);
 if(D(row.balance).isZero()){const paid=(await c.db.query('SELECT id FROM tx11_asaas_charges WHERE company_id=$1 AND source_type=$2 AND source_id=$3 AND due_sequence=$4 ORDER BY id DESC LIMIT 1',[c.cid,type,id,seq])).rows[0];must(paid,'Parcela já liquidada.',null,409);return {redirect:'/financeiro/asaas/'+paid.id,saved:'Parcela já liquidada; nenhuma nova emissão.'};}
 c.revision({revision:b.finance_revision},source.finance_revision||0);
 const amount=D(row.balance);must(amount.gt(0)&&amount.decimalPlaces()<=2,'Saldo não elegível para cobrança em centavos.',null,409);
 const day=date(b.due_date||row.due_date,'due_date');must(day>=today(),'Informe vencimento a partir de hoje.','due_date');await finance.open(c,today());
 const customer=await c.active('clientes',source.customer_id||source.snapshot?.customer?.id),docs=require('./documents'),document=docs.compact(customer.document);
 must(customer.person_type!=='estrangeiro'&&(docs.cpf(document)||(/^\d{14}$/.test(document)&&docs.cnpj(document))),'Revise o CPF/CNPJ brasileiro do cliente antes da integração.','customer_id');
 const payload={name:String(customer.name).slice(0,160),cpfCnpj:document,notificationDisabled:true};
 await c.db.query('INSERT INTO tx11_asaas_customers(company_id,connection_id,customer_id,external_reference,payload) VALUES($1,$2,$3,$4,$5) ON CONFLICT(connection_id,customer_id) DO NOTHING',[c.cid,connection.id,customer.id,'tuxtech:'+c.cid+':customer:'+customer.id,payload]);
 const link=(await c.db.query('SELECT * FROM tx11_asaas_customers WHERE company_id=$1 AND connection_id=$2 AND customer_id=$3 FOR UPDATE',[c.cid,connection.id,customer.id])).rows[0];
 if(link.state==='failed'&&!link.external_id){await c.db.query("UPDATE tx11_asaas_customers SET payload=$3,state='queued',error_code=NULL,updated_at=now() WHERE company_id=$1 AND id=$2",[c.cid,link.id,payload]);link.payload=payload;await c.audit('asaas.cliente_recusado_revisado','asaas-customer:'+link.id,{},b.reason);}
 must(link.payload.cpfCnpj===document,'O documento do cliente mudou após o vínculo Asaas. Resolva o cadastro antes de emitir.',null,409);
 const created=(await c.db.query(`INSERT INTO tx11_asaas_charges(company_id,connection_id,customer_link_id,source_type,source_id,due_sequence,amount,due_date,billing_type,external_reference,bank_account_id,income_category_id,fee_category_id,requested_by)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,[c.cid,connection.id,link.id,type,id,seq,amount.toFixed(2),day,billing,'tuxtech:'+c.cid+':charge:'+crypto.randomUUID(),connection.bank_account_id,connection.income_category_id,connection.fee_category_id,c.user.id])).rows[0];
 await c.audit('asaas.cobranca_solicitada',type+':'+id,{charge_id:Number(created.id),sequence:seq,amount:amount.toFixed(2),environment:'sandbox'},b.reason);
 return {redirect:'/financeiro/asaas/'+created.id,saved:'Cobrança de homologação enfileirada. O retorno do Asaas será conferido antes de exibir os dados de pagamento.'};
}
async function guard(c,type,data,id){
 if(c.asaasPosting)return;
 if(id&&['finance_payment','financial_settlement','financial_return'].includes(type)){const old=await c.get(type,id);must(!old.asaas_charge_id&&!old.asaas_refund_key,'Lançamento Asaas protegido; utilize o conector.',null,409);}
 if(type==='finance_payment'&&(data.asaas_charge_id||data.reversal_id&&(await c.get('finance_payment',data.reversal_id)).asaas_charge_id))must(false,'Recebimentos Asaas só podem ser estornados pelo fluxo de estorno do conector.',null,409);
 if(['financial_settlement','financial_return'].includes(type)&&(data.asaas_refund_key||data.reversal_of&&(await c.get(type,data.reversal_of)).asaas_refund_key))must(false,'Ajuste Asaas protegido; utilize a conciliação do conector.',null,409);
 let sourceType,sourceId;
 if(['sale','order'].includes(type)&&id){sourceType=type;sourceId=id;}
 else if(['finance_payment','financial_settlement','financial_return','credit_usage'].includes(type)){sourceType=data.source_type;sourceId=data.source_id;}
 else return;
 if(!['sale','order'].includes(sourceType)||!sourceId)return;
 const charged=(await c.db.query("SELECT id FROM tx11_asaas_charges WHERE company_id=$1 AND source_type=$2 AND source_id=$3 AND (state IN ('queued','sending','uncertain','issued','review') OR EXISTS(SELECT 1 FROM tx11_asaas_operations o WHERE o.charge_id=tx11_asaas_charges.id AND o.status IN ('awaiting_approval','queued','sending','uncertain','review'))) LIMIT 1",[c.cid,sourceType,sourceId])).rows.length;if(!charged)return;
 if(type===sourceType){const old=await c.get(type,id),shape=s=>JSON.stringify(canonical([s.status==='cancelado'||s.status==='cancelada',s.amount??s.snapshot?.sale_total,s.payment_plan,s.payment_due_date,s.customer_id||s.snapshot?.customer?.id,s.finance_revision||0]));if(shape(old)===shape(data))return;}
 must(false,'Documento com cobrança Asaas: resolva a cobrança e seus efeitos antes de alterar o financeiro ou cancelar. Consulte Financeiro → Asaas.',null,409);
}
module.exports={route,due,mapping,guard};
