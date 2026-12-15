'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('b2b', {
  getVersion: () => ipcRenderer.invoke('b2b:version'),
  googleAvailable: () => ipcRenderer.invoke('b2b:google-available'),
  googleSignIn: () => ipcRenderer.invoke('b2b:google-sign-in'),
  setAlwaysOnTop: (on) => ipcRenderer.invoke('b2b:always-on-top', Boolean(on)),
  checkUpdate: () => ipcRenderer.invoke('b2b:check-update'),
  openExternal: (url) => ipcRenderer.invoke('b2b:open-external', String(url)),
});
