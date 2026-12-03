#!/usr/bin/env python3
"""Carga fictícia pela API pública do ERP. Exige sessão temporária; não guarda senhas.
Retomada: comandos concluídos são reutilizados; comando incerto bloqueia repetição.
"""
import argparse,datetime,json,uuid,urllib.request,urllib.error,os
from pathlib import Path
P=argparse.ArgumentParser();P.add_argument('--session',required=True);P.add_argument('--base',default='http://localhost:1880');P.add_argument('--journal',default='artifacts/CARGA_DEMO_DANIEL.json');a=P.parse_args()
s=json.loads(Path(a.session).read_text());assert s['company_id']==1,'Empresa inesperada'
f=Path(a.journal);j=json.loads(f.read_text()) if f.exists() else {'company_id':1,'prefix':'DEMO 20261018','commands':{},'created_at':datetime.datetime.now().isoformat()}
assert j['company_id']==1
prefix=j['prefix'];why=prefix+' - carga fictícia autorizada, sem valor fiscal';today=datetime.date.today().isoformat();month=today[:7];future=(datetime.date.today()+datetime.timedelta(days=15)).isoformat()
def persist():
 f.parent.mkdir(parents=True,exist_ok=True);t=f.with_suffix('.tmp');t.write_text(json.dumps(j,ensure_ascii=False,indent=2)+'\n');t.replace(f)
def api(path,body=None,method=None,files=None):
 headers={'Cookie':'; '.join(c['name']+'='+c['value'] for c in s['cookies']),'Origin':a.base,'X-CSRF-Token':s['csrf'],'X-TuxTech-FlowFuse':'1'}
 data=None
 if body is not None:
  if files:
   boundary='----ERPDEMO'+uuid.uuid4().hex;parts=[]
   for k,v in body.items():parts.append(('--'+boundary+'\r\nContent-Disposition: form-data; name="'+k+'"\r\n\r\n'+(v if isinstance(v,str) else json.dumps(v))+'\r\n').encode())
   for k,v in files.items():parts.append(('--'+boundary+'\r\nContent-Disposition: form-data; name="'+k+'"; filename="DEMO.pdf"\r\nContent-Type: application/pdf\r\n\r\n').encode()+v+b'\r\n')
   data=b''.join(parts)+('--'+boundary+'--\r\n').encode();headers['Content-Type']='multipart/form-data; boundary='+boundary
  else:data=json.dumps(body).encode();headers['Content-Type']='application/json'
 try:
  with urllib.request.urlopen(urllib.request.Request(a.base+'/tuxtech/erp'+path,data=data,headers=headers,method=method),timeout=60) as r:
   value=json.load(r);s['csrf']=value.get('_flowfuse_csrf',s['csrf']);return value
 except urllib.error.HTTPError as e:
  detail=e.read().decode();raise RuntimeError(str(e.code)+' '+path+' '+detail[:1500]) from None

def cmd(key,path,body,method='POST',files=None):
 old=j['commands'].get(key)
 if old:
  if old['state']=='done':return old.get('result',{})
  if old['state']=='pending':raise RuntimeError('Comando incerto: '+key+'. Reconciliar pela API antes de repetir.')
 body={**body,'request_id':str(uuid.uuid5(uuid.NAMESPACE_URL,prefix+':'+key)),'reason':why}
 j['commands'][key]={'path':('/orcamentos/aprovar/[token]' if path.startswith('/orcamentos/aprovar/') else '/arte/[id]?token=[token]' if path.startswith('/arte/') else path),'state':'pending'};persist()
 try:r=api(path,body,method,files)
 except RuntimeError as e:
  # Erros HTTP são respostas explícitas; timeout/conexão mantém pending.
  j['commands'][key].update(state='rejected',error=str(e));persist();raise
 safe={k:v for k,v in r.items() if k in ['redirect','saved'] and not (k=='redirect' and ('/aprovar/' in str(v) or 'token=' in str(v)))};j['commands'][key].update(state='done',result=safe);persist();print('OK '+key,flush=True);return r

def rows(path,key='records'):
 v=api(path)['props'].get(key,[]);return v.get('data',[]) if isinstance(v,dict) else v

def create(key,path,body,kind='record'):
 r=cmd(key,path,body)
 if r.get('redirect') and r['redirect'].rstrip('/').split('/')[-1].isdigit():return int(r['redirect'].split('/')[-1])
 # Serviços redirecionam à lista; localizar pelo nome exclusivo.
 found=[x for x in rows(path+'?q='+urllib.parse.quote(body.get('name',body.get('title','')))) if (body.get('name') and x.get('name')==body['name']) or (body.get('title') and x.get('title')==body['title'])]
 assert len(found)==1,(key,'Registro não identificado');return found[0]['id']

def run():
 d=api('/dashboard')['props'];assert d['activeCompanyId']==1;company=next(x for x in d['companies'] if int(x['id'])==1);assert str(company.get('name','')).lower()=='daniel',company.get('name')
 units=rows('/cadastros/unidades');un=next(x['id'] for x in units if x['symbol'].lower() in ['un','un.']);cx=create('unit-box','/cadastros/unidades',{'name':prefix+' Caixa 500 folhas','symbol':'cxD500','dimension':'embalagem'})
 customers=[create('customer'+str(i),'/cadastros/clientes',{'name':prefix+' '+name,'person_type':'pj','document':'','email':'cliente'+str(i)+'@example.invalid','phone':'','contact_name':'Contato fictício '+str(i),'source':'indicacao','city':'Cidade demonstrativa','state':'SP','street':'Rua de demonstração','number':str(i),'notes':why}) for i,name in enumerate(['Papelaria Horizonte','Studio Aurora','Café Jardim'],1)]
 suppliers=[create('supplier'+str(i),'/cadastros/fornecedores',{'name':prefix+' '+name,'person_type':'pj','document':'','email':'fornecedor'+str(i)+'@example.invalid','phone':'','contact_name':'Contato fictício','notes':why}) for i,name in enumerate(['Distribuidora Papel','Suprimentos Gráficos'],1)]
 mats=[]
 for i,(name,cat,price,minimum) in enumerate([('Papel A4 180g','papel','180','100'),('Envelope kraft','embalagem','1.2','30'),('Etiqueta adesiva A4','papel','0.8','20')]):
  mats.append(create('material'+str(i),'/cadastros/insumos',{'name':prefix+' '+name,'sku':'DEMO-MAT-'+str(i),'category':cat,'purchase_unit_id':cx if i==0 else un,'storage_unit_id':un,'consumption_unit_id':un,'supplier_id':suppliers[i%2],'purchase_price':price,'price_date':today,'minimum_stock':minimum,'loss_percent':'2','width_mm':'210','height_mm':'297','notes':why}))
 cmd('conversion','/estoque/'+str(mats[0])+'/conversoes',{'from_unit_id':cx,'source_quantity':'1','target_quantity':'500','kind':'embalagem','notes':why+'; 1 caixa equivale a 500 folhas','revision':0})
 ready=create('ready-product','/produtos',{'name':prefix+' Caderno pronto','sku':'DEMO-REV-01','unit_id':un,'supplier_id':suppliers[1],'purchase_price':'12','selling_price':'25','minimum_stock':'5','notes':why});ready_mat=api('/produtos/'+str(ready))['props']['record']['stock_material_id']
 for i,(material,qty,price) in enumerate([(mats[0],4,180),(mats[1],200,1.2),(mats[2],100,.8),(ready_mat,40,12)]):
  purchase=create('purchase'+str(i),'/compras',{'supplier_id':suppliers[0 if i==0 else 1],'expected_date':today,'payment_due_date':future,'freight':'10','other_costs':'0','notes':why,'items':[{'material_id':material,'quantity':str(qty),'unit_price':str(price)}]})
  cmd('confirm-purchase'+str(i),'/compras/'+str(purchase)+'/situacao',{'action':'confirmar','revision':1})
  item=api('/compras/'+str(purchase))['props']['items'][0]
  cmd('receive-purchase'+str(i),'/compras/'+str(purchase)+'/recebimentos',{'items':[{'id':item['id'],'quantity':str(qty//2 if i==0 else qty)}],'notes':why})
 operations=[create('operation'+str(i),'/producao-cadastros/operacoes',{'name':prefix+' '+n,'hourly_rate':rate,'notes':why}) for i,(n,rate) in enumerate([('Impressão','45'),('Corte e acabamento','35')])]
 for i,(name,amount) in enumerate([('Aluguel demonstrativo','1200'),('Energia demonstrativa','350'),('Internet demonstrativa','100')]):create('expense'+str(i),'/producao-cadastros/despesas',{'name':prefix+' '+name,'month':month,'amount':amount,'business_percent':'100','excluded_amount':'0','notes':why})
 cap=api('/producao-cadastros/despesas')['props']['summary']
 if not cap.get('hours'):cmd('capacity','/custos/capacidade',{'month':month,'productive_hours':'160','revision':cap.get('revision',0)},'PUT')
 products=[]
 for i,name in enumerate(['Cartão promocional','Convite personalizado']):
  prod=create('manufactured'+str(i),'/producao-cadastros/produtos',{'name':prefix+' '+name,'sku':'DEMO-FAB-'+str(i),'notes':why});products.append(prod)
  cmd('recipe'+str(i),'/produtos/'+str(prod)+'/ficha',{'expected_version':0,'rework_percent':'2','notes':why,'materials':[{'material_id':mats[0],'unit_id':un,'mode':'quantidade','quantity':'0.25','loss_percent':'2'}], 'operations':[{'operation_id':operations[0],'setup_minutes':'10','minutes_per_unit':'0.1'},{'operation_id':operations[1],'setup_minutes':'5','minutes_per_unit':'0.05'}],'extras':[{'name':'Embalagem demonstrativa','basis':'lote','amount':'3'}]})
 services=[create('service'+str(i),'/servicos',{'name':prefix+' '+n,'description':why,'price':price}) for i,(n,price) in enumerate([('Criação de arte','150'),('Manutenção mensal','200')])]
 for i in range(3):
  ctr=create('contract'+str(i),'/contratos',{'title':prefix+' '+['Criação de identidade','Plano de manutenção','Serviço terceirizado'][i],'direction':'pagar' if i==2 else 'receber','supplier_id':suppliers[1],'customer_id':customers[i%3],'start_date':month+'-01','term':'determinado','end_date':str(datetime.date.today().year+1)+'-01-31','first_due':month+'-10','billing':'mensal' if i==1 else 'unica','items':[{'service_id':services[i%2],'quantity':'1','price':'200' if i==1 else '150'}],'terms':why+'; contrato fictício para demonstração de cobrança.'})
  cmd('activate-contract'+str(i),'/contratos/'+str(ctr)+'/ativar',{'revision':1,'confirmed':True})
  detail=api('/contratos/'+str(ctr))['props'];due=detail['dues'][0]
  if i!=1:cmd('pay-contract'+str(i),'/contratos/'+str(ctr)+'/pagamentos',{'revision':2,'due_id':due['id'],'amount':'75','paid_date':today,'reference':prefix})
 policy=api('/precificacao')['props'];j['pricing_props_keys']=list(policy);persist()
 pol=policy.get('policy',policy.get('record',{}));rev=pol.get('revision',0)
 def proposal(i,ready_sale=False):return {'customer_id':customers[i%3],'title':prefix+' '+(['Venda balcão','Venda pendente'][i%2] if ready_sale else ['Lote em fila','Lote em produção','Lote concluído','Proposta em análise'][i]),'valid_until':future,'month':month,'policy_revision':rev,'expected_revision':0,'items':[{'product_id':ready if ready_sale else products[i%2],'version':1,'quantity':'5' if ready_sale else '100'}],'services':[],'discount':'0','shipping_cost':'0','shipping_charge':'0','selling_price':'125' if ready_sale else '250'}
 for i in range(2):
  sale=create('sale'+str(i),'/vendas',{**proposal(i,True),'payment_due_date':month+'-15' if i else future,'confirmed':True})
  if i==0:
   cmd('receive-sale','/financeiro/recebimentos',{'source_type':'sale','source_id':sale,'revision':0,'amount':'50','paid_date':today,'reference':prefix+' entrada'})
   cmd('deliver-sale','/vendas/'+str(sale)+'/entregar',{'revision':1,'confirmed':True})
 for i in range(4):
  quote=create('quote'+str(i),'/orcamentos',proposal(i))
  if i==3:continue
  cmd('release-quote'+str(i),'/orcamentos/'+str(quote)+'/liberar',{'revision':1})
  # Links públicos são usados apenas para a decisão fictícia explícita. Nunca enviados.
  linkkey='link-quote'+str(i)
  detail=api('/orcamentos/'+str(quote))['props']
  if detail['quote']['status']!='aprovado':
   link=api('/orcamentos/'+str(quote)+'/aprovar/link',{'revision':1,'request_id':str(uuid.uuid5(uuid.NAMESPACE_URL,prefix+linkkey))})['approvalLink'];path=link.split('/tuxtech/erp')[1]
   cmd('approve-quote'+str(i),path,{'decision':'aprovado','name':'DEMO Cliente fictício','email':'aprovacao@example.invalid','confirmed':True,'observations':why})
  detail=api('/orcamentos/'+str(quote))['props'];oid=detail['orderId'];j.setdefault('orders',[])
  if oid not in j['orders']:j['orders'].append(oid);persist()
  page=api('/os/'+str(oid))['props'];worker=page.get('team',page.get('people',[]));j['order_props_keys']=list(page);persist()
  if not worker:worker=rows('/equipe','users')
  workerid=worker[0]['id'] if worker else d['auth']['user']['id']
  cmd('plan'+str(i),'/os/'+str(oid)+'/fluxo/plan',{'revision':0,'assignee_id':workerid,'priority':'normal','production_days':3})
  cmd('check'+str(i),'/os/'+str(oid)+'/fluxo/check_add',{'label':prefix+' Conferir impressão e acabamento'})
  cmd('reserve'+str(i),'/os/'+str(oid)+'/fluxo/reserve',{'material_id':mats[0],'quantity':'26'})
 j['completed_at']=datetime.datetime.now().isoformat();persist()
def pdf_demo():
 content=b'BT /F1 18 Tf 40 750 Td (DEMO - DOCUMENTO FICTICIO SEM VALOR FISCAL) Tj ET'
 objects=[b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',b'<< /Length '+str(len(content)).encode()+b' >>\nstream\n'+content+b'\nendstream'];out=b'%PDF-1.4\n';offsets=[0]
 for i,obj in enumerate(objects,1):offsets.append(len(out));out+=str(i).encode()+b' 0 obj\n'+obj+b'\nendobj\n'
 at=len(out);out+=b'xref\n0 6\n0000000000 65535 f \n'+b''.join(('%010d 00000 n \n'%n).encode() for n in offsets[1:]);return out+b'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+str(at).encode()+b'\n%%EOF\n'
def execution():
 for i,oid in enumerate(j['orders']):
  if i==0:continue
  page=api('/os/'+str(oid))['props'];o=page['order']
  if o['art_status']!='aprovada':
   if o['art_status']=='pendente':cmd('art'+str(i),'/os/'+str(oid)+'/fluxo/art',{'expected_version':0,'notes':why},files={'file':pdf_demo()})
   link=api('/os/'+str(oid)+'/arte/link',{'request_id':str(uuid.uuid4())})['artLink'];path=link.split('/tuxtech/erp')[1]
   cmd('approve-art'+str(i),path,{'decision':'aprovada','name':'DEMO Conferente fictício','email':'arte@example.invalid','confirmed':True,'notes':why})
  cmd('start-production'+str(i),'/os/'+str(oid)+'/situacao',{'expected_status':'fila','status':'em_producao'})
  page=api('/os/'+str(oid))['props'];workflow=page['workflow'];worker=workflow.get('plan',{}).get('assignee_id')
  if not worker:worker=api('/dashboard')['props']['auth']['user']['id']
  cmd('time'+str(i),'/os/'+str(oid)+'/fluxo/time',{'worker_id':worker,'worked_on':today,'stage':'Impressão demonstrativa','minutes':'25','notes':why})
  line=page['plannedMaterials'][0]
  cmd('consume'+str(i),'/os/'+str(oid)+'/consumos',{'material_id':line['material_id'],'kind':'consumo','production_stage':'Impressão demonstrativa','quantity':'26' if i==2 else '10'})
  if i==2:
   checks=workflow.get('checks',workflow.get('checklist',[]));assert checks,workflow.keys()
   for check in checks:cmd('finish-check'+str(check['id']),'/os/'+str(oid)+'/fluxo/check',{'item_id':check['id'],'checked':True})
   cmd('cost-production','/relatorios/os/'+str(oid)+'/custos',{'confirmed':True,'kind':'outro','amount':'5','description':prefix+' Embalagem especial','incurred_on':today})
   cmd('finish-production','/os/'+str(oid)+'/concluir',{'confirmed_consumption':True,'remaining':[]})
   cmd('dispatch-configure','/expedicao/'+str(oid)+'/configure',{'revision':0,'method':'retirada','recipient':prefix+' Conferente','shipping_cost':'0','address':'Endereço fictício de demonstração'})
   cmd('dispatch-separate','/expedicao/'+str(oid)+'/transition',{'revision':1,'status':'separado','confirmed':True,'items_checked':True,'packed':True})
   cmd('dispatch-pickup','/expedicao/'+str(oid)+'/transition',{'revision':2,'status':'retirado','confirmed':True})
   cmd('dispatch-delivered','/expedicao/'+str(oid)+'/transition',{'revision':3,'status':'entregue','confirmed':True,'received_by':prefix+' Conferente fictício'},files={'proof':pdf_demo()})
   cmd('receive-order','/financeiro/recebimentos',{'source_type':'order','source_id':oid,'revision':0,'amount':'100','paid_date':today,'reference':prefix+' adiantamento'})
 # Compras a pagar: rota pode estar ausente no runtime antigo.
 purchase=int(j['commands']['purchase0']['result']['redirect'].split('/')[-1])
 try:cmd('pay-purchase','/compras/'+str(purchase)+'/pagamentos',{'revision':0,'due_sequence':1,'amount':'100','paid_date':today,'reference':prefix})
 except RuntimeError as e:
  if not str(e).startswith('404'):raise
 j['execution_completed_at']=datetime.datetime.now().isoformat();persist()

if __name__=='__main__':
 run()
 execution()
