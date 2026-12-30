import test from 'node:test';
import assert from 'node:assert/strict';
import tree from '../assets/data/talent-tree-preview.json' with {type:'json'};
import {emptyProgression,chooseTalent,talentEligibility,progressionLoadout,normalizeProgression} from '../src/core/progression.js';
import {talentTreeHtml} from '../src/ui2/talent-tree.js';
import {talentEffect,talentAttackCost} from '../src/core/talent-effects.js';

test('all 36 authored rank routes are reachable with the actual two initial plus one per-level attribute point budget',()=>{
 const [r1,r2,r3]=tree.ranks;
 const paths=r1.nodes.flatMap(a=>r2.nodes.filter(b=>b.requiresAny.includes(a.id)).flatMap(b=>r3.nodes.filter(c=>c.requiresAny.includes(b.id)).map(c=>[a,b,c])));
 assert.equal(paths.length,36);
 const covered=new Set();
 for(const path of paths){
  const attrs={body:2,reflex:2,tech:2,perception:2,charisma:2,will:2};
  let progress=emptyProgression();
  for(let i=0;i<path.length;i++){
   const node=path[i],level=tree.ranks[i].level;
   for(const [key,val] of Object.entries(node.attrs))attrs[key]=Math.max(attrs[key],val);
   const spent=Object.values(attrs).reduce((n,v)=>n+v-2,0);
   assert.ok(spent<=2+level-1,node.id+' unreachable with legal earned points');
   assert.equal(talentEligibility(progress,level-1,attrs,node.id).error,'progress_level');
   const outcome=chooseTalent(progress,level,attrs,node.id);assert.equal(outcome.ok,true,node.id);
   progress=outcome.progression;covered.add(node.id);
  }
  assert.deepEqual(progressionLoadout(progress).talents,path.map(n=>n.id));
  assert.deepEqual(normalizeProgression(JSON.parse(JSON.stringify(progress))),progress);
 }
 assert.equal(covered.size,24,'every authored talent appears in a feasible complete route');
});

test('natural level 2/5/8 rank gates, actual spend intents, learned UI and save round-trip at each milestone',async()=>{
 globalThis.window=globalThis;
 const store=new Map();globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
 const {Game,State,Save,Items,Progress,host}=await import('../src/core.js');
 Game.newGame(1,{intro:false});
 const id=Items.activeMemberId();
 const act=(name,payload)=>host().dispatch({name,payload});
 const choose=talentId=>act('chooseTalent',{talentId,memberId:id});
 const spend=attr=>act('spendProgress',{attr,memberId:id});
 const levelTo=n=>{while(State.player.level<n)Progress.xp(Progress.needXp(),id)};
 const html=selected=>talentTreeHtml({selected,progression:State.player.progression,level:State.player.level,attrs:State.player.attrs,canCommit:true});
 const restore=expected=>{
  const level=State.player.level,points=State.player.points,attrs={...State.player.attrs};
  const saved=JSON.parse(Save.serialize());Game.newGame(1,{intro:false});
  assert.deepEqual(State.player.progression,emptyProgression());
  assert.equal(Save.apply(saved),true);assert.equal(State.player.level,level);
  assert.equal(State.player.points,points);assert.deepEqual(State.player.attrs,attrs);
  assert.deepEqual(progressionLoadout(State.player.progression).talents,expected);
 };
 assert.equal(State.player.points,2);
 assert.equal(choose('signal').ok,false);levelTo(2);
 assert.equal(choose('signal').ok,false);assert.match(html('signal'),/data-tt-learn type="button" disabled/);
 assert.equal(spend('reflex').ok,true);assert.doesNotMatch(html('signal'),/data-tt-learn type="button" disabled/);
 assert.equal(choose('signal').ok,true);assert.match(html('signal'),/tt-learned/);
 restore(['signal']);
 assert.equal(choose('waiting').ok,false);levelTo(5);
 assert.equal(choose('anchor').ok,false);assert.equal(choose('waiting').ok,false);
 assert.equal(spend('perception').ok,true);assert.equal(spend('perception').ok,true);
 assert.equal(choose('waiting').ok,true);restore(['signal','waiting']);
 assert.equal(choose('vulnerability').ok,false);levelTo(8);
 assert.equal(choose('vulnerability').ok,false);assert.equal(spend('perception').ok,true);
 assert.equal(choose('vulnerability').ok,true);assert.equal(choose('sector').ok,false);
 restore(['signal','waiting','vulnerability']);
 assert.equal(State.player.points,5);assert.equal(State.player.attrs.perception,5);
 const owned=progressionLoadout(State.player.progression).talents;
 assert.equal(talentEffect({talents:owned},'signal').firstRoundAp,1);
 assert.equal(talentEffect({talents:owned},'vulnerability').targetNegativeStatusMin,1);
 assert.equal(talentAttackCost({talents:owned,previousTurnStill:true,attackedThisTurn:false},3),2);
 assert.match(html('vulnerability'),/data-tt-learn type="button" disabled/);
});
