'use strict';
const crypto = require('crypto');
const { makeShot, makeDive, isSaved } = require('../public/physics.js');

// 16 characters that are hard to confuse when read aloud or typed on the keypad.
const CODE_CHARS = 'ACEFHKMRTWXY3479';
const MAX_ROOMS = 500;

const DEFAULTS = {
  goalsToWin: 10,
  readyMs: 1000,        // pause before a kick is accepted, so the keeper can settle
  resultMs: 1900,       // how long the goal/save moment stays up before roles swap
  graceMs: 120000,      // how long a dropped player's slot is held
  rttMs: 2000,          // how often each phone's network delay is measured
};

/**
 * Attaches the whole game to a Socket.IO server. The server owns all state:
 * phones only send "I kicked like this" and "I dived like this".
 *
 * Phases: waiting -> aiming -> flight -> result -> aiming ... -> over
 */
function attachMatches(io, { linkFor = () => '', ...overrides } = {}) {
  const cfg = { ...DEFAULTS, ...overrides };
  const rooms = new Map();

  function newCode() {
    let code;
    do {
      code = Array.from({ length: 4 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');
    } while (rooms.has(code));
    return code;
  }

  const keeperOf = (room) => 1 - room.kicker;
  const isPaused = (room) => room.players.some((p) => !p || !p.socket);

  function emit(room, event, data) {
    for (const p of room.players) if (p && p.socket) p.socket.emit(event, data);
  }

  function sendState(room) {
    const now = Date.now();
    room.players.forEach((p, slot) => {
      if (!p || !p.socket) return;
      const other = room.players[1 - slot];
      p.socket.emit('state', {
        code: room.code,
        link: room.link,
        you: slot,
        phase: room.phase,
        kicker: room.kicker,
        scores: room.scores,
        goalsToWin: cfg.goalsToWin,
        winner: room.winner,
        readyIn: Math.max(0, room.readyAt - now),
        opponentAway: Boolean(other && !other.socket),
        awayMsLeft: other && !other.socket ? Math.max(0, other.dropAt - now) : 0,
      });
    });
  }

  function startAiming(room) {
    clearTimeout(room.timer);
    room.phase = 'aiming';
    room.shot = null;
    room.dive = null;
    room.readyAt = Date.now() + cfg.readyMs;
    sendState(room);
  }

  function startMatch(room, firstKicker) {
    room.firstKicker = firstKicker;
    room.kicker = firstKicker;
    room.scores = [0, 0];
    room.winner = null;
    startAiming(room);
  }

  function closeRoom(room, reason) {
    clearTimeout(room.timer);
    rooms.delete(room.code);
    emit(room, 'closed', { reason });
    for (const p of room.players) {
      if (!p) continue;
      clearTimeout(p.dropTimer);
      if (p.socket) p.socket.data = {};
    }
  }

  function kick(room, slot, msg) {
    if (room.phase !== 'aiming' || slot !== room.kicker || isPaused(room)) return;
    if (Date.now() < room.readyAt) return;
    if (!Number.isFinite(msg.dir) || !Number.isFinite(msg.power)) return;

    room.phase = 'flight';
    room.shot = makeShot(msg.dir, msg.power);
    room.shotAt = Date.now();
    emit(room, 'shot', room.shot);
    // The keeper's reaction window is exactly the ball's flight time.
    room.timer = setTimeout(() => resolve(room), room.shot.flightMs);
  }

  function dive(room, slot, msg) {
    if (room.phase !== 'flight' || slot !== keeperOf(room) || room.dive) return;
    if (!Number.isFinite(msg.dir) || !Number.isFinite(msg.speed)) return;
    // The keeper sees the kick late and the swipe arrives late, by one round trip in
    // total. Credit that back (capped) so weak Wi-Fi does not cost saves.
    const delay = Math.min(room.players[slot].rtt, 150);
    // The keeper faces the kicker, so the keeper's right is the kicker's left.
    room.dive = makeDive(-msg.dir, msg.speed, Date.now() - room.shotAt - delay);
    emit(room, 'dive', room.dive);
  }

  function resolve(room) {
    const goal = !isSaved(room.shot, room.dive);
    if (goal) room.scores[room.kicker] += 1;
    if (room.scores[room.kicker] >= cfg.goalsToWin) room.winner = room.kicker;
    room.phase = 'result';
    emit(room, 'result', { goal, kicker: room.kicker, shot: room.shot, dive: room.dive });
    sendState(room);

    room.timer = setTimeout(() => {
      if (room.winner !== null) {
        room.phase = 'over';
        sendState(room);
      } else {
        room.kicker = keeperOf(room);
        startAiming(room);
      }
    }, cfg.resultMs);
  }

  /** Puts a live socket into a slot, replacing whatever connection was there. */
  function seat(room, slot, socket) {
    let p = room.players[slot];
    if (!p) p = room.players[slot] = { token: crypto.randomUUID(), rtt: 0 };
    clearTimeout(p.dropTimer);
    if (p.socket && p.socket !== socket) {
      p.socket.data = {};
      p.socket.emit('closed', { reason: 'replaced' });
    }
    p.socket = socket;
    socket.data = { room, slot };
    return p;
  }

  function unseat(socket) {
    const { room, slot } = socket.data;
    socket.data = {};
    if (!room || rooms.get(room.code) !== room) return;
    const p = room.players[slot];
    if (p.socket !== socket) return;
    p.socket = null;
    p.dropAt = Date.now() + cfg.graceMs;
    p.dropTimer = setTimeout(() => closeRoom(room, 'timeout'), cfg.graceMs);
    // A shot nobody could properly defend does not count: retake it.
    if (room.phase === 'flight') startAiming(room);
    else sendState(room);
  }

  io.on('connection', (socket) => {
    socket.data = {};

    const inRoom = (fn) => (msg) => {
      const { room, slot } = socket.data;
      if (room) fn(room, slot, msg && typeof msg === 'object' ? msg : {});
    };

    socket.on('create', (reply) => {
      if (typeof reply !== 'function') return;
      if (rooms.size >= MAX_ROOMS) return reply({ error: 'The server is full. Try again later.' });
      unseat(socket);
      const code = newCode();
      const room = {
        code,
        link: linkFor(socket.handshake.headers.host, code),
        players: [null, null],
        phase: 'waiting',
        kicker: 0,
        firstKicker: 0,
        scores: [0, 0],
        winner: null,
        readyAt: 0,
      };
      rooms.set(code, room);
      const p = seat(room, 0, socket);
      reply({ code, token: p.token });
      sendState(room);
    });

    socket.on('join', (msg, reply) => {
      if (typeof reply !== 'function') return;
      const code = String((msg && msg.code) || '').toUpperCase();
      const token = msg && msg.token;
      const room = rooms.get(code);
      if (!room) return reply({ error: `No match with code ${code.slice(0, 4)}. Check it with the other player.`, gone: true });

      // Your own slot first, then a slot nobody has taken, then one whose player
      // dropped (covers a closed tab, which loses its token).
      let slot = socket.data.room === room ? socket.data.slot
        : room.players.findIndex((p) => p && token && p.token === token);
      if (slot < 0) slot = room.players.findIndex((p) => !p);
      if (slot < 0) slot = room.players.findIndex((p) => !p.socket);
      if (slot < 0) return reply({ error: 'That match already has two players.', gone: true });

      if (socket.data.room && socket.data.room !== room) unseat(socket);
      const p = seat(room, slot, socket);
      reply({ code, token: p.token });

      if (room.phase === 'waiting' && room.players.every(Boolean)) startMatch(room, 0);
      else if (room.phase === 'aiming') startAiming(room);
      else sendState(room);
    });

    socket.on('kick', inRoom(kick));
    socket.on('dive', inRoom(dive));
    socket.on('rematch', inRoom((room) => {
      if (room.phase === 'over') startMatch(room, 1 - room.firstKicker);
    }));
    socket.on('end', inRoom((room) => closeRoom(room, 'ended')));
    socket.on('disconnect', () => unseat(socket));

    const measure = () => {
      const t0 = Date.now();
      socket.timeout(5000).emit('rtt', (err) => {
        const { room, slot } = socket.data;
        if (!err && room) room.players[slot].rtt = Date.now() - t0;
      });
    };
    const rttTimer = setInterval(measure, cfg.rttMs);
    socket.on('disconnect', () => clearInterval(rttTimer));
  });

  return { rooms };
}

module.exports = { attachMatches, CODE_CHARS };
