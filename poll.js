const html = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const copyIcon = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2"/></svg>';
const copyButton = (value, label) => '<button type="button" class="poll-copy" data-copy="'+html(value)+'" aria-label="Copy '+html(label)+'" title="Copy '+html(label)+'">'+copyIcon+'</button>';
const control = (action, label, primary=false) => '<button type="button" data-action="'+action+'" class="'+(primary?'poll-primary':'')+'">'+label+'</button>';
const dayFormat = {weekday:'long',month:'short',day:'numeric',year:'numeric'};
const fullTime = value => new Date(value).toLocaleString(undefined,{...dayFormat,hour:'numeric',minute:'2-digit',timeZoneName:'short'});
const optionDay = option => option.time ? new Date(option.start).toLocaleDateString(undefined,dayFormat) : new Date(option.date+'T12:00:00Z').toLocaleDateString(undefined,{...dayFormat,timeZone:'UTC'});
const optionTime = option => option.time ? new Date(option.start).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit',timeZoneName:'short'}) : 'All day';
const optionLabel = option => option.time ? fullTime(option.start) : optionDay(option);
const selectedRows = (poll) => {
  if (poll.winner) return poll.options.filter(option=>option.id===poll.winner);
  const max=Math.max(0,...poll.options.map(option=>option.count));
  return poll.options.filter(option=>max>0 && option.count===max);
};
async function request(path, method='GET', body, passcode) {
  const headers={'Accept':'application/json'};
  if (body) headers['Content-Type']='application/json';
  if (passcode) headers.Authorization='Bearer '+passcode;
  const res=await fetch(path,{method,headers,body:body?JSON.stringify(body):undefined,cache:'no-store'});
  const data=await res.json().catch(()=>({}));
  if(!res.ok) throw Object.assign(new Error(data.error || 'Could not reach this poll. Please try again.'),{status:res.status});
  return data;
}
export async function mountPoll(root, code, {onEdit,created=false,passcode:initialPasscode=""}) {
  root._overlapPollDispose?.();
  const lifecycle=new AbortController(), signal=lifecycle.signal;
  let timer,refreshTimer;
  function cleanup(){lifecycle.abort(); clearInterval(timer);clearInterval(refreshTimer);}
  root._overlapPollDispose=cleanup;
  const path='/api/polls/'+encodeURIComponent(code), invite=location.origin+'/'+code.toLowerCase();
  let poll, draft, passcode='', warning='',notice='',loading=false,refreshing=false,organizerOpen=created,lastMutation=0;
  const area=document.createElement('section'); area.className='poll-wrap'; root.replaceChildren(area);
  area.innerHTML='<p role="status">Opening poll…</p>';
  const active=()=>!signal.aborted && root.contains(area);
  function read(key){try{return localStorage.getItem(key)}catch{warning='Browser storage is unavailable. Keep this page open to preserve your response.';return null}}
  function save(key,value){try{localStorage.setItem(key,value)}catch{warning='Browser storage is unavailable. Keep this page open to preserve your response.';const el=area.querySelector('[data-warning]');if(el)el.textContent=warning}}
  const organizerKey=()=> 'overlap:organizer:'+poll.id;
  const draftKey=()=> 'overlap:ballot:'+poll.id;
  function persist(){save(draftKey(),JSON.stringify(draft))}
  function syncOptions(){
    const valid=poll.options.map(o=>o.id);
    const removed=draft.ids.filter(id=>!valid.includes(id));
    draft.ids=draft.ids.filter(id=>valid.includes(id));
    if(removed.length) {notice='An option you selected was removed. Please review your availability.';persist()}
  }
  function loadDraft(){
    let stored;
    try{stored=JSON.parse(read(draftKey())||'null')}catch{/* Start a fresh local draft. */}
    draft={name:'',ids:[],none:false,token:crypto.randomUUID(),reviewed:[],submitted:false,...stored};
    syncOptions();persist();
    passcode=initialPasscode||read(organizerKey())||'';
  }
  function showMissing(error){area.innerHTML='<section class="poll-panel"><h1>Poll unavailable</h1><p>'+html(error.message)+'</p><a class="poll-button" href="/">Back to Overlap</a></section>'}
  function message(text){notice=text;const node=area.querySelector('[data-notice]');if(node)node.textContent=text}
  function countdown(){
    const node=area.querySelector('[data-countdown]');if(!node||!poll||poll.closed)return;
    const minutes=Math.ceil((Date.parse(poll.cutoff)-Date.now())/60000);
    if(minutes<=0){node.textContent='Voting deadline reached';const submit=area.querySelector('#submit-ballot');if(submit)submit.disabled=true;refresh();return}
    const days=Math.floor(minutes/1440),hours=Math.floor(minutes%1440/60),mins=minutes%60;
    node.textContent='Closes in '+(days?days+'d ':'')+(hours?hours+'h ':'')+mins+'m';
  }
  async function refresh(){
    if(!active()){cleanup();return} if(loading||refreshing||document.hidden)return;
    refreshing=true;const epoch=lastMutation;
    try{
      const data=await request(path);
      if(!active()||epoch!==lastMutation||loading)return;
      if(data.poll.id!==poll.id){showMissing(new Error('This poll has expired.'));cleanup();return}
      if(JSON.stringify(data.poll)!==JSON.stringify(poll)){poll=data.poll;syncOptions();render()}
    }catch(error){if(error.status===404||error.status===410){showMissing(error);cleanup()}}
    finally{refreshing=false}
  }
  function sharePanel(){
    return '<details class="poll-details poll-panel"><summary>Share invite</summary><p>Anyone with the code or link can view this poll and its location.</p><div class="poll-flex"><b class="poll-code">'+html(poll.code.toUpperCase())+'</b>'+copyButton(poll.code.toUpperCase(),'join code')+'</div><div class="poll-flex poll-share"><a href="'+html(invite)+'">'+html(invite)+'</a>'+copyButton(invite,'invite link')+'</div></details>';
  }
  function ballotPanel(){
    if(poll.closed)return '';
    const groups=new Map();
    for(const option of [...poll.options].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start))){
      const label=optionDay(option); if(!groups.has(label))groups.set(label,[]);groups.get(label).push(option);
    }
    const rows=[...groups].map(([day,options])=>'<fieldset><legend>'+html(day)+'</legend><div class="poll-choices">'+options.map(o=>'<label class="poll-choice"><input type="checkbox" data-option="'+html(o.id)+'" '+(draft.ids.includes(o.id)?'checked':'')+'>'+html(optionTime(o))+(draft.submitted&&!draft.reviewed.includes(o.id)?' <small>New</small>':'')+'</label>').join('')+'</div></fieldset>').join('');
    return '<section class="poll-panel"><h2>Your availability</h2><label class="poll-label" for="voter-name">Your name</label><input id="voter-name" type="text" maxlength="80" autocomplete="given-name" value="'+html(draft.name)+'"><p class="poll-muted">Choose every time you can make.</p>'+rows+'<label class="poll-choice"><input type="checkbox" id="decline" '+(draft.none?'checked':'')+'>None of these work</label><p><button class="poll-primary" id="submit-ballot" data-action="vote">'+(draft.submitted?'Update response':'Submit response')+'</button></p></section>';
  }
  function results(){
    const leads=selectedRows(poll), top=Math.max(0,...poll.options.map(o=>o.count));
    const rows=poll.options.map(o=>{
      const progress=poll.total?100*o.count/poll.total:0;
      const all=poll.total>0 && o.count===poll.total;
      const eligible=leads.includes(o)&&poll.closed;
      const url=location.origin+path+'/calendar/'+encodeURIComponent(o.id);
      return '<div class="poll-result"><div class="poll-flex poll-between"><b>'+html(optionLabel(o))+'</b><span>'+o.count+' of '+poll.total+' available</span></div><div class="poll-track"><i style="width:'+progress+'%"></i></div><div class="poll-flex">'+(o.id===poll.winner?'<small>Confirmed date</small>':all?'<small>Everyone can make this</small>':top>0&&o.count===top?'<small>Leading option</small>':'')+(o.reviewed<poll.total?'<small>'+o.reviewed+' of '+poll.total+' reviewed</small>':'')+'</div>'+(eligible?'<div class="poll-actions"><a class="poll-button" download href="'+html(url)+'">'+(poll.winner?'Save confirmed date':'Save possible date')+' (.ics)</a>'+copyButton(url,'calendar download link')+'</div>':'')+'</div>';
    }).join('');
    return '<section class="poll-panel"><h2>Results</h2><p class="poll-muted">'+poll.total+' '+(poll.total===1?'response':'responses')+'</p>'+rows+(poll.closed&&!poll.winner&&leads.length?'<p class="poll-muted">This saves a copy. It won’t update when the organizer confirms a date.</p>':'')+'</section>';
  }
  function manage(){
    const buttons=poll.closed ? !poll.winner?'<p>Choose the final date</p><div class="poll-actions">'+poll.options.map(o=>'<button type="button" data-confirm="'+html(o.id)+'">'+html(optionLabel(o))+'</button>').join('')+'</div>':'':'<div class="poll-actions">'+control('edit','Edit poll')+control('close','Close voting now')+'</div>';
    const inner=passcode?'<p>Private edit passcode</p><div class="poll-flex"><b class="poll-code">'+html(passcode)+'</b>'+copyButton(passcode,'private edit passcode')+'</div>'+buttons:'<label class="poll-label" for="edit-pass">Private edit passcode</label><input type="password" id="edit-pass" autocomplete="off"><p>'+control('unlock','Unlock organizer controls')+'</p>';
    return '<details class="poll-details poll-panel" data-manager '+(organizerOpen?'open':'')+'><summary>Manage event</summary>'+inner+'</details>';
  }
  function render(){
    if(!active())return;
    const oldFocus=area.contains(document.activeElement)?document.activeElement:null;
    const openShare=area.querySelector('details:not([data-manager])')?.open||(created && !area.querySelector('[data-manager]'));
    const passInput=area.querySelector('#edit-pass')?.value;
    const winner=poll.options.find(o=>o.id===poll.winner);
    const header='<section class="poll-head"><div class="poll-flex poll-between"><div class="poll-flex"><span>Poll</span><b class="poll-code">'+html(poll.code.toUpperCase())+'</b>'+copyButton(poll.code.toUpperCase(),'join code')+'</div><span class="poll-badge">'+(winner?'Confirmed':poll.closed?'Voting closed':'Voting open')+'</span></div><h1>'+html(poll.title)+'</h1><div class="poll-meta">'+(poll.mapUrl?'<a target="_blank" rel="noopener noreferrer" href="'+html(poll.mapUrl)+'">'+html(poll.locationLabel||'View on Google Maps')+'</a>':html(poll.locationLabel||poll.location))+(poll.duration?'<span>'+html(poll.duration)+' min</span>':'')+'</div>'+
      (winner?'<h2>'+html(optionLabel(winner))+'</h2>'+control('announce','Copy announcement'):poll.closed?'<p>Voting closed · Awaiting organizer confirmation</p>':'<p><b data-countdown></b><br>'+html(fullTime(poll.cutoff))+'</p>'+(poll.target?'<p>Voting closes earlier at '+poll.target+' responses · '+poll.total+' received</p>':''))+'</section>';
    area.innerHTML=header+'<div class="poll-notice" data-warning role="status">'+html(warning)+'</div><div class="poll-notice" data-notice role="status">'+html(notice)+'</div>'+ballotPanel()+results()+sharePanel()+manage()+'<p class="poll-muted">This poll expires '+html(fullTime(poll.expiresAt))+'.</p>';
    area.querySelector('details:not([data-manager])').open=openShare;
    area.querySelector('[data-manager]').ontoggle=e=>organizerOpen=e.currentTarget.open;
    const newPass=area.querySelector('#edit-pass');if(newPass&&passInput)newPass.value=passInput;
    if(oldFocus?.id){const newEl=area.querySelector('#'+CSS.escape(oldFocus.id));newEl?.focus({preventScroll:true});if(newEl?.setSelectionRange&&oldFocus.selectionStart!=null)newEl.setSelectionRange(oldFocus.selectionStart,oldFocus.selectionEnd)}
    countdown();
  }
  async function copy(value,element){
    try{await navigator.clipboard.writeText(value)}catch{
      const t=document.createElement('textarea');t.value=value;area.append(t);t.select();const ok=document.execCommand('copy');t.remove();if(!ok)throw new Error('Clipboard unavailable. Select and copy the text manually.');
    }
    const old=element.innerHTML;element.textContent='Copied';element.style.width='auto';setTimeout(()=>{element.innerHTML=old;element.style.width=''},1200);
  }
  area.addEventListener('input',e=>{if(e.target.id==='voter-name'){draft.name=e.target.value;persist()}});
  area.addEventListener('change',e=>{
    const id=e.target.dataset.option;
    if(id){draft.ids=draft.ids.filter(x=>x!==id);if(e.target.checked){draft.ids.push(id);draft.none=false;area.querySelector('#decline').checked=false}persist()}
    if(e.target.id==='decline'){draft.none=e.target.checked;if(draft.none){draft.ids=[];area.querySelectorAll('[data-option]').forEach(input=>input.checked=false)}persist()}
  });
  area.addEventListener('click',async e=>{
    const btn=e.target.closest('button');if(!btn||loading)return;
    let needsRefresh=false;
    try{
      if(btn.dataset.copy!==undefined){await copy(btn.dataset.copy,btn);return}
      const action=btn.dataset.action;
      if(action==='edit'){onEdit(poll,passcode);return}
      if(action==='announce'){const winner=poll.options.find(o=>o.id===poll.winner);await copy([poll.title,optionLabel(winner),poll.locationLabel,poll.mapUrl,invite].filter(Boolean).join('\n'),btn);return}
      let endpoint,body={pollId:poll.id},auth;
      if(action==='vote'){
        if(!draft.name.trim()){area.querySelector('#voter-name').focus();throw new Error('Enter your name to submit your response.')}
        if(!draft.none&&!draft.ids.length)throw new Error('Choose at least one time or select “None of these work.”');
        endpoint='vote';body={...body,name:draft.name.trim(),optionIds:draft.ids,reviewedIds:poll.options.map(o=>o.id),token:draft.token};
      }else if(action==='unlock'){endpoint='unlock';auth=area.querySelector('#edit-pass').value.trim();if(!auth)throw new Error('Enter your private edit passcode.')}
      else if(action==='close'){if(!window.confirm('Close voting now? Submitted responses will be final.'))return;endpoint='close';auth=passcode}
      else if(btn.dataset.confirm){const option=poll.options.find(o=>o.id===btn.dataset.confirm);if(!window.confirm('Confirm '+optionLabel(option)+' as the final date?'))return;endpoint='confirm';body.optionId=option.id;auth=passcode}
      else return;
      loading=true;btn.disabled=true;lastMutation++;
      const data=await request(path+'/'+endpoint,'POST',body,auth);
      if(!active())return;
      if(action==='unlock'){passcode=auth;save(organizerKey(),auth);organizerOpen=true}
      if(action==='vote'){draft.submitted=true;draft.reviewed=body.reviewedIds;persist()}
      poll=data.poll;notice=action==='vote'?'Your response is saved.':action==='unlock'?'Organizer access unlocked.':action==='close'?'Voting is closed.':'Final date confirmed.';
      render();area.querySelector('[data-notice]')?.scrollIntoView({block:'nearest'});
    }catch(error){message(error.message);needsRefresh=error.status===409||error.status===410;}
    finally{loading=false;btn.disabled=false;if(needsRefresh)refresh()}
  });
  try{
    poll=(await request(path)).poll;
    if(!active())return;
    loadDraft();if(created)notice='Event published. Share the invite and keep your private edit passcode.';render();
    timer=setInterval(()=>active()?countdown():cleanup(),1000);
    refreshTimer=setInterval(refresh,15000);
    document.addEventListener('visibilitychange',refresh,{signal});
    window.addEventListener('focus',refresh,{signal});
    return cleanup;
  }catch(error){if(active())showMissing(error);cleanup()}
}
