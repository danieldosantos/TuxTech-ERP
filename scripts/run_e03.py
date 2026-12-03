#!/usr/bin/env python3
"""Restore an existing encrypted backup into a new isolated Docker project; never stop the source."""
import argparse,datetime,hashlib,json,os,subprocess,time
from pathlib import Path
import backup_restore as ops
ROOT=Path(__file__).resolve().parents[1]
def main():
 p=argparse.ArgumentParser();p.add_argument('--backup');p.add_argument('--password-file');p.add_argument('--project');p.add_argument('--workdir');p.add_argument('--preflight-only',action='store_true');p.add_argument('--output',required=True);a=p.parse_args();
 if not a.preflight_only and not all([a.backup,a.password_file,a.project,a.workdir]):p.error('Restauração exige --backup, --password-file, --project e --workdir.')
 os.umask(0o077)
 output=Path(a.output).resolve();output.parent.mkdir(parents=True,exist_ok=True)
 report={'scope':'Docker isolated restore of existing backup','started_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'stages':[],'state':'preflight','human_acceptance':'pending','rto_met':None,'rpo_met':None,'external_calls':None};start=time.monotonic()
 def save():output.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n');output.chmod(0o600)
 original=ops.run
 def measured(args,**kw):
  label=next((x for x in ['pg_restore','pg_dump','psql','openssl','tar','up','ps'] if x in args),'docker-operation');t=time.monotonic();at=datetime.datetime.now(datetime.timezone.utc).isoformat()
  try:r=original(args,**kw);report['stages'].append({'operation':label,'started_at':at,'seconds':round(time.monotonic()-t,3),'ok':True});save();return r
  except Exception:report['stages'].append({'operation':label,'started_at':at,'seconds':round(time.monotonic()-t,3),'ok':False});save();raise
 save()
 try:
  if a.preflight_only:
   try:subprocess.run(['docker','info'],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL);report.update(state='preflight_passed',external_calls=0)
   except (OSError,subprocess.CalledProcessError):report.update(state='blocked',reason='Sem acesso ao Docker; nenhuma restauração foi iniciada.',external_calls=0)
   return 0 if report['state']=='preflight_passed' else 2
  key=ops.key_file(a.password_file);source=Path(a.backup).resolve();report['backup']={'id':source.name,'sha256':hashlib.sha256(source.read_bytes()).hexdigest(),'bytes':source.stat().st_size};save()
  try:subprocess.run(['docker','info'],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  except (OSError,subprocess.CalledProcessError):report.update(state='blocked',reason='Sem acesso ao Docker. Executar o ensaio com acesso autorizado ao daemon. Nenhuma restauração iniciada.');save();return 2
  ops.run=measured;report['state']='restoring';save();ops.restore(source,key,a.project,a.workdir)
  dest=Path(a.workdir).resolve();result=json.loads((dest/'restore-result.json').read_text());report['restore']=result
  stack=dest/'restore.yml';cmd=ops.compose(stack,a.project)
  # Assert the final Compose isolation before invoking any runtime code.
  import yaml
  cfg=yaml.safe_load(stack.read_text())
  if cfg['networks']['backend']['internal'] is not True or not all(not s.get('ports') and not s.get('network_mode') and not s.get('privileged') for s in cfg['services'].values()):raise ValueError('Cópia não isolada; sonda recusada.')
  code=(ROOT/'scripts/e03_probe.cjs').read_text();t=time.monotonic();probe=measured(cmd+['run','--rm','--no-deps','-T','--entrypoint','node','node_red','-e',code],capture_output=True,text=True);value=json.loads(probe.stdout.strip().splitlines()[-1]);
  if value['external_calls']!=0 or value['application_started'] is not False:raise ValueError('Sonda não comprova execução isolada.')
  report.update(state='technical_checks_passed',probe=value,probe_seconds=round(time.monotonic()-t,3),external_calls=0)
  report['rto_rpo']='Medição do ensaio; não é RTO completo de aplicação HTTP. Propor metas somente após completar e repetir a recuperação operacional.'
  return 0
 except Exception as e:
  report.update(state='failed',error_type=type(e).__name__,recovery_instructions='Preservar backup e workdir com acesso restrito. Não iniciar workers ou canais. Corrigir a causa e repetir em novo projeto/workdir; não reutilizar volumes parcialmente restaurados.');return 1
 finally:
  ops.run=original;report['ended_at']=datetime.datetime.now(datetime.timezone.utc).isoformat();report['elapsed_seconds']=round(time.monotonic()-start,3);save();print('E03:',report['state'],'| relatório:',output)
if __name__=='__main__':raise SystemExit(main())
