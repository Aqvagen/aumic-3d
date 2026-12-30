import test from 'node:test';
import assert from 'node:assert/strict';
import tree from '../assets/data/talent-tree-preview.json' with {type:'json'};
import {talentLinks,talentChoose,talentTreeHtml} from '../src/ui2/talent-tree.js';
test('24 distinct nodes, 24 effects, valid prerequisites from adjacent ranks',()=>{
 const nodes=tree.ranks.flatMap(r=>r.nodes);
 assert.deepEqual(tree.ranks.map(r=>r.level),[2,5,8]);
 assert.ok(tree.ranks.every(r=>r.nodes.length===8));
 assert.equal(new Set(nodes.map(n=>n.id)).size,24);
 assert.equal(nodes.filter(n=>n.reserved).length,0);
 for(let i=1;i<3;i++) for(const n of tree.ranks[i].nodes) {
  assert.ok(n.requiresAny.length>=2);
  assert.ok(n.requiresAny.every(p=>tree.ranks[i-1].nodes.some(x=>x.id===p)));
 }
 for(const n of tree.ranks[0].nodes) assert.ok(tree.ranks[1].nodes.filter(x=>x.requiresAny.includes(n.id)).length>=2);
 assert.equal(nodes.find(n=>n.id==='chain').effect.limitPerTurn,null);
 assert.equal(nodes.find(n=>n.id==='vulnerability').effect.targetNegativeStatusMin,1);
});
test('inspect graph and select a valid demonstration route',()=>{
 assert.deepEqual(talentChoose({},'chain'),{});
 let route=talentChoose({},'signal');
 route=talentChoose(route,'airlock'); route=talentChoose(route,'chain');
 assert.deepEqual(route,{1:'signal',2:'airlock',3:'chain'});
 const html=talentTreeHtml({selected:'chain',route});
 assert.equal((html.match(/data-tt-node=/g)||[]).length,24);
 assert.equal((html.match(/tt-edge-chosen/g)||[]).length,2);
 assert.equal((html.match(/tt-node tt-selected/g)||[]).length,1);
 assert.match(html,/Цепная реакция/);
 assert.equal(talentLinks('chain').ancestors.has('signal'),true);
 assert.equal(talentLinks('signal').descendants.has('chain'),true);
 assert.deepEqual(talentChoose(route,'etiquette'),{1:'etiquette'});
 assert.deepEqual(talentChoose({1:'service'},'drone1'),{1:'service',2:'drone1'});
});

import {emptyProgression,chooseTalent} from '../src/core/progression.js';
import {t as tr} from '../src/i18n.js';
test('live real talent eligibility is independent of the explicitly hypothetical preview hint',()=>{
 const attrs={body:5,reflex:5,perception:5,tech:5,charisma:5,will:5};
 const own=chooseTalent(emptyProgression(),2,attrs,'signal').progression;
 const args={selected:'waiting',level:5,attrs,progression:own,canCommit:true,route:{}};
 const before=JSON.stringify(own);
 const ready=talentTreeHtml(args);
 assert.match(ready,/data-tt-choose disabled/);
 assert.match(ready,/data-tt-learn type="button">/);
 assert.ok(ready.includes(tr('talent_tree.preview_need_parent')));
 assert.ok(!ready.includes(tr('talent_tree.need_parent')));
 const confirm=talentTreeHtml({...args,confirming:true});
 assert.match(confirm,/data-tt-confirm/);
 assert.ok(confirm.includes(tr('talent_tree.preview_need_parent')));
 const hypothetical=talentTreeHtml({...args,route:{1:'signal'}});
 assert.doesNotMatch(hypothetical,/data-tt-choose disabled/);
 assert.ok(!hypothetical.includes(tr('talent_tree.preview_need_parent')));
 assert.equal(JSON.stringify(own),before);
 const pure=talentTreeHtml({selected:'waiting',route:{}});
 assert.ok(pure.includes(tr('talent_tree.need_parent')));
 assert.ok(!pure.includes(tr('talent_tree.preview_need_parent')));
});
