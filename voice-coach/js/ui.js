import { createEngine } from './audio.js';
import { TERMS, translate } from './i18n.js';
import { midiToHz, noteName } from './notes.js';
import {
  buildRangeReport, findStableHolds, scoreAgainstTargets, scoreGlide, scorePitchMatch, scoreSustain,
} from './range.js';
import { exerciseNotes, generateRoutine, matchPlan } from './routine.js';
import {
  activityDayKeys, calendarWeeks, computeStreak, dayKeyFromDate, exportJson, latestRange,
  loadState, mergeState, parseBackup, saveState, uid,
} from './storage.js';

const state = {
  data: null,
  lang: 'en',
  screen: 'home',
  mic: 'off',
  noise: 0.006,
  live: { voiced: false, rms: 0, midiFloat: null, name: null, cents: null },
  trace: [],
  hideGuide: false,
  test: null,
  routineRun: null,
  drill: null,
  patternIndex: 0,
  detail: null,
  filter: 'all',
  term: null,
  pendingImport: null,
  scoringPaused: false,
};

let engine = null;
let breathTimer = null;
let playToken = 0;
let wake = null;
let scoreStamp = 0;

function t(key, vars) { return translate(state.lang, key, vars); }

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

const TERM_LABEL = {
  cents: { en: 'cents', fa: 'سنت' },
  tessitura: { en: 'tessitura', fa: 'تسیتورا' },
  falsetto: { en: 'falsetto', fa: 'فالستو' },
  passaggio: { en: 'passaggio', fa: 'پاساژ' },
  chest: { en: 'chest', fa: 'سینه‌ای' },
  sovt: { en: 'SOVT', fa: 'SOVT' },
  appoggio: { en: 'appoggio', fa: 'آپوجو' },
  semitone: { en: 'semitone', fa: 'نیم‌پرده' },
};

function termLabel(id) {
  const row = TERM_LABEL[id];
  return row ? (row[state.lang] || row.en) : id;
}

function rich(text) {
  const parts = String(text).split(/\[\[(\w+)\]\]/g);
  let html = '';
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 0) html += esc(parts[i]).replace(/\b[A-G](?:#|b)?\d\b/g, note => `<bdi dir="ltr">${note}</bdi>`);
    else {
      html += `<button type="button" class="term" data-act="term" data-term="${esc(parts[i])}">${esc(termLabel(parts[i]))}</button>`;
    }
  }
  return html;
}

function withNotes(text) {
  return esc(text).replace(/\b[A-G](?:#|b)?m?\d?\b/g, note => `<bdi dir="ltr">${note}</bdi>`);
}

function btn(act, label, cls = '') {
  return `<button type="button" class="btn ${cls}" data-act="${act}">${esc(label)}</button>`;
}

function todayKey() { return dayKeyFromDate(new Date()); }

function rangeInput() {
  const test = latestRange(state.data);
  if (!test) return null;
  return {
    lowMidi: test.lowMidi,
    highMidi: test.highMidi,
    tessituraLow: test.tessituraLow,
    tessituraHigh: test.tessituraHigh,
    falsettoHighMidi: test.falsettoHighMidi,
  };
}

function routineForToday() {
  return generateRoutine(rangeInput(), state.data.sessions, todayKey());
}

function applyLang() {
  document.documentElement.lang = state.lang === 'fa' ? 'fa' : 'en';
  document.documentElement.dir = state.lang === 'fa' ? 'rtl' : 'ltr';
  document.title = `${t('app_title')} · Data Science with Isa`;
}

function persist() {
  state.data.settings.lang = state.lang;
  const saved = saveState(localStorage, state.data);
  if (!saved.ok) toast(t('progress_quota'));
}

function toast(message) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = message;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.remove(), 3400);
}

async function keepAwake(on) {
  try {
    if (on && navigator.wakeLock) wake = await navigator.wakeLock.request('screen');
    else if (wake) { await wake.release(); wake = null; }
  } catch { /* older browsers */ }
}

async function ensureMic() {
  if (engine.active) { state.mic = 'on'; return true; }
  try {
    await engine.start();
    state.mic = 'on';
    return true;
  } catch (error) {
    const name = error && (error.code || error.name);
    if (name === 'insecure' || name === 'SecurityError') state.mic = 'insecure';
    else if (name === 'unsupported') state.mic = 'unsupported';
    else if (name === 'NotAllowedError' || name === 'NotFoundError') state.mic = 'denied';
    else state.mic = 'error';
    return false;
  }
}

function freshTest() {
  return {
    step: 'intro',
    startedAt: Date.now(),
    frames: [],
    lowHolds: [],
    highHolds: [],
    falsettoHolds: [],
    matchScores: [],
    sustain: null,
    report: null,
    savedId: null,
    notes: '',
  };
}

function currentExercise() {
  const run = state.routineRun;
  if (!run || run.phase !== 'do') return null;
  return run.routine.exercises[run.index] || null;
}

function enterExercise(index) {
  const run = state.routineRun;
  run.index = index;
  run.phase = 'do';
  run.frames = [];
  state.patternIndex = 0;
  state.drill = null;
  const exercise = run.routine.exercises[index];
  if (exercise && exercise.pattern === 'match') {
    state.drill = {
      targets: exercise.targets.slice(),
      index: 0,
      phase: 'ready',
      frames: [],
      scores: [],
      fadeAfter: exercise.fadeAfter ?? exercise.targets.length,
      last: null,
      busy: false,
    };
  }
}

function fadedNow() {
  const drill = state.drill;
  return !!(drill && drill.phase === 'sing' && drill.index >= (drill.fadeAfter ?? 99));
}

function guideNotes() {
  if (fadedNow()) return [];
  if (state.drill && (state.screen === 'test' || (state.screen === 'routine' && state.routineRun?.phase === 'do'))) {
    const note = state.drill.targets[state.drill.index];
    return Number.isFinite(note) ? [note] : [];
  }
  const exercise = currentExercise();
  if (!exercise) return [];
  if (exercise.pattern === 'scale') {
    const start = exercise.starts[state.patternIndex] ?? exercise.starts[0];
    return (exercise.steps || [0]).map(step => start + step);
  }
  return (exercise.targets || []).filter(note => Number.isFinite(note));
}

function onFrame(hit, now) {
  const quietish = !hit.hz || hit.clarity < 0.9;
  if (quietish) state.noise = state.noise * 0.96 + hit.rms * 0.04;
  const rmsMin = Math.max(0.01, state.noise * 4.2);
  const voiced = !!(hit.hz && hit.clarity >= 0.84 && hit.rms >= rmsMin);
  state.live = {
    voiced,
    rms: hit.rms,
    clarity: hit.clarity,
    hz: voiced ? hit.hz : null,
    midi: voiced ? hit.midi : null,
    midiFloat: voiced ? hit.midiFloat : null,
    cents: voiced ? hit.cents : null,
    name: voiced ? hit.name : null,
    aboveRoom: hit.rms > rmsMin * 1.3,
  };
  state.trace.push({ t: now, midi: voiced ? hit.midiFloat : null });
  const cutoff = now - 8000;
  while (state.trace.length && state.trace[0].t < cutoff) state.trace.shift();

  const drill = state.drill;
  if (drill && drill.phase === 'sing' && now >= drill.singUntil) finishSing();

  if (!state.scoringPaused && voicedPass(now)) {
    const frame = { t: now, hz: voiced ? hit.hz : null, clarity: hit.clarity || 0, rms: hit.rms || 0 };
    if (state.screen === 'test' && state.test && ['low', 'high', 'falsetto', 'sustain'].includes(state.test.step)) {
      state.test.frames.push(frame);
    } else if (drill && drill.phase === 'sing') drill.frames.push(frame);
    else if (state.screen === 'routine' && state.routineRun?.phase === 'do' && currentExercise()?.pattern !== 'match') {
      state.routineRun.frames.push(frame);
    }
  }
  paintPitch();
  if (now - scoreStamp > 400) {
    scoreStamp = now;
    paintHolds();
  }
}

function voicedPass() { return true; }

function finishSing() {
  const drill = state.drill;
  if (!drill || drill.phase !== 'sing') return;
  const midi = drill.targets[drill.index];
  const result = scorePitchMatch(drill.frames, midiToHz(midi));
  drill.scores.push(result);
  drill.last = result;
  drill.phase = 'score';
  drill.busy = false;
  render();
}

function paintPitch() {
  const note = document.getElementById('pitchNote');
  if (!note) return;
  const live = state.live;
  const hiding = fadedNow();
  note.textContent = hiding ? '♪' : live.voiced ? live.name : '–';
  const cents = document.getElementById('pitchCents');
  if (cents) {
    const target = targetCents();
    if (hiding) {
      cents.textContent = t('your_turn_faded');
      cents.className = 'cents';
    } else if (!live.voiced) {
      cents.textContent = state.mic === 'on' ? t('pitch_none') : '';
      cents.className = 'cents';
    } else if (target && Math.abs(target.cents) <= 45) {
      const n = Math.round(target.cents);
      cents.textContent = Math.abs(n) <= 12 ? t('pitch_cents_ok') : t(n > 0 ? 'pitch_cents_sharp' : 'pitch_cents_flat', { n: Math.abs(n) }).replace(/\[\[cents\]\]/g, termLabel('cents'));
      cents.className = Math.abs(n) <= 12 ? 'cents ok' : 'cents off';
    } else if (target && guideNotes().length > 1) {
      const notes = guideNotes();
      const inside = live.midiFloat >= Math.min(...notes) - 0.45 && live.midiFloat <= Math.max(...notes) + 0.45;
      if (inside) {
        cents.textContent = t('pitch_in_pattern');
        cents.className = 'cents ok';
      } else {
        const n = Math.round(target.cents);
        cents.textContent = t(n > 0 ? 'pitch_cents_sharp' : 'pitch_cents_flat', { n: Math.abs(n) }).replace(/\[\[cents\]\]/g, termLabel('cents'));
        cents.className = 'cents off';
      }
    } else if (target) {
      const n = Math.round(target.cents);
      cents.textContent = Math.abs(n) <= 12 ? t('pitch_cents_ok') : t(n > 0 ? 'pitch_cents_sharp' : 'pitch_cents_flat', { n: Math.abs(n) }).replace(/\[\[cents\]\]/g, termLabel('cents'));
      cents.className = Math.abs(n) <= 12 ? 'cents ok' : 'cents off';
    } else {
      const n = Math.round(live.cents || 0);
      cents.textContent = Math.abs(n) <= 12 ? t('pitch_cents_ok') : t(n > 0 ? 'pitch_cents_sharp' : 'pitch_cents_flat', { n: Math.abs(n) }).replace(/\[\[cents\]\]/g, termLabel('cents'));
      cents.className = Math.abs(n) <= 12 ? 'cents ok' : 'cents off';
    }
  }
  const gate = document.getElementById('pitchGate');
  if (gate) {
    if (state.mic !== 'on') gate.textContent = '';
    else if (live.voiced) gate.textContent = t('pitch_listen');
    else if (live.aboveRoom) gate.textContent = t('pitch_noise');
    else gate.textContent = t('pitch_quiet');
  }
  const bar = document.getElementById('levelBar');
  if (bar) {
    const level = Math.max(0, Math.min(100, ((Math.log10(live.rms + 1e-4) + 3) / 2.2) * 100));
    bar.style.width = `${level}%`;
    bar.style.background = live.voiced ? '#3ddc97' : '#8a8176';
  }
  document.querySelectorAll('.chip').forEach(chip => chip.classList.remove('on'));
  if (live.midiFloat != null) {
    let best = null;
    let bestAbs = 0.55;
    document.querySelectorAll('.chip').forEach(chip => {
      const midi = Number(chip.dataset.midi);
      if (!Number.isFinite(midi)) return;
      const abs = Math.abs(live.midiFloat - midi);
      if (abs < bestAbs) { bestAbs = abs; best = chip; }
    });
    if (best) best.classList.add('on');
  }
  drawTrace();
}

function targetCents() {
  if (state.hideGuide || state.live.midiFloat == null) return null;
  const notes = guideNotes();
  if (!notes.length) return null;
  let best = notes[0];
  let bestAbs = Infinity;
  for (const note of notes) {
    const abs = Math.abs(state.live.midiFloat - note);
    if (abs < bestAbs) { bestAbs = abs; best = note; }
  }
  return { midi: best, cents: (state.live.midiFloat - best) * 100 };
}

function paintHolds() {
  const box = document.getElementById('holdBox');
  if (!box || !state.test) return;
  box.innerHTML = holdInner();
}

function savedForStep() {
  const step = state.test.step;
  if (step === 'low') return state.test.lowHolds;
  if (step === 'high') return state.test.highHolds;
  if (step === 'falsetto') return state.test.falsettoHolds;
  return [];
}

function holdInner() {
  const live = findStableHolds(state.test.frames);
  const names = [...new Set([...savedForStep(), ...live.holds].map(hold => hold.name))];
  const pending = live.pending;
  const pills = names.length
    ? `<div class="holds">${names.map(name => `<span class="pill">${esc(name)}</span>`).join('')}</div>`
    : `<p class="hint">${esc(t('hold_empty'))}</p>`;
  let bar = '';
  if (pending) {
    const pct = Math.max(4, Math.min(100, (pending.durationMs / 1000) * 100));
    const label = pending.ready
      ? t('hold_got', { note: pending.name })
      : t('hold_progress', { note: pending.name, sec: (pending.durationMs / 1000).toFixed(1) });
    bar = `<div class="progress-line" aria-hidden="true"><i style="width:${pct}%"></i></div><p class="hint">${withNotes(label)}</p>`;
  }
  if (state.test.step === 'sustain') {
    const sec = pending ? (pending.durationMs / 1000).toFixed(1) : '0.0';
    bar = `<p class="note-xl" style="font-size:64px">${esc(t('sustain_time', { sec }))}</p>`;
  }
  return bar + pills;
}

function drawTrace() {
  const canvas = document.getElementById('trace');
  if (!canvas) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || 300;
  const h = canvas.clientHeight || 150;
  const wantW = Math.floor(w * dpr);
  const wantH = Math.floor(h * dpr);
  if (canvas.width !== wantW || canvas.height !== wantH) {
    canvas.width = wantW;
    canvas.height = wantH;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const notes = guideNotes();
  const values = state.trace.filter(point => point.midi != null).map(point => point.midi).concat(notes);
  let min = 43;
  let max = 57;
  if (values.length) {
    min = Math.min(...values) - 3;
    max = Math.max(...values) + 3;
    if (max - min < 8) {
      const mid = (max + min) / 2;
      min = mid - 4;
      max = mid + 4;
    }
  }
  const yOf = midi => 8 + (1 - (midi - min) / (max - min)) * (h - 16);
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'left';
  for (let midi = Math.ceil(min); midi <= Math.floor(max); midi += 2) {
    const y = yOf(midi);
    ctx.strokeStyle = 'rgba(255,255,255,.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(38, y);
    ctx.lineTo(w - 4, y);
    ctx.stroke();
    ctx.fillStyle = '#c9bfb2';
    ctx.fillText(noteName(midi), 4, y + 4);
  }
  if (notes.length && !fadedNow()) {
    ctx.strokeStyle = '#f0b429';
    ctx.lineWidth = 2;
    for (const note of notes) {
      const y = yOf(note);
      ctx.beginPath();
      ctx.moveTo(38, y);
      ctx.lineTo(w - 4, y);
      ctx.stroke();
    }
  }
  ctx.strokeStyle = '#7dffe0';
  ctx.lineWidth = 2.5;
  ctx.lineJoin = 'round';
  if (fadedNow()) return;
  ctx.beginPath();
  let drawing = false;
  const span = 8000;
  const start = performance.now() - span;
  for (const point of state.trace) {
    if (point.midi == null) { drawing = false; continue; }
    const x = 38 + ((point.t - start) / span) * (w - 46);
    const y = yOf(point.midi);
    if (!drawing) { ctx.moveTo(x, y); drawing = true; }
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function pitchBlock() {
  return `<div class="panel">
    <div class="note-xl" id="pitchNote">–</div>
    <div class="cents" id="pitchCents"></div>
    <canvas class="trace" id="trace"></canvas>
    <div class="meter" aria-hidden="true"><i id="levelBar"></i></div>
    <div class="gate"><span id="pitchGate" role="status"></span></div>
  </div>`;
}

function micBanner() {
  if (state.mic === 'on') return '';
  const key = state.mic === 'denied' ? 'pitch_denied'
    : state.mic === 'insecure' ? 'pitch_insecure'
    : state.mic === 'off' ? 'pitch_wait' : 'pitch_unsupported';
  return `<div class="banner">${esc(t(key))}</div>`;
}

function header() {
  return `<header class="top">
    <button type="button" class="brand" data-act="go-home">
      <div class="mark" aria-hidden="true">♫</div>
      <div><h1>${esc(t('app_title'))}</h1><p class="tag">${esc(t('app_tag'))}</p></div>
    </button>
    <div class="langs" role="group" aria-label="Language">
      <button type="button" data-act="lang" data-lang="en" aria-pressed="${state.lang === 'en'}">EN</button>
      <button type="button" data-act="lang" data-lang="fa" aria-pressed="${state.lang === 'fa'}">فا</button>
    </div>
  </header>`;
}

function screenHome() {
  const routine = routineForToday();
  const streak = computeStreak(activityDayKeys(state.data), todayKey());
  const latest = latestRange(state.data);
  const done = state.data.sessions.some(item => dayKeyFromDate(new Date(item.date)) === todayKey());
  return `${header()}
    <p class="hello">${esc(t('home_hello'))}</p>
    <p class="private">${esc(t('home_private'))}</p>
    ${streak ? `<p class="pill" style="align-self:flex-start;display:inline-block">${esc(t('streak_n', { n: streak }))}</p>` : ''}
    ${latest ? `<p class="hint">${withNotes(t('home_range_line', { low: noteName(latest.lowMidi), high: noteName(latest.highMidi) }))}</p>` : ''}
    <div class="stack" style="margin-top:14px">
      <button type="button" class="choice primary" data-act="go-routine">
        <strong>${esc(t('home_routine'))}</strong>
        <span>${esc(done ? t('home_routine_done') : t('home_routine_sub', { min: Math.round(routine.minutes) }))}</span>
      </button>
      <button type="button" class="choice" data-act="go-test">
        <strong>${esc(t('home_test'))}</strong><span>${esc(t('home_test_sub'))}</span>
      </button>
      <button type="button" class="choice" data-act="go-progress">
        <strong>${esc(t('home_progress'))}</strong><span>${esc(t('home_progress_sub'))}</span>
      </button>
      <button type="button" class="choice" data-act="go-pitch">
        <strong>${esc(t('home_pitch'))}</strong>
        <span>${esc(state.mic === 'on' ? t('mic_on') : t('mic_off'))}</span>
      </button>
    </div>
    <p class="health">${esc(t('home_health'))}</p>
    <details class="card" style="margin-top:12px"><summary>${esc(t('care_title'))}</summary><p>${esc(t('care_body'))}</p></details>
    <footer>${esc(t('footer'))}</footer>`;
}

function screenPitch() {
  return `${header()}
    <p class="kicker">${esc(t('pitch_title'))}</p>
    <h2>${esc(t('pitch_title'))}</h2>
    ${micBanner()}
    ${state.mic === 'on' ? pitchBlock() : btn('mic-on', t('btn_mic'), 'primary')}
    <p class="hint">${esc(t('pitch_headphones'))}</p>
    <p class="hint">${esc(t('pitch_hum_hint'))}</p>
    <div class="dock">${btn('go-home', t('btn_home'))}</div>`;
}

function screenTest() {
  const test = state.test;
  const step = test.step;
  if (step === 'intro') {
    return `${header()}<p class="kicker">${esc(t('test_intro_title'))}</p><h2>${esc(t('test_intro_title'))}</h2>
      <p>${esc(t('test_intro_body'))}</p><p class="health">${esc(t('test_health'))}</p>${micBanner()}
      <div class="dock">${btn('go-home', t('btn_back'), 'ghost')}${btn('test-begin', t('btn_start_test'), 'primary')}</div>`;
  }
  if (step === 'results') return screenResults();
  if (step === 'falsettoAsk' || step === 'sustainAsk') {
    const ask = step === 'falsettoAsk';
    return `${header()}<h2>${esc(t(ask ? 'test_falsetto_ask_title' : 'test_sustain_ask_title'))}</h2>
      <p>${rich(t(ask ? 'test_falsetto_ask_body' : 'test_sustain_ask_body'))}</p>
      <div class="dock">${btn('test-back', t('btn_back'), 'ghost')}${btn('test-skip', t('btn_skip'))}${btn(ask ? 'test-falsetto' : 'test-sustain', t(ask ? 'btn_try_falsetto' : 'btn_try_sustain'), 'primary')}</div>`;
  }
  if (step === 'match') return screenMatch();
  const titles = { low: 'test_low_title', high: 'test_high_title', falsetto: 'test_falsetto_title', sustain: 'test_sustain_title' };
  const bodies = { low: 'test_low_body', high: 'test_high_body', falsetto: 'test_falsetto_body', sustain: 'test_sustain_body' };
  const next = { low: 'btn_thats_low', high: 'btn_thats_high', falsetto: 'btn_thats_high', sustain: 'btn_done_hold' };
  const micBtn = state.mic === 'on' ? '' : btn('mic-on', t('btn_mic'), 'primary');
  return `${header()}<h2>${esc(t(titles[step]))}</h2><p>${esc(t(bodies[step]))}</p>
    ${micBanner()}${state.mic === 'on' ? pitchBlock() : micBtn}
    <div id="holdBox">${state.mic === 'on' ? holdInner() : ''}</div>
    <p class="health">${esc(t('ex_health'))}</p>
    <div class="dock">${btn('test-back', t('btn_back'), 'ghost')}${btn('test-clear', t('btn_clear'))}${btn('test-next', t(next[step]), 'primary')}</div>`;
}

function screenMatch() {
  return `${header()}<h2>${esc(t('test_match_title'))}</h2><p>${esc(t('test_match_body'))}</p>
    ${micBanner()}${state.mic === 'on' ? pitchBlock() : ''}
    ${matchControls()}
    <p class="hint">${esc(t('pitch_headphones'))}</p>
    <div class="dock">${btn('test-back', t('btn_back'), 'ghost')}${matchDockButton()}</div>`;
}

function matchFinished() {
  const drill = state.drill;
  return !!(drill && drill.phase === 'score' && drill.index >= drill.targets.length - 1);
}

function matchDockButton() {
  return btn('drill-skip', t(matchFinished() ? 'btn_next' : 'btn_skip_rest'), matchFinished() ? 'primary' : '');
}

function matchControls() {
  const drill = state.drill;
  if (!drill) return '';
  const midi = drill.targets[Math.min(drill.index, drill.targets.length - 1)];
  const faded = drill.phase === 'sing' && drill.index >= drill.fadeAfter;
  let status = t('pitch_wait');
  if (drill.phase === 'listen') status = t('listen');
  else if (drill.phase === 'sing') status = t(faded ? 'your_turn_faded' : 'your_turn');
  else if (drill.phase === 'score') {
    const last = drill.last;
    status = last && last.matched
      ? `${t('match_score', { score: last.score })} · ${t('match_cents', { n: Math.abs(Math.round(last.cents || 0)) })}`
      : t('match_miss');
  } else if (state.mic === 'on') status = noteName(midi);
  const more = drill.phase === 'score' && drill.index < drill.targets.length - 1;
  return `<p class="kicker">${esc(t('match_progress', { n: Math.min(drill.index + 1, drill.targets.length), total: drill.targets.length }))}</p>
    <div class="chips"><span class="chip on" data-midi="${midi}">${esc(noteName(midi))}</span></div>
    <p class="hello" style="text-align:center">${esc(status)}</p>
    <div class="stack">
      ${drill.phase === 'listen' || drill.phase === 'sing' ? '' : btn('drill-play', t('btn_play_note'), more ? '' : 'primary')}
      ${more ? btn('drill-next', t('btn_next_note'), 'primary') : ''}
    </div>`;
}

function screenResults() {
  const report = state.test.report;
  if (!report || (report.lowMidi == null && report.highMidi == null)) {
    return `${header()}<h2>${esc(t('results_title'))}</h2><p>${esc(t('results_need'))}</p>
      <div class="dock">${btn('test-back', t('btn_back'), 'primary')}</div>`;
  }
  const voice = report.voice;
  const tess = report.tessitura;
  const stat = (label, value) => `<div class="stat"><span>${label}</span><b>${value}</b></div>`;
  const show = midi => midi == null ? esc(t('results_none')) : esc(noteName(midi));
  const guitar = report.guitar.length
    ? report.guitar.map(idea => `<li>${guitarLine(idea)}</li>`).join('')
    : `<li>${esc(t('results_guitar_empty'))}</li>`;
  return `${header()}<h2>${esc(t('results_title'))}</h2>
    <div class="stats">
      ${stat(esc(t('results_low')), show(report.low.best && report.low.best.midi))}
      ${stat(esc(t('results_high')), show(report.high.best && report.high.best.midi))}
      ${stat(esc(t('results_median_low')), show(report.medianLowMidi))}
      ${stat(esc(t('results_median_high')), show(report.medianHighMidi))}
      ${stat(esc(t('results_falsetto')), show(report.falsettoHighMidi))}
      ${stat(esc(t('results_accuracy')), report.accuracy == null ? esc(t('results_none')) : esc(String(report.accuracy)))}
    </div>
    <div class="card" style="margin-top:12px">
      <span class="kicker">${rich(t('results_tessitura'))}</span>
      <p class="hello">${tess ? `<bdi dir="ltr">${esc(noteName(tess.low))}–${esc(noteName(tess.high))}</bdi>` : esc(t('results_none'))}</p>
      <span class="kicker">${esc(t('results_type'))}</span>
      <p class="hello">${voice ? esc(t(`voice_${voice.id}`)) : esc(t('results_none'))}</p>
      ${voice ? `<p class="hint">${esc(t(voice.narrow ? 'voice_caveat_narrow' : 'voice_caveat_full'))}</p>` : ''}
      ${report.sustain && report.sustain.durationMs ? `<p class="hint">${esc(t('results_sustain'))}: ${(report.sustain.durationMs / 1000).toFixed(1)}s</p>` : ''}
    </div>
    <div class="card"><p class="caption">${esc(t('piano_caption'))}</p>
      ${pianoHtml(report.lowMidi ?? report.highMidi, report.highMidi ?? report.lowMidi, tess && tess.low, tess && tess.high)}
    </div>
    <div class="card"><h2 style="font-size:20px">${esc(t('results_guitar'))}</h2>
      <p class="hint">${withNotes(t('results_guitar_intro'))}</p><ul>${guitar}</ul></div>
    <label class="hint" for="userNote">${esc(t('results_notes'))}</label>
    <textarea id="userNote">${esc(state.test.notes || '')}</textarea>
    <p class="hint">${esc(t('results_saved'))}</p>
    <div class="dock">${btn('test-save-note', t('btn_save_note'))}${btn('go-routine', t('btn_routine'), 'primary')}</div>
    <p><button type="button" class="btn ghost" data-act="test-restart">${esc(t('btn_again'))}</button></p>`;
}

function guitarLine(idea) {
  const same = idea.span === 0 || idea.melodyLowName === idea.melodyHighName;
  const key = idea.capo === 0
    ? (same ? 'results_guitar_same' : 'results_guitar_open')
    : (same ? 'results_guitar_same_capo' : 'results_guitar_capo');
  return withNotes(t(key, {
    chords: idea.chords.join(' · '),
    capo: idea.capo,
    shape: idea.shapeId,
    key: idea.sounding,
    from: idea.melodyLowName,
    to: idea.melodyHighName,
  }));
}

function pianoHtml(low, high, tessLow, tessHigh) {
  const start = 36;
  const end = Math.max(72, high || 0, tessHigh || 0);
  const black = new Set([1, 3, 6, 8, 10]);
  const whites = [];
  const blacks = [];
  let whiteIndex = 0;
  for (let midi = start; midi <= end; midi++) {
    const pc = ((midi % 12) + 12) % 12;
    if (black.has(pc)) blacks.push({ midi, x: whiteIndex });
    else { whites.push({ midi, x: whiteIndex }); whiteIndex += 1; }
  }
  const whiteW = 28;
  const mark = midi => {
    const mid = tessLow != null && tessHigh != null && midi >= tessLow && midi <= tessHigh;
    const inside = low != null && high != null && midi >= low && midi <= high;
    const edge = midi === low || midi === high;
    return [mid ? 'mid' : inside ? 'in' : '', edge ? 'edge mark' : ''].filter(Boolean).join(' ');
  };
  const white = whites.map(key => `<i class="key ${mark(key.midi)}" data-midi="${key.midi}" style="left:${key.x * whiteW}px;width:${whiteW - 2}px;height:110px"></i>`).join('');
  const blacksHtml = blacks.map(key => `<i class="key black ${mark(key.midi)}" data-midi="${key.midi}" style="left:${key.x * whiteW - 10}px;width:18px;height:68px"></i>`).join('');
  return `<div class="piano-wrap"><div class="piano" style="width:${whiteIndex * whiteW}px">${white}${blacksHtml}</div></div>`;
}

function screenRoutine() {
  const run = state.routineRun;
  if (run.phase === 'effort' || run.phase === 'saved') return screenEffort();
  const exercise = currentExercise();
  const total = run.routine.exercises.length;
  const reason = run.routine.window.reason;
  const bannerKey = !run.routine.window.tested ? 'routine_starter'
    : reason === 'hard-day' ? 'routine_easy'
    : reason === 'easy-days' ? 'routine_extend'
    : reason === 'building' ? 'routine_building' : 'routine_hold';
  return `${header()}
    <p class="kicker">${esc(t('routine_step', { n: run.index + 1, total }))} · ${exercise.seconds}s</p>
    <h2>${esc(t(exercise.titleKey))}</h2>
    ${exerciseBody(exercise)}
    <p>${rich(t(exercise.bodyKey))}</p>
    <div class="banner ${reason === 'hard-day' ? 'warn' : 'good'}">${rich(t(bannerKey))}</div>
    <div class="why"><b>${esc(t('routine_why'))}</b>${rich(t(exercise.whyKey))}<div class="ref">${esc(exercise.ref)}</div></div>
    <p class="health">${esc(t('ex_health'))}</p>
    <div class="dock">${btn('routine-back', t('btn_back'), 'ghost')}${btn('routine-stop', t('btn_stop'))}${btn('routine-next', run.index === total - 1 ? t('btn_finish') : t('btn_next'), 'primary')}</div>`;
}

function exerciseBody(exercise) {
  if (exercise.pattern === 'breath') {
    return `<div class="pacer"><div class="orb" id="breathOrb"></div></div><p class="hello" id="breathWord" style="text-align:center">${esc(t('breath_in'))}</p>`;
  }
  if (exercise.pattern === 'match') {
    return `${micBanner()}${state.mic === 'on' ? pitchBlock() : btn('mic-on', t('btn_mic'), 'primary')}${matchControls()}`;
  }
  let chips = '';
  if (exercise.pattern === 'scale') {
    const start = exercise.starts[state.patternIndex] ?? exercise.starts[0];
    const up = exercise.steps.map(step => start + step);
    const seq = up.concat(up.slice(0, -1).reverse());
    chips = `<p class="kicker">${esc(t('routine_pattern', { n: state.patternIndex + 1, total: exercise.starts.length }))}</p>
      <div class="chips">${seq.map(midi => `<span class="chip" data-midi="${midi}">${esc(noteName(midi))}</span>`).join('')}</div>
      ${exercise.starts.length > 1 ? btn('pattern-next', t('btn_pattern'), 'small') : ''}`;
  } else if (exercise.targets.length) {
    chips = `<p class="kicker">${esc(t('routine_target'))}</p><div class="chips">${exercise.targets.map(midi => `<span class="chip" data-midi="${midi}">${esc(noteName(midi))}</span>`).join('')}</div>`;
  }
  const micBtn = state.mic === 'on' ? '' : btn('mic-on', t('btn_mic'), 'primary');
  return `${micBanner()}${chips}${state.mic === 'on' ? pitchBlock() : micBtn}<p class="hint" id="liveScore"></p>`;
}

function screenEffort() {
  const run = state.routineRun;
  if (run.phase === 'saved') {
    return `${header()}<h2>${esc(t('session_saved'))}</h2>
      ${run.partial ? `<p class="banner">${esc(t('session_partial'))}</p>` : ''}
      <label class="hint" for="userNote">${esc(t('session_note'))}</label>
      <textarea id="userNote">${esc(run.notes || '')}</textarea>
      <div class="dock">${btn('session-note', t('btn_save_note'))}${btn('go-progress', t('home_progress'), 'primary')}</div>`;
  }
  const choices = [1, 2, 3, 4, 5].map(n =>
    `<button type="button" class="btn" data-act="effort" data-effort="${n}" aria-pressed="${run.effort === n}">${n} · ${esc(t(`effort_${n}`))}</button>`).join('');
  return `${header()}<h2>${esc(t('effort_title'))}</h2><p>${esc(t('effort_help'))}</p>
    <div class="effort">${choices}</div>
    ${run.effort >= 4 ? `<p class="banner warn">${esc(t('effort_warn'))}</p>` : ''}
    <div class="dock">${btn('routine-back', t('btn_back'), 'ghost')}${btn('session-save', t('btn_save_session'), 'primary')}</div>`;
}

function screenProgress() {
  if (state.detail) return screenDetail();
  const streak = computeStreak(activityDayKeys(state.data), todayKey());
  const tests = state.data.rangeTests.slice().sort((a, b) => (a.date < b.date ? -1 : 1)).filter(item => item.lowMidi != null);
  const accPoints = [...state.data.rangeTests, ...state.data.sessions]
    .filter(item => item.accuracy != null && item.date)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const lowLine = tests.map(item => ({ y: item.lowMidi }));
  const highLine = tests.map(item => ({ y: item.highMidi }));
  const yValues = tests.flatMap(item => [item.lowMidi, item.highMidi]);
  return `${header()}<h2>${esc(t('progress_title'))}</h2>
    <div class="card"><span class="kicker">${esc(t('progress_streak'))}</span><p class="note-xl" style="font-size:72px;text-align:start">${streak}</p>
      ${calendarHtml()}</div>
    <div class="card"><h2 style="font-size:20px">${esc(t('progress_range_chart'))}</h2>
      ${tests.length ? lineChart([
        { color: '#0f6e68', points: lowLine },
        { color: '#c2410c', points: highLine },
      ], Math.min(...yValues), Math.max(...yValues), noteName) : `<p class="hint">${esc(t('chart_empty'))}</p>`}
      <p class="caption"><bdi dir="ltr" style="color:#0f6e68">${esc(t('chart_low'))}</bdi> · <bdi dir="ltr" style="color:#c2410c">${esc(t('chart_high'))}</bdi></p>
    </div>
    <div class="card"><h2 style="font-size:20px">${esc(t('progress_acc_chart'))}</h2>
      ${accPoints.length ? lineChart([{ color: '#9a6700', points: accPoints.map(item => ({ y: item.accuracy })) }], 0, 100, n => String(Math.round(n))) : `<p class="hint">${esc(t('chart_empty'))}</p>`}
    </div>
    <div class="split"><h2 style="font-size:20px">${esc(t('progress_history'))}</h2></div>
    <div class="filters">
      ${['all', 'test', 'session'].map(key => `<button type="button" class="btn small" data-act="filter" data-filter="${key}" aria-pressed="${state.filter === key}">${esc(t(key === 'all' ? 'filter_all' : key === 'test' ? 'filter_tests' : 'filter_sessions'))}</button>`).join('')}
    </div>
    <div class="rows" style="margin-top:10px">${historyRows()}</div>
    <div class="stack" style="margin-top:14px">
      ${btn('export', t('progress_export'))}
      <label class="btn" style="display:grid;place-items:center">${esc(t('progress_import'))}<input id="importFile" type="file" accept="application/json,.json" hidden></label>
    </div>
    ${state.pendingImport ? `<div class="card"><p>${esc(t('progress_import_ready'))}</p><div class="stack">${btn('import-merge', t('progress_merge'), 'primary')}${btn('import-replace', t('progress_replace'))}</div></div>` : ''}
    <footer>${esc(t('footer'))}</footer>`;
}

function historyRows() {
  const rows = [];
  if (state.filter !== 'session') {
    for (const item of state.data.rangeTests) rows.push({ kind: 'test', date: item.date, item });
  }
  if (state.filter !== 'test') {
    for (const item of state.data.sessions) rows.push({ kind: 'session', date: item.date, item });
  }
  rows.sort((a, b) => (a.date < b.date ? 1 : -1));
  if (!rows.length) return `<p class="hint">${esc(t('progress_empty'))}</p>`;
  return rows.map(row => {
    const item = row.item;
    const range = item.lowMidi != null && item.highMidi != null
      ? t('hist_range', { low: noteName(item.lowMidi), high: noteName(item.highMidi) }) : '';
    const bits = [
      when(item.date),
      t('hist_duration', { min: Math.max(1, Math.round((item.durationSec || 0) / 60)) }),
      row.kind === 'test' ? range : (range ? t('hist_practiced', { low: noteName(item.lowMidi), high: noteName(item.highMidi) }) : ''),
      item.accuracy != null ? t('hist_acc', { n: item.accuracy }) : '',
      item.effort != null ? t('hist_effort', { n: item.effort }) : '',
      row.kind === 'session' && item.completed === false ? t('progress_partial') : '',
    ].filter(Boolean);
    return `<button type="button" class="row" data-act="detail" data-kind="${row.kind}" data-id="${esc(item.id)}">
      <b>${esc(t(row.kind === 'test' ? 'progress_test' : 'progress_session'))}</b>
      <small>${withNotes(bits.join(' · '))}</small>
    </button>`;
  }).join('');
}

function screenDetail() {
  const detail = state.detail;
  const item = (detail.kind === 'test' ? state.data.rangeTests : state.data.sessions).find(row => row.id === detail.id);
  if (!item) {
    state.detail = null;
    return `${header()}<p>${esc(t('progress_empty'))}</p>`;
  }
  const span = item.highMidi != null && item.lowMidi != null ? item.highMidi - item.lowMidi : null;
  let extra = '';
  if (detail.kind === 'test') {
    extra = `<p>${item.voiceId ? esc(t(`voice_${item.voiceId}`)) : ''}</p>
      ${span != null ? `<p class="hint">${esc(t(span <= 12 ? 'voice_caveat_narrow' : 'voice_caveat_full'))}</p>` : ''}
      ${item.sustainSec ? `<p class="hint">${esc(t('results_sustain'))}: ${item.sustainSec}s</p>` : ''}`;
  } else {
    extra = `<h2 style="font-size:18px">${esc(t('hist_exercises'))}</h2><ul>${(item.exercises || []).map(exercise =>
      `<li>${esc(t(exercise.titleKey))} ${exercise.score == null ? '' : `· ${exercise.score}`}</li>`).join('')}</ul>`;
  }
  return `${header()}<p class="kicker">${esc(t(detail.kind === 'test' ? 'progress_test' : 'progress_session'))}</p>
    <h2>${esc(when(item.date))}</h2>
    <div class="stats">
      <div class="stat"><span>${esc(t('hist_duration', { min: Math.max(1, Math.round((item.durationSec || 0) / 60)) }))}</span><b>${Math.max(1, Math.round((item.durationSec || 0) / 60))}</b></div>
      <div class="stat"><span>${esc(t('results_accuracy'))}</span><b>${item.accuracy == null ? '–' : item.accuracy}</b></div>
      ${item.effort != null ? `<div class="stat"><span>${esc(t('effort_title'))}</span><b>${item.effort}/5</b></div>` : ''}
      ${item.lowMidi != null ? `<div class="stat"><span>${esc(t('results_low'))}</span><b>${esc(noteName(item.lowMidi))}</b></div>` : ''}
      ${item.highMidi != null ? `<div class="stat"><span>${esc(t('results_high'))}</span><b>${esc(noteName(item.highMidi))}</b></div>` : ''}
    </div>
    ${extra}
    ${item.notes ? `<p><b>${esc(t('hist_notes'))}</b><br>${esc(item.notes)}</p>` : ''}
    <div class="dock">${btn('detail-back', t('btn_back'), 'primary')}</div>`;
}

function when(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleString(state.lang === 'fa' ? 'fa-IR' : undefined, {
      month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    });
  } catch {
    return date.toDateString();
  }
}

function calendarHtml() {
  const weeks = calendarWeeks(activityDayKeys(state.data), todayKey(), 10);
  const labels = ['week_mon', 'week_tue', 'week_wed', 'week_thu', 'week_fri', 'week_sat', 'week_sun']
    .map(key => `<b>${esc(t(key))}</b>`).join('');
  const cells = weeks.flat().map(day => {
    const cls = [day.done ? 'on' : '', day.today ? 'today' : '', day.future ? 'future' : ''].filter(Boolean).join(' ');
    return `<i class="${cls}" title="${esc(day.key)}"></i>`;
  }).join('');
  return `<div class="cal">${labels}${cells}</div><p class="caption">${esc(t('cal_hint'))}</p>`;
}

function lineChart(lines, minY, maxY, format) {
  const w = 320;
  const h = 150;
  const left = 42;
  const top = 12;
  const bottom = 10;
  const n = Math.max(...lines.map(line => line.points.length), 1);
  const span = maxY === minY ? 1 : maxY - minY;
  const xOf = index => left + (n === 1 ? (w - left - 8) / 2 : (index / (n - 1)) * (w - left - 8));
  const yOf = value => top + (1 - (value - minY) / span) * (h - top - bottom);
  const marks = [maxY, (minY + maxY) / 2, minY].map(value =>
    `<text x="0" y="${yOf(value) + 4}" font-size="11" fill="#5e574e">${esc(format(value))}</text>`).join('');
  const paths = lines.map(line => {
    if (line.points.length === 1) {
      return `<circle cx="${xOf(0)}" cy="${yOf(line.points[0].y)}" r="5" fill="${line.color}"/>`;
    }
    const points = line.points.map((point, index) => `${xOf(index).toFixed(1)},${yOf(point.y).toFixed(1)}`).join(' ');
    return `<polyline fill="none" stroke="${line.color}" stroke-width="2.5" points="${points}"/>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img">${marks}${paths}</svg>`;
}

function termSheet() {
  if (!state.term || !TERMS[state.term]) return '';
  const text = TERMS[state.term][state.lang] || TERMS[state.term].en;
  return `<div class="sheet"><div class="card">
    <h2>${esc(termLabel(state.term))}</h2><p>${esc(text)}</p>
    ${btn('term-close', t('term_close'), 'primary')}
  </div></div>`;
}

function render() {
  const root = document.getElementById('app');
  const body = state.screen === 'home' ? screenHome()
    : state.screen === 'pitch' ? screenPitch()
    : state.screen === 'test' ? screenTest()
    : state.screen === 'routine' ? screenRoutine()
    : screenProgress();
  root.innerHTML = `<div class="app">${body}</div>${termSheet()}`;
  stopBreath();
  const exercise = currentExercise();
  if (exercise && exercise.pattern === 'breath') startBreath();
  const marked = document.querySelector('.key.mark');
  if (marked) marked.scrollIntoView({ inline: 'center', block: 'nearest' });
  paintPitch();
}

function startBreath() {
  stopBreath();
  const tick = () => {
    const word = document.getElementById('breathWord');
    const orb = document.getElementById('breathOrb');
    if (!word) { stopBreath(); return; }
    const pos = Date.now() % 10000;
    const inhale = pos < 4000;
    word.textContent = t(inhale ? 'breath_in' : 'breath_out');
    if (orb && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const scale = inhale ? 0.72 + (pos / 4000) * 0.4 : 1.12 - ((pos - 4000) / 6000) * 0.4;
      orb.style.transform = `scale(${scale})`;
    }
  };
  tick();
  breathTimer = setInterval(tick, 200);
}

function stopBreath() {
  if (breathTimer) clearInterval(breathTimer);
  breathTimer = null;
}

function commitStep() {
  const test = state.test;
  const found = findStableHolds(test.frames).holds;
  if (test.step === 'low') test.lowHolds.push(...found);
  if (test.step === 'high') test.highHolds.push(...found);
  if (test.step === 'falsetto') test.falsettoHolds.push(...found);
  if (test.step === 'sustain') test.sustain = scoreSustain(test.frames);
  test.frames = [];
}

function clearStep() {
  const test = state.test;
  test.frames = [];
  if (test.step === 'low') test.lowHolds = [];
  if (test.step === 'high') test.highHolds = [];
  if (test.step === 'falsetto') test.falsettoHolds = [];
  if (test.step === 'sustain') test.sustain = null;
}

function saveReport() {
  const test = state.test;
  const report = buildRangeReport({
    lowHolds: test.lowHolds,
    highHolds: test.highHolds,
    falsettoHolds: test.falsettoHolds,
    matchScores: test.matchScores,
    sustain: test.sustain,
  });
  test.report = report;
  if (report.lowMidi == null && report.highMidi == null) return;
  const record = {
    id: test.savedId || uid(),
    date: new Date().toISOString(),
    durationSec: Math.round((Date.now() - test.startedAt) / 1000),
    lowMidi: report.lowMidi,
    highMidi: report.highMidi,
    medianLowMidi: report.medianLowMidi,
    medianHighMidi: report.medianHighMidi,
    falsettoHighMidi: report.falsettoHighMidi,
    tessituraLow: report.tessitura ? report.tessitura.low : null,
    tessituraHigh: report.tessitura ? report.tessitura.high : null,
    voiceId: report.voice ? report.voice.id : null,
    voiceLabel: report.voice ? report.voice.label : null,
    accuracy: report.accuracy,
    sustainSec: report.sustain && report.sustain.durationMs ? Math.round(report.sustain.durationMs / 100) / 10 : null,
    notes: test.notes || '',
  };
  if (!test.savedId) {
    state.data.rangeTests.unshift(record);
    test.savedId = record.id;
  } else {
    const index = state.data.rangeTests.findIndex(item => item.id === record.id);
    if (index >= 0) state.data.rangeTests[index] = record;
  }
  persist();
}

function startMatch(low, high, fadeAfter) {
  let bottom = low;
  let top = high;
  if (!Number.isFinite(bottom) || !Number.isFinite(top)) { bottom = 48; top = 55; }
  if (top < bottom) [bottom, top] = [top, bottom];
  if (top - bottom > 17) { bottom += 1; top -= 1; }
  const targets = matchPlan(bottom, top, todayKey());
  state.drill = {
    targets,
    index: 0,
    phase: 'ready',
    frames: [],
    scores: [],
    fadeAfter,
    last: null,
    busy: false,
  };
}

async function playDrill() {
  const drill = state.drill;
  if (!drill || drill.busy) return;
  const token = ++playToken;
  const ok = await ensureMic();
  if (!ok || token !== playToken || state.drill !== drill) { render(); return; }
  const midi = drill.targets[drill.index];
  drill.busy = true;
  drill.phase = 'listen';
  drill.frames = [];
  render();
  state.scoringPaused = true;
  await engine.playShape([{ t: 0, hz: midiToHz(midi) }, { t: 1.35, hz: midiToHz(midi) }], 1.35);
  state.scoringPaused = false;
  if (token !== playToken || state.drill !== drill) return;
  drill.phase = 'sing';
  drill.singUntil = performance.now() + 2800;
  drill.busy = false;
  render();
}

function completeDrill() {
  const scores = state.drill ? state.drill.scores.slice() : [];
  state.drill = null;
  state.hideGuide = false;
  playToken += 1;
  state.scoringPaused = false;
  if (state.screen === 'test' && state.test) {
    state.test.matchScores = scores;
    state.test.step = 'sustainAsk';
  } else if (state.routineRun) state.routineRun.drillScores = scores;
  render();
}

function scoreCurrent() {
  const run = state.routineRun;
  const exercise = run.routine.exercises[run.index];
  let score = null;
  if (exercise.pattern === 'breath') score = null;
  else if (exercise.pattern === 'match') {
    const scores = (run.drillScores || state.drill?.scores || []).map(item => item.score || 0);
    score = scores.length ? Math.round(scores.reduce((sum, value) => sum + value, 0) / scores.length) : 0;
  } else if (exercise.pattern === 'glide' || exercise.pattern === 'siren') {
    score = scoreGlide(run.frames, exercise.targets[0], exercise.targets[1]).score;
  } else if (exercise.pattern === 'sustain') {
    const held = scoreSustain(run.frames, { minDurationMs: 450 });
    if (!held.durationMs) score = 0;
    else {
      const off = Math.abs((held.midi ?? exercise.targets[0]) - exercise.targets[0]);
      const close = Math.max(0, 1 - off / 2);
      score = Math.round(100 * (0.65 * close + 0.35 * Math.min(1, held.durationMs / 6000)));
    }
  } else score = scoreAgainstTargets(run.frames, exerciseNotes(exercise), { minDurationMs: 320 }).score;
  run.results.push({ id: exercise.id, titleKey: exercise.titleKey, score, completed: true });
}

function saveSession() {
  const run = state.routineRun;
  if (!run.effort) return;
  const note = document.getElementById('userNote');
  if (note) run.notes = note.value;
  const scores = run.results.map(item => item.score).filter(score => typeof score === 'number');
  const accuracy = scores.length ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null;
  const full = !run.partial && run.results.length >= run.routine.exercises.length;
  const session = {
    id: run.savedId || uid(),
    date: new Date().toISOString(),
    durationSec: Math.max(1, Math.round((Date.now() - run.startedAt) / 1000)),
    exercises: run.results,
    lowMidi: run.routine.window.low,
    highMidi: run.routine.window.high,
    accuracy,
    effort: run.effort,
    notes: run.notes || '',
    extended: run.routine.window.extend === 1,
    easyDay: run.routine.window.easyDay,
    completed: full,
  };
  if (!run.savedId) {
    state.data.sessions.unshift(session);
    run.savedId = session.id;
  } else {
    const index = state.data.sessions.findIndex(item => item.id === session.id);
    if (index >= 0) state.data.sessions[index] = session;
  }
  persist();
  run.phase = 'saved';
  render();
}

async function onClick(event) {
  const target = event.target.closest('[data-act]');
  if (!target) return;
  const act = target.dataset.act;
  if (act === 'term') { state.term = target.dataset.term; render(); return; }
  if (act === 'term-close') { state.term = null; render(); return; }
  if (act === 'lang') {
    state.lang = target.dataset.lang === 'fa' ? 'fa' : 'en';
    applyLang();
    persist();
    render();
    return;
  }
  if (act === 'go-home') { state.screen = 'home'; state.detail = null; playToken += 1; state.scoringPaused = false; keepAwake(false); render(); return; }
  if (act === 'go-pitch') { state.screen = 'pitch'; render(); return; }
  if (act === 'go-progress') { state.screen = 'progress'; state.detail = null; render(); return; }
  if (act === 'go-test') {
    if (!state.test || state.test.step === 'results') state.test = freshTest();
    state.screen = 'test';
    keepAwake(true);
    render();
    return;
  }
  if (act === 'go-routine') { openRoutine(); return; }
  if (act === 'mic-on') { await ensureMic(); render(); return; }
  if (act === 'test-begin') {
    await ensureMic();
    state.test.startedAt = Date.now();
    state.test.step = 'low';
    state.test.frames = [];
    render();
    return;
  }
  if (act === 'test-next') { testNext(); return; }
  if (act === 'test-back') { testBack(); return; }
  if (act === 'test-clear') { clearStep(); render(); return; }
  if (act === 'test-skip') {
    state.test.step = state.test.step === 'falsettoAsk' ? 'match' : 'results';
    if (state.test.step === 'match') openTestMatch();
    else saveReport();
    render();
    return;
  }
  if (act === 'test-falsetto') { state.test.step = 'falsetto'; state.test.frames = []; render(); return; }
  if (act === 'test-sustain') { state.test.step = 'sustain'; state.test.frames = []; render(); return; }
  if (act === 'test-restart') { state.test = freshTest(); render(); return; }
  if (act === 'test-save-note') {
    const note = document.getElementById('userNote');
    if (note) state.test.notes = note.value;
    const record = state.data.rangeTests.find(item => item.id === state.test.savedId);
    if (record) record.notes = state.test.notes;
    persist();
    toast(t('results_saved'));
    return;
  }
  if (act === 'drill-play') { await playDrill(); return; }
  if (act === 'drill-next') {
    if (!state.drill) return;
    state.drill.index += 1;
    state.drill.phase = 'ready';
    state.drill.frames = [];
    render();
    return;
  }
  if (act === 'drill-skip') { completeDrill(); return; }
  if (act === 'routine-next') { routineNext(); return; }
  if (act === 'routine-back') { routineBack(); return; }
  if (act === 'routine-stop') { routineStop(); return; }
  if (act === 'pattern-next') {
    const exercise = currentExercise();
    if (exercise && exercise.starts) state.patternIndex = (state.patternIndex + 1) % exercise.starts.length;
    render();
    return;
  }
  if (act === 'effort') {
    state.routineRun.effort = Number(target.dataset.effort);
    render();
    return;
  }
  if (act === 'session-save') { saveSession(); return; }
  if (act === 'session-note') {
    const note = document.getElementById('userNote');
    if (note && state.routineRun.savedId) {
      const session = state.data.sessions.find(item => item.id === state.routineRun.savedId);
      if (session) session.notes = note.value;
      state.routineRun.notes = note.value;
      persist();
      toast(t('results_saved'));
    }
    return;
  }
  if (act === 'filter') { state.filter = target.dataset.filter; render(); return; }
  if (act === 'detail') { state.detail = { kind: target.dataset.kind, id: target.dataset.id }; render(); return; }
  if (act === 'detail-back') { state.detail = null; render(); return; }
  if (act === 'export') { downloadBackup(); return; }
  if (act === 'import-merge') { applyImport('merge'); return; }
  if (act === 'import-replace') { applyImport('replace'); return; }
}

function openTestMatch() {
  const lowHolds = state.test.lowHolds;
  const highHolds = state.test.highHolds;
  const low = lowHolds.length ? Math.min(...lowHolds.map(hold => hold.midi)) : null;
  const high = highHolds.length ? Math.max(...highHolds.map(hold => hold.midi)) : null;
  startMatch(low ?? (high != null ? high - 5 : 48), high ?? (low != null ? low + 7 : 55), 99);
}

function testNext() {
  const step = state.test.step;
  if (['low', 'high', 'falsetto', 'sustain'].includes(step)) commitStep();
  if (step === 'low') state.test.step = 'high';
  else if (step === 'high') state.test.step = 'falsettoAsk';
  else if (step === 'falsetto') state.test.step = 'match';
  else if (step === 'sustain') state.test.step = 'results';
  if (state.test.step === 'match') openTestMatch();
  if (state.test.step === 'results') saveReport();
  render();
}

function testBack() {
  const step = state.test.step;
  if (['low', 'high', 'falsetto', 'sustain'].includes(step)) commitStep();
  const back = {
    low: 'intro', high: 'low', falsettoAsk: 'high', falsetto: 'falsettoAsk',
    match: 'falsettoAsk', sustainAsk: 'match', sustain: 'sustainAsk', results: 'sustainAsk',
  };
  state.drill = null;
  playToken += 1;
  state.scoringPaused = false;
  state.test.step = back[step] || 'intro';
  if (state.test.step === 'match') openTestMatch();
  render();
}

function openRoutine() {
  if (!state.routineRun || state.routineRun.phase === 'saved') {
    state.routineRun = {
      routine: routineForToday(),
      index: 0,
      phase: 'do',
      startedAt: Date.now(),
      frames: [],
      results: [],
      effort: null,
      notes: '',
      partial: false,
      savedId: null,
      drillScores: null,
    };
    enterExercise(0);
  }
  state.screen = 'routine';
  keepAwake(true);
  render();
}

function routineNext() {
  playToken += 1;
  state.scoringPaused = false;
  scoreCurrent();
  const run = state.routineRun;
  if (run.index >= run.routine.exercises.length - 1) {
    run.partial = false;
    run.phase = 'effort';
    state.drill = null;
    render();
    return;
  }
  enterExercise(run.index + 1);
  render();
}

function routineBack() {
  const run = state.routineRun;
  playToken += 1;
  state.scoringPaused = false;
  if (run.phase === 'effort') {
    run.results.pop();
    enterExercise(run.routine.exercises.length - 1);
    render();
    return;
  }
  if (run.index === 0) { state.screen = 'home'; keepAwake(false); render(); return; }
  run.results.pop();
  enterExercise(run.index - 1);
  render();
}

function routineStop() {
  const run = state.routineRun;
  if (run.phase === 'do') scoreCurrent();
  run.partial = run.results.length < run.routine.exercises.length;
  run.phase = 'effort';
  state.drill = null;
  playToken += 1;
  state.scoringPaused = false;
  render();
}

function downloadBackup() {
  const blob = new Blob([exportJson(state.data)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `voice-coach-${todayKey()}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1500);
}

function applyImport(mode) {
  if (!state.pendingImport) return;
  const lang = state.lang;
  if (mode === 'replace') state.data = state.pendingImport;
  else {
    const merged = mergeState(state.data, state.pendingImport);
    if (!merged.ok) { toast(t('progress_bad')); return; }
    state.data = merged.state;
  }
  state.lang = lang;
  state.data.settings.lang = lang;
  state.pendingImport = null;
  persist();
  toast(t(mode === 'replace' ? 'progress_replaced' : 'progress_imported'));
  render();
}

function onChange(event) {
  const input = event.target;
  if (input.id !== 'importFile' || !input.files || !input.files[0]) return;
  const reader = new FileReader();
  reader.onload = () => {
    const parsed = parseBackup(String(reader.result || ''));
    if (!parsed.ok) { toast(t('progress_bad')); return; }
    state.pendingImport = parsed.state;
    render();
  };
  reader.readAsText(input.files[0]);
  input.value = '';
}

export function boot() {
  state.data = loadState(localStorage);
  state.lang = state.data.settings.lang === 'fa' ? 'fa' : 'en';
  applyLang();
  engine = createEngine(onFrame);
  document.body.addEventListener('click', onClick);
  document.body.addEventListener('change', onChange);
  window.addEventListener('resize', drawTrace);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (state.screen === 'routine' || state.screen === 'test')) keepAwake(true);
  });
  render();
}
