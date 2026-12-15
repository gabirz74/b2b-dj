'use strict';

const test = require('node:test');
const assert = require('node:assert');
const lib = require('../src/lib.js');

test('el código de sala no usa caracteres que se confunden y se normaliza', () => {
  const code = lib.makeRoomCode(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 255]));
  assert.strictEqual(code.length, 8);
  assert.ok(!/[O0I1]/.test(code));
  assert.strictEqual(lib.normalizeCode(' ab-cd efgh '), 'ABCDEFGH');
});

test('Opus se configura en estéreo y con bitrate alto, sin duplicar parámetros', () => {
  const sdp = 'a=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=1\r\n';
  const out = lib.tuneOpus(sdp);
  assert.match(out, /stereo=1;sprop-stereo=1;maxaveragebitrate=256000;usedtx=0\r\na=ptime:10\r\n/);
  assert.strictEqual(out.match(/minptime/g).length, 1);
});

const device = (kind, deviceId, label) => ({ kind, deviceId, label });

test('como entrada solo propone un cable virtual, nunca un micrófono', () => {
  const mic = device('audioinput', 'mic', 'Micrófono del MacBook Air');
  const cable = device('audioinput', 'bh', 'BlackHole 2ch (Virtual)');
  assert.strictEqual(lib.defaultInput([mic, cable]), cable);
  assert.strictEqual(lib.defaultInput([mic]), undefined);
});

test('una salida que devolvería el audio cuenta como bucle', () => {
  assert.ok(lib.isLoopRisk('rekordbox Aggregate Device (Aggregate)'));
  assert.ok(lib.isLoopRisk('Default - BlackHole 2ch (Virtual)'));
  assert.ok(!lib.isLoopRisk('DDJ-FLX4'));
});

test('compara versiones número a número', () => {
  assert.ok(lib.isNewer('1.10.0', '1.9.2'));
  assert.ok(lib.isNewer('v0.3.0', '0.2.9'));
  assert.ok(!lib.isNewer('0.2.0', '0.2.0'));
  assert.ok(!lib.isNewer('0.1.9', '0.2.0'));
});

test('solo acepta fotos incrustadas pequeñas y de formatos seguros', () => {
  const ok = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  assert.ok(lib.isValidPhoto(ok));
  assert.ok(!lib.isValidPhoto('https://ejemplo.com/foto.jpg'));
  assert.ok(!lib.isValidPhoto('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='));
  assert.ok(!lib.isValidPhoto('data:image/jpeg;base64,AAAA" onerror="x'));
  assert.ok(!lib.isValidPhoto(`data:image/png;base64,${'A'.repeat(40001)}`));
  assert.ok(!lib.isValidPhoto(42));
});

test('el nombre de usuario admite letras, números, punto, guion y guion bajo', () => {
  assert.strictEqual(lib.normalizeUsername('  @alex_dj '), 'alex_dj');
  for (const ok of ['dj.ana', 'ana-01', 'Ana_Dj', '@abc', 'a'.repeat(20)]) assert.ok(lib.isValidUsername(ok), ok);
  for (const bad of ['ab', 'a'.repeat(21), 'con espacio', 'ñandú', 'a<b>c', '', '@@']) assert.ok(!lib.isValidUsername(bad), bad);
});

test('salida: FLX4 en Mac, salida del PC en Windows, nunca el cable', () => {
  const outputs = [
    device('audiooutput', 'default', 'Default - CABLE Input (VB-Audio Virtual Cable)'),
    device('audiooutput', 'cable', 'CABLE Input (VB-Audio Virtual Cable)'),
    device('audiooutput', 'flx', 'DDJ-FLX4'),
    device('audiooutput', 'pc', 'Altavoces (Realtek Audio)'),
  ];
  assert.strictEqual(lib.defaultOutput(outputs, false).deviceId, 'flx');
  assert.strictEqual(lib.defaultOutput(outputs, true).deviceId, 'pc');
});
