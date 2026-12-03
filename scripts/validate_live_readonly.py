#!/usr/bin/env python3
"""Authenticated, read-only inventory of live ERP routes. Never persists response bodies."""
import argparse,json,time,urllib.request,urllib.error,concurrent.futures,datetime
from pathlib import Path
ROUTES=[('/dashboard','Visão geral'),('/cadastros/clientes','Clientes'),('/vendas','Vendas'),('/servicos','Serviços'),('/contratos','Contratos'),('/contatos','Contatos'),('/produtos','Produtos prontos'),('/orcamentos','Orçamentos'),('/precificacao','Precificação'),('/os','Ordens de serviço'),('/producao','Kanban'),('/producao-cadastros/produtos','Produtos e fichas'),('/producao-cadastros/operacoes','Operações'),('/expedicao','Expedição'),('/planejamento','Materiais e capacidade'),('/qualidade','Qualidade'),('/estoque','Estoque'),('/estoque/inventarios','Inventários'),('/estoque/reposicao','Reposição'),('/cadastros/insumos','Insumos'),('/compras','Compras'),('/cadastros/fornecedores','Fornecedores'),('/cadastros/unidades','Unidades'),('/producao-cadastros/despesas','Custos fixos'),('/custos/analise','Análise de custos'),('/relatorios/comercial','Relatório comercial'),('/relatorios/financeiro','Contas a pagar/receber'),('/financeiro/gestao','Caixa e conciliação'),('/financeiro/aprovacoes','Alçadas'),('/cobrancas','Cobrança'),('/cobrancas/acompanhamentos','Promessas'),('/relatorios','Produção e resultado'),('/relatorios/atendimento','Indicadores de atendimento'),('/atendimento/acoes','Ações de atendimento'),('/relatorios/piloto','Indicadores piloto'),('/atendimento/respostas','Respostas rápidas'),('/empresa','Minha empresa'),('/flowfuse/instances','Conexões WhatsApp'),('/empresa/chamadas','Chamadas'),('/equipe','Equipe'),('/integracoes/email','E-mail'),('/assistente','Assistente IA'),('/empresa/ia','Configuração IA'),('/settings/profile','Perfil'),('/settings/security','Segurança'),('/seguranca/sessoes','Sessões'),('/administracao/auditoria','Auditoria'),('/importacao','Importação'),('/devolucoes','Devoluções')]
def main():
 p=argparse.ArgumentParser();p.add_argument('--session',required=True);p.add_argument('--base',default='http://localhost:1880');p.add_argument('--output',required=True);a=p.parse_args();s=json.loads(Path(a.session).read_text());cookie='; '.join(c['name']+'='+c['value'] for c in s['cookies'])
 headers={'Cookie':cookie,'X-TuxTech-FlowFuse':'1'};details=[]
 def check(item):
  route,module=item;t=time.monotonic();result={'module':module,'route':route}
  try:
   req=urllib.request.Request(a.base+'/tuxtech/erp'+route,headers=headers)
   with urllib.request.urlopen(req,timeout=45) as r:data=json.load(r);result['http']=r.status
   props=data.get('props',{});result.update(component=data.get('component'),redirect=data.get('redirect'),company_id=props.get('activeCompanyId'),counts={k:(len(v) if isinstance(v,list) else v.get('total')) for k,v in props.items() if isinstance(v,list) or isinstance(v,dict) and isinstance(v.get('data'),list)})
   if result['company_id'] not in [None,s['company_id']]:result['error']='Resposta de outra empresa'
   result['ok']=not result.get('redirect') and not result.get('error')
   for key,prefix in [('records', {'/cadastros/clientes':'/cadastros/clientes/','/cadastros/fornecedores':'/cadastros/fornecedores/','/cadastros/unidades':'/cadastros/unidades/','/cadastros/insumos':'/cadastros/insumos/','/producao-cadastros/produtos':'/producao-cadastros/produtos/','/producao-cadastros/operacoes':'/producao-cadastros/operacoes/','/producao-cadastros/despesas':'/producao-cadastros/despesas/'}.get(route)),('orders',{'/os':'/os/','/compras':'/compras/'}.get(route))]:
    value=props.get(key);rows=value if isinstance(value,list) else value.get('data',[]) if isinstance(value,dict) else []
    if prefix and rows and rows[0].get('id'):details.append((prefix+str(rows[0]['id']),module+' — detalhe'))
   if route=='/os':
    value=props.get('orders',[]);rows=value if isinstance(value,list) else value.get('data',[])
    if rows:
     for prefix,name in [('/operacoes/','Roteiro e apontamento'),('/entregas/','Entregas parciais'),('/relatorios/os/','Resultado por OS')]:details.append((prefix+str(rows[0]['id']),name))
  except urllib.error.HTTPError as e:
   result.update(http=e.code,ok=False)
   try:message=json.load(e).get('message');result['message']=message if message and len(message)<300 else 'Erro HTTP'
   except Exception:pass
  except Exception as e:result.update(ok=False,error=type(e).__name__)
  result['ms']=round((time.monotonic()-t)*1000);return result
 with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:results=list(pool.map(check,ROUTES))
 for item in list(details):results.append(check(item))
 report={'date':datetime.datetime.now(datetime.timezone.utc).isoformat(),'base':a.base,'company_id':s['company_id'],'mode':'authenticated-get-only','results':results};Path(a.output).write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
 print(json.dumps({'checked':len(results),'ok':sum(x['ok'] for x in results),'failed':[{'module':x['module'],'http':x.get('http'),'message':x.get('message')} for x in results if not x['ok']]},ensure_ascii=False,indent=2))
if __name__=='__main__':main()
