'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('overlay', {
  onState: (callback) => ipcRenderer.on('overlay:state', (_event, state) => callback(state)),
  action: (type) => ipcRenderer.send('overlay:action', String(type)),
});
