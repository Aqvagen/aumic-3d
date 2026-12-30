import copy,datetime as dt,json,sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"tools"))
from producer_astra_native import signal_for,project_astra,FRESH_SECONDS

THREAD="01a2b631-c1af-7661-9413-5b282997daf4"
TURN="01a2bcc5-6704-7703-87fb-3c78e23d790f"
OTHER="01a2bccc-1234-7721-8123-0123456789ab"
START="2026-12-28T13:09:43.447Z"
T=dt.datetime.fromisoformat(START.replace("Z","+00:00")).timestamp()
def entry(kind,at=START,turn=TURN):
 return {"timestamp":at,"type":"event_msg","payload":{"type":kind,"turn_id":turn,"secret":"must never appear in signal"}}
def snapshot():
 return {"agents":[{"name":"Астра","task":"D3-MATERIAL","threadId":THREAD,"turnId":TURN,"state":"working","stepPhase":"started","statusUpdated":"2026-12-27T22:44:09Z"}]}

class NativeAstraTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.path=Path(self.tmp.name)/"rollout.jsonl"
  self.write(entry("task_started"))
 def tearDown(self):self.tmp.cleanup()
 def write(self,*rows):
  with self.path.open("a",encoding="utf8") as f:
   for r in rows:f.write(json.dumps(r)+chr(10))
 def signal(self,now=T+5):return signal_for(self.path,THREAD,TURN,"D3-MATERIAL",now)
 def test_verified_exact_task_and_start(self):
  self.write(entry("item_completed","2026-12-28T13:09:45Z"))
  s=self.signal();self.assertTrue(s["verified"]);self.assertEqual(s["turnId"],TURN)
  self.assertEqual(s["startedAt"],START);self.assertEqual(s["taskId"],"D3-MATERIAL")
  self.assertNotIn("secret",json.dumps(s))
  a=project_astra(snapshot(),s)["agents"][0]
  self.assertEqual(a["state"],"working");self.assertEqual(a["stepStartedAt"],START)
  self.assertEqual(a["statusUpdated"],"2026-12-28T13:09:45Z")
 def test_stale_fails_closed(self):
  s=self.signal(T+FRESH_SECONDS+1);self.assertFalse(s["verified"])
  self.assertEqual(s["state"],"unknown")
  self.assertEqual(project_astra(snapshot(),s)["agents"][0]["state"],"blocked")
 def test_terminal_stops_busy(self):
  self.assertTrue(self.signal()["verified"])
  self.write(entry("task_complete","2026-12-28T13:09:46Z"))
  s=self.signal();self.assertFalse(s["verified"]);self.assertEqual(s["state"],"completed")
  a=project_astra(snapshot(),s)["agents"][0];self.assertEqual(a["state"],"idle");self.assertEqual(a["stepPhase"],"finished")
 def test_newer_turn_is_not_old_task(self):
  self.assertTrue(self.signal()["verified"])
  self.write(entry("task_started","2026-12-28T13:09:47Z",OTHER))
  s=self.signal();self.assertEqual(s["state"],"unassigned");self.assertIsNone(s["taskId"])
  self.assertEqual(project_astra(snapshot(),s)["agents"][0]["state"],"blocked")
 def write_large_payload(self,finish=True):
  with self.path.open("ab") as f:
   f.write(b'{"timestamp":"2026-12-28T13:09:44Z","ordinal":120,"type":"response_item","payload":{"type":"custom_tool_call_output","data":"')
   chunk=b'x'*65536
   for _ in range(145):f.write(chunk)
   if finish:f.write(b'"}}\n')
 def test_large_gap_preserves_exact_lifecycle_incremental_and_cold(self):
  self.assertTrue(self.signal()["verified"])
  self.write_large_payload()
  self.write(entry("item_completed","2026-12-28T13:09:45Z"))
  s=self.signal();self.assertTrue(s["verified"]);self.assertEqual(s["startedAt"],START)
  cold=self.path.with_name("cold.jsonl")
  import shutil
  shutil.copyfile(self.path,cold)
  x=signal_for(cold,THREAD,TURN,"D3-MATERIAL",T+5)
  self.assertTrue(x["verified"]);self.assertEqual(x["startedAt"],START)
  self.write(entry("task_complete","2026-12-28T13:09:46Z"))
  self.assertEqual(self.signal()["state"],"completed")
 def test_oversized_partial_event_then_new_turn_never_reuses_old_assignment(self):
  self.assertTrue(self.signal()["verified"])
  self.write_large_payload(finish=False)
  s=self.signal(T+FRESH_SECONDS+1);self.assertEqual(s["state"],"unknown")
  with self.path.open("ab") as f:f.write(b'"}}\n')
  self.write(entry("task_started","2026-12-28T13:09:47Z",OTHER))
  s=self.signal();self.assertEqual(s["state"],"unassigned");self.assertIsNone(s["taskId"])
 def test_oversized_lifecycle_fails_closed_instead_of_claiming_previous_turn(self):
  self.assertTrue(self.signal()["verified"])
  huge=entry("task_started","2026-12-28T13:09:44Z",OTHER);huge["payload"]["extra"]="x"*65536
  self.write(huge,entry("item_completed","2026-12-28T13:09:45Z"))
  s=self.signal();self.assertEqual(s["state"],"unknown");self.assertFalse(s["verified"])
 def test_wrong_thread_cannot_be_projected(self):
  s={**self.signal(),"threadId":OTHER}
  self.assertEqual(project_astra(snapshot(),s)["agents"][0]["state"],"blocked")
