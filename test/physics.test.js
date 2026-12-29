'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { makeShot, makeDive, isSaved, keeperAt } = require('../public/physics.js');

test('power shortens the flight, and input is clamped', () => {
  assert.ok(makeShot(0, 1).flightMs < makeShot(0, 0).flightMs);
  assert.deepStrictEqual(makeShot(9, 9), makeShot(1, 1));
});

test('aim is continuous', () => {
  assert.ok(makeShot(0.31, 0.5).x > makeShot(0.3, 0.5).x);
});

test('a keeper who stays put only stops central shots', () => {
  assert.ok(isSaved(makeShot(0, 1), null));
  assert.ok(!isSaved(makeShot(0.5, 0), null));
});

test('the right side saves, the wrong side does not', () => {
  const shot = makeShot(0.8, 0.5);
  assert.ok(isSaved(shot, makeDive(1, 1, 300)));
  assert.ok(!isSaved(shot, makeDive(-1, 1, 300)));
  assert.ok(!isSaved(shot, makeDive(0, 1, 300)));
});

test('a late dive or a slow swipe misses a corner shot', () => {
  const shot = makeShot(1, 1);
  assert.ok(isSaved(shot, makeDive(1, 1, 400)));
  assert.ok(!isSaved(shot, makeDive(1, 1, shot.flightMs - 60)));
  assert.ok(!isSaved(shot, makeDive(1, 0, 400)));
});

test('a centre dive covers more than standing still', () => {
  const stand = keeperAt(null, 700), jump = keeperAt(makeDive(0.1, 1, 200), 700);
  assert.ok(jump.to - jump.from > stand.to - stand.from);
});
