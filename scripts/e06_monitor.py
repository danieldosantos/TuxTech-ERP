#!/usr/bin/env python3
"""Avalia evidência local E06 e entrega alertas idempotentes em caixa local."""
import argparse
import datetime as dt
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--simulate', action='store_true', help='Gera uma violação sintética; não atribui retorno humano')
    args = parser.parse_args()
    config = json.loads((ROOT / 'suporte/monitoramento_e06.json').read_text())
    source = json.loads((ROOT / config['source']).read_text())
    inbox = (ROOT / config['recipient']).resolve()
    if not inbox.is_relative_to(ROOT / 'suporte'):
        raise ValueError('Destino deve permanecer na pasta de suporte local')
    inbox.mkdir(mode=0o700, exist_ok=True)
    now = dt.datetime.now(dt.timezone.utc)
    for file in inbox.glob('event_*.json'):
        if file.is_symlink():
            continue
        if now.timestamp() - file.stat().st_mtime > config['retention_days'] * 86400:
            file.unlink()
    observations = source['stages']
    if args.simulate:
        observations = [{'concurrency': 1, 'p95_ms': config['thresholds']['p95_ms'] + 1, 'errors': 1}]
    violations = [s for s in observations if s['p95_ms'] > config['thresholds']['p95_ms'] or s['errors'] > config['thresholds']['errors']]
    key = hashlib.sha256(json.dumps({'run': source['started_at'], 'simulated': args.simulate}, sort_keys=True).encode()).hexdigest()[:20]
    result = {'at': now.isoformat(), 'simulation': args.simulate, 'source_run': source['started_at'], 'violations': len(violations), 'delivered_locally': False, 'human_acknowledgment': 'pending', 'external_delivery': False}
    if violations:
        target = inbox / ('event_' + key + '.json')
        event = {'id': key, **result, 'delivered_locally': True, 'thresholds': config['thresholds'], 'stages': violations, 'ticket': 'E06-SIM-' + key if args.simulate else 'E06-' + key}
        try:
            with target.open('x') as stream:
                json.dump(event, stream, ensure_ascii=False, indent=2)
            target.chmod(0o600)
        except FileExistsError:
            result['duplicate_suppressed'] = True
        result.update({'delivered_locally': True, 'event_id': key, 'ticket': event['ticket']})
    output = ROOT / ('artifacts/E06_ALERTA_SIMULADO.json' if args.simulate else 'artifacts/E06_MONITORAMENTO.json')
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(result, ensure_ascii=False))

if __name__ == '__main__':
    main()
