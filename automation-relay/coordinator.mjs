export const SCOPES = ['all', 'btr', 'btp', 'ebtp', 'balance-heat', 'balance-heat-ws', 'btr-btp', 'btp-ebtp', 'ebtp-balance-heat', 'btr-btp-ebtp', 'btp-ebtp-balance-heat'];
const hasCheckpoint = (pc, state) => Boolean(pc?.checkpoint || pc?.checkpointRun || (state?.run?.checkpoint && state.run.pcId === pc?.id));
function resolveCheckpointRun(state, request, machines) {
  if (request.pcId) {
    const target = (state.machines || []).find(p => p.id === request.pcId) || machines.find(p => p.id === request.pcId);
    if (target) {
      const own = target.checkpointRun || (state.run?.checkpoint && state.run.pcId === target.id ? state.run : null);
      if (!own) throw new Error('No saved checkpoint is available on this PC');
      return own;
    }
  }
  if (state.run?.checkpoint) return state.run;
  throw new Error('No saved checkpoint is available to resume');
}
export function reserve(state, request, machines, now = Date.now()) {
  let resumePcId = null;
  if(request.resume){
    const checkpointRun = resolveCheckpointRun(state, request, machines);
    resumePcId = checkpointRun.pcId;
    request={...request,pcId:checkpointRun.pcId,scope:checkpointRun.scope,account:checkpointRun.account,years:checkpointRun.years,abandon:false};
  }
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(request.id||'') || !SCOPES.includes(request.scope) || typeof request.account!=='string') throw new Error('Invalid run request');
  if (state.run?.id === request.id) return state.run;
  if (state.run && !['completed', 'failed', 'stopped'].includes(state.run.status)) throw new Error('A run is already reserved');
  let eligible = machines.filter(pc => pc.ready && now - pc.seen < 30000 && pc.accounts?.includes(request.account) && (!request.pcId || pc.id===request.pcId) && (!resumePcId || pc.id === resumePcId));
  if (!eligible.length) throw new Error('No compatible PC is ready. Retry when one is available.');
  if (!request.abandon && !request.resume) {
    if (request.pcId) {
      if (hasCheckpoint(eligible[0], state)) throw new Error('Choose resume or start fresh');
    } else {
      const clean = eligible.filter(pc => !hasCheckpoint(pc, state));
      if (!clean.length) throw new Error('Choose resume or start fresh');
      eligible = clean;
    }
  }
  eligible.sort((a, b) => a.lastRun - b.lastRun || a.id.localeCompare(b.id));
  if (!Array.isArray(request.years) || !request.years.length || request.years.some(y => !Number.isInteger(y) || y < 2000 || y > 2100)) throw new Error('Invalid export years');
  return { id:request.id,scope:request.scope,account:request.account,years:request.years,resume:!!request.resume,abandon:!!request.abandon,requestedBy:request.requestedBy, pcId: eligible[0].id, pcName: eligible[0].name, status: 'reserved', createdAt: now };
}
