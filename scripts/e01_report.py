#!/usr/bin/env python3
"""Consolidate isolated UI evidence without labelling untested routes as accepted."""
import ast,datetime,hashlib,json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def main():
 matrix_path=ROOT/'artifacts/E01_MATRIZ.json'
 matrix=json.loads(matrix_path.read_text())
 flow=json.loads((ROOT/'02_FLOW_ERP.json').read_text());template=__import__('build_ui').materialize(flow)
 matrix.setdefault('version',json.loads((ROOT/'runtime/release.json').read_text())['version'])
 matrix.setdefault('ui_sha256',hashlib.sha256(template.encode()).hexdigest())
 matrix.setdefault('generated_at',datetime.datetime.now(datetime.timezone.utc).isoformat())
 for case in matrix['results']:
  case['outcome']='falhou' if case.get('failure') or case.get('errors') else 'passou'
  case['obtained']={'tables':case.get('tables'),'forms':case.get('forms'),'page_overflow':case.get('overflow'),'javascript_errors':len(case.get('errors',[])),'accessibility_violations':len(case['accessibility']) if case.get('accessibility') is not None else None}
 matrix_path.write_text(json.dumps(matrix,ensure_ascii=False,indent=2)+'\n')
 routes=[]
 for node in ast.parse((ROOT/'scripts/validate_live_readonly.py').read_text()).body:
  if isinstance(node,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='ROUTES' for t in node.targets):routes=ast.literal_eval(node.value)
 covered={r['route'] for r in matrix['results']}
 rows=[{'route':route,'module':name,'state':'matriz isolada executada' if route in covered else 'pendente na matriz E01'} for route,name in routes]
 rows.extend({'route':route,'module':next(r['id'] for r in matrix['results'] if r['route']==route),'state':'matriz isolada executada'} for route in sorted(covered) if route not in {r[0] for r in routes})
 (ROOT/'artifacts/E01_INVENTARIO_TELAS.json').write_text(json.dumps({'source':'Inventário de rotas existente + cenários prioritários E01; não equivale a todos os detalhes possíveis por módulo','routes':rows},ensure_ascii=False,indent=2)+'\n')
 failures=[r for r in matrix['results'] if r.get('failure') or r.get('errors')]
 print(json.dumps({'cases':len(matrix['results']),'covered_routes':len(covered),'failed':len(failures),'inventory_routes':len(rows),'remaining_inventory':sum(r['state'].startswith('pendente') for r in rows)},ensure_ascii=False))
 if failures:raise SystemExit(1)
if __name__=='__main__':main()
