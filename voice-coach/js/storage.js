/** Progress stored on this device. Export the JSON if you change browsers. */

export const STORAGE_KEY = 'isa-voice-coach-v1';

export function emptyState() {
  return { version: 1, settings: { lang: 'en' }, rangeTests: [], sessions: [] };
}

export function dayKeyFromDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function dayKeyFromIso(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return dayKeyFromDate(date);
}

function addDays(key, delta) {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + delta);
  return dayKeyFromDate(date);
}

/** Consecutive local days with a practice session or a range test. Today still counts if yesterday was done. */
export function computeStreak(dayKeys, todayKey) {
  const days = new Set((dayKeys || []).filter(Boolean));
  if (!todayKey) return 0;
  let cursor = days.has(todayKey) ? todayKey : addDays(todayKey, -1);
  let streak = 0;
  while (days.has(cursor)) {
    streak += 1;
    cursor = addDays(cursor, -1);
    if (streak > 4000) break;
  }
  return streak;
}

export function activityDayKeys(state) {
  const keys = [];
  for (const item of state.rangeTests || []) keys.push(dayKeyFromIso(item.date));
  for (const item of state.sessions || []) {
    if (item.completed === false) continue;
    keys.push(dayKeyFromIso(item.date));
  }
  return keys.filter(Boolean);
}

/** Monday-first weeks ending with the week that contains today. */
export function calendarWeeks(dayKeys, todayKey, weeks = 12) {
  const days = new Set(dayKeys);
  const [y, m, d] = todayKey.split('-').map(Number);
  const today = new Date(y, m - 1, d);
  const mondayIndex = (today.getDay() + 6) % 7;
  const start = new Date(today);
  start.setDate(today.getDate() - mondayIndex - (weeks - 1) * 7);
  const rows = [];
  for (let w = 0; w < weeks; w++) {
    const row = [];
    for (let i = 0; i < 7; i++) {
      const date = new Date(start);
      date.setDate(start.getDate() + w * 7 + i);
      const key = dayKeyFromDate(date);
      row.push({ key, done: days.has(key), today: key === todayKey, future: key > todayKey });
    }
    rows.push(row);
  }
  return rows;
}

function isNote(value) {
  return value == null || (Number.isFinite(value.midi) && typeof value.name === 'string');
}

function cleanTest(item) {
  if (!item || typeof item !== 'object' || typeof item.id !== 'string' || typeof item.date !== 'string') return null;
  return {
    id: item.id,
    date: item.date,
    durationSec: Number(item.durationSec) || 0,
    lowMidi: Number.isFinite(item.lowMidi) ? item.lowMidi : null,
    highMidi: Number.isFinite(item.highMidi) ? item.highMidi : null,
    medianLowMidi: Number.isFinite(item.medianLowMidi) ? item.medianLowMidi : null,
    medianHighMidi: Number.isFinite(item.medianHighMidi) ? item.medianHighMidi : null,
    falsettoHighMidi: Number.isFinite(item.falsettoHighMidi) ? item.falsettoHighMidi : null,
    tessituraLow: Number.isFinite(item.tessituraLow) ? item.tessituraLow : null,
    tessituraHigh: Number.isFinite(item.tessituraHigh) ? item.tessituraHigh : null,
    voiceId: typeof item.voiceId === 'string' ? item.voiceId : null,
    voiceLabel: typeof item.voiceLabel === 'string' ? item.voiceLabel : null,
    accuracy: Number.isFinite(item.accuracy) ? item.accuracy : null,
    sustainSec: Number.isFinite(item.sustainSec) ? item.sustainSec : null,
    notes: typeof item.notes === 'string' ? item.notes.slice(0, 2000) : '',
    lowName: isNote(item.low) ? item.low?.name || null : null,
    highName: isNote(item.high) ? item.high?.name || null : null,
  };
}

function cleanSession(item) {
  if (!item || typeof item !== 'object' || typeof item.id !== 'string' || typeof item.date !== 'string') return null;
  const exercises = Array.isArray(item.exercises)
    ? item.exercises.slice(0, 40).map(ex => ({
      id: String(ex.id || ''),
      titleKey: String(ex.titleKey || ''),
      score: Number.isFinite(ex.score) ? ex.score : null,
      completed: ex.completed !== false,
    }))
    : [];
  return {
    id: item.id,
    date: item.date,
    durationSec: Number(item.durationSec) || 0,
    exercises,
    lowMidi: Number.isFinite(item.lowMidi) ? item.lowMidi : null,
    highMidi: Number.isFinite(item.highMidi) ? item.highMidi : null,
    accuracy: Number.isFinite(item.accuracy) ? item.accuracy : null,
    effort: Number.isFinite(item.effort) ? Math.max(1, Math.min(5, Math.round(item.effort))) : null,
    notes: typeof item.notes === 'string' ? item.notes.slice(0, 2000) : '',
    extended: !!item.extended,
    easyDay: !!item.easyDay,
    completed: item.completed !== false,
  };
}

export function normalizeState(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!Array.isArray(raw.rangeTests) || !Array.isArray(raw.sessions)) return null;
  const lang = raw.settings && raw.settings.lang === 'fa' ? 'fa' : 'en';
  return {
    version: 1,
    settings: { lang },
    rangeTests: raw.rangeTests.map(cleanTest).filter(Boolean),
    sessions: raw.sessions.map(cleanSession).filter(Boolean),
  };
}

export function mergeState(current, incoming) {
  const base = normalizeState(current) || emptyState();
  const next = normalizeState(incoming);
  if (!next) return { ok: false, error: 'bad-shape', state: base };
  const tests = new Map(base.rangeTests.map(item => [item.id, item]));
  for (const item of next.rangeTests) tests.set(item.id, item);
  const sessions = new Map(base.sessions.map(item => [item.id, item]));
  for (const item of next.sessions) sessions.set(item.id, item);
  const state = {
    version: 1,
    settings: { lang: next.settings.lang || base.settings.lang },
    rangeTests: [...tests.values()].sort((a, b) => a.date < b.date ? 1 : -1),
    sessions: [...sessions.values()].sort((a, b) => a.date < b.date ? 1 : -1),
  };
  return { ok: true, state };
}

export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'bad-json' };
  }
  const state = normalizeState(data);
  if (!state) return { ok: false, error: 'bad-shape' };
  return { ok: true, state };
}

export function exportJson(state) {
  return JSON.stringify(normalizeState(state) || emptyState(), null, 2);
}

export function loadState(storage) {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return emptyState();
    return normalizeState(JSON.parse(raw)) || emptyState();
  } catch {
    return emptyState();
  }
}

export function saveState(storage, state) {
  try {
    storage.setItem(STORAGE_KEY, exportJson(state));
    return { ok: true };
  } catch {
    return { ok: false, error: 'quota' };
  }
}

export function latestRange(state) {
  const tests = (state.rangeTests || [])
    .filter(item => item.lowMidi != null && item.highMidi != null)
    .slice()
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  return tests[0] || null;
}

export function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
