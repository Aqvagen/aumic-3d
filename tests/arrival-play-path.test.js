import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createArrivalQueue } from '../src/world/arrival-queue.js';
import { splitGroup } from '../src/core/party-groups.js';
import { arrivePartyGroup } from '../src/engine/party-locations.js';
import { codexStateFromGame, codexStatus, codexVisibleFragments } from '../src/core/codex-visibility.js';
import codex from '../assets/data/codex.json' with { type: 'json' };

// Representative deterministic core path for Arrival (loc_main) without browser.
// Covers: queue registration (Marek/Cross), allowed Mira/Vonom interaction,
// crate/med loot, door/event data presence, alarm -> battle core -> end/retry state.

globalThis.window = {};
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); }
};

const { loadModule, loadWorld } = await import('../src/world/loader.js');
await loadModule('arrival');
const { Game, State, Dialogue, Items, Games, Save, Facts, PartyGroups, PartyInformation, applyIntent } = await import('../src/core.js');
const { setupTransitions } = await import('../src/world/transitions.js');
const { PROPS } = await import('../src/data.js');
const { projectArrivalEnemies, projectArrivalNPCs } = await import('../src/core/arrival-world.js');
const { planArrivalSecurity } = await import('../src/core/arrival-security.js');
const { createBattle } = await import('../src/combat/core.js');
const combat = (await import('../assets/data/combat.json', { with: { type: 'json' } })).default;
const arrival = (await import('../assets/data/world/arrival.json', { with: { type: 'json' } })).default;
const links = (await import('../assets/data/world/links.json', { with: { type: 'json' } })).default;
const room = arrival.rooms.find((r) => r.id === 'loc_main');

function reset() {
  if (State.dialogue) Dialogue.end();
  Game.newGame(1, { intro: false });
  if (State.dialogue) Dialogue.end();
  State.player.location = 'loc_main';
}
function startDlg(id) {
  if (State.dialogue) Dialogue.end();
  State.player.location = 'loc_main';
  return Dialogue.start(id);
}
function choose(id) {
  const view = Dialogue._view(State.dialogue.id);
  const c = view.choices.find((x) => x.id === id);
  assert.ok(c, `choice ${id} missing in ${State.dialogue?.id}`);
  return Dialogue.choose(c.index);
}

function mountQueue() {
  const npcs = projectArrivalNPCs(room, State.flags, true, State.world.arrivalSecurity);
  const props = Object.fromEntries(npcs.map(({id,x,z}) => [id, {
    position: {x,z}, rotation: {y:0}, userData: {}, visible: true
  }]));
  const queue = createArrivalQueue(room, props);
  queue.reset(State.flags);
  return {queue, props};
}

function visibleCodex() {
  const state = codexStateFromGame(State);
  const visible = {};
  for (const [id, entry] of Object.entries(codex.entries)) {
    const status = codexStatus(entry, id, state);
    if (status !== 'hidden') visible[id] = {status, parts: codexVisibleFragments(entry, state).map(f => f.id)};
  }
  return visible;
}

// Demo mode and the intent registry are fixed at import time. Give a fresh
// runtime only the bytes from this test, with the same keys as the campaign.
function checkDemoIsolation() {
  const demo = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import {readFileSync} from 'node:fs';
    const before = JSON.parse(readFileSync(0, 'utf8'));
    const memory = new Map(before);
    globalThis.localStorage = {getItem:k=>memory.get(k)??null, setItem:(k,v)=>memory.set(k,String(v)), removeItem:k=>memory.delete(k)};
    globalThis.location = {search:'?demo=1&room=loc_main'};
    globalThis.window = {};
    const {Game, Save, State} = await import('./src/core.js');
    assert.equal(Save.isDemo(), true);
    assert.equal(Game.newGame(1,{intro:false}), true);
    assert.equal(Save.load(true,'manual-1'), false);
    assert.ok(!State.flags.registered);
    assert.equal(Save.save(true,'manual-1',true), false);
    Save.auto();
    assert.equal(Save.remove('manual-1'), false);
    assert.deepEqual([...memory], before);
  `], {cwd:new URL('../', import.meta.url), input:JSON.stringify([...store]), encoding:'utf8', timeout:10000});
  assert.equal(demo.status, 0, demo.error?.message || demo.stderr);
}

test('ARR-QA-02: registration through a campaign slot, isolated demo, corridor and return to Cross', async (t) => {
  store.clear();
  t.after(() => store.clear());
  assert.equal(Game.newGame(1, {intro:false}), true);
  const initialParty=PartyGroups.sync({initialize:true});
  assert.deepEqual(Object.keys(initialParty.participants),['noa']);
  const enter = locId => assert.ok(applyIntent('enterLocation', {locId}).ok);
  enter(room.id);
  const talk = id => {
    assert.equal(State.player.location, room.id);
    assert.ok(Dialogue.start(room.npcs.find(n => n.id === id).dialogue));
  };
  const pick = (...ids) => { for (const id of ids) assert.equal(choose(id), true, id); };
  const choices = () => Dialogue._view(State.dialogue.id).choices.map(c => c.id);
  const {queue} = mountQueue();
  const nav = {strictRoute:(_,to)=>[{...to}], resolve:(_,to)=>to};
  const facts = [];
  const ctx = {flags:State.flags, positions:[], listener:room.arrivalQueue.lineBack,
    onQueueFact(id) { if (Facts.set(id,true)) { facts.push(id); Save.auto(); } }};
  for (let i=0; i<400 && queue.dialogue(State.flags); ++i) queue.update(.1,nav,ctx);
  assert.deepEqual(facts, ['f_arrival_queue_first_done','f_arrival_queue_done']);
  assert.equal(queue.dialogue(State.flags), null);
  assert.equal(Items.count('masklink'), 0);
  talk('cross');
  pick('reg_start','verify_help');
  assert.ok(Dialogue.advance());
  assert.equal(Items.count('masklink'), 1);
  pick('topic_station','station_back','topic_directions','dir_vonom');
  Dialogue.end();
  assert.ok(applyIntent('readCodex',{id:'cx_station'}).ok);
  assert.ok(applyIntent('readCodex',{id:'cx_station',fragment:'cxlearn_cross_station'}).ok);
  talk('vonom');
  pick('start_medcheck','scan','finish','accept');
  Dialogue.end();
  talk('mira');
  pick('assignment','when');
  assert.ok(Dialogue.advance());
  pick('arrival_lists','personal_back');
  Dialogue.end();
  assert.ok(State.flags.f_arrival_onboarding_complete);

  const meds = Items.count('medkit'), stims = Items.count('stimulator');
  assert.ok(Games.takeProp('main_med'));
  assert.ok(Games.takeProp('main_crate','stimulator'));
  // Explicit legacy-saved test member fixture for split/restore coverage,
  // not a participant in the newly created story session.
  State.player.members={...State.player.members,test_mate:{attrs:{...State.player.attrs},hp:26,level:1}};
  const together = PartyGroups.sync();
  const split = splitGroup(together,['test_mate']);
  assert.equal(split.groups.length, 2);
  State.player.partyGroups = split;
  PartyInformation.transition(together,split);
  const progress = () => ({
    inv: State.inv, credits: State.player.credits, xp: State.player.xp, access: State.player.access,
    quests: State.quests, groups: State.player.partyGroups, codex: visibleCodex()
  });
  const saved = structuredClone(progress());
  assert.deepEqual(saved.codex.cx_station, {status:'read',parts:['cxlearn_cross_station']});
  assert.ok(!saved.codex.cx_history && !saved.codex.cx_x34r);
  const slot = {slot:'manual-1', silent:true};
  assert.ok(applyIntent('saveGame',slot).ok);
  const raw = [...store].find(([key]) => key.endsWith(':slots:solo:manual-1'));
  assert.ok(raw);
  const campaign = JSON.parse(raw[1]);
  assert.ok(Number.isFinite(campaign.player.credits));
  assert.equal(campaign.player.credits,saved.credits);
  assert.equal(campaign.inv.masklink,1);
  assert.equal(campaign.quests.q_arrival_registration.status,'done');
  assert.ok(Games.takeProp('main_crate'));
  checkDemoIsolation();
  assert.ok(Game.newGame(1,{intro:false}));
  assert.equal(Items.count('masklink'), 0);
  assert.equal(State.player.partyGroups, null);
  assert.ok(applyIntent('loadGame',slot).ok);
  assert.deepEqual(progress(),saved);
  assert.equal(State.player.location, room.id);
  for (const key of [...facts,'registered','f_arrival_mask_issued','f_arrival_route_vonom',
    'f_arrival_medcheck_done','f_arrival_assignment_done','f_arrival_onboarding_complete']) assert.equal(State.flags[key],true,key);
  assert.ok(!State.flags.f_arrival_queue_grudge && !State.flags.f_arrival_route_mira);
  assert.equal(applyIntent('readCodex',{id:'cx_station',fragment:'cxlearn_cross_owners'}).ok,false);
  assert.equal(Games.takeProp('main_med'),false);
  assert.equal(Games.takeProp('main_crate','stimulator'),false);
  assert.deepEqual(Games.propContents('main_crate'),[{id:'medkit',count:1}]);
  assert.ok(Games.takeProp('main_crate'));
  assert.equal(Items.count('medkit'),meds+2);
  assert.equal(Items.count('stimulator'),stims+1);

  const world = await loadWorld({modules:['arrival']});
  function passDoor(tag, destination) {
    const from = world.rooms.find(r => r.id === State.player.location);
    const {position} = from.objects.find(o => o.id === tag);
    const built = {group:{name:'room:'+from.id},props:{[tag]:{position,userData:{}}}};
    const doors = setupTransitions(world,built,({roomId,spawn})=>{
      assert.equal(roomId, destination);
      // Mirror placeHero: save:before syncs the active pose from the player.
      State.player.partyGroups = arrivePartyGroup(PartyGroups.sync(),roomId,spawn);
      assert.ok(applyIntent('move',{...spawn,location:roomId}).ok);
      enter(roomId);
    });
    assert.ok(doors.trigger(tag,position,State.player.access));
    assert.equal(State.player.location,destination);
    assert.equal(State.player.partyGroups.participants.noa.roomId,destination);
    assert.equal(State.player.partyGroups.participants.test_mate.roomId,room.id);
  }
  passDoor('main_door','loc_corridor');
  passDoor('corridor_door',room.id);
  const reentry = mountQueue();
  assert.equal(reentry.queue.dialogue(State.flags),null);
  for (const [id,anchor] of [['emil_sato','firstTerminal'],['arrival_queue_marek','secondExit']]) {
    const {x,z} = room.arrivalQueue[anchor];
    assert.deepEqual(reentry.props[id].position,{x,z});
  }
  const before = structuredClone(progress());
  talk('cross');
  assert.ok(!choices().includes('reg_start'));
  pick('reg_questions','topic_directions');
  assert.ok(!choices().includes('dir_mira') && !choices().includes('dir_vonom'));
  pick('dir_back','hub_end');
  assert.equal(Games.takeProp('main_crate'),false);
  assert.equal(Items.count('masklink'),1);
  assert.deepEqual(progress(),before);
});

test('Arrival playable core path: queue -> Mira/Vonom -> crate/door data -> alarm combat -> load/restart state', async () => {
  reset();

  // 1) Queue registration (Marek/Cross) through actual dialogue.
  assert.equal(startDlg('arrival_queue.conflict'), true);
  const rnd = Math.random;
  try {
    Math.random = () => 0.9999; // pressure success
    choose('queue_pressure');
    await new Promise((resolve) => setTimeout(resolve, 980));
  } finally {
    Math.random = rnd;
  }
  assert.equal(State.dialogue.id, 'arrival_queue.pressure_success');
  assert.equal(State.flags.f_arrival_queue_done, true);
  assert.equal(!!State.flags.f_arrival_queue_grudge, false);
  assert.equal(Dialogue.advance(), true);
  assert.equal(State.dialogue.id, 'cross.hub');
  Dialogue.end();

  // 2) Allowed NPC interactions (Mira/Vonom) on authored data.
  assert.equal(startDlg('vonom.hub'), true);
  assert.equal(State.dialogue.id, 'vonom.hub');
  Dialogue.end();
  assert.equal(startDlg('mira.hub'), true);
  assert.equal(State.dialogue.id, 'mira.hub');
  Dialogue.end();

  // 3) Actual accessible crate/med loot (existing props, one-time).
  const medBefore = Items.count('medkit');
  const stimBefore = Items.count('stimulator');
  assert.equal(Games.takeProp('main_crate'), true);
  assert.equal(Games.takeProp('main_med'), true);
  assert.equal(Items.count('medkit') - medBefore, 2);
  assert.equal(Items.count('stimulator') - stimBefore, 1);
  assert.equal(Games.takeProp('main_crate'), false);
  assert.equal(Games.takeProp('main_med'), false);

  // 4) Door/prompt/event flow anchors exist (no world-layout mutation).
  assert.equal(PROPS.main_door?.prompt, 'Выйти в коридор отсека');
  assert.equal(PROPS.main_door?.event, 'door:locked');
  const mainDoorLinks = links.links.filter((l) => l.from === 'main_door' || l.to === 'main_door');
  assert.deepEqual(mainDoorLinks.map((l) => [l.from, l.to, l.access]).sort(), [
    ['corridor_door', 'main_door', 0],
    ['main_door', 'corridor_door', 0]
  ]);
  assert.equal(PROPS.main_term?.event, 'terminal:main_term');
  assert.ok(PROPS.main_crate && PROPS.main_med);

  // 5) Immediate combat transition (core): attack target -> alarm plan -> battle.
  const live = {};
  for (const n of room.npcs) live[n.id] = { x: n.x, z: n.z, rot: n.rot ?? 0 };
  const plan = planArrivalSecurity(room, 'cross', live, State.flags, null);
  assert.ok(plan);
  State.world.arrivalSecurity = { ...plan, stage: 'evacuating', dead: [], deadNpcs: [], openingDamage: { [plan.targetEnemyId]: 2 } };
  State.flags.f_arrival_security_alert = true;
  State.flags.f_arrival_security_resolved = false;

  const enemies = projectArrivalEnemies(room, State.flags, State.world.arrivalSecurity);
  assert.ok(enemies.some((e) => e.id === plan.targetEnemyId));
  const battle = createBattle({
    rect: room.rect,
    party: [{ id: 'noa', name: 'Noa', attrs: { body: 2, reflex: 2, tech: 2, will: 2, perception: 2, charisma: 2 }, hp: 26, maxHp: 26, x: 0, z: -2 }],
    enemies,
    combat,
    rng: () => 0.5
  });
  assert.equal(battle.status(), 'ongoing');
  assert.ok(battle.unit(plan.targetEnemyId));

  // 6) End/retry state: defeat is terminal for battle core; save/load keeps alarm state.
  Save.save(true, 'manual-1');
  const saved = Save.serialize();
  const hero = battle.units.find((u) => u.kind === 'hero');
  hero.hp = 0;
  hero.dead = true;
  assert.equal(battle.status(), 'defeat');

  reset();
  assert.equal(Save.apply(JSON.parse(saved)), true);
  assert.equal(State.player.location, 'loc_main');
  assert.equal(State.flags.f_arrival_security_alert, true);
  assert.equal(State.flags.f_arrival_security_resolved, false);
  assert.equal(State.world.arrivalSecurity?.stage, 'evacuating');
  assert.equal(State.world.arrivalSecurity?.enemies?.length, plan.enemies.length);

  // Victory resolution state (engine mirrors this on finishBattle).
  const b2 = createBattle({
    rect: room.rect,
    party: [{ id: 'noa', name: 'Noa', attrs: { body: 2, reflex: 2, tech: 2, will: 2, perception: 2, charisma: 2 }, hp: 26, maxHp: 26, x: 0, z: -2 }],
    enemies: projectArrivalEnemies(room, State.flags, State.world.arrivalSecurity),
    combat,
    rng: () => 0.5
  });
  for (const u of b2.units) if (u.kind === 'enemy') { u.dead = true; u.hp = 0; }
  assert.equal(b2.status(), 'victory');
  const deadIds = new Set(b2.units.filter((u) => u.kind === 'enemy' && u.dead).map((u) => u.id));
  State.world.arrivalSecurity.deadNpcs = [...new Set([...(State.world.arrivalSecurity.deadNpcs || []), ...State.world.arrivalSecurity.enemies.filter((e) => e.npcId && deadIds.has(e.id)).map((e) => e.npcId)])];
  State.world.arrivalSecurity.dead = [...new Set([...(State.world.arrivalSecurity.dead || []), ...deadIds])];
  State.flags.f_arrival_security_resolved = true;
  assert.equal(projectArrivalEnemies(room, State.flags, State.world.arrivalSecurity).length, 0);
  const npcsAfter = projectArrivalNPCs(room, State.flags, true, State.world.arrivalSecurity).map((n) => n.id);
  assert.ok(npcsAfter.includes('mira'));
  assert.ok(npcsAfter.includes('vonom'));
  assert.ok(!npcsAfter.includes('cross'));
});

test('Arrival checkpoint: natural progression creates save; artificial Save.clear() only removes existing save', () => {
  store.clear();
  reset();
  assert.equal(Save.isDemo(), false);
  assert.equal(Save.has(), false); // fresh new game: no checkpoint yet

  // Natural play/progression creates a checkpoint (autosave on notify).
  Game.notify({ type: 'fact', fact: 'f_arrival_queue_done' });
  assert.equal(Save.has(), true);
  const before = Save.info();
  assert.ok(before?.id);

  // Alarm-with-opponents setup mirrors engine state write; it must not erase an existing save.
  const live = {};
  for (const n of room.npcs) live[n.id] = { x: n.x, z: n.z, rot: n.rot ?? 0 };
  const plan = planArrivalSecurity(room, 'cross', live, State.flags, null);
  assert.ok(plan);
  State.world.arrivalSecurity = { ...plan, stage: 'evacuating', dead: [], deadNpcs: [], openingDamage: { [plan.targetEnemyId]: 2 } };
  State.flags.f_arrival_security_alert = true;
  State.flags.f_arrival_security_resolved = false;
  assert.equal(Save.has(), true);
  assert.equal(Save.info()?.id, before.id);

  // Artificial debug clear removes the checkpoint; this is not a normal playable path.
  assert.equal(Save.clear(), true);
  assert.equal(Save.has(), false);
});

test('Fresh arrival condition: no-save means load unavailable but restart/newGame remains valid', () => {
  store.clear();
  reset();
  assert.equal(Save.has(), false);
  assert.equal(Save.load(true), false); // defeat "load" cannot succeed without a checkpoint

  // Restart contract (engine UI.startNew -> Game.newGame) is still valid.
  assert.equal(Game.newGame(1, { intro: false }), true);
  assert.equal(State.player.location, 'loc_main');
  assert.equal(State.started, true);
});
