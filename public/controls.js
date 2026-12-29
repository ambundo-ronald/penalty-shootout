/*
 * Turns phone gestures into game input.
 *   Kicker: shake (motion sensors) or pull back and release (touch).
 *   Keeper: swipe.
 */
const Controls = (() => {
  'use strict';
  const { clamp } = Physics;

  // Tuning knobs
  const SHAKE_START = 13;      // m/s² above gravity that counts as a shake
  const SHAKE_FULL = 42;       // m/s² for full power
  const SHAKE_WINDOW = 160;    // ms to look for the peak once a shake starts
  const FULL_TILT = 28;        // degrees of tilt that aim at the post
  const SWIPE_MIN = 24;        // px before a movement counts as a swipe
  const SWIPE_SLOW = 0.2;      // px/ms: this or slower is the slowest dive
  const SWIPE_FAST = 1.8;      // px/ms: fastest dive

  let mode = 'off';            // 'kick' | 'keep' | 'off'
  let handlers = { kick() {}, dive() {}, idleSwipe() {} };

  /* ---------- Motion sensors ---------- */

  const needsPermission = typeof DeviceMotionEvent !== 'undefined' &&
    typeof DeviceMotionEvent.requestPermission === 'function';
  let motionState = !window.isSecureContext ? 'insecure' : needsPermission ? 'ask' : 'unknown';
  let onMotionState = () => {};
  let tilt = 0;
  let tiltLog = [];
  let gravity = null;
  let shake = null;

  function setMotionState(s) {
    if (s === motionState) return;
    motionState = s;
    onMotionState(s);
  }

  function onOrientation(e) {
    if (e.gamma === null || e.beta === null) return;
    // Left/right tilt. This equals gamma with the phone flat; including beta keeps it
    // steady when the phone is held upright, where gamma alone jumps around.
    const rad = Math.PI / 180;
    const side = Math.cos(e.beta * rad) * Math.sin(e.gamma * rad);
    const deg = Math.asin(clamp(side, -1, 1)) / rad;
    tilt = tilt * 0.6 + clamp(deg / FULL_TILT, -1, 1) * 0.4;
    const now = performance.now();
    tiltLog.push({ t: now, tilt });
    while (tiltLog[0].t < now - 400) tiltLog.shift();
  }

  // The shake itself throws the tilt reading off, so aim with the moment just before it.
  function tiltBefore(t) {
    const steady = tiltLog.filter((s) => s.t < t - 60 && s.t > t - 260).map((s) => s.tilt).sort((a, b) => a - b);
    return steady.length ? steady[steady.length >> 1] : tilt;
  }

  function strength(e) {
    const a = e.acceleration;
    if (a && a.x !== null) return Math.hypot(a.x, a.y, a.z);
    // Some phones only report acceleration with gravity in it: filter gravity out.
    const g = e.accelerationIncludingGravity;
    if (!g || g.x === null) return null;
    if (!gravity) gravity = { x: g.x, y: g.y, z: g.z };
    for (const k of ['x', 'y', 'z']) gravity[k] = gravity[k] * 0.9 + g[k] * 0.1;
    return Math.hypot(g.x - gravity.x, g.y - gravity.y, g.z - gravity.z);
  }

  function onMotion(e) {
    const s = strength(e);
    if (s === null) return;
    setMotionState('on');
    if (mode !== 'kick') { shake = null; return; }
    if (shake) { shake.peak = Math.max(shake.peak, s); return; }
    if (s < SHAKE_START) return;
    const mine = shake = { peak: s, dir: tiltBefore(performance.now()) };
    setTimeout(() => {
      if (shake !== mine) return;
      shake = null;
      fireKick(mine.dir, (mine.peak - SHAKE_START) / (SHAKE_FULL - SHAKE_START));
    }, SHAKE_WINDOW);
  }

  function listenToSensors() {
    // Start afresh: listeners added before iOS grants permission may never fire.
    window.removeEventListener('devicemotion', onMotion);
    window.removeEventListener('deviceorientation', onOrientation);
    window.addEventListener('devicemotion', onMotion);
    window.addEventListener('deviceorientation', onOrientation);
  }

  // iOS only shows its permission prompt from inside a tap.
  async function requestMotion() {
    try {
      const asks = [DeviceMotionEvent.requestPermission()];
      if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) {
        asks.push(DeviceOrientationEvent.requestPermission());
      }
      const answers = await Promise.all(asks);
      if (answers.every((a) => a === 'granted')) { listenToSensors(); setMotionState('on'); }
      else setMotionState('denied');
    } catch {
      setMotionState('denied');
    }
  }

  function start(onChange) {
    onMotionState = onChange;
    onChange(motionState);
    if (motionState === 'insecure') return;
    // Some browsers have requestPermission() but do not need it. Listen right away: the
    // first real reading switches shake on and hides the button.
    listenToSensors();
    setTimeout(() => { if (motionState === 'unknown') setMotionState('none'); }, 1500);
  }

  /* ---------- Touch ---------- */

  let touch = null;            // { id, x0, y0, x, y, trail }
  let layout = null;           // supplied by the pitch: ball-to-goal geometry in px

  function fireKick(dir, power) {
    if (mode !== 'kick') return;
    touch = null;
    handlers.kick(clamp(dir, -1, 1), clamp(power, 0, 1));
  }

  /** Aim for the current pull, or null. Matches the arrow drawn on the pitch. */
  function pull() {
    if (mode !== 'kick' || !touch) return null;
    const dx = touch.x - touch.x0;
    const dy = touch.y - touch.y0;
    if (Math.abs(dy) < 24) return null;
    // Pulling back aims the opposite way, like a slingshot. Pushing forward aims directly.
    const slope = -dx / dy;
    const { distance, halfGoal, height } = layout();
    return {
      dir: clamp((slope * distance) / (halfGoal * Physics.MAX_SHOT_X), -1, 1),
      power: clamp((Math.hypot(dx, dy) - 24) / (height * 0.26), 0, 1),
    };
  }

  // Any clear movement is a dive, however slow. Speed only decides how quick and far it is.
  function trySwipe(released) {
    const now = performance.now();
    const from = touch.trail[0];
    const dx = touch.x - from.x;
    const dy = touch.y - from.y;
    const len = Math.hypot(dx, dy);
    if (len < (released ? SWIPE_MIN / 2 : SWIPE_MIN)) return;
    // Use the latest movement: the finger rests for a moment when it first lands.
    const last = touch.trail.slice(-3);
    let speed = 0;
    for (let i = 1; i < last.length; i++) {
      const step = Math.hypot(last[i].x - last[i - 1].x, last[i].y - last[i - 1].y);
      speed = Math.max(speed, step / Math.max(8, last[i].t - last[i - 1].t));
    }
    mode = 'off';
    handlers.dive(dx / len, clamp((speed - SWIPE_SLOW) / (SWIPE_FAST - SWIPE_SLOW), 0, 1));
  }

  function attach(el, getLayout) {
    layout = getLayout;
    const track = (e) => {
      touch.x = e.clientX;
      touch.y = e.clientY;
      touch.trail.push({ x: e.clientX, y: e.clientY, t: performance.now() });
      if (touch.trail.length > 80) touch.trail.splice(1, 1);   // keep the starting point
    };
    el.addEventListener('pointerdown', (e) => {
      if (touch) return;
      try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      touch = { id: e.pointerId, x0: e.clientX, y0: e.clientY, trail: [] };
      track(e);
    });
    el.addEventListener('pointermove', (e) => {
      if (!touch || e.pointerId !== touch.id) return;
      track(e);
      // Dive as soon as the swipe is clear instead of waiting for the finger to lift.
      if (mode === 'keep') trySwipe(false);
    });
    el.addEventListener('pointerup', (e) => {
      if (!touch || e.pointerId !== touch.id) return;
      track(e);
      if (mode === 'keep') trySwipe(true);
      else if (mode === 'off' && Math.hypot(touch.x - touch.x0, touch.y - touch.y0) > SWIPE_MIN) handlers.idleSwipe();
      const aim = pull();
      touch = null;
      if (aim) fireKick(aim.dir, aim.power);
    });
    el.addEventListener('pointercancel', () => { touch = null; });
  }

  function setMode(m) {
    if (m === mode) return;
    mode = m;
    shake = null;
    // A finger already resting on the screen may start a swipe, but movement from
    // before the kick must not count. For kicks, always start from a fresh touch.
    if (m !== 'keep') touch = null;
    else if (touch) touch.trail = [{ x: touch.x, y: touch.y, t: performance.now() }];
  }

  return {
    start, requestMotion, attach, setMode, pull,
    on(h) { handlers = h; },
    get mode() { return mode; },
    get tilt() { return tilt; },
    get motion() { return motionState; },
  };
})();
