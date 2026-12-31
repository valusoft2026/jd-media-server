// Every console JD knows about, oldest first.
// mode "browser" = plays in any browser via EmulatorJS (offline cores in the image)
// mode "native"  = indexed now, launched by the JD Player connector app (later build)
// ejs   = EmulatorJS system id   core = preferred core
// ext   = extensions that are unique to this system
// discs = system uses disc images (cue/bin/chd/iso/pbp) detected by header or folder
// hints = folder names that mean this system (lower case)
// bios  = [{ file, required }] looked up in data/bios
// thumbs = libretro thumbnail library name (artwork download)

const S = (o) => o;

const SYSTEMS = [
  S({ id: 'atari2600', name: 'Atari 2600', maker: 'Atari', year: 1977, color: '#B45309', mode: 'browser', ejs: 'atari2600', core: 'stella2014', ext: ['a26'], hints: ['atari2600', 'atari 2600', '2600', 'vcs'], thumbs: 'Atari - 2600' }),
  S({ id: 'atari5200', name: 'Atari 5200', maker: 'Atari', year: 1982, color: '#92400E', mode: 'browser', ejs: 'atari5200', core: 'a5200', ext: ['a52'], hints: ['atari5200', 'atari 5200', '5200'], bios: [{ file: '5200.rom', required: true }], thumbs: 'Atari - 5200' }),
  S({ id: 'coleco', name: 'ColecoVision', maker: 'Coleco', year: 1982, color: '#334155', mode: 'browser', ejs: 'coleco', core: 'gearcoleco', ext: ['col'], hints: ['coleco', 'colecovision'], thumbs: 'Coleco - ColecoVision' }),
  S({ id: 'nes', name: 'Nintendo NES', maker: 'Nintendo', year: 1985, color: '#DC2626', mode: 'browser', ejs: 'nes', core: 'fceumm', ext: ['nes', 'unf', 'unif'], hints: ['nes', 'famicom', 'nintendo entertainment system', 'nintendo - nintendo entertainment system'], thumbs: 'Nintendo - Nintendo Entertainment System' }),
  S({ id: 'fds', name: 'Famicom Disk System', maker: 'Nintendo', year: 1986, color: '#B91C1C', mode: 'browser', ejs: 'nes', core: 'fceumm', ext: ['fds'], hints: ['fds', 'famicom disk system'], bios: [{ file: 'disksys.rom', required: true }], thumbs: 'Nintendo - Family Computer Disk System' }),
  S({ id: 'segaMS', name: 'Sega Master System', maker: 'Sega', year: 1986, color: '#1D4ED8', mode: 'browser', ejs: 'segaMS', core: 'smsplus', ext: ['sms'], hints: ['mastersystem', 'master system', 'sms', 'sega master system'], thumbs: 'Sega - Master System - Mark III' }),
  S({ id: 'atari7800', name: 'Atari 7800', maker: 'Atari', year: 1986, color: '#A16207', mode: 'browser', ejs: 'atari7800', core: 'prosystem', ext: ['a78'], hints: ['atari7800', 'atari 7800', '7800'], thumbs: 'Atari - 7800' }),
  S({ id: 'pce', name: 'TurboGrafx-16', maker: 'NEC', year: 1989, color: '#EA580C', mode: 'browser', ejs: 'pce', core: 'mednafen_pce', ext: ['pce', 'sgx'], hints: ['pce', 'pcengine', 'pc engine', 'tg16', 'turbografx', 'turbografx-16', 'turbografx16'], thumbs: 'NEC - PC Engine - TurboGrafx 16' }),
  S({ id: 'segaMD', name: 'Sega Genesis', maker: 'Sega', year: 1989, color: '#1E3A8A', mode: 'browser', ejs: 'segaMD', core: 'genesis_plus_gx', ext: ['md', 'gen', 'smd'], hints: ['genesis', 'megadrive', 'mega drive', 'md', 'sega genesis'], thumbs: 'Sega - Mega Drive - Genesis' }),
  S({ id: 'gb', name: 'Game Boy', maker: 'Nintendo', year: 1989, color: '#4D7C0F', mode: 'browser', ejs: 'gb', core: 'gambatte', ext: ['gb'], hints: ['gb', 'gameboy', 'game boy'], thumbs: 'Nintendo - Game Boy' }),
  S({ id: 'lynx', name: 'Atari Lynx', maker: 'Atari', year: 1989, color: '#CA8A04', mode: 'browser', ejs: 'lynx', core: 'handy', ext: ['lnx'], hints: ['lynx', 'atari lynx'], bios: [{ file: 'lynxboot.img', required: true }], thumbs: 'Atari - Lynx' }),
  S({ id: 'segaGG', name: 'Sega Game Gear', maker: 'Sega', year: 1990, color: '#0F172A', mode: 'browser', ejs: 'segaGG', core: 'genesis_plus_gx', ext: ['gg'], hints: ['gamegear', 'game gear', 'gg'], thumbs: 'Sega - Game Gear' }),
  S({ id: 'snes', name: 'Super Nintendo', maker: 'Nintendo', year: 1991, color: '#6D28D9', mode: 'browser', ejs: 'snes', core: 'snes9x', ext: ['sfc', 'smc', 'fig', 'swc'], hints: ['snes', 'super nintendo', 'super famicom', 'sfc', 'nintendo - super nintendo entertainment system'], thumbs: 'Nintendo - Super Nintendo Entertainment System' }),
  S({ id: 'segaCD', name: 'Sega CD', maker: 'Sega', year: 1992, color: '#1E40AF', mode: 'browser', ejs: 'segaCD', core: 'genesis_plus_gx', ext: [], discs: true, hints: ['segacd', 'sega cd', 'megacd', 'mega cd', 'mega-cd'], bios: [{ file: 'bios_CD_U.bin', required: true }], thumbs: 'Sega - Mega-CD - Sega CD' }),
  S({ id: '3do', name: '3DO', maker: 'Panasonic', year: 1993, color: '#475569', mode: 'browser', ejs: '3do', core: 'opera', ext: [], discs: true, hints: ['3do'], bios: [{ file: 'panafz10.bin', required: true }], thumbs: 'The 3DO Company - 3DO' }),
  S({ id: 'jaguar', name: 'Atari Jaguar', maker: 'Atari', year: 1993, color: '#7F1D1D', mode: 'browser', ejs: 'jaguar', core: 'virtualjaguar', ext: ['j64', 'jag'], hints: ['jaguar', 'atari jaguar'], thumbs: 'Atari - Jaguar' }),
  S({ id: 'sega32x', name: 'Sega 32X', maker: 'Sega', year: 1994, color: '#991B1B', mode: 'browser', ejs: 'sega32x', core: 'picodrive', ext: ['32x'], hints: ['32x', 'sega32x', 'sega 32x'], thumbs: 'Sega - 32X' }),
  S({ id: 'segaSaturn', name: 'Sega Saturn', maker: 'Sega', year: 1994, color: '#374151', mode: 'browser', ejs: 'segaSaturn', core: 'yabause', ext: [], discs: true, hints: ['saturn', 'sega saturn'], bios: [{ file: 'saturn_bios.bin', required: false }], thumbs: 'Sega - Saturn' }),
  S({ id: 'psx', name: 'PlayStation', maker: 'Sony', year: 1994, color: '#334155', mode: 'browser', ejs: 'psx', core: 'pcsx_rearmed', ext: ['pbp'], discs: true, hints: ['psx', 'ps1', 'playstation', 'playstation 1', 'sony playstation'], bios: [{ file: 'scph5501.bin', required: false }, { file: 'scph1001.bin', required: false }, { file: 'scph7001.bin', required: false }], thumbs: 'Sony - PlayStation' }),
  S({ id: 'pcfx', name: 'PC-FX', maker: 'NEC', year: 1994, color: '#9A3412', mode: 'browser', ejs: 'pcfx', core: 'mednafen_pcfx', ext: [], discs: true, hints: ['pcfx', 'pc-fx'], bios: [{ file: 'pcfx.rom', required: true }], thumbs: 'NEC - PC-FX' }),
  S({ id: 'vb', name: 'Virtual Boy', maker: 'Nintendo', year: 1995, color: '#991B1B', mode: 'browser', ejs: 'vb', core: 'beetle_vb', ext: ['vb', 'vboy'], hints: ['virtualboy', 'virtual boy', 'vb'], thumbs: 'Nintendo - Virtual Boy' }),
  S({ id: 'n64', name: 'Nintendo 64', maker: 'Nintendo', year: 1996, color: '#047857', mode: 'browser', ejs: 'n64', core: 'mupen64plus_next', ext: ['n64', 'z64', 'v64'], hints: ['n64', 'nintendo 64', 'nintendo64'], thumbs: 'Nintendo - Nintendo 64' }),
  S({ id: 'gbc', name: 'Game Boy Color', maker: 'Nintendo', year: 1998, color: '#7C3AED', mode: 'browser', ejs: 'gb', core: 'gambatte', ext: ['gbc'], hints: ['gbc', 'gameboy color', 'game boy color'], thumbs: 'Nintendo - Game Boy Color' }),
  S({ id: 'ngp', name: 'Neo Geo Pocket', maker: 'SNK', year: 1998, color: '#0E7490', mode: 'browser', ejs: 'ngp', core: 'mednafen_ngp', ext: ['ngp', 'ngc'], hints: ['ngp', 'ngpc', 'neo geo pocket', 'neogeo pocket'], thumbs: 'SNK - Neo Geo Pocket Color' }),
  S({ id: 'dc', name: 'Dreamcast', maker: 'Sega', year: 1999, color: '#EA580C', mode: 'native', native: 'Flycast', ext: ['cdi', 'gdi'], discs: true, hints: ['dreamcast', 'dc'], thumbs: 'Sega - Dreamcast' }),
  S({ id: 'ws', name: 'WonderSwan', maker: 'Bandai', year: 1999, color: '#0369A1', mode: 'browser', ejs: 'ws', core: 'mednafen_wswan', ext: ['ws', 'wsc'], hints: ['wonderswan', 'ws', 'wsc'], thumbs: 'Bandai - WonderSwan Color' }),
  S({ id: 'ps2', name: 'PlayStation 2', maker: 'Sony', year: 2000, color: '#1E3A8A', mode: 'native', native: 'PCSX2', ext: [], discs: true, hints: ['ps2', 'playstation 2', 'playstation2'], thumbs: 'Sony - PlayStation 2' }),
  S({ id: 'xbox', name: 'Xbox', maker: 'Microsoft', year: 2001, color: '#16A34A', mode: 'native', native: 'xemu', ext: ['xiso'], discs: true, hints: ['xbox', 'original xbox', 'xbox original'], thumbs: 'Microsoft - Xbox' }),
  S({ id: 'gba', name: 'Game Boy Advance', maker: 'Nintendo', year: 2001, color: '#4338CA', mode: 'browser', ejs: 'gba', core: 'mgba', ext: ['gba'], hints: ['gba', 'gameboy advance', 'game boy advance'], thumbs: 'Nintendo - Game Boy Advance' }),
  S({ id: 'gc', name: 'GameCube', maker: 'Nintendo', year: 2001, color: '#5B21B6', mode: 'native', native: 'Dolphin', ext: ['gcm', 'gcz', 'rvz'], discs: true, hints: ['gamecube', 'gc', 'ngc'], thumbs: 'Nintendo - GameCube' }),
  S({ id: 'nds', name: 'Nintendo DS', maker: 'Nintendo', year: 2004, color: '#64748B', mode: 'browser', ejs: 'nds', core: 'melonds', ext: ['nds'], hints: ['nds', 'ds', 'nintendo ds'], thumbs: 'Nintendo - Nintendo DS' }),
  S({ id: 'psp', name: 'PSP', maker: 'Sony', year: 2004, color: '#111827', mode: 'browser', ejs: 'psp', core: 'ppsspp', ext: ['cso'], discs: true, hints: ['psp', 'playstation portable'], thumbs: 'Sony - PlayStation Portable', threads: true }),
  S({ id: 'x360', name: 'Xbox 360', maker: 'Microsoft', year: 2005, color: '#65A30D', mode: 'native', native: 'Xenia (needs a strong PC)', ext: ['xex', 'zar'], discs: true, hints: ['xbox360', 'xbox 360', 'x360', '360'], thumbs: 'Microsoft - Xbox 360' }),
  S({ id: 'wii', name: 'Wii', maker: 'Nintendo', year: 2006, color: '#0EA5E9', mode: 'native', native: 'Dolphin', ext: ['wbfs', 'wad', 'ciso'], discs: true, hints: ['wii'], thumbs: 'Nintendo - Wii' }),
  S({ id: 'ps3', name: 'PlayStation 3', maker: 'Sony', year: 2006, color: '#18181B', mode: 'native', native: 'RPCS3 (needs a strong PC)', ext: [], discs: true, bios: [{ file: 'PS3UPDAT.PUP', required: true, note: 'PS3 system software — free from playstation.com' }], hints: ['ps3', 'playstation 3', 'playstation3'], thumbs: 'Sony - PlayStation 3' }),
  S({ id: 'ps4', name: 'PlayStation 4', maker: 'Sony', year: 2013, color: '#1D4ED8', mode: 'native', native: 'shadPS4 (needs a strong PC)', ext: ['pkg'], hints: ['ps4', 'playstation 4', 'playstation4'], thumbs: 'Sony - PlayStation 4' }),
  S({ id: 'arcade', name: 'Arcade (FBNeo)', maker: 'Arcade', year: 1980, color: '#C2410C', mode: 'browser', ejs: 'arcade', core: 'fbneo', ext: [], hints: ['arcade', 'fbneo', 'fba', 'neogeo', 'neo geo', 'cps1', 'cps2', 'cps3'], thumbs: 'FBNeo - Arcade Games', zipOnly: true }),
  S({ id: 'mame', name: 'Arcade (MAME 2003+)', maker: 'Arcade', year: 1980, color: '#9A3412', mode: 'browser', ejs: 'mame', core: 'mame2003_plus', ext: [], hints: ['mame', 'mame2003', 'mame2003plus', 'mame 2003', 'mame2003-plus'], thumbs: 'MAME', zipOnly: true }),
  S({ id: 'c64', name: 'Commodore 64', maker: 'Commodore', year: 1982, color: '#78716C', mode: 'browser', ejs: 'c64', core: 'vice_x64sc', ext: ['d64', 't64', 'prg', 'crt', 'tap'], hints: ['c64', 'commodore 64', 'commodore64'], thumbs: 'Commodore - 64' }),
  S({ id: 'amiga', name: 'Amiga', maker: 'Commodore', year: 1985, color: '#57534E', mode: 'browser', ejs: 'amiga', core: 'puae', ext: ['adf', 'hdf', 'lha'], hints: ['amiga'], thumbs: 'Commodore - Amiga' }),
  S({ id: 'dos', name: 'DOS', maker: 'PC', year: 1981, color: '#44403C', mode: 'browser', ejs: 'dos', core: 'dosbox_pure', ext: [], hints: ['dos', 'msdos', 'ms-dos'], thumbs: 'DOS', zipOnly: true, threads: true })
];

const BY_ID = Object.fromEntries(SYSTEMS.map((s) => [s.id, s]));

// Extensions that could be several systems — need folder name or header sniffing.
const AMBIGUOUS = new Set(['bin', 'iso', 'cue', 'chd', 'img', 'zip', '7z', 'm3u', 'ccd', 'mds', 'toc']);
const ALL_ROM_EXT = new Set([...AMBIGUOUS, ...SYSTEMS.flatMap((s) => s.ext)]);

const EXT_MAP = {};
for (const s of SYSTEMS) for (const e of s.ext) if (!EXT_MAP[e]) EXT_MAP[e] = s.id;

// Folder names used by RetroPie / Batocera / Recalbox images
const PI_HINTS = {"atari2600": ["atari 2600"], "atari5200": [], "atari7800": [], "lynx": ["atarilynx"], "jaguar": ["atarijaguar"], "nes": ["nesh", "famicom"], "fds": [], "snes": ["snesh", "sfc", "superfamicom"], "n64": [], "gb": [], "gbc": [], "gba": [], "nds": [], "vb": ["virtualboy"], "segaMS": ["mastersystem"], "segaMD": ["megadrive", "genesish", "megadrive-japan"], "segaCD": ["segacd", "megacd"], "sega32x": ["sega32x"], "segaGG": ["gamegear"], "segaSaturn": ["saturn", "saturn-japan"], "pce": ["pcengine", "tg16", "pcenginecd", "tg-cd"], "pcfx": ["pcfx"], "ngp": ["ngp", "ngpc"], "ws": ["wonderswan", "wonderswancolor", "wswan", "wswanc"], "coleco": ["colecovision"], "3do": ["3do"], "psx": ["psx", "ps1"], "psp": ["psp", "pspminis"], "dc": ["dreamcast"], "ps2": ["ps2"], "gc": ["gc", "gamecube"], "wii": ["wii"], "arcade": ["fba", "fbneo", "neogeo", "cps1", "cps2", "cps3", "arcade", "fbalpha"], "mame": ["mame-libretro", "mame2003", "mame-mame4all", "mame2003plus", "mame2010", "advmame"], "c64": ["c64"], "amiga": ["amiga", "amiga500", "amiga1200"], "dos": ["pc", "dos", "pcdos"]};
const HINT_MAP = {};
for (const s of SYSTEMS) for (const h of s.hints) HINT_MAP[h] = HINT_MAP[h] || s.id;
for (const s of SYSTEMS) {
  HINT_MAP[s.id.toLowerCase()] = s.id;            // folders named by system id
  HINT_MAP[s.name.toLowerCase()] = s.id;          // the master folders ("Nintendo NES")
  for (const h of PI_HINTS[s.id] || []) HINT_MAP[h] = HINT_MAP[h] || s.id;
}
// Name of each system's folder in the master location
for (const s of SYSTEMS) s.folder = s.name;

module.exports = { SYSTEMS, BY_ID, AMBIGUOUS, ALL_ROM_EXT, EXT_MAP, HINT_MAP };
