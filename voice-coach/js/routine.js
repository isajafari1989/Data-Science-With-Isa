/**
 * Daily practice built from the measured range.
 * Semi-occluded warm-ups, adapted Vocal Function Exercises, then a little
 * pitch work. Range grows by one semitone only after easy, accurate days.
 */

import { clamp } from './notes.js';

function chronological(sessions) {
  const copy = (sessions || []).slice();
  if (copy.length && copy.every(item => item && item.date)) {
    copy.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }
  return copy;
}

export function extensionGate(sessions) {
  const rated = chronological(sessions).filter(s => s && Number.isFinite(Number(s.effort)));
  const last = rated[rated.length - 1];
  // Strain counts even if the session was cut short.
  if (last && Number(last.effort) >= 4) return { extend: -1, easyDay: true, reason: 'hard-day' };
  const full = rated.filter(s => s.completed !== false);
  const recent = full.slice(-3);
  if (recent.length < 2) return { extend: 0, easyDay: false, reason: 'building' };
  const easy = recent.slice(-2).every(s => Number(s.effort) <= 2 && Number.isFinite(Number(s.accuracy)) && Number(s.accuracy) >= 70);
  if (easy) return { extend: 1, easyDay: false, reason: 'easy-days' };
  return { extend: 0, easyDay: false, reason: 'hold' };
}

/** Where today's pitches are allowed to sit. */
export function practiceWindow(range, history) {
  const gate = extensionGate(history);
  if (!range || !Number.isFinite(range.lowMidi) || !Number.isFinite(range.highMidi)) {
    return {
      tested: false,
      low: 48,
      high: 55,
      chestLow: null,
      chestHigh: null,
      tessituraLow: 48,
      tessituraHigh: 55,
      extend: 0,
      easyDay: false,
      reason: 'starter',
      falsettoHigh: null,
    };
  }
  let chestLow = Math.round(Math.min(range.lowMidi, range.highMidi));
  let chestHigh = Math.round(Math.max(range.lowMidi, range.highMidi));
  const tessLow = Number.isFinite(range.tessituraLow) ? Math.round(range.tessituraLow) : chestLow;
  const tessHigh = Number.isFinite(range.tessituraHigh) ? Math.round(range.tessituraHigh) : chestHigh;
  let low = clamp(Math.min(tessLow, tessHigh), 36, 84);
  let high = clamp(Math.max(tessLow, tessHigh), 36, 84);
  let extend = 0;
  if (gate.easyDay && high - low >= 3) {
    low += 1;
    high -= 1;
  } else if (gate.extend > 0) {
    // One semitone past today's comfortable zone, and never more than one past a note he has held.
    low = clamp(Math.max(chestLow - 1, low - 1), 36, 84);
    high = clamp(Math.min(chestHigh + 1, high + 1), 36, 84);
    extend = 1;
  }
  if (high < low) high = low;
  return {
    tested: true,
    low,
    high,
    chestLow,
    chestHigh,
    tessituraLow: Math.min(tessLow, tessHigh),
    tessituraHigh: Math.max(tessLow, tessHigh),
    extend,
    easyDay: gate.easyDay,
    reason: gate.reason,
    falsettoHigh: Number.isFinite(range.falsettoHighMidi) ? Math.round(range.falsettoHighMidi) : null,
  };
}

function hashString(value) {
  let h = 2166136261;
  const text = String(value);
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(list, seed) {
  const arr = list.slice();
  const rand = rng(seed);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function scalePlan(low, high, seed) {
  const width = Math.max(0, high - low);
  const steps = width >= 7
    ? [0, 2, 4, 5, 7]
    : Array.from({ length: Math.max(1, Math.min(4, width)) + 1 }, (_, i) => i);
  const span = steps[steps.length - 1];
  const starts = [];
  for (let midi = low; midi <= high - span; midi++) starts.push(midi);
  if (!starts.length) starts.push(low);
  let chosen = starts.slice();
  if (chosen.length > 4) {
    const rand = rng(seed);
    const middle = chosen.slice(1, -1);
    const picked = [chosen[0], chosen[chosen.length - 1]];
    while (picked.length < 4 && middle.length) {
      const index = Math.floor(rand() * middle.length);
      picked.push(middle.splice(index, 1)[0]);
    }
    chosen = picked.sort((a, b) => a - b);
  }
  if (seed % 2 === 1) chosen.reverse();
  return { steps, starts: chosen };
}

export function matchPlan(low, high, seed) {
  const count = 4;
  const notes = [];
  for (let i = 0; i < count; i++) {
    notes.push(Math.round(low + ((high - low) * i) / (count - 1)));
  }
  const unique = [];
  for (const note of notes) if (!unique.includes(note)) unique.push(note);
  return shuffle(unique, seed + 17);
}

function stepNotes(low, high) {
  for (let start = low; start <= high; start++) {
    const seq = [0, 2, 4, 5, 7].map(step => start + step);
    if (seq.every(note => note >= low && note <= high)) return seq;
  }
  const seq = [];
  for (let note = low; note <= high && seq.length < 5; note++) seq.push(note);
  return seq.length ? seq : [low];
}

function exercise(partial) {
  return {
    feedback: 'live',
    targets: [],
    steps: null,
    starts: null,
    fadeAfter: null,
    ...partial,
  };
}

/**
 * About 12 minutes. `seed` (usually today's date) keeps the variable parts
 * stable for the day and different tomorrow.
 */
export function generateRoutine(range, history, seed = 'day') {
  const window = practiceWindow(range, history);
  const numericSeed = typeof seed === 'number' ? seed >>> 0 : hashString(seed);
  const low = window.low;
  const high = window.high;
  const mid = clamp(Math.round((low + high) / 2), low, high);
  const scales = scalePlan(low, high, numericSeed);
  const matches = matchPlan(low, high, numericSeed);
  let sirenHigh = high;
  if (window.extend === 1 && window.falsettoHigh && window.falsettoHigh > window.chestHigh) {
    sirenHigh = Math.min(window.falsettoHigh, window.chestHigh + 3, high + 2);
  }

  const exercises = [
    exercise({
      id: 'breath',
      kind: 'breath',
      seconds: 70,
      feedback: 'none',
      pattern: 'breath',
      titleKey: 'ex_breath_title',
      bodyKey: 'ex_breath_body',
      whyKey: 'ex_breath_why',
      ref: 'Sundberg, 1987; Sundberg, 1992',
    }),
    exercise({
      id: 'sovt-hum',
      kind: 'sovt',
      seconds: 50,
      pattern: 'siren',
      targets: [low, high],
      titleKey: 'ex_hum_title',
      bodyKey: 'ex_hum_body',
      whyKey: 'ex_hum_why',
      ref: 'Titze, 2006',
    }),
    exercise({
      id: 'sovt-straw',
      kind: 'sovt',
      seconds: 60,
      pattern: 'scale',
      steps: scales.steps,
      starts: [scales.starts[0]],
      titleKey: 'ex_straw_title',
      bodyKey: 'ex_straw_body',
      whyKey: 'ex_straw_why',
      ref: 'Titze, 2006; Titze, 2018',
    }),
    exercise({
      id: 'sovt-tongue',
      kind: 'sovt',
      seconds: 45,
      pattern: 'sustain',
      targets: [mid],
      titleKey: 'ex_tongue_title',
      bodyKey: 'ex_tongue_body',
      whyKey: 'ex_tongue_why',
      ref: 'Titze, 2006',
    }),
    exercise({
      id: 'vfe-sustain',
      kind: 'vfe',
      seconds: 50,
      pattern: 'sustain',
      targets: [mid],
      titleKey: 'ex_vfe_hold_title',
      bodyKey: 'ex_vfe_hold_body',
      whyKey: 'ex_vfe_hold_why',
      ref: 'Stemple et al., 1994',
    }),
    exercise({
      id: 'vfe-up',
      kind: 'vfe',
      seconds: 40,
      pattern: 'glide',
      targets: [low, high],
      titleKey: 'ex_vfe_up_title',
      bodyKey: 'ex_vfe_up_body',
      whyKey: 'ex_vfe_up_why',
      ref: 'Stemple et al., 1994',
    }),
    exercise({
      id: 'vfe-down',
      kind: 'vfe',
      seconds: 40,
      pattern: 'glide',
      targets: [high, low],
      titleKey: 'ex_vfe_down_title',
      bodyKey: 'ex_vfe_down_body',
      whyKey: 'ex_vfe_down_why',
      ref: 'Stemple et al., 1994',
    }),
    exercise({
      id: 'vfe-steps',
      kind: 'vfe',
      seconds: 75,
      pattern: 'steps',
      targets: stepNotes(low, high),
      titleKey: 'ex_vfe_steps_title',
      bodyKey: 'ex_vfe_steps_body',
      whyKey: 'ex_vfe_steps_why',
      ref: 'Stemple et al., 1994; Angadi, Croake, & Stemple, 2019',
    }),
    exercise({
      id: 'scales',
      kind: 'scale',
      seconds: 90,
      pattern: 'scale',
      steps: scales.steps,
      starts: scales.starts,
      titleKey: 'ex_scales_title',
      bodyKey: 'ex_scales_body',
      whyKey: 'ex_scales_why',
      ref: 'Schmidt, 1975; Maas et al., 2008',
    }),
    exercise({
      id: 'pitch-match',
      kind: 'match',
      seconds: 80,
      pattern: 'match',
      targets: matches,
      feedback: 'faded',
      fadeAfter: Math.ceil(matches.length / 2),
      titleKey: 'ex_match_title',
      bodyKey: 'ex_match_body',
      whyKey: 'ex_match_why',
      ref: 'Maryn, De Bodt, & Van Cauwenberge, 2006; Maas et al., 2008',
    }),
    exercise({
      id: 'mix-siren',
      kind: 'mix',
      seconds: 55,
      pattern: 'siren',
      targets: [mid, sirenHigh],
      titleKey: 'ex_mix_title',
      bodyKey: 'ex_mix_body',
      whyKey: 'ex_mix_why',
      ref: 'Titze, 2018; Neumann, Schunda, Hoth, & Euler, 2005',
    }),
    exercise({
      id: 'sustain',
      kind: 'sustain',
      seconds: 45,
      pattern: 'sustain',
      targets: [mid],
      titleKey: 'ex_sustain_title',
      bodyKey: 'ex_sustain_body',
      whyKey: 'ex_sustain_why',
      ref: 'Stemple et al., 1994',
    }),
    exercise({
      id: 'cooldown',
      kind: 'cooldown',
      seconds: 55,
      pattern: 'glide',
      targets: [mid, low],
      titleKey: 'ex_cool_title',
      bodyKey: 'ex_cool_body',
      whyKey: 'ex_cool_why',
      ref: 'Titze, 2006; Titze, 2018',
    }),
  ];

  const seconds = exercises.reduce((sum, item) => sum + item.seconds, 0);
  return {
    seed: numericSeed,
    seconds,
    minutes: Math.round((seconds / 60) * 10) / 10,
    window,
    exercises,
  };
}

/** Every MIDI note an exercise might ask for. */
export function exerciseNotes(exercise) {
  if (exercise.pattern === 'scale') {
    const notes = [];
    for (const start of exercise.starts || []) {
      for (const step of exercise.steps || [0]) notes.push(start + step);
    }
    return notes;
  }
  return (exercise.targets || []).slice();
}
