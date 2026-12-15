'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('b2b', {
  getVersion: () => ipcRenderer.invoke('b2b:version'),
  setOverlayMode: (mode) => ipcRenderer.invoke('b2b:overlay-mode', String(mode)),
  setOverlayOpacity: (percent) => ipcRenderer.invoke('b2b:overlay-opacity', Number(percent) / 100),
  overlayState: (state) => ipcRenderer.invoke('b2b:overlay-state', state),
  setShortcut: (enabled) => ipcRenderer.invoke('b2b:shortcut', Boolean(enabled)),
  onOverlayAction: (callback) => ipcRenderer.on('b2b:overlay-action', (_event, action) => callback(action)),
  setAlwaysOnTop: (on) => ipcRenderer.invoke('b2b:always-on-top', Boolean(on)),
  checkUpdate: () => ipcRenderer.invoke('b2b:check-update'),
  openExternal: (url) => ipcRenderer.invoke('b2b:open-external', String(url)),
});
