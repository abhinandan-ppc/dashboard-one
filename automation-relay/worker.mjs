import {reserve} from './coordinator.mjs';
import {digest,token,terminal} from './auth.mjs';
import {saveSchedules,scheduleAlarm,scheduledAlarm} from './scheduled-runs.mjs';
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
function validLanUrl(value){
 if(typeof value!=='string')return '';
 const m=/^http:\/\/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):(\d{2,5})$/.exec(value.trim());
 if(!m)return '';
 const octets=[m[1],m[2],m[3],m[4]].map(Number),port=Number(m[5]);
 if(octets.some(o=>o>255)||port<1024||port>65535)return '';
 if(octets[0]===0||octets[0]===127||(octets[0]===169&&octets[1]===254))return '';
 return `http://${octets.join('.')}:${port}`;
}
function sanitizeLatestRun(value){
 if(!value||typeof value!=='object')return null;
 const id=String(value.id||'');
 if(!/^[A-Za-z0-9_-]{1,100}$/.test(id))return null;
 return {id,status:value.status==='completed'?'completed':String(value.status||'').slice(0,20),createdAt:Number(value.createdAt)||0,scope:String(value.scope||'').slice(0,40)};
}
function hexToken(){
 const bytes=new Uint8Array(32);crypto.getRandomValues(bytes);
 return [...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');
}
export default {fetch(r,e){return e.POOL.get(e.POOL.idFromName(e.POOL_NAME||'production')).fetch(r)}};
export class Pool {
 constructor(ctx,env){this.ctx=ctx;this.env=env;}
 async getPeerToken(){
  let tok=await this.ctx.storage.get('peerToken');
  if(typeof tok!=='string'||tok.length<32){tok=hexToken();await this.ctx.storage.put('peerToken',tok);}
  return tok;
 }
 async activePeersFor(pcId){
  const now=Date.now(),out=[];
  for(const p of (await this.ctx.storage.list({prefix:'pc:'})).values()){
   if(p.id===pcId||p.revoked||!p.lanUrl||now-(p.seen||0)>=30000)continue;
   if(!this.sockets('agent',p.id).length)continue;
   out.push({id:p.id,name:p.name||p.id,lanUrl:p.lanUrl,updateVersion:p.updateVersion||'',latestRun:p.latestRun||null});
  }
  return out;
 }
 normalizedRun(run){
  if(run?.status==='failed'&&run?.workflowStatus==='completed')return {...run,status:'completed'};
  return run;
 }
 async locked(work){
  // Expected request errors must not escape this callback and reset the object.
  const result=await this.ctx.blockConcurrencyWhile(async()=>{try{return {value:await work()}}catch(error){return {error:error.message}}});
  if(result.error)throw Error(result.error);
  return result.value;
 }
 sockets(role,id){return this.ctx.getWebSockets().filter(s=>{const a=s.deserializeAttachment();return a.role===role&&(!id||a.id===id)});}
 send(role,id,data){for(const s of this.sockets(role,id))try{const a=s.deserializeAttachment();if(role==='browser'&&a.expires<Date.now()){s.close(1008,'Renew authorization');continue;}s.send(JSON.stringify(data))}catch{}}
 async state(){
  const storedRun=await this.ctx.storage.get('run');
  const run=this.normalizedRun(storedRun);
  if(run!==storedRun)await this.ctx.storage.put('run',run);
  const historyEntries=[...(await this.ctx.storage.list({prefix:'history:',reverse:true,limit:100})).entries()];
  const history=[];
  for(const [key,stored] of historyEntries){
   const entry=this.normalizedRun(stored);
   if(entry!==stored)await this.ctx.storage.put(key,entry);
   history.push(entry);
  }
  const machines=[...(await this.ctx.storage.list({prefix:'pc:'})).values()].map(({secret,...p})=>{
   const checkpointRun=p.checkpointRun||(run?.checkpoint&&terminal(run)&&run.pcId===p.id?run:null);
   return {...p,checkpoint:!!(p.checkpoint||checkpointRun),checkpointRun,connected:!!this.sockets('agent',p.id).length};
  });
  return {liveRunRequests:true,run,machines,history,schedules:await this.ctx.storage.get('schedules')||[],legacySchedule:await this.ctx.storage.get('schedule')||null,scheduledJob:await this.ctx.storage.get('scheduledJob')||null};
 }
 async broadcast(){this.send('browser',null,{type:'state',...await this.state()});}
 async fetch(request){try{
  const url=new URL(request.url);
  if(url.pathname==='/connect')return await this.connect(request,url);
    if(url.pathname==='/database-connect')return await this.connectDatabase(request);
  if(url.pathname==='/updates/manifest'||url.pathname==='/updates/bundle')return await this.serveUpdate(request,url);
  if(url.pathname==='/enroll'&&request.method==='POST'){
   const b=await request.json();return await this.locked(async()=>{const key='enroll:'+await digest(String(b.code)),grant=await this.ctx.storage.get(key);if(!grant||grant.expires<Date.now())return json({error:'Enrollment code expired'},403);if(typeof b.publicKey!=='string'||b.publicKey.length>4096)throw Error('Invalid device key');const id=crypto.randomUUID(),secret=token();await this.ctx.storage.put('pc:'+id,{id,name:grant.name,secret:await digest(secret),publicKey:b.publicKey,seen:0,accounts:[],lastRun:0});await this.ctx.storage.delete(key);return json({id,secret});});
  }
  if(!this.env.RELAY_SECRET||request.headers.get('Authorization')!==`Bearer ${this.env.RELAY_SECRET}`)return json({error:'Unauthorized'},401);
  if(request.method==='GET')return json(await this.state());
  const b=await request.json(),action=b.action;
    if(action==='ticket'||action==='plate-tracker-ticket'){const ticket=token(),scope=action==='plate-tracker-ticket'?'plate-tracker':'automation';await this.ctx.storage.put('ticket:'+await digest(ticket),{expires:Date.now()+60000,email:b.requestedBy,scope});return json({ticket});}
  if(action==='enroll'){const code=token();await this.ctx.storage.put('enroll:'+await digest(code),{name:String(b.name).slice(0,80),expires:Date.now()+600000});return json({code});}
  if(action==='rename'){const name=String(b.name||'').trim();if(!name||name.length>80)throw Error('Enter a valid PC name');return await this.locked(async()=>{const pc=await this.ctx.storage.get('pc:'+b.pcId);if(!pc||pc.revoked)throw Error('PC not found');await this.ctx.storage.put('pc:'+b.pcId,{...pc,name});await this.broadcast();return json({ok:true});});}
  if(action==='remove'){return await this.locked(async()=>{const run=await this.ctx.storage.get('run');if(run?.pcId===b.pcId&&!terminal(run))throw Error('Stop and confirm this PC’s workflow before removing it');if(!b.pcId)throw Error('Select a PC');await this.clearCheckpoint(b.pcId);await this.ctx.storage.delete('pc:'+b.pcId);await this.ctx.storage.delete('command:'+b.pcId);for(const ws of this.sockets('agent',b.pcId))ws.close(1008,'Removed');await this.broadcast();return json({ok:true});});}
  if(action==='revoke'){const pc=await this.ctx.storage.get('pc:'+b.pcId);if(pc){await this.ctx.storage.put('pc:'+b.pcId,{...pc,revoked:true});for(const s of this.sockets('agent',b.pcId))s.close(1008,'Revoked');}return json({ok:true});}
  if(action==='schedules'){await saveSchedules(this,b.schedules);return json({ok:true});}
  if(action==='run'){const run=await this.start(b);await this.broadcast();return json(run);}
  if(action==='stop'){const run=await this.ctx.storage.get('run');if(!terminal(run)){await this.ctx.storage.put('run',{...run,status:'stopping'});this.send('agent',run.pcId,{type:'command',action:'stop',runId:run.id});}return json({ok:true});}
  if(action==='resolve'){const run=await this.ctx.storage.get('run');if(!b.confirmStopped)throw Error('Confirm workflow is stopped');if(run){const next={...run,status:'stopped',checkpoint:true};await this.ctx.storage.put('run',next);const pc=await this.ctx.storage.get('pc:'+run.pcId);if(pc)await this.ctx.storage.put('pc:'+run.pcId,{...pc,checkpoint:true,checkpointRun:{id:next.id,pcId:run.pcId,pcName:next.pcName||pc.name,scope:next.scope,account:next.account,years:next.years,stage:next.stage,status:next.status,error:next.error,createdAt:next.createdAt,updatedAt:next.updatedAt}});}await this.broadcast();return json({ok:true});}
  if(action==='make-ready')return await this.locked(async()=>{
   if(!b.confirmCloseApps)throw Error('Confirm that unsaved SAP and Excel work may be lost');
   const run=await this.ctx.storage.get('run');
   if(run?.pcId===b.pcId&&!terminal(run))throw Error('Stop the bot run on the selected PC before preparing it');
   const pc=await this.ctx.storage.get('pc:'+b.pcId);
   if(!pc||pc.revoked||!this.sockets('agent',b.pcId).length||Date.now()-pc.seen>30000)throw Error('Select an online PC');
   if(!pc.makeReady)throw Error('Update agent.py on this PC and restart its agent first');
   if(await this.ctx.storage.get('command:'+b.pcId))throw Error('Wait for pending maintenance');
   const command={type:'command',action,id:crypto.randomUUID(),expiresAt:Date.now()+15000};
   await this.ctx.storage.put('command:'+b.pcId,command);
   await this.ctx.storage.put('pc:'+b.pcId,{...pc,ready:false,reason:'Preparing system'});
   this.send('agent',b.pcId,command);
   await this.broadcast();
   return json({ok:true});
  });
  if(['setup','clear','accounts'].includes(action)){
   if(!terminal(await this.ctx.storage.get('run')))throw Error('Stop automation before maintenance');
   const current=await this.ctx.storage.get('run');
   const pcs=[...(await this.ctx.storage.list({prefix:'pc:'})).values()].filter(p=>!p.revoked&&p.id===b.pcId);if(!pcs.length)throw Error('Select a PC');
   if(action==='clear'&&b.runId){const targetCheckpoint=pcs[0].checkpointRun||(current?.pcId===b.pcId&&current?.checkpoint?current:null);if(targetCheckpoint?.id!==b.runId)throw Error('The workflow changed. Refresh before clearing its checkpoint');}
   if(action==='accounts'&&pcs.some(p=>!b.envelopes?.[p.id]))throw Error('Encrypt updates for the selected PC');
   for(const pc of pcs){const pending=await this.ctx.storage.get('command:'+pc.id);if(pending){if(action==='clear'&&pending.action==='clear')return json({ok:true});throw Error('Wait for the pending maintenance action to finish');}const cmd={type:'command',action,id:crypto.randomUUID(),envelope:b.envelopes?.[pc.id],version:b.version};await this.ctx.storage.put('command:'+pc.id,cmd);if(action==='clear')await this.ctx.storage.put('pc:'+pc.id,{...pc,checkpointClearing:true});this.send('agent',pc.id,cmd);}await this.broadcast();return json({ok:true});
  }throw Error('Unknown action');
 }catch(e){return json({error:e.message},409)}}
 async clearCheckpoint(pcId){const pc=await this.ctx.storage.get('pc:'+pcId);const checkpointRun=pc?.checkpointRun;if(pc&&(pc.checkpoint||pc.checkpointRun)){await this.ctx.storage.put('pc:'+pcId,{...pc,checkpoint:false,checkpointRun:null});}const run=await this.ctx.storage.get('run');if(run?.pcId===pcId&&terminal(run)&&run.checkpoint){const next={...run,checkpoint:false};await this.ctx.storage.put('run',next);if(run.createdAt)await this.ctx.storage.put('history:'+run.createdAt,next);}if(checkpointRun?.createdAt&&(!run||run.id!==checkpointRun.id)){const key='history:'+checkpointRun.createdAt;const hist=await this.ctx.storage.get(key);if(hist?.pcId===pcId&&hist.checkpoint)await this.ctx.storage.put(key,{...hist,checkpoint:false});}}
 async start(b){return this.locked(async()=>{const previous=await this.ctx.storage.get('request:'+b.id);if(previous)return previous;const state=await this.state();const pending=await this.ctx.storage.list({prefix:'command:'});const machines=state.machines.map(p=>({...p,ready:p.ready&&p.connected&&!p.revoked&&!pending.has('command:'+p.id)}));const run=reserve({run:state.run,machines:state.machines},b,machines);await this.ctx.storage.put('run',run);await this.ctx.storage.put('request:'+run.id,run);if(run.abandon){const target=await this.ctx.storage.get('pc:'+run.pcId);if(target)await this.ctx.storage.put('pc:'+run.pcId,{...target,checkpoint:false,checkpointRun:null});}this.send('agent',run.pcId,{type:'command',action:'run',run});return run;});}
 async serveUpdate(request,url){
  if(request.method!=='GET')return json({error:'GET required'},405);
  const id=url.searchParams.get('id'),p=id?await this.ctx.storage.get('pc:'+id):null;
  const provided=(request.headers.get('Authorization')||'').replace(/^Bearer /,'');
  if(!id||!p||p.revoked||!provided||await digest(provided)!==p.secret)return json({error:'Invalid device'},403);
  if(!this.env.UPDATES_KV)return json({error:'Updates not configured'},503);
  if(url.pathname==='/updates/manifest'){
   const text=await this.env.UPDATES_KV.get('manifest','text');
   if(!text)return json({error:'No update published'},404);
   return new Response(text,{status:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
  }
  const bundle=await this.env.UPDATES_KV.get('bundle','arrayBuffer');
  if(!bundle)return json({error:'No update bundle published'},404);
  return new Response(bundle,{status:200,headers:{'Content-Type':'application/zip','Cache-Control':'no-store'}});
 }
 async connect(request,url){
  if(request.headers.get('Upgrade')!=='websocket')return json({error:'WebSocket required'},400);let a;
    if(url.searchParams.has('ticket')){const key='ticket:'+await digest(url.searchParams.get('ticket'));a=await this.ctx.storage.get(key);await this.ctx.storage.delete(key);if(!a||a.expires<Date.now())return json({error:'Ticket expired'},403);a={role:'browser',id:crypto.randomUUID(),email:a.email,scope:a.scope||'automation',expires:Date.now()+300000};}
  else{const id=url.searchParams.get('id'),p=await this.ctx.storage.get('pc:'+id);if(!p||p.revoked||await digest((request.headers.get('Authorization')||'').replace(/^Bearer /,''))!==p.secret)return json({error:'Invalid device'},403);a={role:'agent',id};for(const s of this.sockets('agent',id))s.close(1000,'Replaced');}
  const pair=new WebSocketPair();this.ctx.acceptWebSocket(pair[1]);pair[1].serializeAttachment(a);return new Response(null,{status:101,webSocket:pair[0]});
 }
 async connectDatabase(request){
  if(request.headers.get('Upgrade')!=='websocket')return json({error:'WebSocket required'},400);
  const pair=new WebSocketPair(),nonce=token();
  this.ctx.acceptWebSocket(pair[1]);
  pair[1].serializeAttachment({role:'database-pending',nonce,expires:Date.now()+15000});
  pair[1].send(JSON.stringify({type:'databaseChallenge',nonce}));
  return new Response(null,{status:101,webSocket:pair[0]});
 }
 async authenticateDatabase(ws,attachment,message){
  const expected=this.env.DATABASE_AGENT_SECRET;
  if(attachment.expires<Date.now()||message?.type!=='databaseAuthenticate'||message.nonce!==attachment.nonce||
      !expected||typeof message.secret!=='string'||await digest(message.secret)!==await digest(expected)){
    ws.close(1008,'Database agent authentication failed');
    return;
  }
  for(const old of this.sockets('database','plate-tracker'))old.close(1000,'Database agent replaced');
  ws.serializeAttachment({role:'database',id:'plate-tracker'});
  ws.send(JSON.stringify({type:'databaseReady'}));
 }
 async databaseQuery(ws,attachment,message){
  if(attachment.scope!=='plate-tracker'||message?.type!=='databaseQuery'||
      !/^[A-Za-z0-9_-]{1,80}$/.test(message.requestId||''))throw Error('Invalid database request');
  const query=message.query;
  if(!query||!['status','orders'].includes(query.kind))throw Error('Invalid database query');
  const safeQuery={kind:query.kind};
  if(query.kind==='orders'){
    const limit=Number(query.limit??50),search=String(query.q??'').trim(),cursor=query.cursor==null?'':String(query.cursor);
    if(!Number.isInteger(limit)||limit<1||limit>100||search.length>100||cursor.length>512)throw Error('Invalid database query parameters');
    if(cursor&&!/^[A-Za-z0-9_-]+$/.test(cursor))throw Error('Invalid database cursor');
    safeQuery.limit=limit;safeQuery.q=search;safeQuery.cursor=cursor;
  }
  const agent=this.sockets('database','plate-tracker')[0];
  if(!agent){ws.send(JSON.stringify({type:'databaseResult',requestId:message.requestId,status:503,error:'Database host is offline'}));return;}
  const relayRequestId=token();
  const pending=await this.ctx.storage.list({prefix:'database-request:'});
  for(const [key,value] of pending)if(value.expires<Date.now())await this.ctx.storage.delete(key);
  if(pending.size>=50)throw Error('Database relay is busy');
  await this.ctx.storage.put('database-request:'+relayRequestId,{
    clientId:attachment.id,browserRequestId:message.requestId,email:attachment.email,
    expires:Date.now()+20000,
  });
  agent.send(JSON.stringify({type:'databaseQuery',requestId:relayRequestId,query:safeQuery}));
 }
 async databaseResult(ws,attachment,message){
  if(message?.type!=='databaseResult'||typeof message.requestId!=='string')throw Error('Invalid database response');
  const key='database-request:'+message.requestId,pending=await this.ctx.storage.get(key);
  if(!pending)return;
  await this.ctx.storage.delete(key);
  if(pending.expires<Date.now())return;
  const body=message.body;
  const serialized=JSON.stringify(body);
  if(typeof body!=='object'||body===null||serialized.length>300000){
    this.send('browser',pending.clientId,{type:'databaseResult',requestId:pending.browserRequestId,status:502,error:'Database response was invalid'});
    return;
  }
  this.send('browser',pending.clientId,{
    type:'databaseResult',requestId:pending.browserRequestId,
    status:Number.isInteger(message.status)&&message.status>=200&&message.status<=599?message.status:502,
    body,
  });
 }
 async webSocketMessage(ws,raw){try{
  if(typeof raw!=='string'||raw.length>400000)throw Error('Message too large');const m=JSON.parse(raw),a=ws.deserializeAttachment();
  if(a.role==='database-pending'){await this.authenticateDatabase(ws,a,m);return;}
  if(a.role==='database'){await this.databaseResult(ws,a,m);return;}
  if(a.role==='browser'){
   if(a.expires<Date.now()){ws.close(1008,'Renew authorization');return;}
   if(m.type==='runRequest'){
    try{const run=await this.start({...m.run,requestedBy:a.email});ws.send(JSON.stringify({type:'runResult',requestId:m.requestId,data:run}));await this.broadcast();}
    catch(e){ws.send(JSON.stringify({type:'runResult',requestId:m.requestId,error:e.message}));}
    return;
   }
   if(m.type==='state'){ws.send(JSON.stringify({type:'state',...await this.state()}));return;}
    if(m.type==='databaseQuery'){await this.databaseQuery(ws,a,m);return;}
   if(m.type==='read'){if(!['log','manifest','chunk','lanTicket','lanStatus'].includes(m.kind))throw Error('Invalid read');if(!this.sockets('agent',m.pcId).length){ws.send(JSON.stringify({type:'readResult',requestId:m.requestId,pcId:m.pcId,error:'This run’s PC is offline. Reconnect it to view its logs or outputs.'}));return;}this.send('agent',m.pcId,{type:'read',client:a.id,requestId:String(m.requestId).slice(0,80),kind:m.kind,runId:m.runId,file:m.file,offset:m.offset,sig:m.sig});return;}throw Error('Invalid message');
  }
    const pc=await this.ctx.storage.get('pc:'+a.id);if(!pc||pc.revoked){ws.close(1008,'Revoked');return;}
  if(m.type==='localRequest'){
   try{if(m.action==='stop'){const run=await this.ctx.storage.get('run');if(run?.pcId===a.id&&!terminal(run)){await this.ctx.storage.put('run',{...run,status:'stopping'});this.send('agent',a.id,{type:'command',action:'stop',runId:run.id});}}else await this.start({...m,pcId:a.id,requestedBy:'local:'+a.id});ws.send(JSON.stringify({type:'localReply',id:m.id}));await this.broadcast();}catch(e){ws.send(JSON.stringify({type:'localReply',id:m.id,error:e.message}));}return;
  }
  if(m.type==='heartbeat'){const d=m.data||{};const lanUrl=validLanUrl(d.lanUrl);const updateSource=String(d.updateSource||'').slice(0,80);const latestRun=sanitizeLatestRun(d.latestRun);await this.ctx.storage.put('pc:'+a.id,{...pc,seen:Date.now(),makeReady:!!d.makeReady,ready:!!d.ready,reason:String(d.reason||''),accounts:d.accounts||[],accountSlots:d.accountSlots||[],version:d.version,updateVersion:d.updateVersion||'',updateError:String(d.updateError||'').slice(0,250),updateSource,lanUrl,latestRun,hasBalanceHeat:d.hasBalanceHeat===undefined?undefined:!!d.hasBalanceHeat,checkpoint:!!d.checkpoint,accountVersion:d.accountVersion,files:d.files||[]});if(d.checkpoint===false)await this.clearCheckpoint(a.id);try{ws.send(JSON.stringify({type:'peers',peerToken:await this.getPeerToken(),peers:await this.activePeersFor(a.id)}));}catch{}const run=await this.ctx.storage.get('run');if(run?.pcId===a.id&&!terminal(run))this.send('agent',a.id,{type:'command',action:run.status==='stopping'?'stop':'run',run,runId:run.id});const cmd=await this.ctx.storage.get('command:'+a.id);if(cmd)this.send('agent',a.id,cmd);await this.broadcast();return;}
  if(m.type==='agentError'){const run=await this.ctx.storage.get('run');if(run?.pcId===a.id&&run.status==='reserved'){const next={...run,status:'failed',checkpoint:false,updatedAt:Date.now(),error:String(m.error||'Agent rejected run before start').slice(0,500)};await this.ctx.storage.put('run',next);await this.ctx.storage.put('history:'+next.createdAt,next);await this.ctx.storage.put('pc:'+a.id,{...pc,lastRun:Date.now()});await this.broadcast();}return;}
  if(m.type==='ack'){const cmd=await this.ctx.storage.get('command:'+a.id);if(cmd?.id===m.id){if(cmd.action==='clear'){await this.clearCheckpoint(a.id);const currentPc=await this.ctx.storage.get('pc:'+a.id)||pc;await this.ctx.storage.put('pc:'+a.id,{...currentPc,checkpoint:false,checkpointRun:null,checkpointClearing:false});}await this.ctx.storage.delete('command:'+a.id);await this.broadcast();}return;}
  if(m.type==='status'){const run=await this.ctx.storage.get('run');if(run?.id!==m.runId||run.pcId!==a.id)return;if(!['running','completed','failed','stopped'].includes(m.status))throw Error('Invalid status');const workflowStatus=['completed','failed','stopped'].includes(m.workflowStatus)?m.workflowStatus:undefined;const received={...run,status:m.status,workflowStatus,checkpoint:m.status==='completed'?false:!!m.checkpoint,updatedAt:Date.now(),stage:m.stage||0,error:String(m.error||'').slice(0,500)};const next=this.normalizedRun(received);if(next.status==='completed'&&next.checkpoint)next.checkpoint=false;await this.ctx.storage.put('run',next);if(terminal(next)){await this.ctx.storage.put('history:'+next.createdAt,next);const checkpointRun=next.checkpoint?{id:next.id,pcId:a.id,pcName:next.pcName||pc.name,scope:next.scope,account:next.account,years:next.years,stage:next.stage,status:next.status,error:next.error,createdAt:next.createdAt,updatedAt:next.updatedAt}:null;await this.ctx.storage.put('pc:'+a.id,{...pc,lastRun:Date.now(),checkpoint:!!next.checkpoint,checkpointRun});}await this.broadcast();return;}
  if(m.type==='readResult')this.send('browser',m.client,{...m,pcId:a.id});
 }catch(e){ws.send(JSON.stringify({type:'error',error:e.message}));}}
 webSocketClose(ws,code){try{ws.close(code===1006?1000:code)}catch{}}
 webSocketError(ws){try{ws.close(1011)}catch{}}
 async nextAlarm(){await scheduleAlarm(this);}
 async alarm(){await scheduledAlarm(this);}
}
