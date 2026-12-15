'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('b2b', {
  getVersion: () => ipcRenderer.invoke('b2b:version'),
  setAlwaysOnTop: (on) => ipcRenderer.invoke('b2b:always-on-top', Boolean(on)),
  checkUpdate: () => ipcRenderer.invoke('b2b:check-update'),
  openExternal: (url) => ipcRenderer.invoke('b2b:open-external', String(url)),
});
