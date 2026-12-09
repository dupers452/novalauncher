'use strict';
// Генерирует ненавязчивый музыкальный фон для шортса (.shorts/soundtrack.wav).
// Запуск: node tools/shorts-audio.js
const fs = require('fs');
const path = require('path');

const SR = 44100;
const DUR = 26.4;
const N = Math.floor(SR * DUR);
const BPM = 100;
const BEAT = 60 / BPM; // 0.6 c
const BAR = BEAT * 4; // 2.4 c

const L = new Float32Array(N);
const R = new Float32Array(N);

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function add(t0, len, fn, pan = 0) {
  const start = Math.floor(t0 * SR);
  const count = Math.floor(len * SR);
  const gl = Math.cos(((pan + 1) * Math.PI) / 4);
  const gr = Math.sin(((pan + 1) * Math.PI) / 4);
  for (let i = 0; i < count; i++) {
    const idx = start + i;
    if (idx < 0 || idx >= N) continue;
    const t = i / SR;
    const v = fn(t, i);
    L[idx] += v * gl;
    R[idx] += v * gr;
  }
}

// ── пэд
const CHORDS = [
  [57, 60, 64], // Am
  [53, 57, 60], // F
  [60, 64, 67], // C
  [55, 59, 62], // G
  [57, 60, 64],
  [53, 57, 60],
  [60, 64, 67],
  [55, 59, 62],
  [57, 60, 64],
  [53, 57, 60],
  [60, 64, 67],
];

for (let b = 0; b < CHORDS.length; b++) {
  const t0 = b * BAR;
  const notes = CHORDS[b];
  notes.forEach((n, k) => {
    const f = midi(n);
    add(t0, BAR + 0.5, (t) => {
      const env = Math.min(1, t / 0.55) * Math.min(1, Math.max(0, (BAR + 0.5 - t) / 0.7));
      const saw = (ph) => 2 * ((ph % 1) - 0.5);
      const a = saw(t * f * 1.002 + k * 0.13) + saw(t * f * 0.998 + k * 0.37);
      const v = a * 0.035 * env;
      return v;
    }, k === 0 ? -0.35 : k === 2 ? 0.35 : 0);
  });
}

// ── бас
const BASS = [45, 41, 48, 43, 45, 41, 48, 43, 45, 41, 48];
for (let b = 0; b < BASS.length; b++) {
  const root = midi(BASS[b]);
  const t0 = b * BAR;
  [0, 0.9, 1.5].forEach((off) => {
    add(t0 + off, 0.55, (t) => {
      const env = Math.min(1, t / 0.01) * Math.exp(-t * 5.5);
      return Math.sin(2 * Math.PI * root * t) * 0.16 * env;
    }, 0);
  });
}

// ── кик
for (let b = 0; b < 11; b++) {
  const t0 = b * BAR;
  [0, 1.2].forEach((off) => {
    add(t0 + off, 0.35, (t) => {
      const f = 42 + 90 * Math.exp(-t * 32);
      const env = Math.exp(-t * 6.5);
      return Math.sin(2 * Math.PI * f * t) * 0.36 * env;
    });
  });
}

// ── хэты
let seed = 1234567;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296 - 0.5;
};
for (let b = 0; b < 11; b++) {
  const t0 = b * BAR;
  [0.3, 0.9, 1.5, 2.1].forEach((off) => {
    add(t0 + off, 0.06, (t) => {
      const env = Math.exp(-t * 90);
      return rnd() * 0.07 * env;
    }, off === 0.9 ? 0.25 : -0.25);
  });
}

// ── арп-искры
for (let b = 0; b < 11; b++) {
  const chord = CHORDS[b];
  for (let i = 0; i < 8; i++) {
    const t0 = b * BAR + i * (BEAT / 2);
    const note = chord[i % chord.length] + 12;
    add(t0, 0.25, (t) => {
      const env = Math.min(1, t / 0.005) * Math.exp(-t * 12);
      return Math.sin(2 * Math.PI * midi(note) * t) * 0.028 * env;
    }, i % 2 ? 0.4 : -0.4);
  }
}

// ── мастер-обработка: мягкий низкочастотный фильтр и фейды
const lpCoef = 1 - Math.exp((-2 * Math.PI * 7000) / SR);
let lpL = 0;
let lpR = 0;
let peak = 0;
for (let i = 0; i < N; i++) {
  lpL += lpCoef * (L[i] - lpL);
  lpR += lpCoef * (R[i] - lpR);
  const fadeIn = Math.min(1, i / (SR * 0.35));
  const fadeOut = Math.min(1, (N - i) / (SR * 1.1));
  const g = fadeIn * fadeOut;
  L[i] = Math.tanh(lpL * 1.15) * g;
  R[i] = Math.tanh(lpR * 1.15) * g;
  peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
}
const norm = 0.78 / (peak || 1);

const out = Buffer.alloc(44 + N * 4);
out.write('RIFF', 0);
out.writeUInt32LE(36 + N * 4, 4);
out.write('WAVE', 8);
out.write('fmt ', 12);
out.writeUInt32LE(16, 16);
out.writeUInt16LE(1, 20);
out.writeUInt16LE(2, 22);
out.writeUInt32LE(SR, 24);
out.writeUInt32LE(SR * 4, 28);
out.writeUInt16LE(4, 32);
out.writeUInt16LE(16, 34);
out.write('data', 36);
out.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) {
  out.writeInt16LE(clamp(Math.round(L[i] * norm * 32767), -32768, 32767), 44 + i * 4);
  out.writeInt16LE(clamp(Math.round(R[i] * norm * 32767), -32768, 32767), 46 + i * 4);
}
const file = path.join(__dirname, '..', '.shorts', 'soundtrack.wav');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, out);
console.log('AUDIO_OK', file, (out.length / 1048576).toFixed(1) + ' MB');
