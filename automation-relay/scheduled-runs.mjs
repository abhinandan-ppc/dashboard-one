import {indiaYear, nextScheduledTime} from './schedule.mjs';
import {terminal} from './auth.mjs';
import {SCOPES} from './coordinator.mjs';
import {isCleanupFailure} from '../public/js/modules/automation-log.js';

const ACCOUNT = '11103144';
const TIMEOUT = 300000;
const RETRY_DELAY = 300000;
const SAP_STALL_ERROR = 'Scheduled SAP connection stalled for five minutes';

function normalizeScope(value) {
  const scope = value == null || value === '' ? 'all' : String(value).trim();
  if (!SCOPES.includes(scope)) throw Error('Select one stage or consecutive stages (Auto BTR → Auto BTP → EBTP → Balance Heat)');
  return scope;
}

function normalizeAccount(value) {
  const account = value == null || String(value).trim() === '' ? ACCOUNT : String(value).trim();
  if (account.length > 64 || /[\r\n]/.test(account)) throw Error('Enter a valid SAP user account');
  return account;
}

function normalizeYears(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw Error('Invalid export years');
  const unique = [...new Set(value.map(Number))];
  if (unique.some(y => !Number.isInteger(y) || y < 2000 || y > 2100)) throw Error('Select valid export years (2000–2100)');
  return unique.sort((a, b) => a - b);
}

export async function saveSchedules(pool, input) {
  if (!Array.isArray(input) || input.length > 30) throw Error('Invalid schedules');
  const machines = (await pool.state()).machines;
  const ids = new Set();
  const now = Date.now();
  const schedules = input.map(s => {
    if (!/^[\w-]{1,100}$/.test(s.id || '') || ids.has(s.id)) throw Error('Invalid schedule ID');
    ids.add(s.id);
    if (!Array.isArray(s.pcs) || !s.pcs.length || new Set(s.pcs).size !== s.pcs.length || s.pcs.some(id => !machines.some(p => p.id === id && !p.revoked))) throw Error('Select at least one enrolled PC per schedule');
    return {
      id: s.id,
      time: s.time,
      enabled: !!s.enabled,
      pcs: s.pcs,
      scope: normalizeScope(s.scope),
      account: normalizeAccount(s.account),
      years: normalizeYears(s.years),
      nextAt: nextScheduledTime(s.time, now),
    };
  });
  await pool.ctx.storage.put('schedules', schedules);
  await pool.ctx.storage.delete('schedule');
  await scheduleAlarm(pool);
  await pool.broadcast();
}

export async function scheduleAlarm(pool) {
  const storage = pool.ctx.storage;
  const saved = await storage.get('schedules');
  const legacy = !saved && await storage.get('schedule');
  if (legacy?.time) { await storage.setAlarm(nextScheduledTime(legacy.time)); return; }
  const schedules = saved || [];
  const job = await storage.get('scheduledJob');
  const times = schedules.filter(s => s.enabled).map(s => s.nextAt);
  if (job) times.push(job.retryAt && job.retryAt > Date.now() ? job.retryAt : Date.now() + 10000);
  if (times.length) await storage.setAlarm(Math.max(Date.now() + 100, Math.min(...times)));
  else await storage.deleteAlarm();
}

async function missed(pool, time, message, scheduleId) {
  const id = crypto.randomUUID();
  await pool.ctx.storage.put('history:' + time + ':' + id, {id, createdAt:time, status:'missed', error:message, scheduleId, requestedBy:'schedule'});
}

export async function scheduledAlarm(pool) {
  const store = pool.ctx.storage, now = Date.now();
  const saved = await store.get('schedules');
  const legacy = !saved && await store.get('schedule');
  if (legacy?.time) {
    try { await pool.start({id:'scheduled-'+Math.floor((now+19800000)/86400000),scope:'all',account:legacy.account,years:[indiaYear(now)],requestedBy:'schedule'}); }
    catch(e) { await missed(pool,now,e.message,'legacy'); }
    await pool.broadcast(); await scheduleAlarm(pool); return;
  }
  let schedules = saved || [];
  let job = await store.get('scheduledJob');
  for (const s of schedules) {
    if (!s.enabled || s.nextAt > now) continue;
    const due = s.nextAt;
    s.nextAt = nextScheduledTime(s.time, now);
    const run = await store.get('run');
    if (job || !terminal(run)) await missed(pool, due, 'A run was already active at the scheduled time.', s.id);
    else {
      job = {
        id: crypto.randomUUID(),
        scheduleId: s.id,
        pcs: [...s.pcs],
        scope: SCOPES.includes(s.scope) ? s.scope : 'all',
        account: s.account || ACCOUNT,
        years: Array.isArray(s.years) && s.years.length ? [...s.years] : [],
        index: 0,
        retries: 0,
        current: null,
        due,
        pendingSince: now,
      };
      await store.put('scheduledJob', job);
    }
  }
  await store.put('schedules', schedules);
  if (job) {
    let run = await store.get('run');
    if ((job.current && run?.id !== job.current) || (!job.current && job.failedRunId && run?.id !== job.failedRunId)) {
      await missed(pool, now, 'Another run replaced the scheduled run.', job.scheduleId);
      job = null;
    } else if (!job.current && job.failedRunId && run?.status==='failed' && isCleanupFailure(run.error)) {
      // Cancel a retry queued by an older relay before this fix was deployed.
      job = null;
    } else if (job.current && !terminal(run)) {
      const pc = await store.get('pc:' + run.pcId);
      if (now - (pc?.seen || run.createdAt) >= TIMEOUT) {
        run = {...run, status:'failed', checkpoint:false, error:'PC disconnected for five minutes; it may still be running.', updatedAt:now};
        await store.put('run', run);
        await store.put('history:' + run.createdAt, run);
        job.disconnectedTimeout=true;
      }
    }
    if (job && job.current && terminal(run)) {
      // A cleanup error can follow a successful workflow. Do not automatically
      // run it again until that outcome and host readiness are verified.
      if (run.status === 'completed' || run.status === 'stopped' || (run.status==='failed'&&isCleanupFailure(run.error))) job = null;
      else {
        if (!job.disconnectedTimeout && job.retries < 3) job.retries++;
        else { job.index++; job.retries = 0; }
        job.current = null;
        job.failedRunId = run.id;
        job.pendingSince = now;
        job.retryAt = job.disconnectedTimeout ? now : run.error?.startsWith(SAP_STALL_ERROR) ? now + 10000 : Math.max(now,run.updatedAt||now) + RETRY_DELAY;
        delete job.disconnectedTimeout;
      }
    }
    // Preserve the previous release's pending retries when upgrading in place.
    if(job && !job.current && job.retries && !job.retryAt)job.retryAt=(job.pendingSince||now)+RETRY_DELAY;
    if (job && !job.current && (!job.retryAt || now>=job.retryAt)) {
      const state = await pool.state();
      const jobAccount = job.account || ACCOUNT;
      const jobScope = SCOPES.includes(job.scope) ? job.scope : 'all';
      const jobYears = Array.isArray(job.years) && job.years.length ? job.years : [indiaYear(job.due)];
      // Disconnected hosts remain eligible for the existing offline failover.
      // An online but unready host gets the same three delayed opportunities.
      while (job.index < job.pcs.length) {
        const pc = state.machines.find(p => p.id === job.pcs[job.index]);
        const eligible = pc && !pc.revoked && pc.connected && pc.ready && now-pc.seen < 30000 && pc.accounts?.includes(jobAccount);
        if (eligible) break;
        if (job.retries && pc?.connected && now-pc.seen < 30000) {
          if(job.retries<3)job.retries++;else{job.index++;job.retries=0;}
          job.retryAt=now+RETRY_DELAY;
          break;
        }
        job.index++; job.retries = 0;
      }
      if (job.index >= job.pcs.length) {
        await missed(pool, now, 'All scheduled PCs failed or were unavailable.', job.scheduleId);
        job = null;
      } else {
        const pc = state.machines.find(p => p.id === job.pcs[job.index]);
        if ((!job.retryAt || now>=job.retryAt) && pc?.connected && pc.ready && now-pc.seen < 30000 && pc.accounts?.includes(jobAccount)) {
          const id = 'scheduled-' + crypto.randomUUID();
          // Persist the dispatch intent first so an interrupted alarm cannot
          // silently launch the same scheduled attempt a second time.
          job.current = id;
          await store.put('scheduledJob', job);
          try {
            const started = await pool.start({id, pcId:pc.id, scope:jobScope, account:jobAccount, years:jobYears, requestedBy:'schedule', resume:false, abandon:true});
            job.current = started.id;
            job.retryAt = null;
            job.failedRunId = null;
          } catch (e) {
            if (!terminal(await store.get('run'))) { await missed(pool, now, 'A run became active before the schedule could start.', job.scheduleId); job = null; }
            else { job.current=null; if(job.retries<3)job.retries++;else{job.index++;job.retries=0;}job.retryAt=now+RETRY_DELAY; }
          }
        }
      }
    }
    if (job) await store.put('scheduledJob', job); else await store.delete('scheduledJob');
  }
  await pool.broadcast();
  await scheduleAlarm(pool);
}
