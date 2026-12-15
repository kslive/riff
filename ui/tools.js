function files(c){
 const items=c.id===0?[['image','Карточка маршрута','PNG · 1440 × 700'],['git-compare-arrows','Изменения','2 файла · +34 −13'],['file-text','Проверка сборки','18 тестов · 2,1 с']]:[['file-text',c.title,hostName(c)+' · Сводка']]
 return items.map(([i,t,d],n)=>act('file:'+n,`<span class="thumb ${i==='image'?'photo':''}">${i==='image'?'':icon(i,20)}</span><div class="grow"><b>${esc(t)}</b><small>${d}</small></div>${icon('arrow-up-right',16)}`,'result-file')).join('')
}
function decision(c){
 if(c.answered)return `<div class="done-box">${icon('circle-check',18)}<div><b>Ответ сохранён</b><p>${esc(c.answered)}</p></div></div>`
 if(c.status!==0)return ''
 return `<section id="decision"><div class="decision-label">${icon('circle-help',16)}Нужен ответ <span>·</span> Q1</div>
 <h3>${esc(c.subtitle)}</h3>
 ${[c.a,c.b].map((v,i)=>act('answer:'+i,`<i class="radio"></i><span>${esc(v)}${i===0?'<small>Рекомендация агента</small>':''}</span>`,'option '+(c.choice===i?'chosen':''))).join('')}
 ${c.choice===2?`<input id="ownAnswer" value="${esc(c.custom)}" aria-label="Свой ответ" placeholder="Напиши свой вариант">`:''}
 <div class="row decision-actions">${act('answer:2','Свой ответ','textlink')}<div class="grow"></div>${act('confirm','Ответить'+icon('arrow-up',15),'cta')}</div></section>`
}
function progress(c){
 const steps=c.id===0?['Проверить текущий экран','Обновить карточку','Прогнать тесты','Выбрать офлайн-режим','Собрать APK']:['Собрать контекст','Подготовить изменения','Проверить сценарий',c.a?c.detail:'Провести ревью','Оформить результат']
 return `<div class="scroll" data-scroll="progress-${c.id}-${s.tab}"><div class="paper">
 <div class="eyebrow">${hostLabel(c)}<span> / </span>${esc(c.project)}</div>
 <div class="progress-title"><h2>${esc(c.title)}</h2>${mark(c.status)}</div>
 <div class="summary row"><b>${c.steps} из 5 шагов</b><div class="grow"></div>${icon('clock-3',14)} ${c.id===0?'12 мин':c.time}</div>
 <div class="stages">${steps.map((_,i)=>`<i class="${i<c.steps?'filled':i===c.steps?cNames[c.status]:''}"></i>`).join('')}</div>
 <div class="tabs">${[['steps','Ход работы'],['results','Результаты '+(c.id===0?'3':'1')]].map(([k,t])=>act('tab:'+k,t,s.tab===k?'current':'')).join('')}</div>
 ${s.tab==='results'?files(c):`<div class="steps">${steps.map((s,i)=>`<div class="step ${i<c.steps?'complete':i===c.steps?'active':''}">${i<c.steps?icon('circle-check',18):i===c.steps?icon(c.status===0?'circle-help':'loader',18):icon('circle-dashed',18)}<span class="grow">${esc(s)}</span>${i<c.steps?hint(['1 мин','6 мин','2 мин','4 мин','1 мин'][i]):''}</div>`).join('')}</div>${decision(c)}
 <div class="section-title">Последнее действие</div><div class="small-activity">${icon('activity',17)} ${c.answered?'Получен ответ на вопрос':c.id===0?'Готово превью на Fold':esc(c.subtitle)}</div>`}
 </div></div>`
}
function tasks(){
 const list=chats.filter(c=>s.host===-1||s.host===c.host)
 const filters=[0,1,2,3],ids=(s.boardFilter===-1?filters:[s.boardFilter])
 return `<div class="board"><div class="board-top"><div><div class="eyebrow">${icon('layers',15)} Рабочее пространство</div><h1>Задачи агентов</h1></div><div class="grow"></div>${act('filter',`<span class="online"></span>${s.host===-1?'Все Маки':hosts[s.host]} ${icon('chevron-down',14)}`,'quiet')}${btn('new','plus','Новый чат','primary')}</div>
 <div class="board-filters">${[-1,...filters].map(i=>act('board-filter:'+i,(i===-1?'Все':labels[i])+badge(i===-1?list.length:list.filter(c=>c.status===i).length),s.boardFilter===i?'sel':'')).join('')}</div>
 <div class="scroll board-scroll" data-scroll="board"><div class="columns ${ids.length===1?'solo':''}">
 ${ids.map(i=>`<div class="lane"><div class="lane-head">${mark(i)}${labels[i]} ${badge(list.filter(c=>c.status===i).length)}</div>
 <div class="lane-list">${list.filter(c=>c.status===i).map(c=>`<article class="card">
 ${act('chat:'+c.id,`<div class="card-top">${icon(projectIcon(c.project),16)} ${esc(c.project)}<div class="grow"></div>${hint(c.time)}</div><h3>${esc(c.title)}</h3><div class="card-desc">${esc(c.answered||c.subtitle)}</div>${c.id===0?'<div class="card-art"></div>':''}<div class="card-foot">${agentIcon(c.agent,18)} ${model(c)}<div class="grow"></div>${hostLabel(c)}</div>`,'card-content')}
 ${i===0?act('q:'+c.id,'Ответить'+icon('arrow-right',16),'card-answer'):i===1?`<div class="stages">${Array.from({length:5},(_,k)=>'<i class="'+(k<c.steps?'filled':'')+'"></i>').join('')}</div>`:''}
 </article>`).join('')||'<div class="empty">Нет задач</div>'}</div></div>`).join('')}
 </div></div></div>`
}
function myness(c){
 const host=s.deviceHost??c.host
 const sims=['Fold · API 36','iPhone · iOS','Pixel · API 36','']
 const name=sims[host]
 if(s.preview&&name)return `<div class="viewer">
 <div class="viewer-head">${btn('gallery','chevron-left','Все окна')}<span class="online"></span> ${name}<div class="grow"></div>${btn('system','activity','Качество потока')}</div>
 <div class="stage"><div class="phone-sim ${s.simStep?'sim-open':''}"><div class="sim-brand">${icon('mountain',15)} Atlas<span class="grow"></span>${icon('bookmark',16)}</div>${art(c)}<div class="sim-info">${s.simStep?'<b>Маршрут сохранён</b><small>Карта доступна без сети.</small>':'<b>Тропа вдоль берега</b><small>Подъём 320 м · Вид на озеро</small>'}${act('sim-toggle',s.simStep?'Удалить из сохранённых':'Сохранить маршрут','cta')}</div></div></div>
 <div class="viewer-foot">${icon('monitor',15)} ${hosts[host]} · Демо <div class="grow"></div>${act('gallery','Отключиться','quiet')}</div></div>`
 return `<div class="scroll" data-scroll="myness"><div class="paper"><div class="row"><h2>Активные окна</h2><div class="grow"></div>${btn('system','info','О просмотре')}</div>
 <div class="host-pills">${hosts.map((v,i)=>act('pickhost:'+i,v,host===i?'sel':'')).join('')}</div>
 ${name?act('sim',`<div class="mini-sim"><div></div></div><div class="file-row"><b>${name}</b><div class="grow"></div>${icon('arrow-up-right',17)}</div>`,'art-file'):`<div class="empty">На ${hosts[host]} нет запущенных устройств.</div>`}
 <p class="muted note">Демонстрация · Только окна выбранного Mac. Завершение просмотра оставляет приложение открытым.</p></div></div>`
}
function terminal(c){
 return `<div class="term"><div class="row termbar">${icon('terminal',16)} zsh · ${hostName(c)} <div class="grow"></div>Демо ${btn('term-clear','trash-2','Очистить','',16)}</div><div class="scroll term-log" data-scroll="terminal-${c.id}"><span class="prompt">~/${esc(c.project)} ›</span> cargo test<br><span class="pass">✓</span> tests::layout_constraints<br><span class="pass">✓</span> tests::offline_state<br>…<br><span class="pass">ok</span> · 18 passed · 0 failed<br><br>${s.term.filter(v=>v[0]===c.id).map(v=>`<span class="prompt">›</span> ${esc(v[1])}<br>${esc(v[2])}<br>`).join('')}<label>❯ <input id="term" autocomplete="off" placeholder="help" aria-label="Демонстрация терминала"></label></div>
 <div class="termkeys">${['help','pwd','ls','clear','↵'].map(k=>act('term-key:'+k,k)).join('')}</div></div>`
}
function agents(c){
 return `<div class="paper scroll"><h2>Команда</h2><div class="identity">${agentIcon(c.agent)}${model(c)} · Координатор</div><p class="muted note">${esc(c.project)} / ${esc(c.title)} · ${hostName(c)}</p>${['Проверка интерфейса','Сборка и тесты'].map((name,i)=>`<div class="worker">${agentIcon((i+c.agent+1)%providers.length)}<div class="grow"><b>${name}</b><small>${providers[(i+c.agent+1)%providers.length]} · ${hostName(c)}</small></div>${mark(i?c.status:3)}</div>`).join('')}${line('panel:progress','list-checks','Открыть прогресс',icon('chevron-right',16))}</div>`
}
function toolsView(c){return ({progress,tasks,myness,terminal,agents,files:k=>'<div class="paper scroll">'+files(k)+'</div>'}[s.panel]||progress)(c)}
function popup(c){
 const [p,v]=s.popup.split(':')
 let t='',out=''
 const arrow=icon('chevron-right',16)
 if(p==='plugins'){t='Панели';out=Object.entries(panels).map(([k,[i,label]])=>line('panel:'+k,i,label,k===s.panel?icon('check',16):k==='tasks'?badge(count(0),'amber'):arrow)).join('')+line('extensions','puzzle','Расширения',arrow)}
 if(p==='extensions'){t='Расширения';out='<p>Встроены в Cove</p>'+['progress','tasks','myness'].map(k=>line('panel:'+k,...panels[k],icon('check',16))).join('')+'<p class="muted note">Свои экраны поставляются с подключённого Mac. Обновления с новыми правами требуют подтверждения.</p>'+line('system','network','Подключение',arrow)}
 if(p==='search'){t='Поиск';out='<input id="find" type="search" placeholder="Чат, проект, Mac или агент" aria-label="Поиск"><div class="found">'+chats.map(x=>line('chat:'+x.id,projectIcon(x.project),x.title,hostLabel(x),'find-row')).join('')+'</div>'}
 if(p==='new'){t='Новый чат';out=`<input id="newTitle" maxlength="70" placeholder="Название задачи" aria-label="Название"><div class="form"><label>Проект<select id="prj">${[...new Set(chats.map(x=>x.project))].map(k=>`<option ${k===c.project?'selected':''}>${esc(k)}</option>`).join('')}</select></label>${[['Mac',hosts,s.host===-1?c.host:s.host],['Агент',providers,c.agent]].map(([label,arr,current],i)=>`<label>${label}<select id="n${i}">${arr.map((k,j)=>`<option value="${j}" ${j===current?'selected':''}>${k}</option>`).join('')}</select></label>`).join('')}</div>${act('create','Создать в демо','cta wide')}`}
 if(p==='filter'){t='Компьютеры';out=[-1,0,1,2,3].map(i=>line('host:'+i,i===-1?'layers':i%2?'laptop':'monitor',i===-1?'Все Маки':hosts[i],i===s.host?icon('check',16):hint('Демо'))).join('')+line('system','qr-code','Подключить Mac',arrow)}
 if(p==='more'){t='Действия';out=line('new','square-pen','Новый чат')+line('panel:tasks','columns-3','Задачи',badge(count(0),'amber'))+line('panel:files','files','Результаты')+line('panel:agents','workflow','Агенты')+line('search','search','Поиск')+line('settings','settings','Настройки')+line('system','network','Подключить Mac')}
 if(p==='model'){t='Агент и профиль';out=providers.map((v,k)=>act('agent:'+k,agentIcon(k)+`<span class="grow">${v}</span>`+(c.agent===k?icon('check',17):''),'line')).join('')+`<p>Профили · использовано</p><div class="profile-choices">${[32,68,17].map((v,k)=>act('account:'+k,`<b>№ ${k+1}</b><small>${v}%</small>`,k===c.account?'sel':'')).join('')}</div><p class="muted note">Выбор для следующего запроса в демо.</p>${act('dismiss','Готово','cta wide')}`}
 if(p==='settings'){t='Настройки';out=line('filter','monitor','Компьютеры и доступ',arrow)+line('model','bot','Агенты',arrow)+line('appearance','sliders-horizontal','Вид и голос',arrow)+line('extensions','puzzle','Расширения',arrow)+line('license','book-open','Лицензии',arrow)}
 if(p==='appearance'){t='Вид и голос';out=line('dark',s.dark?'sun':'moon','Тема',hint(s.dark?'Тёмная':'Светлая'))+line('scale','text-cursor-input','Текст чата',hint(Math.round(s.scale*100)+'%'))+line('voice','mic','Диктовка',hint(edition==='native'?'Система':'Пример'))}
 if(p==='license'){t='Лицензии';out='<pre>'+esc($('#licenses').content.textContent)+'</pre>'}
 if(p==='file'){t=c.id===0?['Карточка маршрута','Изменения','Проверка сборки'][v]:c.title
 out=`<div class="row source">${hostLabel(c)} · ${esc(c.project)} · Демо</div>`+(c.id!==0?`<p>${esc(c.detail)}</p>`:v==='0'?art(c,true)+act('sim',icon('smartphone',16)+'Открыть на Fold','cta wide'):v==='1'?'<pre>routes/card.rs\n<span class="red">− show_title(title);</span>\n<span class="green">+ show_title(title);\n+ show_distance(route);\n+ show_duration(route);</span>\n\nassets/theme.css\n<span class="green">+ .caption { color: white }</span></pre>':'<p>18 проверок пройдено за 2,1 с. Текст читается в светлой и тёмной темах. Размеры окна проверены на трёх ширинах.</p>')}
 if(p==='attach'){t='Контекст';out=line('context:file','file','Приложить сводку текущего чата')+line('context:agent','workflow','Упомянуть координатора')}
 if(p==='system'){t='Соединение';out=`<p>Сейчас открыта демонстрация. Чаты, лимиты и экраны вымышлены. Команды не уходят на компьютер.</p>${edition==='native'?act('connect','К подключению Mac','cta wide'):'<p>Для прямой связи нужен клиент Cove и код подключения с Mac. Здесь показан только интерфейс.</p>'}`}
 return `<div class="shade" data-a="shade"><div class="modal ${p==='file'?'wide-modal':''}" role="dialog" aria-modal="true" aria-label="${esc(t)}"><header><b class="grow">${esc(t)}</b>${btn('dismiss','x','Закрыть')}</header><div class="scroll modal-body">${out}</div></div></div>`
}
