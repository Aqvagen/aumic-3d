"""Focused fixtures for staged release preflight; no game assets or browser."""
import importlib.util
import tempfile
import json
import unittest
from pathlib import Path
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('preflight',Path(__file__).resolve().parents[1]/'tools/demo-static-preflight.py')
mod=importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

class TestStaticPreflight(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
    def put(self,name,content):
        p=self.root/name;p.parent.mkdir(parents=True,exist_ok=True)
        if isinstance(content,bytes): p.write_bytes(content)
        else: p.write_text(content,encoding='utf8')
    def run_report(self,itch=False): return mod.Preflight(self.root,itch).run()
    def problems(self,r): return '\n'.join(x['message'] for x in r['errors'])
    def test_real_entry_refs_case_and_binary(self):
        self.put('index.html','''<link rel="stylesheet" href="src/ui.css">
<script type="importmap">{"imports":{"three":"./vendor/three.js","three/addons/":"./vendor/addons/"}}</script>
<script type="module" src="./src/main.js"></script><img src="assets/model.png?x=1#part">''')
        self.put('src/ui.css','@import "sub.css"; .body{background:url(../assets/model.png)}')
        self.put('src/sub.css','@font-face{src:url("../assets/font.woff2")}')
        self.put('vendor/three.js','export const x=1;')
        self.put('vendor/addons/load.js','import {x} from "three"; export {x};')
        self.put('src/main.js','''import {x} from 'three/addons/load.js';
import './side.js'; import("./lazy.js");
const model=new URL("../assets/model.glb",import.meta.url);
fetch("assets/data.json"); // fetch("http://localhost:1234")
/* import "missing.js"; */''')
        self.put('src/side.js','')
        self.put('src/lazy.js','')
        self.put('assets/model.png',b'\xff\xd0\x00')
        self.put('assets/model.glb',b'glTF\xff')
        self.put('assets/font.woff2',b'\x00\xff')
        self.put('assets/data.json','{}')
        r=self.run_report(True)
        self.assertTrue(r['ok'],r)
        self.assertEqual(r['stats']['file_count'],12)
        self.assertEqual(r['reachable_text_files_scanned'],9)
        self.assertTrue(r['inventory_complete'])
        self.assertTrue(all(c['within_limit'] for c in r['itch_limits'].values()))
    def test_module_url_directory_base_requires_included_files(self):
        self.put('index.html','<script src="src/main.js"></script>')
        self.put('src/main.js','const base=new URL("../assets/map/",import.meta.url);')
        self.put('assets/map/module.json','{}')
        r=self.run_report()
        self.assertTrue(r['ok'],r['errors'])
        self.assertEqual(r['references_checked'],2)
        (self.root/'assets/map/module.json').unlink()
        r=self.run_report()
        self.assertIn('missing file/directory assets/map',self.problems(r))
    def test_module_url_directory_base_does_not_hide_missing_or_invalid_assets(self):
        self.put('index.html','<script src="src/main.js"></script>')
        self.put('assets/map/module.json','{}')
        self.put('assets/actual.glb',b'glTF')
        self.put('src/main.js', '''const missing=new URL("../assets/missing/",import.meta.url);
const outside=new URL("../../outside/",import.meta.url);
const file=new URL("../assets/actual.glb/",import.meta.url);
const noSlash=new URL("../assets/map",import.meta.url);
const missingAsset=new URL("../assets/map/missing.json",import.meta.url);
const wrongCase=new URL("../assets/Map/",import.meta.url);
fetch("assets/map/");''')
        r=self.run_report()
        self.assertFalse(r['ok'])
        self.assertEqual(len(r['errors']),7)
        for msg in ['missing file/directory assets/missing','escapes release root','missing file/directory assets/actual.glb','missing file/directory assets/map','missing file/directory assets/map/missing.json','case mismatch assets/Map','fetch literal: missing file/directory assets/map']:
            self.assertIn(msg,self.problems(r))
    def test_case_sensitive_on_windows_and_traversal(self):
        self.put('index.html','<script src="src/Main.js"></script><link href="src/ui.css">')
        self.put('src/Main.js','import "./Helper.js"; import "../..//outside.js";')
        self.put('src/helper.js','')
        self.put('src/ui.css','.a{background:url("../Assets/ICON.png")}')
        self.put('assets/icon.png',b'\xff')
        r=self.run_report()
        self.assertFalse(r['ok'])
        self.assertIn('case mismatch src/Helper.js',self.problems(r))
        self.assertIn('case mismatch Assets/ICON.png',self.problems(r))
        self.assertIn('escapes release root',self.problems(r))
    def test_literal_loopback_and_backend_warning(self):
        self.put('index.html','<script src="game.js"></script>')
        self.put('game.js','''const endpoint="ws://[::1]:1234/ws"; const optional="/__ws";
fetch("http://127.0.0.2:8000/test"); new WebSocket(url); fetch(variable);''')
        r=self.run_report()
        self.assertFalse(r['ok']);self.assertIn('loopback',self.problems(r))
        warnings=' '.join(x['message'] for x in r['warnings'])
        self.assertIn('Backend route',warnings);self.assertIn('WebSocket',warnings);self.assertIn('Computed fetch',warnings)
    def test_reject_bad_root_and_service_folders(self):
        self.put('Index.html','')
        self.put('server/config.py','not allowed');self.put('docs/internal.md','not allowed')
        self.put('.env','private')
        r=self.run_report(True)
        self.assertFalse(r['ok']);self.assertFalse(r['inventory_complete'])
        self.assertIn('exact-case index.html',self.problems(r))
        self.assertEqual(sum('Development/service directory' in e['message'] for e in r['errors']),2)
        self.assertTrue(any(e['source']=='.env' for e in r['errors']))
        self.assertIsNone(r['itch_limits']['file_count']['within_limit'])
    def test_limits_decimal_and_optional(self):
        self.put('index.html','<p>hey</p>');self.put('large.bin',b'x'*20)
        with patch.dict(mod.LIMITS,{'file_count':1,'total_bytes':15,'max_file_bytes':15}):
            report=self.run_report()
            self.assertTrue(report['ok'])
            self.assertEqual(len(report['warnings']),3)
            strict=self.run_report(True)
            self.assertFalse(strict['ok'])
            self.assertEqual(len(strict['errors']),3)
    def test_missing_bare_import_and_absolute(self):
        self.put('index.html','<script src="game.js"></script><img src="/assets/test.png">')
        self.put('game.js','export * from "unknown"; import "./not-shipped.js";')
        r=self.run_report()
        self.assertFalse(r['ok'])
        self.assertIn('Unmapped bare JS import',self.problems(r))
        self.assertIn('missing file/directory not-shipped.js',self.problems(r))
        self.assertIn('root absolute path',self.problems(r))
    def test_percent_encoded_url_and_localhost_comment(self):
        self.put('index.html','<img src="assets/a%20b.png"><script src="a.js"></script>')
        self.put('assets/a b.png',b'\xff')
        self.put('a.js','/* http://localhost:8000/ */\n// ws://127.0.0.1\nconst x=1;')
        self.assertTrue(self.run_report()['ok'])

    def r7_fixture(self):
        self.put('index.html','<html></html>')
        self.put('assets/data/world/modules.json',json.dumps({'modules':[{'id':'arrival'}]}))
        room={'objects':[{'type':'glb','url':'assets/models/prop.glb'},
                         {'type':'terminal','model':'assets/models/prop.glb'},
                         {'type':'terminal','look':{'type':'glb','url':'assets/models/prop.glb'}}],
              'npcs':[{'model':{'url':'assets/models/npc.fbx'}}],
              'enemies':[{'model':'assets/props-code/boss.js?ignore=true'},{'model':'assets/models/npc.fbx'}],
              'narrative':{'type':'glb','url':'fake narration not a path'}}
        self.put('assets/data/world/arrival.json',json.dumps({'rooms':[room]}))
        self.put('assets/data/props-library.json',json.dumps({'prop':{'source':{'type':'glb','url':'assets/models/prop.glb'}}}))
        self.put('assets/data/textures.json',json.dumps({'fabrics':{'floor':{'surface':{'image':'deck.webp','deck':{'arrival':{'bake':'bake.png'}}}},
            'wall':{'surface':{'image':'wall.webp'}},'pbr':{'steel':{}}}}))
        self.put('src/data.js','''const NPC=(id,name,extra={})=>({id,name,model:{url:'assets/models/npc.fbx',texture:'assets/models/body.png'},anims:{idle:'assets/models/npc.fbx#idle'},...extra});
const droidAnims=url=>({idle:url+'#idle'});
export const CHARACTERS={one:{model:{url:'assets/models/npc.fbx'},weapon:'assets/models/prop.glb',anims:droidAnims('assets/models/npc.fbx')},
two:NPC('two','ignore assets/models/NOT-REAL.glb',{anims:{run:'assets/models/npc.fbx#run'}})};
CHARACTERS.extra={...CHARACTERS.one,clipLibrary:'assets/models/prop.glb'};
export const LOOKS={suit:{model:{url:'assets/models/prop.glb'},anims:{idle:'assets/models/prop.glb#idle'}}};
const unrelated='assets/models/not-a-reference.glb'; // model:{url:'assets/models/ghost.glb'}
''')
        self.put('assets/data/audio.json',json.dumps({'tracks':[{'file':'track','key':'ignored.key'}]}))
        self.put('assets/data/peaceful-animations.json',json.dumps({'library':'assets/models/prop.glb','clips':{'talk':'not-a-file'}}))
        self.put('assets/data/materials.json',json.dumps({'weaponAttach':{'files':{'rifle':'assets/models/prop.glb'}}}))
        self.put('src/core/arrival-security.js',"const GUARD_MODEL='assets/models/npc.fbx';const TURRET_MODEL='assets/models/prop.glb';const CIVILIAN_MODEL='assets/models/npc.fbx';")
        self.put('src/core/arrival-world.js',"export function projectArrivalEnemies(room,flags={}){return [{model:'assets/models/npc.fbx'}]}; const ignored={model:'assets/models/fake.fbx'};")
        self.put('src/world/index.js',"loadModel('assets/models/prop.glb'); const ignored='assets/models/fake.fbx';")
        for name in ['assets/models/body.png','assets/audio/track.ogg','assets/audio/track.m4a','assets/models/prop.glb','assets/models/npc.fbx','assets/props-code/boss.js',
                     'assets/img/deck.webp','assets/img/wall.webp','assets/bake.png','assets/img/r7-grime.webp',
                     *['assets/img/r7-steel-'+suffix+'.webp' for suffix in ('color','arm','normal','height')]]:
            self.put(name,b'\xff')
    def test_current_noah_import_resolves_production_not_qa_candidate(self):
        self.r7_fixture()
        p=self.root/'src/data.js'
        p.write_text(p.read_text(encoding='utf8')+"\nimport { NOAH_INDUSTRIAL_V2_RUNTIME } from './world/npc-run-motion.js';\nCHARACTERS.noa={...PREVIOUS_NOA_V2,model:{...PREVIOUS_NOA_V2.model,url:NOAH_INDUSTRIAL_V2_RUNTIME}};\n",encoding='utf8')
        active='assets/models/characters/noah_industrial/noah_industrial_rig_v2.glb'
        qa='tools/qa-models/noah_industrial_two_view/noah_industrial_rig_v2.glb'
        def constants(runtime):
            self.put('src/world/npc-run-motion.js',f"export const NOAH_INDUSTRIAL_V2_CANDIDATE='./{qa}';\nexport const NOAH_INDUSTRIAL_V2_RUNTIME='./{runtime}';")
        constants(active);self.put(active,b'glTF')
        report=mod.Preflight(self.root,False,True,True).run()
        self.assertTrue(report['ok'],report['errors'])
        self.assertEqual(report['r7_known_data']['runtime_model_literal_refs'],6)
        self.assertNotIn(qa,self.problems(report))
        (self.root/active).unlink()
        report=mod.Preflight(self.root,False,True,True).run()
        self.assertIn('missing file/directory '+active,self.problems(report))
        constants(qa);self.put(qa,b'glTF')
        report=mod.Preflight(self.root,False,True,True).run()
        self.assertIn('not a QA candidate',self.problems(report))

    def test_current_multi_import_and_named_queue_civilian_runtime_closure(self):
        self.r7_fixture()
        p=self.root/'src/data.js'
        original=p.read_text(encoding='utf8')
        # Exact present registry assignment/helper shape: imported model URL
        # is the second helper arg and extra.model.url shorthand.
        assignments="""
import { NOAH_INDUSTRIAL_V2_RUNTIME, MAREK_PROTOTYPE1_RUNTIME, EMIL_PROTOTYPE1_RUNTIME } from './world/npc-run-motion.js';
CHARACTERS.noa={...PREVIOUS_NOA_V2,model:{...PREVIOUS_NOA_V2.model,url:NOAH_INDUSTRIAL_V2_RUNTIME}};
const queueCivilian=(id,url,z,dialogue)=>NPC(id,t('npc.'+id+'.name'),t('npc.'+id+'.role'),'loc_main',0,z,Math.PI,dialogue,{
 model:{url,height:1.8},clipLibrary:'./assets/models/GG_CLIPS_ONLY.glb',peacefulAnimations:true,
 anims:{...PREVIOUS_NOA_V2.anims,npcFullRun:'./assets/models/GG_CLIPS_ONLY.glb#run_anim2'}
});
CHARACTERS.arrival_queue_marek=queueCivilian('arrival_queue_marek',MAREK_PROTOTYPE1_RUNTIME,-3.3,'arrival_queue.waiting');
CHARACTERS.emil_sato=queueCivilian('emil_sato',EMIL_PROTOTYPE1_RUNTIME,-4.6,'emil_sato.hub');
"""
        p.write_text(original+assignments,encoding='utf8')
        paths={'NOAH_INDUSTRIAL_V2_RUNTIME':'assets/models/characters/noah_industrial/noah_industrial_rig_v2.glb',
               'MAREK_PROTOTYPE1_RUNTIME':'assets/models/characters/marek/marek_rig_olive.glb',
               'EMIL_PROTOTYPE1_RUNTIME':'assets/models/characters/emil/emil_rig_slate.glb'}
        qa='tools/qa-models/marek-prototype1-olive/marek_rig_olive.glb'
        def constants(values):
            self.put('src/world/npc-run-motion.js',f"export const MAREK_PROTOTYPE1_CANDIDATE='./{qa}';\n"+''.join(f"export const {k}='./{v}';\n" for k,v in values.items()))
        constants(paths)
        for path in paths.values(): self.put(path,b'glTF')
        self.put('assets/models/GG_CLIPS_ONLY.glb',b'glTF')
        report=mod.Preflight(self.root,False,True,True).run()
        self.assertTrue(report['ok'],report['errors'])
        self.assertEqual(report['r7_known_data']['runtime_model_literal_refs'],8)
        # QA candidate is deliberately absent; exact player models must be present.
        for path in list(paths.values())[1:]: (self.root/path).unlink()
        report=mod.Preflight(self.root,False,True,True).run()
        for path in list(paths.values())[1:]: self.assertIn('missing file/directory '+path,self.problems(report))
        for path in list(paths.values())[1:]: self.put(path,b'glTF')
        constants({**paths,'MAREK_PROTOTYPE1_RUNTIME':qa})
        self.put(qa,b'glTF')
        report=mod.Preflight(self.root,False,True,True).run()
        self.assertIn('not a QA candidate',self.problems(report))
        constants(paths)
        p.write_text(original+assignments.replace('model:{url,height:1.8}',"model:{url:'assets/models/prop.glb',height:1.8}"),encoding='utf8')
        report=mod.Preflight(self.root,False,True,True).run()
        self.assertIn('Queue civilian model helper changed',self.problems(report))

    def test_qa_payload_is_not_player_release_even_under_assets(self):
        self.put('index.html','<p>player</p>')
        self.put('assets/models/characters/example/mesh-qa.json','{}')
        self.put('assets/models/qa-models/candidate.glb',b'glTF')
        report=self.run_report()
        self.assertFalse(report['ok'])
        self.assertIn('Development/private/source asset file included',self.problems(report))
        self.assertIn('Development/service directory included',self.problems(report))
        self.assertFalse(report['inventory_complete'])

    def test_r7_dynamic_known_paths_and_code_fallback(self):
        self.r7_fixture()
        self.put('tools/internal.py','dev only')
        report=mod.Preflight(self.root,False,True,True).run()
        self.assertTrue(report['ok'],report)
        self.assertFalse(report['static_scan_performed'])
        self.assertIn('NOT staged',report['inventory_scope'])
        self.assertEqual(report['r7_known_data'],{'checked':True,'module_refs':1,'glb_refs':3,'model_refs':3,'code_refs':1,'texture_refs':8,'registry_refs':10,'audio_refs':2,'weapon_asset_refs':1,'runtime_model_literal_refs':5,'peaceful_library_refs':1})
        self.assertIn('packaged static fallback',report['warnings'][0]['message'])
    def test_r7_dynamic_case_missing_and_invalid_id(self):
        self.r7_fixture()
        (self.root/'assets/models/prop.glb').rename(self.root/'assets/models/Other.glb')
        (self.root/'assets/models/Other.glb').rename(self.root/'assets/models/Prop.glb')
        (self.root/'assets/img/deck.webp').unlink()
        self.put('assets/data/world/modules.json',json.dumps({'modules':[{'id':'arrival'},{'id':'../escape'},{'id':'Absent'}]}))
        report=mod.Preflight(self.root,False,True,True).run()
        self.assertFalse(report['ok'])
        text=self.problems(report)
        self.assertIn('invalid for filename',text)
        self.assertIn('missing file/directory assets/data/world/Absent.json',text)
        self.assertIn('case mismatch assets/models/prop.glb',text)
        self.assertIn('missing file/directory assets/img/deck.webp',text)
    def test_r7_module_manifest_case_and_json_object(self):
        self.r7_fixture()
        self.put('assets/data/world/modules.json','null')
        report=mod.Preflight(self.root,False,True,True).run()
        self.assertFalse(report['ok']);self.assertIn('Expected R-7 JSON object',self.problems(report))
        self.put('assets/data/world/modules.json',json.dumps({'modules':[{'id':'Arrival'}]}))
        report=mod.Preflight(self.root,False,True,True).run()
        self.assertIn('case mismatch assets/data/world/Arrival.json',self.problems(report))

    def test_r7_registry_case_audio_both_formats_and_ignore_unrelated(self):
        self.r7_fixture()
        (self.root/'assets/models/body.png').rename(self.root/'assets/models/other.png')
        (self.root/'assets/models/other.png').rename(self.root/'assets/models/Body.png')
        (self.root/'assets/audio/track.m4a').unlink()
        report=mod.Preflight(self.root,False,True,True).run()
        self.assertFalse(report['ok'])
        text=self.problems(report)
        self.assertIn('case mismatch assets/models/body.png',text)
        self.assertIn('missing file/directory assets/audio/track.m4a',text)
        self.assertNotIn('fake.fbx',text)
        self.assertNotIn('not-a-reference',text)
        self.assertNotIn('ghost.glb',text)
        self.assertNotIn('NOT-REAL.glb',text)
    def test_r7_registry_computed_warns_not_silently_proven(self):
        self.r7_fixture()
        self.put('src/data.js','''const NPC=()=>({model:{url:chooseModel()},anims:{idle:chooseClip()}});
export const CHARACTERS={person:{model:{url:'assets/models/prop.glb'},anims:unknownHelper('assets/models/unproven.glb')}};
export const LOOKS={suit:{model:{url:'assets/models/prop.glb'}}};
''')
        report=mod.Preflight(self.root,False,True,True).run()
        self.assertTrue(report['ok'],report)
        warnings=' '.join(x['message'] for x in report['warnings'])
        self.assertIn('Computed/non-literal asset field',warnings)
        self.assertIn('Unknown computed animation registry',warnings)
        self.assertEqual(report['r7_known_data']['registry_refs'],2)

if __name__=='__main__': unittest.main()


