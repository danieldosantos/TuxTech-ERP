"""Operational regression: real encryption; Docker commands are simulated here."""
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import yaml

ROOT = Path(__file__).resolve().parent.parent


def module(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts' / (name + '.py'))
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod); return mod


ops = module('backup_restore')
profile = module('production_profile')


class Operations(unittest.TestCase):
    def test_encrypted_backup_verifies_restores_into_isolated_project_and_resumes_services(self):
        calls = []
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); key = root / 'key'; key.write_text('isolated-test-password-32-bytes-long'); key.chmod(0o600)

            def docker(args, **kw):
                if args[0] != 'docker':
                    return subprocess.run(args, check=True, **kw)
                calls.append(args)
                if 'stdout' in kw and hasattr(kw['stdout'], 'write'):
                    kw['stdout'].write(b'fixture data; not a real pg_dump')
                value = ''
                if '--services' in args:
                    value = 'postgres_erp\npostgres_evolution\nnode_red\nevolution_api\nredis\n'
                elif '-Atc' in args:
                    value = '42\n'
                elif '--entrypoint' in args and 'node' in args:
                    value = json.dumps({'external_calls': 0, 'application_started': False, 'documents': 2, 'bytes': 100, 'credentials_checked': 1})
                return subprocess.CompletedProcess(args, 0, stdout=value)

            with patch.object(ops, 'run', side_effect=docker):
                target = ops.backup(ROOT / '01_STACK_PRODUCAO.yml', root / 'backups', key)
                self.assertNotIn(b'fixture data', target.read_bytes())
                self.assertEqual(target.stat().st_mode & 0o777, 0o600)
                ops.restore(target, key, 'homolog-stage1', root / 'restored')
            restored = yaml.safe_load((root / 'restored/restore.yml').read_text())
            self.assertTrue(restored['networks']['backend']['internal'])
            self.assertTrue(all('ports' not in s for s in restored['services'].values()))
            self.assertFalse(json.loads((root / 'restored/restore-result.json').read_text())['applications_started'])
            self.assertEqual([args[-1] for args in calls if 'start' in args], ['redis', 'evolution_api', 'node_red'])
            self.assertFalse(any('down' in args or '-v' in args for args in calls))

    def test_backup_failure_resumes_original_services_and_does_not_publish_archive(self):
        calls = []
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); key = root / 'key'; key.write_text('isolated-test-password-long-enough'); key.chmod(0o600)

            def docker(args, **kw):
                calls.append(args)
                if '--services' in args:
                    return subprocess.CompletedProcess(args, 0, stdout='postgres_erp\npostgres_evolution\nnode_red\nredis\n')
                if '--entrypoint' in args and 'node' in args:
                    return subprocess.CompletedProcess(args, 0, stdout=json.dumps({'external_calls': 0, 'application_started': False, 'documents': 2, 'bytes': 100, 'credentials_checked': 1}))
                if 'pg_dump' in args:
                    raise subprocess.CalledProcessError(1, ['simulated-pg-dump'])
                return subprocess.CompletedProcess(args, 0, stdout='0')

            with patch.object(ops, 'run', side_effect=docker):
                with self.assertRaises(subprocess.CalledProcessError):
                    ops.backup(ROOT / '01_STACK_PRODUCAO.yml', root / 'backups', key)
            self.assertFalse(list((root / 'backups').glob('*.enc')))
            self.assertEqual([args[-1] for args in calls if 'start' in args], ['redis', 'node_red'])

    def test_corruption_and_invalid_restore_project_are_rejected_before_docker(self):
        with tempfile.TemporaryDirectory() as temp:
            archive = Path(temp) / 'bad.tar'
            with tarfile.open(archive, 'w') as tar:
                info = tarfile.TarInfo('../escape'); info.size = 1; tar.addfile(info, io.BytesIO(b'x'))
            with self.assertRaises(ValueError):
                ops.verify_archive(archive)
            with patch.object(ops, 'run') as run:
                with self.assertRaises(ValueError):
                    ops.restore('unused', 'unused', 'tuxtech-erp', Path(temp) / 'restore')
                run.assert_not_called()

    def test_runtime_probe_requires_no_workers_and_no_external_calls(self):
        for payload in [0, {'external_calls': 1, 'application_started': False},
                        {'external_calls': 0, 'application_started': True}]:
            with patch.object(ops, 'run', return_value=subprocess.CompletedProcess([], 0, stdout=json.dumps(payload))):
                with self.assertRaises(ValueError):
                    ops.runtime_checks(['docker', 'compose'])

    def test_production_profile_is_independent_strong_and_does_not_overwrite(self):
        with tempfile.TemporaryDirectory() as temp:
            target = Path(temp) / 'production.yml'
            # Fixture digest validates generation only; it is not an approved image.
            image = 'evoapicloud/evolution-api:stable-test@sha256:' + 'a' * 64
            profile.generate(ROOT / '01_STACK_PRODUCAO.yml', target, 'https://erp.test.invalid', image)
            data = yaml.safe_load(target.read_text()); env = data['services']['node_red']['environment']
            self.assertEqual(data['name'], 'tuxtech-erp-producao')
            self.assertEqual(data['services']['node_red']['ports'], ['127.0.0.1:1880:1880'])
            self.assertEqual(env['TUXTECH_PRODUCTION'], 'true')
            self.assertGreaterEqual(len(env['TUXTECH_PG_PASSWORD']), 48)
            self.assertNotEqual(env['TUXTECH_PG_PASSWORD'], data['services']['postgres_evolution']['environment']['POSTGRES_PASSWORD'])
            self.assertEqual(target.stat().st_mode & 0o777, 0o600)
            with self.assertRaises(FileExistsError):
                profile.generate(ROOT / '01_STACK_PRODUCAO.yml', target, 'https://erp.test.invalid', image)
            with self.assertRaises(ValueError):
                profile.generate(ROOT / '01_STACK_PRODUCAO.yml', Path(temp) / 'bad.yml', 'http://erp.test.invalid', image)
            with self.assertRaises(ValueError):
                profile.generate(ROOT / '01_STACK_PRODUCAO.yml', Path(temp) / 'rc.yml', 'https://erp.test.invalid', 'evoapicloud/evolution-api:2.4.0-rc2@sha256:' + 'a' * 64)


if __name__ == '__main__':
    unittest.main()
