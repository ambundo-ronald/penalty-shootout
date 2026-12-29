/* Synthesised sound effects (no audio files) and vibration. */
const Sound = (() => {
  'use strict';
  let ctx = null;
  let on = true;
  try { on = localStorage.getItem('sound') !== 'off'; } catch { /* storage blocked */ }

  // Browsers only start audio from a tap, so this runs on every pointerup until it works.
  function unlock() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = ctx || new AC();
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
  }

  function envelope(peak, attack, length) {
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    g.connect(ctx.destination);
    return g;
  }

  function tone(type, from, to, peak, length) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(from, ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(to, ctx.currentTime + length);
    o.connect(envelope(peak, 0.005, length));
    o.start();
    o.stop(ctx.currentTime + length);
  }

  function noise(freq, peak, attack, length) {
    const buf = ctx.createBuffer(1, ctx.sampleRate * length, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    const f = ctx.createBiquadFilter();
    src.buffer = buf;
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = 0.7;
    src.connect(f).connect(envelope(peak, attack, length));
    src.start();
  }

  const effects = {
    whistle: () => tone('square', 2300, 2150, 0.05, 0.28),
    kick: () => { tone('sine', 190, 45, 0.7, 0.16); noise(1200, 0.25, 0.003, 0.06); },
    save: () => { noise(700, 0.7, 0.003, 0.14); tone('sine', 130, 60, 0.4, 0.2); },
    goal: () => { noise(900, 0.5, 0.15, 1.5); noise(1700, 0.2, 0.3, 1.3); },
  };
  const buzz = { kick: 40, save: [30, 40, 30], goal: [60, 50, 140] };

  function play(name) {
    if (buzz[name] && navigator.vibrate) navigator.vibrate(buzz[name]);
    if (on && ctx && ctx.state === 'running') effects[name]();
  }

  function toggle() {
    on = !on;
    try { localStorage.setItem('sound', on ? 'on' : 'off'); } catch { /* storage blocked */ }
    return on;
  }

  return { unlock, play, toggle, get on() { return on; } };
})();
