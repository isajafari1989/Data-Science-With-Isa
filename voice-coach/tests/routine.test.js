import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exerciseNotes, extensionGate, generateRoutine, practiceWindow } from '../js/routine.js';

const REQUIRED = [
  'breath', 'sovt-hum', 'sovt-straw', 'sovt-tongue',
  'vfe-sustain', 'vfe-up', 'vfe-down', 'vfe-steps',
  'scales', 'pitch-match', 'mix-siren', 'sustain', 'cooldown',
];

function notesOf(routine) {
  return routine.exercises.flatMap(exerciseNotes);
}

function rangeOf(low, high, falsetto = null) {
  const span = high - low;
  const inset = span >= 12 ? 2 : span <= 4 ? 0 : 1;
  return {
    lowMidi: low,
    highMidi: high,
    tessituraLow: low + inset,
    tessituraHigh: high - inset,
    falsettoHighMidi: falsetto,
  };
}

test('a new singer gets a short gentle routine inside a starter fifth', () => {
  const routine = generateRoutine(null, [], '2026-12-06');
  assert.ok(routine.seconds >= 600 && routine.seconds <= 900);
  assert.ok(routine.minutes >= 10 && routine.minutes <= 15);
  assert.equal(routine.window.tested, false);
  assert.equal(routine.window.reason, 'starter');
  const ids = routine.exercises.map(item => item.id);
  for (const id of REQUIRED) assert.ok(ids.includes(id), id);
  for (const midi of notesOf(routine)) {
    assert.ok(midi >= 48 && midi <= 55, `note ${midi} left the starter range`);
  }
  const match = routine.exercises.find(item => item.id === 'pitch-match');
  assert.equal(match.feedback, 'faded');
  assert.ok(match.fadeAfter >= 1 && match.fadeAfter < match.targets.length);
});

test('with no easy days yet, pitches stay in the comfortable zone', () => {
  const range = rangeOf(40, 64);
  const routine = generateRoutine(range, [], 'day-1');
  assert.equal(routine.window.extend, 0);
  assert.equal(routine.window.easyDay, false);
  const ceiling = range.tessituraHigh;
  const floor = range.tessituraLow;
  for (const midi of notesOf(routine)) {
    assert.ok(midi >= floor && midi <= ceiling, `note ${midi} outside ${floor}-${ceiling}`);
  }
});

test('two easy accurate days open the range by one semitone', () => {
  const range = rangeOf(41, 65);
  const history = [
    { completed: true, effort: 2, accuracy: 80 },
    { completed: true, effort: 1, accuracy: 88 },
  ];
  assert.equal(extensionGate(history).reason, 'easy-days');
  const routine = generateRoutine(range, history, 'day-3');
  assert.equal(routine.window.extend, 1);
  assert.equal(routine.window.high, range.tessituraHigh + 1);
  assert.equal(routine.window.low, range.tessituraLow - 1);
  const scale = routine.exercises.find(item => item.id === 'scales');
  const tops = scale.starts.map(start => start + scale.steps[scale.steps.length - 1]);
  assert.ok(tops.includes(routine.window.high));
  for (const midi of notesOf(routine).filter((_, i) => true)) {
    assert.ok(midi >= range.lowMidi - 1 && midi <= range.highMidi + 1);
  }
});

test('a strained day makes the next routine smaller, even if older days were easy', () => {
  const range = rangeOf(41, 65);
  const history = [
    { completed: true, effort: 1, accuracy: 90 },
    { completed: true, effort: 5, accuracy: 92 },
  ];
  const gate = extensionGate(history);
  assert.equal(gate.easyDay, true);
  assert.equal(gate.extend, -1);
  const routine = generateRoutine(range, history, 'rest');
  assert.equal(routine.window.easyDay, true);
  assert.equal(routine.window.extend, 0);
  assert.ok(routine.window.high < range.tessituraHigh);
  assert.ok(routine.window.low > range.tessituraLow);
  for (const midi of notesOf(routine)) {
    assert.ok(midi >= routine.window.low && midi <= routine.window.high);
  }
});

test('a newest-first history still judges the latest day', () => {
  const history = [
    { date: '2026-12-02T12:00:00.000Z', completed: true, effort: 5, accuracy: 90 },
    { date: '2026-12-01T12:00:00.000Z', completed: true, effort: 1, accuracy: 95 },
  ];
  assert.equal(extensionGate(history).reason, 'hard-day');
});

test('easy effort with poor accuracy does not widen the range', () => {
  const history = [
    { completed: true, effort: 2, accuracy: 40 },
    { completed: true, effort: 1, accuracy: 55 },
  ];
  assert.equal(extensionGate(history).extend, 0);
  const oneDay = [{ completed: true, effort: 1, accuracy: 99 }];
  assert.equal(extensionGate(oneDay).reason, 'building');
});

test('a wider new range test moves the routine up with it', () => {
  const before = practiceWindow(rangeOf(43, 55), []);
  const after = practiceWindow(rangeOf(43, 67), []);
  assert.ok(after.high > before.high);
  assert.ok(after.low >= before.low - 2);
});

test('the same day seed is stable and a new day can change the drill', () => {
  const range = rangeOf(40, 64);
  const a = generateRoutine(range, [], '2026-12-06');
  const b = generateRoutine(range, [], '2026-12-06');
  assert.deepEqual(a.exercises.find(item => item.id === 'pitch-match').targets, b.exercises.find(item => item.id === 'pitch-match').targets);
  const other = generateRoutine(range, [], '2026-12-07');
  const left = a.exercises.find(item => item.id === 'scales').starts.join(',');
  const right = other.exercises.find(item => item.id === 'scales').starts.join(',');
  const matchA = a.exercises.find(item => item.id === 'pitch-match').targets.join(',');
  const matchB = other.exercises.find(item => item.id === 'pitch-match').targets.join(',');
  assert.ok(left !== right || matchA !== matchB);
});

test('falsetto does not raise the siren before easy days', () => {
  const range = rangeOf(45, 62, 69);
  const routine = generateRoutine(range, [], 'first');
  const mix = routine.exercises.find(item => item.id === 'mix-siren');
  assert.ok(Math.max(...mix.targets) <= range.tessituraHigh);
});

test('falsetto lets the mix siren step slightly above the chest edge when days were easy', () => {
  const range = rangeOf(45, 62, 69);
  const history = [
    { completed: true, effort: 2, accuracy: 75 },
    { completed: true, effort: 2, accuracy: 80 },
  ];
  const routine = generateRoutine(range, history, 'mix');
  const mix = routine.exercises.find(item => item.id === 'mix-siren');
  const top = Math.max(...mix.targets);
  assert.ok(top > range.highMidi);
  assert.ok(top <= range.highMidi + 3);
  assert.ok(top <= 69);
});

test('cooldown descends and every exercise has a why and a time', () => {
  const routine = generateRoutine(rangeOf(43, 67), [], 'why');
  const cool = routine.exercises.find(item => item.id === 'cooldown');
  assert.ok(cool.targets[0] > cool.targets[1]);
  for (const exercise of routine.exercises) {
    assert.ok(exercise.whyKey);
    assert.ok(exercise.ref);
    assert.ok(exercise.seconds >= 30);
    assert.ok(exercise.titleKey && exercise.bodyKey);
  }
});
