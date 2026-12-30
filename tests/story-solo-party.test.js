import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
globalThis.window={};
const store=new Map();
globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
const {Game,State,PartyGroups,Progress,Save,Items}=await import('../src/core.js');
const {CONFIG}=await import('../src/data.js');

test('fresh story only Noah, unchanged inventory and no phantom XP recipient',()=>{
  store.clear();
  assert.equal(Game.newGame(1,{intro:false}),true);
  assert.deepEqual(State.inv,CONFIG.player.startInv);
  assert.deepEqual(PartyGroups.roster(),['noa']);
  const group=PartyGroups.sync({initialize:true});
  assert.deepEqual(Object.keys(group.participants),['noa']);
  assert.equal(Items.member('test_mate'),null);
  Progress.partyXp(7);
  assert.equal(State.player.xp,7);
  assert.equal(Items.member('test_mate'),null);
  State.flags.uni7_joined=true;
  assert.deepEqual(PartyGroups.roster(),['noa','uni7']);
  assert.deepEqual(Object.keys(PartyGroups.sync().participants),['noa','uni7']);
});

test('explicit old saved test companion remains restorable, then new campaign is solo again',()=>{
  store.clear();Game.newGame(1,{intro:false});
  const old=JSON.parse(Save.serialize());
  old.player.members={test_mate:{level:1,xp:3,attrs:{...CONFIG.player.attrs},hp:20,hpMax:26,maxHp:26}};
  old.player.gears={test_mate:{body:'cf_vest',handR:'cf_sting'}};
  const before=structuredClone(old);
  assert.equal(Save.apply(old),true);
  assert.deepEqual(old,before);
  assert.deepEqual(PartyGroups.roster(),['noa','test_mate']);
  assert.equal(State.player.members.test_mate.xp,3);
  assert.ok(PartyGroups.sync({initialize:true}).participants.test_mate);
  assert.equal(Game.newGame(1,{intro:false}),true);
  assert.deepEqual(PartyGroups.roster(),['noa']);
  assert.deepEqual(Object.keys(PartyGroups.sync({initialize:true}).participants),['noa']);
  assert.equal(Items.member('test_mate'),null);
  assert.deepEqual(State.inv,CONFIG.player.startInv);
});

for(const room of ['loc_arena_ares','loc_arena_builds','loc_main']){
  test('isolated demo roster: '+room,()=>{
    const out=spawnSync(process.execPath,['--input-type=module','-e', `
      import assert from 'node:assert/strict';
      globalThis.window={};
      globalThis.location={search:'?demo=1&room=${room}'};
      globalThis.localStorage={getItem(){return null},setItem(){throw Error('unexpected campaign write')},removeItem(){throw Error('unexpected campaign removal')}};
      const {Game,State,PartyGroups,Save}=await import('./src/core.js');
      assert.equal(Save.isDemo(),true);
      assert.equal(Game.newGame(1,{intro:false,demoRoom:'${room}'}),true);
      const expected='${room}'==='loc_main'?['noa']:['noa','test_mate'];
      assert.deepEqual(PartyGroups.roster(),expected);
      assert.deepEqual(Object.keys(PartyGroups.sync({initialize:true}).participants),expected);
      if(expected.length===2)assert.equal(State.player.members.test_mate.level,3);
      else assert.equal(State.player.members?.test_mate,undefined);
      assert.equal(Game.newGame(1,{intro:false,demoRoom:'${room}'}),true);
      assert.deepEqual(PartyGroups.roster(),expected);
    `],{cwd:new URL('../',import.meta.url),encoding:'utf8',timeout:10000});
    assert.equal(out.status,0,out.error?.message||out.stderr);
  });
}
