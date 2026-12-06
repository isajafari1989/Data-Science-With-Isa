/** Microphone and guide tones. Audio stays in this browser. iOS needs the tap that calls start(). */

import { analyzeFrame } from './pitch.js';

export function createEngine(onFrame) {
  let ctx = null;
  let stream = null;
  let analyser = null;
  let timer = null;
  let playing = false;
  let buf = null;

  async function start() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw Object.assign(new Error('unsupported'), { code: 'unsupported' });
    }
    if (!window.isSecureContext) {
      throw Object.assign(new Error('insecure'), { code: 'insecure' });
    }
    if (!ctx) ctx = new AC();
    const resumed = ctx.resume();
    if (!stream) {
      let request;
      try {
        request = navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
          video: false,
        });
        stream = await request;
      } catch (error) {
        if (error && (error.name === 'OverconstrainedError' || error.name === 'NotSupportedError')) {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        } else {
          throw error;
        }
      }
      await resumed;
      const source = ctx.createMediaStreamSource(stream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 4096;
      analyser.smoothingTimeConstant = 0;
      source.connect(analyser);
      buf = new Float32Array(analyser.fftSize);
    } else {
      await resumed;
    }
    poll();
    return true;
  }

  function poll() {
    if (!analyser) return;
    try {
      if (analyser.getFloatTimeDomainData) analyser.getFloatTimeDomainData(buf);
      else {
        const bytes = new Uint8Array(analyser.fftSize);
        analyser.getByteTimeDomainData(bytes);
        for (let i = 0; i < bytes.length; i++) buf[i] = (bytes[i] - 128) / 128;
      }
      onFrame(analyzeFrame(buf, ctx.sampleRate), performance.now(), { playing });
    } catch (error) {
      console.error(error);
    }
    timer = window.setTimeout(poll, 70);
  }

  function stop() {
    if (timer) window.clearTimeout(timer);
    timer = null;
    if (stream) stream.getTracks().forEach(track => track.stop());
    stream = null;
    analyser = null;
  }

  function playShape(points, seconds) {
    if (!ctx || !points.length) return Promise.resolve();
    const now = ctx.currentTime + 0.02;
    const master = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1700, now);
    master.connect(filter);
    filter.connect(ctx.destination);
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.13, now + 0.045);
    const holdAt = now + Math.max(0.06, seconds - 0.09);
    master.gain.setValueAtTime(0.13, holdAt);
    master.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
    const partials = [1, 0.4, 0.16, 0.07, 0.03];
    for (let i = 0; i < partials.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      const gain = ctx.createGain();
      gain.gain.value = partials[i];
      const ratio = i + 1;
      osc.frequency.setValueAtTime(Math.max(40, points[0].hz) * ratio, now);
      for (let p = 1; p < points.length; p++) {
        osc.frequency.linearRampToValueAtTime(Math.max(40, points[p].hz) * ratio, now + points[p].t);
      }
      osc.connect(gain);
      gain.connect(master);
      osc.start(now);
      osc.stop(now + seconds + 0.03);
    }
    playing = true;
    return new Promise(resolve => {
      window.setTimeout(() => {
        playing = false;
        resolve();
      }, seconds * 1000 + 70);
    });
  }

  return {
    start,
    stop,
    playShape,
    get active() { return !!stream; },
    get playing() { return playing; },
  };
}
