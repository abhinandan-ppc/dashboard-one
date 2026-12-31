// Render terminal output as plain text; keep timestamps and message order.
export function cleanAutomationLog(value) {
  return String(value ?? '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[@-_]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
}

export function logEntries(text,full=false){
 const result=[];
 for(const raw of text.split('\n')){
  if(!raw.trim())continue;
  const match=raw.match(/^\s*\[(\d{1,2}:\d{2}:\d{2})\]\s*(.*)$/);
  let message=(match?match[2]:raw).trim();
  if(!full){
   if(/^[\s=+|*#_─━┌┐└┘│┼┬┴├┤-]{3,}$/.test(message))continue;
   message=message.replace(/^\|\s*(.*?)\s*\|?$/,'$1').trim();
   if(/^(?:SAP reporting automation suite|AUTO BTP\s*\/\s*AUTO BTR)$/i.test(message))continue;
  }
  if(!message)continue;
  const level=/\b(error|failed|failure|fatal)\b/i.test(message)?'error':/\b(warn(?:ing)?|retrying)\b/i.test(message)?'warning':/\b(success(?:ful(?:ly)?)?|completed|finished)\b/i.test(message)?'success':/PHASE|--- Batch/.test(message)?'phase':'info';
  result.push({time:match?match[1]:'',message,level});
 }
 return result;
}
const SCOPE_STAGES={
 all:['btr','btp','ebtp','balance-heat'],
 btr:['btr'],
 btp:['btp'],
 ebtp:['ebtp'],
 'balance-heat':['balance-heat'],
 'btr-btp':['btr','btp'],
 'btp-ebtp':['btp','ebtp'],
 'ebtp-balance-heat':['ebtp','balance-heat'],
 'btr-btp-ebtp':['btr','btp','ebtp'],
 'btp-ebtp-balance-heat':['btp','ebtp','balance-heat'],
};
export function workflowStepState(index,stage,status,scope='all'){
 const stages=SCOPE_STAGES[scope]||SCOPE_STAGES.all;
 const group=index<4?'btr':index<10?'btp':index<18?'ebtp':'balance-heat';
 const included=stages.includes(group);
 return {done:included&&(status==='completed'||index<stage-1),active:included&&index===stage-1&&!['completed','failed','stopped','missed'].includes(status),skipped:!included,failed:included&&index===stage-1&&['failed','stopped'].includes(status)};
}

export const isCleanupFailure=error=>/^(?:Post-run )?process cleanup failed:/i.test(String(error||''));
export function hasSuccessfulCompletionLog(log){
 return /All selected steps are finished successfully\.|All steps completed successfully\.|ALL STEPS COMPLETED SUCCESSFULLY!/i.test(String(log||''));
}
function hasExpectedOutputs(run,manifest){
 const names=new Set((manifest.files||[]).map(file=>String(file.name||'').toLowerCase()));
 const stages=SCOPE_STAGES[run.scope]||SCOPE_STAGES.all;
 if(run.scope==='btr')return names.has('auto btr.xlsx');
 if(stages.includes('btp')&&!stages.includes('ebtp'))return names.has('btpexcel.xlsx');
 if(stages.includes('ebtp')&&(!names.has('noplan.xlsx')||![...names].some(name=>/^ebtp-.*\.xlsx$/.test(name))))return false;
 if(stages.includes('balance-heat')&&![...names].some(name=>/^balance heats as on .*\.xlsx$/.test(name)))return false;
 return true;
}
export function workflowOutcome(run,manifest,log){
 if(!run)return undefined;
 const cleanupFailure=run.status==='failed'&&isCleanupFailure(run.error);
 const missingCompletionMarker=run.status==='failed'&&run.error==='Workflow did not confirm successful completion';
 if(cleanupFailure&&run.workflowStatus==='completed')return 'completed';
 if(cleanupFailure||missingCompletionMarker){
  if(manifest?.run?.id!==run.id || (manifest.run.scope&&manifest.run.scope!==run.scope))return run.status;
  if(manifest.status==='completed'||manifest.workflowStatus==='completed')return 'completed';
  if(hasExpectedOutputs(run,manifest)&&hasSuccessfulCompletionLog(log))return 'completed';
 }
 return run.status;
}

export function batchProgress(text){
 const plan=[...text.matchAll(/AUTO-PLANNED BATCHES:\s*(\d+)/gi)].at(-1);
 const batch=[...text.matchAll(/---\s*Batch\s+(\d+)\s*\/\s*(\d+)/gi)].at(-1);
 return {total:batch?Number(batch[2]):plan?Number(plan[1]):0,current:batch?Number(batch[1]):0};
}
