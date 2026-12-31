#!/usr/bin/env python3
"""JD's private game broker for the modern-console containers (GameCube/Wii = Dolphin, Xbox 360 = Xenia, PS3 = RPCS3) (port 8000, JD's Docker network only).
Same API JD uses for the PS2 container: GET /health, GET /status, POST /launch {rom_path}, DELETE /launch.
Every call needs the X-Broker-Secret header. Games must be inside ROM_ROOT (read-only games folder)."""
import hmac, json, os, re, signal, subprocess, threading, time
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
    if EMU == 'dolphin':
        # its own settings folder, straight into the game, no Dolphin windows; closes when the game stops
        return ['/usr/local/bin/emu', '--user=' + DOLPHIN, '--batch', '--exec=' + real]
    return ['/usr/local/bin/emu', '--fullscreen=true', real]

DOLPHIN = os.environ.get('DOLPHIN_USER', '/config/jd-dolphin')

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
    if EMU == 'dolphin': env['DBUS_SESSION_BUS_ADDRESS'] = 'disabled:'     # its window can wait forever on a message bus that doesn't answer, and it needs nothing from it
    env.setdefault('LANG', 'C.UTF-8')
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
    subprocess.run(['pkill', '-KILL', '-f', 'dolphin-emu' if EMU == 'dolphin' else '/opt/emu'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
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

def put(path, text):
    """A settings file the player user owns (and every new folder above it)."""
    made, d = [], os.path.dirname(path)
    while not os.path.isdir(d): made.append(d); d = os.path.dirname(d)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w') as f: f.write(text)
    for p in made + [path]:
        try: os.chown(p, UID, GID)
        except Exception: pass

# ---- Dolphin: GameCube and Wii ----
def either(n, sdl, ev):
    """The stream's pad n, by whichever of the two ways Linux programs see it"""
    return f'`SDL/{n}/Xbox 360 Controller:{sdl}` | `evdev/{n}/Microsoft X-Box 360 pad:{ev}`'
PAD = {'A': ('Button S', 'SOUTH'), 'B': ('Button E', 'EAST'), 'X': ('Button W', 'WEST'), 'Y': ('Button N', 'NORTH'), 'LB': ('Shoulder L', 'TL'), 'RB': ('Shoulder R', 'TR'),
       'LT': ('Trigger L', 'Full Axis 2+'), 'RT': ('Trigger R', 'Full Axis 5+'), 'Start': ('Start', 'START'), 'Back': ('Back', 'SELECT'), 'Guide': ('Guide', 'MODE'),
       'Up': ('Pad N', 'Axis 7-'), 'Down': ('Pad S', 'Axis 7+'), 'Left': ('Pad W', 'Axis 6-'), 'Right': ('Pad E', 'Axis 6+'),
       'LU': ('Left Y+', 'Axis 1-'), 'LD': ('Left Y-', 'Axis 1+'), 'LL': ('Left X-', 'Axis 0-'), 'LR': ('Left X+', 'Axis 0+'),
       'RU': ('Right Y+', 'Axis 4-'), 'RD': ('Right Y-', 'Axis 4+'), 'RL': ('Right X-', 'Axis 3-'), 'RR': ('Right X+', 'Axis 3+')}
def binds(n, m): return ''.join(f'{k} = {" | ".join(either(n, *PAD[b]) for b in v.split())}\n' for k, v in m.items())
STICK = lambda name, s: {f'{name}/Up': s + 'U', f'{name}/Down': s + 'D', f'{name}/Left': s + 'L', f'{name}/Right': s + 'R'}
DPAD = {'D-Pad/Up': 'Up', 'D-Pad/Down': 'Down', 'D-Pad/Left': 'Left', 'D-Pad/Right': 'Right'}
# the buttons sit where a GameCube player's fingers expect them: big A at the bottom, B left, X right, Y top
GC_PAD = {'Buttons/A': 'A', 'Buttons/B': 'X', 'Buttons/X': 'B', 'Buttons/Y': 'Y', 'Buttons/Z': 'RB', 'Buttons/Start': 'Start', **STICK('Main Stick', 'L'), **STICK('C-Stick', 'R'),
          'Triggers/L': 'LT', 'Triggers/R': 'RT', 'Triggers/L-Analog': 'LT', 'Triggers/R-Analog': 'RT', **DPAD}
# a Wii Remote with Nunchuk: right stick points, RB shakes the remote, LB shakes the Nunchuk
WII_PAD = {'Buttons/A': 'A', 'Buttons/B': 'B RT', 'Buttons/1': 'X', 'Buttons/2': 'Y', 'Buttons/-': 'Back', 'Buttons/+': 'Start', 'Buttons/Home': 'Guide', **DPAD, **STICK('IR', 'R'),
           'Shake/X': 'RB', 'Shake/Y': 'RB', 'Shake/Z': 'RB', 'Nunchuk/Buttons/C': 'LB', 'Nunchuk/Buttons/Z': 'LT', **STICK('Nunchuk/Stick', 'L'),
           'Nunchuk/Shake/X': 'LB', 'Nunchuk/Shake/Y': 'LB', 'Nunchuk/Shake/Z': 'LB'}

def dolphin_setup(system):
    wii = system == 'wii'
    # GameCube games get GameCube pads, Wii games get Wii Remotes: never both, or one button press would count twice
    put(f'{DOLPHIN}/Config/Dolphin.ini', '\n'.join([
        '[General]', 'UseGameCovers = False', '[Interface]', 'ConfirmStop = False', 'UsePanicHandlers = False', 'OnScreenDisplayMessages = False', 'CursorVisibility = 0', 'SkipNKitWarning = True',
        '[Display]', 'Fullscreen = True', 'RenderToMain = False', '[Core]', 'EnableCheats = True', 'GFXBackend = Vulkan',
        *[f'SIDevice{n} = {0 if wii else 6}' for n in range(4)], 'WiimoteContinuousScanning = False',
        '[Input]', 'BackgroundInput = True', '[AutoUpdate]', 'UpdateTrack = ', '[Analytics]', 'PermissionAsked = True', 'Enabled = False', '']))
    put(f'{DOLPHIN}/Config/GFX.ini', f'[Settings]\nInternalResolution = {os.environ.get("DOLPHIN_SCALE", "3")}\nShaderCompilationMode = 2\nWaitForShadersBeforeStarting = False\nBackendMultithreading = True\n')
    put(f'{DOLPHIN}/Config/Hotkeys.ini', '[Hotkeys]\nDevice = None\n')          # none of Dolphin's own shortcuts: Esc would end the game, and Esc is JD's menu
    put(f'{DOLPHIN}/Config/GCPadNew.ini', ''.join(f'[GCPad{n + 1}]\nDevice = SDL/{n}/Xbox 360 Controller\n' + binds(n, GC_PAD) + 'Main Stick/Dead Zone = 12\nC-Stick/Dead Zone = 12\n' for n in range(4)))
    put(f'{DOLPHIN}/Config/WiimoteNew.ini', ''.join(f'[Wiimote{n + 1}]\nSource = {1 if wii else 0}\nDevice = SDL/{n}/Xbox 360 Controller\nExtension = Nunchuk\n' + binds(n, WII_PAD) + 'Nunchuk/Stick/Dead Zone = 12\n' for n in range(4)))

# ---- cheats, already written by JD in the form each emulator reads ----
def apply_cheats(c):
    c = c if isinstance(c, dict) else {}
    if EMU == 'dolphin':
        gid = str(c.get('id') or '')
        if re.fullmatch(r'[A-Z0-9]{6}', gid): put(f'{DOLPHIN}/GameSettings/{gid}.ini', str(c.get('ini') or ''))
    elif EMU == 'xenia':
        with open('/usr/local/bin/emu') as f: m = re.search(r'exec "([^"]+)"', f.read())
        for root in {os.path.dirname(m.group(1)) if m else '', '/config/.local/share/Xenia'} - {''}:
            for name, text in (c.get('files') or {}).items():
                if re.fullmatch(r'[0-9A-Fa-f]{8}[^/\0]*\.patch\.toml', name): put(f'{root}/patches/{name}', str(text))
    elif EMU == 'rpcs3' and c.get('patches'):
        base = '/config/.config/rpcs3'
        put(f'{base}/patches/imported_patch.yml', str(c['patches'])); put(f'{base}/patch_config.yml', str(c.get('config') or '{}\n'))

def launch(rom, system='', cheats=None):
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
    if EMU == 'dolphin': dolphin_setup(system)
    try: apply_cheats(cheats)
    except Exception as e: print(f'[broker] cheats not applied: {e}', flush=True)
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
        if self.path.startswith('/health'): return self.send(200, {'ok': True, 'cheats': True, 'emulator': EMU, 'firmware': ps3_firmware_ready() if EMU == 'rpcs3' else None, 'installing': bool(fw['thread'] and fw['thread'].is_alive())})
        if self.path.startswith('/status'): return self.send(200, {'active': active, 'rom_name': os.path.basename(state['rom']) if active and state['rom'] else None, 'exit_code': None if active or not p else p.returncode})
        self.send(404, {'error': 'not found'})
    def do_POST(self):
        if not self.ok(): return
        if not self.path.startswith('/launch'): return self.send(404, {'error': 'not found'})
        try:
            n = int(self.headers.get('Content-Length', '0') or 0); body = json.loads(self.rfile.read(n) or b'{}')
            launch(str(body.get('rom_path', '')), str(body.get('system', '')), body.get('cheats')); self.send(200, {'ok': True})
        except Exception as e: self.send(400, {'error': str(e)})
    def do_DELETE(self):
        if not self.ok(): return
        stop(); self.send(200, {'ok': True})

if __name__ == '__main__':
    if not SECRET: print('[broker] BROKER_SECRET is not set — refusing every call', flush=True)
    ThreadingHTTPServer(('0.0.0.0', 8000), H).serve_forever()
