const e = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
function control(type, value = '', attrs = {}) {
  const input = document.createElement('input');
  Object.assign(input, {type, value}, attrs);
  return input;
}
function field(title, input) {
  const label = e('label', undefined, 'ed-field');
  label.append(e('span', title), input);
  return label;
}
function action(label, handler, style = 'ed-quiet') {
  const button = e('button', label, style);
  button.type = 'button';
  button.addEventListener('click', handler);
  return button;
}
function section(title, subtitle) {
  const node = e('section', undefined, 'ed-card');
  node.append(e('h2', title));
  if (subtitle) node.append(e('p', subtitle, 'ed-subtitle'));
  return node;
}
const formatters = new Map();
function wallTime(ms, zone) {
  if (!formatters.has(zone)) {
    formatters.set(zone, new Intl.DateTimeFormat('en-GB', {timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}));
  }
  const parts = Object.fromEntries(formatters.get(zone).formatToParts(ms).map(p => [p.type,p.value]));
  return parts.year+'-'+parts.month+'-'+parts.day+'T'+parts.hour+':'+parts.minute;
}
export function instant(local, zone) {
  const wall = Date.parse(local + ':00Z');
  if (!Number.isFinite(wall)) return NaN;
  const candidates = [-86400000, 0, 86400000].map(delta => {
    const sample = wall + delta;
    const offset = Date.parse(wallTime(sample, zone) + ':00Z') - sample;
    return wall - offset;
  }).filter(candidate => wallTime(candidate, zone) === local);
  return candidates.length ? Math.min(...candidates) : NaN;
}
export function groupDates(options) {
  const groups = new Map();
  for (const option of options) {
    const key = option.date + (option.time ? '/timed' : '/whole');
    if (!groups.has(key)) groups.set(key, {date: option.date, times: []});
    if (option.time) groups.get(key).times.push(option.time);
  }
  return [...groups.values()];
}
function nextDate(date) {
  if (!date) return '';
  const day = new Date(date+'T12:00:00Z');
  day.setUTCDate(day.getUTCDate()+1);
  return day.toISOString().slice(0,10);
}
function formatWhen(ms, zone) {
  return new Intl.DateTimeFormat(undefined,{timeZone:zone,weekday:'short',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(ms);
}

export function mountEditor(root, {poll = null, passcode = '', onSaved} = {}) {
  const form = e('form', undefined, 'overlap-editor');
  root.replaceChildren(form);
  const back = e('a', poll ? 'Back to poll' : 'Back to home','ed-back');
  back.href = poll ? '/'+poll.code.toLowerCase() : '/';
  const heading = e('header', undefined, 'ed-heading');
  heading.append(back,e('h1',poll ? 'Edit your event' : 'Create an event'));
  form.append(heading);

  const details = section('Event details');
  const title = control('text',poll?.title,{required:true,maxLength:120,placeholder:'e.g. Dinner with friends',autocomplete:'off'});
  const location = control('text',poll?.location,{maxLength:250,placeholder:'e.g. The corner café'});
  const mapUrl = control('url',poll?.mapUrl,{maxLength:2048,placeholder:'https://maps.app.goo.gl/…'});
  const mapPreview = e('small',undefined,'ed-map-preview');
  mapPreview.setAttribute('aria-live','polite');
  let lookupVersion=0;
  let lookupTimer;
  function updateLocation(){
    const version=++lookupVersion;
    clearTimeout(lookupTimer);
    const label=location.value.trim(), url=mapUrl.value.trim();
    mapPreview.textContent=label ? 'Shown on the poll: '+label : url ? 'Shown on the poll: View on Google Maps' : '';
    if(label || !url || !mapUrl.validity.valid) return;
    lookupTimer=setTimeout(async()=>{
      try {
        const r=await fetch('/api/location?url='+encodeURIComponent(url));
        if(!r.ok)return;
        const {label}=await r.json();
        if(version===lookupVersion && label) mapPreview.textContent='Shown on the poll: '+label;
      }catch{}
    },400);
  }
  location.addEventListener('input',updateLocation);
  mapUrl.addEventListener('input',updateLocation);
  updateLocation();
  const placeFields=e('div',undefined,'ed-pair');
  placeFields.append(field('Location (optional)',location),field('Google Maps Link (optional)',mapUrl));
  details.append(field('Event title',title),placeFields,mapPreview);
  form.append(details);

  const dates=section('Proposed dates','Add a date on its own or include specific start times.');
  const zone=e('select');
  const initialZone=poll?.timeZone||Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
  const zones=[...new Set([initialZone,'UTC',...(Intl.supportedValuesOf?.('timeZone')||[])])];
  for(const name of zones){const o=e('option',name.replaceAll('_',' '));o.value=name; zone.append(o);}
  zone.value=initialZone;
  const duration=control('number',poll?.duration??'',{min:'1',max:'10080',placeholder:'Minutes'});
  const prefs=e('div',undefined,'ed-pair');
  prefs.append(field('Event time zone',zone),field('Duration in minutes (optional)',duration));
  const days=e('div',undefined,'ed-days');
  let rows=groupDates(poll?.options||[]);
  if(!rows.length)rows=[{date:'',times:[]}];
  function renderDays(){
    days.replaceChildren();
    rows.forEach((row,idx)=>{
      const day=e('div',undefined,'ed-day');
      const date=control('date',row.date,{required:true});
      date.setAttribute('aria-label','Proposed date '+(idx+1));
      date.addEventListener('input',()=>{row.date=date.value; updateCutoff();});
      const top=e('div',undefined,'ed-day-top');
      top.append(date);
      const actions=e('div',undefined,'ed-day-actions');
      actions.append(action('Copy day',()=>{
        rows.splice(idx+1,0,{date:nextDate(row.date),times:[...row.times]});
        renderDays();days.children[idx+1].querySelector('input').focus();
      }));
      if(rows.length>1)actions.append(action('Remove day',()=>{rows.splice(idx,1);renderDays();}));
      top.append(actions);day.append(top);
      const times=e('div',undefined,'ed-times');
      row.times.forEach((time,i)=>{
        const pair=e('span',undefined,'ed-time');
        const input=control('time',time,{required:true});
        input.setAttribute('aria-label','Start time '+(i+1)+' on '+(row.date||'this date'));
        input.addEventListener('input',()=>{row.times[i]=input.value;updateCutoff();});
        const remove=action('×',()=>{row.times.splice(i,1);renderDays();});
        remove.setAttribute('aria-label','Remove start time '+(i+1));
        pair.append(input,remove);times.append(pair);
      });
      if(!row.times.length)times.append(e('span','Whole day','ed-whole'));
      times.append(action('+ Add time',()=>{
        row.times.push('');renderDays();days.children[idx].querySelectorAll('input[type=time]')[row.times.length-1].focus();
      }));
      day.append(times);days.append(day);
    });
    updateCutoff();
  }
  dates.append(prefs,days,action('+ Add date',()=>{
    rows.push({date:'',times:[]});renderDays();days.lastElementChild.querySelector('input').focus();
  },'ed-secondary'));
  form.append(dates);

  const closing=section('Voting deadline');
  const summary=e('p',undefined,'ed-summary');
  const custom=control('checkbox');custom.checked=Boolean(poll?.customCutoff);
  const customLabel=e('label',undefined,'ed-check');customLabel.append(custom,document.createTextNode('Choose a different deadline'));
  const deadline=control('datetime-local',poll?.customCutoff ? wallTime(Date.parse(poll.customCutoff),initialZone) : '');
  const customField=field('Voting closes (event time zone)',deadline);
  const target=control('number',poll?.target??'',{min:'1',step:'1',placeholder:'Number of responses'});
  closing.append(summary,customLabel,customField,field('Close after this many responses (optional)',target));
  form.append(closing);
  const options=()=>rows.flatMap(row=>(row.times.length?row.times:['']).map(time=>({date:row.date,time})));
  function updateCutoff(){
    const instants=options().filter(o=>o.date).map(o=>instant(o.date+'T'+(o.time||'00:00'),zone.value)).filter(Number.isFinite);
    const earliest=Math.min(...instants);
    const cutoff=custom.checked?instant(deadline.value,zone.value):earliest;
    customField.hidden=!custom.checked;deadline.required=custom.checked;
    summary.textContent=Number.isFinite(cutoff)
      ? 'Voting closes '+formatWhen(cutoff,zone.value)+(custom.checked?'.':', when the first option begins.')
      : custom.checked?'Enter the closing date and time.':'Voting closes when the first option begins.';
  }
  custom.addEventListener('change',()=>{
    if(custom.checked && !deadline.value){
      const times=options().filter(o=>o.date).map(o=>o.date+'T'+(o.time||'00:00')).sort();
      deadline.value=times[0]||'';
    }
    updateCutoff();
  });
  deadline.addEventListener('input',updateCutoff);
  zone.addEventListener('change',updateCutoff);
  renderDays();
  const error=e('p',undefined,'ed-error');error.setAttribute('role','alert');
  const submit=e('button',poll?'Save changes':'Publish poll','ed-submit');submit.type='submit';
  form.append(error,submit);
  form.addEventListener('submit',async event=>{
    event.preventDefault();error.textContent='';
    if(submit.disabled)return;
    submit.disabled=true;
    try{
      const slots=options();
      if(!title.value.trim())throw Error('Enter an event title.');
      if(rows.some(row=>!row.date || row.times.some(t=>!t)))throw Error('Fill in each date and start time.');
      const unique=new Set(slots.map(o=>o.date+'T'+o.time));
      if(unique.size!==slots.length)throw Error('Remove duplicate dates or start times.');
      const starts=slots.map(o=>instant(o.date+'T'+(o.time||'00:00'),zone.value));
      if(starts.some(ms=>!Number.isFinite(ms)))throw Error('One of these times does not exist in the selected time zone. Choose another time.');
      const cutoff=custom.checked?instant(deadline.value,zone.value):Math.min(...starts);
      if(!Number.isFinite(cutoff)||cutoff<=Date.now())throw Error('Choose a future voting deadline before saving.');
      const payload={title:title.value.trim(),location:location.value.trim(),mapUrl:mapUrl.value.trim(),duration:duration.value?Number(duration.value):null,timeZone:zone.value,options:slots,cutoff:custom.checked?new Date(cutoff).toISOString():null,target:target.value?Number(target.value):null};
      if(poll){
        const removed=poll.options.filter(o=>!unique.has(o.date+'T'+(o.time||'')) || (zone.value!==poll.timeZone && o.time));
        if(removed.some(o=>o.count>0) && !window.confirm('Changing or removing these options will clear their existing votes. Save these changes?')) return;
        payload.revision=poll.revision;
      }
      const headers={'Content-Type':'application/json'};
      if(poll)headers.Authorization='Bearer '+passcode;
      const res=await fetch(poll?'/api/polls/'+encodeURIComponent(poll.code)+'/edit':'/api/polls',{method:'POST',headers,body:JSON.stringify(payload)});
      const result=await res.json();
      if(!res.ok)throw Error(result.error||'Could not save the event. Try again.');
      onSaved(result);
    }catch(err){error.textContent=err.message||'Could not save the event. Try again.';}finally{submit.disabled=false;}
  });
}
