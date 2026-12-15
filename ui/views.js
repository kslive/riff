function sidebar(){
 const projects=[...new Set(chats.map(c=>c.project))]
 return `<nav class="side">
 <header><span class="brand">${logo()}</span><div class="grow"></div>${btn('left','panel-left-close','Скрыть список')}${btn('new','square-pen','Новый чат')}</header>
 <div class="side-links">
 ${line('search','search','Поиск','<kbd>⌘ K</kbd>')}
 ${line('panel:tasks','columns-3','Задачи',count(0)?badge(count(0),'amber'):'')}
 ${line('panel:myness','monitor-smartphone','Myness',hint('2 окна'),s.panel==='myness'?'sel':'')}
 ${line('panel:terminal','square-terminal','Терминал','',s.panel==='terminal'?'sel':'')}
 </div>
 <div class="side-label row"><span class="grow">Проекты</span>${btn('filter','list-filter','Выбрать Mac','',16)}</div>
 <div class="scroll sessions" data-scroll="sessions">${projects.map((p,i)=>{
 const items=chats.filter(c=>c.project===p&&(s.host===-1||s.host===c.host)),hidden=s.folded.has(p)
 return items.length?`<section>${act('toggle:'+i,icon(hidden?'chevron-right':'chevron-down',14)+`<span class="project p${i%3}">${icon(projectIcon(p),15)}</span><b>${esc(p)}</b>`+hint(items.length),'project-title')}
 ${hidden?'':items.map(c=>act('chat:'+c.id,mark(c.status)+`<span class="ellipsis grow">${esc(c.title)}</span><span class="mini-host">${hostName(c)}</span>`,'chat-row '+(c.id===s.id?'sel':''))).join('')}</section>`:''
 }).join('')||'<p class="muted">Нет чатов</p>'}</div>
 <footer>${act('filter',`<span class="online"></span><b>${s.host===-1?'Все Маки':hosts[s.host]}</b>${hint(s.host===-1?hosts.length:'')}${icon('chevrons-up-down',14)}`,'host-select')}<div class="grow"></div>${btn('settings','settings','Настройки')}</footer>
 </nav>`
}
function header(c,l){
 return `<header class="chat-head">${!l.left?btn('left','panel-left','Чаты'):''}
 <div class="grow clip"><div class="title ellipsis">${esc(c.title)}</div><button data-a="filter" class="under">${hostLabel(c)} <span>·</span> ${esc(c.project)} ${icon('chevron-down',12)}</button></div>
 ${l.w-l.lw-l.rw>540?btn('panel:terminal','square-terminal','Терминал'):''}
 ${btn('plugins','blocks','Плагины','tool-button '+(count(0)?'attention':''),19)}
 ${btn('more','ellipsis','Ещё')}
 </header>`
}
function art(c,big=false){
 return `<div class="scene ${big?'scene-big':''}"><div class="scene-top"><span class="atlas">${icon('mountain',19)} ATLAS</span>${icon('bookmark',19)}</div><div class="scene-bottom"><strong>Озеро Лаго</strong><span>${icon('route',15)} 8,4 км <i></i> ${icon('clock-3',14)} 2 ч 40 мин <i></i> Лёгкий</span></div></div>`
}
function resultCard(c){
 if(c.id!==0)return act('file:0',icon('file-text',21)+`<div class="grow"><b>${esc(c.title)}</b><small>Ход работы · ${hostName(c)}</small></div>`+icon('arrow-up-right',17),'result-file')
 return act('file:0',art(c)+`<div class="file-row">${icon('image',17)}<b>Карточка маршрута</b><span>PNG</span><div class="grow"></div>${icon('maximize-2',15)}</div>`,'art-file')
}
function chatBody(c){
 const hero=c.id===0
 return `<article class="conversation">
 <div class="day">Сегодня</div>
 <div class="user-msg">${hero?'Обнови карточку маршрута в Atlas. Хочу видеть длину и время прямо на фото. Покажи, как выглядит на Fold.':esc(c.title)}</div>
 <div class="identity">${agentIcon(c.agent,23)}<b>${esc(model(c))}</b>${hostLabel(c)}<span class="hint">${c.time}</span></div>
 ${act('expand',icon('git-branch',15)+`<span>${hero?'Изучил 4 файла, изменил 2':esc(c.subtitle)}</span>`+icon(s.expanded?'chevron-up':'chevron-right',14),'tool-summary')}
 ${s.expanded?`<div class="log">${hero?'✓ routes/card.rs &nbsp; +28 −12<br>✓ assets/theme.css &nbsp; +6 −1<br>✓ 18 тестов прошли':esc(c.detail)}${act('panel:agents','Показать агентов →','textlink')}</div>`:''}
 <div class="reply">${hero?'Вынес расстояние и время на фото. Добавил затемнение снизу, чтобы подписи читались и на светлом фоне.':esc(c.detail)}</div>
 ${resultCard(c)}
 ${hero?`<div class="inline-actions">${act('sim',icon('smartphone',16)+'Открыть на Fold'+icon('arrow-up-right',14),'quiet')}${act('file:1',icon('git-compare-arrows',16)+'Изменения <em>+34</em> <em class="red">−13</em>','quiet')}</div>`:''}
 ${c.status===0&&s.panel!=='progress'?act('question',icon('circle-help',18)+`<span class="grow">${esc(c.subtitle)}</span>`+icon('arrow-right',16),'inquiry'):c.answered?`<div class="answered">${icon('check',16)} ${esc(c.answered)}</div>`:''}
 ${c.messages.map(m=>`<div class="user-msg">${esc(m)}</div><div class="sim-receipt">${icon('check',15)} В черновиках демо · ${esc(hostName(c))}</div>`).join('')}
 </article>`
}
function composer(c){
 return `<div class="compose-area"><div class="composer">
 ${s.recording?`<div class="voice">${btn('cancel-voice','x','Отменить')}<div class="wave">${Array.from({length:34},(_,i)=>`<i style="height:${9+(i*29)%21}px;animation-delay:-${i*.12}s"></i>`).join('')}</div><span>${edition==='native'?'Диктовка':'Пример'}</span>${btn('voice','check','Вставить','primary')}</div>`:`<textarea id="draft" rows="2" placeholder="Напиши агенту или нажми /" aria-label="Сообщение">${esc(c.draft)}</textarea><div class="row">
 ${btn('attach','plus','Добавить контекст','',20)}
 ${act('model',agentIcon(c.agent,18)+`<b>${esc(model(c))}</b>`+icon('chevron-down',13),'agent-choice')}
 ${act('model',`<i class="quota" style="--pct:${[32,68,17][c.account]}%"></i>${[32,68,17][c.account]}%`,'usage')}
 <div class="grow"></div>${btn('voice','mic','Голосовое управление','',19)}${btn('send','arrow-up','Отправить','primary',20)}</div>`}</div>
 <div class="composer-foot">${act('system',`<span class="online"></span>${hostName(c)} · Демо`)}<div class="grow"></div>${act('panel:agents',icon('workflow',14)+'Агенты')}${act('panel:progress',mark(c.status)+c.steps+'/5 шагов')}</div></div>`
}
function chat(c,l){
 return `<div class="chat">${header(c,l)}<div class="scroll chat-scroll" data-scroll="chat-${c.id}">${chatBody(c)}</div>${composer(c)}</div>`
}
function panelHead(kind,full){
 return `<header class="panel-head">${full?btn('close','arrow-left','Назад к чату'):''}
 ${act('plugins',icon(panels[kind]?.[0]||'puzzle',19)+`<strong>${esc(panelName(kind))}</strong>`+icon('chevron-down',14),'panel-switch')}
 <div class="grow"></div>
 ${kind==='tasks'?btn('search','search','Поиск'):''}
 ${kind!=='tasks'&&!small()?btn('full',full?'minimize-2':'maximize-2',full?'Рядом с чатом':'На весь экран','',17):''}
 ${full?btn('more','ellipsis','Ещё'):btn('close','x','Закрыть панель','',18)}</header>`
}
const positions={}
function draw(){
 if(!small()&&s.nav){s.nav=false;s.left=true}
 for(const e of $$('[data-scroll]')){positions[e.dataset.scroll]=e.classList.contains('chat-scroll')&&e.scrollHeight-e.scrollTop-e.clientHeight<5?-1:e.scrollTop}
 const oldFocus=document.activeElement,wasDraft=oldFocus?.id==='draft',startAt=oldFocus?.selectionStart,endAt=oldFocus?.selectionEnd
 renderLab()
 const l=getLayout(),c=current()
 app.className=[s.dark?'dark':'',small()?'small':'',compact()?'compact':'',l.full?'full':'',s.device!=='auto'?'framed':''].join(' ')
 surface.classList.toggle('framing',s.device!=='auto')
 app.style.setProperty('--lw',l.lw+'px');app.style.setProperty('--rw',l.rw+'px');app.style.setProperty('--scale',s.scale)
 const content=l.full?'':((l.left?sidebar()+'<div class="grip leftgrip" data-grip="left"></div>':'')+chat(c,l))
 const plugin=l.right?`${l.full?'':'<div class="grip rightgrip" data-grip="right"></div>'}<section class="pane ${s.panel}">${panelHead(s.panel,l.full)}${toolsView(c)}</section>`:''
 app.innerHTML=(s.live?nativeView():content+plugin)+(s.nav?'<div class="mobile-side">'+sidebar()+'</div>':'')+(s.popup?popup(c):'')+'<div id="toast" role="status"></div>'
 $$('[data-scroll]').forEach(e=>{const v=positions[e.dataset.scroll]??(e.classList.contains('chat-scroll')?-1:0);e.scrollTop=v<0?e.scrollHeight:v})
 if(s.focusOnQuestion&&$('#decision')){$('#decision').scrollIntoView({block:'nearest'});s.focusOnQuestion=false}
 if(s.popup==='search')$('#find')?.focus()
 if(s.popup==='new')$('#newTitle')?.focus()
 if(!s.popup&&wasDraft&&$('#draft')){$('#draft').focus();$('#draft').setSelectionRange(startAt,endAt)}
 if(s.live)afterNative()
}
