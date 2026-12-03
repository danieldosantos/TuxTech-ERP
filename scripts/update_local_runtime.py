#!/usr/bin/env python3
"""Atualiza somente Node-RED, com backup do ERP e preservação do ambiente em uso."""
import argparse,hashlib,json,os,subprocess,sys,time,urllib.request,urllib.error
from datetime import datetime,timezone
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]

def run(args,**kw):
 return subprocess.run(args,check=True,**kw)
def output(args):return run(args,capture_output=True,text=True).stdout.strip()
def inspect(cid):return json.loads(output(['docker','inspect',cid]))[0]
def main():
 p=argparse.ArgumentParser();p.add_argument('--project',default='tuxtech-erp');p.add_argument('--apply',action='store_true');a=p.parse_args()
 os.umask(0o077)
 run([sys.executable,str(ROOT/'scripts/build_assets.py'),'--check'])
 try:run(['docker','info'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 except subprocess.CalledProcessError:raise SystemExit('Sem acesso ao Docker. Execute este script com sudo no terminal.')
 compose=['docker','compose','-p',a.project,'-f',str(ROOT/'01_STACK_PRODUCAO.yml')]
 def container(service):
  ids=output(['docker','ps','-aq','--filter','label=com.docker.compose.project='+a.project,'--filter','label=com.docker.compose.service='+service]).splitlines()
  if len(ids)!=1:raise SystemExit('Esperado exatamente um contêiner: '+service)
  return inspect(ids[0])
 node=container('node_red');pg=container('postgres_erp')
 if not node['State']['Running'] or not pg['State']['Running']:raise SystemExit('Node-RED e PostgreSQL precisam estar em execução.')
 config=json.loads(output(compose+['config','--format','json']));service=config['services']['node_red']
 data=next((x for x in node['Mounts'] if x['Destination']=='/data'),None)
 if not data or data['Type']!='volume':raise SystemExit('Esperado volume nomeado em /data; revisar implantação manualmente.')
 expected=next(x for x in service['volumes'] if x['target']=='/data')['source']
 if config['volumes'][expected]['name']!=data['Name']:raise SystemExit('Volume configurado difere do volume instalado. Nenhuma alteração aplicada.')
 # Preserve the actual image, environment, ports, mounts and attached Compose networks.
 actual_env=dict(x.split('=',1) for x in node['Config']['Env'] if '=' in x)
 env={**service.get('environment',{}),**actual_env}
 env={k:v for k,v in env.items() if not k.startswith('TUXTECH_INSTALL_ASSET_')}
 env.update({k:v for k,v in service['environment'].items() if k.startswith('TUXTECH_INSTALL_ASSET_')})
 override={'services':{'node_red':{'image':node['Config']['Image'],'environment':env}}}
 # All other service configuration must match; do not change network exposure or mounts silently.
 actual_ports={(host['HostIp'],int(host['HostPort']),int(port.split('/')[0])) for port,hosts in node['HostConfig'].get('PortBindings',{}).items() for host in (hosts or [])}
 planned_ports={(x.get('host_ip','0.0.0.0'),int(x['published']),int(x['target'])) for x in service.get('ports',[])}
 if actual_ports!=planned_ports:raise SystemExit('Portas instaladas divergem da stack. Revisar antes de atualizar.')
 if len(node['Mounts'])!=len(service.get('volumes',[])):raise SystemExit('Montagens adicionais detectadas. Revisar antes de atualizar.')
 planned_networks={config['networks'][key]['name'] for key in service.get('networks',{})}
 if set(node['NetworkSettings']['Networks'])!=planned_networks:raise SystemExit('Redes instaladas divergem da stack. Revisar antes de atualizar.')
 print('Projeto:',a.project,'| Node-RED:',node['Name'],'| volume preservado:',data['Name'])
 if not a.apply:
  print('Pré-verificação concluída. Use --apply para fazer backup e atualizar.');return
 stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ');backup=ROOT/'backups'/('runtime-'+stamp);backup.mkdir(parents=True,mode=0o700)
 (backup/'compose-override.json').write_text(json.dumps(override));(backup/'container-before.json').write_text(json.dumps(node))
 run(['docker','stop','-t','60',node['Id']],stdout=subprocess.DEVNULL)
 applied=False
 try:
  run(['docker','cp',node['Id']+':/data',str(backup/'nodered-data')],stdout=subprocess.DEVNULL)
  pgenv=dict(x.split('=',1) for x in pg['Config']['Env'] if '=' in x)
  with (backup/'erp.dump').open('wb') as stream:run(['docker','exec',pg['Id'],'pg_dump','-U',pgenv.get('POSTGRES_USER','tuxtech'),'-d',pgenv.get('POSTGRES_DB','tuxtech'),'-Fc'],stdout=stream)
  with (backup/'erp.dump').open('rb') as stream:run(['docker','exec','-i',pg['Id'],'pg_restore','--list'],stdin=stream,stdout=subprocess.DEVNULL)
  old_flow=backup/'nodered-data'/'flows.json';marker=backup/'nodered-data'/'tuxtech-v11'/'installed-flow.sha256'
  if old_flow.exists() and (not marker.exists() or hashlib.sha256(old_flow.read_bytes()).hexdigest()!=marker.read_text().strip()):raise RuntimeError('Flow instalado possui personalizações ou marcador ausente. Backup concluído; atualização interrompida para preservar customizações.')
  (backup/'manifest.json').write_text(json.dumps({'created_at':stamp,'project':a.project,'database_dump_sha256':hashlib.sha256((backup/'erp.dump').read_bytes()).hexdigest(),'flow_sha256':hashlib.sha256(old_flow.read_bytes()).hexdigest()},indent=2))
  applied=True
  run(compose+['-f',str(backup/'compose-override.json'),'up','-d','--no-deps','--force-recreate','--pull','never','node_red'])
 except Exception:
  if not applied:run(['docker','start',node['Id']],stdout=subprocess.DEVNULL)
  print('Backup protegido em:',backup,'| Se a atualização iniciou, consultar logs; não reverter banco automaticamente.',file=sys.stderr);raise
 print('Atualização aplicada. Backup protegido em:',backup)
 # This confirms startup, not authenticated module acceptance.
 for _ in range(90):
  try:
   with urllib.request.urlopen('http://localhost:1880/tuxtech/erp/login',timeout=3) as response:
    if response.status==200:
     probe=output(['docker','exec',container('node_red')['Id'],'node','/data/tuxtech-v11/probe-release.js'])
     (backup/'post-update.json').write_text(probe+'\n')
     print('ERP respondeu HTTP 200; versão e migrações verificadas. Evidência: post-update.json no backup. Executar validate_live_readonly.py com sessão administrativa para conferir os módulos.');return
  except (OSError,urllib.error.URLError):pass
  time.sleep(2)
 raise SystemExit('ERP não respondeu em 180 segundos. Consulte docker compose logs node_red; backup preservado.')
if __name__=='__main__':main()
