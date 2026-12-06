/**
 * Pitch detection with YIN (de Cheveigné & Kawahara, 2002), plus an RMS noise gate.
 * Pure functions on a Float32Array so unit tests can feed synthetic tones.
 * Tuned for male voices: reliable from about D2 (~73 Hz) through 700 Hz.
 */

import { describePitch } from './notes.js';

const DEFAULTS = {
  fMin: 60,
  fMax: 950,
  /** YIN absolute threshold on the cumulative mean normalized difference. */
  threshold: 0.15,
  /** Frames quieter than this are silence, not notes. 0 disables the gate. */
  rmsMin: 0.008,
  /** 1 - d'(tau). Higher means a clearer period. */
  minClarity: 0.82,
};

export function rmsOf(frame) {
  let s = 0;
  for (let i = 0; i < frame.length; i++) s += frame[i] * frame[i];
  return Math.sqrt(s / frame.length);
}

function parabolicMin(arr, i) {
  if (i <= 0 || i >= arr.length - 1) return i;
  const a = arr[i - 1];
  const b = arr[i];
  const c = arr[i + 1];
  const denom = a - 2 * b + c;
  if (!denom) return i;
  let delta = 0.5 * (a - c) / denom;
  if (delta > 1) delta = 1;
  else if (delta < -1) delta = -1;
  return i + delta;
}

/**
 * YIN fundamental-frequency estimate.
 * Returns { hz, clarity, rms } where hz is null when the frame is quiet,
 * too short, or not periodic enough.
 */
export function detectPitch(frame, sampleRate, options = {}) {
  const opt = { ...DEFAULTS, ...options };
  const n = frame.length;
  if (!n || !sampleRate) return { hz: null, clarity: 0, rms: 0, reason: 'empty' };

  let mean = 0;
  for (let i = 0; i < n; i++) mean += frame[i];
  mean /= n;

  const y = new Float32Array(n);
  let energy = 0;
  for (let i = 0; i < n; i++) {
    const v = frame[i] - mean;
    y[i] = v;
    energy += v * v;
  }
  const rms = Math.sqrt(energy / n);
  if (rms < opt.rmsMin) return { hz: null, clarity: 0, rms, reason: 'quiet' };

  const tauMin = Math.max(2, Math.floor(sampleRate / opt.fMax));
  const tauMaxWanted = Math.floor(sampleRate / opt.fMin);
  const tauMax = Math.min(tauMaxWanted, n - 3);
  if (tauMax <= tauMin + 2) return { hz: null, clarity: 0, rms, reason: 'short' };

  // Fixed window so every lag is normalized the same way.
  const W = n - tauMax;
  const d = new Float64Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let sum = 0;
    for (let j = 0; j < W; j++) {
      const diff = y[j] - y[j + tau];
      sum += diff * diff;
    }
    d[tau] = sum;
  }

  const cmnd = new Float64Array(tauMax + 1);
  cmnd[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    running += d[tau];
    cmnd[tau] = running > 0 ? (d[tau] * tau) / running : 1;
  }

  let found = -1;
  for (let tau = tauMin; tau <= tauMax; tau++) {
    if (cmnd[tau] < opt.threshold) {
      while (tau + 1 <= tauMax && cmnd[tau + 1] < cmnd[tau]) tau++;
      found = tau;
      break;
    }
  }
  if (found < 0) {
    let best = tauMin;
    for (let tau = tauMin + 1; tau <= tauMax; tau++) {
      if (cmnd[tau] < cmnd[best]) best = tau;
    }
    if (cmnd[best] > 0.32) return { hz: null, clarity: 1 - cmnd[best], rms, reason: 'unvoiced' };
    found = best;
  }

  const tauEst = parabolicMin(cmnd, found);
  const hz = sampleRate / tauEst;
  const clarity = 1 - cmnd[found];
  if (!Number.isFinite(hz) || hz < opt.fMin || hz > opt.fMax) {
    return { hz: null, clarity, rms, reason: 'range' };
  }
  if (clarity < opt.minClarity) return { hz: null, clarity, rms, reason: 'unclear' };
  return { hz, clarity, rms, reason: 'ok' };
}

/**
 * One microphone frame → a note, or nothing if the noise gate is closed.
 * `rawHz` is kept for tests that want the estimate before the clarity gate.
 */
export function analyzeFrame(frame, sampleRate, options = {}) {
  const hit = detectPitch(frame, sampleRate, options);
  const described = hit.hz ? describePitch(hit.hz) : null;
  return {
    hz: hit.hz,
    rawHz: hit.hz,
    midi: described ? described.midi : null,
    midiFloat: described ? described.midiFloat : null,
    cents: described ? described.cents : null,
    name: described ? described.name : null,
    clarity: hit.clarity,
    rms: hit.rms,
    voiced: !!hit.hz,
    reason: hit.reason,
  };
}
