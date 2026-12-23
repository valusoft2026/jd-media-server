// What the JD web app can ask of this app (window.JDNative), plus the setup screen's tools.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('JDNative', {
  platform: process.platform === 'darwin' ? 'mac' : 'windows',
  app: 'desktop',
  openWeb: (url) => ipcRenderer.invoke('jd:openWeb', url),   // streaming services open in your browser (signed in there)
  layout: (on) => ipcRenderer.send('jd:layout', !!on),        // the page says which layout it uses; the app scales the TV one to the screen
  full: () => ipcRenderer.invoke('jd:full'),
  changeServer: () => ipcRenderer.invoke('jd:setup'),
  tv: (o) => ipcRenderer.invoke('jd:tv', o || null)   // TV-box mode: { fullscreen, startup }
});
contextBridge.exposeInMainWorld('JDSetup', {
  scan: () => ipcRenderer.invoke('jd:scan'),
  probe: (u) => ipcRenderer.invoke('jd:probe', u),
  use: (u, open) => ipcRenderer.invoke('jd:use', u, open || ''),
  saved: () => ipcRenderer.invoke('jd:saved'),
  forget: (u) => ipcRenderer.invoke('jd:forget', u)
});
