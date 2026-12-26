import json,time,subprocess,re,os,signal
N=os.environ.get('JDN','old')
signal.alarm(390)
from selenium import webdriver
from selenium.webdriver.common.actions.action_builder import ActionBuilder
from selenium.webdriver.common.actions.pointer_input import PointerInput
from selenium.webdriver.common.actions import interaction
from selenium.webdriver.safari.options import Options
O='/tmp/out/';B='http://localhost:8484'
l=json.loads(subprocess.check_output(['xcrun','simctl','list','devices','available','-j']))['devices']
d=[(k,x) for k,v in l.items() for x in v if 'iPad' in x['name'] and 'iOS' in k];rt,dev=sorted(d,key=lambda t:t[0])[-1];print(rt,dev['name'])
subprocess.run(['xcrun','simctl','boot',dev['udid']]);subprocess.run(['xcrun','simctl','bootstatus',dev['udid'],'-b'],stdout=subprocess.DEVNULL);print('booted',time.ctime());time.sleep(15)
o=Options();o.set_capability('platformName','iOS');o.set_capability('safari:useSimulator',True);o.set_capability('safari:deviceUDID',dev['udid'])
for i in range(3):
    try: b=webdriver.Safari(options=o);break
    except Exception as e: print('driver',str(e)[:300]);time.sleep(20)
print('driver up',time.ctime());b.set_script_timeout(60)
def shot(n): b.save_screenshot(O+N+n+'.png')
def tap(x,y,hold=.08):
    a=ActionBuilder(b,mouse=PointerInput(interaction.POINTER_TOUCH,'f'));p=a.pointer_action;p.move_to_location(int(x),int(y));p.pointer_down();p.pause(hold);p.pointer_up();a.perform()
ST="""const e=window.EJS_emulator,m=e&&e.Module,c=document.querySelector('#game canvas'),al=m&&m.AL&&m.AL.currentCtx;return JSON.stringify({splash:!!document.querySelector('#splash'),msg:document.querySelector('#spMsg')&&document.querySelector('#spMsg').textContent,started:!!(e&&e.started),audio:al&&al.audioCtx&&al.audioCtx.state,sources:al&&al.sources&&al.sources.length,frames:e&&e.gameManager&&e.gameManager.getFrameNum?e.gameManager.getFrameNum():null,canvas:c&&[c.width,c.height,c.clientWidth,c.clientHeight],prompt:[...document.querySelectorAll('body>button,.ejs_popup_container button')].filter(x=>x.offsetParent!==null||getComputedStyle(x).position=='fixed').map(x=>x.innerText),touch:!!document.querySelector('.jdt'),errs:window.__e||[],ua:navigator.userAgent.slice(0,60),legacy:localStorage.getItem('jd.legacyGL')})"""
def st(n): print(n,b.execute_script(ST),flush=True);shot(n)
b.get(B+'/login');time.sleep(3)
print(b.execute_async_script("const d=arguments[0];fetch('/api/core/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'admin'})}).then(r=>d(r.status),e=>d(String(e)))"))
print(b.execute_async_script("const d=arguments[0];fetch('/play/1').then(r=>r.text()).then(t=>d(t.slice(t.indexOf('window.JD'),t.indexOf('window.JD')+500)))"))
b.get(B+'/play/1');time.sleep(15);st('1-opened');time.sleep(10);st('2-wait')
s=b.execute_script('return [innerWidth,innerHeight]')
tap(s[0]/2,s[1]*.3);time.sleep(4);st('3-tapped');tap(s[0]/2,s[1]*.3);time.sleep(4);st('4-tapped again')
r=b.execute_script("const e=[...document.querySelectorAll('.jdt [data-i]')].find(x=>/start/i.test(x.innerText));if(!e)return null;const q=e.getBoundingClientRect();return [q.x+q.width/2,q.y+q.height/2]")
print('start at',r)
if r: tap(*r,.15);time.sleep(3);st('5-start pressed');tap(*r,.15);time.sleep(3);st('6-start again')
b.quit()
