'use strict';

// Sustituye los dispositivos reales: cada lado "pincha" dos tonos, uno por canal,
// y la salida es nula. La prueba no toca el sonido del ordenador.
const [left, right] = process.argv.find((a) => a.startsWith('--tones=')).slice(8).split(',').map(Number);

const devices = [
  { kind: 'audioinput', deviceId: 'mic', label: 'Micrófono del MacBook Air' },
  { kind: 'audioinput', deviceId: 'bh', label: 'BlackHole 2ch (Virtual)' },
  { kind: 'audiooutput', deviceId: 'default', label: 'Default - BlackHole 2ch (Virtual)' },
  { kind: 'audiooutput', deviceId: 'bhout', label: 'BlackHole 2ch (Virtual)' },
  { kind: 'audiooutput', deviceId: 'flx', label: 'DDJ-FLX4' },
];

window.__bridge = { onTop: null };
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
window.b2b = {
  googleAvailable: async () => true,
  googleSignIn: async () => ({ ok: true, name: 'Lucía Pérez', photo: PIXEL }),
  getVersion: async () => '0.0.0-test',
  setAlwaysOnTop: async (on) => { window.__bridge.onTop = on; },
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
  const merger = toneContext.createChannelMerger(2);
  [left, right].forEach((frequency, channel) => {
    const osc = toneContext.createOscillator();
    const gain = toneContext.createGain();
    osc.frequency.value = frequency;
    gain.gain.value = 0.3;
    osc.connect(gain).connect(merger, 0, channel);
    osc.start();
  });
  const destination = toneContext.createMediaStreamDestination();
  merger.connect(destination);
  return destination.stream;
};
