import test from 'node:test';
import assert from 'node:assert/strict';
import {battleTutorialProgress} from '../src/core/tutorial-session.js';
globalThis.window={};
const {tutorialProgressionAvailability}=await import('../src/ui2/panels.js');
const frame=(changes={},extras={})=>({view:{slotOwner:'noa',round:1,apLeft:4,movedThisTurn:false,canAct:true,slots:[],...changes},...extras});
const selected=[{id:'ordinary-action',selected:true}];
test('hover and cancellation never count as executed action or forecast',()=>{
 let r=battleTutorialProgress(null,frame());r=battleTutorialProgress(r.next,frame({slots:selected},{forecast:'hit'}));
 assert.deepEqual(r.completed,['combat_action']);
 r=battleTutorialProgress(r.next,frame());assert.deepEqual(r.completed,[]);
});
test('accepted selected action across busy render then release records forecast only once',()=>{
 let r=battleTutorialProgress(null,frame({slots:selected},{forecast:'hit',cover:true}));
 r=battleTutorialProgress(r.next,frame({slots:selected,apLeft:2,canAct:false}));assert.deepEqual(r.completed,['combat_ap']);
 r=battleTutorialProgress(r.next,frame({apLeft:2}));assert.deepEqual(r.completed,['combat_action','combat_hit','combat_cover']);
 r=battleTutorialProgress(r.next,frame({apLeft:2}));assert.deepEqual(r.completed,[]);
});
test('real movement consumes AP and cover cue; unrelated new turn does not',()=>{
 let r=battleTutorialProgress(null,frame({},{cell:'cover'}));r=battleTutorialProgress(r.next,frame({apLeft:2,movedThisTurn:true}));
 assert.deepEqual(r.completed,['combat_move','combat_cover','combat_ap']);
 r=battleTutorialProgress(r.next,frame({round:2,apLeft:0}));assert.deepEqual(r.completed,[]);
});
test('class tutorial availability respects milestone, spent choice and active member',()=>{
 const target=(level,progression={},extra={})=>({canGrow:true,inBattle:false,p:{level,points:1,attrs:{},progression},...extra});
 assert.equal(tutorialProgressionAvailability(target(2)).class_choice,false);
 assert.equal(tutorialProgressionAvailability(target(3)).class_choice,true);
 assert.equal(tutorialProgressionAvailability(target(3,{classChoices:[{level:3,classId:'assault',skillId:'assault_suppress'}]})).class_choice,false);
 assert.equal(tutorialProgressionAvailability(target(6,{classChoices:[{level:3,classId:'assault',skillId:'assault_suppress'}]})).class_choice,true);
 assert.equal(tutorialProgressionAvailability(target(6,{}, {canGrow:false})).class_choice,false);
 assert.equal(tutorialProgressionAvailability(target(6,{}, {inBattle:true})).class_choice,false);
});
