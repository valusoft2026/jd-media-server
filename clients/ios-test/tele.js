(function(){const E=[];addEventListener('error',e=>E.push(e.message));addEventListener('unhandledrejection',e=>E.push(String(e.reason)));let last='';
for(const ev of ['touchstart','touchend','click'])addEventListener(ev,e=>E.push(ev),true);
setInterval(()=>{const e=window.EJS_emulator,m=e&&e.Module,c=document.querySelector('#game canvas'),al=m&&m.AL&&m.AL.currentCtx;let f=null;try{f=e.gameManager.getFrameNum()}catch(x){}
const s=JSON.stringify({splash:!!document.querySelector('#splash'),started:!!(e&&e.started),audio:al&&al.audioCtx&&al.audioCtx.state,frame:f,canvas:c&&[c.width,c.height,c.clientWidth,c.clientHeight],prompt:[...document.querySelectorAll('body>button,.ejs_popup_container button')].map(x=>x.innerText).filter(Boolean),pad:!!document.querySelector('.jdt'),E:E.splice(0),ua:navigator.userAgent.slice(13,45)});
if(s!==last){last=s;fetch('http://localhost:9192/st',{method:'POST',mode:'no-cors',body:s}).catch(()=>{})}},1000)})();
