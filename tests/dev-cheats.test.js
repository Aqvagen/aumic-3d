import test from 'node:test';
import assert from 'node:assert/strict';
const url='http://127.0.0.1:8000/?play=1&demo=1&room=loc_main&dev=1';
globalThis.location={href:url,search:new URL(url).search};
globalThis.window=globalThis;
const storage=new Map([['sentinel-real-campaign','unchanged']]);
globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
const {Game,State,Save,Items,host,setHostMode,Dialogue,Facts,Merchant}=await import('../src/core.js');
const {devCheatsEnabled,devGrantAmount,devGrant,canDevGrant}=await import('../src/core/dev-cheats.js');
const {mountPause}=await import('../src/ui2/pause.js');
const {CONFIG}=await import('../src/data.js');
const {t}=await import('../src/i18n.js');

class E extends EventTarget {
 constructor(tag){super();this.tag=tag;this.children=[];this.tabIndex=0;const names=new Set();this.classList={add:k=>names.add(k),remove:k=>names.delete(k),contains:k=>names.has(k)};}
 set textContent(v){this.text=v;this.children=[]} get textContent(){return (this.text||'')+this.children.map(c=>c.textContent).join('')}
 setAttribute(k,v){this[k]=v}
 appendChild(n){n.parentNode=this;this.children.push(n);return n}
 all(){return [this,...this.children.flatMap(c=>c.all())]} find(id){return this.all().find(n=>n.id===id)}
 closest(sel){if(sel.split(/,\s*/).some(s=>s==='#'+this.id||s==='[hidden]'&&this.hidden||s==='[inert]'&&this.inert))return this;return this.parentNode?.closest(sel)}
 querySelectorAll(sel){return this.all().filter(n=>sel.includes(n.tag+':enabled')&&!n.disabled)}
 querySelector(sel){return this.querySelectorAll(sel)[0]}
 focus(){if(!this.disabled&&!this.closest('[hidden],[inert]'))document.activeElement=this}
 click(){if(!this.disabled&&!this.closest('[hidden],[inert]')){this.focus();this.dispatchEvent(new Event('click'))}}
}
function mount(isBattle=()=>false){const body=new E('body');globalThis.document={body,activeElement:body,createElement:tag=>new E(tag)};return mountPause(body,{isBattle});}
function setUrl(href){globalThis.location={href,search:new URL(href).search}}

test('strict developer opt-in: ordinary local dev and demo, not public/co-op/missing/ambiguous flags; positive integer only',()=>{
 for(const href of [url,'http://localhost:8000/?dev=1','http://[::1]:8000/?dev=1'])assert(devCheatsEnabled(href));
 for(const href of ['http://127.0.0.1:8000/','http://127.0.0.1:8000/?dev=0','http://127.0.0.1:8000/?dev=1&coop=1','https://game.example/?dev=1','https://127.0.0.1.example/?dev=1','http://u:p@127.0.0.1/?dev=1','http://127.0.0.1/?dev=0&dev=1','file:///dev?dev=1'])assert(!devCheatsEnabled(href),href);
 for(const v of [-1,0,NaN,Infinity,1.5,'','1e5','1.1','-1','1000001',null,true,{},[],Number.MAX_SAFE_INTEGER])assert.equal(devGrantAmount(v),null,String(v));
 for(const v of [1,1000,'100',' 2 '])assert.equal(devGrantAmount(v),Number(v));
});

test('actual local demo pause cheat UI grants real wallet and regular level points, no automatic writes, no unauthorized mutations',()=>{
 assert(Save.isDemo());assert.equal(Game.newGame(1,{intro:false}),true);
 const id=Items.activeMemberId(),member=Items.member(id),startCredits=State.player.credits,startXp=member.xp,startLevel=member.level,startPoints=member.points;
 assert.equal(startLevel,1);
 // open and close the exact real pause entry; no default/nav exposure.
 setUrl('http://127.0.0.1:8000/?play=1&demo=1&room=loc_main');const no=mount();no.open();
 assert.equal(no.root.find('pauseCheats'),undefined);assert.equal(devGrant('credits',100,()=>false).ok,false);
 setUrl('https://public.example/?dev=1');const pub=mount();pub.open();assert.equal(pub.root.find('pauseCheats'),undefined);assert.equal(devGrant('xp',100,()=>false).ok,false);
 setUrl(url);
 let battle=false;const page=mount(()=>battle);page.open();
 const root=page.root,entry=root.find('pauseCheats');assert(entry&&!entry.disabled);entry.click();
 assert.equal(root.find('pauseCheatPanel').hidden,false);assert.equal(State.player.credits,startCredits);assert.equal(member.xp,startXp);
 const amount=root.find('cheat-credits-amount');amount.value='-5';root.find('cheat-credits-apply').click();assert.equal(State.player.credits,startCredits);
 root.find('cheat-credits-100').click();amount.value='250';root.find('cheat-credits-apply').click();
 assert.equal(State.player.credits,startCredits+350);
 const xp=root.find('cheat-xp-amount');xp.value=String(CONFIG.player.levelXp(1)-startXp);root.find('cheat-xp-apply').click();
 assert.equal(member.level,2);assert.equal(member.xp,0);assert.equal(member.points,startPoints+1);
 assert(root.find('pauseInfo').textContent.includes(String(startCredits+350)));
 const after=State.player.credits;
 battle=true;assert.equal(canDevGrant(()=>battle),false);assert.equal(devGrant('credits',100,()=>battle).ok,false);root.find('cheat-credits-100').click();assert.equal(State.player.credits,after);
 battle=false;root.find('cheatBack').click();assert(root.find('pauseCheatPanel').hidden);assert(page.isOpen());assert.equal(document.activeElement,entry);
 entry.click();page.close();assert(root.find('pauseCheatPanel').hidden);assert(page.isOpen());page.close();assert(!page.isOpen());
 assert.equal(Save.save(true),false);assert.equal(Save.has(),false);assert.deepEqual([...storage],[['sentinel-real-campaign','unchanged']]);
 assert.equal(devGrant('unsupported',100,()=>false).ok,false);
 assert.equal(devGrant('credits',100,undefined).ok,false);
 setHostMode('net');try{assert.equal(devGrant('credits',100,()=>false).ok,false)}finally{setHostMode('local')}
 assert.equal(State.player.credits,after);
 // Actual Cross registration and existing Vonom merchant consume the granted wallet.
 Facts.set('f_arrival_queue_first_done',true);Facts.set('f_arrival_queue_done',true);
 assert(Dialogue.start('cross.hub'));assert(Dialogue.choose('reg_start'));assert(Dialogue.choose('verify_help'));Dialogue.end();
 assert(State.flags.registered);
 assert(Dialogue.start('vonom.hub'));assert(Dialogue.choose('merchant_trade'));
 const row=Merchant.info('vonom').items.find(i=>i.id==='medkit');
 assert(row&&row.buyPrice>0);
 const wallet=State.player.credits,held=Items.count('medkit');
 assert(Merchant.trade({vendorId:'vonom',itemId:'medkit',action:'buy',quantity:1}).ok);
 assert.equal(State.player.credits,wallet-row.buyPrice);assert.equal(Items.count('medkit'),held+1);
 assert.deepEqual([...storage],[['sentinel-real-campaign','unchanged']]);
});
