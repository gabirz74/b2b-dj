'use strict';

// Análisis de audio sin dependencias del navegador: se usa en la app, en el worklet y en las pruebas.
(() => {
  const SCALE = 30;

  // ---------- Energía por bandas (10 ms por fotograma) ----------

  class BandMeter {
    constructor(sampleRate) {
      this.hop = Math.max(1, Math.round(sampleRate / 100));
      this.fps = sampleRate / this.hop;
      this.aLow = 1 - Math.exp((-2 * Math.PI * 180) / sampleRate);
      this.aHigh = 1 - Math.exp((-2 * Math.PI * 2500) / sampleRate);
      this.l1 = 0;
      this.l2 = 0;
      this.h1 = 0;
      this.h2 = 0;
      this.lowSq = 0;
      this.highSq = 0;
      this.count = 0;
      this.frames = [];
    }

    push(samples) {
      for (let i = 0; i < samples.length; i += 1) {
        const x = samples[i];
        this.l1 += this.aLow * (x - this.l1);
        this.l2 += this.aLow * (this.l1 - this.l2);
        this.h1 += this.aHigh * (x - this.h1);
        this.h2 += this.aHigh * (this.h1 - this.h2);
        const high = x - this.h2;
        this.lowSq += this.l2 * this.l2;
        this.highSq += high * high;
        this.count += 1;
        if (this.count === this.hop) {
          this.frames.push(Math.sqrt(this.lowSq / this.hop), Math.sqrt(this.highSq / this.hop));
          this.lowSq = 0;
          this.highSq = 0;
          this.count = 0;
        }
      }
    }

    // Devuelve [grave, agudo, grave, agudo, …] desde la última vez.
    drain() {
      const out = this.frames;
      this.frames = [];
      return out;
    }
  }

  function bandEnergies(samples, sampleRate) {
    const meter = new BandMeter(sampleRate);
    meter.push(samples);
    const flat = meter.drain();
    const lows = new Float32Array(flat.length / 2);
    const highs = new Float32Array(flat.length / 2);
    for (let i = 0; i < lows.length; i += 1) {
      lows[i] = flat[2 * i];
      highs[i] = flat[2 * i + 1];
    }
    return { lows, highs, fps: meter.fps };
  }

  // ---------- Tempo ----------

  function onsetStrength(lows, highs) {
    const n = lows.length;
    const out = new Float32Array(n);
    let prevLow = Math.log1p(SCALE * lows[0]);
    let prevHigh = Math.log1p(SCALE * highs[0]);
    for (let i = 1; i < n; i += 1) {
      const low = Math.log1p(SCALE * lows[i]);
      const high = Math.log1p(SCALE * highs[i]);
      out[i] = Math.max(0, low - prevLow) + 0.6 * Math.max(0, high - prevHigh);
      prevLow = low;
      prevHigh = high;
    }
    return out;
  }

  // Busca el pulso que mejor encaja con los golpes del audio. Devuelve { bpm, confidence } o null.
  function estimateTempo(lows, highs, fps, { min = 70, max = 180, center = 120, spread = 0.6 } = {}) {
    const n = lows.length;
    if (n < fps * 5) return null;
    const onsets = onsetStrength(lows, highs);
    let mean = 0;
    for (let i = 0; i < n; i += 1) mean += onsets[i];
    mean /= n;
    let variance = 0;
    for (let i = 0; i < n; i += 1) variance += (onsets[i] - mean) ** 2;
    const std = Math.sqrt(variance / n);
    if (std < 1e-4) return null;
    const x = new Float32Array(n);
    for (let i = 0; i < n; i += 1) x[i] = (onsets[i] - mean) / std;

    const score = (bpm) => {
      const period = (fps * 60) / bpm;
      let best = -Infinity;
      for (let phase = 0; phase < Math.ceil(period); phase += 1) {
        let sum = 0;
        let count = 0;
        for (let t = phase; t < n - 1; t += period) {
          const i = Math.floor(t);
          const frac = t - i;
          sum += x[i] * (1 - frac) + x[i + 1] * frac;
          count += 1;
        }
        if (count) best = Math.max(best, sum / count);
      }
      return best;
    };
    const prior = (bpm) => Math.exp(-0.5 * (Math.log2(bpm / center) / spread) ** 2);

    let bestBpm = min;
    let bestAdjusted = -Infinity;
    for (let bpm = min; bpm <= max; bpm += 0.25) {
      const raw = score(bpm);
      const adjusted = raw > 0 ? raw * prior(bpm) : raw;
      if (adjusted > bestAdjusted) {
        bestAdjusted = adjusted;
        bestBpm = bpm;
      }
    }
    // Afinado: se mira alrededor sin el sesgo hacia un rango.
    let refined = bestBpm;
    let refinedScore = -Infinity;
    for (let bpm = bestBpm - 0.5; bpm <= bestBpm + 0.5; bpm += 0.02) {
      const raw = score(bpm);
      if (raw > refinedScore) {
        refinedScore = raw;
        refined = bpm;
      }
    }
    // Confianza: un pulso real destaca frente a tempos cercanos; un golpe suelto o el ruido no.
    const sides = (score(refined * 0.92) + score(refined * 1.08)) / 2;
    const contrast = (refinedScore - sides) / Math.max(1, refinedScore);
    return { bpm: refined, confidence: Math.max(0, Math.min(1, contrast)) };
  }

  // Evita que el número salte: un valor nuevo solo se acepta si se repite tres veces seguidas.
  class TempoTracker {
    constructor() {
      this.reset();
    }

    reset() {
      this.value = null;
      this.candidate = null;
      this.hits = 0;
    }

    update(estimate) {
      if (!estimate) return this.value;
      if (this.value && Math.abs(estimate / this.value - 1) < 0.012) {
        this.value = this.value * 0.7 + estimate * 0.3;
        this.candidate = null;
        this.hits = 0;
      } else if (this.candidate && Math.abs(estimate / this.candidate - 1) < 0.012) {
        this.hits += 1;
      } else {
        this.candidate = estimate;
        this.hits = 1;
      }
      if (!this.value || this.hits >= 3) {
        this.value = estimate;
        this.candidate = null;
        this.hits = 0;
      }
      return this.value;
    }
  }

  // ---------- Tonalidad ----------

  const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  const CAMELOT_MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1]; // Do, Do♯, Re, …
  const CAMELOT_MINOR = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];
  const NOTES = ['Do', 'Do♯', 'Re', 'Re♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'];

  // Suma la energía de cada nota (de 110 Hz a 2 kHz) en 12 clases de tono. Solo cuentan los picos que
  // destacan sobre su entorno: así las notas pesan más que el ruido de platos y cajas.
  function chromaFromMagnitudes(magnitudes, binHz, { low = 110, high = 2000, contrast = 3, reach = 16 } = {}) {
    const chroma = new Float64Array(12);
    const first = Math.max(reach + 1, Math.ceil(low / binHz));
    const last = Math.min(magnitudes.length - reach - 2, Math.floor(high / binHz));
    for (let bin = first; bin <= last; bin += 1) {
      const amplitude = magnitudes[bin];
      if (!(amplitude > 0) || amplitude < magnitudes[bin - 1] || amplitude < magnitudes[bin + 1]) continue;
      let around = 0;
      for (let k = -reach; k <= reach; k += 1) if (k !== 0) around += magnitudes[bin + k];
      if (amplitude < (contrast * around) / (2 * reach)) continue;
      const pitch = 12 * Math.log2((bin * binHz) / 440) + 69;
      chroma[((Math.round(pitch) % 12) + 12) % 12] += Math.sqrt(amplitude);
    }
    return chroma;
  }

  function pearson(a, b) {
    const n = a.length;
    let ma = 0;
    let mb = 0;
    for (let i = 0; i < n; i += 1) {
      ma += a[i];
      mb += b[i];
    }
    ma /= n;
    mb /= n;
    let num = 0;
    let da = 0;
    let db = 0;
    for (let i = 0; i < n; i += 1) {
      num += (a[i] - ma) * (b[i] - mb);
      da += (a[i] - ma) ** 2;
      db += (b[i] - mb) ** 2;
    }
    return da && db ? num / Math.sqrt(da * db) : 0;
  }

  // Devuelve { pc, mode, camelot, label, confidence } o null si no hay señal.
  function detectKey(chroma) {
    let total = 0;
    for (const v of chroma) total += v;
    if (total <= 0) return null;
    const results = [];
    for (let pc = 0; pc < 12; pc += 1) {
      const rotated = Array.from({ length: 12 }, (_, i) => chroma[(i + pc) % 12]);
      results.push({ pc, mode: 'major', corr: pearson(rotated, MAJOR) });
      results.push({ pc, mode: 'minor', corr: pearson(rotated, MINOR) });
    }
    results.sort((a, b) => b.corr - a.corr);
    const [best, second] = results;
    return {
      pc: best.pc,
      mode: best.mode,
      camelot: camelot(best.pc, best.mode),
      label: keyLabel(best.pc, best.mode),
      confidence: Math.max(0, Math.min(1, (best.corr - second.corr) * 6 + (best.corr - 0.5))),
    };
  }

  function camelot(pc, mode) {
    return mode === 'major' ? `${CAMELOT_MAJOR[pc]}B` : `${CAMELOT_MINOR[pc]}A`;
  }

  const keyLabel = (pc, mode) => `${NOTES[pc]} ${mode === 'major' ? 'mayor' : 'menor'}`;

  // Compatibilidad armónica en la rueda Camelot.
  function keyRelation(a, b) {
    const parse = (text) => {
      const match = /^(\d{1,2})([AB])$/.exec(text || '');
      return match ? { n: Number(match[1]), l: match[2] } : null;
    };
    const [x, y] = [parse(a), parse(b)];
    if (!x || !y) return null;
    const step = Math.min((x.n - y.n + 12) % 12, (y.n - x.n + 12) % 12);
    if (step === 0 && x.l === y.l) return { level: 'perfect', text: 'Misma tonalidad' };
    if (step === 0) return { level: 'good', text: 'Relativa mayor/menor' };
    if (step === 1 && x.l === y.l) return { level: 'good', text: 'Compatible (±1)' };
    if (step === 2 && x.l === y.l) return { level: 'ok', text: 'Sube o baja la energía (±2)' };
    return { level: 'clash', text: 'Chocan: busca otra' };
  }

  // Cuánto hay que mover el pitch de `current` para llegar a `target`, en %.
  const pitchPercent = (current, target) => (target / current - 1) * 100;

  // ---------- Análisis de un audio completo (para comprobar canciones sueltas) ----------

  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i += 1) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const angle = (-2 * Math.PI) / len;
      const wr = Math.cos(angle);
      const wi = Math.sin(angle);
      for (let i = 0; i < n; i += len) {
        let cr = 1;
        let ci = 0;
        for (let k = 0; k < len / 2; k += 1) {
          const a = i + k;
          const b = a + len / 2;
          const tr = re[b] * cr - im[b] * ci;
          const ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
          [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
        }
      }
    }
  }

  const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
  };

  // Analiza hasta `maxSeconds` del centro de la canción. Devuelve { bpm, votes, key }.
  function analyzeAudio(samples, sampleRate, { maxSeconds = 120 } = {}) {
    const length = Math.min(samples.length, Math.round(maxSeconds * sampleRate));
    const from = Math.floor((samples.length - length) / 2);
    const segment = samples.subarray(from, from + length);

    const { lows, highs, fps } = bandEnergies(segment, sampleRate);
    const window = Math.round(12 * fps);
    const step = Math.round(4 * fps);
    const estimates = [];
    for (let start = 0; start + window <= lows.length; start += step) {
      const result = estimateTempo(lows.subarray(start, start + window), highs.subarray(start, start + window), fps);
      if (result && result.confidence >= 0.6) estimates.push(result.bpm);
    }

    const size = 16384;
    const hann = new Float64Array(size);
    for (let i = 0; i < size; i += 1) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
    const chroma = new Float64Array(12);
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    const mags = new Float64Array(size / 2);
    for (let pos = 0; pos + size <= segment.length; pos += size / 2) {
      for (let i = 0; i < size; i += 1) {
        re[i] = segment[pos + i] * hann[i];
        im[i] = 0;
      }
      fft(re, im);
      for (let i = 0; i < size / 2; i += 1) mags[i] = Math.hypot(re[i], im[i]);
      const frame = chromaFromMagnitudes(mags, sampleRate / size);
      let total = 0;
      for (const v of frame) total += v;
      if (total > 0) for (let i = 0; i < 12; i += 1) chroma[i] += frame[i] / total;
    }
    return { bpm: median(estimates), votes: estimates.length, key: detectKey(chroma) };
  }

  const Dsp = { fft, analyzeAudio, BandMeter, bandEnergies, onsetStrength, estimateTempo, TempoTracker, chromaFromMagnitudes, detectKey, camelot, keyLabel, keyRelation, pitchPercent };
  if (typeof module !== 'undefined') module.exports = Dsp;
  else globalThis.Dsp = Dsp;
})();
