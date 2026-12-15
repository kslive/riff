// Privileged surface. The UI never sees host access tokens or account credentials.
const linkState = {
  serial: 0,
  pending: new Map(),
  peers: [],
  runs: [],
  nearby: [],
  sessions: new Map(),
  devices: [],
  current: null,
}
const ls = linkState
const peer=()=>macs().find(p=>p.host===(current()?.hostId||s.terminal?.p.host||s.hostId))
const nativeTicket = $('meta[name="cove-native"]')?.content
$('meta[name="cove-native"]')?.remove()
const android = () => !!window.CoveAndroid && !!nativeTicket
const desktop = () => !!window.webkit?.messageHandlers?.host
const appleClient = () => !!window.webkit?.messageHandlers?.cove
const appleMobile=()=>appleClient()&&!desktop()
function bridge(cmd) {
  return new Promise((ok, fail) => {
    const id = ++ls.serial
    const timeout = setTimeout(() => {
      ls.pending.delete(id)
      fail(new Error('Нет ответа от хоста'))
    }, 22000)
    ls.pending.set(id, { ok, fail, timeout })
    const message = JSON.stringify(cmd)
    if (android()) window.CoveAndroid.send(nativeTicket, id, message)
    else if (appleClient()) window.webkit.messageHandlers.cove.postMessage({ id, message })
    else {
      clearTimeout(timeout)
      ls.pending.delete(id)
      fail(new Error('Требуется приложение Cove'))
    }
  })
}
window.coveReply = (id, raw) => {
  const cb = ls.pending.get(id)
  if (!cb) return
  clearTimeout(cb.timeout)
  ls.pending.delete(id)
  try {
    const r = JSON.parse(raw)
    if (r.error) cb.fail(new Error(r.error))
    else cb.ok(r.data)
  } catch (e) {
    cb.fail(e)
  }
}
function initNative() {
  document.body.classList.toggle('android-mode', android())
  setInterval(() => {
    if (!document.hidden && s.live && ls.peers.length) refreshAll()
  }, 950)
  if (edition === 'native') {
    discover()
    restoreMacs()
    setInterval(() => {
      if (
        !document.hidden &&
        s.live &&
        (!ls.peers.length || s.popup === 'pair' || s.popup === 'connections')
      )
        discover()
    }, 3200)
  }
}
function enterNative() {
  s.assistant=false
  s.live = true
  s.nav = false
  s.terminal = null
  s.id = ls.runs[0]?.id || ''
  s.hostId = ls.peers[0]?.host || ''
  closePanel()
  draw()
}
function nativeGo(page) {
  if (page === 'pair') action('pair')
}
function toggleDemo() {
  if (s.live) {
    variant('studio')
    draw()
  } else enterNative()
}
function nativeVoice() {
  if (android()) window.CoveAndroid.voice(nativeTicket,voiceLanguage())
  else toast('Используй системную диктовку macOS в поле ввода')
}
window.coveVoice = (t) => {
  const key = t
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/, '')
  if(s.assistant)return receiveAssignment(t)
  if(voiceMode()&&/^(?:ков|cove|ассистент)[\s,]/iu.test(key)&&assistantMac())return receiveAssignment(t.replace(/^(ков|cove|ассистент)[ ,]+/iu,''))
  if(!voiceMode())return dictate(t)
  // Voice actions require a complete command. A Mac name inside a sentence is just text.
  const target=macs().filter(m=>key.endsWith(' на '+m.name.toLowerCase()))
  const match=target.length===1 ? key.slice(0,-(4+target[0].name.length)) : key
  const request=match.replace(/^(открой|покажи) /,'')
  const destination={
   'лимиты':'usage','баланс':'usage','остаток':'usage','задачи':'tasks','таски':'tasks','доску':'tasks','прогресс':'progress','вопросы':'progress',
   'симулятор':'myness','симуляторы':'myness','майнес':'myness','myness':'myness','экран':'myness','все маки':'macs','маки':'macs',
   'терминал':'terminal','запусти агента':'create'
  }
  if(Object.hasOwn(destination,request)){
    const command=destination[request]
    if(target.length===1&&command!=='tasks'&&command!=='macs')visitMac(target[0])
    if(command==='macs')return action('menu:connections')
    if(command==='terminal'&&s.terminal)return
    if(command==='usage'||command==='terminal'||command==='create')return action(command)
    if(s.panel===command){draw();return}
    return action('toggle:'+command)
  }
  return dictate(t)
}
function dictate(t){
  const c = current()
  if (c && (!s.terminal||s.terminal.chatId) && (!c.live || c.agentChat || c.status === 0)) {
    closePanel()
    c.draft += (c.draft ? ' ' : '') + t
    draw()
    $('#draft')?.focus()
    return
  }
  toast('Скажи «покажи задачи», «открой терминал» или «покажи симуляторы»')
}
function nearbyList() {
  if (!s.live || !ls.nearby.length) return ''
  return (
    '<p>Рядом в сети</p>' +
    ls.nearby.map((v, i) => line('nearby:' + i, 'monitor', v.name, icon('qr-code', 16))).join('')
  )
}
async function discover() {
  if (edition !== 'native') return
  try {
    const found = await bridge({ op: 'peers' })
    if (Array.isArray(found)) {
      ls.nearby = found
      if ($('#nearby')) $('#nearby').innerHTML = nearbyList()
    }
  } catch {}
}
function describeMac(n) {
  const name = ls.nearby[n]?.name
  action('pair')
  toast('Покажи QR-код на ' + name + ' и подтверди привязку')
}
function noMac() {
  return `<div class="blank">${icon('monitor', 28)}<b>Нет подключённых Маков</b>${line('pair', 'qr-code', 'Подключить Mac')}</div>`
}
function welcome() {
  const p = hostOf()
  if (p)
    return `<div class="welcome"><div class="connect-card">${macGlyph(p, 54)}<h2>${esc(p.name)}</h2><p>${p.offline ? 'Потеряна связь. Проверь Mac и сеть.' : p.profiles.length ? 'Запусти агента или открой терминал.' : 'Когда агент начнёт работу, здесь появятся его задачи.'}</p>
 ${p.profiles.length ? act('create', 'Новая сессия' + icon('plus', 17), 'cta primary') : ''}
 ${act('toggle:tasks', toolMark('tasks') + 'Задачи', 'cta flat')}
 ${act('toggle:myness', toolMark('myness') + 'Myness', 'cta flat')}</div></div>`
  return `<div class="welcome"><section class="connect-card"><span class="logo"></span><h2>Подключить Mac</h2>
 <p>Открой Cove на Маке. Устройства должны быть в одной сети Wi-Fi или в Tailscale.</p>
 ${desktop() ? act('host', icon('qr-code') + 'Показать QR этого Мака', 'cta primary') : act('scan', icon('qr-code') + 'Сканировать QR', 'cta primary')}
 ${act('pair', icon('link-2') + 'Ввести код приглашения', 'cta flat')}
 <div id="nearby">${nearbyList()}</div>
 ${act('demo', 'Посмотреть пример' + icon('arrow-up-right', 14), 'try-demo')}</section></div>`
}
function pairing() {
  if (edition !== 'native')
    return '<p>На телефоне здесь открывается камера. В браузере доступен пример без подключения.</p>'
  return `<section class="pair">
 <p>Создай приглашение на другом Маке и отсканируй QR или введи одноразовый код.</p>
 ${android()||appleMobile() ? act('scan', icon('qr-code', 20) + 'Сканировать QR', 'cta primary') : ''}
 ${desktop() ? act('host', icon('monitor', 19) + 'Показать QR этого Мака', 'cta primary') : ''}
 <label for="join-code">Код приглашения</label><input id="join-code" type="password" placeholder="cove1/…" aria-label="Код приглашения" autocomplete="off" spellcheck="false">
 ${act('join', 'Подключиться' + icon('arrow-right', 16), 'cta flat')}
 <p id="join-help" role="status">Код действует 3 минуты. Одно подключение для чатов, плагинов и Myness.</p>
 <div id="nearby">${nearbyList()}</div></section>`
}
window.coveScan = (code) => {
  if (!$('#join-code')) return
  $('#join-code').value = code
  $('#join-help').textContent = 'QR распознан. Подключайся только к своему Маку.'
}
async function pairHost() {
  const b = $('[data-a="join"]'),
    code = $('#join-code')?.value.trim()
  if (!code?.startsWith('cove1/')) return toast('Вставь код приглашения Cove')
  b.disabled = true
  b.textContent = 'Подключаюсь…'
  try {
    const entry = await bridge({ op: 'join', code })
    if (!Array.isArray(entry.profiles) || !entry.host || typeof entry.name !== 'string')
      throw new Error('Несовместимый хост')
    ls.peers = ls.peers.filter((x) => x.host !== entry.host)
    ls.peers.push(entry)
    s.live = true
    s.terminal = null
    s.id = ''
    s.hostId = entry.host
    s.nav = false
    closePanel()
    await refreshOne(entry)
    const first = ls.runs.find((a) => a.hostId === entry.host)
    if (first) {
      switchChat(first.id)
      if (!compact()) openPanel('progress')
    }
    draw()
  } catch (e) {
    b.disabled = false
    b.textContent = 'Ещё раз'
    toast('Проверь код и сеть · ' + e.message)
  }
}
async function disconnect(p) {
  if(!p||p.disconnecting)return
  p.disconnecting=true
  let revoked=false
  try {
    try{await rpc(p, { type: 'forget' });revoked=true}catch{}
    await bridge({ op: 'forget', host: p.host })
    ls.peers = ls.peers.filter((m) => m !== p)
    releaseDocuments(p.host)
    for (const [k, t] of ls.sessions)
      if (t.p === p) {
        t.closed = true
        t.view?.dispose()
        ls.sessions.delete(k)
      }
    rebuildRuns()
    if(!current()||s.hostId===p.host||s.terminal?.p===p)enterNative()
    else{s.popup='';s.prefs=false;draw()}
    if(!revoked)toast('Удалено с устройства. Для отзыва доступа перезапусти хост на Маке.')
  }catch{toast('Не удалось удалить подключение')}
  finally{p.disconnecting=false}
}
function rebuildRuns() {
  const old = new Map(ls.runs.map((r) => [r.id, r]))
  const rows = ls.peers.flatMap((p) => liveChats(p, old))
  const drafts = ls.runs.filter(
    (r) => r.local && ls.peers.some((p) => r.hostId === p.host) && !rows.some((a) => a.id === r.id),
  )
  ls.runs = drafts.concat(rows)
  for(const c of rows)acceptPresentations(c)
}
async function refreshOne(p,scan=false) {
  if (p.loading) return p.loading
  const update = async () => {
    let changed = false
    try {
      const fresh = await rpc(p, { type: 'snapshot',scan:scan===true})
      changed = JSON.stringify(fresh) !== JSON.stringify(p.snapshot) || p.offline
      p.snapshot = fresh
      if(fresh.organization)applyOrg(p,fresh.organization)
      if(Array.isArray(fresh.profiles))p.profiles=fresh.profiles
      p.offline = false
    } catch {
      changed = !p.offline
      p.offline = true
    }
    if (!changed || !ls.peers.includes(p)) {
      if (s.live) loadBody(current())
      return
    }
    rebuildRuns()
    if (!s.live) return
    if (!s.assistant&&!s.terminal && !current() && !s.popup)
      s.id = ls.runs.find((r) => r.hostId === s.hostId)?.id || ls.runs[0]?.id || ''
    if (
      (!s.popup || ['usage','plugins','settings'].includes(s.popup)&&!['edit','mac'].includes(s.prefPage)) &&
      !s.preview &&
      !s.assistant&&document.activeElement?.id!=='worker-answer'&&document.activeElement?.id !== 'draft' &&
      !s.terminal
    )
      draw()
    else {
      if(s.assistant)updateAssistant()
      if ($('.real-thread') && current()?.agentChat)
        $('.real-thread').innerHTML = typedMessages(current())
      loadBody(current())
      refreshWorkers(current())
      sendState()
      if ($('#tree')) $('#tree').innerHTML = macs().map(macList).join('')
      if($('.nav-tools'))$('.nav-tools').innerHTML=leftShortcuts()
      if(s.popup==='updates'||$('.cli-badge'))refreshCliMenu()
      if($('.usage-entry'))$('.usage-entry').outerHTML=usageSidebar()
      if($('.context-meter')&&current())$('.context-meter').outerHTML=contextMeter(current())
      if(s.panel==='myness'&&!s.preview&&p===peer())syncMyness()
    }
  }
  p.loading = update().finally(() => {
    p.loading = null
  })
  return p.loading
}
function refreshAll() {
  return Promise.all(ls.peers.map(p=>refreshOne(p)))
}
function liveResult(c) {
  return `${c.status === 0 && s.panel!=='progress' ? act('question', icon('circle-help', 16) + esc(c.question) + icon('chevron-right', 16), 'question-link') : ''}
 ${c.answer ? `<div class="bubble">${esc(c.answer)}</div>` : ''}
 ${c.view === 'myness' ? line('toggle:myness', 'smartphone', 'Открыть Myness') : ''}
 ${s.panel==='progress'?'':line('toggle:progress', 'gauge', 'Прогресс', hint(c.step + ' / ' + c.total))}`
}
async function liveAnswer(c, answer) {
  const p = ls.peers.find((m) => m.host === c.hostId)
  if (!p || p.offline) throw Error('Мак не в сети')
  await rpc(p, { type: 'answer', id: c.remote, rev: c.rev, answer })
  if (p.loading) await p.loading
  await refreshOne(p)
  if (c.id === s.id && $('#draft')) draw()
  toast('Ответ сохранён на ' + p.name)
}
function syncMyness() {
  const p = peer()
  if (!p) return
  if (s.preview) return frame()
  const root = $('#devices')
  if (!root) return
  ls.devices = []
  if (!p.devices) {
    root.innerHTML = '<small>На этом Маке доступ к устройствам отключён.</small>'
    return
  }
  if(p.offline){root.innerHTML='<small>Мак не в сети</small>';return}
  const list=p.snapshot?.simulators
  if(!Array.isArray(list))return
  ls.devices=list.map(d=>({...d,host:p.host}))
  root.innerHTML=ls.devices.map((d,i)=>deviceRow(d.name,(d.detail?d.detail+' · ':'')+(d.control?'Управление':'Просмотр'),/tablet|ipad/i.test(d.name)?'tablet':'smartphone',i)).join('') || '<small>Нет активных устройств</small>'
}
// Track one selected host and display. A delayed response may never retarget a gesture.
function bindGesture(img,device){
  if(!device.control)return
  img.draggable=false
  img.oncontextmenu=e=>e.preventDefault()
  const point=e=>{
    const rect=img.getBoundingClientRect(),{w,h}=img.geometry
    const x=Math.floor((e.clientX-rect.left)*w/rect.width),y=Math.floor((e.clientY-rect.top)*h/rect.height)
    return x>=0&&y>=0&&x<w&&y<h?{x,y}:null
  }
  img.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0||!img.geometry)return
    const at=point(e)
    if(!at)return
    e.preventDefault();img.setPointerCapture(e.pointerId)
    img.gesture={...at,t:performance.now(),id:e.pointerId,original:img.geometry}
  }
  img.onpointercancel=()=>{img.gesture=null}
  img.onpointerup=e=>{
    const a=img.gesture
    if(!a||e.pointerId!==a.id)return
    img.gesture=null
    if(!img.isConnected||a.original!==img.geometry||device!==ls.activeDevice)return
    const end=point(e)
    if(!end)return
    const ms=Math.min(2000,Math.max(40,Math.round(performance.now()-a.t)))
    const {w,h,screen}=a.original
    const moved=Math.hypot((a.x-end.x)*img.clientWidth/w,(a.y-end.y)*img.clientHeight/h)>6
    const target={w,h,screen,x:a.x,y:a.y}
    const input=moved||ms>480?{type:'swipe',...target,endX:end.x,endY:end.y,ms}:{type:'tap',...target}
    if(img.inputs.length>=4)return toast('Дождись ответа устройства')
    img.inputs.push(input)
    frame()
  }
}
async function frame(){
  clearTimeout(ls.nextFrame)
  const img=$('#frame'),p=peer(),d=ls.activeDevice,loading=$('#loading')
  const valid=()=>img?.isConnected&&s.preview&&s.panel==='myness'&&s.live&&p&&d&&d.host===p.host&&p===peer()&&d===ls.activeDevice&&!document.hidden
  if(!valid())return
  const queue=ms=>{if(valid()){clearTimeout(ls.nextFrame);ls.nextFrame=setTimeout(frame,ms)}}
  if(ls.capturing||img.gesture)return queue(85)
  ls.capturing=true
  let next=380
  if(!img.inputs){img.inputs=[];bindGesture(img,d)}
  try{
    const action=img.inputs.shift()
    if(action){
       await rpc(p,{...action,device:d.id})
       if(!valid())return
    }
    const box=img.parentElement
    const edge=Math.round(Math.max(box.clientWidth,box.clientHeight)*Math.min(2,window.devicePixelRatio||1))
    const result=await rpc(p,{type:'frame',device:d.id,edge:Math.min(edge,img.cap||1728),stamp:img.stamp})
    if(!valid()||img.gesture)return
    if(result.unchanged){next=720;return}
    const fresh=new Image()
    fresh.src=result.jpeg?'data:image/jpeg;base64,'+result.jpeg:'data:image/png;base64,'+result.png
    await fresh.decode()
    if(!valid()||img.gesture)return
    img.geometry={w:result.w,h:result.h,screen:result.screen}
    img.stamp=result.stamp
    img.src=fresh.src;img.hidden=false;loading.hidden=true
    next=170
  }catch(err){
    if(!valid())return
    img.inputs.length=0
    img.stamp=null
    if(/display changed/.test(err.message)){toast('Экран изменился, повтори жест');return}
    if(/reduce preview/.test(err.message)){img.cap=960;return}
    img.hidden=true;loading.hidden=false
    loading.textContent='Устройство недоступно. Обнови экран.'
    next=0
  }finally{
    ls.capturing=false
    if(next)queue(img.inputs.length?0:next)
  }
}
function rpc(p, request) {
  return bridge({ op: 'call', host: p.host, request })
}
function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}
function startAgent(p, profile) {
  const remote = 'chat-' + randomId()
  const draft = {
    id: p.host + '.' + remote,
    remote,
    hostId: p.host,
    hostLabel: p.name,
    profile: profile.id,
    title: 'Новый чат',
    provider: profile.label,
    model: profile.model,
    agentChat: true,
    live: true,
    local: true,
    project: p.project || '',
    status: 3,
    rev: 0,
    turnRev: 0,
    account: 0,
    updated: Date.now(),
    began: Date.now(),
    options: [],
    draft: '',
    messages: [],
  }
  ls.runs.unshift(draft)
  if(s.newFolder)storeOrg(p,{type:'file_chat',chat:draft.remote,folder:s.newFolder}).catch(()=>toast('Не удалось сохранить папку'));s.newFolder=''
  switchChat(draft.id)
  closePanel()
  draw()
  $('#draft')?.focus()
}
function liveChats(p, previous) {
  const reports = new Map((p.snapshot?.runs || []).map((r) => [r.id, r]))
  const threads = p.snapshot?.chats || []
  const rows = threads.concat([...reports.values()].filter((r) => !threads.some((q) => q.id === r.id)))
  return rows.map((t) => {
    const r = reports.get(t.id),
      id = p.host + '.' + t.id,
      old = previous.get(id),
      time = Date.now(),
      hasProfile = !!t.profile
    const changed = old?.rev !== (r?.rev || 0)
    const askedAt = r?.asked || r?.updated || (changed ? time : old?.asked || time)
    return {
      id,
      remote: t.id,
      hostId: p.host,
      hostLabel: p.name,
      live: true,
      title: t.title,
      project: t.project || '',
      branch: p.snapshot?.git?.current || t.branch || '',
      provider: t.agent || 'Cove',
      account: 0,
      model: old?.modelChoice??t.model??'', modelChoice:old?.modelChoice, permissionMode:old?.permissionMode??t.permissionMode,context:t.context,permission:t.permission,
      agentChat: hasProfile,offer:t.terminal,working:t.status==='working',
      profile: t.profile,
      parent: t.parent?p.host+'.'+t.parent:null,
      plan:old?.plan??t.plan,effort:old?.effort??t.effort,contextPct:t.contextPct,
      fromChat:t.fork?p.host+'.'+t.fork:null,branchType:t.branchType,
      lastPublic:t.lastPublic,teamProfiles:old?.teamProfiles,
      delegate:!t.parent&&old?.delegate,submitting:old?.submitting,retry:old?.retry,
      queued: t.queued || 0,
      turnRev: hasProfile ? t.rev : 0,
      loaded: old?.loaded,
      hasProgress: !!r,
      rev: r?.rev || 0,
      progressTitle: r?.title,
      progressStatus: r?.status === 'done' ? 3 : r?.status === 'waiting' ? 0 : 1,
      qid: 'Q' + (r?.qid || 1),
      failed:t.status==='error'&&r?.status!=='waiting',
      status: r?.status === 'waiting' ? 0 : t.status === 'done' ? 3 : t.status === 'error' ? 2 : 1,
      note: r?.note || '',
      began: t.started || r?.started || old?.began || time,
      updated: Math.max(t.updated || 0, r?.updated || 0) || (changed ? time : old?.updated || time),
      asked: askedAt,
      question: r?.question,
      options: r?.options || [],
      answer: r?.answer,
      view: r?.view,
      total: r?.total,
      step: r?.step,
      events: r?.events,
      files:old?.files||[],replyDraft:old?.replyDraft||'',
      draft: hasProfile || !changed ? old?.draft || '' : '',
      messages: old?.messages || [],
    }
  })
}
function typedMessages(c) {
  if (c.local)
    return c.fromChat?branchNote(c)+'<div class="agent-text">'+esc(c.inherited)+'</div>':`<div class="new-agent">${agentIcon(c.provider, 36)}<h2>${esc(c.provider)}</h2><p>${esc(c.hostLabel)}${c.project ? ' · ' + esc(c.project) : ''}</p></div>`
  const content = c.messages
    .map((m) => {
      if (m.role === 'user') return `<div class="bubble">${esc(m.text)}</div>`
      if (m.role === 'assistant')
        return `<div class="agent-text">${esc(m.text)}</div>`
      return `<div class="action-note">${icon(m.role === 'tool' ? 'terminal' : 'info', 15)}${esc(m.text)}</div>`
    }).map((node,i)=>node)
    .join('')
  return (
    content + branchNote(c)+(c.view==='myness'?line('toggle:myness','smartphone','Открыть симуляторы на '+c.hostLabel):'')+
    (c.permission?'':c.status === 0 && s.panel!=='progress'
      ? act(
          'question',
          icon('circle-help', 15) + esc(c.question) + icon('chevron-right', 15),
          'question-link',
        )
      : c.status === 1
        ? `<div class="working-note">${mark(1)} В работе ${c.queued ? hint('В очереди ' + c.queued) : ''}<div class="spacer"></div>${btn('agent-stop', 'circle-stop', 'Остановить', '', 18)}</div>`
        : '')
  )
}
function realConversation(c) {
  return `<div class="transcript"><div class="thread real-thread">${typedMessages(c)}</div></div>${composer(c)}`
}
async function loadBody(c) {
  if (!s.live || !c?.agentChat || c.local || c.loaded === c.turnRev) return
  const p = ls.peers.find((p) => p.host === c.hostId)
  if (!p || p.pendingBody === c.id || p.offline) return
  p.pendingBody = c.id
  try {
    const r = await rpc(p, { type: 'chat', id: c.remote })
    const active = ls.runs.find((a) => a.id === c.id)
    if (!active) return
    if (r.session.rev < active.turnRev) return
    active.messages = r.messages
    active.loaded = active.turnRev = r.session.rev
    if (active.progressStatus !== 0)
      active.status = r.session.status === 'done' ? 3 : r.session.status === 'error' ? 2 : 1
    active.failed = r.session.status==='error'&&active.progressStatus!==0
    active.queued = r.session.queued || 0
    if (current() === active && $('.real-thread')) {
      const view = $('.transcript'),
        stick = view.scrollHeight <= view.offsetHeight + view.scrollTop + 100 || !c.loaded
      $('.real-thread').innerHTML = typedMessages(active)
      if (stick) view.scrollTop = view.scrollHeight
      geometry()
    }
  } catch {
    if (current()?.id === c.id) toast('Не удалось получить историю с Мака')
  } finally {
    if (p.pendingBody === c.id) p.pendingBody = null
  }
}
async function sendTurn(c) {
  const p = ls.peers.find((p) => p.host === c.hostId)
  if (!p || p.offline) return toast('Мак не в сети')
  if (c.submitting) return
  const text = c.draft.trim()
  const nonce = c.retry?.text === text ? c.retry.nonce : randomId()
  c.submitting = true
  c.retry = { text, nonce }
  try {
    await rpc(p, { type: 'turn', id: c.remote, profile: c.profile, nonce, text,files:(c.files||[]).map(({name,body,path})=>({name,body,path})),model:c.modelChoice??undefined,permissionMode:activeMode(c),delegate:requestsWorkers(c),workers:requestsWorkers(c)?c.teamProfiles||[]:[],plan:!!c.plan,effort:c.effort||'',...(c.local&&c.fromChat?{fork:chats().find(m=>m.id===c.fromChat)?.remote,branchType:c.branchType,cutRev:c.cutRev}:{}) })
    const active = ls.runs.find((a) => a.id === c.id)
    if(active){active.delegate=false;active.retry=null}
    if (active?.draft.trim() === text) {
      active.draft = ''; active.files=[]
      if (s.id === c.id && $('#draft')) $('#draft').value = ''
    }
    if (p.loading) await p.loading
    await refreshOne(p)
    if (s.id === c.id) {
      draw()
      $('#draft')?.focus()
      await loadBody(current())
      if ($('.transcript')) $('.transcript').scrollTop = 1e7
    }
  } catch (e) {
    toast('Ход не подтверждён · ' + e.message)
  } finally {
    c.submitting = false
    const latest=ls.runs.find(a=>a.id===c.id)
    if(latest)latest.submitting=false
    if(s.id===c.id&&$('#draft'))growDraft($('#draft'))
  }
}
async function stopAgent(c) {
  if (!c?.agentChat) return
  try {
    await rpc(hostOf(c), { type: 'stop', id: c.remote })
    await refreshOne(hostOf(c))
    toast('Запрошена остановка')
  } catch (e) {
    toast(e.message)
  }
}
window.coveWindowChanged=()=>{
 if(!android())return
 geometry()
 app.style.transform='translateZ(0)'
 requestAnimationFrame(()=>requestAnimationFrame(()=>{
    app.style.removeProperty('transform')
    geometry()
 }))
}
async function restoreMacs(){
  try{
    const hosts=await bridge({op:'hosts'})
    if(!Array.isArray(hosts)||!hosts.length)return
    for(const entry of hosts){
      if(entry.host&&Array.isArray(entry.profiles)&&!ls.peers.some(p=>p.host===entry.host))ls.peers.push(entry)
    }
    if(!s.live)return
    const saved=fromStore('recent',{})
    if(!s.assistant&&!current()&&!s.terminal&&!s.popup){
      s.hostId=ls.peers.find(p=>p.host===saved.host)?.host||ls.peers[0]?.host
      if(saved.chat&&s.hostId===saved.host)s.id=saved.chat
      draw()
    }
    await refreshAll()
    if(s.live&&!s.assistant&&!s.popup&&!s.terminal&&!current()){
       const next=ls.runs.find(t=>t.hostId===s.hostId)||ls.runs[0]
       if(next)switchChat(next.id)
       draw()
    }
  }catch{}
}
