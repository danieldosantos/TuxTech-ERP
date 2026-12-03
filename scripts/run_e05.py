#!/usr/bin/env python3
"""Regressões complementares de segurança; não substitui PostgreSQL real."""
import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time

ROOT = Path(__file__).resolve().parents[1]
SUITES = ['administration', 'm09-portal', 'm12-operations', 'stage1', 'm05-finance', 'm08-pcp', 'experience-ui', 'stage2-ui']

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--node', default='node', help='Executável compatível com Node.js')
    args = parser.parse_args()
    output = ROOT / 'artifacts'
    output.mkdir(exist_ok=True)
    report = {'started_at': dt.datetime.now(dt.timezone.utc).isoformat(),
              'environment': 'PGlite isolado, dados sintéticos, sem homologação humana',
              'human_approval': 'pending', 'complete_acceptance': False, 'suites': []}
    files = sorted((ROOT / 'runtime').rglob('*.js')) + sorted((ROOT / 'runtime/sql').glob('*.sql'))
    report['source_sha256'] = {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
    for name in SUITES:
        source = ROOT / 'tests' / (name + '.test.cjs')
        start = time.monotonic()
        try:
            result = subprocess.run([args.node, str(source)], cwd=ROOT,
                                    env=os.environ.copy(), stdout=subprocess.PIPE,
                                    stderr=subprocess.STDOUT, text=True, timeout=180)
            log, code = result.stdout, result.returncode
        except (OSError, subprocess.TimeoutExpired) as exc:
            log, code = type(exc).__name__, -1
        log_file = output / ('E05_' + name + '.log')
        log_file.write_text(log)
        count = re.search(r'^(?:#|ℹ) pass (\d+)$', log, re.M)
        failures = re.search(r'^(?:#|ℹ) fail (\d+)$', log, re.M)
        passed = int(count[1]) if count else 0
        report['suites'].append({'suite': name, 'test_sha256': hashlib.sha256(source.read_bytes()).hexdigest(),
            'duration_seconds': round(time.monotonic()-start, 3), 'exit_code': code,
            'passed_tests': passed, 'passed': code == 0 and passed > 0 and failures is not None and failures[1] == '0',
            'cases': re.findall(r'^(?:# Subtest: |✔ )(.+?)(?: \([\d.]+ms\))?$', log, re.M),
            'log': str(log_file.relative_to(ROOT)), 'log_sha256': hashlib.sha256(log_file.read_bytes()).hexdigest()})
        print(name + ': ' + ('PASSOU' if report['suites'][-1]['passed'] else 'FALHOU'), flush=True)
    report['finished_at'] = dt.datetime.now(dt.timezone.utc).isoformat()
    report['technical_tests_passed'] = all(s['passed'] for s in report['suites'])
    report['passed_tests'] = sum(s['passed_tests'] for s in report['suites'])
    (output / 'E05_EXECUCAO.json').write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n')
    return 0 if report['technical_tests_passed'] else 1

if __name__ == '__main__':
    raise SystemExit(main())
