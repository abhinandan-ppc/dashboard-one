import test from 'node:test';
import assert from 'node:assert/strict';
import {reserve} from './coordinator.mjs';
const now=100000;
const request={id:'run-1',scope:'all',account:'default',years:[2026]};
const pc={id:'pc-1',ready:true,seen:now,accounts:['default'],lastRun:0};
test('selects least recently used compatible PC',()=>assert.equal(reserve({},request,[{...pc,id:'pc-2',lastRun:10},pc],now).pcId,'pc-1'));
test('duplicate request returns reservation',()=>{const run=reserve({},request,[pc],now);assert.equal(reserve({run},request,[],now),run)});
test('disconnect does not release active reservation',()=>assert.throws(()=>reserve({run:{id:'other',status:'running'}},request,[],now),/reserved/));
test('stale or locked PC cannot accept work',()=>{assert.throws(()=>reserve({},request,[{...pc,seen:0}],now),/No compatible/);assert.throws(()=>reserve({},request,[{...pc,ready:false}],now),/No compatible/)});
test('checkpoint belongs to its original PC only and never blocks another PC',()=>{
 const state={run:{...request,id:'old',status:'stopped',checkpoint:true,pcId:'pc-2'}};
 const pc2={...pc,id:'pc-2',checkpoint:true,checkpointRun:state.run};
 assert.equal(reserve(state,request,[pc],now).pcId,'pc-1');
 assert.equal(reserve(state,{...request,pcId:'pc-1'},[pc,pc2],now).pcId,'pc-1');
 assert.throws(()=>reserve(state,{...request,pcId:'pc-2'},[pc,pc2],now),/Choose/);
 assert.throws(()=>reserve(state,request,[pc2],now),/Choose/);
 assert.throws(()=>reserve(state,{...request,resume:true},[pc],now),/No compatible/);
 assert.throws(()=>reserve(state,{...request,resume:true,pcId:'pc-1'},[pc,pc2],now),/No saved checkpoint is available on this PC/);
});
test('automatic selection skips a PC with a saved checkpoint when another clean PC is ready',()=>{
 const pc2={...pc,id:'pc-2',lastRun:0,checkpoint:true,checkpointRun:{...request,id:'old-2',pcId:'pc-2',status:'failed',checkpoint:true}};
 const pc1={...pc,id:'pc-1',lastRun:100};
 const chosen=reserve({machines:[pc1,pc2]},request,[pc1,pc2],now);
 assert.equal(chosen.pcId,'pc-1');
});
test('each PC keeps and resumes its own checkpoint independently',()=>{
 const cp1={...request,id:'old-1',pcId:'pc-1',status:'failed',checkpoint:true,scope:'btp',years:[2025]};
 const cp2={...request,id:'old-2',pcId:'pc-2',status:'stopped',checkpoint:true,scope:'ebtp',years:[2026]};
 const pc1={...pc,id:'pc-1',checkpoint:true,checkpointRun:cp1};
 const pc2={...pc,id:'pc-2',checkpoint:true,checkpointRun:cp2};
 const state={run:cp2,machines:[pc1,pc2]};
 const r1=reserve(state,{id:'res-1',resume:true,pcId:'pc-1'},[pc1,pc2],now);
 assert.equal(r1.pcId,'pc-1');assert.equal(r1.scope,'btp');assert.deepEqual(r1.years,[2025]);
 const r2=reserve(state,{id:'res-2',resume:true,pcId:'pc-2'},[pc1,pc2],now);
 assert.equal(r2.pcId,'pc-2');assert.equal(r2.scope,'ebtp');assert.deepEqual(r2.years,[2026]);
});

test('resume restores original host scope user and years despite changed dropdowns',()=>{const original={...request,id:'old',pcId:'pc-1',status:'failed',checkpoint:true,scope:'btp',years:[2025]};const next=reserve({run:original},{id:'new',resume:true,pcId:'wrong',scope:'ebtp',account:'other',years:[2026]},[pc],now);assert.equal(next.pcId,'pc-1');assert.equal(next.scope,'btp');assert.equal(next.account,'default');assert.deepEqual(next.years,[2025]);assert.equal(next.resume,true)});
