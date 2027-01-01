// The only bridge between the page and the main process.
const { contextBridge, ipcRenderer } = require('electron');

const prefix = '--app-info=';
const info = JSON.parse(decodeURIComponent(process.argv.find((a) => a.startsWith(prefix)).slice(prefix.length)));

contextBridge.exposeInMainWorld('usagewell', {
  getSnapshot: (options) => ipcRenderer.invoke('snapshot:get', options),
  onScanStep: (listener) => { ipcRenderer.on('snapshot:step', (_event, step) => listener(step)); }, // the event itself stays here
  saveFile: (request) => ipcRenderer.invoke('file:save', request),
  copyText: (text) => ipcRenderer.invoke('clipboard:write', text),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  appInfo: Object.freeze({ name: info.name, version: info.version }),
});
