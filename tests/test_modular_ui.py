import importlib.util
import json
from pathlib import Path
import subprocess
import unittest

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('build_ui',ROOT/'scripts/build_ui.py')
build=importlib.util.module_from_spec(spec);spec.loader.exec_module(build)
class ModularUI(unittest.TestCase):
 def setUp(self):self.flow=json.loads((ROOT/'02_FLOW_ERP.json').read_text())
 def test_original_bytes_preserved(self):
  manifest=json.loads((ROOT/'ui/manifest.json').read_text());import re
  markup=(ROOT/'ui/template.html').read_text();markup=re.sub(r'<!-- ui:([a-zA-Z0-9_./-]+) -->',lambda m:(ROOT/'ui'/m[1]).read_text(),markup)
  expected='<template>'+markup+'</template>'+manifest['after_template']+'<script>'+''.join((ROOT/'ui'/p).read_text() for p in manifest['scripts'])+'</script>'+manifest['before_style']+'<style>'+'\n'.join((ROOT/'ui'/p).read_text() for p in manifest['styles'])+'</style>'+manifest['after_style']
  self.assertEqual(build.materialize(self.flow),expected)
 def test_chain_visits_every_source_once(self):
  nodes={n['id']:n for n in self.flow};node=nodes['tx_ui_build_start'];seen=set();count=0
  while node['id']!='tx_ui_build_finish':
   self.assertNotIn(node['id'],seen);seen.add(node['id']);node=nodes[node['wires'][0][0]]
   if node['type']=='template':self.assertEqual(node['syntax'],'plain');self.assertEqual(node['output'],'str');count+=1
  self.assertEqual(count,len([n for n in self.flow if n.get('z')==build.TAB and n['type']=='template']))
  self.assertEqual(node['wires'][0],['357b10c709683e50'])
 def test_single_vue_widget_and_unique_ids(self):
  self.assertEqual(len({n['id'] for n in self.flow}),len(self.flow));self.assertEqual(len([n for n in self.flow if n['type']=='ui-template']),1)
  root=next(n for n in self.flow if n['id']=='357b10c709683e50');self.assertLess(len(root['format']),500)
  self.assertTrue(next(n for n in self.flow if n['id']=='tx_ui_build_start')['once'])
if __name__=='__main__':unittest.main()
