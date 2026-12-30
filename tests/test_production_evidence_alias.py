import functools,json,tempfile,threading,unittest,urllib.request,urllib.error
from pathlib import Path
from http.server import ThreadingHTTPServer
from unittest.mock import patch
from server.production_evidence import evidence_alias
from server.http import Handler
class ProductionEvidenceAlias(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name)
        cfg={'schema':1,'mode':'cutover','activeCategories':['production-state','evidence'],'rows':[
          {'oldPath':'docs/qa-image.png','newPath':'production/receipts/qa-image.png','category':'evidence','httpLegacyRead':True},
          {'oldPath':'docs/producer-review.json','newPath':'production/state/producer-review.json','category':'production-state','httpLegacyRead':False},
          {'oldPath':'docs/producer-private.log','newPath':'production/receipts/producer-private.log','category':'evidence','httpLegacyRead':False}]}
        (self.root/'production/receipts').mkdir(parents=True)
        (self.root/'production/state').mkdir()
        (self.root/'production/paths.json').write_text(json.dumps(cfg),encoding='utf8')
        (self.root/'production/receipts/qa-image.png').write_bytes(b'isolated QA fixture')
        (self.root/'production/receipts/producer-private.log').write_text('isolated private fixture')
        (self.root/'production/state/producer-review.json').write_text('{}')
    def tearDown(self):self.tmp.cleanup()
    def test_legacy_mode_no_alias(self):
        self.assertEqual(evidence_alias('/docs/qa-image.png',self.root,'legacy'),(False,None))
    def test_cutover_exact_alias_and_refused_private_or_traversal(self):
        handled,path=evidence_alias('/docs/qa-image.png?cache=1',self.root,'cutover')
        self.assertTrue(handled);self.assertEqual(path.read_bytes(),b'isolated QA fixture')
        for url in ['/docs/producer-review.json','/docs/producer-private.log','/production/state/producer-review.json','/foo/../production/state/producer-review.json','/docs/%2e%2e/production/state/producer-review.json','/docs/%2e%2e/foo','/docs/%5cqa-image.png']:
            self.assertEqual(evidence_alias(url,self.root,'cutover'),(True,None),url)
    def test_real_dev_HTTP_handler_get_head_and_no_state(self):
        factory=functools.partial(Handler,directory=str(self.root))
        with patch('server.http.evidence_alias',side_effect=lambda url:evidence_alias(url,self.root,'cutover')):
            with ThreadingHTTPServer(('127.0.0.1',0),factory) as server:
                thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
                try:
                    base='http://127.0.0.1:'+str(server.server_port)
                    with urllib.request.urlopen(base+'/docs/qa-image.png') as r:self.assertEqual(r.read(),b'isolated QA fixture')
                    with urllib.request.urlopen(urllib.request.Request(base+'/docs/qa-image.png',method='HEAD')) as r:self.assertEqual(r.headers['Content-Length'],str(len(b'isolated QA fixture')));self.assertEqual(r.read(),b'')
                    for url in ['/docs/producer-review.json','/production/state/producer-review.json','/docs/%2e%2e/production/state/producer-review.json']:
                        with self.assertRaises(urllib.error.HTTPError) as e:urllib.request.urlopen(base+url)
                        self.assertEqual(e.exception.code,404)
                finally:server.shutdown();thread.join()
if __name__=='__main__':unittest.main()
