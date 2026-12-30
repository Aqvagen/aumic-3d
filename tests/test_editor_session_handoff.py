import importlib.util, os, unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from server import auth, local_editor_session as session
from server.http import Handler

ROOT=Path(__file__).resolve().parents[1]
SYNTHETIC="fixture-token-aaaaaaaaaaaaaaaa"
def record(**kwargs):
    return dict(version=1,project=str(ROOT),host="127.0.0.1",port=8000,pid=123,created=50.0,token=SYNTHETIC,**kwargs)
class Proc:
    def create_time(self):return 50.0
    def cwd(self):return str(ROOT)
    def cmdline(self):return ["python","-B","serve.py","8000"]
    def net_connections(self,kind):return [SimpleNamespace(status="LISTEN",laddr=SimpleNamespace(ip="127.0.0.1",port=8000))]

class TestSession(unittest.TestCase):
    def test_verified_current_listener(self):
        r=record();self.assertEqual(session.verified_record(r,ROOT,8000,lambda _:Proc(),lambda t:t==SYNTHETIC),r)
    def test_reject_stale_wrong_listener_project_or_token(self):
        for change in [dict(created=45),dict(port=8001),dict(host="0.0.0.0"),dict(project=str(ROOT.parent)),dict(token="stale")]:
            with self.subTest(change=tuple(change)):
                self.assertIsNone(session.verified_record({**record(),**change},ROOT,8000,lambda _:Proc(),lambda t:True))
        class Wrong(Proc):
            def cmdline(self):return ["python","serve.py","8000","--lan"]
        self.assertIsNone(session.verified_record(record(),ROOT,8000,lambda _:Wrong(),lambda t:True))
        self.assertIsNone(session.verified_record(record(),ROOT,8000,lambda _:Proc(),lambda t:False))
    def test_no_lan_publication(self):
        self.assertIsNone(session.publish(ROOT,"0.0.0.0",8000,SYNTHETIC))
    def test_private_path_outside_project(self):
        p=session.private_path(ROOT,8000)
        self.assertFalse(p.is_relative_to(ROOT))
        self.assertFalse(p.is_relative_to(ROOT.parent/"r7-producer-lab"))
    def test_probe_requires_token_and_loopback(self):
        old=auth.TOKEN
        try:
            auth.set_token(SYNTHETIC)
            for client,bound,token,expected in [("127.0.0.1","127.0.0.1",SYNTHETIC,200),("127.0.0.1","127.0.0.1","wrong",403),("127.0.0.1","0.0.0.0",SYNTHETIC,403),("192.0.2.1","127.0.0.1",SYNTHETIC,403)]:
                out=[]
                h=SimpleNamespace(path=session.PROBE,client_address=(client,1234),server=SimpleNamespace(server_address=(bound,8000)),headers={"Host":"127.0.0.1:8000","X-Aumic-Token":token},_json=lambda *v:out.append(v))
                Handler.do_GET(h);self.assertEqual(out,[(expected,{"ok":expected==200})])
        finally:auth.set_token(old)
    def test_token_query_redacted(self):
        h=SimpleNamespace(address_string=lambda:"127.0.0.1")
        with patch("server.http.log") as log:
            Handler.log_message(h,"%s",f"GET /tools/level-editor.html?token={SYNTHETIC}&foo=1 HTTP/1.1")
            message=log.call_args.args[0]
            self.assertNotIn(SYNTHETIC,message)
            self.assertIn("token=[redacted]&foo=1",message)
    def test_center_direct_session_without_management(self):
        path=ROOT.parent/"r7-producer-lab/frontier-planner/platform_runtime.py"
        spec=importlib.util.spec_from_file_location("test_token_runtime",path);runtime=importlib.util.module_from_spec(spec);spec.loader.exec_module(runtime)
        class Connection:
            def __init__(self,*a,**k):pass
            def request(self,*a,**k):pass
            def getresponse(self):return SimpleNamespace(status=200,read=lambda *a:b"AU-MIC src/ui2")
            def close(self):pass
        with patch.object(runtime.http.client,"HTTPConnection",Connection),patch.object(runtime.editor_session,"read_verified",return_value=record()):
            result=runtime.editors();status=result["server"]
            self.assertTrue(status["editorTokenAvailable"]);self.assertFalse(status["managed"]);self.assertEqual(status["pid"],123)
            self.assertNotIn("token",status)
            write=[e for e in result["editors"] if e["write"]]
            self.assertEqual(len(write),2);self.assertTrue(all(e["canWrite"] and "?token=" in e["url"] for e in write))
            self.assertTrue(all("?token=" not in e["url"] for e in result["editors"] if not e["write"]))
        with patch.object(runtime.http.client,"HTTPConnection",Connection),patch.object(runtime.editor_session,"read_verified",return_value=None):
            self.assertFalse(runtime.game_status()["editorTokenAvailable"])
if __name__=="__main__":unittest.main()
