'use strict';

// Dos ventanas ocultas de la app se conectan por el servidor de salas real.
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('mute-audio');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'b2b-test-')));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errors = [];

async function open(name, tones) {
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 900,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      partition: name,
      preload: path.join(__dirname, 'fake-devices.js'),
      additionalArguments: [`--tones=${tones}`],
      contextIsolation: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  win.webContents.setAudioMuted(true);
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error') errors.push(`${name}: ${event.message}`);
  });
  // B2B_APP permite probar también lo empaquetado (app.asar).
  await win.loadFile(path.join(process.env.B2B_APP || path.join(__dirname, '..'), 'src', 'index.html'), { query: { splash: '0' } });
  const run = (code) => win.webContents.executeJavaScript(code);
  const text = (id) => run(`document.getElementById('${id}').textContent`);
  const click = (id) => run(`document.getElementById('${id}').click()`);
  return { win, run, text, click };
}

async function until(label, check, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(200);
  }
  throw new Error(`Se agotó el tiempo: ${label}`);
}

// Frecuencia dominante de cada canal del audio que llega del otro lado.
const PEAKS = `(async () => {
  const stream = document.getElementById('remoteAudio').srcObject;
  const ctx = new AudioContext({ sinkId: { type: 'none' } });
  await ctx.resume();
  const splitter = ctx.createChannelSplitter(2);
  ctx.createMediaStreamSource(stream).connect(splitter);
  const analysers = [0, 1].map((channel) => {
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 8192;
    splitter.connect(analyser, channel);
    return analyser;
  });
  await new Promise((r) => setTimeout(r, 1500));
  const peaks = analysers.map((analyser) => {
    const data = new Float32Array(analyser.frequencyBinCount);
    analyser.getFloatFrequencyData(data);
    const best = data.indexOf(Math.max(...data));
    return Math.round((best * ctx.sampleRate) / analyser.fftSize);
  });
  await ctx.close();
  return peaks;
})()`;

async function shot(side, name) {
  if (!process.env.B2B_SHOTS) return;
  await sleep(700);
  fs.writeFileSync(path.join(process.env.B2B_SHOTS, `${name}.png`), (await side.win.webContents.capturePage()).toPNG());
}

async function splashTest() {
  const win = new BrowserWindow({ width: 940, height: 900, show: false, webPreferences: { offscreen: true, preload: path.join(__dirname, 'fake-devices.js'), additionalArguments: ['--tones=440,880'], contextIsolation: false, sandbox: false } });
  win.webContents.setAudioMuted(true);
  await win.loadFile(path.join(process.env.B2B_APP || path.join(__dirname, '..'), 'src', 'index.html'));
  const frame = async (name, at) => {
    await sleep(at);
    if (process.env.B2B_SHOTS) fs.writeFileSync(path.join(process.env.B2B_SHOTS, `${name}.png`), (await win.webContents.capturePage()).toPNG());
  };
  await frame('splash-1', 700);
  await frame('splash-2', 900);
  const gone = async () => win.webContents.executeJavaScript(`!document.getElementById('splash') && document.body.classList.contains('ready')`);
  const end = Date.now() + 8000;
  while (Date.now() < end && !(await gone())) await sleep(200);
  assert.ok(await gone(), 'la pantalla de inicio debe desaparecer sola');
  await frame('after-splash', 1200);
  win.destroy();
  console.log('ok  la pantalla de inicio se reproduce y se retira sola');
}

// Rellena la pantalla de bienvenida como lo haría una persona.
async function setUpProfile(side, name, username) {
  await until('bienvenida visible', () => side.run(`document.getElementById('welcome').classList.contains('show')`));
  await side.run(`{
    for (const [id, value] of [['welcomeName', ${JSON.stringify(name)}], ['welcomeUser', ${JSON.stringify(username)}]]) {
      const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event('input'));
    }
    document.getElementById('welcomeForm').requestSubmit();
  }`);
  await until('perfil creado', () => side.run(`!document.getElementById('welcome').classList.contains('show') && !document.getElementById('app').inert`));
}

async function profileTest() {
  const side = await open('perfil', '440,880');
  await until('bienvenida visible', () => side.run(`document.getElementById('welcome').classList.contains('show')`));
  assert.strictEqual(await side.run(`document.getElementById('app').inert`), true, 'sin perfil no se puede usar la app');
  await shot(side, 'welcome');

  const submit = async (name, user) => {
    await side.run(`{
      for (const [id, value] of [['welcomeName', ${JSON.stringify(name)}], ['welcomeUser', ${JSON.stringify(user)}]]) {
        const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event('input'));
      }
      document.getElementById('welcomeForm').requestSubmit();
    }`);
    return side.text('welcomeError');
  };
  assert.match(await submit('', 'alex_dj'), /nombre/i, 'el nombre es obligatorio');
  assert.match(await submit('Alex', 'con espacio'), /usuario/i, 'usuario con espacios no vale');
  assert.match(await submit('Alex', 'ab'), /usuario/i, 'usuario demasiado corto no vale');
  assert.strictEqual(await side.run(`document.getElementById('welcome').classList.contains('show')`), true, 'sigue la bienvenida');

  // La foto es opcional: se crea el perfil sin ella.
  assert.strictEqual(await submit('Alex', '@alex_dj'), '');
  await until('perfil creado', () => side.run(`!document.getElementById('welcome').classList.contains('show')`));
  const saved = await side.run(`JSON.parse(localStorage.getItem('b2b')).profile`);
  assert.deepStrictEqual(saved, { name: 'Alex', username: 'alex_dj', photo: '' });
  assert.strictEqual(await side.text('myName'), 'Alex', 'la app te llama por tu nombre');
  assert.strictEqual(await side.text('profileTitle'), 'Alex');
  assert.match(await side.text('profileSub'), /@alex_dj/);
  assert.strictEqual(await side.run(`document.getElementById('avatarImg').hidden`), true, 'sin foto se muestra la inicial');
  console.log('ok  crear el perfil pide nombre y usuario válidos y deja la foto como opcional');

  // El nombre de usuario se valida también al editarlo.
  await side.run(`document.getElementById('settingsBtn').click()`);
  await side.run(`{ const u = document.getElementById('username'); u.value = 'no vale'; u.dispatchEvent(new Event('input')); }`);
  assert.strictEqual(await side.run(`JSON.parse(localStorage.getItem('b2b')).profile.username`), 'alex_dj', 'un usuario inválido no se guarda');
  await side.run(`{ const u = document.getElementById('username'); u.value = 'alex.live'; u.dispatchEvent(new Event('input')); }`);
  assert.strictEqual(await side.run(`JSON.parse(localStorage.getItem('b2b')).profile.username`), 'alex.live');

  // Borrar el perfil: dos clics y vuelve la bienvenida.
  await side.click('deleteProfile');
  assert.strictEqual(await side.run(`!!JSON.parse(localStorage.getItem('b2b')).profile`), true, 'el primer clic solo pide confirmar');
  await side.click('deleteProfile');
  await until('vuelve la bienvenida', () => side.run(`document.getElementById('welcome').classList.contains('show') && document.getElementById('app').inert`));
  assert.strictEqual(await side.run(`JSON.parse(localStorage.getItem('b2b')).profile`), undefined);
  console.log('ok  se puede editar el usuario y borrar el perfil (con confirmación)');

  // La bienvenida también deja elegir y colocar la foto.
  await side.run(`(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 300; canvas.height = 300;
    canvas.getContext('2d').fillRect(0, 0, 300, 300);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    const transfer = new DataTransfer(); transfer.items.add(new File([blob], 'foto.png', { type: 'image/png' }));
    const input = document.getElementById('welcomeFile'); input.files = transfer.files; input.dispatchEvent(new Event('change'));
  })()`);
  await until('recorte abierto', () => side.run(`document.getElementById('cropper').classList.contains('show')`));
  await side.click('cropSave');
  await until('vista previa con foto', () => side.run(`!document.getElementById('welcomeImg').hidden && !document.getElementById('welcomeRemove').disabled`));
  assert.strictEqual(await side.run(`document.getElementById('welcome').inert`), false, 'la bienvenida vuelve a estar activa');
  await side.run(`{
    for (const [id, value] of [['welcomeName', 'Alex'], ['welcomeUser', 'alex_dj']]) { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event('input')); }
    document.getElementById('welcomeForm').requestSubmit();
  }`);
  await until('perfil con foto', () => side.run(`JSON.parse(localStorage.getItem('b2b')).profile.photo.startsWith('data:image/jpeg')`));
  console.log('ok  la bienvenida también permite colocar la foto en el círculo');
  side.win.destroy();
}

// El minivisor con sus ventanas reales: se muestra según el modo, recibe datos y devuelve acciones.
async function overlayTest() {
  const { createOverlayController } = require('../src/overlay-controller.js');
  const mainWin = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false } });
  const helper = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false } });
  await mainWin.loadURL('data:text/html,<body></body>');
  await helper.loadURL('data:text/html,<body></body>');
  await mainWin.webContents.executeJavaScript(`window.__actions = []; require('electron').ipcRenderer.on('b2b:overlay-action', (_e, a) => window.__actions.push(a.type)); 0`);
  const invoke = (channel, ...args) => helper.webContents.executeJavaScript(`require('electron').ipcRenderer.invoke(${JSON.stringify(channel)}, ...${JSON.stringify(args)})`);

  // La ventana principal de la prueba está oculta; este envoltorio dice si "está minimizada" cuando se le pide.
  let minimized = false;
  const stand = {
    isDestroyed: () => false,
    isMinimized: () => minimized,
    isVisible: () => !minimized,
    on: (...args) => mainWin.on(...args),
    webContents: mainWin.webContents,
  };
  const controller = createOverlayController({ userDataDir: app.getPath('userData'), getMainWindow: () => stand });
  controller.register();
  controller.attachMain(stand);
  const overlayWin = () => controller.window;
  const visible = () => Boolean(overlayWin()) && !overlayWin().isDestroyed() && overlayWin().isVisible();
  const dom = (code) => overlayWin().webContents.executeJavaScript(code);

  await invoke('b2b:overlay-mode', 'never');
  assert.strictEqual(visible(), false, 'nunca: no se ve');
  await invoke('b2b:overlay-mode', 'auto');
  assert.strictEqual(visible(), false, 'al minimizar: con la app a la vista no se ve');
  minimized = true;
  mainWin.emit('minimize');
  await until('se muestra al minimizar', async () => visible(), 5000);
  assert.strictEqual(overlayWin().isAlwaysOnTop(), true, 'siempre encima');

  const state = { connected: true, me: { name: 'Marta', bpm: 126, key: '8A' }, friend: { name: '@lucia_dj', bpm: 128.4, key: '9A' }, relation: { level: 'good', text: 'Compatible (±1)' }, pitch: 1.9, syncOn: false, friendSync: false, delay: null };
  await invoke('b2b:overlay-state', state);
  await until('el minivisor recibe los datos', async () => (await dom(`document.getElementById('meBpm').textContent`)) === '126.0', 8000);
  assert.strictEqual(await dom(`document.getElementById('friendKey').textContent`), '9A');
  assert.match(await dom(`document.getElementById('detail').textContent`), /\+2\.4 BPM · tu pitch \+1\.9 %/);
  assert.strictEqual(await dom(`document.getElementById('relation').textContent`), 'Compatible (±1)');
  if (process.env.B2B_SHOTS) {
    await sleep(500);
    fs.writeFileSync(path.join(process.env.B2B_SHOTS, 'overlay.png'), (await overlayWin().webContents.capturePage()).toPNG());
  }

  await invoke('b2b:overlay-state', { ...state, syncOn: true, delay: 212 });
  await until('muestra la sincronía', async () => (await dom(`document.getElementById('sync').textContent`)).includes('212 ms'), 5000);

  await dom(`document.getElementById('sync').click()`);
  await until('el botón de sincronía llega a la app', async () => (await mainWin.webContents.executeJavaScript('window.__actions')).includes('sync'), 5000);

  await dom(`document.getElementById('close').click()`);
  await until('se cierra', async () => !visible(), 5000);
  mainWin.emit('minimize');
  await until('vuelve al minimizar otra vez', async () => visible(), 5000);

  await invoke('b2b:overlay-mode', 'never');
  await until('modo nunca lo oculta', async () => !visible(), 5000);
  await invoke('b2b:overlay-mode', 'always');
  await until('modo siempre lo muestra', async () => visible(), 5000);
  controller.destroy();
  mainWin.destroy();
  helper.destroy();
  console.log('ok  el minivisor se muestra según el modo, recibe los datos y manda la sincronía a la app');
}

async function main() {
  await splashTest();
  await overlayTest();
  await profileTest();

  const host = await open('host', '440,880');
  const guest = await open('guest', '600,1200');

  await setUpProfile(host, 'Marta', 'marta_dj');
  await setUpProfile(guest, 'Lucía', 'lucia_dj');
  await until('botón de crear sala activo', () => host.run(`!document.getElementById('create').disabled`));
  assert.strictEqual(await host.run(`document.getElementById('input').value`), 'bh', 'entrada por defecto');
  assert.strictEqual(await host.run(`document.getElementById('output').value`), 'flx', 'salida por defecto');
  console.log('ok  elige solo BlackHole de entrada y la FLX4 de salida');

  // Restablecer ajustes: el segundo clic tiene que hacer efecto y no tocar el perfil.
  await host.run(`document.getElementById('settingsBtn').click()`);
  await host.run(`{
    for (const [id, value] of [['buffer', 120], ['monitor', 40]]) { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event('input')); }
    document.getElementById('chime').click();
    document.querySelector('input[name="quality"][value="ahorro"]').click();
  }`);
  await host.click('reset');
  assert.strictEqual(await host.run(`document.getElementById('reset').classList.contains('confirm')`), true, 'primer clic pide confirmar');
  assert.strictEqual(await host.run(`document.getElementById('monitor').value`), '40', 'el primer clic no cambia nada');
  await host.click('reset');
  const after = await host.run(`({
    buffer: document.getElementById('bufferValue').textContent,
    monitor: document.getElementById('monitor').value,
    chime: document.getElementById('chime').checked,
    quality: document.querySelector('input[name="quality"]:checked').value,
    name: document.getElementById('name').value,
    saved: Object.keys(JSON.parse(localStorage.getItem('b2b'))).sort().join(','),
    label: document.getElementById('reset').textContent,
  })`);
  assert.deepStrictEqual(after, { buffer: 'Auto', monitor: '0', chime: true, quality: 'alta', name: 'Marta', saved: 'profile', label: 'Restablecer ajustes' });
  await host.run(`document.querySelector('#settings [data-close]').click()`);
  console.log('ok  restablecer ajustes funciona al segundo clic y conserva el perfil');

  await host.click('create');
  await until('código de sala', async () => (await host.text('roomCode')).length === 8);
  const code = await host.text('roomCode');

  await guest.run(`const i = document.getElementById('joinCode'); i.value = '${code}'; i.dispatchEvent(new Event('input'))`);
  await guest.click('join');
  for (const side of [host, guest]) {
    await until('conectados', async () => (await side.text('status')) === 'Conectados');
  }
  console.log('ok  los dos lados se conectan con el código');

  await sleep(3000);
  const near = (actual, wanted) => Math.abs(actual - wanted) < 15;
  for (const [side, wanted] of [[host, [600, 1200]], [guest, [440, 880]]]) {
    const peaks = await side.run(PEAKS);
    assert.ok(near(peaks[0], wanted[0]) && near(peaks[1], wanted[1]), `canales recibidos ${peaks}, esperaba ${wanted}`);
  }
  console.log('ok  el audio llega en estéreo en los dos sentidos');

  // Ritmo y tonalidad: música sintética de 128 BPM en La menor por todo el camino (cable, red, Opus).
  const chord = JSON.stringify(require('./synth.js').CHORDS.Am);
  await host.run(`window.__fake.tonesOff(); window.__fake.beat(128, ${chord})`);
  const near128 = (text) => /^12[78]\.\d$/.test(text);
  await until('tempo propio', async () => near128(await host.text('bpmMe')), 60000);
  await until('tempo de tu amigo', async () => near128(await guest.text('bpmFriend')), 60000);
  await until('tonalidad propia', async () => (await host.text('keyMe')) !== '–', 60000);
  await until('tonalidad de tu amigo', async () => (await guest.text('keyFriend')) !== '–', 60000);
  assert.strictEqual(await host.text('keyMe'), '8A', 'La menor es 8A');
  assert.strictEqual(await guest.text('keyFriend'), '8A', 'y el otro lado lo ve igual');
  assert.match(await host.text('keyMeName'), /La menor/);
  await until('el minivisor recibe lo mismo', async () => {
    const overlay = await host.run('window.__bridge.overlay');
    return Boolean(overlay) && overlay.me.bpm > 127 && overlay.me.bpm < 129 && overlay.me.key === '8A';
  }, 5000);
  console.log(`ok  detecta ${await host.text('bpmMe')} BPM y ${await host.text('keyMe')} (${await host.text('keyMeName')}) en su música, y el otro lado ve ${await guest.text('bpmFriend')} BPM y ${await guest.text('keyFriend')}`);

  await guest.run(`document.getElementById('rhythmCard').scrollIntoView()`);
  await shot(guest, 'rhythm');
  await guest.run(`window.scrollTo(0, 0)`);

  // Corregir el doble o la mitad.
  await guest.run(`document.querySelector('[data-who="friend"][data-op="half"]').click()`);
  assert.match(await guest.text('bpmFriend'), /^6[34]\.\d$/);
  assert.strictEqual(await guest.text('factorFriend'), '÷2');
  await guest.run(`document.querySelector('[data-who="friend"][data-op="double"]').click()`);
  assert.ok(near128(await guest.text('bpmFriend')) && (await guest.text('factorFriend')) === '');
  console.log('ok  los botones ÷2 y ×2 corrigen el tempo');

  // Sincronía: tu música se retrasa lo que tarda la ida y la vuelta.
  await until('retraso de los dos lados', async () => (await host.text('roundTrip')).endsWith('ms'), 20000);
  assert.strictEqual(await host.text('syncDelay'), 'Desactivado');
  await host.click('syncBtn');
  assert.strictEqual(await host.run(`document.getElementById('syncBtn').getAttribute('aria-pressed')`), 'true');
  const ms = (text) => parseInt(text, 10);
  await until('retraso aplicado', async () => (await host.text('syncDelay')).endsWith('ms'));
  const roundTrip = ms(await host.text('roundTrip'));
  assert.ok(Math.abs(ms(await host.text('syncDelay')) - roundTrip) <= 3, `retraso ${await host.text('syncDelay')} frente a ida y vuelta ${roundTrip} ms`);
  assert.match(await host.text('syncWarning'), /monitor/i, 'avisa si el monitor está a cero');
  await host.run(`{ const t = document.getElementById('syncTune'); t.value = 50; t.dispatchEvent(new Event('input')); }`);
  await until('ajuste fino', async () => Math.abs(ms(await host.text('syncDelay')) - (ms(await host.text('roundTrip')) + 50)) <= 3);
  await host.run(`document.querySelector('.sync').scrollIntoView()`);
  await shot(host, 'sync');
  await host.run(`window.scrollTo(0, 0)`);
  await until('el otro lado se entera', async () => /sincronizando/i.test(await guest.text('syncWarning')), 10000);
  await until('el minivisor refleja la sincronía', async () => (await host.run('window.__bridge.overlay')).syncOn === true, 5000);
  await host.run(`window.__bridge.overlayAction({ type: 'sync' })`);
  assert.strictEqual(await host.run(`document.getElementById('syncBtn').getAttribute('aria-pressed')`), 'false', 'el minivisor también activa y desactiva');
  await host.run(`{ const t = document.getElementById('syncTune'); t.value = 0; t.dispatchEvent(new Event('input')); }`);
  assert.strictEqual(await host.text('syncDelay'), 'Desactivado');
  console.log(`ok  la sincronía retrasa tu música ${roundTrip} ms (ida y vuelta), con ajuste fino, aviso al otro lado y control desde el minivisor`);

  await until('estadísticas', async () => (await host.text('delay')).endsWith('ms'));
  console.log(`ok  medidas: retraso ${await host.text('delay')}, búfer ${await host.text('bufferNow')}, cortes ${await host.text('glitches')}`);

  await host.run(`const b = document.getElementById('buffer'); b.value = 150; b.dispatchEvent(new Event('input'))`);
  await until('búfer más grande', async () => parseInt(await host.text('bufferNow'), 10) >= 120, 30000);
  console.log(`ok  el control del búfer hace efecto (${await host.text('bufferNow')})`);
  await host.run(`const c = document.getElementById('buffer'); c.value = 0; c.dispatchEvent(new Event('input'))`);

  // Nombre, chat, silencio y ajustes.
  await host.run(`document.getElementById('settingsBtn').click()`);
  await until('ajustes abiertos', () => host.run(`document.getElementById('settings').classList.contains('open') && document.getElementById('app').inert`));
  await host.run(`document.getElementById('onTop').click()`);
  assert.strictEqual(await host.run('window.__bridge.onTop'), true, 'siempre encima');
  await until('el invitado ve el usuario', async () => (await guest.text('friendName')) === '@marta_dj');
  assert.strictEqual(await guest.text('friendInitial'), 'M');
  assert.strictEqual(await host.text('friendName'), '@lucia_dj', 'cada uno ve el usuario del otro');
  assert.strictEqual(await host.text('myName'), 'Marta', 'y a ti te llama por tu nombre');
  assert.strictEqual(await guest.run(`document.documentElement.textContent.includes('Marta')`), false, 'el nombre no se envía al otro');
  await shot(host, 'settings');
  await host.run(`document.querySelector('#settings [data-close]').click()`);
  await until('ajustes cerrados', () => host.run(`!document.getElementById('settings').classList.contains('open') && !document.getElementById('app').inert`));
  console.log('ok  tu amigo te ve por el usuario, tú por tu nombre, y los ajustes se abren y se cierran');

  await guest.run(`document.getElementById('chatBtn').click()`);
  await guest.run(`const c = document.getElementById('chatInput'); c.value = 'hola <b>Ana</b>'; document.getElementById('chatForm').requestSubmit()`);
  await until('mensaje recibido', async () => (await host.run(`document.getElementById('chatLog').textContent`)).includes('hola <b>Ana</b>'));
  assert.strictEqual(await host.run(`document.querySelectorAll('#chatLog b').length`), 1, 'el chat no debe interpretar HTML');
  assert.strictEqual(await host.text('chatBadge'), '1');
  await shot(guest, 'chat');
  console.log('ok  el chat funciona y no interpreta HTML');

  // Foto de perfil: opcional, se recorta y la ve el otro lado.
  await host.run(`document.getElementById('settingsBtn').click()`);
  assert.strictEqual(await guest.run(`document.getElementById('friendImg').hidden`), true, 'sin foto no se muestra ninguna');
  // Imagen de prueba de 400x250: roja, verde (centro) y azul.
  const pickPhoto = (side, inputId) => side.run(`(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 400; canvas.height = 250;
    const g = canvas.getContext('2d');
    g.fillStyle = '#e44'; g.fillRect(0, 0, 400, 250); g.fillStyle = '#4e4'; g.fillRect(100, 0, 200, 250); g.fillStyle = '#44e'; g.fillRect(300, 0, 100, 250);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    const transfer = new DataTransfer(); transfer.items.add(new File([blob], 'foto.png', { type: 'image/png' }));
    const input = document.getElementById('${inputId}'); input.files = transfer.files; input.dispatchEvent(new Event('change'));
  })()`);
  const crop = (side, script) => side.run(`{
    const frame = document.getElementById('cropFrame'); const zoom = document.getElementById('cropZoom');
    ${script}
  }`);
  const centerColor = (side, where) => side.run(`(async () => {
    const photo = ${where};
    const i = new Image(); i.src = photo; await i.decode();
    const c = document.createElement('canvas'); c.width = i.width; c.height = i.height;
    const g = c.getContext('2d'); g.drawImage(i, 0, 0);
    const [r, gr, b] = g.getImageData(80, 80, 1, 1).data;
    return { size: [i.width, i.height], r, g: gr, b, length: photo.length };
  })()`);
  const savedPhoto = `JSON.parse(localStorage.getItem('b2b')).profile.photo`;

  await pickPhoto(host, 'photoFile');
  await until('recorte abierto', () => host.run(`document.getElementById('cropper').classList.contains('show')`));
  assert.strictEqual(await host.run(`document.getElementById('settings').inert && document.getElementById('app').inert`), true, 'el recorte bloquea lo demás');
  await shot(host, 'crop');

  // Cancelar no cambia nada.
  await crop(host, `frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));`);
  await until('recorte cerrado', () => host.run(`!document.getElementById('cropper').classList.contains('show')`));
  assert.strictEqual(await host.run(`JSON.parse(localStorage.getItem('b2b')).profile.photo`), '', 'cancelar no guarda la foto');

  // Sin tocar nada se centra: el centro de la foto es el verde.
  await pickPhoto(host, 'photoFile');
  await until('recorte abierto', () => host.run(`document.getElementById('cropper').classList.contains('show')`));
  await host.click('cropSave');
  await until('foto guardada', () => host.run(`${savedPhoto}.startsWith('data:image/jpeg')`));
  let color = await centerColor(host, savedPhoto);
  assert.deepStrictEqual(color.size, [160, 160], 'la foto sale cuadrada de 160 px');
  assert.ok(color.length < 40000, 'la foto pesa poco');
  assert.ok(color.g > color.r + 80 && color.g > color.b + 80, `centrada debería ser verde: ${JSON.stringify(color)}`);

  // Acercando y moviéndola, se puede elegir otra zona (la azul de la derecha).
  await pickPhoto(host, 'photoFile');
  await until('recorte abierto', () => host.run(`document.getElementById('cropper').classList.contains('show')`));
  await crop(host, `zoom.value = 400; zoom.dispatchEvent(new Event('input'));
    for (let i = 0; i < 60; i += 1) frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));`);
  await host.click('cropSave');
  await until('foto movida', async () => (await centerColor(host, savedPhoto)).b > 150);
  color = await centerColor(host, savedPhoto);
  assert.ok(color.b > color.r + 80 && color.b > color.g + 80, `movida debería ser azul: ${JSON.stringify(color)}`);
  assert.strictEqual(await host.run(`document.getElementById('settings').inert`), false, 'al cerrar el recorte vuelve la interacción');
  await until('el amigo ve la foto', () => guest.run(`!document.getElementById('friendImg').hidden && document.getElementById('friendOrb').classList.contains('has-photo')`));
  await shot(host, 'profile');
  await host.click('photoRemove');
  await until('el amigo ya no ve foto', () => guest.run(`document.getElementById('friendImg').hidden`));
  await host.run(`document.querySelector('#settings [data-close]').click()`);
  console.log('ok  la foto se coloca dentro del círculo (mover, zoom, cancelar), se guarda y la ve el otro lado');

  await host.click('muteMe');
  assert.strictEqual(await host.run(`document.getElementById('muteMe').getAttribute('aria-pressed')`), 'true');
  await sleep(1500);
  const heard = await guest.run(`(async () => {
    const stream = document.getElementById('remoteAudio').srcObject;
    const track = stream.getAudioTracks()[0];
    return track.muted || document.getElementById('friendMeter').style.width;
  })()`);
  console.log(`ok  silenciarse no corta la conexión (${heard === true ? 'pista en silencio' : `medidor ${heard}`})`);
  await host.click('muteMe');

  await shot(host, 'connected');

  // Elegir el cable como salida silencia la app para no crear un bucle.
  await host.run(`const o = document.getElementById('output'); o.value = 'bhout'; o.dispatchEvent(new Event('change'))`);
  await until('aviso de bucle', async () => (await host.text('outputHint')).startsWith('Salida silenciada'));
  console.log('ok  avisa y silencia si la salida es el cable virtual');

  // Cambiar de entrada en plena sesión no corta la conexión.
  await host.run(`const s = document.getElementById('input'); s.value = 'mic'; s.dispatchEvent(new Event('change'))`);
  await until('aviso de micrófono', async () => (await host.text('inputHint')).includes('micrófono'));
  await sleep(1500);
  assert.strictEqual(await guest.text('status'), 'Conectados');
  console.log('ok  cambiar de entrada no corta la conexión');

  await guest.click('leave');
  await until('el anfitrión vuelve a esperar', async () => (await host.text('status')) === 'Esperando a tu amigo');
  await guest.run(`document.getElementById('join').click()`);
  await until('reconexión', async () => (await host.text('status')) === 'Conectados');
  console.log('ok  se puede salir y volver a entrar');

  await host.click('leave');
  await until('el invitado se entera', async () => (await guest.text('status')) === 'Sin conectar');
  console.log('ok  si el anfitrión cierra, el otro lo sabe');

  assert.deepStrictEqual(errors, [], 'errores en la consola');
}

app.on('window-all-closed', () => {});
app.whenReady()
  .then(main)
  .then(() => app.exit(0))
  .catch((err) => {
    console.error(err.message, errors);
    app.exit(1);
  });
