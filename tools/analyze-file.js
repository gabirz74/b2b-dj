#!/usr/bin/env electron
'use strict';

// Comprueba el análisis con tus propias canciones y compáralo con lo que marca Rekordbox:
//   npx electron tools/analyze-file.js "ruta/cancion1.mp3" "ruta/cancion2.flac"
// Todo se hace en tu ordenador; no se envía nada.
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const files = process.argv.slice(2).filter((arg) => !arg.startsWith('-') && fs.existsSync(arg) && !arg.endsWith('analyze-file.js'));
if (!files.length) {
  console.log('Uso: npx electron tools/analyze-file.js "cancion.mp3" [otra.flac ...]');
  process.exit(1);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false } });
  await win.loadURL('data:text/html,<body></body>');
  for (const file of files) {
    const base64 = fs.readFileSync(file).toString('base64');
    const script = `(async () => {
      const Dsp = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'dsp.js'))});
      const bytes = Uint8Array.from(atob(${JSON.stringify(base64)}), (c) => c.charCodeAt(0));
      const ctx = new AudioContext();
      const audio = await ctx.decodeAudioData(bytes.buffer);
      const mono = new Float32Array(audio.length);
      for (let c = 0; c < audio.numberOfChannels; c += 1) {
        const data = audio.getChannelData(c);
        for (let i = 0; i < mono.length; i += 1) mono[i] += data[i] / audio.numberOfChannels;
      }
      const r = Dsp.analyzeAudio(mono, audio.sampleRate);
      return { bpm: r.bpm, votes: r.votes, key: r.key && { camelot: r.key.camelot, label: r.key.label, confidence: r.key.confidence }, seconds: audio.duration };
    })()`;
    try {
      const r = await win.webContents.executeJavaScript(script);
      const bpm = r.bpm ? r.bpm.toFixed(2) : 'sin ritmo claro';
      const key = r.key ? `${r.key.camelot} (${r.key.label}, confianza ${(r.key.confidence * 100).toFixed(0)} %)` : 'sin datos';
      console.log(`${path.basename(file)}  →  BPM ${bpm} (${r.votes} lecturas)  ·  tonalidad ${key}`);
    } catch (err) {
      console.log(`${path.basename(file)}  →  no se ha podido leer (${err.message})`);
    }
  }
  app.quit();
});
