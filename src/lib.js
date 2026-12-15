'use strict';

// Funciones sin estado, usadas por la app y por las pruebas.
const B2BLib = (() => {
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I
  const CODE_LENGTH = 8;

  function makeRoomCode(randomBytes) {
    return Array.from(randomBytes.slice(0, CODE_LENGTH), (b) => ALPHABET[b % ALPHABET.length]).join('');
  }

  function normalizeCode(text) {
    return String(text).toUpperCase().split('').filter((c) => ALPHABET.includes(c)).join('').slice(0, CODE_LENGTH);
  }

  // Opus para música: estéreo, bitrate alto, sin silencios recortados y paquetes de 10 ms.
  function tuneOpus(sdp) {
    const match = sdp.match(/a=rtpmap:(\d+) opus\/48000\/2/i);
    if (!match) return sdp;
    const payload = match[1];
    const wanted = {
      minptime: '10',
      useinbandfec: '1',
      stereo: '1',
      'sprop-stereo': '1',
      maxaveragebitrate: '256000',
      usedtx: '0',
    };
    const fmtp = new RegExp(`a=fmtp:${payload} ([^\r\n]*)`);
    return sdp.replace(fmtp, (_line, params) => {
      const merged = new Map(params.split(';').filter(Boolean).map((p) => p.trim().split('=')));
      for (const [key, value] of Object.entries(wanted)) merged.set(key, value);
      const text = [...merged].map(([k, v]) => `${k}=${v}`).join(';');
      return `a=fmtp:${payload} ${text}\r\na=ptime:10`;
    });
  }

  const isVirtualCable = (label = '') => /blackhole|vb-audio|cable (input|output)|vb-cable/i.test(label);

  // Salidas por las que lo que oyes podría volver a enviarse. El dispositivo agregado
  // que crea Rekordbox incluye el cable virtual.
  const isLoopRisk = (label = '') => isVirtualCable(label) || /aggregate|agregado|multi-output|salida múltiple/i.test(label);

  // Nunca elige un micrófono por su cuenta: solo un cable virtual.
  function defaultInput(devices) {
    return devices.find((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && isVirtualCable(d.label));
  }

  // Mac: la FLX4. Windows: la salida del PC, porque Rekordbox se queda la FLX4.
  function defaultOutput(devices, isWindows) {
    const outputs = devices.filter((d) => d.kind === 'audiooutput' && !isLoopRisk(d.label));
    const real = outputs.filter((d) => d.deviceId !== 'default' && d.deviceId !== 'communications');
    const isFlx = (d) => /flx4/i.test(d.label);
    if (isWindows) return real.find((d) => !isFlx(d));
    return real.find(isFlx) || real[0] || outputs[0];
  }

  // ¿La versión `a` es posterior a `b`? ("1.10.0" > "1.9.2")
  function isNewer(a, b) {
    const parts = (v) => String(v).replace(/^v/, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
    const [x, y] = [parts(a), parts(b)];
    for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
      if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
    }
    return false;
  }

  // Solo imágenes pequeñas JPEG, PNG o WebP incrustadas; nunca una dirección web ni un SVG.
  const PHOTO_PATTERN = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
  const isValidPhoto = (value) => typeof value === 'string' && value.length <= 40000 && PHOTO_PATTERN.test(value);

  // Nombre de usuario: lo que ve el otro. Sin espacios, de 3 a 20 caracteres.
  const USERNAME_PATTERN = /^[A-Za-z0-9_.-]{3,20}$/;
  const normalizeUsername = (text) => String(text ?? '').trim().replace(/^@+/, '');
  const isValidUsername = (text) => USERNAME_PATTERN.test(normalizeUsername(text));

  return { normalizeUsername, isValidUsername, isValidPhoto, isNewer, ALPHABET, CODE_LENGTH, makeRoomCode, normalizeCode, tuneOpus, isVirtualCable, isLoopRisk, defaultInput, defaultOutput };
})();

if (typeof module !== 'undefined') module.exports = B2BLib;
