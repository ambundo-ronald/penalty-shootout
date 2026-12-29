/*
 * Shot and dive maths. The server uses it to decide goal or save; the browser
 * uses the same functions to draw, so what you see is what was judged.
 *
 * World units: x = 0 is the middle of the goal and x = ±1 the posts, always
 * from the KICKER's point of view. y = 0 is the goal line, y = 1 the penalty spot.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Physics = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MAX_SHOT_X = 0.9;            // the widest shot still lands inside the post
  const CENTER_SWIPE = 0.42;         // sideways share of a swipe below which it is a centre dive

  // Tuning knobs: [weakest, strongest]
  const FLIGHT_MS = [1250, 750];     // ball travel time by shot power
  const DIVE_MS = [480, 240];        // time to full stretch by swipe speed
  const DIVE_DIST = [0.5, 0.8];      // sideways distance by swipe speed

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  /** dir -1..1 (left..right), power 0..1 */
  function makeShot(dir, power) {
    const p = clamp(power, 0, 1);
    return {
      x: clamp(dir, -1, 1) * MAX_SHOT_X,
      power: p,
      flightMs: Math.round(lerp(FLIGHT_MS[0], FLIGHT_MS[1], p)),
    };
  }

  /** dir -1..1 (sideways share of the swipe), speed 0..1, at = ms after the kick */
  function makeDive(dir, speed, at) {
    const s = clamp(speed, 0, 1);
    const side = Math.abs(dir) < CENTER_SWIPE ? 0 : Math.sign(dir);
    return {
      side,
      speed: s,
      at: Math.max(0, at),
      durationMs: Math.round(lerp(DIVE_MS[0], DIVE_MS[1], s)),
      dist: side * lerp(DIVE_DIST[0], DIVE_DIST[1], s),
    };
  }

  /** Where the keeper is `t` ms after the kick, and which stretch of the goal line is covered. */
  function keeperAt(dive, t) {
    if (!dive || t <= dive.at) return { x: 0, p: 0, from: -0.18, to: 0.18 };
    const raw = clamp((t - dive.at) / dive.durationMs, 0, 1);
    const p = 1 - (1 - raw) * (1 - raw);
    const x = dive.dist * p;
    if (dive.side === 0) {
      const half = lerp(0.18, 0.32, p);
      return { x, p, from: -half, to: half };
    }
    // A diving keeper is stretched out: hands lead a little, body and legs trail.
    const lead = lerp(0.18, 0.24, p);
    const trail = lerp(0.18, 0.48, p);
    return dive.side > 0
      ? { x, p, from: x - trail, to: x + lead }
      : { x, p, from: x - lead, to: x + trail };
  }

  function isSaved(shot, dive) {
    const k = keeperAt(dive, shot.flightMs);
    return shot.x >= k.from && shot.x <= k.to;
  }

  return { makeShot, makeDive, keeperAt, isSaved, clamp, lerp, MAX_SHOT_X };
});
