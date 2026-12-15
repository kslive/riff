let toastId,drag,viewportTimer
function toast(t){
 if(!$('#toast'))return
 $('#toast').textContent=t;clearTimeout(toastId);toastId=setTimeout(()=>{if($('#toast'))$('#toast').textContent=''},2600)
}
function back(){
 if(s.popup)s.popup=''
 else if(s.nav)s.nav=false
 else if(s.live)return nativeBack()
 else if(s.preview)s.preview=false
 else if(s.panel==='tasks'){s.panel=small()?'':'progress';s.full=false;s.view='studio'}
 else if(s.full&&!small())s.full=false
 else if(s.panel)closePanel()
 else if(s.recording)s.recording=false
 else return false
 draw();return true
}
function demoTerminal(input){
 const c=current(),k=input.trim()
 if(k==='clear')s.term=s.term.filter(v=>v[0]!==c.id)
 else if(k)s.term.push([c.id,k,({help:'Демо · pwd, ls, clear, help',pwd:'~/'+c.project,ls:'assets  src  tests  Cargo.toml'})[k]||'Демо · Введите help'])
 draw();$('#term')?.focus();if($('.term-log'))$('.term-log').scrollTop=1e6
}
function action(a){
 const [k,v]=a.split(':'),n=Number(v),c=current()
 let msg='',scrollEnd=false
 if(k==='reset'){location.reload();return}
 if(k==='variant')variant(v)
 else if(k==='device')setDevice(v)
 else if(k==='dark'){s.dark=!s.dark}
 else if(k==='scale'){s.scale=s.scale>1.16?1:s.scale+.1}
 else if(s.live)return nativeAction(k,v)
 else if(k==='left'){
  if(small()||(s.panel&&width()<1030)){if(s.nav)s.nav=false;else if(!small()){closePanel();s.left=true}else s.nav=true}
  else s.left=!s.left
 }
 else if(k==='toggle'){let p=[...new Set(chats.map(c=>c.project))][n];if(s.folded.has(p))s.folded.delete(p);else s.folded.add(p)}
 else if(k==='chat'){switchChat(n)}
 else if(k==='question'||k==='q'){if(k==='q')switchChat(n);openPanel('progress');s.focusOnQuestion=true}
 else if(k==='create'){
  const title=$('#newTitle').value.trim()
  if(!title){$('#newTitle').focus();return toast('Укажи название задачи')}
  const id=chats.length
  chats.push({title,project:$('#prj').value,host:Number($('#n0').value),agent:Number($('#n1').value),id,draft:'',account:0,messages:[],subtitle:'Новый чат',detail:'Напиши первое сообщение. В демонстрации оно останется здесь.',status:1,steps:0,time:'сейчас'})
  s.folded.delete(chats[id].project);s.host=-1;switchChat(id)
 }
 else if(k==='host'){
  s.host=n;s.popup=''
  if(n!==-1&&n!==c.host&&s.panel!=='tasks'){switchChat(chats.find(x=>x.host===n).id)}
 }
 else if(k==='panel'){openPanel(v)}
 else if(k==='tab')s.tab=v
 else if(k==='board-filter')s.boardFilter=n
 else if(k==='expand')s.expanded=!s.expanded
 else if(k==='answer')c.choice=n
 else if(k==='confirm'){
  const text=c.choice===2?$('#ownAnswer')?.value.trim():[c.a,c.b][c.choice]
  if(!text)return toast('Напиши свой вариант')
  if(c.status!==0)return
  c.answered=text;c.status=1;c.steps=4;c.subtitle='Собираю результат';msg='Демо · Ответ принят на '+hostName(c)
 }
 else if(k==='close'){if(s.panel==='tasks')return back();closePanel()}
 else if(k==='full')s.full=!s.full
 else if(k==='pickhost'){s.deviceHost=n;s.preview=false}
 else if(k==='sim'){
  const h=s.panel==='myness'?(s.deviceHost??c.host):c.host
  openPanel('myness',s.full);s.preview=true;s.deviceHost=h
 }
 else if(k==='gallery')s.preview=false
 else if(k==='sim-toggle')s.simStep=1-s.simStep
 else if(k==='dismiss'||k==='shade')s.popup=''
 else if(k==='account'){c.account=n;s.popup=''}
 else if(k==='agent'){c.agent=n;c.account=0;s.popup='model'}
 else if(k==='voice'){
  s.popup=''
  if(edition==='native'){return nativeVoice()}
  if(s.recording)c.draft+=(c.draft?' ':'')+'Покажи сборку на этом Маке'
  s.recording=!s.recording
 }
 else if(k==='cancel-voice'){s.recording=false}
 else if(k==='context'){s.popup='';c.draft+=(v==='agent'?'@'+model(c):'['+c.title+']')+' '}
 else if(k==='send'){
  const t=c.draft.trim()
  if(!t){$('#draft')?.focus();return toast('Напиши сообщение')}
  c.draft=''
  if(/^(\/tasks|покажи задачи)/i.test(t))openPanel('tasks')
  else if(/^(\/progress|покажи прогресс)/i.test(t))openPanel('progress')
  else if(/^(\/terminal|открой терминал)/i.test(t))openPanel('terminal')
  else if(/^(\/myness|покажи сборку|дай потыкать)/i.test(t)){openPanel('myness');s.preview=c.host!==3}
  else{c.messages.push(t);scrollEnd=true;msg='Демо · Сообщение осталось в этом окне'}
 }
 else if(k==='term-clear')return demoTerminal('clear')
 else if(k==='term-key')return demoTerminal(v==='↵'?$('#term').value:v)
 else if(k==='connect')return enterNative()
 else{s.popup=a}
 draw()
 if(k==='answer'&&n===2)$('#ownAnswer')?.focus()
 if(scrollEnd&&$('.chat-scroll'))$('.chat-scroll').scrollTop=1e6
 if(msg)toast(msg)
}
function start(){
 launchConfig()
 document.addEventListener('click',e=>{
  const b=e.target.closest('[data-a]')
  if(!b||b.disabled||(b.dataset.a==='shade'&&b!==e.target))return
  action(b.dataset.a)
 })
 document.addEventListener('keydown',e=>{
  if(e.isComposing||e.defaultPrevented)return
  if(e.key==='Escape'){e.preventDefault();back();return}
  if(s.live)return
  if(e.key==='k'&&(e.metaKey||e.ctrlKey)){e.preventDefault();action('search');return}
  if(e.key==='Enter'&&!e.shiftKey){
    const id=e.target.id
    if(id==='draft'&&(e.code==='Enter'||e.code==='NumpadEnter'||e.metaKey||e.ctrlKey)&&!e.repeat){e.preventDefault();action('send')}
    if(id==='term')demoTerminal(e.target.value)
    if(id==='newTitle')action('create')
    if(id==='ownAnswer')action('confirm')
  }
 })
 document.addEventListener('input',e=>{
  const v=e.target.value
  if(e.target.id==='draft')current().draft=v
  if(e.target.id==='ownAnswer')current().custom=v
  if(e.target.id==='find'){
   const q=v.toLowerCase().trim()
   $$('.find-row').forEach((el,i)=>{const c=chats[i];el.hidden=![c.title,c.project,model(c),hostName(c)].join(' ').toLowerCase().includes(q)})
  }
 })
 app.addEventListener('pointerdown',e=>{
   const g=e.target.closest('[data-grip]');if(!g)return
   drag={start:e.clientX,dir:g.dataset.grip,sz:g.dataset.grip==='left'?s.leftSize:s.rightSize}
   app.setPointerCapture(e.pointerId)
 })
 app.addEventListener('pointermove',e=>{
   if(!drag)return
   const dx=(e.clientX-drag.start)*width()/app.getBoundingClientRect().width
   if(drag.dir==='left'){s.leftSize=Math.max(202,Math.min(360,drag.sz+dx))}
   else s.rightSize=Math.max(282,Math.min(width()*.56,drag.sz-dx))
   let l=getLayout()
   app.style.setProperty('--lw',l.lw+'px');app.style.setProperty('--rw',l.rw+'px')
 })
 app.addEventListener('lostpointercapture',()=>{if(drag){drag=null;draw()}})
 window.addEventListener('resize',()=>{clearTimeout(viewportTimer);viewportTimer=setTimeout(()=>{sizeSurface();if(s.live&&nativeResize())return;draw()},90)})
 draw()
 if(edition==='native')initNative()
}
