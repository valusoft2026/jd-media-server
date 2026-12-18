#!/usr/bin/env python3
"""JD's private game broker for the modern-console containers (Xbox 360 = Xenia, PS3 = RPCS3) (port 8000, JD's Docker network only).
Same API JD uses for the PS2 container: GET /health, GET /status, POST /launch {rom_path}, DELETE /launch.
Every call needs the X-Broker-Secret header. Games must be inside ROM_ROOT (read-only games folder)."""
import hmac, json, os, signal, subprocess, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SECRET = os.environ.get('BROKER_SECRET', '')
ROOT = os.path.realpath(os.environ.get('ROM_ROOT', '/games'))
UID = int(os.environ.get('PUID', '1000')); GID = int(os.environ.get('PGID', '1000'))
EMU = os.environ.get('JD_EMU', 'xenia')
FIRMWARE = os.environ.get('PS3_FIRMWARE', '')   # games/_JD/bios/PS3UPDAT.PUP — Sony's free system software
state = {'proc': None, 'rom': None, 'started': 0}
DRI = [os.path.join('/dev/dri', n) for n in (os.listdir('/dev/dri') if os.path.isdir('/dev/dri') else [])]

def command(real):
    if EMU == 'rpcs3':
        # a disc folder (…/PS3_GAME/USRDIR/EBOOT.BIN) or an .iso / .pkg-installed EBOOT
        if os.path.isdir(real):
            for c in ('PS3_GAME/USRDIR/EBOOT.BIN', 'USRDIR/EBOOT.BIN'):
                if os.path.exists(os.path.join(real, c)): real = os.path.join(real, c); break
        return ['/usr/local/bin/emu', '--no-gui', '--fullscreen', real]
    return ['/usr/local/bin/emu', '--fullscreen=true', real]

def ps3_firmware_ready():
    return os.path.isdir('/config/.config/rpcs3/dev_flash/sys/external') or os.path.isdir('/config/.config/rpcs3/dev_flash/vsh')

def player_groups():
    g = set()
    try: g.update(os.getgrouplist('abc', GID))
    except Exception: g.add(GID)
    for p in DRI:
        try: g.add(os.stat(p).st_gid)          # the groups that may use the graphics card
        except Exception: pass
    return sorted(g)

def session_env():
    """The streaming desktop's environment (display, audio, Selkies' virtual controllers) from a process of its user."""
    best = None
    for pid in filter(str.isdigit, os.listdir('/proc')):
        try:
            if os.stat(f'/proc/{pid}').st_uid != UID: continue
            raw = open(f'/proc/{pid}/environ', 'rb').read().split(b'\0')
            env = dict(x.decode(errors='ignore').split('=', 1) for x in raw if b'=' in x)
            if 'DISPLAY' in env or 'WAYLAND_DISPLAY' in env:
                comm = open(f'/proc/{pid}/comm').read().strip()
                score = 2 if comm in ('openbox', 'labwc', 'xfwm4') else 1
                if not best or score > best[0]: best = (score, env)
        except Exception: pass
    env = best[1] if best else {'DISPLAY': ':1'}
    xa = xauthority(env)
    if xa: env['XAUTHORITY'] = xa
    for k, v in os.environ.items():
        if k.startswith(('MESA_', 'RADV_', 'VK_', 'XENIA_')): env[k] = v
    # Selkies' controller hook, exactly as the PS2 container runs it: the hook finds the browser pads' sockets in XDG_RUNTIME_DIR
    pre = [l for l in ('/usr/lib/selkies_input_interposer.so', '/opt/lib/libudev.so.1.0.0-fake') if os.path.exists(l)]
    if pre: env['LD_PRELOAD'] = ':'.join(pre)
    if os.path.exists('/config/.XDG/selkies_js0.sock'): env['XDG_RUNTIME_DIR'] = '/config/.XDG'
    env.update(HOME='/config', USER='abc')
    return env

fw = {'thread': None}
def install_firmware(log):
    """One-time: RPCS3 installs Sony's PS3 system software in the background (takes a minute or two)."""
    if fw['thread'] and fw['thread'].is_alive(): return
    def run():
        print('[broker] installing the PS3 system software', flush=True)
        subprocess.run(['/usr/local/bin/emu', '--installfw', FIRMWARE], cwd='/config', env=session_env(),
                       preexec_fn=lambda: (os.setgroups(player_groups()), os.setgid(GID), os.setuid(UID)), stdout=log, stderr=subprocess.STDOUT, timeout=900)
        print('[broker] PS3 system software ' + ('installed' if ps3_firmware_ready() else 'did NOT install — see rpcs3-last.log'), flush=True)
    fw['thread'] = threading.Thread(target=run, daemon=True); fw['thread'].start()

def xauthority(env):
    """The X display's login cookie, so the emulator may draw on the stream's screen (copied where the player user can read it)."""
    cands = []
    if env.get('XAUTHORITY'): cands.append(env['XAUTHORITY'])
    for pid in filter(str.isdigit, os.listdir('/proc')):
        try:
            args = open(f'/proc/{pid}/cmdline', 'rb').read().split(b'\0')
            if b'-auth' in args: cands.append(args[args.index(b'-auth') + 1].decode())
            for x in open(f'/proc/{pid}/environ', 'rb').read().split(b'\0'):
                if x.startswith(b'XAUTHORITY='): cands.append(x.split(b'=', 1)[1].decode())
        except Exception: pass
    cands += ['/config/.Xauthority', '/root/.Xauthority', '/tmp/.Xauthority']
    for c in cands:
        if c and os.path.isfile(c) and os.path.getsize(c) > 0:
            dst = '/config/.jd-xauth'
            try:
                if c != dst:
                    with open(c, 'rb') as f, open(dst, 'wb') as g: g.write(f.read())
                    os.chown(dst, UID, GID); os.chmod(dst, 0o600)
                return dst
            except Exception: return c
    return None

def stop():
    p = state['proc']
    if p and p.poll() is None:
        try: os.killpg(p.pid, signal.SIGTERM)
        except Exception: pass
        for _ in range(30):
            if p.poll() is not None: break
            time.sleep(0.1)
        if p.poll() is None:
            try: os.killpg(p.pid, signal.SIGKILL)
            except Exception: pass
    # also sweep any stray emulator left over (e.g. one opened by hand), and RPCS3's single-instance lock
    subprocess.run(['pkill', '-KILL', '-f', '/opt/emu'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(0.5)
    try: os.remove('/config/.cache/rpcs3/RPCS3.buf')
    except Exception: pass
    state.update(proc=None, rom=None, started=0)

PAD_KEYS = [('Left Stick Left','LS X-'),('Left Stick Down','LS Y-'),('Left Stick Right','LS X+'),('Left Stick Up','LS Y+'),
            ('Right Stick Left','RS X-'),('Right Stick Down','RS Y-'),('Right Stick Right','RS X+'),('Right Stick Up','RS Y+'),
            ('Start','Start'),('Select','Back'),('PS Button','Guide'),('Square','West'),('Cross','South'),('Circle','East'),('Triangle','North'),
            ('Left','Left'),('Down','Down'),('Right','Right'),('Up','Up'),('R1','RB'),('R2','RT'),('R3','RS'),('L1','LB'),('L2','LT'),('L3','LS')]

def pad_config():
    """Players 1-4 = the stream's four virtual pads (SDL sees Selkies' pads as Xbox 360 controllers), so any browser controller works."""
    path = '/config/.config/rpcs3/input_configs/global/Default.yml'
    try:
        if 'Xbox 360 Controller 1' in open(path).read(): return
    except Exception: pass
    out = []
    for n in range(1, 8):
        out.append(f'Player {n} Input:')
        if n <= 4:
            out += ['  Handler: SDL', f'  Device: Xbox 360 Controller {n}', '  Config:'] + [f'    {k}: {v}' for k, v in PAD_KEYS]
        else:
            out += ['  Handler: "Null"', '  Device: "Null"']
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'w').write('\n'.join(out) + '\n')
    try: os.chown(path, UID, GID)
    except Exception: pass
    print('[broker] wrote PS3 controller setup (4 stream pads)', flush=True)

def launch(rom):
    real = os.path.realpath(rom)
    if not (real.startswith(ROOT + os.sep) and os.path.exists(real)): raise ValueError('That game isn\'t in the games folder')
    stop()
    def drop():
        # keep the player user's extra groups (video/render): without them the Radeon is invisible and Vulkan falls back to the CPU
        os.setsid(); os.setgroups(player_groups()); os.setgid(GID); os.setuid(UID)
    log = open(f'/config/{EMU}-last.log', 'ab')
    if EMU == 'rpcs3' and not ps3_firmware_ready():
        if not (FIRMWARE and os.path.exists(FIRMWARE)): raise ValueError('Add the PS3 system software (PS3UPDAT.PUP) to the BIOS folder first')
        # first time: run RPCS3's installer on the stream's screen, so its questions/"OK" can be clicked in JD
        stop()
        state.update(proc=subprocess.Popen(['/usr/local/bin/emu', '--installfw', FIRMWARE], cwd='/config', env=session_env(),
                     preexec_fn=lambda: (os.setsid(), os.setgroups(player_groups()), os.setgid(GID), os.setuid(UID)), stdout=log, stderr=subprocess.STDOUT),
                     rom='PS3 system software (first time)', started=time.time())
        print('[broker] installing the PS3 system software on the stream screen', flush=True)
        return
    if EMU == 'rpcs3': pad_config()
    args = command(real)
    state.update(proc=subprocess.Popen(args, cwd='/config', env=session_env(), preexec_fn=drop, stdout=log, stderr=subprocess.STDOUT), rom=real, started=time.time())
    print(f'[broker] started {os.path.basename(real)}', flush=True)

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, obj):
        b = json.dumps(obj).encode(); self.send_response(code)
        self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def ok(self):
        if SECRET and hmac.compare_digest(self.headers.get('X-Broker-Secret', ''), SECRET): return True
        self.send(403, {'error': 'forbidden'}); return False
    def do_GET(self):
        if not self.ok(): return
        p = state['proc']; active = bool(p and p.poll() is None)
        if self.path.startswith('/health'): return self.send(200, {'ok': True, 'emulator': EMU, 'firmware': ps3_firmware_ready() if EMU == 'rpcs3' else None, 'installing': bool(fw['thread'] and fw['thread'].is_alive())})
        if self.path.startswith('/status'): return self.send(200, {'active': active, 'rom_name': os.path.basename(state['rom']) if active and state['rom'] else None, 'exit_code': None if active or not p else p.returncode})
        self.send(404, {'error': 'not found'})
    def do_POST(self):
        if not self.ok(): return
        if not self.path.startswith('/launch'): return self.send(404, {'error': 'not found'})
        try:
            n = int(self.headers.get('Content-Length', '0') or 0); body = json.loads(self.rfile.read(n) or b'{}')
            launch(str(body.get('rom_path', ''))); self.send(200, {'ok': True})
        except Exception as e: self.send(400, {'error': str(e)})
    def do_DELETE(self):
        if not self.ok(): return
        stop(); self.send(200, {'ok': True})

if __name__ == '__main__':
    if not SECRET: print('[broker] BROKER_SECRET is not set — refusing every call', flush=True)
    ThreadingHTTPServer(('0.0.0.0', 8000), H).serve_forever()
