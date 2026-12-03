#!/usr/bin/env python3
"""Generate an independent, protected production stack; never rotate a running DB."""
import argparse
import os
import re
import secrets
from pathlib import Path
from urllib.parse import urlparse


def generate(source, target, url, evolution_image):
    import yaml
    parsed = urlparse(url)
    if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password or parsed.path not in ('', '/') or parsed.query or parsed.fragment:
        raise ValueError('Informe uma URL HTTPS pública sem caminho, credenciais ou parâmetros.')
    if not re.fullmatch(r'[a-zA-Z0-9./_-]+(?::[a-zA-Z0-9._-]+)?@sha256:[a-f0-9]{64}', evolution_image) or re.search(r'(?i)(?:rc\d*|latest)(?:@|:)', evolution_image):
        raise ValueError('Informe imagem Evolution homologada, sem rc/latest e com digest sha256.')
    data = yaml.safe_load(Path(source).read_text())
    services = data['services']
    erp, evo, redis, editor, setup, credential, api, webhook = (secrets.token_hex(24) for _ in range(8))
    services['postgres_erp']['environment']['POSTGRES_PASSWORD'] = erp
    services['postgres_evolution']['environment']['POSTGRES_PASSWORD'] = evo
    red = services['redis']
    red['command'][-1] = redis
    red['healthcheck']['test'][-1] = 'REDISCLI_AUTH=' + redis + ' redis-cli ping | grep -q PONG'
    node = services['node_red']; env = node['environment']
    env.update(TUXTECH_PG_PASSWORD=erp, TUXTECH_PUBLIC_URL=url.rstrip('/'),
               TUXTECH_EDITOR_PASSWORD=editor, TUXTECH_SETUP_TOKEN=setup,
               NODE_RED_CREDENTIAL_SECRET=credential, EVOLUTION_API_KEY=api,
               TUXTECH_EVOLUTION_API_KEY=api, TUXTECH_WEBHOOK_KEY=webhook,
               TUXTECH_ALLOW_PRIVATE_WEBHOOK='false', TUXTECH_PRODUCTION='true')
    # Reverse proxy is configured separately on the host, with TLS and /admin restricted.
    node['ports'] = ['127.0.0.1:1880:1880']
    evolution = services['evolution_api']; evolution['image'] = evolution_image
    ee = evolution['environment']
    for key, value in list(ee.items()):
        if key == 'DATABASE_CONNECTION_URI':
            ee[key] = f'postgresql://evolution:{evo}@postgres_evolution:5432/evolution?schema=public'
        elif key == 'AUTHENTICATION_API_KEY':
            ee[key] = api
        elif isinstance(value, str) and value.startswith('redis://'):
            ee[key] = re.sub(r'//:[^@]+@', '//:' + redis + '@', value)
    services.pop('evolution_manager', None)
    data['name'] = 'tuxtech-erp-producao'
    target = Path(target)
    fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w') as stream:
        yaml.safe_dump(data, stream, allow_unicode=True, sort_keys=False, width=1000000)
    print(f'Perfil independente criado em {target}. Segredos não são exibidos. Use volumes novos; migração exige plano próprio.')


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--source', default='01_STACK_PRODUCAO.yml')
    p.add_argument('--output', default='01_STACK_PRODUCAO_SEGURA.yml')
    p.add_argument('--url', required=True)
    p.add_argument('--evolution-image', required=True)
    args = p.parse_args()
    generate(args.source, args.output, args.url, args.evolution_image)
