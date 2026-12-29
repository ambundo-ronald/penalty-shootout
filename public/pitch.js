/*
 * Draws the match. Your own goal is always at the bottom of your screen and the
 * other player's at the top, so you attack upwards and defend downwards.
 */
const Pitch = (() => {
  'use strict';
  const { keeperAt, lerp, clamp } = Physics;
  const KIT = ['#ff6a4d', '#7cc8ff'];
  const INK = '#12301f';
  const CHALK = '#f6f3e8';
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

  let canvas, c, W = 0, H = 0;
  let goalInset, reach, half;      // px: edge to goal line, goal line to ball, half goal width
  let you = 0;
  let attacking = true;
  let shot = null, shotAt = 0, dive = null, result = null, resultAt = 0, spotAt = 0;
  let confetti = [];

  function resize() {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    goalInset = H * 0.11;
    reach = H * 0.35;
    half = Math.min(W * 0.36, H * 0.24);
  }

  // World (kicker's view) to screen. Defending turns the world by half a turn.
  const sx = (x) => W / 2 + (attacking ? x : -x) * half;
  const sy = (y) => (attacking ? goalInset + y * reach : H - goalInset - y * reach);

  function drawField() {
    const band = H / 10;
    for (let i = 0; i < 10; i++) {
      c.fillStyle = i % 2 ? '#2a7046' : '#2f7a4c';
      c.fillRect(0, i * band, W, band + 1);
    }
    c.strokeStyle = 'rgba(246,243,232,.75)';
    c.lineWidth = 2.5;
    const m = W * 0.04;
    c.strokeRect(m, goalInset, W - 2 * m, H - 2 * goalInset);
    c.beginPath();
    c.moveTo(m, H / 2); c.lineTo(W - m, H / 2);
    c.stroke();
    c.beginPath(); c.arc(W / 2, H / 2, half * 0.42, 0, 7); c.stroke();
    for (const top of [true, false]) {
      c.strokeStyle = 'rgba(246,243,232,.75)';
      c.lineWidth = 2.5;
      const line = top ? goalInset : H - goalInset;
      const d = top ? 1 : -1;
      const box = (w, h) => c.strokeRect(W / 2 - w, Math.min(line, line + d * h), 2 * w, h);
      box(half * 1.22, H * 0.2);
      box(half * 1.08, H * 0.085);
      drawGoal(line, d);
    }
  }

  function drawGoal(line, d) {
    const depth = goalInset * 0.62;
    const l = W / 2 - half, r = W / 2 + half, back = line - d * depth;
    const inset = half * 0.07;
    c.save();
    c.fillStyle = 'rgba(18,48,31,.45)';
    c.beginPath();
    c.moveTo(l, line); c.lineTo(l + inset, back); c.lineTo(r - inset, back); c.lineTo(r, line);
    c.fill();
    c.clip();
    c.strokeStyle = 'rgba(246,243,232,.3)';
    c.lineWidth = 1;
    const gap = Math.max(8, half / 11);
    c.beginPath();
    for (let x = l - depth * 2; x < r + depth * 2; x += gap) {
      c.moveTo(x, line); c.lineTo(x + depth, back);
      c.moveTo(x, line); c.lineTo(x - depth, back);
    }
    c.stroke();
    c.restore();
    c.strokeStyle = CHALK;
    c.lineCap = 'round';
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(l, line); c.lineTo(l + inset, back); c.lineTo(r - inset, back); c.lineTo(r, line);
    c.stroke();
    c.lineWidth = 7;
    c.beginPath(); c.moveTo(l, line); c.lineTo(r, line);
    c.stroke();
  }

  /**
   * A player seen from above. `p` stretches from standing (0) to full dive (1),
   * `side` is the screen direction of the dive, `d` points into the pitch.
   * The stretched body spans the same width the server uses to judge the save.
   */
  function drawPlayer(px, py, kit, { p = 0, side = 0, d = 1, gloves = false, lunge = 0 } = {}) {
    const u = half;
    const s = side || 1;
    const q = side ? p : 0;
    const up = side ? 0 : p;
    const pt = (stand, dived) => [px + lerp(stand[0], dived[0] * s, q) * u, py + lerp(stand[1], dived[1], q) * u * d];
    const handX = 0.17 + up * 0.13;
    const handY = 0.05 + up * 0.06;
    // Which standing hand leads depends on the dive side, so arms do not cross over.
    const parts = {
      handA: pt([s * handX, handY], [0.21, 0.05]),
      handB: pt([-s * handX, handY], [0.21, -0.04]),
      shoulderA: pt([s * 0.08, 0], [0.03, 0.04]),
      shoulderB: pt([-s * 0.08, 0], [0.03, -0.04]),
      hip: pt([0, -0.02], [-0.2, 0]),
      footA: pt([s * 0.06, -0.05 + lunge * 0.16], [-0.45, 0.05]),
      footB: pt([-s * 0.06, -0.05], [-0.42, -0.05]),
      head: pt([0, 0.02], [0.09, 0]),
    };
    const line = (color, width, ...pts) => {
      c.strokeStyle = color; c.lineWidth = width * u; c.beginPath();
      pts.forEach((q2, i) => (i ? c.lineTo(...q2) : c.moveTo(...q2)));
      c.stroke();
    };
    const dot = (color, r, [x, y]) => { c.fillStyle = color; c.beginPath(); c.arc(x, y, r * u, 0, 7); c.fill(); };
    c.lineCap = c.lineJoin = 'round';

    c.fillStyle = 'rgba(18,48,31,.3)';
    c.beginPath();
    c.ellipse(px - q * s * 0.12 * u, py + 0.05 * u, lerp(0.17, 0.36, q) * u, 0.11 * u, 0, 0, 7);
    c.fill();
    // Dark outline pass, then colour, so both kits stay readable on grass.
    for (const pass of [0, 1]) {
      const o = pass ? 0 : 0.035;
      line(pass ? CHALK : INK, 0.055 + o, parts.footA, parts.hip, parts.footB);
      line(pass ? kit : INK, 0.07 + o, parts.handA, parts.shoulderA);
      line(pass ? kit : INK, 0.07 + o, parts.handB, parts.shoulderB);
      line(pass ? kit : INK, 0.13 + o, parts.shoulderA, parts.hip, parts.shoulderB, parts.shoulderA);
      if (gloves) for (const hand of [parts.handA, parts.handB]) dot(pass ? CHALK : INK, 0.045 + o / 2, hand);
    }
    dot(INK, 0.078, parts.head);
    dot('#c98f63', 0.06, parts.head);
  }

  function drawBall(x, y, lift, spin) {
    const r = half * 0.075;
    c.fillStyle = 'rgba(18,48,31,.35)';
    c.beginPath(); c.ellipse(x + lift * r * 1.2, y + r * 0.5 + lift * r * 1.6, r, r * 0.8, 0, 0, 7); c.fill();
    const R = r * (1 + lift * 0.45);
    c.save();
    c.translate(x, y);
    c.rotate(spin);
    c.fillStyle = '#fff'; c.strokeStyle = INK; c.lineWidth = Math.max(1.5, R * 0.16);
    c.beginPath(); c.arc(0, 0, R, 0, 7); c.fill(); c.stroke();
    c.fillStyle = INK;
    c.beginPath();
    for (let i = 0; i < 5; i++) c.lineTo(Math.cos(i * 1.2566) * R * 0.42, Math.sin(i * 1.2566) * R * 0.42);
    c.fill();
    c.restore();
  }

  function drawAim(aim, armed) {
    const bx = sx(0), by = sy(1), tx = sx(aim.dir * Physics.MAX_SHOT_X), ty = sy(0);
    c.globalAlpha = armed ? 1 : 0.4;
    c.strokeStyle = CHALK;
    c.lineCap = 'round';
    c.lineWidth = 3;
    c.setLineDash([2, 11]);
    c.beginPath(); c.moveTo(bx, by); c.lineTo(tx, ty); c.stroke();
    c.setLineDash([]);
    c.lineWidth = 4;
    c.beginPath(); c.arc(tx, ty, half * 0.1, 0, 7); c.stroke();
    if (aim.power !== undefined) {
      c.lineWidth = 11;
      c.beginPath(); c.moveTo(bx, by);
      c.lineTo(lerp(bx, tx, aim.power), lerp(by, ty, aim.power));
      c.stroke();
    }
    c.globalAlpha = 1;
  }

  function ballNow(now) {
    if (!shot) return { x: sx(0), y: sy(1), lift: 0, spin: 0 };
    const t = Math.min(1, (now - shotAt) / shot.flightMs);
    const lift = Math.sin(t * Math.PI) * (0.4 + shot.power * 0.6);
    const spin = t * 9;
    if (!result) return { x: sx(shot.x * t), y: sy(1 - t), lift, spin };
    const after = 1 - Math.exp(-(now - resultAt) / 160);
    if (result.goal) {
      const inNet = (goalInset * 0.36) / reach;
      return { x: sx(shot.x * (1 + 0.03 * after)), y: sy(-inNet * after), lift: 0, spin: 9 + after };
    }
    // Saved: the ball comes back off the keeper.
    const k = keeperAt(result.dive, shot.flightMs);
    const push = shot.x >= k.x ? 1 : -1;
    return { x: sx(shot.x + push * 0.28 * after), y: sy(0.04 + 0.32 * after), lift: 0.3 * Math.sin(after * 3.14), spin: 9 + after * 4 };
  }

  function drawConfetti(dt) {
    confetti = confetti.filter((f) => (f.life -= dt) > 0);
    for (const f of confetti) {
      f.x += f.vx * dt; f.y += f.vy * dt; f.vx *= 0.97; f.vy *= 0.97; f.r += f.vr * dt;
      c.save();
      c.translate(f.x, f.y); c.rotate(f.r);
      c.globalAlpha = Math.min(1, f.life * 2);
      c.fillStyle = f.color;
      c.fillRect(-4, -2, 8, 4);
      c.restore();
    }
  }

  let last = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!W || !canvas.offsetParent) return;
    c.clearRect(0, 0, W, H);
    drawField();

    // Active keeper is in the attacked goal, the other one just watches.
    const t = shot ? now - shotAt : 0;
    const k = keeperAt(shot && dive, t);
    const screenSide = dive ? dive.side * (attacking ? 1 : -1) : 0;
    const step = goalInset * 0.05;
    const topD = 1, bottomD = -1;
    const keeper = (active, isTop, slot) => {
      const d = isTop ? topD : bottomD;
      const y = (isTop ? goalInset : H - goalInset) + d * step;
      if (active) drawPlayer(sx(k.x), y, KIT[slot], { p: k.p, side: screenSide, d, gloves: true });
      else drawPlayer(W / 2, y, KIT[slot], { d, gloves: true });
    };
    const ball = ballNow(now);
    const ballInNet = result && result.goal;
    if (ballInNet) drawBall(ball.x, ball.y, ball.lift, ball.spin);
    keeper(attacking, true, 1 - you);
    keeper(!attacking, false, you);

    const kickT = shot ? clamp(t / 110, 0, 1) : 0;
    const back = 1 + ((1 - kickT * 0.6) * half * 0.42) / reach;
    drawPlayer(sx(-0.08), sy(back), KIT[attacking ? you : 1 - you], { d: attacking ? -1 : 1, lunge: kickT });

    if (!shot && attacking) {
      const aim = Controls.pull() || (Controls.motion === 'on' ? { dir: Controls.tilt } : null);
      if (aim) drawAim(aim, Controls.mode === 'kick');
    }
    if (!ballInNet) {
      const drop = shot ? 0 : clamp(1 - (now - spotAt) / 260, 0, 1);
      drawBall(ball.x, ball.y, ball.lift + drop * 2, ball.spin);
    }
    drawConfetti(dt);
  }

  return {
    KIT,
    init(el) {
      canvas = el;
      c = canvas.getContext('2d');
      new ResizeObserver(resize).observe(canvas);
      requestAnimationFrame(frame);
    },
    layout: () => ({ distance: reach, halfGoal: half, height: H }),
    setup(slot, isKicker) {
      you = slot; attacking = isKicker;
      shot = dive = result = null;
      spotAt = performance.now();
    },
    shoot(s) { shot = s; shotAt = performance.now(); dive = result = null; },
    dive(d) { dive = d; },
    finish(r) {
      if (!shot) return;
      result = r; dive = r.dive; resultAt = performance.now();
      if (!r.goal || calm.matches) return;
      const color = KIT[r.kicker];
      const out = attacking ? 1 : -1;
      for (let i = 0; i < 46; i++) {
        confetti.push({
          x: sx(shot.x), y: sy(0), r: Math.random() * 6, vr: Math.random() * 12 - 6,
          vx: (Math.random() - 0.5) * 520, vy: out * (40 + Math.random() * 420),
          life: 0.8 + Math.random() * 0.7, color: i % 3 ? color : CHALK,
        });
      }
    },
  };
})();
