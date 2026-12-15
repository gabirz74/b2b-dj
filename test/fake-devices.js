'use strict';

// Sustituye los dispositivos reales: cada lado "pincha" dos tonos, uno por canal,
// y la salida es nula. La prueba no toca el sonido del ordenador.
const [left, right] = process.argv.find((a) => a.startsWith('--tones=')).slice(8).split(',').map(Number);

window.__synth = require('./synth.js');

const devices = [
  { kind: 'audioinput', deviceId: 'mic', label: 'Micrófono del MacBook Air' },
  { kind: 'audioinput', deviceId: 'bh', label: 'BlackHole 2ch (Virtual)' },
  { kind: 'audiooutput', deviceId: 'default', label: 'Default - BlackHole 2ch (Virtual)' },
  { kind: 'audiooutput', deviceId: 'bhout', label: 'BlackHole 2ch (Virtual)' },
  { kind: 'audiooutput', deviceId: 'flx', label: 'DDJ-FLX4' },
];

window.__bridge = { onTop: null };
window.b2b = {
  getVersion: async () => '0.0.0-test',
  setAlwaysOnTop: async (on) => { window.__bridge.onTop = on; },
  setOverlayMode: async (mode) => { window.__bridge.overlayMode = mode; },
  setOverlayOpacity: async () => {},
  setShortcut: async (on) => { window.__bridge.shortcut = on; },
  overlayState: async (state) => { window.__bridge.overlay = state; },
  onOverlayAction: (callback) => { window.__bridge.overlayAction = callback; },
  checkUpdate: async () => ({ current: '0.0.0-test', none: true }),
  openExternal: async () => {},
};

const realSetSinkId = AudioContext.prototype.setSinkId;
window.__sinks = [];
AudioContext.prototype.setSinkId = function setSinkId(id) {
  window.__sinks.push(id);
  return realSetSinkId.call(this, { type: 'none' });
};

const toneContext = new AudioContext({ sinkId: { type: 'none' } });

navigator.mediaDevices.enumerateDevices = async () => devices;
navigator.mediaDevices.getUserMedia = async () => {
  await toneContext.resume();
  window.__fake.gains = [];
  const merger = toneContext.createChannelMerger(2);
  [left, right].forEach((frequency, channel) => {
    const osc = toneContext.createOscillator();
    const gain = toneContext.createGain();
    osc.frequency.value = frequency;
    gain.gain.value = 0.3;
    window.__fake.gains.push(gain);
    osc.connect(gain).connect(merger, 0, channel);
    osc.start();
  });
  const destination = toneContext.createMediaStreamDestination();
  merger.connect(destination);
  window.__fake.destination = destination;
  return destination.stream;
};

// Música de prueba: se activa desde la prueba cuando hace falta (bombo, caja, hi-hat y un acorde en bucle).
window.__fake = {
  gains: [],
  tonesOff() { window.__fake.gains.forEach((g) => { g.gain.value = 0; }); },
  async beat(bpm, chordHz) {
    const { render, SAMPLE_RATE } = window.__synth;
    const audio = render({ bpm, seconds: (16 * 60) / bpm, pattern: 'house', chord: chordHz, seed: 4 });
    const buffer = toneContext.createBuffer(1, audio.length, SAMPLE_RATE);
    buffer.copyToChannel(audio, 0);
    const source = toneContext.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.connect(window.__fake.destination);
    source.start();
  },
};
