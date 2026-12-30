"""Metadata-only queue tests; no files, subprocesses, inference or GUI."""
import importlib.util
from pathlib import Path
import unittest
import tempfile
import threading
from copy import deepcopy

p = Path(__file__).resolve().parents[1] / "tools/producer-prepared-queue.py"
spec = importlib.util.spec_from_file_location("queue", p)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class QueueTest(unittest.TestCase):
 def setUp(self):
    self.live = {"state":"finished","verified":True,"activeIds":[],"task":"OLD","checked":m.now()}
    self.entry = {"mode":"dispatch_free","taskId":"ARR-PLAY-01","runId":"ARR-PLAY-QA", "title":"Focused QA","model":"opencode/nemotron-3.5-lightning-free","brief":"docs/ARR.md","approved":True,"approvedAt":"2026-12-27T19:00:00Z","approvedBy":"Мика","independent":True,"scope":"read_only_functional","requires":[]}
    self.road = {"blocks":[{"tasks":[{"id":"ARR-PLAY-01","priority":"P0","status":"rejected","deps":["ART"]},{"id":"ART","priority":"P0","status":"technical","producerCheck":{"status":"technical","checkedAt":"2026-12-27T19:00:00Z","tests":"PASS","reviewer":"Мика"}}]}],"deadline30":{"queue":[self.entry]}}
 def result(self,live=None,exists=False,brief=True,dec=None):
    return m.select_next(self.road,dec or {},live if live is not None else self.live,lambda _:brief,lambda _:exists)
 def test_one_approved_independent(self):
    self.assertEqual(self.result()["next"]["runId"],"ARR-PLAY-QA")
 def test_no_approval_no_dispatch(self):
    self.entry["approved"]=False
    self.assertIsNone(self.result()["next"])
 def test_active_and_unknown_guard(self):
    for live in ({"state":"active","verified":True,"activeIds":["not-us"]},{"state":"finished","verified":False,"activeIds":[]},{"state":"finished","verified":True},{}):
        with self.subTest(live=live):self.assertIsNone(self.result(live=live)["next"])
 def test_stale_terminal_does_not_prove_idle_slot(self):
    self.assertIsNone(self.result(live={**self.live,"checked":"2020-01-01T00:00:00Z"})["next"])
    self.assertIsNone(self.result(live={k:v for k,v in self.live.items() if k!="checked"})["next"])
 def test_explicit_producer_archive_is_attempt_only_and_never_dispatches(self):
    for outcome in ("completed","failed","interrupted"):
        self.entry["producerDisposition"]={"outcome":outcome,"reviewedAt":m.now(),"reviewedBy":"Мика","result":"Checked actual recorded result; owner task still open"}
        result=self.result(exists=True)
        self.assertEqual(result["entries"][0]["phase"],"archived_"+outcome)
        self.assertIsNone(result["next"])
        self.assertIsNone(self.result(exists=False)["next"])
        self.assertEqual(self.road["blocks"][0]["tasks"][0]["status"],"rejected")
    live={"state":"active","task":"ARR-PLAY-QA","verified":True,"activeIds":["active"],"checked":m.now()}
    self.assertEqual(self.result(live=live,exists=True)["entries"][0]["phase"],"working")
    self.entry["producerDisposition"]["reviewedBy"]="unknown"
    self.assertEqual(self.result(exists=True)["entries"][0]["phase"],"producer_review")
 def test_no_duplicates(self):
    self.assertIsNone(self.result(exists=True)["next"])
    self.assertEqual(self.result(exists=True)["entries"][0]["phase"],"producer_review")
 def test_concurrent_lock_only_one_winner(self):
    with tempfile.TemporaryDirectory() as directory:
        path=Path(directory)/"runner.lock";barrier=threading.Barrier(2);results=[]
        def worker(i):
            barrier.wait()
            results.append(m.acquire_lock(path,{"pid":i}))
        threads=[threading.Thread(target=worker,args=(i,)) for i in range(2)]
        for x in threads:x.start()
        for x in threads:x.join()
        self.assertEqual(sum(results),1)
 def test_stale_worker_never_revives_or_retries(self):
    live={"state":"active","task":"ARR-PLAY-QA","verified":True,"activeIds":["old"],"checked":"2020-01-01T00:00:00Z"}
    result=self.result(live=live,exists=True)
    self.assertEqual(result["entries"][0]["phase"],"unverified")
    self.assertIsNone(result["next"])
 def test_crash_without_terminal_is_fail_closed(self):
    live={"state":"starting","task":"ARR-PLAY-QA","verified":False,"activeIds":[]}
    self.assertIsNone(self.result(live=live)["next"])
 def test_free_and_brief_guard(self):
    self.entry["model"]="paid/model"
    self.assertIsNone(self.result()["next"])
    self.entry["model"]="opencode/nemotron-3.5-lightning-free"
    self.assertIsNone(self.result(brief=False)["next"])
 def test_requires_producer_verified_not_technical(self):
    self.entry["requires"]=[{"id":"ART","kind":"producer_verified"}]
    self.assertIsNone(self.result()["next"])
    self.road["blocks"][0]["tasks"][1]["producerCheck"]["status"]="technical_pass"
    self.assertIsNotNone(self.result()["next"])
 def test_later_owner_acceptance_keeps_verified_proof(self):
    self.entry["requires"]=[{"id":"ART","kind":"producer_verified"}]
    self.road["blocks"][0]["tasks"][1]["producerCheck"]["status"]="technical_pass"
    self.assertIsNotNone(self.result(dec={"ART":{"verdict":"accepted","at":"2026-12-27T20:01:00Z"}})["next"])
    self.assertIsNone(self.result(dec={"ART":{"verdict":"rejected","at":"2026-12-27T20:01:00Z"}})["next"])
 def test_owner_acceptance_not_producer(self):
    self.entry["requires"]=[{"id":"ART","kind":"owner_accepted"}]
    self.assertIsNone(self.result()["next"])
    self.assertIsNotNone(self.result(dec={"ART":{"verdict":"accepted"}})["next"])
 def test_closed_and_one_next(self):
    self.assertIsNone(self.result(dec={"ARR-PLAY-01":{"verdict":"accepted"}})["next"])
    second=deepcopy(self.entry);second["runId"]="SECOND-READY";self.road["deadline30"]["queue"].append(second)
    self.assertEqual(self.result()["next"]["runId"],"ARR-PLAY-QA")
if __name__=="__main__":
 unittest.main()
