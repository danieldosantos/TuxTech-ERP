#!/usr/bin/env python3
"""Rebuild embedded installation assets from reviewable runtime sources."""
import argparse
import base64
import gzip
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def build(check=False):
    subprocess.run([sys.executable, str(ROOT / "scripts/build_ui.py"), *(["--check"] if check else [])], check=True)
    stack = ROOT / '01_STACK_PRODUCAO.yml'
    content = stack.read_text()
    match = re.search(r'      TUXTECH_INSTALL_ASSET_0: >-\n.*?(?=      TUXTECH_INSTALL_ASSET_PARTS:)', content, re.S)
    if not match:
        raise SystemExit('Bloco de assets não encontrado.')
    assets = {'tuxtech-v11/' + p.relative_to(ROOT / 'runtime').as_posix(): p.read_text()
              for p in sorted((ROOT / 'runtime').rglob('*')) if p.is_file()}
    assets['flows.json'] = (ROOT / '02_FLOW_ERP.json').read_text()
    json.loads(assets['flows.json'])
    payload = base64.b64encode(gzip.compress(json.dumps(assets, ensure_ascii=False, separators=(',', ':')).encode(), mtime=0)).decode()
    parts = [payload[i:i + 45000] for i in range(0, len(payload), 45000)]
    block = ''.join(f'      TUXTECH_INSTALL_ASSET_{i}: >-\n        {part}\n' for i, part in enumerate(parts))
    updated = content[:match.start()] + block + content[match.end():]
    updated = re.sub(r'      TUXTECH_INSTALL_ASSET_PARTS: >-\n        [^\n]+', '      TUXTECH_INSTALL_ASSET_PARTS: >-\n        ' + ','.join(f'TUXTECH_INSTALL_ASSET_{i}' for i in range(len(parts))), updated)
    if check:
        if updated != content:
            raise SystemExit('Stack diverge dos fontes. Execute scripts/build_assets.py.')
    else:
        stack.write_text(updated)
    print(f'Assets consistentes: {len(assets)} arquivos, {len(parts)} partes.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true')
    build(parser.parse_args().check)
