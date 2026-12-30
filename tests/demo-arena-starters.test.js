import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

function run(code) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: process.cwd(), encoding: 'utf8', timeout: 30000
  });
  assert.equal(r.status, 0, (r.stderr || '') + '\n' + (r.stdout || ''));
  return JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
}

test('DEMO-STARTERS-01: arena demo presets give playable squad loadouts and keep campaign defaults', () => {
  const out = run(`
    const store = new Map();
    globalThis.localStorage = { getItem:k=>store.has(k)?store.get(k):null, setItem:(k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k) };
    globalThis.window = globalThis;
    globalThis.document = { getElementById:()=>null, body:{classList:{toggle(){},add(){},remove(){}}}, querySelector:()=>null, querySelectorAll:()=>[] };
    globalThis.location = { search:'?room=loc_arena_ares&demo=1' };
    const { Game, State, Save, Items } = await import('./src/core.js');
    const okNew = Game.newGame(1, { intro:false });
    const okPreset = Game.applyDemoArenaPreset('loc_arena_ares');
    const noaGear = Items.gearOf('noa');
    const mateGear = Items.gearOf('test_mate');
    const noaLoadout = Items.loadout('noa');
    const mateLoadout = Items.loadout('test_mate');
    const noa = State.player;
    const mate = State.player.members?.test_mate || null;
    console.log(JSON.stringify({
      okNew, okPreset,
      demo: Save.isDemo(), demoRoom: Save.demoRoom(),
      noa: {
        handR: noaGear.handR, body: noaGear.body, layer: noaGear.layer, head: noaGear.head,
        combatHandR: noaLoadout.weapons?.handR || null,
        combatArmor: noaLoadout.armor || null,
        level: noa.level,
        hpMax: noa.hpMax
      },
      mate: {
        handR: mateGear.handR, body: mateGear.body, layer: mateGear.layer, head: mateGear.head,
        combatHandR: mateLoadout.weapons?.handR || null,
        combatArmor: mateLoadout.armor || null,
        displayName: mate?.displayName || null,
        level: mate?.level || null,
        hpMax: mate?.hpMax || null
      },
      medkit: State.inv?.medkit || 0
    }));
  `);

  assert.equal(out.okNew, true);
  assert.equal(out.okPreset, true);
  assert.equal(out.demo, true);
  assert.equal(out.demoRoom, 'loc_arena_ares');
  // Noa: level-3 demo preset, real ranged weapon + comparable medium armor.
  assert.equal(out.noa.handR, 'pulse_rifle');
  assert.equal(out.noa.body, 'suit_evam4');
  assert.equal(out.noa.layer, 'layer_ap6');
  assert.equal(out.noa.head, 'head_ap');
  assert.equal(out.noa.combatHandR, 'pulserifle');
  assert.equal(out.noa.combatArmor, 'none');
  assert.equal(out.noa.level, 3);
  assert.equal(out.noa.hpMax, 36);
  // Companion: support loadout, no "тестовый" player-facing label.
  assert.equal(out.mate.handR, 'arc_emitter');
  assert.equal(out.mate.body, 'suit_evam4');
  assert.equal(out.mate.layer, 'layer_ap6');
  assert.equal(out.mate.head, 'head_ap');
  assert.equal(out.mate.combatHandR, 'arcemitter');
  assert.equal(out.mate.combatArmor, 'none');
  assert.equal(out.mate.displayName, 'Напарник');
  assert.ok(!String(out.mate.displayName).toLowerCase().includes('тест'));
  assert.equal(out.mate.level, 3);
  assert.equal(out.mate.hpMax, 34);
  assert.ok(out.medkit >= 4);
});

test('DEMO-STARTERS-01: builds arena demo preset is valid separately', () => {
  const out = run(`
    const store = new Map();
    globalThis.localStorage = { getItem:k=>store.has(k)?store.get(k):null, setItem:(k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k) };
    globalThis.window = globalThis;
    globalThis.document = { getElementById:()=>null, body:{classList:{toggle(){},add(){},remove(){}}}, querySelector:()=>null, querySelectorAll:()=>[] };
    globalThis.location = { search:'?room=loc_arena_builds&demo=1' };
    const { Game, State, Items } = await import('./src/core.js');
    const okNew = Game.newGame(1, { intro:false });
    const okPreset = Game.applyDemoArenaPreset('loc_arena_builds');
    const noaGear = Items.gearOf('noa');
    const mateGear = Items.gearOf('test_mate');
    console.log(JSON.stringify({
      okNew, okPreset,
      noaHandR: noaGear.handR, noaBody: noaGear.body, noaLayer: noaGear.layer, noaHead: noaGear.head,
      mateHandR: mateGear.handR, mateBody: mateGear.body, mateLayer: mateGear.layer, mateHead: mateGear.head,
      mateName: State.player.members?.test_mate?.displayName || null,
      noaLevel: State.player.level, mateLevel: State.player.members?.test_mate?.level || null,
      medkit: State.inv?.medkit || 0
    }));
  `);
  assert.equal(out.okNew, true);
  assert.equal(out.okPreset, true);
  assert.equal(out.noaHandR, 'pulse_rifle');
  assert.equal(out.noaBody, 'suit_evam4');
  assert.equal(out.noaLayer, 'layer_ap6');
  assert.equal(out.noaHead, 'head_ap');
  assert.equal(out.mateHandR, 'arc_emitter');
  assert.equal(out.mateBody, 'suit_evam4');
  assert.equal(out.mateLayer, 'layer_ap6');
  assert.equal(out.mateHead, 'head_ap');
  assert.equal(out.mateName, 'Напарник');
  assert.equal(out.noaLevel, 3);
  assert.equal(out.mateLevel, 3);
  assert.ok(out.medkit >= 4);
});

test('DEMO-STARTERS-01: normal campaign and loc_main demo are not changed by arena preset', () => {
  const out = run(`
    const store = new Map();
    globalThis.localStorage = { getItem:k=>store.has(k)?store.get(k):null, setItem:(k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k) };
    globalThis.window = globalThis;
    globalThis.document = { getElementById:()=>null, body:{classList:{toggle(){},add(){},remove(){}}}, querySelector:()=>null, querySelectorAll:()=>[] };

    globalThis.location = { search:'' };
    const { Game, State, Items, Save } = await import('./src/core.js');
    Game.newGame(1, { intro:false });
    const normal = {
      demo: Save.isDemo(),
      noaHandR: Items.gearOf('noa').handR,
      noaBody: Items.gearOf('noa').body,
      mateName: State.player.members?.test_mate?.displayName || null,
      presetApplied: Game.applyDemoArenaPreset('loc_arena_ares')
    };
    const locMainPreset = Game.applyDemoArenaPreset('loc_main');
    const afterLocMain = {
      noaHandR: Items.gearOf('noa').handR,
      noaBody: Items.gearOf('noa').body,
      presetApplied: locMainPreset
    };
    console.log(JSON.stringify({ normal, afterLocMain }));
  `);
  assert.equal(out.normal.demo, false);
  assert.equal(out.normal.noaHandR, 'cf_sting');
  assert.equal(out.normal.noaBody, 'cf_vest');
  assert.equal(out.normal.mateName, null);
  assert.equal(out.normal.presetApplied, false);
  assert.equal(out.afterLocMain.presetApplied, false);
  assert.equal(out.afterLocMain.noaHandR, 'cf_sting');
  assert.equal(out.afterLocMain.noaBody, 'cf_vest');
});

test('DEMO-STARTERS-01: validated demo location and arena preset are visible before loaded event', () => {
  const out = run(`
    const store = new Map();
    globalThis.localStorage = { getItem:k=>store.has(k)?store.get(k):null, setItem:(k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k) };
    globalThis.window = globalThis;
    globalThis.document = { getElementById:()=>null, body:{classList:{toggle(){},add(){},remove(){}}}, querySelector:()=>null, querySelectorAll:()=>[] };

    globalThis.location = { search:'?room=loc_arena_ares&demo=1' };
    const { Game, State, Bus, Items } = await import('./src/core.js');
    let seen = null;
    Bus.on('loaded', () => {
      seen = {
        location: State.player.location,
        noaHandR: Items.gearOf('noa').handR,
        noaBody: Items.gearOf('noa').body,
        noaLevel: State.player.level,
        noaHp: State.player.hp,
        noaHpMax: State.player.hpMax,
        mateHandR: Items.gearOf('test_mate').handR,
        mateName: State.player.members?.test_mate?.displayName || null
      };
    });
    const ok = Game.newGame(1, { intro:false });
    console.log(JSON.stringify({ ok, seen, afterLocation: State.player.location }));
  `);
  assert.equal(out.ok, true);
  assert.deepEqual(out.seen, {
    location: 'loc_arena_ares',
    noaHandR: 'pulse_rifle',
    noaBody: 'suit_evam4',
    noaLevel: 3,
    noaHp: 36,
    noaHpMax: 36,
    mateHandR: 'arc_emitter',
    mateName: 'Напарник'
  });
  assert.equal(out.afterLocation, 'loc_arena_ares');
});

test('DEMO-STARTERS-01: explicit demo room option applies before loaded event and rejects invalid room', () => {
  const out = run(`
    const store = new Map();
    globalThis.localStorage = { getItem:k=>store.has(k)?store.get(k):null, setItem:(k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k) };
    globalThis.window = globalThis;
    globalThis.document = { getElementById:()=>null, body:{classList:{toggle(){},add(){},remove(){}}}, querySelector:()=>null, querySelectorAll:()=>[] };

    globalThis.location = { search:'?room=loc_main&demo=1' };
    const { Game, State, Bus, Items } = await import('./src/core.js');
    let seen = null;
    Bus.on('loaded', () => {
      seen = {
        location: State.player.location,
        noaHandR: Items.gearOf('noa').handR,
        mateHandR: Items.gearOf('test_mate').handR
      };
    });
    const ok = Game.newGame(1, { intro:false, demoRoom:'loc_arena_builds' });
    const invalid = Game.newGame(1, { intro:false, demoRoom:'not_whitelisted' });
    console.log(JSON.stringify({ ok, seen, invalid, locationAfterInvalid: State.player.location }));
  `);
  assert.equal(out.ok, true);
  assert.deepEqual(out.seen, {
    location: 'loc_arena_builds',
    noaHandR: 'pulse_rifle',
    mateHandR: 'arc_emitter'
  });
  assert.equal(out.invalid, false);
  // Invalid explicit demo request must not mutate state.
  assert.equal(out.locationAfterInvalid, 'loc_arena_builds');
});

test('DEMO-INVENTORY-01: arena demo has curated inventory only, equip semantics preserved, baselines exact', () => {
  const out = run(`
    const store = new Map();
    globalThis.localStorage = { getItem:k=>store.has(k)?store.get(k):null, setItem:(k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k) };
    globalThis.window = globalThis;
    globalThis.document = { getElementById:()=>null, body:{classList:{toggle(){},add(){},remove(){}}}, querySelector:()=>null, querySelectorAll:()=>[] };

    function snapshotArena(room) {
      globalThis.location = { search:'?room=' + room + '&demo=1' };
      return import('./src/core.js?inv_' + room).then(({ Game, State, Items, Save }) => {
        Game.newGame(1, { intro:false });
        const inv = { ...(State.inv || {}) };
        const keys = Object.keys(inv).sort();
        const noaGear = Items.gearOf('noa');
        const mateGear = Items.gearOf('test_mate');
        const equipped = [...Object.values(noaGear), ...Object.values(mateGear)].filter(Boolean);
        const equippedInInv = equipped.filter(id => (inv[id] || 0) > 0);
        const canEquipScatter = Items.equip('scattergun', 'handR', 'noa');
        return {
          room,
          demo: Save.isDemo(),
          keys,
          inv,
          total: keys.reduce((s,k)=>s + Number(inv[k] || 0), 0),
          equippedInInv,
          canEquipScatter,
          handRAfterEquip: Items.gearOf('noa').handR,
          scatterAfterEquip: State.inv.scattergun || 0,
          pulseAfterEquip: State.inv.pulse_rifle || 0,
          medBefore: 4,
          medUse: Items.use('medkit', 'noa'),
          medAfter: State.inv.medkit || 0
        };
      });
    }

    const ares = await snapshotArena('loc_arena_ares');
    const builds = await snapshotArena('loc_arena_builds');

    // Normal campaign baseline
    const storeN = new Map();
    globalThis.localStorage = { getItem:k=>storeN.has(k)?storeN.get(k):null, setItem:(k,v)=>storeN.set(k,String(v)), removeItem:k=>storeN.delete(k) };
    globalThis.location = { search:'' };
    const normal = await import('./src/core.js?inv_normal').then(({ Game, State, Save }) => {
      Game.newGame(1, { intro:false });
      return { demo: Save.isDemo(), inv: { ...(State.inv || {}) }, location: State.player.location };
    });

    // loc_main demo baseline (same startInv, demo isolated)
    const storeM = new Map();
    globalThis.localStorage = { getItem:k=>storeM.has(k)?storeM.get(k):null, setItem:(k,v)=>storeM.set(k,String(v)), removeItem:k=>storeM.delete(k) };
    globalThis.location = { search:'?room=loc_main&demo=1' };
    const main = await import('./src/core.js?inv_main').then(({ Game, State, Save }) => {
      Game.newGame(1, { intro:false });
      return { demo: Save.isDemo(), inv: { ...(State.inv || {}) }, location: State.player.location };
    });

    console.log(JSON.stringify({ ares, builds, normal, main }));
  `);

  const expectedInv = {
    grenade_flash: 2,
    grenade_frag: 2,
    grenade_thermal: 1,
    medkit: 4,
    scattergun: 1
  };
  for (const arena of [out.ares, out.builds]) {
    assert.equal(arena.demo, true);
    assert.deepEqual(arena.keys, ['grenade_flash', 'grenade_frag', 'grenade_thermal', 'medkit', 'scattergun']);
    assert.deepEqual(arena.inv, expectedInv);
    assert.equal(arena.total, 10);
    assert.deepEqual(arena.equippedInInv, []);
    assert.equal(arena.canEquipScatter, true);
    assert.equal(arena.handRAfterEquip, 'scattergun');
    assert.equal(arena.scatterAfterEquip, 0);
    assert.equal(arena.pulseAfterEquip, 1);
    assert.equal(arena.medUse, true);
    assert.equal(arena.medAfter, 3);
  }

  assert.equal(out.normal.demo, false);
  assert.equal(out.main.demo, true);
  assert.equal(out.normal.location, 'loc_main');
  assert.equal(out.main.location, 'loc_main');
  assert.deepEqual(out.normal.inv, out.main.inv);
  // Exact campaign baseline (full dev startInv) preserved.
  assert.equal(Object.keys(out.normal.inv).length, 125);
  assert.equal(Object.values(out.normal.inv).reduce((s,n)=>s+Number(n||0), 0), 150);
  assert.equal(out.normal.inv.medkit, 10);
  assert.equal(out.normal.inv.scattergun, 1);
  assert.equal(out.normal.inv.pulse_rifle, 1);
  assert.equal(out.normal.inv.drone_base, 1);
});

test('DEMO-END-01: restart resets actual demo state after a dirty encounter, without save writes',()=>{
 const out=run(`
  const store=new Map();globalThis.localStorage={getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
  globalThis.window=globalThis;
  globalThis.document={getElementById:()=>null, body:{classList:{toggle(){},add(){},remove(){}}}, querySelector:()=>null, querySelectorAll:()=>[]};
  globalThis.location={search:'?room=loc_arena_ares&demo=1'};
  const {Game,State,Save,Items}=await import('./src/core.js');
  Game.newGame(1,{intro:false,demoRoom:'loc_arena_ares'});
  State.player.hp=1; State.player.hpMax=1; State.inv.medkit=0; State.inv.grenade_frag=99;
  State.player.gear.handR='knife'; State.flags.f_arrival_security_alert=true; State.flags.f_demo_dirty=true;
  State.world.arrivalSecurity={stage:'combat'};
  const ok=Game.newGame(1,{intro:false,demoRoom:'loc_arena_ares'});
  console.log(JSON.stringify({ok,hp:State.player.hp,max:State.player.hpMax,mate:Items.member('test_mate').hp,inv:State.inv,gear:Items.gearOf('noa').handR,mateGear:Items.gearOf('test_mate').handR,flag:!!State.flags.f_demo_dirty,alert:!!State.flags.f_arrival_security_alert,security:State.world.arrivalSecurity??null,location:State.player.location,write:Save.save(),size:store.size}));
 `);
 assert.equal(out.ok,true);assert.deepEqual([out.hp,out.max,out.mate],[36,36,34]);
 assert.deepEqual(out.inv,{medkit:4,scattergun:1,grenade_frag:2,grenade_flash:2,grenade_thermal:1});
 assert.deepEqual([out.gear,out.mateGear],['pulse_rifle','arc_emitter']);assert.equal(out.flag,false);assert.equal(out.alert,false);assert.equal(out.security,null);assert.equal(out.location,'loc_arena_ares');assert.equal(out.write,false);assert.equal(out.size,0);
});
