#!/usr/bin/env python3
"""Verifica saldos e vínculos da carga DEMO, somente por GET autenticado."""
import populate_demo_daniel as e
from decimal import Decimal as D
import json,datetime
out={'company_id':1,'prefix':e.prefix,'checked_at':datetime.datetime.now().isoformat(),'checks':[],'counts':{},'inventory':[],'orders':[],'purchases':[]}
def check(label,ok):
 out['checks'].append({'name':label,'ok':bool(ok)})
for path,key,name in [('/cadastros/clientes','records','clientes'),('/cadastros/fornecedores','records','fornecedores'),('/cadastros/insumos','records','insumos'),('/cadastros/unidades','records','unidades_demo'),('/produtos','records','revenda'),('/producao-cadastros/produtos','records','fabricados'),('/producao-cadastros/operacoes','records','operacoes'),('/producao-cadastros/despesas','records','despesas'),('/servicos','records','servicos'),('/contratos','records','contratos'),('/orcamentos','records','orcamentos'),('/vendas','records','vendas'),('/os','orders','ordens')]:
 rows=e.rows(path,key);demo=[r for r in rows if str(r.get('name',r.get('title',''))).startswith(e.prefix)];out['counts'][name]=len(demo)
 for row in demo:
  if name in ['insumos','revenda']:
   mid=row['stock_material_id'] if name=='revenda' else row['id'];p=e.api('/estoque/'+str(mid))['props'];b=p['balance'];moves=p['movements'];physical=sum((D(x['quantity_delta']) for x in moves),D(0));value=sum((D(x['value_delta']) for x in moves),D(0));reserved=sum((D(x['quantity']) for x in p['reservations'] if not x.get('released_at')),D(0));check('Estoque '+str(mid)+' recompõe saldo, custo e reserva',physical==D(b['physical']) and value==D(b['value']) and reserved==D(b['reserved']) and physical-reserved==D(b['available']) and D(b['available'])>=0);out['inventory'].append({'id':mid,'name':row['name'],'balance':b})
  if name=='contratos':
   p=e.api('/contratos/'+str(row['id']))['props']
   check('Contrato '+str(row['id'])+' pagamentos recompõem parcelas',all(D(x.get('paid',0))==sum((D(y['amount']) for y in p['payments'] if int(y['due_id'])==x['id']),D(0)) for x in p['dues']))
  if name=='ordens':
   p=e.api('/os/'+str(row['id']))['props'];w=p['workflow'];o=p['order'];out['orders'].append({'id':o['id'],'number':o['number'],'status':o['status'],'art_status':o['art_status'],'consumptions':len(p.get('consumptions',[])),'times':len(w.get('times',[])),'checks':len(w.get('checklist',w.get('checks',[])))})
   if o['status']=='concluida':
    dp=e.api('/expedicao/'+str(o['id']))['props']['dispatch'];check('OS concluída '+str(o['id'])+' entregue com comprovante',dp['status']=='entregue' and dp['has_proof']);check('OS concluída '+str(o['id'])+' sem reserva aberta',not any(not r.get('released_at') for r in w.get('reservations',[])))
for i in range(4):
 pid=int(e.j['commands']['purchase'+str(i)]['result']['redirect'].split('/')[-1]);p=e.api('/compras/'+str(pid))['props'];o=p.get('order',p.get('purchase'));out['purchases'].append({'id':pid,'status':o['status'],'total':o['total'],'payables_exposed':'payables' in p});check('Compra '+str(pid)+' recebimento não excede pedido',all(D(x['received_quantity'])<=D(x['quantity']) for x in p['items']))
r=e.api('/relatorios/financeiro')['props']['report']
out['financial']={k:v for k,v in r.items() if not isinstance(v,(list,dict))}
dues=r['dues'];all_dues=list(dues.get('data',[])) if isinstance(dues,dict) else list(dues)
if isinstance(dues,dict):
 for page in range(2,dues.get('last_page',1)+1):
  more=e.api('/relatorios/financeiro?page='+str(page))['props']['report']['dues'];all_dues.extend(more['data'])
 check('Paginação financeira completa',len(all_dues)==dues['total'] and len({x['source_key'] for x in all_dues})==len(all_dues))
check('Financeiro total a receber fecha',sum((D(x['balance']) for x in all_dues if x['direction']=='receber'),D(0))==D(r['receivable']))
check('Financeiro total a pagar fecha',sum((D(x['balance']) for x in all_dues if x['direction']=='pagar'),D(0))==D(r['payable']))
out['financial']['purchase_dues_count']=sum(x.get('source_type')=='purchase' for x in all_dues)
out['all_checks_passed']=all(x['ok'] for x in out['checks']);e.Path('artifacts/CONFERENCIA_CARGA_DANIEL.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n');print(json.dumps(out,ensure_ascii=False,indent=2));assert out['all_checks_passed']
