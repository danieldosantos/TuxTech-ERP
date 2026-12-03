#!/usr/bin/env python3
"""Compose UI sources as editable plain-template nodes and one dynamic Vue widget."""
import argparse
import hashlib
import json
import re
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
TAB = 'tx_ui_modular'
FALLBACK = '<template><section role="status" style="padding:24px">Carregando interface TuxTech… Se a tela não abrir, execute o nó Montar interface no editor Node-RED.</section></template>'

def source_parts():
    ui=ROOT/'ui';manifest=json.loads((ui/'manifest.json').read_text())
    markup=(ui/'template.html').read_text()
    def include(m):
        if '..' in Path(m[1]).parts:raise ValueError('Caminho inválido')
        return (ui/m[1]).read_text()
    markup=re.sub(r'<!-- ui:([a-zA-Z0-9_./-]+) -->',include,markup)
    parts=[('Estrutura · abertura','<template>')]
    # Exact text fragments, never separate Vue apps. Preserve every byte and order.
    chunks=re.split(r'(?=<section\b)',markup)
    for i,chunk in enumerate(chunks):
        component=re.search(r"component===['\"]([^'\"]+)",chunk)
        label=component[1] if component else ('estrutura compartilhada' if i==0 else 'painéis e formulários')
        parts.append(('HTML · '+label,chunk))
    parts.append(('Estrutura · script','</template>'+manifest['after_template']+'<script>'))
    for name in manifest['scripts']:
        text=(ui/name).read_text()
        # Large legacy bootstrap is segmented at lines without changing execution.
        if name=='app-start.js':
            buf='';index=1
            for line in text.splitlines(keepends=True):
                buf+=line
                if len(buf)>=16000:parts.append((f'JS · núcleo compartilhado {index:02}',buf));buf='';index+=1
            if buf:parts.append((f'JS · núcleo compartilhado {index:02}',buf))
        else:parts.append(('JS · '+name.replace('modules/',''),text))
    parts.append(('Estrutura · estilos','</script>'+manifest['before_style']+'<style>'))
    for index,name in enumerate(manifest['styles']):parts.append(('CSS · '+name,('\n' if index else '')+(ui/name).read_text()))
    parts.append(('Estrutura · fechamento','</style>'+manifest['after_style']))
    return manifest,parts

def materialize(flow):
    parts=sorted((n for n in flow if n.get('type')=='template' and n.get('z')==TAB),key=lambda n:n['field'])
    if parts:return ''.join(n['template'] for n in parts)
    return next(n['format'] for n in flow if n['id']=='357b10c709683e50')

def build(check=False):
    manifest,parts=source_parts();path=ROOT/'02_FLOW_ERP.json';flow=json.loads(path.read_text())
    original=json.loads(json.dumps(flow));flow=[n for n in flow if n.get('z')!=TAB and n.get('id')!=TAB]
    widget=next(n for n in flow if n.get('id')==manifest['node_id']);widget['format']=FALLBACK;widget['name']='TuxTech ERP — Exibição (montagem modular)'
    flow.append({'id':TAB,'type':'tab','label':'TuxTech · Frontend por módulo','disabled':False,'info':'Código frontend em nós template de texto simples. Montagem sequencial mantém uma única aplicação Vue, sessão e estado. Fontes: ui/. Não conectar mensagens empresariais a esta cadeia.'})
    ids=[hashlib.sha256(('tux-ui-part-'+str(i)).encode()).hexdigest()[:16] for i in range(len(parts))]
    flow.append({'id':'tx_ui_build_start','type':'inject','z':TAB,'name':'Montar interface · início / deploy','props':[{'p':'_tuxUiBuild','v':'true','vt':'bool'}],'repeat':'','crontab':'','once':True,'onceDelay':'1','x':230,'y':60,'wires':[[ids[0]]]})
    for i,((label,text),node_id) in enumerate(zip(parts,ids)):
        flow.append({'id':node_id,'type':'template','z':TAB,'name':f'{i+1:03} · {label}','field':f'_tuxUiParts.p{i:03}','fieldType':'msg','format':'text','syntax':'plain','template':text,'output':'str','x':360+(i//20)*580,'y':140+(i%20)*60,'wires':[[ids[i+1] if i+1<len(ids) else 'tx_ui_build_finish']]})
    keys=[f'p{i:03}' for i in range(len(parts))]
    func='const keys='+json.dumps(keys,separators=(',',':'))+';\nif(msg._tuxUiBuild!==true||keys.some(k=>typeof msg._tuxUiParts?.[k]!=="string")){node.error("Interface incompleta; confira a cadeia de módulos.");return null;}\nreturn {ui_update:{format:keys.map(k=>msg._tuxUiParts[k]).join("")}};'
    flow.append({'id':'tx_ui_build_finish','type':'function','z':TAB,'name':'Montar e publicar · aplicação única','func':func,'outputs':1,'timeout':0,'noerr':0,'initialize':'','finalize':'','libs':[],'x':360+((len(parts)-1)//20)*580,'y':140+20*60,'wires':[[widget['id']]]})
    expected=''.join(text for _,text in parts)
    if materialize(flow)!=expected:raise ValueError('Montagem divergente')
    if check:
        if original!=flow:raise SystemExit('Flow diverge das fontes. Execute scripts/build_ui.py.')
    else:path.write_text(json.dumps(flow,ensure_ascii=False,indent=2)+'\n')
    print(f'Interface modular consistente: {len(parts)} partes, um componente Vue.')
if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--check',action='store_true');build(parser.parse_args().check)
