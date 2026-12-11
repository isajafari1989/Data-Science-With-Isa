import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  activityDayKeys,
  calendarWeeks,
  computeStreak,
  emptyState,
  exportJson,
  mergeState,
  parseBackup,
} from '../js/storage.js';

test('streak counts a run of days and stays alive until the day ends', () => {
  const days = ['2026-12-03', '2026-12-04', '2026-12-05'];
  assert.equal(computeStreak(days, '2026-12-05'), 3);
  assert.equal(computeStreak(days, '2026-12-06'), 3);
  assert.equal(computeStreak(days, '2026-12-07'), 0);
  assert.equal(computeStreak(['2026-12-01', '2026-12-03'], '2026-12-03'), 1);
});

test('calendar marks practice days', () => {
  const weeks = calendarWeeks(['2026-12-06'], '2026-12-06', 2);
  assert.equal(weeks.length, 2);
  assert.equal(weeks[0].length, 7);
  const today = weeks.flat().find(day => day.today);
  assert.equal(today.done, true);
  assert.equal(today.key, '2026-12-06');
});

test('export and import round-trip, and merge keeps both histories', () => {
  const state = emptyState();
  state.rangeTests.push({
    id: 't1',
    date: '2026-12-01T10:00:00.000Z',
    durationSec: 80,
    lowMidi: 41,
    highMidi: 53,
    accuracy: 70,
    notes: 'morning',
  });
  state.sessions.push({
    id: 's1',
    date: '2026-12-01T10:20:00.000Z',
    durationSec: 700,
    exercises: [{ id: 'sovt-hum', titleKey: 'ex_hum_title', score: 80, completed: true }],
    lowMidi: 43,
    highMidi: 55,
    accuracy: 80,
    effort: 2,
    notes: 'felt easy',
    completed: true,
  });
  const raw = exportJson(state);
  const parsed = parseBackup(raw);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.state.sessions[0].effort, 2);
  assert.equal(parsed.state.sessions[0].exercises[0].id, 'sovt-hum');
  assert.deepEqual(activityDayKeys(parsed.state).length > 0, true);

  const other = emptyState();
  other.sessions.push({
    id: 's2',
    date: '2026-12-02T10:00:00.000Z',
    durationSec: 600,
    exercises: [],
    accuracy: 75,
    effort: 3,
    notes: '',
    completed: true,
  });
  const merged = mergeState(parsed.state, other);
  assert.equal(merged.ok, true);
  assert.equal(merged.state.sessions.length, 2);
  assert.equal(merged.state.rangeTests.length, 1);

  const again = mergeState(merged.state, parsed.state);
  assert.equal(again.state.sessions.length, 2);
});

test('bad backup files are refused', () => {
  assert.equal(parseBackup('{').ok, false);
  assert.equal(parseBackup('{"hello":1}').ok, false);
  assert.equal(parseBackup('[]').ok, false);
});
