import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {runInNewContext} from 'node:vm';
const root=process.cwd();
const settings=readFileSync(process.env.R7_SETTINGS_CANDIDATE||resolve(root,'src/ui2/settings.js'),'utf8');
const start=settings.indexOf('  const tracks ='),end=settings.indexOf('  function loadView()',start);
assert.ok(start>=0&&end>start);
const text=settings.slice(start,end).replace('import.meta.url',JSON.stringify(pathToFileURL(resolve(root,'src/ui2/settings.js')).href));
const AUDIO=JSON.parse(readFileSync(resolve(root,'assets/data/audio.json'),'utf8'));
const tick=()=>new Promise(r=>setImmediate(r));
function fixture(){
 const events=[],requests=[],stores=[];
 const el=()=>({children:[],dataset:{},classList:{toggle(){}},listeners:{},setAttribute(){},appendChild(n){this.children.push(n)},querySelectorAll(){return this.children.filter(n=>n.dataset.track!=null)},addEventListener(n,cb){this.listeners[n]=cb},click(){this.listeners.click?.()}});
 const audio={...el(),ended:false,volume:.55,load(){this.ended=false;events.push('load')},play(){events.push('play');return new Promise((resolve,reject)=>requests.push({resolve,reject}))},pause(){events.push('pause')}};
 const ctx={AUDIO,FALLBACK_VOLUME:.55,FORMATS:['ogg','m4a'],MIME:{ogg:'audio/ogg',m4a:'audio/mp4'},document:{createElement:()=>({canPlayType:()=>true})},URL,Store:{get:()=>null,set:(k,v)=>stores.push(JSON.parse(v))},PLAYER_KEY:'settings_player',audio,t:k=>k,el,bPlay:el(),bNext:el(),bPrev:el(),plVol:el(),plVolVal:el(),trackList:el(),nowPlaying:el()};
 runInNewContext(text,ctx);
 return {...ctx,events,requests,stores};
}
test('second manual click before play promise settles pauses instead of starting a duplicate',async()=>{
 const f=fixture();f.bPlay.click();f.bPlay.click();
 assert.deepEqual(f.events,['load','play','pause']);
 f.requests[0].resolve();await tick();assert.equal(f.bPlay.title,'settings.play');
});
test('stale rejection after a rapid change cannot overturn newer manual playback',async()=>{
 const f=fixture();f.bPlay.click();f.trackList.children[1].click();
 assert.deepEqual(f.events,['load','play','load','play']);
 f.requests[1].resolve();await tick();assert.equal(f.bPlay.title,'settings.pause');
 f.requests[0].reject(Error('old source was cancelled'));await tick();assert.equal(f.bPlay.title,'settings.pause');
 assert.equal(f.stores.at(-1).track,1);
});
test('late ended event after pause/source replacement cannot restart manual music; real natural end advances',async()=>{
 const f=fixture();f.bPlay.click();f.requests[0].resolve();await tick();f.bPlay.click();
 f.audio.ended=true;f.audio.listeners.ended();assert.deepEqual(f.events,['load','play','pause']);
 f.bPlay.click();f.requests[1].resolve();await tick();f.trackList.children[3].click();f.requests[2].resolve();await tick();
 assert.equal(f.audio.ended,false);f.audio.listeners.ended();assert.equal(f.stores.at(-1).track,3);
 f.audio.ended=true;f.audio.listeners.ended();assert.equal(f.stores.at(-1).track,4);assert.equal(f.events.at(-1),'play');
 f.requests.at(-1).resolve();await tick();
});