"""Focused fixtures for player release staging; no real assets, no network/GPU."""
import importlib.util
import io
import json
import os
import stat
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch


def load_mod():
    spec = importlib.util.spec_from_file_location(
        'stage_release', Path(__file__).resolve().parents[1] / 'tools' / 'demo-stage-release.py')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


mod = load_mod()


def make_preflight(ok=True):
    class FakePreflight:
        def __init__(self, root, itch=False, runtime_roots=False, data_only=False):
            self.root = Path(root)
        def run(self):
            return {'ok': ok, 'root': str(self.root), 'errors': [] if ok else [{'source': '.', 'message': 'fake preflight fail'}],
                    'warnings': [], 'inventory_complete': True}
    return type('M', (), {'Preflight': FakePreflight})


class StageReleaseTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / 'srcroot'
        self.root.mkdir()
        self.outside = Path(self.tmp.name) / 'outside'
        self.outside.mkdir()

    def put(self, base, name, content=b'x'):
        p = Path(base) / name
        p.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(content, str):
            p.write_text(content, encoding='utf-8')
        else:
            p.write_bytes(content)
        return p

    def make_source(self, with_exclusions=True):
        self.put(self.root, 'index.html', '<html></html>')
        self.put(self.root, 'src/main.js', 'console.log(1)')
        self.put(self.root, 'vendor/three.js', 'export{}')
        self.put(self.root, 'assets/data/a.json', '{}')
        self.put(self.root, 'assets/models/keep.glb', b'glb')
        # files that should be excluded by manifest
        self.put(self.root, 'assets/models/characters/soltrans/soltrans_source.glb', b'SOURCE')
        self.put(self.root, 'assets/r7gate.blend', b'BLEND1')
        self.put(self.root, 'assets/r7room.blend', b'BLEND2')
        self.put(self.root, 'assets/r7slice.blend', b'B3')
        excl = self.root / 'docs' / 'DEMO-PLAYER-EXCLUSIONS-PROPOSED.json'
        manifest = {
            'schema': 'r7-player-staging-exclusions-v1',
            'exclude': [
                {'path': 'assets/models/characters/soltrans/soltrans_source.glb', 'bytes': 6, 'reason': 'source'},
                {'path': 'assets/r7gate.blend', 'bytes': 6, 'reason': 'blend'},
                {'path': 'assets/r7room.blend', 'bytes': 6, 'reason': 'blend'},
                {'path': 'assets/r7slice.blend', 'bytes': 2, 'reason': 'blend'},
            ]
        }
        self.put(self.root, 'docs/DEMO-PLAYER-EXCLUSIONS-PROPOSED.json', json.dumps(manifest))
        # dev/private stuff that must not be staged
        self.put(self.root, 'docs/secret.md', 'nope')
        self.put(self.root, 'tools/tool.py', 'nope')
        self.put(self.root, '.git/config', 'nope')
        self.put(self.root, 'server/s.py', 'nope')
        return excl

    def test_dry_run_plan_excludes_and_counts_only_runtime_roots(self):
        excl = self.make_source()
        plan = mod.plan_stage(self.root, excl)
        self.assertTrue(plan['ok'], plan['errors'])
        paths = [f['path'] for f in plan['planned_files']]
        self.assertEqual(paths, sorted(paths, key=str.casefold))
        self.assertIn('index.html', paths)
        self.assertIn('src/main.js', paths)
        self.assertIn('vendor/three.js', paths)
        self.assertIn('assets/data/a.json', paths)
        self.assertIn('assets/models/keep.glb', paths)
        # excluded
        self.assertNotIn('assets/models/characters/soltrans/soltrans_source.glb', paths)
        self.assertNotIn('assets/r7gate.blend', paths)
        self.assertNotIn('assets/r7room.blend', paths)
        self.assertNotIn('assets/r7slice.blend', paths)
        # no dev/private
        self.assertFalse(any(p.startswith('docs/') for p in paths))
        self.assertFalse(any(p.startswith('tools/') for p in paths))
        self.assertFalse(any(p.startswith('.git/') for p in paths))
        self.assertFalse(any(p.startswith('server/') for p in paths))
        self.assertEqual(plan['planned_file_count'], len(paths))
        self.assertEqual(plan['planned_total_bytes'], sum(f['bytes'] for f in plan['planned_files']))
        self.assertEqual(len(plan['expected_exclusions_found']), 4)
        self.assertTrue(all(e['declared_bytes_match'] for e in plan['expected_exclusions_found']))
        # dry-run: no destination/manifest created
        self.assertFalse((self.outside / 'staged').exists())

    def test_runtime_noah_and_shared_clips_retained_qa_payload_not_staged(self):
        excl=self.make_source()
        active='assets/models/characters/noah_industrial/noah_industrial_rig_v2.glb'
        shared='assets/models/GG_CLIPS_ONLY.glb'
        fallback='assets/models/GG_FULL_ANIM.glb'
        qa='assets/models/characters/noah_cloud_candidate/mesh-qa.json'
        for path in (active,shared,fallback):self.put(self.root,path,b'glTF')
        self.put(self.root,'tools/qa-models/noah_industrial/noah_industrial_rig_v2.glb',b'QA')
        self.put(self.root,qa,b'{}')
        plan=mod.plan_stage(self.root,excl)
        self.assertFalse(plan['ok'])
        self.assertIn(qa,[e['source'] for e in plan['errors']])
        manifest=json.loads(excl.read_text(encoding='utf8'))
        manifest['exclude'].append({'path':qa,'bytes':2,'reason':'development report'})
        excl.write_text(json.dumps(manifest),encoding='utf8')
        plan=mod.plan_stage(self.root,excl);self.assertTrue(plan['ok'],plan['errors'])
        paths={e['path'] for e in plan['planned_files']}
        self.assertTrue({active,shared,fallback}.issubset(paths))
        self.assertNotIn(qa,paths);self.assertFalse(any('qa-models/' in p for p in paths))
        self.assertTrue((self.root/qa).is_file())
        self.put(self.root,'assets/models/qa-models/accidental.glb',b'QA')
        plan=mod.plan_stage(self.root,excl)
        self.assertFalse(plan['ok']);self.assertIn('assets/models/qa-models',[e['source'] for e in plan['errors']])
        self.assertFalse(any('qa-models/' in p['path'] for p in plan['planned_files']))

    def test_unexpected_private_source_file_inside_runtime_tree_errors(self):
        excl = self.make_source()
        self.put(self.root, 'assets/leak.blend', b'BAD')
        self.put(self.root, 'src/.env', 'SECRET')
        plan = mod.plan_stage(self.root, excl)
        self.assertFalse(plan['ok'])
        msgs = '\n'.join(e['message'] for e in plan['errors'])
        self.assertIn('assets/leak.blend', '\n'.join(e['source'] for e in plan['errors']))
        self.assertIn('forbidden', msgs.lower())

    def test_exclusion_path_traversal_rejected(self):
        self.make_source()
        bad = self.root / 'docs' / 'bad.json'
        self.put(self.root, 'docs/bad.json', json.dumps({'exclude': [{'path': '../secrets.txt', 'bytes': 1}]}))
        with self.assertRaises(ValueError):
            mod.plan_stage(self.root, bad)

    def test_exclusion_outside_approved_runtime_rejected(self):
        self.make_source()
        bad = self.root / 'docs' / 'bad2.json'
        self.put(self.root, 'docs/bad2.json', json.dumps({'exclude': [{'path': 'docs/secret.md', 'bytes': 1}]}))
        with self.assertRaises(ValueError):
            mod.plan_stage(self.root, bad)

    def test_case_collision_detected(self):
        excl = self.make_source()
        # Can't create real case-colliding files on Windows NTFS reliably;
        # mock scandir to simulate collision inside assets/data.
        real_scandir = os.scandir

        class _ListDir:
            def __init__(self, entries): self._entries = entries
            def __iter__(self): return iter(self._entries)
            def __enter__(self): return self
            def __exit__(self, *a): return False

        def fake_scandir(path):
            p = str(path).replace('\\', '/')
            with real_scandir(path) as it:
                entries = list(it)
            if p.endswith('/assets/data'):
                real_a = Path(path) / 'a.json'
                class Fake:
                    name = 'A.json'
                    path = str(real_a)
                    def is_symlink(self): return False
                    def stat(self, follow_symlinks=False):
                        return os.stat(real_a)
                entries.append(Fake())
            return _ListDir(entries)

        with patch.object(mod.os, 'scandir', side_effect=fake_scandir):
            plan = mod.plan_stage(self.root, excl)
        self.assertFalse(plan['ok'])
        self.assertIn('Case-colliding', '\n'.join(e['message'] for e in plan['errors']))

    def test_declared_exclusion_missing_is_error(self):
        self.make_source()
        excl = self.root / 'docs' / 'DEMO-PLAYER-EXCLUSIONS-PROPOSED.json'
        manifest = json.loads(excl.read_text(encoding='utf-8'))
        manifest['exclude'].append({'path': 'assets/nope.blend', 'bytes': 1, 'reason': 'x'})
        excl.write_text(json.dumps(manifest), encoding='utf-8')
        plan = mod.plan_stage(self.root, excl)
        self.assertFalse(plan['ok'])
        self.assertTrue(any('not found' in e['message'].lower() for e in plan['errors']))

    def test_stage_copies_only_planned_content_writes_manifest_and_verifies_preflight(self):
        excl = self.make_source()
        plan = mod.plan_stage(self.root, excl)
        self.assertTrue(plan['ok'], plan['errors'])
        dest = self.outside / 'staged'
        manifest_path = self.outside / 'staged.stage-manifest.json'
        result = mod.stage(plan, dest, manifest_path, make_preflight(ok=True))
        self.assertTrue(result['ok'])
        self.assertTrue(dest.is_dir())
        self.assertTrue(manifest_path.is_file())
        # only planned files exist
        staged_files = sorted(str(p.relative_to(dest)).replace('\\', '/') for p in dest.rglob('*') if p.is_file())
        planned_paths = sorted(f['path'] for f in plan['planned_files'])
        self.assertEqual(staged_files, planned_paths)
        # excluded absent
        self.assertFalse((dest / 'assets/models/characters/soltrans/soltrans_source.glb').exists())
        self.assertFalse((dest / 'assets/r7gate.blend').exists())
        # dev dirs absent
        self.assertFalse((dest / 'docs').exists())
        self.assertFalse((dest / 'tools').exists())
        self.assertFalse((dest / '.git').exists())
        # manifest has exact bytes and digest policy
        mf = json.loads(manifest_path.read_text(encoding='utf-8'))
        self.assertEqual(mf['schema'], 'r7-player-stage-manifest-v1')
        self.assertEqual(mf['file_count'], len(planned_paths))
        self.assertEqual(mf['total_bytes'], sum(f['bytes'] for f in plan['planned_files']))
        self.assertEqual([f['path'] for f in mf['files']], planned_paths)
        self.assertIn('NOT COMPUTED', mf['working_tree_digest_policy'])
        self.assertIn('source_revision', mf)
        self.assertIn('head', mf['source_revision'])
        # preflight ran on staged dest
        self.assertEqual(result['preflight']['root'], str(dest.resolve()))

    def test_no_overwrite_destination_or_manifest(self):
        excl = self.make_source()
        plan = mod.plan_stage(self.root, excl)
        dest = self.outside / 'staged'
        manifest_path = self.outside / 'staged.stage-manifest.json'
        dest.mkdir()  # already exists
        with self.assertRaises(ValueError) as ctx:
            mod.stage(plan, dest, manifest_path, make_preflight(ok=True))
        self.assertIn('already exists', str(ctx.exception))
        # manifest exists case
        dest2 = self.outside / 'staged2'
        manifest_path2 = self.outside / 'staged2.stage-manifest.json'
        manifest_path2.write_text('{}', encoding='utf-8')
        with self.assertRaises(ValueError) as ctx:
            mod.stage(plan, dest2, manifest_path2, make_preflight(ok=True))
        self.assertIn('Manifest path already exists', str(ctx.exception))

    def test_refuses_destination_inside_source_or_source_inside_dest(self):
        excl = self.make_source()
        plan = mod.plan_stage(self.root, excl)
        inside = self.root / 'out'
        with self.assertRaises(ValueError):
            mod.stage(plan, inside, self.outside / 'm.json', make_preflight(ok=True))
        # source inside dest: dest is parent of source - but dest must not exist; harder to test directly.
        # Instead test _ensure_outside_source directly.
        with self.assertRaises(ValueError):
            mod._ensure_outside_source(self.root, self.root)
        parent = self.root.parent
        # dest == parent of source would mean source inside dest; only possible if dest exists check wasn't first.
        # _ensure_outside_source should catch it.
        with self.assertRaises(ValueError):
            mod._ensure_outside_source(self.root, parent)

    def test_cli_dry_run_does_not_copy(self):
        excl = self.make_source()
        out = io.StringIO()
        with redirect_stdout(out):
            code = mod.main(['--source', str(self.root), '--exclusions', str(excl)])
        self.assertEqual(code, 0)
        report = json.loads(out.getvalue())
        self.assertEqual(report['mode'], 'dry-run')
        self.assertTrue(report['ok'])
        # no staged output created
        self.assertEqual(list(self.outside.iterdir()), [])

    def test_cli_stage_refuses_when_plan_has_errors(self):
        excl = self.make_source()
        self.put(self.root, 'assets/leak.blend', b'BAD')
        out = io.StringIO()
        dest = self.outside / 'staged'
        with redirect_stdout(out):
            code = mod.main(['--source', str(self.root), '--exclusions', str(excl), '--stage', str(dest)])
        self.assertEqual(code, 1)
        report = json.loads(out.getvalue())
        self.assertFalse(report['ok'])
        self.assertFalse(dest.exists())

    def test_exclusion_size_mismatch_is_error(self):
        excl = self.make_source()
        manifest = json.loads(excl.read_text(encoding='utf-8'))
        manifest['exclude'][0]['bytes'] = 999
        excl.write_text(json.dumps(manifest), encoding='utf-8')
        plan = mod.plan_stage(self.root, excl)
        self.assertFalse(plan['ok'])
        self.assertTrue(any('size differs' in e['message'].lower() for e in plan['errors']))


class StageSymlinkTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / 'srcroot'
        self.root.mkdir()

    def put(self, name, content=b'x'):
        p = self.root / name
        p.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(content, str):
            p.write_text(content, encoding='utf-8')
        else:
            p.write_bytes(content)
        return p

    def test_symlink_not_followed(self):
        self.put('index.html', '<html></html>')
        self.put('src/main.js', 'ok')
        self.put('vendor/v.js', 'ok')
        self.put('assets/a.txt', 'ok')
        self.put('docs/DEMO-PLAYER-EXCLUSIONS-PROPOSED.json', json.dumps({'exclude': []}))
        target = self.root / 'assets' / 'real.txt'
        target.write_text('real', encoding='utf-8')
        link = self.root / 'assets' / 'link.txt'
        try:
            os.symlink(target, link)
        except (OSError, NotImplementedError) as e:
            self.skipTest(f'symlink not available: {e}')
        plan = mod.plan_stage(self.root, self.root / 'docs/DEMO-PLAYER-EXCLUSIONS-PROPOSED.json')
        self.assertFalse(plan['ok'])
        self.assertTrue(any('Symlink or reparse' in e['message'] for e in plan['errors']))


if __name__ == '__main__':
    unittest.main()
