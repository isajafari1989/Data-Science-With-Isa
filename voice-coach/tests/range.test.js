import { test } from 'node:test';
import assert from 'node:assert/strict';
import { midiToHz, noteName } from '../js/notes.js';
import {
  buildRangeReport,
  estimateVoiceType,
  findStableHolds,
  scorePitchMatch,
  scoreSustain,
  suggestGuitarKeys,
  summarizeHolds,
} from '../js/range.js';

function framesFor(midi, start, duration, every = 50, extra = {}) {
  const hz = extra.hz ?? midiToHz(midi);
  const out = [];
  for (let t = start; t <= start + duration; t += every) {
    out.push({
      t,
      hz,
      clarity: extra.clarity ?? 0.98,
      rms: extra.rms ?? 0.12,
    });
  }
  return out;
}

test('a note held for a second counts, a short crack does not', () => {
  const good = findStableHolds(framesFor(41, 0, 1200));
  assert.equal(good.holds.length, 1);
  assert.equal(good.holds[0].name, 'F2');
  assert.ok(good.holds[0].durationMs >= 1000);

  const blip = findStableHolds(framesFor(41, 0, 400));
  assert.equal(blip.holds.length, 0);
  assert.ok(blip.pending);
  assert.equal(blip.pending.ready, false);
});

test('a pitch jump splits the hold so a crack is rejected', () => {
  const frames = [
    ...framesFor(41, 0, 600),
    ...framesFor(60, 650, 200),
    ...framesFor(41, 900, 600),
  ];
  const { holds } = findStableHolds(frames);
  assert.equal(holds.length, 0);
});

test('a slide that never settles is not a note', () => {
  const frames = [];
  for (let i = 0; i <= 40; i++) {
    const midiFloat = 41 + i * 0.2;
    frames.push({
      t: i * 50,
      hz: midiToHz(midiFloat),
      clarity: 0.98,
      rms: 0.12,
    });
  }
  assert.equal(findStableHolds(frames).holds.length, 0);
});

test('quiet hum and muddy pitch are ignored', () => {
  const quiet = findStableHolds(framesFor(41, 0, 1500, 50, { rms: 0.002 }));
  assert.equal(quiet.holds.length, 0);
  const muddy = findStableHolds(framesFor(41, 0, 1500, 50, { clarity: 0.2 }));
  assert.equal(muddy.holds.length, 0);
});

test('best and median across repeated holds', () => {
  const frames = [
    ...framesFor(43, 0, 1200),
    ...framesFor(41, 2000, 1200),
    ...framesFor(42, 4000, 1200),
  ];
  const { holds } = findStableHolds(frames);
  assert.equal(holds.length, 3);
  const low = summarizeHolds(holds, 'low');
  const high = summarizeHolds(holds, 'high');
  assert.equal(low.best.name, 'F2');
  assert.equal(high.best.name, 'G2');
  assert.equal(low.median.name, 'F#2');
  assert.equal(noteName(low.median.midi), 'F#2');
});

test('pitch match scores a close steady note higher than a miss', () => {
  const close = scorePitchMatch(framesFor(45, 0, 1000), midiToHz(45));
  assert.equal(close.matched, true);
  assert.ok(close.score >= 90, `score ${close.score}`);
  const miss = scorePitchMatch(framesFor(47, 0, 1000), midiToHz(45));
  assert.ok(miss.score < close.score);
  assert.equal(scorePitchMatch([], midiToHz(45)).score, 0);
});

test('sustain uses the longest steady hold', () => {
  const frames = [...framesFor(48, 0, 800), ...framesFor(48, 1500, 2500)];
  const result = scoreSustain(frames);
  assert.ok(result.durationMs >= 2500);
  assert.equal(result.name, 'C3');
  assert.ok(result.score > 20);
});

test('voice type is a cautious estimate and flags a narrow range', () => {
  const lowSong = estimateVoiceType(41, 47);
  assert.equal(lowSong.id, 'bass-baritone');
  assert.equal(lowSong.narrow, true);
  assert.match(lowSong.caveat, /early guess/);

  const secondSong = estimateVoiceType(45, 53);
  assert.equal(secondSong.id, 'baritone');
  assert.equal(secondSong.narrow, true);

  assert.equal(estimateVoiceType(40, 64).id, 'bass');
  assert.equal(estimateVoiceType(43, 67).id, 'baritone');
  assert.equal(estimateVoiceType(48, 72).id, 'tenor');
  assert.equal(estimateVoiceType(48, 72).narrow, false);
  assert.match(estimateVoiceType(43, 67).caveat, /not a diagnosis/);
});

test('report keeps chest and falsetto apart and uses best plus median', () => {
  const report = buildRangeReport({
    lowHolds: findStableHolds([...framesFor(41, 0, 1200), ...framesFor(43, 2000, 1200)]).holds,
    highHolds: findStableHolds(framesFor(53, 0, 1200)).holds,
    falsettoHolds: findStableHolds(framesFor(60, 0, 1200)).holds,
    matchScores: [{ score: 80 }, { score: 100 }],
    sustain: { durationMs: 3000, score: 30 },
  });
  assert.equal(report.low.best.name, 'F2');
  assert.equal(report.low.median.name, 'F#2');
  assert.equal(report.highMidi, 53);
  assert.equal(report.falsettoHighMidi, 60);
  assert.equal(report.accuracy, 90);
  assert.ok(report.tessitura.low > report.lowMidi);
  assert.ok(report.tessitura.high < report.highMidi);
  assert.ok(report.guitar.length);
});

test('guitar suggestions stay inside the voice and only use known chords', () => {
  const ideas = suggestGuitarKeys({ lowMidi: 41, highMidi: 53 });
  assert.ok(ideas.length >= 2);
  const allowed = new Set(['G', 'C', 'D', 'Em', 'Am', 'A', 'E', 'Dm']);
  for (const idea of ideas) {
    assert.ok(idea.melodyLow >= 41 && idea.melodyHigh <= 53, idea.sounding);
    assert.ok(idea.capo >= 0 && idea.capo <= 5);
    for (const chord of idea.chords) assert.ok(allowed.has(chord), chord);
  }
  assert.ok(ideas.some(idea => idea.shapeId === 'G' && idea.capo === 0));
});

test('a capo is only suggested to move a shape up into the range', () => {
  const ideas = suggestGuitarKeys({ lowMidi: 72, highMidi: 84 });
  assert.ok(ideas.length);
  assert.ok(ideas.some(idea => idea.capo > 0));
  for (const idea of ideas) {
    assert.ok(idea.melodyLow >= 72 && idea.melodyHigh <= 84);
  }
});
