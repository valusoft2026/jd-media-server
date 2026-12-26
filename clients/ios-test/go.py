import sys
p=sys.argv[1]
open(p,'w').write("""<!doctype html><meta name=viewport content="width=device-width"><body style="margin:0"><script>fetch('/api/core/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'admin'})}).then(()=>{const a=document.createElement('a');a.href='/play/'+location.search.slice(3);a.textContent='PLAY';a.style.cssText='position:fixed;inset:0;font-size:90px;background:#6cf;display:grid;place-items:center';document.body.append(a)})</script>""")
