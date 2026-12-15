'use strict';

/* global Dsp */

// Analiza una señal de audio en vivo: tempo (BPM) y tonalidad.
const MusicAnalyzer = (() => {
  const MAX_FRAMES = 1500; // 15 s
  const WINDOW_FRAMES = 1200; // 12 s
  const SILENCE_LEVEL = 0.002;
  const MIN_CONFIDENCE = 0.6;

  async function load(ctx) {
    // dsp.js se carga en el hilo de audio antes que el procesador que lo usa.
    await ctx.audioWorklet.addModule('dsp.js');
    await ctx.audioWorklet.addModule('analysis-worklet.js');
  }

  class Analyzer {
    constructor(ctx, onUpdate) {
      this.ctx = ctx;
      this.onUpdate = onUpdate;
      this.tempo = new Dsp.TempoTracker();
      this.sink = ctx.createGain();
      this.sink.gain.value = 0;
      this.sink.connect(ctx.destination);
      this.reset();
      this.timers = [setInterval(() => this.sampleChroma(), 200), setInterval(() => this.evaluate(), 1000)];
    }

    reset() {
      this.lows = [];
      this.highs = [];
      this.chroma = new Float64Array(12);
      this.chromaFrames = 0;
      this.lowConfidence = 0;
      this.silentSeconds = 0;
      this.keyCandidate = null;
      this.keyHits = 0;
      this.tempo.reset();
      this.state = { bpm: null, confidence: 0, key: null, silent: true, silentSeconds: 0 };
    }

    attach(source) {
      this.detach();
      this.node = new AudioWorkletNode(this.ctx, 'b2b-onset', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      this.node.port.onmessage = (event) => this.push(event.data);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 16384;
      this.analyser.smoothingTimeConstant = 0;
      this.dbs = new Float32Array(this.analyser.frequencyBinCount);
      this.magnitudes = new Float32Array(this.analyser.frequencyBinCount);
      source.connect(this.node);
      this.node.connect(this.sink);
      source.connect(this.analyser);
      this.source = source;
      this.reset();
    }

    detach() {
      if (this.node) {
        this.node.port.onmessage = null;
        this.node.disconnect();
        try { this.source.disconnect(this.node); } catch { /* ya estaba desconectado */ }
        try { this.source.disconnect(this.analyser); } catch { /* ya estaba desconectado */ }
      }
      this.node = null;
      this.analyser = null;
      this.source = null;
      this.reset();
    }

    destroy() {
      this.detach();
      this.timers.forEach(clearInterval);
    }

    push(flat) {
      for (let i = 0; i < flat.length; i += 2) {
        this.lows.push(flat[i]);
        this.highs.push(flat[i + 1]);
      }
      const extra = this.lows.length - MAX_FRAMES;
      if (extra > 0) {
        this.lows.splice(0, extra);
        this.highs.splice(0, extra);
      }
    }

    isSilent() {
      const recent = 100;
      if (this.lows.length < recent) return true;
      let low = 0;
      let high = 0;
      for (let i = this.lows.length - recent; i < this.lows.length; i += 1) {
        low += this.lows[i];
        high += this.highs[i];
      }
      return low / recent < SILENCE_LEVEL && high / recent < SILENCE_LEVEL;
    }

    sampleChroma() {
      if (!this.analyser || this.isSilent()) return;
      this.analyser.getFloatFrequencyData(this.dbs);
      for (let i = 0; i < this.dbs.length; i += 1) this.magnitudes[i] = 10 ** (this.dbs[i] / 20);
      const frame = Dsp.chromaFromMagnitudes(this.magnitudes, this.ctx.sampleRate / this.analyser.fftSize);
      let total = 0;
      for (const v of frame) total += v;
      if (!total) return;
      for (let i = 0; i < 12; i += 1) this.chroma[i] = this.chroma[i] * 0.985 + frame[i] / total;
      this.chromaFrames += 1;
    }

    evaluate() {
      if (!this.node) return;
      const silent = this.isSilent();
      this.silentSeconds = silent ? this.silentSeconds + 1 : 0;

      if (this.silentSeconds >= 3) {
        // Se ha parado la música: se olvida todo para empezar limpio con la siguiente canción.
        const wasActive = this.state.bpm !== null || this.state.key !== null;
        if (wasActive || this.lows.length) {
          this.lows = [];
          this.highs = [];
          this.chroma = new Float64Array(12);
          this.chromaFrames = 0;
          this.tempo.reset();
          this.keyCandidate = null;
        }
        this.state = { bpm: null, confidence: 0, key: null, silent: true, silentSeconds: this.silentSeconds };
        this.onUpdate(this.state);
        return;
      }

      let confidence = this.state.confidence;
      if (!silent && this.lows.length >= 600) {
        const start = Math.max(0, this.lows.length - WINDOW_FRAMES);
        const fps = this.ctx.sampleRate / Math.max(1, Math.round(this.ctx.sampleRate / 100));
        const result = Dsp.estimateTempo(this.lows.slice(start), this.highs.slice(start), fps);
        confidence = result ? result.confidence : 0;
        if (result && result.confidence >= MIN_CONFIDENCE) {
          this.tempo.update(result.bpm);
          this.lowConfidence = 0;
        } else {
          this.lowConfidence += 1;
          if (this.lowConfidence >= 10) this.tempo.reset();
        }
      }

      let key = this.state.key;
      if (this.chromaFrames >= 25) {
        const found = Dsp.detectKey(this.chroma);
        if (found && found.confidence >= 0.3) {
          if (!key) key = found;
          else if (found.camelot === key.camelot) key = found;
          else if (found.camelot === this.keyCandidate) {
            this.keyHits += 1;
            if (this.keyHits >= 4) { key = found; this.keyCandidate = null; this.keyHits = 0; }
          } else {
            this.keyCandidate = found.camelot;
            this.keyHits = 1;
          }
        }
      }

      this.state = { bpm: this.tempo.value, confidence, key, silent, silentSeconds: this.silentSeconds };
      this.onUpdate(this.state);
    }
  }

  return { load, Analyzer };
})();
