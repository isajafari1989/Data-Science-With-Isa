/**
 * Range-test logic, voice-type estimate, and guitar-key suggestions.
 * These functions only look at pitch frames. The microphone stays in the browser.
 */

import { centsBetween, clamp, describePitch, hzToMidi, keyName, midiToHz, noteName } from './notes.js';

const HOLD_DEFAULTS = {
  minDurationMs: 1000,
  maxAbsCents: 40,
  minClarity: 0.85,
  minRms: 0.01,
  maxGapMs: 180,
};

function frameOk(frame, opt) {
  return !!(frame && frame.hz && frame.clarity >= opt.minClarity && frame.rms >= opt.minRms);
}

/**
 * Notes held steadily for at least `minDurationMs`.
 * A crack, a slide onto the next note, or a quiet gap ends the hold.
 * Short noises never become a result.
 */
export function findStableHolds(frames, options = {}) {
  const opt = { ...HOLD_DEFAULTS, ...options };
  const holds = [];
  let cur = null;

  function snapshot(open) {
    if (!cur) return null;
    const durationMs = cur.lastT - cur.startT;
    const sorted = cur.hzs.slice().sort((a, b) => a - b);
    const medianHz = sorted[Math.floor((sorted.length - 1) / 2)];
    const info = describePitch(medianHz);
    const meanAbsCents = cur.cents.reduce((s, c) => s + Math.abs(c), 0) / cur.cents.length;
    return {
      midi: info.midi,
      hz: medianHz,
      name: info.name,
      start: cur.startT,
      end: cur.lastT,
      durationMs,
      meanAbsCents,
      ready: durationMs >= opt.minDurationMs && open !== 'short',
    };
  }

  function close() {
    const snap = snapshot();
    if (snap && snap.ready) holds.push(snap);
    cur = null;
  }

  for (const frame of frames || []) {
    if (!frameOk(frame, opt)) {
      if (cur && frame.t - cur.lastT > opt.maxGapMs) close();
      continue;
    }
    const info = describePitch(frame.hz);
    const settled = Math.abs(info.cents) <= opt.maxAbsCents;
    if (!settled) {
      close();
      continue;
    }
    if (!cur || frame.t - cur.lastT > opt.maxGapMs || info.midi !== cur.midi) {
      close();
      cur = { midi: info.midi, startT: frame.t, lastT: frame.t, hzs: [frame.hz], cents: [info.cents] };
      continue;
    }
    cur.lastT = frame.t;
    cur.hzs.push(frame.hz);
    cur.cents.push(info.cents);
  }

  const pending = snapshot();
  close();
  return { holds, pending };
}

/** Did the voice actually reach both ends of a glide? A slide does not need a one-second hold. */
export function scoreGlide(frames, fromMidi, toMidi, options = {}) {
  const minClarity = options.minClarity ?? 0.85;
  const minRms = options.minRms ?? 0.01;
  let minM = Infinity;
  let maxM = -Infinity;
  let count = 0;
  for (const frame of frames || []) {
    if (!frame || !frame.hz || frame.clarity < minClarity || frame.rms < minRms) continue;
    const midi = hzToMidi(frame.hz);
    count += 1;
    if (midi < minM) minM = midi;
    if (midi > maxM) maxM = midi;
  }
  if (!count) return { score: 0, reachedLow: false, reachedHigh: false };
  const low = Math.min(fromMidi, toMidi);
  const high = Math.max(fromMidi, toMidi);
  const reachedLow = minM <= low + 0.6;
  const reachedHigh = maxM >= high - 0.6;
  return { score: (reachedLow ? 50 : 0) + (reachedHigh ? 50 : 0), reachedLow, reachedHigh };
}

/** Best (most extreme) hold and the median hold. `mode` is 'low' or 'high'. */
export function summarizeHolds(holds, mode = 'low') {
  const list = (holds || []).filter(h => h && Number.isFinite(h.hz));
  if (!list.length) return { count: 0, best: null, median: null };
  const sorted = list.slice().sort((a, b) => a.hz - b.hz);
  const best = mode === 'high' ? sorted[sorted.length - 1] : sorted[0];
  let medianHz;
  if (sorted.length % 2 === 1) medianHz = sorted[(sorted.length - 1) / 2].hz;
  else {
    const a = sorted[sorted.length / 2 - 1].hz;
    const b = sorted[sorted.length / 2].hz;
    medianHz = Math.sqrt(a * b);
  }
  const med = describePitch(medianHz);
  return {
    count: sorted.length,
    best: { midi: best.midi, hz: best.hz, name: best.name, durationMs: best.durationMs },
    median: { midi: med.midi, hz: medianHz, name: med.name },
  };
}

/** Inner zone a singer can live in. Very small ranges are left as they are. */
export function comfortableTessitura(lowMidi, highMidi) {
  if (!Number.isFinite(lowMidi) || !Number.isFinite(highMidi)) return null;
  let low = Math.round(lowMidi);
  let high = Math.round(highMidi);
  if (high < low) [low, high] = [high, low];
  const span = high - low;
  if (span <= 4) return { low, high, narrow: true };
  const inset = span >= 12 ? 2 : 1;
  return { low: low + inset, high: high - inset, narrow: false };
}

const VOICE_TEMPLATES = [
  { id: 'bass', name: 'Bass', low: 40, high: 64 },
  { id: 'baritone', name: 'Baritone', low: 43, high: 67 },
  { id: 'tenor', name: 'Tenor', low: 48, high: 72 },
];

function narrowType(lowMidi) {
  if (lowMidi <= 42) return { id: 'bass-baritone', label: 'Bass–baritone' };
  if (lowMidi <= 46) return { id: 'baritone', label: 'Baritone' };
  if (lowMidi <= 50) return { id: 'baritone-tenor', label: 'Baritone–tenor' };
  return { id: 'tenor', label: 'Tenor' };
}

/**
 * A cautious estimate from pitch range only.
 * Narrow results (under an octave) are labeled from the lowest note and flagged.
 */
export function estimateVoiceType(lowMidi, highMidi) {
  if (!Number.isFinite(lowMidi) || !Number.isFinite(highMidi)) return null;
  let low = Math.round(Math.min(lowMidi, highMidi));
  let high = Math.round(Math.max(lowMidi, highMidi));
  const span = high - low;
  const narrow = span <= 12;
  const caveat = narrow
    ? 'Your measured range is still small, so this is only an early guess. It can change when more notes feel easy.'
    : 'This is an estimate from pitch range only. Voice type also depends on tone color and where the voice likes to sit. It is not a diagnosis.';

  if (narrow) return { ...narrowType(low), narrow, span, caveat };

  const mid = (low + high) / 2;
  const scored = VOICE_TEMPLATES.map(t => {
    const tMid = (t.low + t.high) / 2;
    let score = Math.abs(mid - tMid) * 0.5 + Math.abs(low - t.low) * 0.5;
    if (low > t.low + 4) score += (low - (t.low + 4)) * 1.2;
    if (low <= t.low - 3) score += (t.low - low) * 0.8;
    return { ...t, score };
  }).sort((a, b) => a.score - b.score);

  const best = scored[0];
  const second = scored[1];
  const order = ['bass', 'baritone', 'tenor'];
  if (second.score - best.score < 1.2) {
    const a = order.indexOf(best.id);
    const b = order.indexOf(second.id);
    if (Math.abs(a - b) === 1) {
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      return {
        id: `${order[lo]}-${order[hi]}`,
        label: `${VOICE_TEMPLATES[lo].name}–${VOICE_TEMPLATES[hi].name.toLowerCase()}`,
        narrow,
        span,
        caveat,
      };
    }
  }
  return { id: best.id, label: best.name, narrow, span, caveat };
}

/** How closely a held note matched a target. 100 is dead on and steady. */
export function scorePitchMatch(frames, targetHz, options = {}) {
  const { holds } = findStableHolds(frames, { minDurationMs: 700, ...options });
  if (!holds.length) {
    return { score: 0, cents: null, stabilityCents: null, durationMs: 0, matched: false };
  }
  let best = holds[0];
  let bestAbs = Infinity;
  for (const hold of holds) {
    const abs = Math.abs(centsBetween(hold.hz, targetHz));
    if (abs < bestAbs) {
      bestAbs = abs;
      best = hold;
    }
  }
  const cents = centsBetween(best.hz, targetHz);
  const stability = best.meanAbsCents;
  const accuracy = Math.max(0, 1 - Math.abs(cents) / 50);
  const steady = Math.max(0, 1 - stability / 35);
  return {
    score: Math.round(100 * (0.75 * accuracy + 0.25 * steady)),
    cents,
    stabilityCents: stability,
    durationMs: best.durationMs,
    matched: true,
    midi: best.midi,
    name: best.name,
  };
}

export function scoreSustain(frames, options = {}) {
  const { holds } = findStableHolds(frames, { minDurationMs: 1000, ...options });
  if (!holds.length) return { durationMs: 0, score: 0, midi: null, name: null, driftCents: null };
  const longest = holds.reduce((a, b) => (a.durationMs >= b.durationMs ? a : b));
  return {
    durationMs: longest.durationMs,
    midi: longest.midi,
    name: longest.name,
    driftCents: longest.meanAbsCents,
    score: clamp(Math.round(longest.durationMs / 100), 0, 100),
  };
}

/** Share of target notes that were held near the pitch, even briefly. */
export function scoreAgainstTargets(frames, targetMidis, options = {}) {
  const targets = (targetMidis || []).filter(n => Number.isFinite(n));
  if (!targets.length) return { score: null, hits: 0, total: 0, meanAbsCents: null };
  const { holds } = findStableHolds(frames, { minDurationMs: 450, ...options });
  let hits = 0;
  let centsSum = 0;
  for (const midi of targets) {
    const targetHz = midiToHz(midi);
    let best = Infinity;
    for (const hold of holds) {
      best = Math.min(best, Math.abs(centsBetween(hold.hz, targetHz)));
    }
    if (best <= (options.maxHitCents ?? 45)) {
      hits += 1;
      centsSum += best;
    }
  }
  return {
    score: Math.round((100 * hits) / targets.length),
    hits,
    total: targets.length,
    meanAbsCents: hits ? centsSum / hits : null,
  };
}

export function buildRangeReport(input) {
  const low = summarizeHolds(input.lowHolds, 'low');
  const high = summarizeHolds(input.highHolds, 'high');
  const falsetto = summarizeHolds(input.falsettoHolds, 'high');
  const matchScores = input.matchScores || [];
  const accuracy = matchScores.length
    ? Math.round(matchScores.reduce((sum, item) => sum + (item.score || 0), 0) / matchScores.length)
    : null;

  let lowMidi = low.best ? low.best.midi : null;
  let highMidi = high.best ? high.best.midi : null;
  if (lowMidi != null && highMidi != null && highMidi < lowMidi) {
    const swap = lowMidi;
    lowMidi = highMidi;
    highMidi = swap;
  }
  const tessitura = lowMidi != null && highMidi != null ? comfortableTessitura(lowMidi, highMidi) : null;
  const voice = lowMidi != null && highMidi != null ? estimateVoiceType(lowMidi, highMidi) : null;
  const falsettoHighMidi = falsetto.best ? falsetto.best.midi : null;
  const guitar = lowMidi != null && highMidi != null
    ? suggestGuitarKeys({ lowMidi, highMidi, falsettoHighMidi })
    : [];

  return {
    low,
    high,
    falsetto,
    lowMidi,
    highMidi,
    medianLowMidi: low.median ? low.median.midi : null,
    medianHighMidi: high.median ? high.median.midi : null,
    falsettoHighMidi,
    tessitura,
    voice,
    accuracy,
    sustain: input.sustain || null,
    guitar,
    matchCount: matchScores.length,
  };
}

/** Open-chord shapes Isa already plays. Capo only moves these shapes up. */
export const GUITAR_SHAPES = [
  { id: 'G', tonic: 7, minor: false, chords: ['G', 'C', 'D', 'Em', 'Am'] },
  { id: 'Em', tonic: 4, minor: true, chords: ['Em', 'G', 'D', 'Am', 'C'] },
  { id: 'Am', tonic: 9, minor: true, chords: ['Am', 'Dm', 'E', 'C', 'G'] },
  { id: 'C', tonic: 0, minor: false, chords: ['C', 'G', 'Am', 'Dm'] },
  { id: 'D', tonic: 2, minor: false, chords: ['D', 'G', 'A', 'Em'] },
  { id: 'A', tonic: 9, minor: false, chords: ['A', 'D', 'E'] },
  { id: 'E', tonic: 4, minor: false, chords: ['E', 'A'] },
  { id: 'Dm', tonic: 2, minor: true, chords: ['Dm', 'Am'] },
];

function placements(lowMidi, highMidi, pitchClass) {
  const found = [];
  for (const span of [12, 7, 4, 0]) {
    for (let midi = lowMidi - span; midi <= highMidi; midi++) {
      if (((midi % 12) + 12) % 12 !== pitchClass) continue;
      const melodyLow = midi;
      const melodyHigh = midi + span;
      if (melodyLow < lowMidi || melodyHigh > highMidi) continue;
      const padded = melodyLow >= lowMidi + 1 && melodyHigh <= highMidi - 1;
      found.push({ span, melodyLow, melodyHigh, padded });
    }
  }
  return found;
}

/**
 * Keys and capo positions whose melody can sit inside the measured chest range.
 * A capo never lowers a song. Lower keys are separate suggestions.
 */
export function suggestGuitarKeys(range, options = {}) {
  const lowMidi = Math.round(Math.min(range.lowMidi, range.highMidi));
  const highMidi = Math.round(Math.max(range.lowMidi, range.highMidi));
  const limit = options.limit ?? 4;
  const maxCapo = options.maxCapo ?? 5;
  const ideas = [];

  for (const shape of GUITAR_SHAPES) {
    for (let capo = 0; capo <= maxCapo; capo++) {
      const pc = (shape.tonic + capo) % 12;
      const optionsForKey = placements(lowMidi, highMidi, pc);
      if (!optionsForKey.length) continue;
      let best = null;
      for (const place of optionsForKey) {
        const centerDist = Math.abs((place.melodyLow + place.melodyHigh) / 2 - (lowMidi + highMidi) / 2);
        const score = (place.span === 12 ? 24 : place.span === 7 ? 16 : place.span === 4 ? 9 : 4)
          + (place.padded ? 3 : 0)
          + shape.chords.length * 0.7
          - centerDist * 0.4
          - capo * 0.85;
        if (!best || score > best.score) best = { ...place, score };
      }
      ideas.push({
        shapeId: shape.id,
        chords: shape.chords.slice(),
        minor: shape.minor,
        capo,
        sounding: keyName(pc, shape.minor),
        melodyLow: best.melodyLow,
        melodyHigh: best.melodyHigh,
        melodyLowName: noteName(best.melodyLow),
        melodyHighName: noteName(best.melodyHigh),
        span: best.span,
        score: best.score,
      });
    }
  }

  ideas.sort((a, b) => b.score - a.score);
  const picked = [];
  const seenSound = new Set();
  const seenShape = new Set();
  for (const idea of ideas) {
    if (seenSound.has(idea.sounding) || seenShape.has(idea.shapeId)) continue;
    picked.push(idea);
    seenSound.add(idea.sounding);
    seenShape.add(idea.shapeId);
    if (picked.length >= limit) break;
  }
  return picked;
}
