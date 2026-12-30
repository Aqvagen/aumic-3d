import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from qa_ancients_route import exact_ancients_seat_url
from qa_receipt_paths import artifact_phases
URL='http://127.0.0.1:8000/?play=1&demo=1&dev=1&room=loc_main&qaLook=ancients'
class AncientsRoute(unittest.TestCase):
    def test_literal_local_demo_only(self):
        self.assertTrue(exact_ancients_seat_url(URL))
        for url in (URL.replace('127.0.0.1','localhost'),URL.replace('8000','8799'),URL.replace('dev=1','dev=0'),URL.replace('room=loc_main','room=loc_arena_ares'),URL+'&qaSeatApproach=1',URL+'&dev=1',URL+'#other',URL.replace('qaLook=ancients','qaLook=other'),URL.replace('http:','https:')):
            self.assertFalse(exact_ancients_seat_url(url),url)
    def test_exact_phase_family(self):
        self.assertEqual(artifact_phases(['--trusted-arrival-seat'],URL),['ready','walk','stood'])
        self.assertEqual(artifact_phases(['--trusted-arrival-seat'],URL.replace('&dev=1&','&').replace('&qaLook=ancients','')),[])
        self.assertEqual(artifact_phases([],URL),[])
        self.assertEqual(artifact_phases(['--trusted-arrival-seat'],URL+'&qaSeatApproach=1'),[])
if __name__=='__main__':unittest.main()
