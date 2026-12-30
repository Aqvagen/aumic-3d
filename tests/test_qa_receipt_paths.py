import json,sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from qa_receipt_paths import artifact_phases,plan,reserve
class QaReceiptPaths(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name)
        (self.root/'production').mkdir();(self.root/'docs').mkdir()
        self.cfg={'schema':1,'mode':'legacy','activeCategories':[],'rows':[]}
        self.path=self.root/'production/paths.json';self.path.write_text(json.dumps(self.cfg))
        self.legacy='docs/qa-agent-qa-fixture-run-abcdef.png'
        self.phases=['locked','authorized','restored']
    def tearDown(self):self.tmp.cleanup()
    def test_readonly_plan_same_current_ids_and_exact_request(self):
        before=self.path.read_bytes();r=plan(self.root,self.legacy,self.phases,'QA-FIXTURE','2026-12-29','abcdef')
        self.assertEqual(self.path.read_bytes(),before);self.assertEqual(len(r['physical']),5);self.assertEqual(r['physical'][0],self.root/self.legacy)
        with self.assertRaises(ValueError):plan(self.root,self.legacy,self.phases,'QA-FIXTURE','2026-12-29','different')
    def test_reserve_legacy_idempotent_and_cutover_new_receipt_family(self):
        first=reserve(self.root,self.legacy,self.phases,'QA-FIXTURE','2026-12-29','abcdef')
        again=reserve(self.root,self.legacy,self.phases,'QA-FIXTURE','2026-12-29','abcdef')
        self.assertEqual(first['physical'],again['physical']);self.assertEqual(len(json.loads(self.path.read_bytes())['rows']),5)
        cfg=json.loads(self.path.read_bytes());cfg.update(mode='cutover',activeCategories=['evidence']);self.path.write_text(json.dumps(cfg))
        migrated=reserve(self.root,self.legacy,self.phases,'QA-FIXTURE','2026-12-29','abcdef')
        self.assertEqual(migrated['physical'][0],self.root/'production/receipts/2026-12-29/QA-FIXTURE'/Path(self.legacy).name)
        self.assertTrue(all(p.parent==migrated['physical'][0].parent for p in migrated['physical']))
        self.assertFalse((self.root/self.legacy).exists())
    def test_existing_old_file_cannot_create_new_duplicate(self):
        reserve(self.root,self.legacy,self.phases,'QA-FIXTURE','2026-12-29','abcdef')
        (self.root/self.legacy).write_bytes(b'old proof')
        cfg=json.loads(self.path.read_bytes());cfg.update(mode='cutover',activeCategories=['evidence']);self.path.write_text(json.dumps(cfg))
        with self.assertRaises(RuntimeError):reserve(self.root,self.legacy,self.phases,'QA-FIXTURE','2026-12-29','abcdef')
    def test_actual_case_phase_mapping(self):
        self.assertEqual(artifact_phases(['--trusted-masklink'],'http://127.0.0.1:8000/?lazyTitle=1'),self.phases)
        self.assertEqual(artifact_phases(['--trusted-skillbar-paint','--qa-checkpoint-phase','save'],'http://127.0.0.1:8000/?lazyTitle=1'),['first','checkpoint','queue'])
        self.assertEqual(artifact_phases(['--trusted-inventory-compare'],'http://127.0.0.1:8000/?lazyTitle=1'),['comparison-monolith','equipped-monolith','comparison-flex','equipped-flex'])
        self.assertEqual(artifact_phases([],'http://127.0.0.1:8000/?qaBaggageRoute=1'),['stored'])
if __name__=='__main__':unittest.main()
