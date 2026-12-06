import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeFrame } from '../js/pitch.js';
import { centsBetween, midiToHz, noteName } from '../js/notes.js';

function synth(freq, sampleRate, length, type, amplitude = 0.8) {
  const out = new Float32Array(length);
  if (type === 'sine') {
    for (let i = 0; i < length; i++) {
      out[i] = amplitude * Math.sin((2 * Math.PI * freq * i) / sampleRate);
    }
    return out;
  }
  let phase = 0;
  const inc = freq / sampleRate;
  for (let i = 0; i < length; i++) {
    out[i] = amplitude * (2 * phase - 1);
    phase += inc;
    if (phase >= 1) phase -= 1;
  }
  return out;
}

function whiteNoise(length, amplitude) {
  const out = new Float32Array(length);
  let s = 1;
  for (let i = 0; i < length; i++) {
    s = (s * 16807) % 2147483647;
    out[i] = amplitude * ((s / 2147483647) * 2 - 1);
  }
  return out;
}

const FREQS = [80, 82.41, 100, 123.47, 146.83, 196, 220, 261.63, 329.63, 440, 523.25, 700];
const RATES = [44100, 48000];
const WAVES = ['sine', 'sawtooth'];

for (const sampleRate of RATES) {
  for (const wave of WAVES) {
    for (const freq of FREQS) {
      test(`${wave} ${freq} Hz at ${sampleRate} is within ±10 cents`, () => {
        const frame = synth(freq, sampleRate, 8192, wave);
        const hit = analyzeFrame(frame, sampleRate);
        assert.ok(hit.hz, `expected a pitch, got ${hit.reason}`);
        const cents = centsBetween(hit.hz, freq);
        assert.ok(Math.abs(cents) <= 10, `${hit.hz.toFixed(2)} Hz is ${cents.toFixed(2)} cents off ${freq}`);
        assert.equal(hit.name, noteName(Math.round(69 + 12 * Math.log2(freq / 440))));
      });
    }
  }
}

test('D2 (about 73 Hz) is detected for a low male voice', () => {
  const freq = midiToHz(38);
  const frame = synth(freq, 48000, 8192, 'sine');
  const hit = analyzeFrame(frame, 48000);
  assert.ok(hit.hz);
  assert.ok(Math.abs(centsBetween(hit.hz, freq)) <= 10);
  assert.equal(hit.name, 'D2');
});

test('a detected tone is not an octave error', () => {
  for (const freq of [100, 180, 250, 440]) {
    const hit = analyzeFrame(synth(freq, 44100, 8192, 'sawtooth'), 44100);
    assert.ok(hit.hz);
    assert.ok(Math.abs(centsBetween(hit.hz, freq)) < 50, `octave error at ${freq}: got ${hit.hz}`);
  }
});

test('silence is not a note', () => {
  const hit = analyzeFrame(new Float32Array(8192), 48000);
  assert.equal(hit.hz, null);
  assert.equal(hit.voiced, false);
  assert.equal(hit.reason, 'quiet');
});

test('quiet hum below the noise gate is not a note', () => {
  const hum = synth(100, 48000, 8192, 'sine', 0.004);
  const hit = analyzeFrame(hum, 48000);
  assert.equal(hit.hz, null);
  assert.equal(hit.reason, 'quiet');
});

test('mains hum at 50 Hz is below the voice range', () => {
  const hum = synth(50, 48000, 8192, 'sine', 0.4);
  const hit = analyzeFrame(hum, 48000);
  assert.equal(hit.hz, null);
});

test('noise is not a note', () => {
  const hit = analyzeFrame(whiteNoise(8192, 0.4), 48000);
  assert.equal(hit.hz, null);
});
