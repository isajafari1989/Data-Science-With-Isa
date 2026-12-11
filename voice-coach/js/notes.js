/** Note names, MIDI conversion, and cents. A4 = 440 Hz. */

export const A4 = 440;

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Spelling used when talking about guitar keys (flats where guitarists expect them). */
export const KEY_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export function hzToMidi(hz, a4 = A4) {
  return 69 + 12 * Math.log2(hz / a4);
}

export function midiToHz(midi, a4 = A4) {
  return a4 * 2 ** ((midi - 69) / 12);
}

export function noteName(midi) {
  const n = Math.round(midi);
  const name = NOTE_NAMES[((n % 12) + 12) % 12];
  const oct = Math.floor(n / 12) - 1;
  return name + oct;
}

export function keyName(pitchClass, minor = false) {
  const pc = ((pitchClass % 12) + 12) % 12;
  return KEY_NAMES[pc] + (minor ? 'm' : '');
}

/** Nearest note, and how many cents sharp (positive) or flat (negative) `hz` is. */
export function describePitch(hz, a4 = A4) {
  if (!hz || !Number.isFinite(hz) || hz <= 0) return null;
  const midiFloat = hzToMidi(hz, a4);
  const midi = Math.round(midiFloat);
  const cents = (midiFloat - midi) * 100;
  return { hz, midi, midiFloat, cents, name: noteName(midi) };
}

/** Signed cents from `refHz` up to `hz`. */
export function centsBetween(hz, refHz) {
  return 1200 * Math.log2(hz / refHz);
}

export function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}
