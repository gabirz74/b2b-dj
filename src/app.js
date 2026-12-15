'use strict';

/* global Peer, B2BLib, B2BUI */

const $ = (id) => document.getElementById(id);
const bridge = window.b2b; // solo existe dentro de la app de escritorio
const isWindows = navigator.userAgent.includes('Windows');
const params = new URLSearchParams(location.search);
const ROOM_PREFIX = 'b2bdj-';
// Solo para que los dos ordenadores se encuentren: el audio va directo entre ellos.
const PEER_OPTIONS = {
  config: { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] },
};
const QUALITY_BITRATE = { alta: 256000, normal: 128000, ahorro: 64000 };

// ---------- Ajustes guardados ----------

const DEFAULTS = { chime: true, onTop: false, quality: 'alta', updates: true, overlay: 'auto', overlayOpacity: 92, shortcut: true };
const settings = JSON.parse(localStorage.getItem('b2b') || '{}');
const pref = (key) => settings[key] ?? DEFAULTS[key];
const persist = () => localStorage.setItem('b2b', JSON.stringify(settings));
const save = (key, value) => {
  settings[key] = value;
  persist();
};

// Versiones anteriores guardaban nombre y foto sueltos: se aprovechan para rellenar la bienvenida.
const legacyProfile = { name: settings.name || '', photo: settings.photo || '' };
for (const old of ['name', 'photo', 'google']) delete settings[old];
persist();

// ---------- Grafo de audio ----------

const ctx = new AudioContext({ latencyHint: 'interactive' });
const monitorGain = ctx.createGain();
const monitorDelay = ctx.createDelay(1);
const friendGain = ctx.createGain();
const outputBus = ctx.createGain();
outputBus.gain.value = 0; // a 0 hasta tener una salida sin bucle
const inputAnalyser = ctx.createAnalyser();
const friendAnalyser = ctx.createAnalyser();
monitorDelay.connect(monitorGain);
monitorGain.connect(outputBus);
friendGain.connect(outputBus);
outputBus.connect(ctx.destination);

let inputStream = null;
let inputSource = null;
let inputId = '';
let friendSource = null;
let devices = [];
let muteSend = false;
let muteFriend = false;

let peer = null;
let link = null; // canal de datos con el amigo
let call = null; // audio con el amigo
let hosting = false;
let lastStats = null;
let friendName = '';
let friendPhoto = '';
const analyzers = {};
const readings = { me: null, friend: null };
const factors = { me: 1, friend: 1 };
let syncOn = false;
let friendSync = false;
let myIncoming = 0; // retraso estimado del audio que me llega
let peerIncoming = null; // el que le llega a mi amigo, que él me cuenta
let appliedDelay = 0;

const gainFor = (value) => (value / 100) ** 2;

function applyGains() {
  friendGain.gain.value = muteFriend ? 0 : gainFor(Number($('friend').value));
  monitorGain.gain.value = gainFor(Number($('monitor').value));
}

function setChip(chip, pressed, onIcon, onText, offIcon, offText) {
  chip.setAttribute('aria-pressed', String(pressed));
  chip.querySelector('use').setAttribute('href', `#${pressed ? onIcon : offIcon}`);
  chip.querySelector('span').textContent = pressed ? onText : offText;
}

function applyMuteSend() {
  const track = inputStream?.getAudioTracks()[0];
  if (track) track.enabled = !muteSend;
  setChip($('muteMe'), muteSend, 'i-mic-off', 'Silenciado', 'i-mic', 'Silenciarme');
}

function refreshControls() {
  const ready = Boolean(inputStream);
  $('create').disabled = !ready;
  $('join').disabled = !ready || B2BLib.normalizeCode($('joinCode').value).length !== B2BLib.CODE_LENGTH;
}

async function openInput(deviceId) {
  const stream = deviceId
    ? await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: { exact: deviceId },
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 2,
        },
      })
    : null;

  inputSource?.disconnect();
  inputStream?.getTracks().forEach((t) => t.stop());
  inputStream = stream;
  inputSource = null;
  inputId = deviceId;

  if (stream) {
    inputSource = ctx.createMediaStreamSource(stream);
    inputSource.connect(inputAnalyser);
    inputSource.connect(monitorDelay);
    analyzers.me?.attach(inputSource);
    applyMuteSend();
    const sender = call?.peerConnection?.getSenders().find((s) => s.track?.kind === 'audio');
    await sender?.replaceTrack(stream.getAudioTracks()[0]);
  }
  refreshControls();
}

async function setOutput(deviceId) {
  const device = devices.find((d) => d.kind === 'audiooutput' && d.deviceId === deviceId);
  const loops = Boolean(device) && B2BLib.isLoopRisk(device.label);
  outputBus.gain.value = 0;

  let hint = '';
  if (!device) {
    hint = 'Elige por dónde quieres oír a tu amigo.';
  } else if (loops) {
    hint = 'Salida silenciada: por el cable virtual, lo que oyes volvería a tu amigo. Elige la mesa o los altavoces.';
  } else {
    try {
      await ctx.setSinkId(deviceId === 'default' ? '' : deviceId);
      outputBus.gain.value = 1;
      if (isWindows && /flx4/i.test(device.label)) {
        hint = 'Si Rekordbox está usando la FLX4, no sonará por aquí. Elige la salida del PC.';
      }
    } catch {
      hint = 'No se puede usar esta salida: puede que Rekordbox la tenga ocupada. Elige otra.';
    }
  }
  $('outputHint').textContent = hint;
  $('outputHint').classList.toggle('warn', Boolean(hint));
}

function fillSelect(select, list, selectedId, placeholder) {
  select.replaceChildren();
  select.add(new Option(placeholder, ''));
  for (const d of list) select.add(new Option(d.label || 'Dispositivo sin nombre', d.deviceId));
  select.value = list.some((d) => d.deviceId === selectedId) ? selectedId : '';
  select.dispatchEvent(new Event('b2b-sync'));
}

// Recupera la elección anterior por nombre; si no, propone la recomendada.
function preferred(kind, savedLabel, fallback) {
  return (devices.find((d) => d.kind === kind && d.label === savedLabel) || fallback(devices))?.deviceId || '';
}

async function changeInput(deviceId) {
  const label = devices.find((d) => d.kind === 'audioinput' && d.deviceId === deviceId)?.label || '';
  let hint = '';
  try {
    await openInput(deviceId);
    if (!deviceId) hint = 'Elige el cable virtual: BlackHole en Mac, CABLE Output en Windows.';
    else if (!B2BLib.isVirtualCable(label)) hint = 'Esto no parece un cable virtual: enviarías el micrófono, no Rekordbox.';
  } catch (err) {
    await openInput('');
    hint = `No se puede abrir esta entrada (${err.name}).`;
  }
  $('inputHint').textContent = hint;
  $('inputHint').classList.toggle('warn', Boolean(hint));
}

async function refreshDevices() {
  devices = await navigator.mediaDevices.enumerateDevices();
  const inputs = devices.filter((d) => d.kind === 'audioinput');
  const outputs = devices.filter((d) => d.kind === 'audiooutput');

  const wantedInput = preferred('audioinput', settings.input, B2BLib.defaultInput);
  const wantedOutput = preferred('audiooutput', settings.output, (all) => B2BLib.defaultOutput(all, isWindows));
  fillSelect($('input'), inputs, wantedInput, 'Elige el cable virtual…');
  fillSelect($('output'), outputs, wantedOutput, 'Elige una salida…');

  // Reabrir la entrada corta el audio un instante: solo si ha cambiado o se ha perdido.
  const alive = inputStream?.getAudioTracks()[0].readyState === 'live';
  if ($('input').value !== inputId || !alive) await changeInput($('input').value);
  await setOutput($('output').value);
}

// ---------- Personas ----------

const clean = (text, max) => String(text ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const profile = () => settings.profile || null;
const saveProfile = (patch) => save('profile', { ...profile(), ...patch });
// La app te llama por tu nombre; tu amigo te ve por tu nombre de usuario.
const myName = () => clean(profile()?.name, 24) || 'Tú';
const myUser = () => profile()?.username || '';
const myPhoto = () => profile()?.photo || '';
const friendDisplay = () => (friendName ? `@${friendName}` : 'Tu amigo');
const initialOf = (name) => (name.match(/[\p{L}\p{N}]/u)?.[0] || '?').toUpperCase();

function renderPeople() {
  $('myName').textContent = myName();
  $('meInitial').textContent = initialOf(myName());
  const present = call?.peerConnection?.connectionState === 'connected';
  $('friendName').textContent = friendDisplay();
  $('friendLabel').textContent = friendDisplay();
  $('friendInitial').textContent = !present ? '?' : friendName ? initialOf(friendName) : '♪';
  showPhoto($('friendImg'), $('friendOrb'), present ? friendPhoto : '');
  $('friendOrb').dataset.present = String(present);
  $('muteFriend').disabled = !present;
  $('deckMeName').textContent = myName();
  $('deckFriendName').textContent = friendDisplay();
  const chatReady = Boolean(link?.open);
  $('chatInput').disabled = !chatReady;
  $('chatForm').querySelector('button').disabled = !chatReady;
}

// ---------- Sala y conexión ----------

const sdpTransform = (sdp) => B2BLib.tuneOpus(sdp);
const notify = (text, kind) => B2BUI.toast(text, { kind, duration: kind === 'error' ? 9000 : 5000 });

function setStatus(state, text) {
  $('status').dataset.state = state;
  $('statusText').textContent = text;
  document.body.dataset.state = state;
  $('link').dataset.state = state;
  if (state !== 'connected') {
    $('linkText').textContent = state === 'waiting' ? text : 'Sin conexión';
    $('quality').dataset.level = '0';
  }
}

function renderCode(code) {
  $('roomCode').replaceChildren(...[...code].map((char, i) => {
    const span = document.createElement('span');
    span.textContent = char;
    span.style.animationDelay = `${i * 45}ms`;
    return span;
  }));
}

function showRoom(code) {
  if (code) renderCode(code);
  else $('roomCode').replaceChildren();
  $('lobbyView').classList.toggle('active', !code);
  $('lobbyView').inert = Boolean(code);
  $('roomView').classList.toggle('active', Boolean(code));
  $('roomView').inert = !code;
}

function newPeer(id) {
  const p = id ? new Peer(id, PEER_OPTIONS) : new Peer(PEER_OPTIONS);
  p.on('disconnected', () => {
    // Se ha caído el servidor de salas; el audio ya conectado sigue funcionando.
    setTimeout(() => { if (peer === p && !p.destroyed) p.reconnect(); }, 2000);
  });
  p.on('error', (err) => {
    if (peer !== p) return undefined;
    if (err.type === 'unavailable-id' && hosting) return createRoom();
    if (err.type === 'peer-unavailable') {
      leave();
      return notify('No hay ninguna sala abierta con ese código.', 'error');
    }
    if (!call) {
      leave();
      return notify(`No se ha podido conectar (${err.type}). Revisa internet e inténtalo otra vez.`, 'error');
    }
    return undefined;
  });
  return p;
}

function createRoom() {
  leave();
  hosting = true;
  const code = B2BLib.makeRoomCode(crypto.getRandomValues(new Uint8Array(B2BLib.CODE_LENGTH)));
  setStatus('waiting', 'Creando sala…');
  peer = newPeer(ROOM_PREFIX + code);
  peer.on('open', () => {
    showRoom(code);
    if (!call) setStatus('waiting', 'Esperando a tu amigo');
  });
  // Solo se admite a una persona.
  peer.on('connection', (conn) => {
    if (link) return conn.on('open', () => conn.close());
    return useLink(conn);
  });
  peer.on('call', (incoming) => {
    if (incoming.peer !== link?.peer || call) return incoming.close();
    incoming.answer(inputStream, { sdpTransform });
    return useCall(incoming);
  });
}

function joinRoom(code) {
  leave();
  hosting = false;
  showRoom(code);
  setStatus('waiting', 'Conectando…');
  peer = newPeer();
  peer.on('open', () => {
    if (link) return;
    const conn = peer.connect(ROOM_PREFIX + code, { reliable: true });
    useLink(conn);
    conn.on('open', () => useCall(peer.call(conn.peer, inputStream, { sdpTransform })));
  });
}

function sendHello() {
  // 'name' lleva el nombre de usuario: así lo entienden también las versiones anteriores.
  sendLink({ t: 'hello', name: myUser(), photo: myPhoto() });
}

function sendLink(message) {
  if (link?.open) link.send(message);
}

function useLink(conn) {
  link = conn;
  const hello = () => {
    sendHello();
    renderPeople();
  };
  if (conn.open) hello(); else conn.on('open', hello);
  conn.on('data', handleData);
  conn.on('close', () => { if (link === conn) friendLeft(); });
}

function handleData(data) {
  if (!data || typeof data !== 'object') return;
  if (data.t === 'hello') {
    friendName = B2BLib.normalizeUsername(clean(data.name, 24));
    friendPhoto = B2BLib.isValidPhoto(data.photo) ? data.photo : '';
    renderPeople();
  } else if (data.t === 'sync') {
    friendSync = Boolean(data.on);
    applySync();
  } else if (data.t === 'lat') {
    peerIncoming = Number.isFinite(data.ms) ? Math.max(0, Math.min(2000, data.ms)) : null;
  } else if (data.t === 'chat') {
    const text = clean(data.text, 500);
    if (text) addMessage('them', text);
  }
}

function useCall(next) {
  call = next;
  let announced = false;
  next.on('stream', (stream) => {
    if (call !== next) return;
    // Chromium solo entrega audio remoto a Web Audio si además hay un <audio> con él.
    $('remoteAudio').srcObject = stream;
    friendSource?.disconnect();
    friendSource = ctx.createMediaStreamSource(stream);
    friendSource.connect(friendAnalyser);
    friendSource.connect(friendGain);
    analyzers.friend?.attach(friendSource);
    ctx.resume();
  });
  next.on('close', () => { if (call === next) friendLeft(); });

  const pc = next.peerConnection;
  pc.addEventListener('connectionstatechange', async () => {
    if (call !== next) return;
    if (pc.connectionState === 'connected') {
      setStatus('connected', 'Conectados');
      $('linkText').textContent = 'Conectados';
      renderPeople();
      await tuneSender(pc);
      applyBuffer();
      if (!announced) {
        announced = true;
        if (pref('chime')) playChime();
        notify(`${friendDisplay()} está conectado.`, 'ok');
      }
    } else if (pc.connectionState === 'disconnected') {
      setStatus('waiting', 'Conexión inestable…');
    } else if (pc.connectionState === 'failed') {
      friendLeft();
      notify('Se ha perdido la conexión con tu amigo.', 'error');
    }
  });
}

async function tuneSender(pc = call?.peerConnection) {
  const sender = pc?.getSenders().find((s) => s.track?.kind === 'audio');
  if (!sender) return;
  const parameters = sender.getParameters();
  if (!parameters.encodings?.length) return;
  parameters.encodings[0].maxBitrate = QUALITY_BITRATE[pref('quality')] || QUALITY_BITRATE.alta;
  parameters.encodings[0].priority = 'high';
  parameters.encodings[0].networkPriority = 'high';
  await sender.setParameters(parameters);
}

function dropFriend() {
  const [oldCall, oldLink] = [call, link];
  call = null;
  link = null;
  friendName = '';
  friendPhoto = '';
  oldCall?.close();
  oldLink?.close();
  friendSource?.disconnect();
  friendSource = null;
  analyzers.friend?.detach();
  friendSync = false;
  peerIncoming = null;
  $('remoteAudio').srcObject = null;
  lastStats = null;
  muteFriend = false;
  setChip($('muteFriend'), false, 'i-vol-off', 'Silenciado', 'i-vol', 'Silenciar');
  applyGains();
  for (const id of ['delay', 'ping', 'bufferNow', 'glitches']) $(id).textContent = '–';
  renderPeople();
  renderRhythm();
  applySync();
}

function leave() {
  const old = peer;
  peer = null;
  dropFriend();
  old?.destroy();
  showRoom('');
  setStatus('idle', 'Sin conectar');
}

function friendLeft() {
  if (!hosting) {
    leave();
    notify('Tu amigo ha cerrado la sala.', 'info');
    return;
  }
  const name = friendDisplay();
  dropFriend();
  setStatus('waiting', 'Esperando a tu amigo');
  notify(`${name} se ha ido de la sala.`, 'info');
}

// ---------- Retraso, calidad y búfer ----------

function applyBuffer() {
  const ms = Number($('buffer').value);
  for (const receiver of call?.peerConnection?.getReceivers() || []) {
    // 0 = automático (lo decide la conexión).
    receiver.jitterBufferTarget = ms || null;
  }
}

function qualityOf(pingMs, lossPercent) {
  if (lossPercent > 5 || pingMs > 250) return [1, 'Conexión mala'];
  if (lossPercent > 2 || pingMs > 150) return [2, 'Conexión justa'];
  if (lossPercent > 0.5 || pingMs > 80) return [3, 'Conexión buena'];
  return [4, 'Conexión excelente'];
}

async function updateStats() {
  const pc = call?.peerConnection;
  if (!pc || pc.connectionState !== 'connected') return;
  let inbound;
  let pair;
  const report = await pc.getStats();
  for (const item of report.values()) {
    if (item.type === 'inbound-rtp' && item.kind === 'audio') inbound = item;
    if (item.type === 'transport') pair = report.get(item.selectedCandidatePairId);
  }
  if (!inbound || call?.peerConnection !== pc) return;

  const now = {
    delay: inbound.jitterBufferDelay || 0,
    count: inbound.jitterBufferEmittedCount || 0,
    concealed: (inbound.concealedSamples || 0) - (inbound.silentConcealedSamples || 0),
    total: inbound.totalSamplesReceived || 0,
  };
  if (lastStats && now.count > lastStats.count) {
    const bufferMs = ((now.delay - lastStats.delay) / (now.count - lastStats.count)) * 1000;
    const pingMs = (pair?.currentRoundTripTime || 0) * 1000;
    const outputMs = (ctx.outputLatency || 0) * 1000;
    const lost = Math.max(0, now.concealed - lastStats.concealed);
    const total = now.total - lastStats.total;
    const lossPercent = total > 0 ? (lost / total) * 100 : 0;

    $('bufferNow').textContent = `${Math.round(bufferMs)} ms`;
    $('ping').textContent = `${Math.round(pingMs)} ms`;
    // Medio ping + búfer + un paquete de 10 ms + la tarjeta de sonido.
    myIncoming = pingMs / 2 + bufferMs + 10 + outputMs;
    $('delay').textContent = `${Math.round(myIncoming)} ms`;
    sendLink({ t: 'lat', ms: Math.round(myIncoming) });
    applySync();
    $('glitches').textContent = total > 0 ? `${lossPercent.toFixed(1)} %` : '–';
    const [level, text] = qualityOf(pingMs, lossPercent);
    $('quality').dataset.level = String(level);
    $('linkText').textContent = text;
  }
  lastStats = now;
}

// ---------- Sonido de aviso ----------

function playChime() {
  const start = ctx.currentTime;
  [659.25, 880].forEach((frequency, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, start + i * 0.14);
    gain.gain.exponentialRampToValueAtTime(0.16, start + i * 0.14 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + i * 0.14 + 0.55);
    osc.connect(gain).connect(outputBus);
    osc.start(start + i * 0.14);
    osc.stop(start + i * 0.14 + 0.6);
  });
}

// ---------- Chat ----------

const chatPanel = B2BUI.createPanel($('chat'), {
  modal: false,
  onOpen: () => {
    $('chatBtn').setAttribute('aria-expanded', 'true');
    $('chatBadge').hidden = true;
    $('chatBadge').textContent = '0';
    $('chatInput').focus();
  },
  onClose: () => $('chatBtn').setAttribute('aria-expanded', 'false'),
});

function addMessage(from, text) {
  const li = document.createElement('li');
  li.className = from;
  const who = document.createElement('b');
  who.textContent = from === 'me' ? myName() : friendDisplay();
  const body = document.createElement('p');
  body.textContent = text;
  li.append(who, body);
  $('chatLog').append(li);
  $('chatLog').scrollTop = $('chatLog').scrollHeight;
  if (from === 'them' && !chatPanel.isOpen()) {
    $('chatBadge').hidden = false;
    $('chatBadge').textContent = String(Math.min(99, Number($('chatBadge').textContent) + 1));
  }
}

$('chatForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = clean($('chatInput').value, 500);
  if (!text || !link?.open) return;
  sendLink({ t: 'chat', text });
  addMessage('me', text);
  $('chatInput').value = '';
});

// ---------- Ajustes ----------

const settingsPanel = B2BUI.createPanel($('settings'), {
  modal: true,
  onOpen: () => $('settingsBtn').setAttribute('aria-expanded', 'true'),
  onClose: () => $('settingsBtn').setAttribute('aria-expanded', 'false'),
});

$('settingsBtn').addEventListener('click', () => (settingsPanel.isOpen() ? settingsPanel.close() : settingsPanel.open($('settingsBtn'))));
$('chatBtn').addEventListener('click', () => (chatPanel.isOpen() ? chatPanel.close() : chatPanel.open($('chatBtn'))));

for (const key of ['chime', 'onTop', 'updates', 'shortcut']) {
  $(key).checked = Boolean(pref(key));
  $(key).addEventListener('change', () => {
    save(key, $(key).checked);
    if (key === 'onTop') bridge?.setAlwaysOnTop($(key).checked);
    if (key === 'shortcut') bridge?.setShortcut($(key).checked);
  });
}
if (!bridge) {
  $('onTopRow').hidden = true;
  $('overlaySection').hidden = true;
}
$('shortcutKeys').textContent = /Mac/i.test(navigator.platform) ? '⌘⌥Y' : 'Ctrl+Alt+Y';

const overlayControl = B2BUI.segmented($('overlay-seg'), (value) => { save('overlay', value); bridge?.setOverlayMode(value); });
overlayControl.set(pref('overlay'));

const qualityControl = B2BUI.segmented($('quality-seg'), (value) => { save('quality', value); tuneSender(); });
qualityControl.set(pref('quality'));

async function checkUpdate({ quiet }) {
  if (!bridge) return;
  const result = await bridge.checkUpdate();
  $('versionText').textContent = `Versión ${result.current}`;
  if (result.newer) {
    B2BUI.toast(`Hay una versión nueva: ${result.latest}.`, {
      kind: 'ok',
      duration: 0,
      action: { label: 'Descargar', run: () => bridge.openExternal(result.url) },
    });
  } else if (!quiet) {
    let text = 'Tienes la última versión.';
    if (result.unavailable || result.none) text = 'Todavía no hay versiones publicadas.';
    if (result.error) text = 'No se ha podido comprobar. Revisa internet.';
    notify(text, result.error ? 'error' : 'info');
  }
}
$('checkUpdate').addEventListener('click', () => checkUpdate({ quiet: false }));

// Se queda el perfil (nombre, usuario y foto). No se recarga la página: la app bloquea cualquier navegación.
const PROFILE_KEYS = ['profile'];

function resetSettings() {
  for (const key of Object.keys(settings)) if (!PROFILE_KEYS.includes(key)) delete settings[key];
  localStorage.setItem('b2b', JSON.stringify(settings));
  for (const key of ['chime', 'onTop', 'updates']) $(key).checked = DEFAULTS[key];
  bridge?.setAlwaysOnTop(DEFAULTS.onTop);
  qualityControl.set(DEFAULTS.quality);
  tuneSender();
  sliders.friend.set(100);
  sliders.monitor.set(0);
  sliders.buffer.set(0);
  sliders.overlayOpacity.set(DEFAULTS.overlayOpacity);
  $('shortcut').checked = DEFAULTS.shortcut;
  bridge?.setShortcut(DEFAULTS.shortcut);
  overlayControl.set(DEFAULTS.overlay);
  bridge?.setOverlayMode(DEFAULTS.overlay);
  $('syncTune').value = 0;
  syncTune();
  showTune();
  applySync();
  refreshDevices();
}

let resetTimer;
function disarmReset() {
  clearTimeout(resetTimer);
  $('reset').classList.remove('confirm');
  $('reset').textContent = 'Restablecer ajustes';
}

$('reset').addEventListener('click', () => {
  if ($('reset').classList.contains('confirm')) {
    disarmReset();
    resetSettings();
    notify('Ajustes restablecidos.', 'ok');
    return;
  }
  $('reset').classList.add('confirm');
  $('reset').textContent = '¿Seguro? Pulsa otra vez';
  resetTimer = setTimeout(disarmReset, 3500);
});

// ---------- Perfil: nombre, usuario y foto ----------

function showPhoto(img, orb, src) {
  if (src) img.src = src; else img.removeAttribute('src');
  img.hidden = !src;
  orb?.classList.toggle('has-photo', Boolean(src));
}

function renderProfile() {
  const photo = myPhoto();
  showPhoto($('avatarImg'), null, photo);
  showPhoto($('meImg'), $('meOrb'), photo);
  $('avatarInitial').textContent = initialOf(myName());
  $('avatarInitial').hidden = Boolean(photo);
  $('photoRemove').disabled = !photo;
  $('profileTitle').textContent = myName();
  $('profileSub').textContent = myUser() ? `@${myUser()} · así te ve tu amigo` : '';
  renderPeople();
}

const loadImage = (src) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error('No se puede leer la imagen.'));
  img.src = src;
});

// Lee el archivo elegido, deja colocarlo dentro del círculo y devuelve la foto de 160 px ('' si se cancela).
async function readPhoto(input) {
  const file = input.files[0];
  input.value = '';
  if (!file) return '';
  if (file.size > 10 * 1024 * 1024) {
    notify('La imagen pesa demasiado (máximo 10 MB).', 'error');
    return '';
  }
  try {
    const src = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('No se puede leer el archivo.'));
      reader.readAsDataURL(file);
    });
    return await B2BUI.cropPhoto(await loadImage(src));
  } catch {
    notify('No se ha podido usar esa imagen. Prueba con una PNG, JPG o WebP.', 'error');
    return '';
  }
}

function setPhoto(dataUrl) {
  saveProfile({ photo: dataUrl });
  renderProfile();
  sendHello();
}

// --- Ajustes del perfil ---

$('avatarBtn').addEventListener('click', () => $('photoFile').click());
$('photoPick').addEventListener('click', () => $('photoFile').click());
$('photoRemove').addEventListener('click', () => setPhoto(''));
$('photoFile').addEventListener('change', async () => {
  const photo = await readPhoto($('photoFile'));
  if (photo) {
    setPhoto(photo);
    notify('Foto actualizada.', 'ok');
  }
});

function syncProfileFields() {
  $('name').value = profile()?.name || '';
  $('username').value = profile()?.username || '';
  $('username').classList.remove('invalid');
  $('usernameHint').textContent = 'Es lo que ve tu amigo, junto a tu foto.';
  $('usernameHint').classList.remove('warn');
}

$('name').addEventListener('input', () => {
  const value = clean($('name').value, 24);
  if (!value) return;
  saveProfile({ name: value });
  renderProfile();
});
$('name').addEventListener('change', () => { $('name').value = profile()?.name || ''; });

let userTimer;
$('username').addEventListener('input', () => {
  const valid = B2BLib.isValidUsername($('username').value);
  $('username').classList.toggle('invalid', !valid);
  $('usernameHint').classList.toggle('warn', !valid);
  $('usernameHint').textContent = valid ? 'Es lo que ve tu amigo, junto a tu foto.' : 'De 3 a 20 letras, números, punto, guion o guion bajo.';
  if (!valid) return;
  saveProfile({ username: B2BLib.normalizeUsername($('username').value) });
  renderProfile();
  clearTimeout(userTimer);
  userTimer = setTimeout(sendHello, 300);
});
$('username').addEventListener('change', syncProfileFields);

let deleteTimer;
function disarmDelete() {
  clearTimeout(deleteTimer);
  $('deleteProfile').classList.remove('confirm');
  $('deleteProfile').textContent = 'Borrar mi perfil';
}
$('deleteProfile').addEventListener('click', () => {
  if (!$('deleteProfile').classList.contains('confirm')) {
    $('deleteProfile').classList.add('confirm');
    $('deleteProfile').textContent = '¿Seguro? Pulsa otra vez';
    deleteTimer = setTimeout(disarmDelete, 3500);
    return;
  }
  disarmDelete();
  leave();
  delete settings.profile;
  persist();
  settingsPanel.close();
  renderProfile();
  openWelcome();
  notify('Tu perfil se ha borrado de este ordenador.', 'info');
});

// --- Pantalla de bienvenida: crear el perfil ---

const draft = { photo: '' };
B2BUI.paintRange($('cropZoom'));

function renderDraftPhoto() {
  showPhoto($('welcomeImg'), null, draft.photo);
  $('welcomeInitial').hidden = Boolean(draft.photo);
  $('welcomeInitial').textContent = initialOf($('welcomeName').value) === '?' ? '?' : initialOf($('welcomeName').value);
  $('welcomeRemove').disabled = !draft.photo;
}

function openWelcome(prefill = {}) {
  $('welcomeName').value = clean(prefill.name, 24);
  $('welcomeUser').value = '';
  $('welcomeName').classList.remove('invalid');
  $('welcomeUser').classList.remove('invalid');
  $('welcomeError').textContent = '';
  draft.photo = B2BLib.isValidPhoto(prefill.photo) ? prefill.photo : '';
  renderDraftPhoto();
  $('welcome').inert = false;
  $('welcome').setAttribute('aria-hidden', 'false');
  $('welcome').classList.add('show');
  $('app').inert = true;
  $(prefill.name ? 'welcomeUser' : 'welcomeName').focus({ preventScroll: true });
}

function closeWelcome() {
  $('welcome').classList.remove('show');
  $('welcome').setAttribute('aria-hidden', 'true');
  $('welcome').inert = true;
  $('app').inert = false;
}

$('welcomeAvatar').addEventListener('click', () => $('welcomeFile').click());
$('welcomePick').addEventListener('click', () => $('welcomeFile').click());
$('welcomeRemove').addEventListener('click', () => { draft.photo = ''; renderDraftPhoto(); });
$('welcomeFile').addEventListener('change', async () => {
  const photo = await readPhoto($('welcomeFile'));
  if (photo) {
    draft.photo = photo;
    renderDraftPhoto();
  }
});
$('welcomeName').addEventListener('input', () => { $('welcomeName').classList.remove('invalid'); renderDraftPhoto(); });
$('welcomeUser').addEventListener('input', () => $('welcomeUser').classList.remove('invalid'));

$('welcomeForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = clean($('welcomeName').value, 24);
  const username = B2BLib.normalizeUsername($('welcomeUser').value);
  let error = '';
  if (!name) {
    error = 'Escribe tu nombre.';
    $('welcomeName').classList.add('invalid');
    $('welcomeName').focus();
  } else if (!B2BLib.isValidUsername(username)) {
    error = 'El nombre de usuario debe tener de 3 a 20 letras, números, punto, guion o guion bajo, sin espacios.';
    $('welcomeUser').classList.add('invalid');
    $('welcomeUser').focus();
  }
  $('welcomeError').textContent = error;
  if (error) return;

  save('profile', { name, username, photo: draft.photo });
  closeWelcome();
  syncProfileFields();
  renderProfile();
  notify(`Te damos la bienvenida, ${name}.`, 'ok');
});

// ---------- Ritmo y tonalidad ----------

async function setupAnalysis() {
  try {
    await MusicAnalyzer.load(ctx);
  } catch {
    $('rhythmCard').hidden = true;
    return;
  }
  analyzers.me = new MusicAnalyzer.Analyzer(ctx, (state) => onReading('me', state));
  analyzers.friend = new MusicAnalyzer.Analyzer(ctx, (state) => onReading('friend', state));
  if (inputSource) analyzers.me.attach(inputSource);
  if (friendSource) analyzers.friend.attach(friendSource);
}

function onReading(who, state) {
  readings[who] = state;
  // Cuando para la música se olvida la corrección ×2 o ÷2: la siguiente canción puede ser otra.
  if (state.silentSeconds >= 5) factors[who] = 1;
  renderRhythm();
}

const shownBpm = (who) => (readings[who]?.bpm && !readings[who].silent ? readings[who].bpm * factors[who] : null);
const shownKey = (who) => (readings[who]?.key && !readings[who].silent ? readings[who].key : null);

function setText(id, text) {
  const el = $(id);
  if (el.textContent !== text) {
    el.textContent = text;
    el.removeAttribute('data-changed');
    void el.offsetWidth;
    el.setAttribute('data-changed', '');
  }
}

function rhythmSummary() {
  const [mine, theirs] = [shownBpm('me'), shownBpm('friend')];
  const relation = Dsp.keyRelation(shownKey('me')?.camelot, shownKey('friend')?.camelot);
  const pitch = mine && theirs ? Dsp.pitchPercent(mine, theirs) : null;
  return { mine, theirs, relation, pitch };
}

function renderRhythm() {
  for (const [who, suffix] of [['me', 'Me'], ['friend', 'Friend']]) {
    const bpm = shownBpm(who);
    const key = shownKey(who);
    setText(`bpm${suffix}`, bpm ? bpm.toFixed(1) : '–');
    setText(`key${suffix}`, key ? key.camelot : '–');
    $(`key${suffix}Name`).textContent = key ? key.label : '';
    const f = factors[who];
    $(`factor${suffix}`).textContent = f === 1 ? '' : f > 1 ? `×${f}` : `÷${1 / f}`;
  }
  const { mine, theirs, relation, pitch } = rhythmSummary();
  if (mine && theirs) {
    const diff = theirs - mine;
    setText('bpmDelta', `${diff >= 0 ? '+' : ''}${diff.toFixed(1)} BPM`);
    $('pitchNeeded').textContent = Math.abs(pitch) < 0.05 ? 'Van al mismo tempo' : `Para igualar, tu pitch ${pitch >= 0 ? '+' : ''}${pitch.toFixed(1)} %`;
  } else {
    setText('bpmDelta', '–');
    $('pitchNeeded').textContent = '';
  }
  $('keyRelation').textContent = relation ? relation.text : 'Sin datos';
  $('keyRelation').dataset.level = relation ? relation.level : 'none';
  pushOverlay();
}

for (const button of document.querySelectorAll('[data-who]')) {
  button.addEventListener('click', () => {
    const who = button.dataset.who;
    factors[who] = Math.min(4, Math.max(0.25, button.dataset.op === 'half' ? factors[who] / 2 : factors[who] * 2));
    renderRhythm();
  });
}

// ---------- Sincronía: oír tu música con el mismo retraso que la de tu amigo ----------

const roundTripMs = () => myIncoming + (peerIncoming ?? myIncoming);
const syncDelayMs = () => Math.max(0, Math.min(900, roundTripMs() + Number($('syncTune').value)));

function applySync() {
  const wanted = syncOn ? syncDelayMs() : 0;
  if (Math.abs(wanted - appliedDelay) > 8 || (wanted === 0) !== (appliedDelay === 0)) {
    monitorDelay.delayTime.setTargetAtTime(wanted / 1000, ctx.currentTime, 0.08);
    appliedDelay = wanted;
  }
  $('roundTrip').textContent = myIncoming ? `${Math.round(roundTripMs())} ms` : '–';
  $('syncDelay').textContent = syncOn ? `${Math.round(wanted)} ms` : 'Desactivado';
  let warning = '';
  if (syncOn && Number($('monitor').value) < 20) warning = 'Tu monitor está casi a cero: no oirás tu música. Súbelo en «Mezcla».';
  else if (syncOn && friendSync) warning = 'Los dos tenéis la sincronía activa: solo debería tenerla quien sale.';
  else if (friendSync) warning = `${friendDisplay()} está sincronizando su sonido: entra tú y no la actives.`;
  $('syncWarning').textContent = warning;
  pushOverlay();
}

$('syncBtn').addEventListener('click', () => {
  syncOn = !syncOn;
  $('syncBtn').setAttribute('aria-pressed', String(syncOn));
  $('syncBtnText').textContent = syncOn ? 'Sincronizando: estoy saliendo' : 'Sincronizar mi sonido';
  sendLink({ t: 'sync', on: syncOn });
  applySync();
});

const syncTune = B2BUI.paintRange($('syncTune'));
if (settings.syncTune !== undefined) $('syncTune').value = settings.syncTune;
syncTune();
const showTune = () => { const v = Number($('syncTune').value); $('syncTuneValue').textContent = `${v > 0 ? '+' : ''}${v} ms`; };
showTune();
$('syncTune').addEventListener('input', () => { showTune(); save('syncTune', Number($('syncTune').value)); applySync(); });

// ---------- Minivisor flotante ----------

let lastOverlay = 0;
let overlayTimer = null;
function pushOverlay() {
  if (!bridge?.overlayState) return;
  // Como mucho cuatro envíos por segundo, pero el último dato siempre llega.
  const wait = 250 - (Date.now() - lastOverlay);
  if (wait > 0) {
    if (!overlayTimer) overlayTimer = setTimeout(() => { overlayTimer = null; pushOverlay(); }, wait);
    return;
  }
  lastOverlay = Date.now();
  const { mine, theirs, relation, pitch } = rhythmSummary();
  bridge.overlayState({
    connected: call?.peerConnection?.connectionState === 'connected',
    me: { name: myName(), bpm: mine, key: shownKey('me')?.camelot || '' },
    friend: { name: friendDisplay(), bpm: theirs, key: shownKey('friend')?.camelot || '' },
    relation: relation || null,
    pitch,
    syncOn,
    friendSync,
    delay: syncOn ? Math.round(appliedDelay) : null,
  });
}

// ---------- Controles principales ----------

function bindSlider(id, apply, format) {
  const input = $(id);
  if (settings[id] !== undefined) input.value = settings[id];
  const fill = B2BUI.paintRange(input);
  const update = () => {
    $(`${id}Value`).textContent = format(Number(input.value));
    apply();
  };
  input.addEventListener('input', () => { update(); save(id, Number(input.value)); });
  fill();
  update();
  return { set(value) { input.value = value; fill(); update(); } };
}

const sliders = {
  friend: bindSlider('friend', applyGains, (v) => `${v} %`),
  monitor: bindSlider('monitor', () => { applyGains(); applySync(); }, (v) => `${v} %`),
  buffer: bindSlider('buffer', applyBuffer, (v) => (v ? `${v} ms` : 'Auto')),
  overlayOpacity: bindSlider('overlayOpacity', () => bridge?.setOverlayOpacity($('overlayOpacity').value), (v) => `${v} %`),
};

B2BUI.enhanceSelect($('input'));
B2BUI.enhanceSelect($('output'));

$('input').addEventListener('change', async (e) => {
  await changeInput(e.target.value);
  save('input', e.target.value ? e.target.selectedOptions[0].text : '');
});
$('output').addEventListener('change', async (e) => {
  await setOutput(e.target.value);
  save('output', e.target.value ? e.target.selectedOptions[0].text : '');
  ctx.resume();
});

$('beep').addEventListener('click', () => {
  ctx.resume();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = 660;
  gain.gain.setValueAtTime(0.15, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
  osc.connect(gain).connect(outputBus);
  osc.start();
  osc.stop(ctx.currentTime + 0.5);
});

$('muteMe').addEventListener('click', () => { muteSend = !muteSend; applyMuteSend(); });
$('muteFriend').addEventListener('click', () => {
  muteFriend = !muteFriend;
  setChip($('muteFriend'), muteFriend, 'i-vol-off', 'Silenciado', 'i-vol', 'Silenciar');
  applyGains();
});

$('create').addEventListener('click', () => { ctx.resume(); createRoom(); });
$('join').addEventListener('click', () => { ctx.resume(); joinRoom(B2BLib.normalizeCode($('joinCode').value)); });
$('joinCode').addEventListener('input', refreshControls);
$('joinCode').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !$('join').disabled) $('join').click(); });
$('leave').addEventListener('click', leave);

let copyTimer;
$('copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('roomCode').textContent);
  $('copy').classList.add('done');
  $('copy').querySelector('use').setAttribute('href', '#i-check');
  $('copy').querySelector('span').textContent = 'Copiado';
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => {
    $('copy').classList.remove('done');
    $('copy').querySelector('use').setAttribute('href', '#i-copy');
    $('copy').querySelector('span').textContent = 'Copiar';
  }, 1600);
});
window.addEventListener('beforeunload', () => peer?.destroy());

// ---------- Medidores ----------

const buffers = new Map();
function level(analyser) {
  if (!buffers.has(analyser)) buffers.set(analyser, new Float32Array(analyser.fftSize));
  const data = buffers.get(analyser);
  analyser.getFloatTimeDomainData(data);
  let peak = 0;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  if (peak === 0) return 0;
  return Math.max(0, Math.min(1, 1 + (20 * Math.log10(peak)) / 48)); // de -48 a 0 dB
}

let myLevel = 0;
let friendLevel = 0;
setInterval(() => {
  const mine = level(inputAnalyser);
  const theirs = level(friendAnalyser);
  myLevel = Math.max(mine, myLevel * 0.82);
  friendLevel = Math.max(theirs, friendLevel * 0.82);
  $('inputMeter').style.width = `${mine * 100}%`;
  $('friendMeter').style.width = `${theirs * 100}%`;
  $('meOrb').style.setProperty('--level', muteSend ? '0' : myLevel.toFixed(3));
  $('friendOrb').style.setProperty('--level', muteFriend ? '0' : friendLevel.toFixed(3));
}, 50);
setInterval(updateStats, 1000);

// ---------- Arranque ----------

async function start() {
  refreshControls();
  renderProfile();
  showRoom('');
  try {
    // Sin permiso, el sistema no da los nombres de los dispositivos.
    const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
    probe.getTracks().forEach((t) => t.stop());
  } catch {
    B2BUI.toast('B2B DJ no tiene permiso para leer el audio. Actívalo en los ajustes de privacidad (Micrófono) y vuelve a abrir la app.', { kind: 'error', duration: 0 });
  }
  await refreshDevices();
  navigator.mediaDevices.addEventListener('devicechange', refreshDevices);
  setupAnalysis();
}

async function boot() {
  B2BUI.mountLogos();
  bridge?.getVersion().then((v) => { $('versionText').textContent = `Versión ${v}`; });
  if (pref('onTop')) bridge?.setAlwaysOnTop(true);
  bridge?.setOverlayMode(pref('overlay'));
  bridge?.setOverlayOpacity(pref('overlayOpacity'));
  bridge?.setShortcut(pref('shortcut'));
  bridge?.onOverlayAction?.((action) => { if (action?.type === 'sync') $('syncBtn').click(); });
  const splashDone = B2BUI.splash({ skip: params.get('splash') === '0' });
  const started = start();
  await splashDone;
  document.body.classList.replace('booting', 'ready');
  syncProfileFields();
  renderProfile();
  if (!profile()) openWelcome(legacyProfile);
  await started;
  if (pref('updates')) checkUpdate({ quiet: true });
}

boot();
