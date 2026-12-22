# Runs a line of JavaScript in the app's page on the emulator (Android's own WebView debugging).
import sys,json,subprocess,urllib.request,sqlite3,re,time
import websocket
sh=lambda *a: subprocess.run(['adb',*a],capture_output=True,text=True).stdout
s=sys.argv[1]
ids={re.sub(r'\.\w+$','',f):i for i,f in sqlite3.connect('/tmp/jdt/data/jd.db').execute('select id,file_name from media_items')}
s=re.sub(r"PLAYID\['(.+?)'\]",lambda m:str(ids.get(m[1],0)),s)
m=re.findall(r'@(webview_devtools_remote_\d+)',sh('shell','cat','/proc/net/unix'))
if not m: print('no devtools socket'); sys.exit()
sh('forward','tcp:9333','localabstract:'+m[-1])
pages=json.load(urllib.request.urlopen('http://127.0.0.1:9333/json',timeout=10))
p=[x for x in pages if x['type']=='page'][0]
w=websocket.create_connection(p['webSocketDebuggerUrl'].replace('localhost','127.0.0.1'),timeout=15,suppress_origin=True)
w.send(json.dumps({'id':1,'method':'Runtime.evaluate','params':{'expression':s,'userGesture':True}}))
while True:
    r=json.loads(w.recv())
    if r.get('id')==1: print(p['url'],'=>',json.dumps(r['result'])[:300]); break
