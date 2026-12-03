#!/usr/bin/env python3
"""Carga HTTP somente leitura; use uma cópia de homologação e sessão descartável."""
import argparse,concurrent.futures,datetime,json,time,urllib.request,urllib.error,math
from pathlib import Path

def percentile(values,p):
 a=sorted(values);return a[max(0,math.ceil(p*len(a))-1)] if a else None

def main():
 p=argparse.ArgumentParser();p.add_argument('--base',required=True);p.add_argument('--session',required=True);p.add_argument('--output',required=True);p.add_argument('--confirm-homologation',action='store_true');p.add_argument('--users',default='1,5,20,50');p.add_argument('--requests-per-stage',type=int,default=200);p.add_argument('--max-p95-ms',type=float,default=2000);p.add_argument('--max-error-rate',type=float,default=0);a=p.parse_args()
 if not a.confirm_homologation:p.error('Informe --confirm-homologation somente para ambiente separado autorizado.')
 if not 1<=a.requests_per_stage<=10000:p.error('Limite: 1 a 10000 requisições por etapa.')
 users=[int(x) for x in a.users.split(',')]
 if not users or not all(1<=x<=100 for x in users):p.error('Concorrência entre 1 e 100.')
 session=json.loads(Path(a.session).read_text());headers={'Cookie':'; '.join(c['name']+'='+c['value'] for c in session['cookies']),'X-TuxTech-FlowFuse':'1'}
 routes=['/os?page=1','/orcamentos?page=1','/contratos?page=1','/servicos?page=1','/crm?page=1']
 def get(route):
  start=time.perf_counter()
  try:
   with urllib.request.urlopen(urllib.request.Request(a.base.rstrip('/')+'/tuxtech/erp'+route,headers=headers),timeout=30) as r:
    data=json.load(r);return {'route':route,'ms':(time.perf_counter()-start)*1000,'status':r.status,'valid':bool(data.get('component') or data.get('props')),'request_id':r.headers.get('X-Request-ID')}
  except (OSError,ValueError,urllib.error.URLError) as e:return {'route':route,'ms':(time.perf_counter()-start)*1000,'status':getattr(e,'code',0),'valid':False}
 def metrics():
  try:
   with urllib.request.urlopen(urllib.request.Request(a.base.rstrip('/')+'/tuxtech/erp/operacao/saude',headers=headers),timeout=10) as r:return json.load(r)
  except (OSError,ValueError):return {'unavailable':True}
 result={'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'kind':'homologation-read-only','targets':{'max_p95_ms':a.max_p95_ms,'max_error_rate':a.max_error_rate,'status':'Hipótese técnica; ajustar ao negócio antes do aceite'},'resources_before':metrics(),'stages':[]}
 for n in users:
  start=time.perf_counter()
  with concurrent.futures.ThreadPoolExecutor(max_workers=n) as pool:rows=list(pool.map(get,[routes[i%len(routes)] for i in range(a.requests_per_stage)]))
  latency=[x['ms'] for x in rows];errors=sum(not x['valid'] or x['status']!=200 for x in rows);p95=percentile(latency,.95)
  result['stages'].append({'users':n,'requests':len(rows),'seconds':time.perf_counter()-start,'p50_ms':percentile(latency,.5),'p95_ms':p95,'p99_ms':percentile(latency,.99),'errors':errors,'pass':errors/len(rows)<=a.max_error_rate and p95<=a.max_p95_ms,'observations':rows})
 result['resources_after']=metrics();result['passed']=all(x['pass'] for x in result['stages']);Path(a.output).write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n');print(json.dumps({k:v for k,v in result.items() if k not in ['resources_before','resources_after','stages']},ensure_ascii=False));return 0 if result['passed'] else 1
if __name__=='__main__':raise SystemExit(main())
