import runpy
import unittest
from pathlib import Path
merge = runpy.run_path(str(Path(__file__).resolve().parents[1]/"tools"/"producer_review_merge.py"))["merge_decisions"]
class TestReviewMerge(unittest.TestCase):
    def test_promoted_latest_current_beats_history(self):
        current={"SKILLBAR-01":{"verdict":"rejected","at":"2026-12-28T07:11:02+00:00","reason":"current"}}
        history={"SKILLBAR-01":{"verdict":"rejected","at":"2026-12-27T06:02:29+00:00","reason":"old"}}
        self.assertEqual(merge(current, history), current)
        self.assertEqual(history["SKILLBAR-01"]["reason"],"old")
    def test_newer_historical_and_timezone(self):
        current={"x":{"verdict":"rejected","at":"2026-12-28T07:00:00Z"}}
        history={"x":{"verdict":"accepted","at":"2026-12-28T10:01:00+03:00"},"y":{"verdict":"accepted","at":"2026-12-27T01:00:00Z"}}
        self.assertEqual(merge(current,history),history)
    def test_equal_current_wins_and_invalid_never_overrides_valid(self):
        current={"x":{"verdict":"pending","at":"2026-12-28T07:00:00Z"}}
        history={"x":{"verdict":"accepted","at":"2026-12-28T10:00:00+03:00"}}
        self.assertEqual(merge(current,history),current)
        history["x"]["at"]="unknown"
        self.assertEqual(merge(current,history),current)
