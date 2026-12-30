import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/data.js';
import { t } from '../src/i18n.js';
import { mountMenu, demoReturnHref, routeDemoMenuAction } from '../src/ui2/menu.js';
import { readFileSync } from 'node:fs';
import { mountSaveSlots } from '../src/ui2/save-slots.js';

globalThis.window = Object.assign(new EventTarget(), { innerWidth: 0, innerHeight: 0 });
const { mountPause } = await import('../src/ui2/pause.js');
const { mountPanels } = await import('../src/ui2/panels.js');
const { mountSettings } = await import('../src/ui2/settings.js');
const { Game, Save } = await import('../src/core.js');
const storage = new Map();
globalThis.localStorage = {
  getItem: k => storage.get(k) ?? null,
  setItem: (k,v) => storage.set(k,String(v)),
  removeItem: k => storage.delete(k)
};
globalThis.requestAnimationFrame = () => 1;
globalThis.cancelAnimationFrame = () => {};

class Element extends EventTarget {
  constructor(tag) {
    super();
    this.tag = tag;
    this.children = [];
    this.style = { setProperty() {} };
    this.dataset = {};
    this.tabIndex = 0;
    const names = new Set();
    this.classList = { add: k => names.add(k), remove: k => names.delete(k),
      contains: k => names.has(k), toggle: (k,v) => v ? names.add(k) : names.delete(k) };
  }
  set textContent(v) { this.text = v; this.children = []; }
  get textContent() { return (this.text ?? '') + this.children.map(c => c.textContent).join(''); }
  setAttribute(k,v) { this[k] = v; }
  appendChild(n) { this.children.push(n); n.parentNode = this; return n; }
  removeChild(n) { this.children.splice(this.children.indexOf(n),1); n.parentNode = null; }
  all() { return [this, ...this.children.flatMap(c => c.all())]; }
  find(id) { return this.all().find(n => n.id === id); }
  contains(node) { return this.all().includes(node); }
  get isConnected(){return !!globalThis.document?.body?.contains(this);}
  closest(sel) {
    if (sel.split(/,\s*/).some(s => s === '#' + this.id || s === '[hidden]' && this.hidden || s === '[inert]' && this.inert)) return this;
    return this.parentNode?.closest(sel);
  }
  querySelectorAll(sel) {
    return this.all().filter(n => sel === '[data-track]' ? n.dataset.track != null :
      sel.includes(n.tag + ':enabled') && !n.disabled);
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0]; }
  focus() { if (!this.disabled && !this.closest('[hidden],[inert]')) document.activeElement = this; }
  click() {
    if (this.disabled || this.closest('[hidden],[inert]')) return;
    this.focus();
    this.dispatchEvent(new Event('click'));
  }
  canPlayType() { return ''; }
  load() {}
  getContext() { return { setTransform() {} }; }
}
function setup() {
  storage.clear();
  const body = new Element('body');
  globalThis.document = Object.assign(new EventTarget(), {
    body, activeElement: body, createElement: tag => new Element(tag), createTextNode: () => new Element('text')
  });
  return body;
}
function key(listener, target, value, shiftKey = false) {
  const e = Object.assign(new Event('keydown', { cancelable:true }), { key:value, code:value, shiftKey });
  Object.defineProperty(e, 'target', { value:target });
  listener.dispatchEvent(e);
  return e.defaultPrevented;
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const row = (ui,id) => ui.root.all().find(n => n.dataset.slot === id);
const confirm = ui => ui.root.all().find(n => n.className === 'slots-confirm');

test('ASTRA-04Z menu: primary action follows the latest slot, including deletion, and returns focus', () => {
  const host = setup();
  host.id = 'ui2-menu';
  const buttons = [], commands = [];
  const menu = mountMenu(host, { onAction: a => commands.push(a) });
  try {
    buttons.push(...menu.root.all().filter(n => n['data-test']));
    const [start, resume, load] = buttons;
    menu.focus();
    assert.equal(document.activeElement,start);
    assert.match(start.className,/primary/);
    menu.setSave('A');
    menu.focus();
    assert.equal(document.activeElement,resume);
    assert.match(resume.className,/primary/);
    assert.doesNotMatch(start.className,/primary/);
    resume.click();
    menu.setSave(null);
    assert.equal(document.activeElement,start);
    key(document,start,'ArrowDown');
    assert.equal(document.activeElement,load);
    resume.click();
    load.click();
    assert.deepEqual(commands,['continue','load']);
    const slots = mountSaveSlots(new Element('section'), { list: () => [] });
    slots.open('load');
    assert.equal(host.inert,true);
    slots.close();
    assert.equal(host.inert,false);
    assert.equal(document.activeElement,load);
  } finally { menu.destroy(); }
});

test('ASTRA-04Z pause: skip unavailable load, cancel exit and return from settings without unpausing', () => {
  const host = setup();
  Game.newGame(1,{intro:false});
  for (const s of Save.slots()) if (s.status !== 'empty') Save.remove(s.id);
  const settings = mountSettings(host,{ api: () => ({ params:CONFIG.defaults }) });
  const changes = [];
  const pause = mountPause(host,{ onOpenChange: () => changes.push(pause.isOpen()), onSettings:settings.open });
  pause.open();
  assert.equal(document.activeElement,host.find('pauseResume'));
  const save = host.find('pauseSave'), prefs = host.find('pauseSettings');
  assert.equal(host.find('pauseLoad').disabled,true);
  key(save.parentNode,save,'ArrowDown');
  assert.equal(document.activeElement,prefs);
  prefs.click();
  assert.equal(pause.root.inert,true);
  assert.ok(pause.isOpen() && settings.isOpen());
  key(settings.root,document.activeElement,'Escape');
  assert.equal(document.activeElement,prefs);
  assert.equal(pause.root.inert,false);
  const exit = host.find('pauseMenu');
  exit.click();
  const box = confirm(pause);
  assert.equal(document.activeElement,box.children[2]);
  key(pause.root,box.children[2],'Tab');
  assert.equal(document.activeElement,box.children[1]);
  key(pause.root,box.children[1],'Escape');
  assert.equal(document.activeElement,exit);
  assert.deepEqual(changes,[true]);
  key(pause.root,exit,'Escape');
  assert.deepEqual(changes,[true,false]);
});

test('ASTRA-04Z settings: arrow tabs, independent volumes, real parameter values, persistence and reopen', () => {
  const host = setup();
  const params = { ...CONFIG.defaults, profile:'opt', fps:45, vol:.4, aiProfile:'normal' };
  const calls = [];
  const ui = mountSettings(host,{ api: () => ({ params, setParam(k,v) { params[k] = v; calls.push([k,v]); } }) });
  const tab = id => host.find('settingsTab-' + id);
  const change = (id,k,v,type = 'change') => {
    const c = host.find(id);
    assert.ok(!c.closest('[hidden]'));
    c[k] = v;
    c.dispatchEvent(new Event(type));
  };
  ui.open();
  assert.equal(document.activeElement,tab('graphics'));
  assert.equal(host.find('setFps').value,'45');
  assert.ok(Array.from(host.find('setProfile').children).some(o=>o.value==='ultra'));
  assert.ok(Array.from(host.find('setProfile').children).some(o=>o.value==='ultra2'));
  change('setProfile','value','ultra2');
  change('setProfile','value','ultra');
  change('setProfile','value','max');
  change('setFps','value','0');
  key(tab('graphics'),tab('graphics'),'ArrowRight');
  assert.equal(document.activeElement,tab('audio'));
  assert.equal(tab('audio')['aria-selected'],'true');
  assert.equal(host.find('settingsPage-graphics').hidden,true);
  change('setVol','value','72','input');
  change('plVol','value','23','input');
  assert.equal(JSON.parse(storage.get(CONFIG.settingsKey + '_player')).volume,.23);
  assert.equal(host.find('h2dAudio').volume,.23);
  tab('battle').click();
  change('setAi','value','hard');
  host.find('setFastEnemyMode').click();
  tab('ui').click();
  change('setBigFont','checked',true);
  change('setScan','checked',false);
  assert.deepEqual(JSON.parse(storage.get(CONFIG.settingsKey + '_view')),{ font:true,scan:false });
  assert.deepEqual(calls,[['profile','ultra2'],['profile','ultra'],['profile','max'],['fps',0],['vol',.72],['aiProfile','hard'],['fastEnemyMode',2]]);
  host.find('settingsClose').click();
  params.profile = 'potato';
  ui.open();
  assert.equal(document.activeElement,tab('ui'));
  assert.equal(host.find('setProfile').value,'potato');
  key(ui.root,host.find('setScan'),'Tab');
  assert.equal(document.activeElement,host.find('settingsClose'));
});

test('ASTRA-04Z slots: distinguish valid/corrupt saves, protect quick and running game, preserve import payload', async () => {
  const host = setup(), sent = [];
  const list = [
    { id:'manual-1', kind:'manual', status:'empty' },
    { id:'manual-2', kind:'manual', status:'corrupt' },
    { id:'auto-1', kind:'auto', status:'ready', time:new Date(500), level:2 },
    { id:'quick', kind:'quick', status:'ready', time:new Date(200), level:1 }
  ];
  const ui = mountSaveSlots(host,{ list: () => list, perform(...args) { sent.push(args); return {ok:true}; } });
  ui.open('load',{ replaceSession:true });
  assert.equal(document.activeElement,row(ui,'auto-1').children[1]);
  assert.ok(row(ui,'auto-1').textContent.includes(t('slots.newest')));
  assert.equal(row(ui,'manual-2').children[1].disabled,true);
  row(ui,'auto-1').children[1].click();
  assert.ok(confirm(ui).textContent.includes(t('slots.progress_loss')));
  ui.close();
  assert.equal(ui.isOpen(),true);
  assert.deepEqual(sent,[]);
  row(ui,'auto-1').children[1].click();
  confirm(ui).children[1].click();
  await tick();
  ui.open('save');
  assert.equal(row(ui,'auto-1'),undefined);
  row(ui,'quick').children[1].click();
  assert.equal(sent.length,1);
  confirm(ui).children[1].click();
  await tick();
  ui.open('import',{ replaceSession:true,text:'file' });
  assert.equal(row(ui,'quick'),undefined);
  row(ui,'manual-2').children[1].click();
  assert.ok(confirm(ui).textContent.includes(t('slots.progress_loss')));
  confirm(ui).children[1].click();
  await tick();
  assert.deepEqual(sent,[['load','auto-1',false,null],['save','quick',false,null],['import','manual-2',true,'file']]);
});

test('ASTRA-04Z slots: pending dispatch cannot be duplicated or redirected, failure allows retry', async () => {
  const host = setup();
  let resolve, count = 0;
  const ui = mountSaveSlots(host,{ list: () => [{id:'manual-1',kind:'manual',status:'empty'}],
    perform() { count++; return new Promise(r => { resolve = r; }); } });
  ui.open('save');
  const action = row(ui,'manual-1').children[1];
  action.click();
  action.dispatchEvent(new Event('click'));
  ui.close();
  ui.open('import');
  assert.equal(count,1);
  assert.ok(ui.isOpen());
  resolve(false);
  await tick();
  assert.equal(document.activeElement,action);
  assert.ok(ui.root.textContent.includes(t('slots.error')));
  action.click();
  resolve(true);
  await tick();
  assert.equal(count,2);
  assert.equal(ui.isOpen(),false);
});

test('DEMO-RETURN-01: demoReturnHref removes demo params and preserves unrelated settings/origin', () => {
  assert.equal(
    demoReturnHref('https://example.test/game/index.html?room=loc_arena_ares&demo=1&play=1&open=journal&lang=ru&debug=1#hud'),
    'https://example.test/game/index.html?lang=ru&debug=1#hud'
  );
  const cleaned = new URL(demoReturnHref('http://127.0.0.1:8000/?demo=1&room=bad_room&play=1&open=terminal'));
  assert.equal(cleaned.origin + cleaned.pathname, 'http://127.0.0.1:8000/');
  assert.equal(cleaned.search, '');
  assert.equal(
    demoReturnHref('https://example.test/?lang=ru&foo=bar'),
    'https://example.test/?lang=ru&foo=bar'
  );
});

test('DEMO-RETURN-01: normal menu demo list back closes list without navigation', () => {
  const host = setup();
  host.id = 'ui2-menu';
  const navigations = [];
  const menu = mountMenu(host, {
    onAction: () => {},
    demoMode: false,
    demoIsolated: false,
    navigate: (url) => navigations.push(url),
  });
  try {
    const byAction = (action) => menu.root.all().find(n => n['data-test'] === action);
    assert.ok(byAction('demo'));
    byAction('demo').click();
    assert.ok(byAction('demo-back'));
    assert.equal(menu.isDemoList(), true);
    byAction('demo-back').click();
    assert.equal(menu.isDemoList(), false);
    assert.deepEqual(navigations, []);
    assert.ok(byAction('start'));
    assert.ok(byAction('continue'));
  } finally { menu.destroy(); }
});

test('DEMO-RETURN-01: demo-isolated menu back navigates to normal title and keeps no campaign writes', () => {
  const host = setup();
  host.id = 'ui2-menu';
  storage.clear();
  const before = JSON.stringify([...storage.entries()].sort());
  const navigations = [];
  globalThis.location = { href: 'https://example.test/index.html?room=loc_arena_ares&demo=1&play=1&open=journal&lang=ru' };
  const menu = mountMenu(host, {
    onAction: () => { throw new Error('menu action must not fire for demo-back navigation'); },
    demoMode: true,
    demoIsolated: true,
    navigate: (url) => navigations.push(url),
  });
  try {
    const byAction = (action) => menu.root.all().find(n => n['data-test'] === action);
    assert.ok(byAction('demo-back'));
    assert.equal(menu.isDemoList(), true);
    assert.equal(byAction('new'), undefined);
    assert.equal(byAction('continue'), undefined);
    byAction('demo-back').click();
    assert.deepEqual(navigations, ['https://example.test/index.html?lang=ru']);
    assert.equal(JSON.stringify([...storage.entries()].sort()), before);
  } finally { menu.destroy(); }
});

test('DEMO-RETURN-01: invalid demo isolation still exposes return to normal title', () => {
  const host = setup();
  host.id = 'ui2-menu';
  const navigations = [];
  globalThis.location = { href: 'http://127.0.0.1:8000/?room=bad_room&demo=1&play=1&open=terminal&mode=photo' };
  const menu = mountMenu(host, {
    onAction: () => {},
    demoMode: false,
    demoIsolated: true,
    navigate: (url) => navigations.push(url),
  });
  try {
    const byAction = (action) => menu.root.all().find(n => n['data-test'] === action);
    assert.ok(byAction('demo-back'), 'invalid demo isolation must show demo list with back action');
    menu.back();
    assert.deepEqual(navigations, ['http://127.0.0.1:8000/?mode=photo']);
  } finally { menu.destroy(); }
});

test('DEMO-ENTRY-MENU-QA-02: normal menu exposes arena demo entry and both polygons without dev', () => {
  const host = setup();
  host.id = 'ui2-menu';
  const menu = mountMenu(host, { onAction: () => {}, demoMode: false, demoIsolated: false });
  try {
    const byAction = (action) => menu.root.all().find(n => n['data-test'] === action);
    const demo = byAction('demo');
    assert.ok(demo, 'main menu must expose demo/arena entry');
    assert.match(demo.textContent, /Арены/, 'demo entry label must make arenas discoverable');
    assert.match(demo.textContent, /ARES/, 'demo entry hint must mention ARES');
    assert.match(demo.textContent, /полигон/, 'demo entry hint must mention polygon');
    demo.click();
    assert.ok(byAction('demo-ares'), 'ARES arena scenario must be available without dev');
    assert.ok(byAction('demo-builds'), 'builds polygon scenario must be available without dev');
    assert.ok(byAction('demo-arrival'), 'arrival scenario remains available');
    assert.equal(byAction('new'), undefined, 'demo submenu replaces main actions');
  } finally { menu.destroy(); }
});

test('DEMO-ENTRY-MENU-QA-02: actual arena button routes to auto-start URL and isolated real core scenario',async()=>{
 const indexSource=readFileSync(new URL('../src/ui2/index.js',import.meta.url),'utf8');
 const engineSource=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8');
 assert.match(indexSource,/routeDemoMenuAction\(action,/);
 assert.match(indexSource,/Game\.newGame\(1, \{ intro: false, demoRoom: roomId \}\)/);
 assert.match(engineSource,/get\('play'\)\) playWhenReady\(\)/);
 assert.match(engineSource,/if \(player\.ready\) \{ UI\.startNew\(1, \{ intro: false \}\)/);
 for(const [button,room] of [['demo-ares','loc_arena_ares'],['demo-builds','loc_arena_builds']]){
  const host=setup();host.id='ui2-menu';
  storage.set('campaign_fixture','untouched');
  const before=JSON.stringify([...storage.entries()]);
  globalThis.location=new URL('http://127.0.0.1:8000/?lang=ru&newrender&open=journal');
  let nav=null;
  const startDemo=()=>{throw new Error('campaign session must not start demo in-place');};
  const action=a=>routeDemoMenuAction(a,{href:location.href,startDemo,navigate:href=>{nav=href;}});
  const menu=mountMenu(host,{onAction:action,demoMode:false,demoIsolated:false});
  try{
   const byTest=id=>menu.root.all().find(n=>n['data-test']===id);
   byTest('demo').click();byTest(button).click();
   assert.ok(nav,'actual menu click navigated');
  }finally{menu.destroy();}
  globalThis.location=new URL(nav);
  assert.equal(location.searchParams.get('room'),room);
  assert.equal(location.searchParams.get('demo'),'1');
  assert.equal(location.searchParams.get('play'),'1','selected arena must bypass second title page');
  assert.equal(location.searchParams.has('open'),false);
  assert.equal(location.searchParams.get('lang'),'ru');
  assert.equal(location.searchParams.has('newrender'),true);
  const {Game:DemoGame,Save:DemoSave,State:DemoState}=await import('../src/core.js?demo-entry='+room);
  assert.equal(DemoSave.isDemo(),true);
  assert.equal(DemoSave.demoRoom(),room);
  // The actual engine's ready auto-start delegates to UI.startDemo for
  // Save.demoRoom; UI.startDemo uses exactly this core call.
  assert.equal(DemoGame.newGame(1,{intro:false,demoRoom:DemoSave.demoRoom()}),true);
  assert.equal(DemoState.started,true);
  assert.equal(DemoState.player.location,room);
  assert.equal(DemoState.player.level,3);
  assert.equal(DemoState.player.members.test_mate.level,3);
  assert.equal(DemoSave.save(),false);
  assert.equal(JSON.stringify([...storage.entries()]),before);
  let restarted=null;
  routeDemoMenuAction('demo:'+room,{href:location.href,startDemo:id=>{restarted=id;},navigate:()=>assert.fail('same-demo restart must not reload')});
  assert.equal(restarted,room);
 }
});

test('approved About copy, verified version and credits, real title/pause entry and focus restoration',testContext=>{
 const host=setup(),menuHost=new Element('section');menuHost.id='ui2-menu';host.appendChild(menuHost);
 const panels=mountPanels(host,{api:()=>({})});
 const menu=mountMenu(menuHost,{onAction:a=>{assert.equal(a,'about');panels.openCredits()}});
 testContext.after(()=>menu.destroy());
 const pause=mountPause(host,{onAbout:()=>panels.openCredits()});
 const body=host.find('creditsBody'),root=host.find('credits'),close=host.find('creditsClose');
 const exact=[
  'Научно-фантастическая изометрическая CRPG с пошаговыми сражениями, действие которой происходит в 2287 году.',
  'Человечество вышло за пределы Солнечной системы. Освоение других звёзд превратилось в отрасль промышленности, а во владениях мегакорпораций стали появляться целые общества, оторванные от привычной жизни на Земле.',
  'Одно из них существует внутри астероида в системе AU Microscopii. Почти в 32 световых годах от Земли находится R-7, станция, на которой соседствуют добывающая промышленность и передовые научные исследования.',
  'За контроль над R-7 соперничают люди, которым при этом необходимо жить и работать рядом. Какими бы ни были их разногласия, все они зависят от одного реактора, одних запасов воды и воздуха. У конфликта здесь есть предел, за которым никто не останется победителем.',
  'В этом замкнутом мире разворачивается история AU-MIC. Игроку предстоит исследовать станцию и познакомиться с теми, чьи решения определяют её будущее.'
 ];
 const story=body.innerHTML.match(/<section class="credits-story">([\s\S]*?)<\/section>/)[1];
 assert.match(story,/<h3>AU-MIC<\/h3>/);
 assert.deepEqual([...story.matchAll(/<p(?: class="credits-lead")?>([^<]+)<\/p>/g)].map(x=>x[1]),exact);
 const version=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version;
 assert.equal(t('credits.version_v'),version);assert(body.innerHTML.includes('0.1.0'));assert(body.innerHTML.includes('Pre-alpha (внутреннее тестирование)'));
 assert.match(body.innerHTML,/href="https:\/\/github\.com\/Aqvagen" target="_blank" rel="noopener noreferrer">Vasilev Roman<\/a>/);
 for(const name of ['Мика','Астра','DeepSeek','OpenCode','Gemini','Magnitude'])assert(body.innerHTML.includes('<dt>'+name+'</dt>'));
 assert.equal(root.inert,true);
 const about=menu.root.all().find(n=>n['data-test']==='about');assert(about);
 about.click();assert(panels.isOpen('credits'));assert.equal(root.inert,false);assert(menuHost.inert);assert.equal(document.activeElement,close);
 panels.closeCredits();assert(!panels.isOpen('credits'));assert(root.inert);assert.equal(menuHost.inert,false);assert.equal(document.activeElement,about);
 pause.open();const aboutPause=host.find('pauseAbout');assert(aboutPause);aboutPause.click();
 assert(pause.isOpen());assert(panels.isOpen('credits'));assert(pause.root.inert);assert.equal(document.activeElement,close);
 panels.closeCredits();assert(pause.isOpen());assert(!pause.root.inert);assert.equal(document.activeElement,aboutPause);pause.close();
});
