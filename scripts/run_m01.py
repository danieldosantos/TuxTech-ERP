#!/usr/bin/env python3
"""M01: regressão isolada; opcionalmente backup/restauração Docker em rede interna."""
import argparse,json,os,re,secrets,shutil,subprocess,sys,time
from datetime import datetime,timezone
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]

def main():
 p=argparse.ArgumentParser();p.add_argument('--node');p.add_argument('--node-path');p.add_argument('--docker',action='store_true');p.add_argument('--project',default='tuxtech-erp');p.add_argument('--stack',default=str(ROOT/'01_STACK_PRODUCAO.yml'));p.add_argument('--docker-only',action='store_true');a=p.parse_args()
 os.umask(0o077);stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ');art=ROOT/'artifacts';art.mkdir(exist_ok=True)
 report={'date':stamp,'scope':'M01','targets_decision':'Propor RTO/RPO após medição da restauração Docker','rto_met':None,'rpo_met':None,'suites':[],'docker_restore':{'state':'not_executed'},'operational_acceptance':'pending'}
 def save():(art/'M01_EXECUCAO.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
 def invoke(args,**kw):return subprocess.run(args,check=True,**kw)
 def capture(args):return invoke(args,capture_output=True,text=True).stdout.strip()
 def suite(name,args,env=None):
  started=time.monotonic();result=subprocess.run(args,cwd=ROOT,env=env,capture_output=True,text=True);log=art/('M01_'+name+'.log');log.write_text(result.stdout+result.stderr)
  match=re.findall(r'(?:ℹ|#) tests (\d+)',result.stdout) or re.findall(r'Ran (\d+) tests?',result.stderr);row={'name':name,'ok':result.returncode==0,'cases':int(match[-1]) if match else None,'seconds':round(time.monotonic()-started,3),'log':log.name};report['suites'].append(row);save();print(name+(': PASSOU' if row['ok'] else ': FALHOU'),flush=True)
  if result.returncode:raise RuntimeError('Verificar '+str(log))
 try:
  if not a.docker_only:
   node=a.node or shutil.which('node') or '/snap/code/current/usr/share/code/code';env={**os.environ}
   if Path(node).name=='code':env['ELECTRON_RUN_AS_NODE']='1'
   if a.node_path:env['NODE_PATH']=a.node_path
   suite('sources',[node,'scripts/check_sources.cjs'],env)
   suite('assets',[sys.executable,'scripts/build_assets.py','--check'])
   for file in sorted((ROOT/'tests').glob('*.test.cjs')):suite(file.stem,[node,str(file)],env)
   suite('backup_operations_mock',[sys.executable,'-m','unittest','discover','-s','tests','-p','test_operations.py'])
  if not a.docker_only:
   report['isolated_passed']=all(x['ok'] for x in report['suites'])
   (art/'M01_TESTES_ISOLADOS.json').write_text(json.dumps({'date':stamp,'suites':report['suites'],'passed':report['isolated_passed']},ensure_ascii=False,indent=2)+'\n')
  elif (art/'M01_TESTES_ISOLADOS.json').exists():
   report['prior_isolated_evidence']=json.loads((art/'M01_TESTES_ISOLADOS.json').read_text())
  if a.docker or a.docker_only:
   report['docker_restore']={'state':'preflight'};save()
   try:invoke(['docker','info'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
   except (subprocess.CalledProcessError,FileNotFoundError):
    report['docker_restore']={'state':'blocked','reason':'Sem acesso ao Docker; executar --docker-only com sudo no terminal.'};save();print(report['docker_restore']['reason']);return 2
   import yaml
   sys.path.insert(0,str(ROOT/'scripts'));import backup_restore as ops
   root=ROOT/'backups'/('m01-'+stamp);root.mkdir(parents=True,mode=0o700)
   data=yaml.safe_load(Path(a.stack).read_text());data['name']=a.project
   configured=json.loads(capture(['docker','compose','-p',a.project,'-f',a.stack,'config','--format','json']))
   for name in ['node_red','postgres_erp','postgres_evolution','redis','evolution_api']:
    ids=capture(['docker','ps','-aq','--filter','label=com.docker.compose.project='+a.project,'--filter','label=com.docker.compose.service='+name]).splitlines()
    if len(ids)!=1:raise RuntimeError('Contêiner não identificado unicamente: '+name)
    current=json.loads(capture(['docker','inspect',ids[0]]))[0];service=data['services'][name]
    for mount in configured['services'][name].get('volumes',[]):
     expected=configured['volumes'][mount['source']]['name'];actual=next((m for m in current['Mounts'] if m['Destination']==mount['target']),{})
     if actual.get('Type')!='volume' or actual.get('Name')!=expected:raise RuntimeError('Volume instalado diverge da stack: '+name)
    # Backup records the actual secrets/image, not potentially outdated YAML credentials.
    service['environment']=dict(x.split('=',1) for x in current['Config']['Env'] if '=' in x);service['image']=current['Config']['Image']
   snapshot=root/'stack-installed.yml';snapshot.write_text(yaml.safe_dump(data,sort_keys=False,width=1000000));snapshot.chmod(0o600)
   password=root/'backup.key';password.write_text(secrets.token_urlsafe(48));password.chmod(0o600)
   started=time.monotonic();backup=ops.backup(snapshot,root,password);elapsed=round(time.monotonic()-started,3)
   project='homolog-m01-'+stamp.lower();destination=root/'restored';ops.restore(backup,password,project,destination)
   result=json.loads((destination/'restore-result.json').read_text())
   report['docker_restore']={'state':'passed','backup_seconds':elapsed,'result':result,'private_directory':str(root),'key_recovery_note':'Guardar backup.key separadamente; sem ela o arquivo criptografado não é restaurável.'}
  report['technical_passed']=all(x['ok'] for x in report['suites']) and report['docker_restore']['state']=='passed';save()
  print('Relatório:',art/'M01_EXECUCAO.json');return 0
 except Exception as e:
  report['error']=str(e);report['technical_passed']=False;save();print(str(e),file=sys.stderr);return 1
if __name__=='__main__':raise SystemExit(main())
