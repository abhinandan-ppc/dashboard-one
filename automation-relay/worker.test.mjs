import test from 'node:test';import assert from 'node:assert/strict';import {Pool} from './worker.mjs';
function fixture(){const data=new Map(),sockets=[];let tail=Promise.resolve();const storage={get:async k=>structuredClone(data.get(k)),put:async(k,v)=>data.set(k,structuredClone(v)),delete:async k=>data.delete(k),list:async({prefix='',reverse=false,limit=1000}={})=>new Map([...data].filter(([k])=>k.startsWith(prefix)).sort(([a],[b])=>reverse?b.localeCompare(a):a.localeCompare(b)).slice(0,limit)),setAlarm:async()=>{},deleteAlarm:async()=>{}};const ctx={storage,getWebSockets:()=>sockets,blockConcurrencyWhile:fn=>{const p=tail.then(fn);tail=p.catch(()=>{});return p}};const pool=new Pool(ctx,{RELAY_SECRET:'test'});const socket=(role,id)=>{const s={messages:[],deserializeAttachment:()=>({role,id,expires:Date.now()+60000}),send:raw=>s.messages.push(JSON.parse(raw)),close:()=>{}};sockets.push(s);return s};return {pool,data,storage,socket};}
const req=id=>({id,scope:'all',account:'test',years:[2026]});

test('live resume targets original PC and HTTP retry does not dispatch twice',async()=>{
 const f=fixture();await f.storage.put('pc:p',{id:'p',ready:true,seen:Date.now(),accounts:['test'],lastRun:0});
 const host=f.socket('agent','p'),viewer=f.socket('browser','viewer');
 viewer.deserializeAttachment=()=>({role:'browser',id:'viewer',email:'signed-in@example.invalid',expires:Date.now()+60000});
 await f.storage.put('run',{...req('old'),pcId:'p',status:'stopped',checkpoint:true});
 const request={...req('resumed'),resume:true,pcId:'wrong',requestedBy:'spoofed'};
 await f.pool.webSocketMessage(viewer,JSON.stringify({type:'runRequest',requestId:'resumed',run:request}));
 const result=viewer.messages.find(m=>m.type==='runResult');
 assert.equal(result.data.pcId,'p');assert.equal(result.data.requestedBy,'signed-in@example.invalid');
 assert.equal(host.messages.length,1);assert.equal((await f.pool.state()).liveRunRequests,true);
 await f.pool.fetch(control({action:'run',...request}));assert.equal(host.messages.length,1);
});
test('live run rejection is correlated and expired browser cannot launch',async()=>{
 const f=fixture(),viewer=f.socket('browser','viewer');
 await f.pool.webSocketMessage(viewer,JSON.stringify({type:'runRequest',requestId:'r',run:req('r')}));
 assert.equal(viewer.messages[0].requestId,'r');assert.match(viewer.messages[0].error,/No compatible/);
 viewer.deserializeAttachment=()=>({role:'browser',expires:0});let closed=false;viewer.close=()=>{closed=true};
 await f.pool.webSocketMessage(viewer,JSON.stringify({type:'runRequest',requestId:'r',run:req('r')}));
 assert.equal(closed,true);assert.equal(f.data.has('run'),false);
});
test('simultaneous starts reserve one PC only',async()=>{const f=fixture();await f.storage.put('pc:p',{id:'p',ready:true,seen:Date.now(),accounts:['test'],lastRun:0});const s=f.socket('agent','p');const results=await Promise.allSettled([f.pool.start(req('one')),f.pool.start(req('two'))]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(s.messages.length,1)});
test('completed request cannot replay after another run',async()=>{const f=fixture();await f.storage.put('pc:p',{id:'p',ready:true,seen:Date.now(),accounts:['test'],lastRun:0});const s=f.socket('agent','p');await f.pool.start(req('one'));await f.pool.webSocketMessage(s,JSON.stringify({type:'status',runId:'one',status:'completed'}));await f.pool.start(req('two'));const count=s.messages.length;await f.pool.start(req('one'));assert.equal(s.messages.length,count);assert.equal(f.data.get('run').id,'two')});
test('pending credential update excludes PC',async()=>{const f=fixture();await f.storage.put('pc:p',{id:'p',ready:true,seen:Date.now(),accounts:['test'],lastRun:0});f.socket('agent','p');await f.storage.put('command:p',{action:'accounts'});await assert.rejects(f.pool.start(req('one')),/No compatible/)});
test('unauthenticated API denied',async()=>{const {pool}=fixture();assert.equal((await pool.fetch(new Request('https://relay/control'))).status,401)});
test('terminal message from wrong PC cannot release reservation',async()=>{const f=fixture();await f.storage.put('run',{id:'one',pcId:'p',status:'running'});await f.storage.put('pc:other',{id:'other'});await f.pool.webSocketMessage(f.socket('agent','other'),JSON.stringify({type:'status',runId:'one',status:'completed'}));assert.equal(f.data.get('run').status,'running')});
test('completed workflow cleanup failure is stored as completed history',async()=>{
 const f=fixture();
 await f.storage.put('pc:p',{id:'p'});
 await f.storage.put('run',{id:'cleanup',pcId:'p',status:'running',createdAt:10});
 await f.pool.webSocketMessage(f.socket('agent','p'),JSON.stringify({type:'status',runId:'cleanup',status:'failed',workflowStatus:'completed',error:'Post-run process cleanup failed'}));
 assert.equal(f.data.get('run').status,'completed');
 assert.equal(f.data.get('history:10').status,'completed');
 assert.equal(f.data.get('history:10').workflowStatus,'completed');
});
test('legacy failed history with completed workflow is reconciled in state',async()=>{
 const f=fixture();
 await f.storage.put('run',{id:'legacy',pcId:'p',status:'failed',workflowStatus:'completed',createdAt:10});
 await f.storage.put('history:10',{id:'legacy',pcId:'p',status:'failed',workflowStatus:'completed',createdAt:10});
 const state=await f.pool.state();
 assert.equal(state.run.status,'completed');
 assert.equal(state.history[0].status,'completed');
 assert.equal(f.data.get('run').status,'completed');
 assert.equal(f.data.get('history:10').status,'completed');
});

test('local launch stays on its host and broadcasts lifecycle to online viewers',async()=>{
 const f=fixture();for(const id of ['local','other'])await f.storage.put('pc:'+id,{id,ready:true,seen:Date.now(),accounts:['test'],lastRun:0});
 const host=f.socket('agent','local');f.socket('agent','other');const viewer=f.socket('browser','viewer');
 await f.pool.webSocketMessage(host,JSON.stringify({type:'localRequest',action:'run',...req('local-run')}));
 assert.equal(f.data.get('run').pcId,'local');assert.equal(f.data.get('run').requestedBy,'local:local');
 assert.ok(viewer.messages.some(m=>m.type==='state'&&m.run?.status==='reserved'));
 for(const status of ['running','completed']){await f.pool.webSocketMessage(host,JSON.stringify({type:'status',runId:'local-run',status}));assert.ok(viewer.messages.some(m=>m.type==='state'&&m.run?.status===status))}
 assert.ok([...f.data.keys()].some(k=>k.startsWith('history:')));
});
test('account maintenance targets only the selected PC',async()=>{const f=fixture();for(const id of ['one','two'])await f.storage.put('pc:'+id,{id});const one=f.socket('agent','one'),two=f.socket('agent','two');const response=await f.pool.fetch(new Request('https://relay/control',{method:'POST',headers:{Authorization:'Bearer test','Content-Type':'application/json'},body:JSON.stringify({action:'accounts',pcId:'one',version:'v2',envelopes:{one:{data:'encrypted'}}})}));assert.equal(response.status,200);assert.equal(one.messages.length,1);assert.equal(two.messages.length,0);assert.ok(f.data.has('command:one'));assert.equal(f.data.has('command:two'),false)});
test('account maintenance without a selected PC is rejected',async()=>{const f=fixture();await f.storage.put('pc:one',{id:'one'});const response=await f.pool.fetch(new Request('https://relay/control',{method:'POST',headers:{Authorization:'Bearer test','Content-Type':'application/json'},body:JSON.stringify({action:'accounts',envelopes:{one:{}}})}));assert.equal(response.status,409);assert.equal(f.data.has('command:one'),false)});
test('clearing checkpoints updates current run and history only after matching acknowledgement',async()=>{const f=fixture();await f.storage.put('pc:p',{id:'p',checkpoint:true});await f.storage.put('run',{id:'old',pcId:'p',status:'failed',checkpoint:true,createdAt:10});await f.storage.put('command:p',{id:'clear-1',action:'clear'});const host=f.socket('agent','p');await f.pool.webSocketMessage(host,JSON.stringify({type:'ack',id:'wrong'}));assert.equal(f.data.get('run').checkpoint,true);await f.pool.webSocketMessage(host,JSON.stringify({type:'ack',id:'clear-1'}));assert.equal(f.data.get('run').checkpoint,false);assert.equal(f.data.get('history:10').checkpoint,false);assert.equal(f.data.get('pc:p').checkpoint,false);assert.equal(f.data.has('command:p'),false)});
test('heartbeat reconciles removed checkpoints but never changes active or other host runs',async()=>{for(const [pcId,status,expected] of [['p','failed',false],['other','failed',true],['p','running',true]]){const f=fixture();await f.storage.put('pc:p',{id:'p'});await f.storage.put('run',{id:'old',pcId,status,checkpoint:true});await f.pool.webSocketMessage(f.socket('agent','p'),JSON.stringify({type:'heartbeat',data:{checkpoint:false}}));assert.equal(f.data.get('run').checkpoint,expected)}});
test('offline read returns correlated result instead of global error',async()=>{const f=fixture(),viewer=f.socket('browser','v');await f.pool.webSocketMessage(viewer,JSON.stringify({type:'read',kind:'log',pcId:'offline',requestId:'read-1'}));assert.equal(viewer.messages[0].type,'readResult');assert.equal(viewer.messages[0].requestId,'read-1');assert.match(viewer.messages[0].error,/offline/)});
const control=(body)=>new Request('https://relay/control',{method:'POST',headers:{Authorization:'Bearer test','Content-Type':'application/json'},body:JSON.stringify(body)});
test('prepare host requires warning confirmation and an updated idle host',async()=>{
 const f=fixture();await f.storage.put('pc:p',{id:'p',makeReady:true,seen:Date.now(),ready:true});const host=f.socket('agent','p');
 assert.equal((await f.pool.fetch(control({action:'make-ready',pcId:'p'}))).status,409);
 await f.storage.put('run',{pcId:'p',status:'running'});
 assert.equal((await f.pool.fetch(control({action:'make-ready',pcId:'p',confirmCloseApps:true}))).status,409);
 await f.storage.delete('run');
 assert.equal((await f.pool.fetch(control({action:'make-ready',pcId:'p',confirmCloseApps:true}))).status,200);
 assert.equal(host.messages[0].action,'make-ready');assert.ok(host.messages[0].expiresAt>Date.now());
 assert.equal(f.data.get('pc:p').ready,false);assert.ok(f.data.has('command:p'));
});
test('prepare another PC preserves the active run and sends cleanup only to the selected host',async()=>{
 const f=fixture();const run={id:'active',pcId:'bot',status:'running'};
 await f.storage.put('run',run);await f.storage.put('pc:idle',{id:'idle',makeReady:true,seen:Date.now(),ready:false});
 const bot=f.socket('agent','bot'),idle=f.socket('agent','idle');
 const result=await f.pool.fetch(control({action:'make-ready',pcId:'idle',confirmCloseApps:true}));
 assert.equal(result.status,200);assert.deepEqual(f.data.get('run'),run);
 assert.equal(bot.messages.length,0);assert.equal(idle.messages.length,1);assert.equal(idle.messages[0].action,'make-ready');
 assert.ok(f.data.has('command:idle'));assert.equal(f.data.has('command:bot'),false);
});
test('remove deletes enrollment and pending work and clears terminal continuation',async()=>{const f=fixture();await f.storage.put('pc:p',{id:'p'});await f.storage.put('command:p',{id:'old'});await f.storage.put('run',{id:'old',pcId:'p',status:'failed',checkpoint:true});const response=await f.pool.fetch(control({action:'remove',pcId:'p'}));assert.equal(response.status,200);assert.equal(f.data.has('pc:p'),false);assert.equal(f.data.has('command:p'),false);assert.equal(f.data.get('run').checkpoint,false)});
test('remove rejects an active execution host',async()=>{const f=fixture();await f.storage.put('pc:p',{id:'p'});await f.storage.put('run',{pcId:'p',status:'running'});assert.equal((await f.pool.fetch(control({action:'remove',pcId:'p'}))).status,409);assert.equal(f.data.has('pc:p'),true)});
test('banner clear targets original run and exposes pending confirmation',async()=>{const f=fixture();await f.storage.put('pc:p',{id:'p'});await f.storage.put('run',{id:'old',pcId:'p',status:'failed',checkpoint:true});assert.equal((await f.pool.fetch(control({action:'clear',pcId:'p',runId:'other'}))).status,409);assert.equal((await f.pool.fetch(control({action:'clear',pcId:'p',runId:'old'}))).status,200);assert.equal(f.data.get('pc:p').checkpointClearing,true);assert.equal(f.data.get('run').checkpoint,true)});

test('PC-B runs and completes without blocking on or erasing PC-A checkpoint',async()=>{
 const f=fixture();
 await f.storage.put('pc:a',{id:'a',name:'PC-A',ready:true,seen:Date.now(),accounts:['test'],lastRun:0});
 await f.storage.put('pc:b',{id:'b',name:'PC-B',ready:true,seen:Date.now(),accounts:['test'],lastRun:0});
 const hostA=f.socket('agent','a'),hostB=f.socket('agent','b');
 const runA=await f.pool.start({...req('run-a'),pcId:'a',scope:'btp',years:[2025]});
 await f.pool.webSocketMessage(hostA,JSON.stringify({type:'status',runId:runA.id,status:'failed',checkpoint:true,error:'SAP dropped'}));
 assert.equal(f.data.get('pc:a').checkpoint,true);
 assert.equal(f.data.get('pc:a').checkpointRun.id,runA.id);
 // PC-B starts normally without abandon/resume.
 const runB=await f.pool.start({...req('run-b'),pcId:'b'});
 assert.equal(runB.pcId,'b');
 await f.pool.webSocketMessage(hostB,JSON.stringify({type:'status',runId:runB.id,status:'completed',checkpoint:false}));
 // PC-A checkpoint is untouched and can still be resumed on PC-A only.
 assert.equal(f.data.get('pc:a').checkpoint,true);
 assert.equal(f.data.get('pc:a').checkpointRun.id,runA.id);
 await assert.rejects(f.pool.start({...req('bad-resume'),resume:true,pcId:'b'}),/No saved checkpoint is available on this PC/);
 const resumedA=await f.pool.start({...req('resume-a'),resume:true,pcId:'a'});
 assert.equal(resumedA.pcId,'a');
 assert.equal(resumedA.scope,'btp');
 assert.deepEqual(resumedA.years,[2025]);
 assert.equal(resumedA.resume,true);
});

test('clear checkpoint for PC-A still works after PC-B has run',async()=>{
 const f=fixture();
 await f.storage.put('pc:a',{id:'a',name:'PC-A',checkpoint:true,checkpointRun:{...req('run-a'),pcId:'a',status:'failed',checkpoint:true,createdAt:10}});
 await f.storage.put('history:10',{...req('run-a'),pcId:'a',status:'failed',checkpoint:true,createdAt:10});
 await f.storage.put('pc:b',{id:'b',name:'PC-B'});
 await f.storage.put('run',{...req('run-b'),pcId:'b',status:'completed',checkpoint:false,createdAt:20});
 const hostA=f.socket('agent','a');
 const res=await f.pool.fetch(control({action:'clear',pcId:'a',runId:'run-a'}));
 assert.equal(res.status,200);
 const cmd=f.data.get('command:a');
 assert.equal(cmd.action,'clear');
 await f.pool.webSocketMessage(hostA,JSON.stringify({type:'ack',id:cmd.id}));
 assert.equal(f.data.get('pc:a').checkpoint,false);
 assert.equal(f.data.get('pc:a').checkpointRun,null);
 assert.equal(f.data.get('history:10').checkpoint,false);
 assert.equal(f.data.get('run').id,'run-b');
});

test('scheduled failover to PC-B does not send clear command to PC-A',async()=>{
 const f=fixture();
 await f.storage.put('pc:a',{id:'a',name:'PC-A',ready:true,seen:Date.now(),accounts:['11103144'],lastRun:0,checkpoint:true,checkpointRun:{...req('old-a'),pcId:'a',status:'failed',checkpoint:true}});
 await f.storage.put('pc:b',{id:'b',name:'PC-B',ready:true,seen:Date.now(),accounts:['11103144'],lastRun:0});
 const hostA=f.socket('agent','a');f.socket('agent','b');
 await f.storage.put('run',{...req('old-a'),pcId:'a',status:'failed',checkpoint:true});
 await f.storage.put('schedules',[{id:'s',time:'08:00',enabled:true,pcs:['b'],nextAt:Date.now()-1}]);
 await f.pool.alarm();
 assert.equal(f.data.get('run').pcId,'b');
 assert.equal(f.data.has('command:a'),false);
 assert.equal(hostA.messages.some(m=>m.action==='clear'),false);
 assert.equal(f.data.get('pc:a').checkpoint,true);
});

test('starting fresh on PC-A clears only PC-A checkpoint and leaves PC-B checkpoint intact',async()=>{
 const f=fixture();
 await f.storage.put('pc:a',{id:'a',ready:true,seen:Date.now(),accounts:['test'],lastRun:0,checkpoint:true,checkpointRun:{...req('old-a'),pcId:'a',status:'failed',checkpoint:true}});
 await f.storage.put('pc:b',{id:'b',ready:true,seen:Date.now(),accounts:['test'],lastRun:0,checkpoint:true,checkpointRun:{...req('old-b'),pcId:'b',status:'failed',checkpoint:true}});
 f.socket('agent','a');f.socket('agent','b');
 await f.pool.start({...req('fresh-a'),pcId:'a',abandon:true});
 assert.equal(f.data.get('pc:a').checkpoint,false);
 assert.equal(f.data.get('pc:a').checkpointRun,null);
 assert.equal(f.data.get('pc:b').checkpoint,true);
 assert.equal(f.data.get('pc:b').checkpointRun.id,'old-b');
});

test('expected start rejection does not escape the concurrency callback or reset relay',async()=>{const f=fixture();let reset=false;const original=f.pool.ctx.blockConcurrencyWhile;f.pool.ctx.blockConcurrencyWhile=fn=>original(async()=>{try{return await fn()}catch(e){reset=true;throw e}});const r=await f.pool.fetch(control({action:'run',...req('no-host')}));assert.equal(r.status,409);assert.match((await r.json()).error,/No compatible/);assert.equal(reset,false);assert.equal(f.data.has('run'),false)});
test('new host may run its installed scripts without matching an unrelated PC hash',async()=>{const f=fixture();for(const [id,version] of [['old','older-scripts'],['new','updated-scripts']]){await f.storage.put('pc:'+id,{id,version,ready:true,seen:Date.now(),accounts:['test'],lastRun:0});f.socket('agent',id)}const run=await f.pool.start({...req('new-host-run'),pcId:'new'});assert.equal(run.pcId,'new')});

test('scheduled failure waits five minutes and restarts fresh three times before the next PC',async()=>{
 const f=fixture();for(const id of ['one','two']){await f.storage.put('pc:'+id,{id,ready:true,seen:Date.now(),accounts:['11103144'],lastRun:0});f.socket('agent',id)}
 await f.storage.put('schedules',[{id:'s',time:'08:00',enabled:true,pcs:['one','two'],nextAt:Date.now()-1}]);
 await f.pool.alarm();let run=f.data.get('run');assert.equal(run.pcId,'one');assert.equal(run.abandon,true);
 for(let n=0;n<4;n++){
  const previous=run.id;await f.pool.webSocketMessage(f.pool.sockets('agent','one')[0],JSON.stringify({type:'status',runId:run.id,status:'failed',checkpoint:n%2===0,error:'SAP login failed'}));
  await f.pool.alarm();assert.equal(f.data.get('run').id,previous);const job=f.data.get('scheduledJob');assert.ok(job.retryAt>=Date.now()+299000);
  await f.pool.alarm();assert.equal(f.data.get('run').id,previous,'no retry before five minutes');
  await f.storage.put('scheduledJob',{...job,retryAt:Date.now()-1});
  for(const id of ['one','two'])await f.storage.put('pc:'+id,{...f.data.get('pc:'+id),seen:Date.now(),ready:true});
  await f.pool.alarm();run=f.data.get('run');assert.equal(run.pcId,n<3?'one':'two');assert.equal(run.resume,false);assert.equal(run.abandon,true);
 }
});
test('cleanup failure after a scheduled run never triggers a second workflow',async()=>{
 for(const error of ['Process cleanup failed: AccessDenied: (pid=28040)','Post-run process cleanup failed: AccessDenied: (pid=28040)']){
  const f=fixture();await f.storage.put('pc:p',{id:'p',ready:true,seen:Date.now(),accounts:['11103144'],lastRun:0});const host=f.socket('agent','p');
  await f.storage.put('schedules',[{id:'s',time:'08:00',enabled:true,pcs:['p'],nextAt:Date.now()-1}]);await f.pool.alarm();const run=f.data.get('run');
  await f.pool.webSocketMessage(host,JSON.stringify({type:'status',runId:run.id,status:'failed',error}));await f.pool.alarm();
  assert.equal(f.data.has('scheduledJob'),false);assert.equal(f.data.get('run').id,run.id);
 }
});
test('upgrade cancels a previously queued cleanup retry',async()=>{
 const f=fixture();const run={id:'old',status:'failed',pcId:'p',error:'Process cleanup failed: AccessDenied: (pid=28040)'};
 await f.storage.put('run',run);await f.storage.put('scheduledJob',{id:'job',scheduleId:'s',pcs:['p'],index:0,retries:1,current:null,failedRunId:'old',retryAt:Date.now()-1});
 await f.pool.alarm();assert.equal(f.data.has('scheduledJob'),false);assert.deepEqual(f.data.get('run'),run);
});
test('an active manual run causes a missed schedule without stopping it',async()=>{
 const f=fixture(),run={id:'manual',pcId:'p',status:'running'};await f.storage.put('run',run);
 await f.storage.put('schedules',[{id:'s',time:'08:00',enabled:true,pcs:['p'],nextAt:Date.now()-1}]);await f.pool.alarm();
 assert.deepEqual(f.data.get('run'),run);assert.ok([...f.data.values()].some(v=>v?.status==='missed'));
});
test('a manual run started while a scheduled retry waits is never replaced',async()=>{
 const f=fixture();await f.storage.put('pc:p',{id:'p',ready:true,seen:Date.now(),accounts:['11103144'],lastRun:0});const host=f.socket('agent','p');
 await f.storage.put('schedules',[{id:'s',time:'08:00',enabled:true,pcs:['p'],nextAt:Date.now()-1}]);await f.pool.alarm();
 const scheduled=f.data.get('run');await f.pool.webSocketMessage(host,JSON.stringify({type:'status',runId:scheduled.id,status:'failed'}));await f.pool.alarm();
 const manual={id:'manual',pcId:'p',status:'running'};await f.storage.put('run',manual);await f.pool.alarm();
 assert.deepEqual(f.data.get('run'),manual);assert.equal(f.data.has('scheduledJob'),false);assert.ok([...f.data.values()].some(v=>v?.status==='missed'));
});
test('an online unready PC gets three delayed retry opportunities before the next host',async()=>{
 const f=fixture();for(const id of ['one','two']){await f.storage.put('pc:'+id,{id,ready:true,seen:Date.now(),accounts:['11103144'],lastRun:0});f.socket('agent',id)}
 await f.storage.put('schedules',[{id:'s',time:'08:00',enabled:true,pcs:['one','two'],nextAt:Date.now()-1}]);await f.pool.alarm();const run=f.data.get('run');
 await f.pool.webSocketMessage(f.pool.sockets('agent','one')[0],JSON.stringify({type:'status',runId:run.id,status:'failed',error:'SAP login failed'}));await f.pool.alarm();
 for(let n=0;n<3;n++){const job=f.data.get('scheduledJob');await f.storage.put('scheduledJob',{...job,retryAt:Date.now()-1});await f.storage.put('pc:one',{...f.data.get('pc:one'),ready:false,seen:Date.now()});await f.storage.put('pc:two',{...f.data.get('pc:two'),ready:true,seen:Date.now()});await f.pool.alarm();assert.equal(f.data.get('run').id,run.id);}
 const job=f.data.get('scheduledJob');assert.equal(job.index,1);await f.storage.put('scheduledJob',{...job,retryAt:Date.now()-1});await f.storage.put('pc:two',{...f.data.get('pc:two'),seen:Date.now()});await f.pool.alarm();assert.equal(f.data.get('run').pcId,'two');
});
test('disconnected scheduled PC times out after five minutes and next PC starts fresh',async()=>{
 const f=fixture();for(const id of ['one','two']){await f.storage.put('pc:'+id,{id,ready:true,seen:Date.now(),accounts:['11103144'],lastRun:0});f.socket('agent',id)}
 await f.storage.put('schedules',[{id:'s',time:'08:00',enabled:true,pcs:['one','two'],nextAt:Date.now()-1}]);await f.pool.alarm();
 const old=f.data.get('run');await f.storage.put('pc:one',{...f.data.get('pc:one'),seen:Date.now()-300001});await f.pool.alarm();
 assert.equal(f.data.get('run').pcId,'two');assert.equal(f.data.get('run').abandon,true);assert.match(f.data.get('history:'+old.createdAt).error,/may still be running/);
});
test('scheduled SAP connection stall restarts fresh after the host stops and clears checkpoints',async()=>{
 const f=fixture();await f.storage.put('pc:p',{id:'p',ready:true,seen:Date.now(),accounts:['11103144'],lastRun:0});const host=f.socket('agent','p');
 await f.storage.put('schedules',[{id:'s',time:'08:00',enabled:true,pcs:['p'],nextAt:Date.now()-1}]);await f.pool.alarm();const run=f.data.get('run');
 await f.storage.put('run',{...run,status:'failed',checkpoint:false,error:'Scheduled SAP connection stalled for five minutes; stopped all workflow processes and cleared checkpoints.',updatedAt:Date.now()});
 await f.pool.alarm();assert.ok(f.data.get('scheduledJob').retryAt-Date.now()<=10000);assert.ok(f.data.get('scheduledJob').retryAt>Date.now());assert.equal(host.messages.filter(m=>m.action==='run').length,1);
 await f.storage.put('scheduledJob',{...f.data.get('scheduledJob'),retryAt:Date.now()-1});await f.storage.put('pc:p',{...f.data.get('pc:p'),ready:true,seen:Date.now()});
 await f.pool.alarm();assert.notEqual(f.data.get('run').id,run.id);assert.equal(f.data.get('run').resume,false);assert.equal(f.data.get('run').abandon,true);
});
test('schedule settings validate PCs and create independent India-time alarms',async()=>{
 const f=fixture();await f.storage.put('pc:p',{id:'p'});
 const schedules=[{id:'a',time:'08:00',enabled:true,pcs:['p']},{id:'b',time:'15:00',enabled:false,pcs:['p'],scope:'ebtp-balance-heat',account:'11109999',years:[2026,2027]}];
 assert.equal((await f.pool.fetch(control({action:'schedules',schedules}))).status,200);
 assert.equal(f.data.get('schedules').length,2);assert.ok(f.data.get('schedules')[0].nextAt>Date.now());
 assert.equal(f.data.get('schedules')[0].scope,'all');
 assert.equal(f.data.get('schedules')[0].account,'11103144');
 assert.deepEqual(f.data.get('schedules')[0].years,[]);
 assert.equal(f.data.get('schedules')[1].scope,'ebtp-balance-heat');
 assert.equal(f.data.get('schedules')[1].account,'11109999');
 assert.deepEqual(f.data.get('schedules')[1].years,[2026,2027]);
 assert.equal((await f.pool.fetch(control({action:'schedules',schedules:[{...schedules[0],pcs:['missing']}]}))).status,409);
 assert.equal((await f.pool.fetch(control({action:'schedules',schedules:[{...schedules[0],scope:'btr-balance-heat'}]}))).status,409);
 assert.equal((await f.pool.fetch(control({action:'schedules',schedules:[{...schedules[0],years:[1999]}]}))).status,409);
 assert.equal(f.data.get('schedules').length,2);
});
test('scheduled alarm dispatches with per-schedule scope, account, and export years',async()=>{
 const f=fixture();
 await f.storage.put('pc:p',{id:'p',ready:true,seen:Date.now(),accounts:['11109999'],lastRun:0});
 f.socket('agent','p');
 await f.storage.put('schedules',[{id:'custom',time:'08:00',enabled:true,pcs:['p'],scope:'balance-heat',account:'11109999',years:[2026,2027],nextAt:Date.now()-1}]);
 await f.pool.alarm();
 const run=f.data.get('run');
 assert.equal(run.scope,'balance-heat');
 assert.equal(run.account,'11109999');
 assert.deepEqual(run.years,[2026,2027]);
});
test('schedule records a miss when no listed PC can run',async()=>{
 const f=fixture();await f.storage.put('pc:p',{id:'p',ready:false,seen:Date.now(),accounts:['11103144']});f.socket('agent','p');
 await f.storage.put('schedules',[{id:'s',time:'08:00',enabled:true,pcs:['p'],nextAt:Date.now()-1}]);await f.pool.alarm();
 assert.equal(f.data.get('run'),undefined);assert.ok([...f.data.values()].some(v=>v?.status==='missed'));
});

test('Plate Tracker ticket carries only a scoped database browser grant',async()=>{
 const f=fixture();
 const response=await f.pool.fetch(control({action:'plate-tracker-ticket',requestedBy:'signed-in@example.invalid'}));
 assert.equal(response.status,200);
 const {ticket}=await response.json();
 assert.match(ticket,/^[A-Za-z0-9_-]+$/);
 const stored=[...f.data.entries()].find(([key])=>key.startsWith('ticket:'));
 assert.ok(stored);
 assert.equal(stored[1].scope,'plate-tracker');
 assert.equal(stored[1].email,'signed-in@example.invalid');
 assert.ok(stored[1].expires>Date.now());
});

test('database browser query is forwarded only to the online database agent',async()=>{
 const f=fixture();
 const viewer=f.socket('browser','viewer');
 viewer.deserializeAttachment=()=>({role:'browser',id:'viewer',email:'signed-in@example.invalid',scope:'plate-tracker',expires:Date.now()+60000});
 await f.pool.webSocketMessage(viewer,JSON.stringify({type:'databaseQuery',requestId:'public-1',query:{kind:'orders',limit:50,q:'607',cursor:''}}));
 assert.equal(viewer.messages.at(-1).status,503);

 const agent=f.socket('database','plate-tracker');
 agent.deserializeAttachment=()=>({role:'database',id:'plate-tracker'});
 await f.pool.webSocketMessage(viewer,JSON.stringify({type:'databaseQuery',requestId:'public-2',query:{kind:'orders',limit:50,q:'607',cursor:''}}));
 const forwarded=agent.messages.at(-1);
 assert.equal(forwarded.type,'databaseQuery');
 assert.equal(forwarded.query.kind,'orders');
 assert.equal(forwarded.query.limit,50);
 assert.equal(forwarded.query.q,'607');

 await f.pool.databaseResult(agent,agent.deserializeAttachment(),{type:'databaseResult',requestId:forwarded.requestId,status:200,body:{records:[{so:'607000001'}],hasMore:false,nextCursor:null}});
 assert.equal(viewer.messages.at(-1).status,200);
 assert.equal(viewer.messages.at(-1).body.records[0].so,'607000001');
});

test('database relay rejects broad queries and cursors',async()=>{
 const f=fixture();
 const viewer=f.socket('browser','viewer');
 viewer.deserializeAttachment=()=>({role:'browser',id:'viewer',email:'signed-in@example.invalid',scope:'plate-tracker',expires:Date.now()+60000});
 const agent=f.socket('database','plate-tracker');
 agent.deserializeAttachment=()=>({role:'database',id:'plate-tracker'});
 for(const [requestId,query] of [['bad-1',{kind:'stock'}],['bad-2',{kind:'orders',limit:500}],['bad-3',{kind:'orders',cursor:'bad cursor'}]]){
  await assert.rejects(f.pool.databaseQuery(viewer,viewer.deserializeAttachment(),{type:'databaseQuery',requestId,query}),/Invalid database (query|cursor)/);
 }
 assert.equal(agent.messages.length,0);
});

test('updates endpoints require valid non-revoked device auth and serve KV manifest and bundle',async()=>{
 const {digest}=await import('./auth.mjs');
 const kv=new Map([['manifest',JSON.stringify({version:'v1',files:[]})],['bundle',new Uint8Array([80,75,3,4]).buffer]]);
 const data=new Map();const sockets=[];let tail=Promise.resolve();
 const storage={get:async k=>structuredClone(data.get(k)),put:async(k,v)=>data.set(k,structuredClone(v)),delete:async k=>data.delete(k),list:async()=>new Map()};
 const ctx={storage,getWebSockets:()=>sockets,blockConcurrencyWhile:fn=>{const p=tail.then(fn);tail=p.catch(()=>{});return p}};
 const pool=new Pool(ctx,{RELAY_SECRET:'test',UPDATES_KV:{get:async(k,type)=>type==='text'?kv.get(k)??null:kv.get(k)??null}});
 await storage.put('pc:p1',{id:'p1',secret:await digest('dev-secret'),revoked:false});
 await storage.put('pc:rev',{id:'rev',secret:await digest('rev-secret'),revoked:true});
 assert.equal((await pool.fetch(new Request('https://relay/updates/manifest?id=p1'))).status,403);
 assert.equal((await pool.fetch(new Request('https://relay/updates/manifest?id=rev',{headers:{Authorization:'Bearer rev-secret'}}))).status,403);
 const mRes=await pool.fetch(new Request('https://relay/updates/manifest?id=p1',{headers:{Authorization:'Bearer dev-secret'}}));
 assert.equal(mRes.status,200);assert.equal((await mRes.json()).version,'v1');
 const bRes=await pool.fetch(new Request('https://relay/updates/bundle?id=p1',{headers:{Authorization:'Bearer dev-secret'}}));
 assert.equal(bRes.status,200);assert.equal(bRes.headers.get('Content-Type'),'application/zip');
 assert.equal((await bRes.arrayBuffer()).byteLength,4);
});

test('agentError fails a stuck reserved run instead of leaving it reserved forever',async()=>{
 const f=fixture();
 await f.storage.put('pc:p',{id:'p',name:'Bot Desktop'});
 await f.storage.put('run',{id:'stuck',pcId:'p',status:'reserved',createdAt:50});
 const host=f.socket('agent','p');
 const viewer=f.socket('browser','viewer');
 await f.pool.webSocketMessage(host,JSON.stringify({type:'agentError',error:'Invalid scope'}));
 assert.equal(f.data.get('run').status,'failed');
 assert.equal(f.data.get('run').error,'Invalid scope');
 assert.equal(f.data.get('history:50').status,'failed');
 assert.ok(viewer.messages.some(m=>m.type==='state'&&m.run?.status==='failed'));
});

test('heartbeat exchanges LAN peer list with peerToken only to agents and never leaks peerToken to browsers',async()=>{
 const f=fixture();
 await f.storage.put('pc:a',{id:'a',name:'JSPLANGL46109',seen:Date.now(),lanUrl:'http://10.37.38.18:17890',updateVersion:'v2'});
 await f.storage.put('pc:b',{id:'b',name:'Bot Desktop',seen:Date.now(),lanUrl:''});
 const hostA=f.socket('agent','a'),hostB=f.socket('agent','b'),viewer=f.socket('browser','viewer');
 await f.pool.webSocketMessage(hostB,JSON.stringify({type:'heartbeat',data:{ready:true,lanUrl:'http://10.37.38.19:17890',updateVersion:'v1',updateSource:'p2p:JSPLANGL46109',latestRun:{id:'run-1',status:'completed',createdAt:100,scope:'balance-heat'}}}));
 const peersMsg=hostB.messages.find(m=>m.type==='peers');
 assert.ok(peersMsg);
 assert.match(peersMsg.peerToken,/^[0-9a-f]{64}$/);
 assert.equal(peersMsg.peers.length,1);
 assert.equal(peersMsg.peers[0].lanUrl,'http://10.37.38.18:17890');
 const state=await f.pool.state();
 assert.equal(JSON.stringify(state).includes(peersMsg.peerToken),false);
 assert.equal(JSON.stringify(viewer.messages).includes(peersMsg.peerToken),false);
 assert.equal(state.machines.find(m=>m.id==='b').lanUrl,'http://10.37.38.19:17890');
 assert.equal(state.machines.find(m=>m.id==='b').updateSource,'p2p:JSPLANGL46109');
 // Invalid loopback lanUrl is dropped.
 await f.pool.webSocketMessage(hostB,JSON.stringify({type:'heartbeat',data:{ready:true,lanUrl:'http://127.0.0.1:17890'}}));
 assert.equal((await f.pool.state()).machines.find(m=>m.id==='b').lanUrl,'');
});

test('browser read allows lanTicket and lanStatus forwarding to online PC',async()=>{
 const f=fixture();
 await f.storage.put('pc:p',{id:'p',name:'Bot Desktop'});
 const host=f.socket('agent','p'),viewer=f.socket('browser','viewer');
 await f.pool.webSocketMessage(viewer,JSON.stringify({type:'read',kind:'lanTicket',pcId:'p',runId:'r1',file:'NoPlan.xlsx',requestId:'req-lan'}));
 const fwd=host.messages.at(-1);
 assert.equal(fwd.type,'read');
 assert.equal(fwd.kind,'lanTicket');
 assert.equal(fwd.file,'NoPlan.xlsx');
 assert.equal(fwd.requestId,'req-lan');
 const sig='a'.repeat(64);
 await f.pool.webSocketMessage(viewer,JSON.stringify({type:'read',kind:'lanStatus',pcId:'p',runId:'r1',sig,requestId:'req-lan-st'}));
 const fwd2=host.messages.at(-1);
 assert.equal(fwd2.kind,'lanStatus');
 assert.equal(fwd2.sig,sig);
 assert.equal(fwd2.requestId,'req-lan-st');
});
