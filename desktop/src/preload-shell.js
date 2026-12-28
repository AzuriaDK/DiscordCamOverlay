'use strict';

/**
 * Sikker IPC-bro til appens topbar og opsætningsside (contextIsolation: true).
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopApi', {
  getState: () => ipcRenderer.invoke('shell:get-state'),
  onState: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('shell:state', handler);
    return () => ipcRenderer.removeListener('shell:state', handler);
  },
  setTab: (tab) => ipcRenderer.invoke('shell:set-tab', tab),
  updateSettings: (patch) => ipcRenderer.invoke('shell:update-settings', patch),
  setStartOnLogin: (enabled) => ipcRenderer.invoke('shell:set-start-on-login', enabled),
  togglePanic: () => ipcRenderer.invoke('shell:toggle-panic'),
  approveAll: () => ipcRenderer.invoke('shell:approve-all'),
  reloadDiscord: () => ipcRenderer.invoke('shell:reload-discord'),
  restartServer: () => ipcRenderer.invoke('shell:restart-server'),
  installObsScenes: () => ipcRenderer.invoke('shell:install-obs-scenes'),
  revealObsFile: () => ipcRenderer.invoke('shell:reveal-obs-file'),
  openStreamDeckItem: (item) => ipcRenderer.invoke('shell:open-streamdeck-item', item),
  openPath: (target) => ipcRenderer.invoke('shell:open-path', target),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  copyText: (value) => ipcRenderer.invoke('shell:copy-text', value)
});
