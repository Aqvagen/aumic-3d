import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

function runDemo(search) {
  const code = `
    const store = new Map();
    // Preseeded normal save (fake, not user data). Must remain untouched.
    store.set('echo7_save_v3:slots:solo:manual-1', JSON.stringify({v:3,t:1000,act:1,player:{level:2,access:1,hero:'noa',location:'loc_main',pos:{x:1,z:2},attrs:{str:5,dex:5,int:5,con:5,per:5,cha:5},hp:10,hpMax:10,maxHp:10,credits:77,inv:{},gear:{},gears:{},members:{},activeMember:'noa'},inv:{medkit:1},droneBay:[],quests:{},flags:{},knowledge:{},storyChecks:{},world:{night:false,stationMap:{}},stats:{dialogs:0,checks:0},log:[]}));
    store.set('echo7_save_v3:slots:solo:quick', JSON.stringify({v:3,t:900,act:1,player:{level:1,access:1,hero:'noa',location:'loc_main',pos:{x:0,z:0},attrs:{str:5,dex:5,int:5,con:5,per:5,cha:5},hp:10,hpMax:10,maxHp:10,credits:10,inv:{},gear:{},gears:{},members:{},activeMember:'noa'},inv:{},droneBay:[],quests:{},flags:{},knowledge:{},storyChecks:{},world:{night:false,stationMap:{}},stats:{dialogs:0,checks:0},log:[]}));
    globalThis.localStorage = { getItem:k=>store.has(k)?store.get(k):null, setItem:(k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k) };
    globalThis.location = { search:${JSON.stringify(search)} };
    globalThis.window = globalThis;
    globalThis.document = { getElementById:()=>null, body:{classList:{toggle(){},add(){},remove(){}}}, querySelector:()=>null, querySelectorAll:()=>[] };
    const before = JSON.stringify([...store.entries()].sort());
    const { Save, Game } = await import('./src/core.js');
    const results = {};
    results.isDemo = Save.isDemo();
    results.demoRoom = Save.demoRoom();
    // Exercise demo operations.
    results.save = Save.save(false);
    results.saveSilent = Save.save(true);
    results.auto = (Save.auto(), true);
    results.load = Save.load(false);
    results.loadSilent = Save.load(true);
    results.import = Save.importJSON(JSON.stringify({v:3,t:1,act:1,player:{level:1,access:1,hero:'noa',location:'loc_main',pos:{x:0,z:0},attrs:{str:5,dex:5,int:5,con:5,per:5,cha:5},hp:10,hpMax:10,maxHp:10,credits:1,inv:{},gear:{},gears:{},members:{},activeMember:'noa'},inv:{},droneBay:[],quests:{},flags:{},knowledge:{},storyChecks:{},world:{night:false,stationMap:{}},stats:{dialogs:0,checks:0},log:[]}), 'manual-1', true);
    results.remove = Save.remove('manual-1');
    results.clear = Save.clear('quick');
    results.continue = Game.continueGame();
    // Demo start should not create normal save writes.
    results.newGame = Game.newGame(1, { intro:false });
    results.after = JSON.stringify([...store.entries()].sort());
    results.unchanged = results.after === before;
    results.storeKeys = [...store.keys()].sort();
    console.log(JSON.stringify(results));
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: process.cwd(), encoding: 'utf8', timeout: 30000 });
  return r;
}

test('DEMO-ACCESS-01: valid demo room isolates preseeded normal saves', () => {
  const r = runDemo('?room=loc_arena_ares&demo=1');
  assert.equal(r.status, 0, (r.stderr || '') + '\n' + (r.stdout || ''));
  const out = JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
  assert.equal(out.isDemo, true);
  assert.equal(out.demoRoom, 'loc_arena_ares');
  assert.equal(out.save, false);
  assert.equal(out.saveSilent, false);
  assert.equal(out.load, false);
  assert.equal(out.import, false);
  assert.equal(out.remove, false);
  assert.equal(out.clear, false);
  assert.equal(out.continue, false);
  assert.equal(out.unchanged, true);
});

test('DEMO-ACCESS-01: unknown demo room id keeps normal saves isolated', () => {
  const r = runDemo('?room=bad_room&demo=1');
  assert.equal(r.status, 0, (r.stderr || '') + '\n' + (r.stdout || ''));
  const out = JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
  // Invalid room id is rejected as a playable demo room, but save isolation remains on.
  assert.equal(out.isDemo, true);
  assert.equal(out.demoRoom, null);
  assert.equal(out.save, false);
  assert.equal(out.load, false);
  assert.equal(out.import, false);
  assert.equal(out.remove, false);
  assert.equal(out.clear, false);
  assert.equal(out.continue, false);
  assert.equal(out.unchanged, true);
});

test('DEMO-ACCESS-01: normal mode is not demo and can read preseeded save slot', () => {
  const code = `
    const store = new Map();
    store.set('echo7_save_v3:slots:solo:manual-1', JSON.stringify({v:3,t:1000,act:1,player:{level:2,access:1,hero:'noa',location:'loc_main',pos:{x:1,z:2},attrs:{str:5,dex:5,int:5,con:5,per:5,cha:5},hp:10,hpMax:10,maxHp:10,credits:77,inv:{},gear:{},gears:{},members:{},activeMember:'noa'},inv:{medkit:1},droneBay:[],quests:{},flags:{},knowledge:{},storyChecks:{},world:{night:false,stationMap:{}},stats:{dialogs:0,checks:0},log:[]}));
    globalThis.localStorage = { getItem:k=>store.has(k)?store.get(k):null, setItem:(k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k) };
    globalThis.location = { search:'' };
    globalThis.window = globalThis;
    globalThis.document = { getElementById:()=>null, body:{classList:{toggle(){},add(){},remove(){}}}, querySelector:()=>null, querySelectorAll:()=>[] };
    const { Save } = await import('./src/core.js');
    const info = Save.info();
    console.log(JSON.stringify({ isDemo: Save.isDemo(), demoRoom: Save.demoRoom(), hasInfo: !!info, infoId: info?.id || null, credits: info?.data?.player?.credits ?? null }));
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: process.cwd(), encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, (r.stderr || '') + '\n' + (r.stdout || ''));
  const out = JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
  assert.equal(out.isDemo, false);
  assert.equal(out.demoRoom, null);
  assert.equal(out.hasInfo, true);
  assert.equal(out.infoId, 'manual-1');
});
