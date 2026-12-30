import unittest,tempfile,json,datetime as dt,runpy
from pathlib import Path
m=runpy.run_path(str(Path(__file__).resolve().parents[1]/'tools/producer_opencode_signal.py'))
class SignalTest(unittest.TestCase):
 def test_exact_session_and_actual_signal_only(self):
  now=dt.datetime.now(dt.timezone.utc)
  stamp=lambda delta:(now-dt.timedelta(seconds=delta)).isoformat()
  millis=lambda delta:(now-dt.timedelta(seconds=delta)).timestamp()*1000
  with tempfile.TemporaryDirectory() as tmp:
   docs=Path(tmp); log=docs/'producer-opencode-example.jsonl'
   live={'verified':True,'state':'active','sessionId':'s1','activeIds':['s1'],'started':stamp(1000),'checked':stamp(0),'logFile':log.name}
   def run(rows):
    log.write_text(''.join(json.dumps(r)+'\n' for r in rows),encoding='utf8');return m['enrich_native_signal'](live,docs)
   event=lambda t,s,age:{'type':t,'sessionID':s,'timestamp':millis(age),'part':{'secret':'never projected'}}
   x=run([event('tool_use','s1',500),event('tool_use','wrong',1)]);self.assertEqual(m['native_phase'](x,now),'waiting');self.assertEqual(set(x['progress']),{'sessionId','kind','at'})
   x=run([event('tool_use','s1',10)]);self.assertEqual(m['native_phase'](x,now),'working')
   for t,phase in [('step_start','waiting'),('retry','waiting'),('question','waiting_input')]:
    x=run([event('tool_use','s1',20),event(t,'s1',10)]);self.assertEqual(m['native_phase'](x,now),phase)
   self.assertNotIn('progress',run([event('tool_use','s1',1001),event('tool_use','wrong',0)]))
   self.assertNotIn('progress',m['enrich_native_signal'](dict(live,logFile='../'+log.name),docs))
   self.assertNotIn('progress',m['enrich_native_signal'](dict(live,state='finished'),docs))
 def test_attempt_specific_signal_uses_returned_alias_not_old_log(self):
  now=dt.datetime.now(dt.timezone.utc)
  with tempfile.TemporaryDirectory() as tmp:
   docs=Path(tmp);old=docs/'producer-opencode-example.jsonl';attempt=docs/'producer-opencode-example-attempt02.jsonl'
   old.write_text(json.dumps({'type':'text','sessionID':'s1','timestamp':(now-dt.timedelta(seconds=5)).timestamp()*1000})+'\n',encoding='utf8')
   attempt.write_text(json.dumps({'type':'tool_use','sessionID':'s2','timestamp':(now-dt.timedelta(seconds=1)).timestamp()*1000})+'\n',encoding='utf8')
   seen=[]
   def receipt_path(alias):
    seen.append(alias);return docs/Path(alias).name
   live={'verified':True,'state':'active','sessionId':'s2','activeIds':['s2'],'started':(now-dt.timedelta(seconds=100)).isoformat(),'logFile':attempt.name}
   result=m['enrich_native_signal'](live,docs,receipt_path)
   self.assertEqual(seen,['docs/'+attempt.name])
   self.assertEqual(result['progress']['sessionId'],'s2')
   self.assertEqual(result['progress']['kind'],'tool_use')
   self.assertNotIn('progress',m['enrich_native_signal'](dict(live,logFile=old.name),docs,receipt_path))
if __name__=='__main__':unittest.main()
