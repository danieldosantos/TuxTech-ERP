#!/usr/bin/env python3
"""Encrypted, quiesced backups and restore rehearsal into an empty Compose project."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import time
from datetime import datetime, timezone


def run(args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def compose(stack, project=None):
    return ['docker', 'compose', '-f', str(stack)] + (['-p', project] if project else [])


def database_checks(cmd):
    checks = {}
    for service, user, database, sql in [
        ('postgres_erp', 'tuxtech', 'tuxtech', """SELECT jsonb_build_object(
 'records',(SELECT count(*) FROM tx11_records),
 'records_fingerprint',(SELECT md5(coalesce(string_agg(to_jsonb(r)::text,',' ORDER BY id),'')) FROM tx11_records r),
 'users_fingerprint',(SELECT md5(coalesce(string_agg(to_jsonb(r)::text,',' ORDER BY id),'')) FROM tx11_users r),
 'memberships_fingerprint',(SELECT md5(coalesce(string_agg(to_jsonb(r)::text,',' ORDER BY company_id,user_id),'')) FROM tx11_memberships r),
 'execution_operations',(SELECT count(*) FROM tx11_records WHERE type='execution_operation'),
 'quality_lots',(SELECT count(*) FROM tx11_records WHERE type='quality_lot'),
 'partial_deliveries',(SELECT count(*) FROM tx11_records WHERE type='partial_delivery'),
 'pilot_baselines',(SELECT count(*) FROM tx11_records WHERE type='pilot_baseline'),
 'documents',(SELECT count(*) FROM tx11_files),
 'document_bytes',(SELECT coalesce(sum(octet_length(content)),0) FROM tx11_files),
 'document_fingerprint',(SELECT md5(coalesce(string_agg(id::text||':'||md5(content),',' ORDER BY id),'')) FROM tx11_files),
 'bank_accounts',(SELECT count(*) FROM tx11_bank_accounts),
 'titles',(SELECT count(*) FROM tx11_finance_titles),
 'ledger',(SELECT count(*) FROM tx11_bank_entries),
 'ledger_balance',(SELECT coalesce(sum(amount),0) FROM tx11_bank_entries),
 'statements',(SELECT count(*) FROM tx11_bank_statement),
 'matches',(SELECT count(*) FROM tx11_bank_matches),
 'closings',(SELECT count(*) FROM tx11_finance_closings))::text"""),
        ('postgres_evolution', 'evolution', 'evolution', "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'")
    ]:
        checks[service] = run(cmd + ['exec', '-T', service, 'psql', '-U', user, '-d', database, '-Atc', sql], capture_output=True, text=True).stdout.strip()
    return checks


def runtime_checks(cmd):
    code = (Path(__file__).with_name('restore_probe.cjs')).read_text()
    result = run(cmd + ['run', '--rm', '--no-deps', '-T', '--entrypoint', 'node', 'node_red', '-e', code], capture_output=True, text=True)
    value = json.loads(result.stdout.strip().splitlines()[-1])
    if not isinstance(value, dict) or value.get('external_calls') != 0 or value.get('application_started') is not False:
        raise ValueError('Probe não confirma execução isolada.')
    return value


def key_file(path):
    p = Path(path).resolve()
    if not p.is_file() or p.stat().st_mode & 0o077 or p.stat().st_size < 24:
        raise ValueError('Use arquivo de senha com pelo menos 24 bytes e permissão 0600.')
    return p


def backup(stack, output, password):
    stack = Path(stack).resolve(); output = Path(output).resolve()
    output.mkdir(parents=True, exist_ok=True, mode=0o700)
    cmd = compose(stack)
    running = run(cmd + ['ps', '--status', 'running', '--services'], capture_output=True, text=True).stdout.split()
    if not {'postgres_erp', 'postgres_evolution'}.issubset(running):
        raise ValueError('Os dois PostgreSQL precisam estar em execução para o backup.')
    stopped = [s for s in ['node_red', 'evolution_api', 'redis'] if s in running]
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    target = output / ('tuxtech-' + stamp + '.tar.enc')
    partial = target.with_suffix('.partial')
    try:
        with tempfile.TemporaryDirectory(prefix='.backup-', dir=output) as tmp:
            root = Path(tmp)
            # Stop producers before Redis, and resume in reverse order even on failure.
            for service in stopped:
                run(cmd + ['stop', '-t', '60', service], stdout=subprocess.DEVNULL)
            shutil.copyfile(stack, root / 'stack.yml')
            checks = database_checks(cmd)
            probes = runtime_checks(cmd)
            for service, user, db in [('postgres_erp', 'tuxtech', 'tuxtech'), ('postgres_evolution', 'evolution', 'evolution')]:
                dump = root / (service + '.dump')
                with dump.open('wb') as stream:
                    run(cmd + ['exec', '-T', service, 'pg_dump', '-U', user, '-d', db, '-Fc'], stdout=stream)
                with dump.open('rb') as stream:
                    run(cmd + ['exec', '-T', service, 'pg_restore', '--list'], stdin=stream, stdout=subprocess.DEVNULL)
            for service, filename, volume_path in [('node_red', 'nodered.tar.gz', '/data'), ('redis', 'redis.tar.gz', '/data'), ('evolution_api', 'evolution.tar.gz', '/evolution/instances')]:
                with (root / filename).open('wb') as stream:
                    run(cmd + ['run', '--rm', '--no-deps', '-T', '--user', '0:0', '--entrypoint', 'tar', service, '-czf', '-', '-C', volume_path, '.'], stdout=stream)
            files = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in root.iterdir()}
            (root / 'manifest.json').write_text(json.dumps({'format': 1, 'created_at': stamp, 'files': files, 'checks': checks, 'runtime_checks': probes}, indent=2))
            archive = root / 'backup.tar'
            with tarfile.open(archive, 'w') as tar:
                for name in [*files, 'manifest.json']:
                    tar.add(root / name, arcname=name)
            run(['openssl', 'enc', '-aes-256-cbc', '-pbkdf2', '-iter', '200000', '-salt', '-pass', 'file:' + str(password), '-in', str(archive), '-out', str(partial)])
            os.chmod(partial, 0o600)
            # Reopen and verify the encrypted product before publishing it.
            verified = root / 'verified.tar'
            decrypt(partial, verified, password)
            verify_archive(verified)
            partial.rename(target)
    finally:
        if partial.exists():
            partial.unlink()
        for service in reversed(stopped):
            run(cmd + ['start', service], stdout=subprocess.DEVNULL)
    print(f'BACKUP_OK {target}')
    return target


def decrypt(source, target, password):
    run(['openssl', 'enc', '-d', '-aes-256-cbc', '-pbkdf2', '-iter', '200000', '-pass', 'file:' + str(password), '-in', str(source), '-out', str(target)])


def verify_archive(archive):
    with tarfile.open(archive) as tar:
        expected = {'stack.yml', 'postgres_erp.dump', 'postgres_evolution.dump', 'nodered.tar.gz', 'redis.tar.gz', 'evolution.tar.gz', 'manifest.json'}
        if len(tar.getnames()) != len(expected) or set(tar.getnames()) != expected or any(not member.isfile() for member in tar.getmembers()):
            raise ValueError('Conteúdo inesperado no backup.')
        manifest = json.load(tar.extractfile('manifest.json'))
        if manifest.get('format') != 1 or set(manifest['files']) != expected - {'manifest.json'}:
            raise ValueError('Manifesto inválido.')
        for name, digest in manifest['files'].items():
            if hashlib.sha256(tar.extractfile(name).read()).hexdigest() != digest:
                raise ValueError('Backup corrompido: ' + name)
    return manifest


def restore(source, password, project, workdir):
    import re
    import yaml
    started = time.monotonic()
    if not re.fullmatch(r'homolog-[a-z0-9][a-z0-9-]{1,40}', project):
        raise ValueError('Restauração exige projeto novo com prefixo homolog-.')
    destination = Path(workdir).resolve()
    destination.mkdir(mode=0o700, parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory(prefix='restore-') as tmp:
        archive = Path(tmp) / 'backup.tar'; decrypt(source, archive, password); manifest = verify_archive(archive)
        with tarfile.open(archive) as tar:
            tar.extractall(destination, filter='data')
    if not manifest.get('runtime_checks'):
        raise ValueError('Backup antigo sem probe de documentos/chaves; gere novo backup para este ensaio M01.')
    data = yaml.safe_load((destination / 'stack.yml').read_text())
    data['name'] = project
    # No published ports or external network: restored messages cannot leave the rehearsal.
    for service in data['services'].values():
        service.pop('ports', None); service.pop('container_name', None)
        service.pop('network_mode', None); service['networks'] = ['backend']
        if service.get('privileged') or service.get('devices') or any(not isinstance(v, str) or ':' not in v or v.split(':', 1)[0] not in data.get('volumes', {}) for v in service.get('volumes', [])):
            raise ValueError('Ensaio não aceita privilégio, dispositivos ou bind mounts.')
    data['services'].pop('evolution_manager', None)
    data['networks'] = {'backend': {'internal': True}}
    for definition in data.get('volumes', {}).values():
        if isinstance(definition, dict) and (definition.get('external') or definition.get('name')):
            raise ValueError('Volumes externos/nomeados explicitamente não são aceitos no ensaio.')
    stack = destination / 'restore.yml'; stack.write_text(yaml.safe_dump(data, sort_keys=False, width=1000000)); os.chmod(stack, 0o600)
    cmd = compose(stack, project)
    if run(cmd + ['ps', '-aq'], capture_output=True, text=True).stdout.strip():
        raise ValueError('Projeto já possui containers. Use outro nome.')
    if run(['docker', 'volume', 'ls', '-q', '--filter', 'label=com.docker.compose.project=' + project], capture_output=True, text=True).stdout.strip():
        raise ValueError('Projeto já possui volumes. Use outro nome.')
    run(cmd + ['up', '-d', '--wait', 'postgres_erp', 'postgres_evolution'], stdout=subprocess.DEVNULL)
    for service, user, db in [('postgres_erp', 'tuxtech', 'tuxtech'), ('postgres_evolution', 'evolution', 'evolution')]:
        with (destination / (service + '.dump')).open('rb') as stream:
            run(cmd + ['exec', '-T', service, 'pg_restore', '-U', user, '-d', db, '--exit-on-error', '--no-owner'], stdin=stream)
    for service, filename, volume_path in [('node_red', 'nodered.tar.gz', '/data'), ('redis', 'redis.tar.gz', '/data'), ('evolution_api', 'evolution.tar.gz', '/evolution/instances')]:
        with (destination / filename).open('rb') as stream:
            run(cmd + ['run', '--rm', '--no-deps', '-T', '--user', '0:0', '--entrypoint', 'tar', service, '-xzf', '-', '-C', volume_path], stdin=stream, stdout=subprocess.DEVNULL)
    checks = database_checks(cmd)
    if checks != manifest.get('checks'):
        raise ValueError('Contagens restauradas divergem do backup. Ensaio não aprovado.')
    probes = runtime_checks(cmd)
    baseline = manifest.get('runtime_checks')
    if not baseline or probes != baseline:
        raise ValueError('Documentos/chaves/credenciais divergem ou backup não tem probe. Ensaio não aprovado.')
    result = {'project': project, 'checks': checks, 'applications_started': False,
              'documents_opened': probes['documents'], 'document_bytes': probes['bytes'],
              'credentials_decrypted': probes['credentials_checked'],
              'keys_and_documents_match': True, 'external_calls': 0,
              'restore_elapsed_seconds': round(time.monotonic() - started, 3),
              'rto_met': None, 'rpo_met': None,
              'limits': ['Aplicação HTTP não iniciada', 'RTO/RPO ainda não aprovados', 'Credenciais só conferidas se presentes']}
    (destination / 'restore-result.json').write_text(json.dumps(result, indent=2))
    print(f'RESTORE_OK {destination}/restore-result.json — aplicações paradas e rede isolada.')


if __name__ == '__main__':
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='action', required=True)
    b = sub.add_parser('backup'); b.add_argument('--stack', default='01_STACK_PRODUCAO.yml'); b.add_argument('--output', required=True); b.add_argument('--password-file', required=True)
    r = sub.add_parser('restore'); r.add_argument('--backup', required=True); r.add_argument('--password-file', required=True); r.add_argument('--project', required=True); r.add_argument('--workdir', required=True)
    v = sub.add_parser('verify'); v.add_argument('--backup', required=True); v.add_argument('--password-file', required=True)
    args = parser.parse_args(); password = key_file(args.password_file)
    if args.action == 'backup':
        backup(args.stack, args.output, password)
    elif args.action == 'restore':
        restore(args.backup, password, args.project, args.workdir)
    else:
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp) / 'backup.tar'; decrypt(args.backup, archive, password); verify_archive(archive); print('VERIFY_OK')
