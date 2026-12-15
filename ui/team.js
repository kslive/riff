// Children belong to one chat on one host. No permanent "allow all agents" switch.
const workersOf=c=>c?chats().filter(m=>m.parent===c.id&&m.hostId===c.hostId).sort((a,b)=>a.began-b.began):[]
const teamCandidates=p=>orderedProfiles(p).filter(v=>v.id!=='shell'&&driverFor(v))
function workerStatus(m){
 if(m.failed)return 'Ошибка'
 if(m.permission||m.status===0)return 'Ждёт ответа'
 return ['','В работе','Проверить','Готово'][m.status]||'Открыть'
}
function teamControl(c){
 if(!c||c.parent||c.live&&!c.agentChat||workersOf(c).length||!teamCandidates(hostOf(c)).length)return ''
 return act('menu:team',icon('workflow',14)+'Субагенты','inline team-link','Выбрать субагентов для следующего запроса')
}
function workerGlyph(list){
 if(list.some(v=>v.failed))return icon('circle-alert',15)
 if(list.some(v=>v.status===0||v.permission))return icon('circle-help',15)
 if(list.every(v=>v.status===3))return icon('circle-check',15)
 return `<span class="worker-grid" aria-hidden="true">${Array.from({length:9},(_,i)=>'<i style="--ix:'+((i*3+Math.floor(i/3))%9)+'"></i>').join('')}</span>`
}
function workerDock(c){
 const list=workersOf(c)
 const card=permissionCard(c)||terminalProposal(c)
 if(!list.length)return card
 const waiting=list.filter(m=>m.status===0&&!m.permission&&m.question)
 const m=waiting[0]
 const done=list.filter(m=>m.status===3).length
 const state=m||list.some(v=>v.permission)?'ask':list.some(v=>v.failed)?'error':done===list.length?'ok':'working'
 const chip=act('menu:workers',workerGlyph(list)+'Субагенты <span>'+done+' / '+list.length+'</span>'+icon('chevron-up',13),'worker-pill '+state,'Субагенты · готово '+done+' из '+list.length)
 let ask=''
 if(m){
   const options=(m.options||[]).map((text,i)=>act('team-answer:'+i,esc(text),'worker-choice')).join('')
   const own=s.workerReply===m.id||!options
   const other=own?`<div class="worker-reply"><input id="worker-answer" type="text" autocomplete="off" placeholder="Ответить" aria-label="Свой ответ" value="${esc(m.replyDraft||'')}">${btn('team-answer:own','arrow-up','Отправить ответ','send',16)}</div>`:act('team-write','Свой ответ','worker-write')
   ask=`<div class="worker-question"><header>${agentIcon(m.provider,15)}<span>${esc(m.provider)} · ${esc(m.title)}</span>${waiting.length>1?hint('1 / '+waiting.length):''}</header><div>${esc(m.question)}</div><footer>${options}${other}</footer></div>`
 }
 return `<div class="worker-dock">${chip}${card||ask}</div>`
}
function workersMenu(c){
 const list=workersOf(c)
 const row=m=>{
   const busy=m.status===1&&!m.failed&&!m.native
   const detail=m.permission?'Ждёт разрешения':m.status===0?'Ждёт ответа':m.note||m.lastPublic||workerStatus(m)
   const result=m.lastPublic&&m.lastPublic!==detail?`<p>${esc(m.lastPublic)}</p>`:''
   return `<div class="worker-row">${agentIcon(m.provider,17)}<div><div class="worker-title"><b>${esc(m.title)}</b>${chatMark(m)}</div>
   <span>${esc(m.provider)} · ${esc(detail)}</span>${result}</div>${busy?btn('team-stop:'+m.id,'circle-stop','Остановить · '+m.title,'worker-stop',17):''}</div>`
 }
 return `<header><b class="grow">Субагенты</b>${btn('menu:team','plus','Назначить на следующий запрос','',16)}</header>${list.map(row).join('')}`
}
function refreshWorkers(c){
 const dock=$('#worker-area')
 if(!dock||document.activeElement?.id==='worker-answer')return
 dock.innerHTML=workerDock(c)
 if(s.popup==='workers')overlay()
}
function teamMenu(c,p){
 if(!c||!p||c.parent)return ''
 const selected=c.teamProfiles||[]
 const title='<header><b class="grow">Субагенты</b>'+hint(p.name)+'</header>'
 if(c.plan)return title+'<p class="mode-note">Выйди из режима планирования, чтобы запускать субагентов.</p>'
 const rows=teamCandidates(p).map(v=>{
    const chosen=selected.includes(v.id)
    return act('team-profile:'+v.i,agentIcon(v.tools||v.label,18)+`<span class="grow">${esc(v.label)} ${hint(v.label!==v.model?v.model:'')}</span>`+(chosen?icon('check',16):''),'line')
 }).join('')
 return title+line('team-auto','workflow','Выбор координатора',selected.length?'':icon('check',16))+
   '<hr>'+rows+'<div class="team-go">'+act('team-enable','На следующий запрос','team-start')+'</div>'
}
function teamChange(k,v,c,anchor){
 if(!c)return
 if(k==='team-stop'){
    const m=workersOf(c).find(m=>m.id===v)
    if(!m||m.status!==1||m.native)return
    if(s.live)return stopAgent(m)
    m.failed=true;m.status=2;m.note='Остановлен вручную'
 }else if(k==='team-answer'||k==='team-write'){
    const m=workersOf(c).find(m=>m.status===0&&m.question&&!m.permission)
    if(!m)return
    if(k==='team-write'){s.workerReply=m.id;refreshWorkers(c);$('#worker-answer')?.focus();return}
    const text=v==='own'?$('#worker-answer')?.value?.trim():m.options[Number(v)]
    if(!text)return $('#worker-answer')?.focus()
    if(m.sending)return
    s.workerReply=null
    m.sending=true
    return giveAnswer(m,m.rev,text).then(()=>{m.replyDraft='';refreshWorkers(current())}).catch(e=>toast(e.message)).finally(()=>{m.sending=false})
 }else if(k==='team-auto'||k==='team-profile'){
    const el=$('.menu-team'),pos=el?.scrollTop||0
    const id=hostOf(c)?.profiles?.[Number(v)]?.id
    const next=new Set(c.teamProfiles||[])
    if(k==='team-auto')next.clear()
    else if(id)next.has(id)?next.delete(id):next.add(id)
    if(next.size>3)return toast('Выбери до трёх агентов')
    c.teamProfiles=[...next]
    overlay()
    if($('.menu-team'))$('.menu-team').scrollTop=pos
    return
 }else if(k==='team-enable'){
    s.popup='';c.delegate=true
 }else return
 draw()
 if(k==='team-enable')$('#draft')?.focus()
}
function requestsWorkers(c){
 if(!c||c.parent||c.plan)return false
 if(c.delegate)return true
 const text=c.draft.toLowerCase().trim()
 if(/(?:без|не)\s+(?:запускай\s+|используй\s+|включай\s+)?(?:с[ау]б[ -]?агент|оркестр)|\b(?:no|without|don't use)\s+subagents/i.test(text))return false
 return /(?:запусти|используй|подключи|назначь|привлеки|делегируй|позови|поручи|создай|вызови)\s+(?:(?:до\s+)?(?:\d|тр[её]х|двух|нескольких|пару|тр[оё]их)\s+)?с[ау]б[ -]?агент|(?:с|через|включи|запусти|используй) оркестрац|\b(?:use|launch|spawn|call)\s+(?:[1-3]\s+)?sub[ -]?agents?\b/i.test(text)
}
function teamExample(c=demos[0],profiles=null,fixture=true){
 if(s.live||!c||c.parent)return
 const p=hostOf(c)
 const choices=teamCandidates(p)
 const ids=profiles?.length?profiles:choices.filter(v=>v.label!==c.provider).slice(0,3).map(v=>v.id)
 c.teamExample=fixture
 if(!workersOf(c).length){
   const items=[
    ['Аудио в фоне','При сворачивании звук сохраняется. Все 18 тестов прошли.',3],
    ['Переход между экранами','Проверяю поворот и смену окна на Fold.',1],
    ['Внешний экран','При складывании есть два варианта.',0]
   ]
   ids.slice(0,3).forEach((key,i)=>{
     const v=choices.find(v=>v.id===key)
     if(!v)return
     const [title,note,status]=items[i]
     const child={...demos[1],id:'worker-'+randomId(),updated:ago(3-i),began:ago(6-i),hostId:p.host,hostLabel:p.name,project:c.project,branch:c.branch,
     profile:v.id,provider:v.label,model:v.model,title,note,status,parent:c.id,teamExample:false,teamProfiles:[],delegate:false,
     messages:[],draft:'',prompt:'Проверь «'+title+'» и верни краткий результат в «'+c.title+'».',
     tickets:[{title:'Проверить сборку',status:'done',minutes:4},{title,status:status===3?'done':'working',minutes:6}]}
     if(status===0)Object.assign(child,{question:'Нужно ли сохранять кнопки плеера на внешнем экране?',options:['Оставить кнопки','Только обложка'],consequences:['Можно управлять эфиром без раскрытия.','Максимальный размер обложки.'],recommend:'A'})
     demos.push(child)
   })
 }
 s.popup='';switchChat(c.id)
 if(fixture&&c===demos[0]){c.status=1;c.question='';c.note='Проверяю поведение плеера на Fold.';c.prompt='Запусти субагентов. Проверь фоновый звук, поворот и внешний экран Fold.'}
 closePanel()
}
// Resolve against the live chat and request ID on click. Never reuse a previous answer.
function permissionCard(c){
 const pending=[c,...workersOf(c)].find(v=>v?.permission)
 if(!pending)return ''
 const r=pending.permission
 const origin=pending===c?pending.provider:pending.provider+' · '+pending.title
 const label=origin+' · '+pending.hostLabel
 return `<section class="worker-question permission-request" aria-label="Запрос разрешения"><header>${agentIcon(pending.provider,16)}<span>${esc(label)}</span></header>
   <div><b>${esc(r.tool)}</b></div><pre>${esc(r.detail)}</pre>
   <footer>${act('decision:no:'+r.id,'Отклонить','worker-choice')}${act('decision:yes:'+r.id,'Разрешить один раз','worker-choice allow-once')}</footer>
 </section>`
}
async function resolvePermission(c,request,approve){
 const item=[c,...workersOf(c)].find(v=>v?.permission?.id===request)
 if(!item||item.deciding)return
 item.deciding=true
 for(const btn of $$('.permission-request button'))btn.disabled=true
 try{
    if(item.live){
       const p=hostOf(item)
       if(!p||p.host!==item.hostId||p.offline)throw Error('Мак не в сети')
       await rpc(p,{type:'decision',id:item.remote,request,approve})
       if(p.loading)await p.loading
       await refreshOne(p)
    }else{
       item.permission=null
       item.note=approve?'Запрос разрешён':'Запрос отклонён'
       draw()
    }
 }catch(e){toast(e.message||'Запрос уже закрыт')}
 finally{
    item.deciding=false
    for(const btn of $$('.permission-request button'))btn.disabled=false
 }
}
