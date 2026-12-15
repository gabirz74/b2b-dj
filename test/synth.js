'use strict';

// Música sintética para probar el análisis: bombo, caja, hi-hat y, si se pide, un acorde.
const SAMPLE_RATE = 44100;

function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296 - 0.5;
  };
}

function render({ bpm, seconds, pattern = 'techno', chord = null, seed = 1, swing = 0 }) {
  const random = rng(seed);
  const out = new Float32Array(Math.round(seconds * SAMPLE_RATE));
  const beat = 60 / bpm;
  const sixteenth = beat / 4;

  const add = (start, length, sample) => {
    const from = Math.round(start * SAMPLE_RATE);
    for (let i = 0; i < length * SAMPLE_RATE && from + i < out.length; i += 1) out[from + i] += sample(i / SAMPLE_RATE);
  };
  const kick = (t0, level = 0.9) => add(t0, 0.25, (t) => level * Math.sin(2 * Math.PI * (45 * t + 105 * (1 - Math.exp(-t * 30)) / 30)) * Math.exp(-t / 0.09));
  const snare = (t0, level = 0.5) => add(t0, 0.18, (t) => level * (random() * 2 * Math.exp(-t / 0.05) + 0.4 * Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t / 0.07)));
  const hat = (t0, level = 0.25) => add(t0, 0.05, (t) => level * random() * 2 * Math.exp(-t / 0.012));

  const steps = Math.floor(seconds / sixteenth);
  for (let s = 0; s < steps; s += 1) {
    const time = s * sixteenth + (s % 2 === 1 ? swing * sixteenth : 0);
    const step = s % 16;
    if (pattern === 'techno') {
      if (step % 4 === 0) kick(time);
      if (step % 8 === 4) snare(time, 0.35);
      if (step % 4 === 2) hat(time);
    } else if (pattern === 'dembow') {
      // Bombo en cada tiempo y caja en el patrón 3+3+2.
      if (step % 4 === 0) kick(time);
      if ([3, 6, 11, 14].includes(step)) snare(time);
      if (step % 2 === 0) hat(time, 0.15);
    } else if (pattern === 'house') {
      if (step % 4 === 0) kick(time);
      if (step === 4 || step === 12) snare(time, 0.4);
      if (step % 4 === 2) hat(time, 0.3);
      if (step % 2 === 1) hat(time, 0.08);
    }
  }

  if (chord) {
    // Cada nota con sus armónicos, como un sintetizador.
    for (const entry of chord) {
      const [frequency, weight] = Array.isArray(entry) ? entry : [entry, 1];
      for (let h = 1; h <= 4; h += 1) {
        const phase = random() * Math.PI;
        for (let i = 0; i < out.length; i += 1) out[i] += ((0.05 * weight) / h) * Math.sin(2 * Math.PI * frequency * h * (i / SAMPLE_RATE) + phase);
      }
    }
  }
  return out;
}

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
// Un acorde de la tonalidad con el resto de la escala más flojo, como en una canción de verdad.
function pad(rootMidi, minor) {
  const scale = minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const triad = minor ? [0, 3, 7] : [0, 4, 7];
  const notes = scale.map((degree) => [hz(rootMidi + degree), triad.includes(degree) ? 1 : 0.35]);
  notes.push([hz(rootMidi - 12), 1]); // la fundamental una octava más grave
  return notes;
}
const CHORDS = {
  Am: pad(57, true), // La menor: 8A
  C: pad(60, false), // Do mayor: 8B
  Dm: pad(62, true), // Re menor: 7A
  G: pad(55, false), // Sol mayor: 9B
};

module.exports = { render, CHORDS, SAMPLE_RATE, hz };
