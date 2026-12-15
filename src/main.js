'use strict';

const path = require('node:path');
const { app, BrowserWindow, ipcMain, nativeTheme, net, powerSaveBlocker, session, shell, systemPreferences } = require('electron');
const pkg = require('../package.json');
const { isNewer } = require('./lib.js');
const { createGoogleAuth } = require('./google-auth.js');

const ALLOWED = new Set(['media', 'speaker-selection', 'clipboard-sanitized-write']);

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
nativeTheme.themeSource = 'dark';

// "owner/repo" a partir del campo repository de package.json (vacío hasta publicar).
function repoSlug() {
  const raw = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url || '';
  return raw.match(/(?:github\.com[/:])?([\w.-]+\/[\w.-]+?)(?:\.git)?$/)?.[1] || '';
}

// Credenciales de Google (no se suben al repositorio; ver README). Sin ellas el botón se desactiva.
function loadGoogleConfig() {
  try {
    return require('./google-config.json');
  } catch {
    return {};
  }
}

const googleAuth = createGoogleAuth({
  config: loadGoogleConfig(),
  openBrowser: (url) => shell.openExternal(url),
  fetchImpl: (...args) => net.fetch(...args),
});
let signingIn = false;

function createWindow() {
  const win = new BrowserWindow({
    width: 940,
    height: 900,
    minWidth: 700,
    minHeight: 640,
    title: 'B2B DJ',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    backgroundColor: '#0b0c10',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // El audio y las estadísticas deben seguir con la ventana tapada por Rekordbox.
      backgroundThrottling: false,
    },
  });
  if (process.platform === 'win32') win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.loadFile(path.join(__dirname, 'index.html'));
}

function registerIpc() {
  ipcMain.handle('b2b:version', () => app.getVersion());

  ipcMain.handle('b2b:google-available', () => googleAuth.available());

  ipcMain.handle('b2b:google-sign-in', async () => {
    if (signingIn) return { ok: false, error: 'busy' };
    signingIn = true;
    try {
      return { ok: true, ...(await googleAuth.signIn()) };
    } catch (err) {
      return { ok: false, error: err.code || 'failed' };
    } finally {
      signingIn = false;
    }
  });

  ipcMain.handle('b2b:always-on-top', (event, on) => {
    BrowserWindow.fromWebContents(event.sender)?.setAlwaysOnTop(Boolean(on), 'floating');
  });

  ipcMain.handle('b2b:check-update', async () => {
    const current = app.getVersion();
    const slug = repoSlug();
    if (!slug) return { current, unavailable: true };
    try {
      const res = await net.fetch(`https://api.github.com/repos/${slug}/releases/latest`, {
        headers: { 'User-Agent': 'B2B-DJ', Accept: 'application/vnd.github+json' },
      });
      if (res.status === 404) return { current, none: true };
      if (!res.ok) return { current, error: true };
      const data = await res.json();
      const latest = String(data.tag_name || '').replace(/^v/, '');
      return { current, latest, url: data.html_url, newer: isNewer(latest, current) };
    } catch {
      return { current, error: true };
    }
  });

  // Solo se abren páginas de versiones del propio repositorio.
  ipcMain.handle('b2b:open-external', (_event, url) => {
    const slug = repoSlug();
    try {
      const target = new URL(url);
      if (slug && target.protocol === 'https:' && target.hostname === 'github.com' && target.pathname.startsWith(`/${slug}/`)) {
        return shell.openExternal(target.href);
      }
    } catch {
      // URL no válida: se ignora.
    }
    return undefined;
  });
}

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(ALLOWED.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => ALLOWED.has(permission));
  registerIpc();
  // En macOS, leer BlackHole cuenta como usar un micrófono.
  if (process.platform === 'darwin') await systemPreferences.askForMediaAccess('microphone');
  powerSaveBlocker.start('prevent-app-suspension');
  createWindow();
});

app.on('window-all-closed', () => app.quit());
