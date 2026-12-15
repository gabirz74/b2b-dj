'use strict';

const test = require('node:test');
const assert = require('node:assert');
const Dsp = require('../src/dsp.js');
const { render, CHORDS, SAMPLE_RATE } = require('./synth.js');

function tempoOf(options, window = 14) {
  const audio = render({ seconds: 24, ...options });
  const { lows, highs, fps } = Dsp.bandEnergies(audio, SAMPLE_RATE);
  const start = Math.max(0, lows.length - Math.round(window * fps));
  return Dsp.estimateTempo(lows.slice(start), highs.slice(start), fps);
}

test('detecta el tempo de ritmos sintéticos con un error menor de 0,4 BPM', () => {
  const cases = [
    ['techno', 124], ['techno', 128], ['techno', 135], ['techno', 140],
    ['house', 120], ['house', 126.5],
    ['dembow', 92], ['dembow', 96], ['dembow', 100], ['dembow', 105],
  ];
  for (const [pattern, bpm] of cases) {
    const result = tempoOf({ bpm, pattern, seed: bpm });
    assert.ok(result, `${pattern} ${bpm}: sin resultado`);
    assert.ok(Math.abs(result.bpm - bpm) < 0.4, `${pattern} ${bpm}: salió ${result.bpm.toFixed(2)}`);
    assert.ok(result.confidence > 0.8, `${pattern} ${bpm}: confianza baja (${result.confidence.toFixed(2)})`);
  }
});

test('aguanta ritmo con swing, un acorde encima y ruido', () => {
  for (const bpm of [118, 128]) {
    const result = tempoOf({ bpm, pattern: 'house', swing: 0.12, chord: CHORDS.Am, seed: 7 });
    assert.ok(Math.abs(result.bpm - bpm) < 0.5, `${bpm}: salió ${result.bpm.toFixed(2)}`);
  }
});

test('sin ritmo no se inventa un tempo con confianza', () => {
  const tone = new Float32Array(SAMPLE_RATE * 20);
  const hiss = new Float32Array(SAMPLE_RATE * 20);
  let seed = 3;
  for (let i = 0; i < tone.length; i += 1) {
    tone[i] = 0.2 * Math.sin(i * 0.05);
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    hiss[i] = 0.3 * (seed / 4294967296 - 0.5);
  }
  for (const [name, audio] of [['un tono', tone], ['ruido', hiss]]) {
    const { lows, highs, fps } = Dsp.bandEnergies(audio, SAMPLE_RATE);
    const result = Dsp.estimateTempo(lows, highs, fps);
    assert.ok(!result || result.confidence < 0.6, `${name}: confianza ${result?.confidence}`);
  }
  const { lows, highs, fps } = Dsp.bandEnergies(tone, SAMPLE_RATE);
  assert.strictEqual(Dsp.estimateTempo(lows.slice(0, 100), highs.slice(0, 100), fps), null, 'con poco audio no responde');
});

test('encuentra el tempo aunque haya mucho ruido de fondo', () => {
  const audio = render({ bpm: 124, seconds: 24, pattern: 'house', seed: 11 });
  let seed = 5;
  for (let i = 0; i < audio.length; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    audio[i] += 0.25 * (seed / 4294967296 - 0.5);
  }
  const { lows, highs, fps } = Dsp.bandEnergies(audio, SAMPLE_RATE);
  const start = lows.length - 1400;
  const result = Dsp.estimateTempo(lows.slice(start), highs.slice(start), fps);
  assert.ok(Math.abs(result.bpm - 124) < 0.5 && result.confidence > 0.6, `salió ${result.bpm.toFixed(2)} (${result.confidence.toFixed(2)})`);
});

test('el seguidor de tempo no salta por una lectura suelta', () => {
  const tracker = new Dsp.TempoTracker();
  assert.ok(Math.abs(tracker.update(128) - 128) < 1e-9);
  tracker.update(128.1);
  tracker.update(64); // lectura suelta
  assert.ok(Math.abs(tracker.value - 128) < 0.5, 'ignora la lectura suelta');
  tracker.update(140);
  tracker.update(140.1);
  tracker.update(140);
  assert.ok(Math.abs(tracker.value - 140) < 0.5, 'acepta un cambio cuando se repite');
});

// Espectro de magnitudes con picos en las notas y sus armónicos.
function spectrum(frequencies) {
  const binHz = 2.69;
  const mags = new Float32Array(8192);
  for (const f of frequencies) {
    for (let h = 1; h <= 4; h += 1) mags[Math.round((f * h) / binHz)] += 1 / h;
  }
  return { mags, binHz };
}

test('reconoce la tonalidad y la traduce a Camelot', () => {
  const cases = [
    { name: 'La menor', notes: [57, 60, 64, 57, 64], mode: 'minor', camelot: '8A' },
    { name: 'Do mayor', notes: [60, 64, 67, 60, 67], mode: 'major', camelot: '8B' },
    { name: 'Re menor', notes: [62, 65, 69, 62, 69], mode: 'minor', camelot: '7A' },
    { name: 'Sol mayor', notes: [67, 71, 62, 67, 62], mode: 'major', camelot: '9B' },
  ];
  for (const c of cases) {
    // Una escala de la tonalidad con más peso en tónica, tercera y quinta.
    const scale = c.mode === 'minor' ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
    const root = c.notes[0];
    const frequencies = [];
    for (const degree of scale) frequencies.push(440 * 2 ** ((root + degree - 69) / 12));
    for (const note of c.notes) frequencies.push(440 * 2 ** ((note - 69) / 12), 440 * 2 ** ((note - 69) / 12));
    const { mags, binHz } = spectrum(frequencies);
    const key = Dsp.detectKey(Dsp.chromaFromMagnitudes(mags, binHz));
    assert.strictEqual(key.camelot, c.camelot, c.name);
    assert.strictEqual(key.mode, c.mode, c.name);
  }
  assert.strictEqual(Dsp.detectKey(new Float64Array(12)), null);
});

test('compatibilidad entre tonalidades según la rueda Camelot', () => {
  assert.strictEqual(Dsp.keyRelation('8A', '8A').level, 'perfect');
  assert.strictEqual(Dsp.keyRelation('8A', '9A').level, 'good');
  assert.strictEqual(Dsp.keyRelation('12A', '1A').level, 'good', 'la rueda es circular');
  assert.strictEqual(Dsp.keyRelation('8A', '8B').level, 'good');
  assert.strictEqual(Dsp.keyRelation('8A', '10A').level, 'ok');
  assert.strictEqual(Dsp.keyRelation('8A', '3B').level, 'clash');
  assert.strictEqual(Dsp.keyRelation('8A', null), null);
});

test('el pitch necesario para igualar dos tempos', () => {
  assert.ok(Math.abs(Dsp.pitchPercent(125, 128) - 2.4) < 1e-9);
  assert.ok(Math.abs(Dsp.pitchPercent(128, 125) + 2.34375) < 1e-9);
});

test('analiza una canción entera: tempo y tonalidad a partir del audio', () => {
  const cases = [
    { bpm: 126, pattern: 'house', chord: CHORDS.Am, camelot: '8A' },
    { bpm: 100, pattern: 'dembow', chord: CHORDS.Dm, camelot: '7A' },
    { bpm: 124, pattern: 'techno', chord: CHORDS.C, camelot: '8B' },
  ];
  for (const c of cases) {
    const audio = render({ bpm: c.bpm, seconds: 40, pattern: c.pattern, chord: c.chord, seed: c.bpm });
    const result = Dsp.analyzeAudio(audio, SAMPLE_RATE);
    assert.ok(Math.abs(result.bpm - c.bpm) < 0.4, `${c.pattern} ${c.bpm}: salió ${result.bpm}`);
    assert.strictEqual(result.key.camelot, c.camelot, `${c.pattern}: tonalidad ${result.key.camelot}`);
  }
});
