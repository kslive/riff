const $=q=>document.querySelector(q), $$=q=>[...document.querySelectorAll(q)]
const app=$('#app'), lab=$('#lab'), surface=$('#surface')
const esc=v=>String(v??'').replace(/[<>"'&]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const icon=(k,n=18)=>`<svg class="icon" width="${n}" height="${n}" aria-hidden="true"><use href="#i-${k}"/></svg>`
const btn=(a,ic,t,cl='',n=18)=>`<button data-a="${esc(a)}" class="btn ${cl}" aria-label="${esc(t)}" title="${esc(t)}">${icon(ic,n)}</button>`
const act=(a,body,cl='')=>`<button data-a="${esc(a)}" class="${cl}">${body}</button>`
const line=(a,ic,t,tail='',cl='')=>act(a,icon(ic)+`<span class="grow">${esc(t)}</span>`+tail,'line '+cl)
const hint=(v)=>`<span class="hint">${esc(v)}</span>`
const hosts=['Studio','Air','Mini','Pro']
const providers=['Codex','Claude','Kimi','GLM','DeepSeek','OMP']
const labels=['Ждут ответа','В работе','Проверить','Готово']
const cNames=['wait','run','review','ok']
const deviceSizes={mac:[1440,920],tab:[1194,834],fold:[788,884],phone:[377,842]}
const panels={progress:['list-checks','Прогресс'],tasks:['columns-3','Задачи'],myness:['monitor-smartphone','Myness'],terminal:['square-terminal','Терминал'],files:['files','Результаты'],agents:['workflow','Агенты']}
const chats=[
  ['Atlas','Карточка маршрута',0,0,0,'сейчас','Что показывать без сети?','Выбор места хранения карты','Хранить на устройстве','Запрашивать при открытии'],
  ['Atlas','Поиск по тропам',1,1,1,'2 мин','Индексирую 482 маршрута','Проверяю быстрый поиск по началу слова.'],
  ['Atlas','Кэш изображений',0,3,2,'8 мин','Готов отчёт о памяти','Измерил холодный и повторный запуск. Кэш ограничен 48 МБ.'],
  ['Lumen','Экспорт в PDF',2,1,0,'4 мин','Выбрать формат страницы','Формат для печати','A4','Letter'],
  ['Lumen','Тёмная тема',2,2,1,'7 мин','Проверяю контраст','Проверяю контраст в таблицах и полях ввода.'],
  ['Lumen','Миграция заметок',1,4,3,'32 мин','Перенесено 86 заметок','Проверка содержимого прошла.'],
  ['Relay','Очередь событий',3,5,1,'5 мин','Тестирую повторную доставку','Имитирую потерю связи и повторную отправку.'],
  ['Relay','Клиент для macOS',3,0,2,'18 мин','Доступна сборка 1.8','Собрал тестовую версию, готовлю список изменений.'],
  ['Relay','Сжатие логов',0,3,3,'1 ч','Готово за 6 минут','Архивы стали на 37% меньше.']
].map(([project,title,host,agent,status,time,subtitle,detail,a,b],id)=>({project,title,host,agent,status,time,subtitle,detail,a,b,id,choice:0,account:0,messages:[],draft:'',answered:'',steps:status===3?5:status===2?4:status===0?3:2}))
const state={
 id:0,panel:'progress',full:false,left:true,leftSize:254,rightSize:366,nav:false,popup:'',tab:'steps',host:-1,boardFilter:-1,view:'studio',device:'auto',dark:false,folded:new Set(),search:'',term:[],expanded:false,recording:false,scale:1,preview:false,deviceHost:null,simStep:0,live:false,focusOnQuestion:false
}
const s=state
const current=()=>chats[s.id]
const projectIcon=k=>({Atlas:'mountain',Lumen:'sparkles',Relay:'git-fork'}[k]||'folder')
const hostName=c=>hosts[c.host]
const width=()=>app.clientWidth||innerWidth
const small=()=>width()<600
const compact=()=>width()<840||app.clientHeight<480
const count=k=>chats.filter(c=>c.status===k).length
const badge=(n,cl='')=>`<span class="badge ${cl}">${n}</span>`
const logo=()=>'<span class="logo"></span><strong class="word">Cove</strong>'
const mark=(k)=>`<span class="mark ${cNames[k]}" title="${labels[k]}" aria-label="${labels[k]}">${k===0?'':k===1?'':icon(k===2?'circle-dot':'check',14)}</span>`
const hostLabel=c=>`<span class="host">${icon(c.host%2?'laptop':'monitor',14)} ${esc(hostName(c))}</span>`
const agentIcon=(n,size=20)=>`<span class="agent agent${n}" style="--d:${size}px" aria-label="${providers[n]}">${n===0?'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M5 8 9 12 5 16M12 16H18"/></svg>':n===1?'✳':providers[n][0]}</span>`
function panelName(name){return panels[name]?.[1]||'Расширение'}
function model(c){return providers[c.agent]+(c.account?' · '+(c.account+1):'')}
function getLayout(){
 const w=width(),right=!!s.panel,full=right&&(s.full||small()||app.clientHeight<440||s.panel==='tasks')
 const left=!full&&s.left&&!small()&&(!right||w>=1030)
 const lw=left?Math.min(s.leftSize,w-(right?700:344),360):0
 const rw=right&&!full?Math.max(278,Math.min(s.rightSize,w-lw-336,Math.floor(w*.56))):0
 return {w,left,full,lw,rw,right}
}
function switchChat(id){
 if(!chats[id])return
 s.id=id;s.popup='';s.full=false;s.nav=false;s.tab='steps';s.expanded=false;s.preview=false;s.deviceHost=null;s.view='studio'
 if(small()||s.panel==='tasks')s.panel=small()?'':'progress'
}
function openPanel(p,full=false){
 s.nav=false;s.popup='';s.tab='steps';s.panel=p;s.full=full||p==='tasks';s.view=p==='tasks'?'board':'studio';s.preview=false;s.deviceHost=null
}
function closePanel(){s.panel='';s.full=false;s.preview=false;s.view='studio';s.popup=''}
function variant(mode){
 s.nav=false;s.popup='';s.live=false
 s.dark=mode==='board'
 if(mode==='board'){openPanel('tasks',true);s.boardFilter=-1;s.host=-1}
 else {s.left=true;openPanel(small()?'':'progress')}
}
function setDevice(device){
 s.device=device
 sizeSurface()
 if(s.panel!=='tasks'&&!s.full){
  if(small()&&s.panel==='progress')s.panel=''
  else if(!small()&&!s.panel)s.panel='progress'
 }
}
function sizeSurface(){
 const device=deviceSizes[s.device]
 if(!device||edition!=='design'){app.style.cssText='';return}
 const [w,h]=device
 const f=Math.min((surface.clientWidth-16)/w,(surface.clientHeight-16)/h,1)
 app.style.cssText=`width:${w}px;height:${h}px;transform:translate(-50%,-50%) scale(${f});position:absolute;left:50%;top:50%;border-radius:${s.device==='phone'?32:15}px;box-shadow:0 12px 58px #1519322b,0 0 0 1px #0001`
}
function renderLab(){
 if(edition!=='design')return
 lab.innerHTML=`<span class="lab-title">${logo()}<small>Дизайн</small></span><div class="switch">${act('variant:studio','A · Студия',s.view==='studio'?'on':'')}${act('variant:board','B · Доска',s.view==='board'?'on':'')}</div><div class="switch devices">${[['auto','maximize-2','Окно'],['phone','smartphone','Телефон'],['fold','tablet-smartphone','Fold'],['tab','tablet','Планшет'],['mac','laptop','Mac']].map(([k,i,t])=>act('device:'+k,icon(i,16)+`<span>${t}</span>`,'dev '+(s.device===k?'on':'')+'" title="'+t+'" aria-label="'+t)).join('')}</div><div class="row">${btn('dark',s.dark?'sun':'moon','Сменить тему')}${btn('reset','rotate-ccw','Начать заново')}</div>`
}
function launchConfig(){
 if(edition==='design'){document.body.classList.add('design');renderLab()}
 let cfg=new URLSearchParams(location.hash.slice(1))
 if(edition==='design'&&Object.hasOwn(deviceSizes,cfg.get('device')))s.device=cfg.get('device')
 sizeSurface()
 if(small())s.panel=''
 if(cfg.get('mode')==='board')variant('board')
 if(Object.hasOwn(panels,cfg.get('panel')))openPanel(cfg.get('panel'),cfg.has('full'))
 if(cfg.has('dark'))s.dark=true
 if(cfg.has('preview'))s.preview=true
}
