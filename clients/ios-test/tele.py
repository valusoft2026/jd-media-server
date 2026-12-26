import http.server,subprocess,sys,urllib.parse,time
dev,name=sys.argv[1],sys.argv[2];t0=time.time()
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(s): s.go('')
    def do_POST(s): s.go(s.rfile.read(int(s.headers.get('Content-Length') or 0)).decode())
    def go(s,b):
        s.send_response(200);s.send_header('Access-Control-Allow-Origin','*');s.send_header('Cross-Origin-Resource-Policy','cross-origin');s.end_headers()
        k=urllib.parse.unquote(s.path);print(round(time.time()-t0,1),k,b,flush=True)
        if k.startswith('/say'): subprocess.run(['xcrun','simctl','io',dev,'screenshot',f'/tmp/out/{name}-{len(open("/tmp/out/n").read()) if 0 else int(time.time()-t0):03d}-{k[5:]}.png'],capture_output=True)
    def log_message(s,*a): pass
http.server.ThreadingHTTPServer(('',9192),H).serve_forever()
