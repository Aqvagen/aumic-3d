import test from 'node:test';
import assert from 'node:assert/strict';
import arrival from '../assets/data/world/arrival.json' with { type: 'json' };
import iron from '../assets/data/world/iron.json' with { type: 'json' };
import { projectArrivalNPCs } from '../src/core/arrival-world.js';

const store = new Map();
globalThis.window = globalThis.window || {};
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k,v) => store.set(k,String(v)), removeItem: k => store.delete(k) };
const { State, Game, Dialogue, Quests, Save, StoryChecks, Codex, applyIntent } = await import('../src/core.js');

const cargo = arrival.rooms.find(r => r.id === 'loc_baggage_terminal');
const mine = iron.rooms.find(r => r.id === 'loc_iron_hub');
const npcIds = (room, active=false) => projectArrivalNPCs(room, State.flags, active).map(x => x.id);
function reset() {
  if (State.dialogue) Dialogue.end();
  Game.newGame(1, { intro: false });
  if (State.dialogue) Dialogue.end();
  State.player.hp = State.player.hpMax;
  State.player.location = cargo.id;
  Save.clear();
}
function start(id) {
  if (State.dialogue) Dialogue.end();
  assert.equal(Dialogue.start(id), true, id);
}
function view() { return Dialogue._view(State.dialogue.id); }
function has(id) { return view().choices.some(c=>c.id===id); }
function choose(id) {
  const c=view().choices.find(x=>x.id===id);
  assert.ok(c, 'Missing choice '+id+' @ '+State.dialogue.id);
  assert.equal(Dialogue.choose(c.index),true,id);
}
function quest(id) {return Quests.list().find(x=>x.id===id);}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('SQ07: optional dock clue, active objective after accepting, personal leads only when learned', () => {
  reset();
  start('ines_moreno.hub'); choose('sq07_logs'); Dialogue.end();
  assert.equal(Quests.status('q_sq07_hidden_route'),'inactive');
  start('elias_reed.hub'); choose('sq07_maps'); choose('sq07_postpone');
  assert.equal(Quests.status('q_sq07_hidden_route'),'inactive');
  start('elias_reed.hub'); choose('sq07_maps'); choose('sq07_accept'); Dialogue.end();
  const q=quest('q_sq07_hidden_route');
  assert.equal(q.status,'active');
  assert.equal(Quests.visibleStages(q).length,1);
  assert.equal(Quests.knownLeads(q).some(x=>x.id==='ines_dock_logs'),true);
  assert.equal(State.flags.f_sq07_maps_found,undefined);
  const daughter=quest('q_noa_daughter');
  assert.equal(Quests.knownLeads(daughter).some(x=>x.id==='elias_carrier_lists'),false);
  start('elias_reed.hub'); choose('personal_carrier'); Dialogue.end();
  start('grace.hub'); choose('personal_permits'); Dialogue.end();
  assert.equal(Quests.knownLeads(quest('q_noa_daughter')).filter(x=>['elias_carrier_lists','grace_special_permits'].includes(x.id)).length,2);
});

test('SQ09: each source independently advances report, admin remains visible and active', () => {
  for(const id of ['lin_zhao','ines_moreno','grace']){
    reset();
    start('tarek_haddad.hub'); assert.equal(has('instr'),false); choose('sq09_ask'); choose('sq09_accept'); Dialogue.end();
    start('tarek_haddad.hub'); assert.equal(has('instr'),true); choose('instr'); Dialogue.end();
    start(id+'.hub');
    if(id==='lin_zhao'){
      for(let i=0;i<4;i++)assert.equal(Dialogue.advance(),true);
      assert.equal(State.dialogue.id,'samir_bek.sq10.witness');
      choose('other_business');
      assert.equal(State.dialogue.id,'lin_zhao.hub');
      assert.equal(Quests.status('q_sq10_last_filter'),'inactive');
    }
    choose('sq09_instruments'); Dialogue.end();
    assert.equal(Quests.knownLeads(quest('q_sq09_off_contract')).length,1);
    start('tarek_haddad.hub'); choose('sq09_tell'); Dialogue.end();
    const q=quest('q_sq09_off_contract');
    assert.equal(q.status,'active');
    assert.equal(Quests.visibleStages(q).find(s=>s.current)?.id,'admin_pending');
    assert.equal(State.flags.f_sq09_admin_resolved,undefined);
  }
});

test('SQ10: old save before decision can see the new scene, no repeated scene after witnessing', () => {
  reset();
  State.flags.f_sq10_witnessed=true;
  State.flags.f_sq10_witnessed_once=true;
  start('lin_zhao.hub');
  assert.equal(State.dialogue.id,'samir_bek.sq10.arg1');
  for(let i=0;i<4;i++)assert.equal(Dialogue.advance(),true);
  assert.equal(State.flags.f_sq10_argument_seen,true);
  choose('other_business');
  Dialogue.end();
  start('samir_bek.hub');
  assert.equal(State.dialogue.id,'samir_bek.hub');
  assert.equal(has('sq10_join'),true);
  Dialogue.end();
});

for (const success of [true,false]) test('SQ10: '+(success?'success / Lin transfer':'failure / worker lost')+' is persistent and delayed', async()=>{
  reset();
  assert.equal(applyIntent('talk',{nodeId:'lin_zhao.sq10.success'}).ok,false);
  assert.equal(applyIntent('setFact',{id:'f_sq10_issued'}).ok,false);
  start(success ? 'samir_bek.hub' : 'lin_zhao.hub');
  assert.equal(State.dialogue.id, 'samir_bek.sq10.arg1');
  for (const [id,speaker] of [['arg1','samir_bek'],['arg2','lin_zhao'],['arg3','samir_bek'],['arg4','lin_zhao']]) {
    assert.equal(State.dialogue.id, 'samir_bek.sq10.' + id);
    assert.equal(view().speaker, speaker);
    assert.equal(Quests.status('q_sq10_last_filter'),'inactive');
    assert.equal(Dialogue.advance(),true);
  }
  assert.equal(State.dialogue.id,'samir_bek.sq10.witness');
  choose('sq10_step_aside');
  assert.equal(Quests.status('q_sq10_last_filter'),'inactive');
  start('samir_bek.hub'); choose('sq10_join'); choose('sq10_ask_lin');
  const random=Math.random;
  try { Math.random=()=>success?0.9999:0; choose('sq10_persuade'); await wait(975); } finally { Math.random=random; }
  assert.equal(Quests.status('q_sq10_last_filter'),'done');
  assert.equal(!!State.flags.f_sq10_issued,success);
  assert.equal(!!State.flags.f_sq10_refused,!success);
  assert.equal(State.flags.f_sq10_lin_transferred,undefined);
  assert.equal(State.flags.f_sq10_worker_lost,undefined);
  assert.ok(npcIds(cargo).includes('lin_zhao'));
  assert.ok(npcIds(mine).includes('samir_worker'));
  const checks=State.stats.checks, xp=State.player.xp;
  start('samir_bek.hub'); assert.equal(has('sq10_join'),false); assert.equal(has('hands'),true);
  choose('hands'); Dialogue.end();
  const before=Save.serialize(); assert.equal(Save.apply(JSON.parse(before)),true);
  assert.equal(StoryChecks.get('sq10_last_filter','side').outcome,success?'success':'failure');
  assert.equal(State.player.xp,xp);
  assert.equal(State.stats.checks,checks);
  Codex.enterLocation('loc_corridor');
  assert.equal(State.flags.f_sq10_lin_transferred,undefined);
  assert.equal(State.flags.f_sq10_worker_lost,undefined);
  Codex.enterLocation('loc_iron_hub');
  assert.equal(!!State.flags.f_sq10_lin_transferred,success);
  assert.equal(!!State.flags.f_sq10_worker_lost,!success);
  assert.equal(npcIds(cargo).includes('lin_zhao'),!success);
  assert.equal(npcIds(mine).includes('lin_zhao'),success);
  assert.equal(npcIds(mine).includes('samir_worker'),success);
  Codex.enterLocation('loc_iron_hub');
  assert.equal(State.player.xp,xp);
  const saved=Save.serialize(); assert.equal(Save.apply(JSON.parse(saved)),true);
  assert.equal(npcIds(cargo).includes('lin_zhao'),!success);
  assert.equal(npcIds(mine).includes('samir_worker'),success);
  start('samir_bek.hub');
  assert.equal(has('lin_later'),success);
  assert.equal(has('worker_later'),!success);
  Dialogue.end();
});
