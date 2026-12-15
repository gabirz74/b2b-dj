'use strict';

// Corre en el hilo de audio: mide la energía de graves y agudos cada 10 ms y se la manda a la página.
/* global AudioWorkletProcessor, registerProcessor, sampleRate */
class OnsetProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.meter = new globalThis.Dsp.BandMeter(sampleRate);
    this.mono = new Float32Array(128);
  }

  process(inputs) {
    const channels = inputs[0];
    if (channels && channels.length) {
      let block = channels[0];
      if (channels.length > 1) {
        if (this.mono.length !== block.length) this.mono = new Float32Array(block.length);
        for (let i = 0; i < block.length; i += 1) this.mono[i] = (channels[0][i] + channels[1][i]) / 2;
        block = this.mono;
      }
      this.meter.push(block);
      if (this.meter.frames.length >= 40) this.port.postMessage(this.meter.drain());
    }
    return true;
  }
}

registerProcessor('b2b-onset', OnsetProcessor);
