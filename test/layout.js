// Run in a freshly loaded design.html via the browser test harness.
(()=>{
 const results=[], click=a=>{
   const b=[...document.querySelectorAll('button[data-a]')].find(k=>k.dataset.a===a)
   if(!b)throw Error('Missing button '+a)
   b.click()
 }
 const check=(test,name)=>results.push([test?'pass':'FAIL',name])
 const fit=(w,h)=>{s.device='auto';app.style.cssText='width:'+w+'px;height:'+h+'px';draw()}
 const overflow=(selector)=>[...document.querySelectorAll(selector)].some(e=>e.scrollWidth-e.clientWidth>2)
 const broken=()=>[...document.querySelectorAll('.icon use')].filter(k=>!document.querySelector(k.getAttribute('href'))).length
 for(const [w,h] of [[320,720],[360,780],[377,842],[430,910],[599,900],[600,900],[690,840],[788,884],[823,411],[840,970],[1024,768],[1030,780],[1194,834],[1440,920]]){
   const issues=[]
   for(const kind of ['',...Object.keys(panels)]){
     openPanel(kind);fit(w,h)
     if(overflow('.chat,.side,.pane,.scroll,.board-top,.composer,.chat-head,.panel-head,.paper,.decision-actions,.conversation')||broken())issues.push(kind||'chat')
     const l=getLayout()
     if(!l.full&&$('.chat').getBoundingClientRect().width<Math.min(300,w))issues.push('narrow')
     if(kind&&kind!=='tasks'&&!small()&&!l.full){
       click('full')
       if($('.chat')||!$('.pane'))issues.push('no full')
       click('full')
       if(!$('.chat'))issues.push('no restore')
     }
   }
   check(issues.length===0,w+' × '+h+' '+issues.join(','))
 }
 variant('studio');fit(788,884)
 const sample='Не потерять <img src=x onerror=alert()>'
 $('#draft').value=sample;$('#draft').dispatchEvent(new Event('input',{bubbles:true}))
 click('full');click('tab:results');click('file:0');click('dismiss');click('full')
 check($('#draft').value===sample&&s.tab==='results','draft while expanding and restoring')
 click('tab:steps');click('answer:2');$('#ownAnswer').value=sample;$('#ownAnswer').dispatchEvent(new Event('input',{bubbles:true}))
 click('device:phone');click('device:fold')
 check($('#ownAnswer')?.value===sample,'custom answer across fold')
 click('confirm')
 check(!document.querySelector('.done-box img')&&chats[0].answered===sample&&chats[3].answered==='','isolated answers and text escaping')
 click('variant:board');click('q:3');click('answer:1');click('confirm')
 check(chats[3].answered===chats[3].b&&chats[0].answered===sample&&s.id===3,'board to right host, both Q1')
 click('variant:board');click('chat:0');click('sim');click('sim-toggle')
 check(!!$('.sim-open'),'interactive simulator')
 click('gallery');click('pickhost:3')
 check(!$('.mini-sim')&&!!$('.empty'),'no other host fallback')
 click('close');click('model');click('agent:1');click('account:2')
 check(current().account===2&&current().agent===1,'agent and third account')
 click('variant:studio');click('device:phone');click('left');click('chat:3')
 check(s.id===3&&!s.nav&&!s.panel,'compact switch')
 click('plugins');click('panel:terminal')
 check(!!$('.term')&&!$('.chat'),'terminal occupies narrow window')
 click('close');click('voice');click('voice');click('send')
 check(s.panel==='myness','voice example opens the build')
 return results
})()
