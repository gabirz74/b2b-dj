'use strict';

// Minivisor: una tarjeta pequeña y siempre visible con los BPM, la tonalidad y el botón de sincronía.
const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow, globalShortcut, ipcMain, screen } = require('electron');

const SIZE = { width: 272, height: 200 };
const SHORTCUT = 'CommandOrControl+Alt+Y';
const MODES = new Set(['never', 'auto', 'always']);

function createOverlayController({ userDataDir, getMainWindow }) {
  const boundsFile = path.join(userDataDir, 'minivisor.json');
  let win = null;
  let mode = 'auto';
  let opacity = 0.92;
  let dismissed = false;
  let lastState = null;
  let moveTimer = null;

  const alive = () => win && !win.isDestroyed();
  const main = () => {
    const w = getMainWindow();
    return w && !w.isDestroyed() ? w : null;
  };

  function savedPosition() {
    try {
      const { x, y } = JSON.parse(fs.readFileSync(boundsFile, 'utf8'));
      const visible = screen.getAllDisplays().some((d) => x >= d.bounds.x && x < d.bounds.x + d.bounds.width - 60 && y >= d.bounds.y && y < d.bounds.y + d.bounds.height - 60);
      if (visible) return { x, y };
    } catch {
      // Sin posición guardada: esquina superior derecha.
    }
    const area = screen.getPrimaryDisplay().workArea;
    return { x: area.x + area.width - SIZE.width - 16, y: area.y + 16 };
  }

  function ensure() {
    if (alive()) return win;
    win = new BrowserWindow({
      ...SIZE,
      ...savedPosition(),
      frame: false,
      transparent: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      show: false,
      title: 'Minivisor B2B DJ',
      webPreferences: {
        preload: path.join(__dirname, 'overlay-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.setOpacity(opacity);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.webContents.on('did-finish-load', () => {
      if (lastState && alive()) win.webContents.send('overlay:state', lastState);
    });
    win.on('moved', () => {
      clearTimeout(moveTimer);
      moveTimer = setTimeout(() => {
        if (!alive()) return;
        const { x, y } = win.getBounds();
        try { fs.writeFileSync(boundsFile, JSON.stringify({ x, y })); } catch { /* no es grave */ }
      }, 300);
    });
    win.on('closed', () => { win = null; });
    win.loadFile(path.join(__dirname, 'overlay.html'));
    return win;
  }

  // ¿Debe verse ahora? Depende del modo y de si la ventana principal está minimizada.
  function apply() {
    const m = main();
    const minimized = Boolean(m) && (m.isMinimized() || !m.isVisible());
    const wanted = !dismissed && (mode === 'always' || (mode === 'auto' && minimized));
    if (wanted) ensure().showInactive();
    else if (alive()) win.hide();
  }

  function attachMain(mainWindow) {
    for (const event of ['minimize', 'restore', 'show', 'hide']) {
      mainWindow.on(event, () => {
        if (event === 'minimize') dismissed = false;
        apply();
      });
    }
    mainWindow.on('closed', () => { if (alive()) win.destroy(); });
  }

  function setShortcut(enabled) {
    globalShortcut.unregister(SHORTCUT);
    if (!enabled) return;
    globalShortcut.register(SHORTCUT, () => main()?.webContents.send('b2b:overlay-action', { type: 'sync' }));
  }

  function register() {
    ipcMain.handle('b2b:overlay-mode', (_event, value) => {
      if (!MODES.has(value)) return;
      mode = value;
      dismissed = false;
      apply();
    });
    ipcMain.handle('b2b:overlay-opacity', (_event, value) => {
      opacity = Math.min(1, Math.max(0.3, Number(value) || 0.92));
      if (alive()) win.setOpacity(opacity);
    });
    ipcMain.handle('b2b:overlay-state', (_event, state) => {
      if (!state || typeof state !== 'object' || JSON.stringify(state).length > 4000) return;
      lastState = state;
      if (alive() && win.isVisible()) win.webContents.send('overlay:state', state);
    });
    ipcMain.handle('b2b:shortcut', (_event, enabled) => setShortcut(Boolean(enabled)));

    ipcMain.on('overlay:action', (event, type) => {
      if (!alive() || event.sender !== win.webContents) return;
      if (type === 'sync') main()?.webContents.send('b2b:overlay-action', { type: 'sync' });
      if (type === 'close') { dismissed = true; win.hide(); }
      if (type === 'show-main') {
        const m = main();
        if (m) { if (m.isMinimized()) m.restore(); m.show(); m.focus(); }
      }
    });
  }

  return { register, attachMain, setShortcut, apply, destroy: () => { globalShortcut.unregister(SHORTCUT); if (alive()) win.destroy(); }, get window() { return win; } };
}

module.exports = { createOverlayController, SHORTCUT };
