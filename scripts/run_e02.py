#!/usr/bin/env python3
"""E02: isolated business-cycle evidence. Does not connect to the running ERP."""
import argparse,datetime,hashlib,json,os,re,shutil,subprocess,time
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
SUITES=['e02-cycle','m05-finance','m07-procurement','m08-pcp','stage1','stage2','stage3']
def main():
 p=argparse.ArgumentParser();p.add_argument('--node');p.add_argument('--node-path');a=p.parse_args();node=a.node or shutil.which('node') or '/snap/code/current/usr/share/code/code';env=dict(os.environ)
 if Path(node).name=='code':env['ELECTRON_RUN_AS_NODE']='1'
 if a.node_path:env['NODE_PATH']=a.node_path
 art=ROOT/'artifacts';art.mkdir(exist_ok=True)
 report={'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'scope':'isolated-pglite-engine-not-live-http','version':json.loads((ROOT/'runtime/release.json').read_text())['version'],'human_acceptance':'pending','live_homologation':'not_executed','suites':[]}
 save=lambda:(art/'E02_EXECUCAO.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
 for name in SUITES:
  file=ROOT/'tests'/(name+'.test.cjs');start=time.monotonic();r=subprocess.run([node,str(file)],cwd=ROOT,env=env,capture_output=True,text=True);log=r.stdout+r.stderr;(art/('E02_'+name+'.log')).write_text(log);match=re.findall(r'(?:ℹ|#) tests (\d+)',log)
  report['suites'].append({'name':name,'ok':r.returncode==0,'cases':int(match[-1]) if match else None,'seconds':round(time.monotonic()-start,3),'source_sha256':hashlib.sha256(file.read_bytes()).hexdigest()});save();print(name,'PASSOU' if r.returncode==0 else 'FALHOU',flush=True)
  if r.returncode:raise SystemExit('Conferir artifacts/E02_'+name+'.log')
 cycle=json.loads((art/'E02_CICLO_ISOLADO.json').read_text());report['cycle_scenarios']=len(cycle['scenarios']);report['all_passed']=all(x['ok'] for x in cycle['scenarios']);report['cases']=sum(x['cases'] or 0 for x in report['suites']);save()
 lines=['# E02 — Memória de conferência isolada','', 'Valores em reais; quantidades na unidade sintética. Não constitui aceite humano ou homologação do serviço real.','', '| Cenário | Esperado | Caixa antes → depois | Estoque físico/reservado/disponível após | Pagar/receber abertos após | Resultado |','| --- | --- | --- | --- | --- | --- |']
 for row in cycle['scenarios']:
  before,after=row['before'],row['after'];stock='; '.join('/'.join(str(x[k]) for k in ['physical','reserved','available']) for x in after['stocks']) or 'Sem material';lines.append('| '+row['id']+' | '+row['expected'].replace('|','/')+' | '+before['cash_net']+' → '+after['cash_net']+' | '+stock+' | '+after['payable_open']+' / '+after['receivable_open']+' | '+('Passou' if row['ok'] else 'Falhou')+' |')
 lines+=['','## Documentos da última posição','', '| Tipo | ID | Número / vínculo |','| --- | --- | --- |']
 for doc in cycle['scenarios'][-1]['after']['documents']:
  d=doc['data'];lines.append('| '+doc['type']+' | '+str(doc['id'])+' | '+str(d.get('number') or d.get('source_id') or d.get('order_id') or d.get('purchase_id') or '—')+' |')
 (art/'E02_MEMORIA_CONFERENCIA.md').write_text('\n'.join(lines)+'\n');print(json.dumps({'cases':report['cases'],'cycle_scenarios':report['cycle_scenarios'],'all_passed':report['all_passed']}))
if __name__=='__main__':main()
