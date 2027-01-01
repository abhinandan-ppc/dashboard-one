const STAGE_ITEMS = [
  ['btr', 'BTR'],
  ['btp', 'BTP'],
  ['ebtp', 'EBTP'],
  ['balance-heat', 'Balance Heat'],
];
const STAGE_FULL_LABELS = {
  btr: 'Auto BTR',
  btp: 'Auto BTP',
  ebtp: 'EBTP',
  'balance-heat': 'Balance Heat',
};
const VALID_SCOPES = new Set([
  'all', 'btr', 'btp', 'ebtp', 'balance-heat',
  'btr-btp', 'btp-ebtp', 'ebtp-balance-heat',
  'btr-btp-ebtp', 'btp-ebtp-balance-heat',
]);
const DEFAULT_ACCOUNT = '11103144';

function scopeToStages(scope) {
  const s = scope || 'all';
  if (s === 'all') return ['btr', 'btp', 'ebtp', 'balance-heat'];
  return STAGE_ITEMS
    .map(([id]) => id)
    .filter(id => id === 'btp'
      ? /(^|-)btp(-|$)/.test(s)
      : id === 'ebtp'
        ? /(^|-)ebtp(-|$)/.test(s)
        : id === 'btr'
          ? /(^|-)btr(-|$)/.test(s)
          : s.includes('balance-heat'));
}

function stagesToScope(stages) {
  const ordered = STAGE_ITEMS.map(([id]) => id).filter(id => stages.includes(id));
  if (ordered.length === STAGE_ITEMS.length) return 'all';
  return ordered.join('-');
}

function formatScope(scope) {
  const s = scope || 'all';
  if (s === 'all') return 'Full workflow (BTR + BTP + EBTP + Balance Heat)';
  const stages = scopeToStages(s);
  return stages.length ? stages.map(id => STAGE_FULL_LABELS[id] || id).join(' + ') : s;
}

function formatYears(years) {
  if (!Array.isArray(years) || !years.length) return 'Current year';
  return [...years].sort((a, b) => a - b).join(', ');
}

function collectAccounts(machines, extraAccount) {
  const seen = new Set();
  for (const pc of machines || []) {
    if (pc.revoked) continue;
    for (const u of pc.accounts || []) {
      const cleaned = String(u || '').trim();
      if (cleaned && !/"|&\s*UID\d/i.test(cleaned)) seen.add(cleaned);
    }
  }
  if (extraAccount && String(extraAccount).trim()) seen.add(String(extraAccount).trim());
  if (!seen.size) seen.add(DEFAULT_ACCOUNT);
  return [...seen];
}

export function setupScheduleControls({getState, save}) {
  const $ = id => document.getElementById(id);
  let draft = [];
  const timeEdits = new WeakMap();
  const dialog = $('scheduleDialog'), list = $('scheduleList');
  const button = (text, action, disabled = false) => {
    const el = document.createElement('button'); el.type='button'; el.textContent=text; el.disabled=disabled; el.onclick=action; return el;
  };
  function render() {
    const state=getState(), root=$('scheduleSummary');
    root.replaceChildren();
    for (const s of state.schedules || []) {
      const line=document.createElement('p');
      const pcs=s.pcs.map(id=>state.machines.find(p=>p.id===id)?.name||'Removed PC').join(' → ');
      line.textContent=`${s.time} IST · ${s.enabled?'Enabled':'Paused'} · ${formatScope(s.scope)} · User ${s.account||DEFAULT_ACCOUNT} · Years: ${formatYears(s.years)} · ${pcs}`;
      root.append(line);
    }
    if (!root.children.length) root.textContent=state.legacySchedule?.time?`Existing schedule: ${state.legacySchedule.time} IST. Open settings to choose its PC order.`:'No schedules configured.';
    const job=state.scheduledJob;
    if(job?.retryAt&&!job.current){
      const pc=state.machines.find(p=>p.id===job.pcs?.[job.index]);
      const status=document.createElement('p');status.setAttribute('role','status');
      const time=new Date(job.retryAt).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',second:'2-digit'});
      status.textContent=job.retries?`Scheduled retry ${job.retries} of 3 on ${pc?.name||'the selected PC'} after ${time} IST.`:`Scheduled run will try ${pc?.name||'the next available PC'} after ${time} IST.`;
      root.append(status);
    }
  }
  function draw() {
    list.replaceChildren();
    const machines=getState().machines.filter(p=>!p.revoked);
    const currentYear=new Date().getFullYear();
    const baseYears=Array.from({length:8},(_,i)=>currentYear-i);
    for (const [index,s] of draft.entries()) {
      if(!s.scope)s.scope='all';
      if(!s.account)s.account=DEFAULT_ACCOUNT;
      if(!Array.isArray(s.years))s.years=[];

      const section=document.createElement('section'); section.className='schedule-editor';

      // Row 1: Title + Enabled toggle on left, Remove on right
      const header=document.createElement('div'); header.className='schedule-editor-header';
      const titleGroup=document.createElement('div'); titleGroup.className='schedule-title-group';
      const heading=document.createElement('h3'); heading.textContent=`Schedule ${index+1}`;
      const enabled=document.createElement('label'); enabled.className='schedule-enabled';
      const check=document.createElement('input'); check.type='checkbox'; check.checked=s.enabled; check.onchange=()=>{s.enabled=check.checked};
      enabled.append(check,document.createTextNode('Enabled'));
      titleGroup.append(heading,enabled);
      const remove=button('Remove',()=>{draft.splice(index,1);draw()}); remove.className='schedule-remove';
      remove.setAttribute('aria-label',`Remove schedule ${index+1}`);
      header.append(titleGroup,remove);

      // Row 2: Compact top controls — Time (India) | SAP user account
      const topRow=document.createElement('div'); topRow.className='schedule-top-grid';
      const label=document.createElement('div'); label.className='schedule-time';
      const caption=document.createElement('span'); caption.className='schedule-mini-label'; caption.textContent='Time (IST)';
      const time=document.createElement('div'); time.className='schedule-time-controls'; time.setAttribute('role','group'); time.setAttribute('aria-label',`Schedule ${index+1} time in India`);
      const parts=/^(\d{2}):(\d{2})$/.exec(s.time||''); const initialHour=parts?Number(parts[1]):8;
      const savedEdit=timeEdits.get(s); let period=savedEdit?.period||(initialHour>=12?'PM':'AM');
      const hour=document.createElement('input'); hour.type='number'; hour.min='1'; hour.max='12'; hour.inputMode='numeric'; hour.value=savedEdit?savedEdit.hour:String(initialHour%12||12).padStart(2,'0'); hour.setAttribute('aria-label','Hour');
      const separator=document.createElement('span'); separator.className='schedule-time-separator'; separator.setAttribute('aria-hidden','true'); separator.textContent=':';
      const minute=document.createElement('input'); minute.type='number'; minute.min='0'; minute.max='59'; minute.inputMode='numeric'; minute.value=savedEdit?savedEdit.minute:(parts?parts[2]:'00'); minute.setAttribute('aria-label','Minute');
      const periodGroup=document.createElement('div'); periodGroup.className='schedule-period'; periodGroup.setAttribute('role','group'); periodGroup.setAttribute('aria-label','AM or PM');
      const am=button('AM',()=>setPeriod('AM')), pm=button('PM',()=>setPeriod('PM'));
      function updateTime(){timeEdits.set(s,{hour:hour.value,minute:minute.value,period});const h=Number(hour.value),m=Number(minute.value);if(hour.value===''||minute.value===''||!Number.isInteger(h)||!Number.isInteger(m)||h<1||h>12||m<0||m>59){s.time='';return}s.time=String((h%12)+(period==='PM'?12:0)).padStart(2,'0')+':'+String(m).padStart(2,'0')}
      function setPeriod(value){period=value;am.setAttribute('aria-pressed',String(value==='AM'));pm.setAttribute('aria-pressed',String(value==='PM'));updateTime()}
      hour.oninput=minute.oninput=updateTime;
      hour.onblur=()=>{if(hour.value!==''&&Number(hour.value)>=1&&Number(hour.value)<=12)hour.value=String(Number(hour.value)).padStart(2,'0')};
      minute.onblur=()=>{if(minute.value!==''&&Number(minute.value)>=0&&Number(minute.value)<=59)minute.value=String(Number(minute.value)).padStart(2,'0')};
      periodGroup.append(am,pm); setPeriod(period); time.append(hour,separator,minute,periodGroup); label.append(caption,time);

      const acctWrap=document.createElement('label'); acctWrap.className='schedule-account-field';
      const acctCaption=document.createElement('span'); acctCaption.className='schedule-mini-label'; acctCaption.textContent='SAP user';
      const acctSelect=document.createElement('select'); acctSelect.setAttribute('aria-label',`Schedule ${index+1} SAP user account`);
      for(const u of collectAccounts(machines,s.account)){acctSelect.add(new Option(u,u,u===s.account,u===s.account));}
      acctSelect.onchange=()=>{s.account=acctSelect.value};
      acctWrap.append(acctCaption,acctSelect);
      topRow.append(label,acctWrap);

      // Row 3: 2-column compact row — Steps | Export years
      const midGrid=document.createElement('div'); midGrid.className='schedule-options-grid';

      const scopeSet=document.createElement('fieldset'); scopeSet.className='schedule-compact-group';
      const scopeLegend=document.createElement('legend'); scopeLegend.textContent='Steps'; scopeSet.append(scopeLegend);
      const scopeGrid=document.createElement('div'); scopeGrid.className='schedule-chip-row';
      const selectedStages=new Set(scopeToStages(s.scope));
      const scopeWarn=document.createElement('p'); scopeWarn.className='schedule-inline-hint';
      const syncScope=()=>{
        const next=stagesToScope([...selectedStages]);
        s.scope=next;
        if(!next){scopeWarn.textContent='Pick at least one step.';scopeWarn.dataset.tone='danger';}
        else if(!VALID_SCOPES.has(next)){scopeWarn.textContent='Pick consecutive steps.';scopeWarn.dataset.tone='danger';}
        else{scopeWarn.textContent='';delete scopeWarn.dataset.tone;}
      };
      for(const [id,text] of STAGE_ITEMS){
        const lbl=document.createElement('label'); lbl.className='schedule-chip';
        lbl.title=STAGE_FULL_LABELS[id]||text;
        const cb=document.createElement('input'); cb.type='checkbox'; cb.value=id; cb.checked=selectedStages.has(id);
        cb.onchange=()=>{if(cb.checked)selectedStages.add(id);else selectedStages.delete(id);syncScope();};
        const span=document.createElement('span'); span.textContent=text;
        lbl.append(cb,span); scopeGrid.append(lbl);
      }
      scopeSet.append(scopeGrid,scopeWarn); syncScope();

      const yearsSet=document.createElement('fieldset'); yearsSet.className='schedule-compact-group';
      const yearsLegend=document.createElement('legend'); yearsLegend.textContent='Export years'; yearsSet.append(yearsLegend);
      const yearsGrid=document.createElement('div'); yearsGrid.className='schedule-chip-row';
      const allYears=[...new Set([...baseYears,...s.years])].sort((a,b)=>b-a);
      const yearHint=document.createElement('p'); yearHint.className='schedule-inline-hint';
      const syncYearsHint=()=>{yearHint.textContent=s.years.length?formatYears(s.years):'Default: current year';};
      for(const y of allYears){
        const lbl=document.createElement('label'); lbl.className='schedule-chip';
        const cb=document.createElement('input'); cb.type='checkbox'; cb.value=String(y); cb.checked=s.years.includes(y);
        cb.onchange=()=>{
          if(cb.checked){if(!s.years.includes(y))s.years.push(y);}
          else{s.years=s.years.filter(v=>v!==y);}
          s.years.sort((a,b)=>a-b);
          syncYearsHint();
        };
        const span=document.createElement('span'); span.textContent=String(y);
        lbl.append(cb,span); yearsGrid.append(lbl);
      }
      yearsSet.append(yearsGrid,yearHint); syncYearsHint();
      midGrid.append(scopeSet,yearsSet);

      // Row 4: Compact PC priority list + inline add control
      const pcSection=document.createElement('div'); pcSection.className='schedule-pc-section';
      const pcHead=document.createElement('div'); pcHead.className='schedule-pc-head';
      const help=document.createElement('span'); help.className='schedule-mini-label'; help.textContent='PC priority';
      const available=machines.filter(p=>!s.pcs.includes(p.id));
      const select=document.createElement('select'); select.setAttribute('aria-label','Add PC to schedule');
      for(const pc of available) select.add(new Option(pc.name,pc.id));
      if(!available.length){select.add(new Option('All PCs added',''));select.disabled=true}
      const addRow=document.createElement('div'); addRow.className='schedule-add-pc';
      addRow.append(select,button('+ Add PC',()=>{if(select.value){s.pcs.push(select.value);draw()}},!available.length));
      pcHead.append(help,addRow);
      pcSection.append(pcHead);

      if(!s.pcs.length){
        const empty=document.createElement('p'); empty.className='schedule-pc-empty'; empty.textContent='No PCs added yet.'; pcSection.append(empty);
      } else {
        const pcList=document.createElement('div'); pcList.className='schedule-pc-list';
        for (const [i,id] of s.pcs.entries()) {
          const pc=machines.find(p=>p.id===id), row=document.createElement('div'); row.className='schedule-pc-row';
          const name=document.createElement('span'); name.textContent=`${i+1}. ${pc?.name||'Removed PC'}`;
          const actions=document.createElement('div'); actions.className='schedule-pc-actions';
          const up=button('↑',()=>{[s.pcs[i-1],s.pcs[i]]=[s.pcs[i],s.pcs[i-1]];draw()},i===0),
                down=button('↓',()=>{[s.pcs[i+1],s.pcs[i]]=[s.pcs[i],s.pcs[i+1]];draw()},i===s.pcs.length-1),
                removePC=button('×',()=>{s.pcs.splice(i,1);draw()});
          up.setAttribute('aria-label',`Move ${pc?.name||'PC'} up`); up.title='Move up';
          down.setAttribute('aria-label',`Move ${pc?.name||'PC'} down`); down.title='Move down';
          removePC.setAttribute('aria-label',`Remove ${pc?.name||'PC'}`); removePC.title='Remove PC';
          actions.append(up,down,removePC); row.append(name,actions); pcList.append(row);
        }
        pcSection.append(pcList);
      }

      section.append(header,topRow,midGrid,pcSection);
      list.append(section);
    }
    if (!draft.length){const empty=document.createElement('div');empty.className='schedule-empty';const title=document.createElement('strong');title.textContent='No schedules yet';const description=document.createElement('p');description.textContent='Add a schedule to choose a time, steps, user account, export years, and PC priority.';empty.append(title,description);list.append(empty)}
  }
  $('editSchedules').onclick=()=>{const state=getState();draft=structuredClone(state.schedules||[]).map(s=>({...s,scope:s.scope||'all',account:s.account||DEFAULT_ACCOUNT,years:Array.isArray(s.years)?[...s.years]:[]}));if(!draft.length&&state.legacySchedule?.time)draft.push({id:crypto.randomUUID(),time:state.legacySchedule.time,enabled:true,pcs:[],scope:'all',account:DEFAULT_ACCOUNT,years:[]});$('scheduleFeedback').textContent='';draw();dialog.showModal()};
  $('closeSchedules').onclick=()=>dialog.close();
  $('addSchedule').onclick=()=>{draft.push({id:crypto.randomUUID(),time:'08:00',enabled:true,pcs:[],scope:'all',account:DEFAULT_ACCOUNT,years:[]});draw()};
  $('saveSchedules').onclick=async()=>{const btn=$('saveSchedules');btn.disabled=true;try{if(draft.some(s=>!s.time||!s.pcs.length))throw Error('Enter a valid time and choose at least one PC for each schedule.');if(draft.some(s=>!VALID_SCOPES.has(s.scope)))throw Error('Select one stage or consecutive stages (Auto BTR → Auto BTP → EBTP → Balance Heat) for each schedule.');if(draft.some(s=>!String(s.account||'').trim()))throw Error('Choose a SAP user account for each schedule.');await save(draft);dialog.close()}catch(e){$('scheduleFeedback').textContent=e.message}finally{btn.disabled=false}};
  return {render};
}
