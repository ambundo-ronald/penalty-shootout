'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { once } = require('events');
const { Server } = require('socket.io');
const { io: connect } = require('socket.io-client');
const { attachMatches } = require('../lib/match');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function setup(t, options = {}) {
  const server = http.createServer();
  const io = new Server(server);
  attachMatches(io, { readyMs: 0, resultMs: 5, graceMs: 200, rttMs: 20, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const clients = [];
  t.after(() => { clients.forEach((c) => c.close()); io.close(); });

  return function phone() {
    const s = connect(`http://127.0.0.1:${server.address().port}`, { forceNew: true });
    clients.push(s);
    s.results = [];
    s.shots = [];
    s.on('state', (st) => { s.state = st; });
    s.on('result', (r) => s.results.push(r));
    s.on('shot', (r) => s.shots.push(r));
    s.on('closed', (r) => { s.closed = r.reason; });
    s.on('rtt', (reply) => reply());
    s.until = async (what, ms = 4000) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(2)) if (s.state && what(s.state)) return s.state;
      throw new Error(`timed out in state ${JSON.stringify(s.state)}`);
    };
    return s;
  };
}

async function pair(t, options) {
  const phone = await setup(t, options);
  const a = phone(), b = phone();
  const seatA = await a.emitWithAck('create');
  const seatB = await b.emitWithAck('join', { code: seatA.code.toLowerCase() });
  await a.until((s) => s.phase === 'aiming');
  await b.until((s) => s.phase === 'aiming');
  return { phone, a, b, seatA, seatB };
}

test('full match to the goal limit, then rematch, then end', async (t) => {
  const { a, b } = await pair(t, { goalsToWin: 2 });
  assert.strictEqual(a.state.kicker, 0);
  for (const kicker of [a, b, a]) {
    await kicker.until((s) => s.phase === 'aiming' && s.kicker === s.you);
    kicker.emit('kick', { dir: 1, power: 1 });
    await kicker.until((s) => s.phase !== 'aiming');
  }
  await a.until((s) => s.phase === 'over');
  await b.until((s) => s.phase === 'over');
  assert.deepStrictEqual(a.state.scores, [2, 1]);
  assert.strictEqual(b.state.winner, 0);
  assert.deepStrictEqual(a.results, b.results);

  b.emit('rematch');
  await a.until((s) => s.phase === 'aiming');
  assert.deepStrictEqual(a.state.scores, [0, 0]);
  assert.strictEqual(a.state.kicker, 1, 'the other player kicks first');

  a.emit('end');
  await sleep(50);
  assert.strictEqual(a.closed, 'ended');
  assert.strictEqual(b.closed, 'ended');
});

test('keeper directions are mirrored: the kicker\'s right is the keeper\'s left', async (t) => {
  const { a, b } = await pair(t);
  a.emit('kick', { dir: 0.9, power: 0 });
  await sleep(100);
  b.emit('dive', { dir: -1, speed: 1 });
  await a.until((s) => s.phase === 'aiming' && s.kicker === 1);
  assert.strictEqual(a.results[0].goal, false);
  assert.deepStrictEqual(a.state.scores, [0, 0]);
});

test('only the right player can act, and bad input is ignored', async (t) => {
  const { a, b } = await pair(t);
  b.emit('kick', { dir: 0, power: 1 });
  a.emit('kick', { dir: 'x', power: null });
  a.emit('kick');
  a.emit('dive', { dir: 1, speed: 1 });
  await sleep(50);
  assert.strictEqual(a.shots.length, 0);
  assert.strictEqual(a.state.phase, 'aiming');
});

test('a dropped player gets the same slot back, and a shot in the air is retaken', async (t) => {
  const { phone, a, b, seatB } = await pair(t);
  a.emit('kick', { dir: 1, power: 1 });
  await sleep(50);
  b.disconnect();
  await a.until((s) => s.opponentAway);
  assert.strictEqual(a.state.phase, 'aiming');
  a.emit('kick', { dir: 1, power: 1 });
  await sleep(30);
  assert.strictEqual(a.shots.length, 1, 'no kicks while the keeper is away');

  const b2 = phone();
  assert.strictEqual((await b2.emitWithAck('join', seatB)).token, seatB.token);
  await a.until((s) => !s.opponentAway);
  await b2.until((s) => s.you === 1);
  assert.deepStrictEqual(a.state.scores, [0, 0]);
});

test('rejoining with only the code works once the slot is free; a third phone is refused', async (t) => {
  const { phone, a, b, seatA } = await pair(t);
  const c = phone();
  assert.match((await c.emitWithAck('join', { code: seatA.code })).error, /two players/);
  a.disconnect();
  await b.until((s) => s.opponentAway);
  await c.emitWithAck('join', { code: seatA.code });
  await c.until((s) => s.you === 0);
});

test('the match closes when a player never returns', async (t) => {
  const { a, b } = await pair(t, { graceMs: 60 });
  b.disconnect();
  await sleep(200);
  assert.strictEqual(a.closed, 'timeout');
  assert.match((await a.emitWithAck('join', { code: 'ZZZZ' })).error, /No match/);
});
