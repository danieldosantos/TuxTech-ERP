"""E03 runner control tests: Docker calls are simulated, not a real restore."""
import importlib.util,json,subprocess,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
import yaml
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts'))
import run_e03 as runner
class RecoveryRunner(unittest.TestCase):
 def test_blocked_preflight_is_recorded_without_restore(self):
  with tempfile.TemporaryDirectory() as tmp:
   output=Path(tmp)/'report.json'
   with patch.object(sys,'argv',['run_e03','--preflight-only','--output',str(output)]),patch.object(runner.subprocess,'run',side_effect=PermissionError),patch.object(runner.ops,'restore') as restore:
    self.assertEqual(runner.main(),2);restore.assert_not_called()
   report=json.loads(output.read_text());self.assertEqual(report['state'],'blocked');self.assertIsNone(report['rto_met']);self.assertEqual(output.stat().st_mode&0o777,0o600)
 def exercise(self,root,internal=True,fail=False):
  source=root/'source.enc';source.write_bytes(b'synthetic mock archive');key=root/'key';key.write_text('synthetic-password-at-least-32-bytes');key.chmod(0o600);work=root/'copy';output=root/'report.json';calls=[]
  def restore(*args):
   work.mkdir()
   if fail:raise RuntimeError('DO_NOT_EXPOSE_SECRET')
   (work/'restore-result.json').write_text(json.dumps({'keys_and_documents_match':True,'restore_elapsed_seconds':1}))
   (work/'restore.yml').write_text(yaml.safe_dump({'services':{'node_red':{}},'networks':{'backend':{'internal':internal}}}))
  def docker(args,**kw):
   calls.append(args)
   data={'external_calls':0,'application_started':False,'routes':[{'route':'/os','ok':True}]}
   return subprocess.CompletedProcess(args,0,stdout=json.dumps(data))
  with patch.object(sys,'argv',['run_e03','--backup',str(source),'--password-file',str(key),'--project','homolog-e03-test','--workdir',str(work),'--output',str(output)]),patch.object(runner.ops,'restore',side_effect=restore),patch.object(runner.subprocess,'run',side_effect=docker):result=runner.main()
  return result,json.loads(output.read_text()),calls
 def test_isolated_probe_records_result_without_claiming_human_acceptance(self):
  with tempfile.TemporaryDirectory() as tmp:
   result,report,calls=self.exercise(Path(tmp));self.assertEqual(result,0);self.assertEqual(report['state'],'technical_checks_passed');self.assertEqual(report['human_acceptance'],'pending');self.assertEqual(report['external_calls'],0);self.assertTrue(any('--no-deps' in args for args in calls))
 def test_nonisolated_network_rejects_probe(self):
  with tempfile.TemporaryDirectory() as tmp:
   result,report,calls=self.exercise(Path(tmp),internal=False);self.assertEqual(result,1);self.assertEqual(report['state'],'failed');self.assertFalse(any('--entrypoint' in args for args in calls))
 def test_failure_preserves_evidence_and_redacts_exception_values(self):
  with tempfile.TemporaryDirectory() as tmp:
   result,report,_=self.exercise(Path(tmp),fail=True);self.assertEqual(result,1);self.assertNotIn('DO_NOT_EXPOSE_SECRET',json.dumps(report));self.assertIn('recovery_instructions',report);self.assertTrue((Path(tmp)/'copy').exists())
if __name__=='__main__':unittest.main()
