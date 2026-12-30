import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {pathToFileURL} from 'node:url';
const root=pathToFileURL((process.env.AUMIC_GAME_ROOT||new URL('..',import.meta.url).pathname.replace(/^\/(?=[A-Za-z]:)/,''))+'/');
const {createNpcRoomMemory}=await import(new URL('src/world/npc-room-memory.js',root));
const world=readFileSync(new URL('src/world/index.js',root),'utf8');
const engine=readFileSync(new URL('src/engine.js',root),'utf8');
const extract=(s,start,end)=>s.slice(s.indexOf(start),s.indexOf(end,s.indexOf(start)));
const enter=extract(world,'export async function enterRoom(target) {','\n/**').replace('export async','async');
const restore=extract(engine,'async function restoreLocation(request) {','\nlet demoLoadedOnce');
const supersede=world.includes('export function supersedeRoomTransition()')?extract(world,'export function supersedeRoomTransition()','export async function enterRoom(target)').replace('export function','function'):'function supersedeRoomTransition(){return null;}';
const reload=extract(world,'export async function reloadRoom() {','\n/**').replace('export async','async');
assert.ok(enter.includes('if (session.entering) return null')&&restore.includes('if (roomPlace.location !== roomId) await enterRoom(roomId)'));
for(const [mode,target] of [['ordinary','loc_medbay'],['rapid','loc_medbay'],['reload','loc_medbay'],['same-room','loc_main'],['restore-in-flight','loc_medbay']])test(mode+' pending room work: latest save must win without a stale commit',async()=>{
 let release;const firstFetch=new Promise(r=>release=r);
 const oldDoctor={vonom:{departing:true,x:-8,z:1}};
 const savedDoctor={vonom:{arriving:true,x:19,z:9}};
 const initial={loc_main:oldDoctor},loaded={loc_medbay:savedDoctor};
 const calls=[],builds=[];
 const ctx={session:{scene:{},roomId:'loc_main',entering:false,transitionEpoch:0,transitionDone:null},State:{world:{npcRoutines:initial},player:{location:'loc_main'},flags:{}},
  roomPlace:{location:'loc_main',x:0,z:0},currentRoom:{id:'loc_main'},pendingArrival:null,
  ensureRoom:async id=>{if(id==='loc_corridor'||(mode==='reload'&&id==='loc_main'))await firstFetch;return{id}},
  ensureExits:async()=>{},loadedModules:()=>[],loadWorld:async()=>({}),loadR7Slice:async()=>null,
  disposeRoom(){memory.detach();},buildInto(_w,id){builds.push(id);ctx.session.roomId=id;ctx.World.nav.locationAt=()=>id;return{room:{id,level:0},built:{warnings:[]}}},
  getSpawn:()=>({x:1,z:1,facing:0,y:0}),clampToRoom:(_r,x,z)=>({x,z}),
  World:{interactives:{},nav:{locationAt:()=>ctx.session.roomId,resolve:(_,p)=>p},resetNpcRoutines(){}},
  mountedCorpseSignature:'',corpseSignature:()=>'',resumeVonomDeparture:()=>false,npcsSignature:()=>'',roomNPCSignature:'',
  projectArrivalNPCs:()=>[],toast(){},t:x=>x,console:{warn(){}},
  placeHero(p){ctx.State.player.location=p.location;calls.push(p.location)}
 };
 const memory=createNpcRoomMemory({read:id=>ctx.State.world.npcRoutines[id],write:(id,s)=>ctx.State.world.npcRoutines[id]=s,canCapture:()=>!ctx.pendingArrival?.npcRestore});
 memory.bind('loc_main',{snapshot:()=>oldDoctor,restore:()=>1},()=>true);
 // Matches actual engine onEnterRoom: update roomPlace location; placeHero
 // immediately only when pendingArrival is absent.
 ctx.session.onEnterRoom=(spawn,room)=>{ctx.currentRoom=room;ctx.roomPlace={...spawn,location:room.id};if(!ctx.pendingArrival)ctx.placeHero(ctx.roomPlace)};
 runInNewContext(supersede+'\n'+enter+'\n'+reload+'\n'+restore,ctx);
 const oldTransition=mode==='reload'?ctx.reloadRoom():mode==='restore-in-flight'?ctx.restoreLocation({roomId:'loc_corridor',pose:{x:1,z:1},npcRestore:true}):ctx.enterRoom('loc_corridor');
 assert.equal(ctx.session.entering,true);
 ctx.State.world={npcRoutines:loaded};ctx.State.player.location=target;
 const restoreTask=ctx.restoreLocation({roomId:mode==='rapid'?'loc_iron_hub':target,pose:{x:19,z:9},npcRestore:true});
 if(mode==='rapid')await ctx.restoreLocation({roomId:target,pose:{x:19,z:9},npcRestore:true});
 await Promise.resolve();release();await oldTransition;await restoreTask;
 const actual={room:ctx.State.player.location,scene:ctx.session.roomId,pending:ctx.pendingArrival,staleLobbyMemory:!!ctx.State.world.npcRoutines.loc_main,calls,builds};
 console.log(JSON.stringify(actual));
 assert.deepEqual(actual,{room:target,scene:target,pending:null,staleLobbyMemory:false,calls:[target],builds:target==='loc_main'?[]:[target]});
});
