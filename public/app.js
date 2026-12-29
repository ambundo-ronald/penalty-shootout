/* Screens, connection, and wiring between controls, pitch and server. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const KEYS = 'ACEFHKMRTWXY3479';   // same characters the server uses for codes

  const socket = io();
  let seat = loadSeat();             // { code, token }: survives reloads and Wi-Fi drops
  let state = null;
  let readyTimer = 0;
  let awayTimer = 0;
  let typed = '';

  /* ---------- Seat storage (per tab, so two tabs can play each other) ---------- */

  function loadSeat() {
    try { return JSON.parse(sessionStorage.getItem('seat')); } catch { return null; }
  }
  function saveSeat(s) {
    seat = s;
    try {
      if (s) sessionStorage.setItem('seat', JSON.stringify(s));
      else sessionStorage.removeItem('seat');
    } catch { /* storage blocked: reconnecting still works until the tab closes */ }
  }

  /* ---------- Screens ---------- */

  function show(name) {
    for (const id of ['lobby', 'join', 'waiting', 'over', 'pause']) $(id).hidden = id !== name;
    $('game').hidden = !(name === 'game' || name === 'over' || name === 'pause');
  }

  function notice(id, text) {
    $(id).textContent = text || '';
    $(id).hidden = !text;
  }

  function toLobby(message) {
    saveSeat(null);
    state = null;
    typed = '';
    Controls.setMode('off');
    clearTimeout(readyTimer);
    clearInterval(awayTimer);
    if (location.search) history.replaceState(null, '', '/');
    notice('lobby-notice', message);
    show('lobby');
  }

  function openJoin(code = '') {
    typed = code;
    notice('join-notice', '');
    drawCode();
    show('join');
  }

  function drawCode() {
    $('code-entry').textContent = typed.padEnd(4, '·');
    $('join-go').disabled = typed.length !== 4;
  }

  /* ---------- Joining ---------- */

  function whenOnline(noticeId, fn) {
    if (socket.connected) return fn();
    notice(noticeId, 'No connection to the game server. Check your Wi-Fi and try again.');
  }

  function create() {
    whenOnline('lobby-notice', () => {
      notice('lobby-notice', '');
      socket.emit('create', (r) => (r.error ? notice('lobby-notice', r.error) : saveSeat(r)));
    });
  }

  function join() {
    whenOnline('join-notice', () => {
      socket.emit('join', { code: typed }, (r) => {
        if (r.error) { typed = ''; drawCode(); return notice('join-notice', r.error); }
        saveSeat(r);
        history.replaceState(null, '', '/');
      });
    });
  }

  socket.on('connect', () => {
    if (!seat) return;
    const wanted = seat;
    socket.emit('join', wanted, (r) => {
      if (seat !== wanted) return;
      if (r.error) toLobby('That match is no longer running.');
      else saveSeat(r);
    });
  });

  socket.on('disconnect', () => {
    if (!state) return;
    Controls.setMode('off');
    clearInterval(awayTimer);
    pause('Reconnecting', 'Lost the connection to the game server. Your place is saved.');
  });

  socket.on('rtt', (reply) => reply());

  /* ---------- Match ---------- */

  function pause(title, text) {
    $('pause-title').textContent = title;
    $('pause-text').textContent = text;
    show('pause');
  }

  function drawBoard(s) {
    [['side-me', s.you], ['side-them', 1 - s.you]].forEach(([id, slot]) => {
      const el = $(id);
      el.style.setProperty('--kit', Pitch.KIT[slot]);
      el.querySelector('.score').textContent = s.scores[slot];
      const pips = el.querySelector('.pips');
      while (pips.children.length < s.goalsToWin) pips.append(document.createElement('i'));
      [...pips.children].forEach((p, i) => p.classList.toggle('on', i < s.scores[slot]));
    });
  }

  function drawCue() {
    if (!state) return;
    const kicking = state.kicker === state.you;
    $('cue-role').textContent = kicking ? 'You kick' : 'You keep goal';
    $('cue-how').textContent = !kicking
      ? 'Wait for the kick, then swipe left, up or right.'
      : Controls.motion === 'on'
        ? 'Tilt to aim, shake to shoot. Or pull back and release.'
        : 'Pull back on the pitch, then release.';
    const canAsk = Controls.motion === 'ask';
    $('motion-game').hidden = !(kicking && canAsk);
  }

  function shout(text, color) {
    const el = $('shout');
    el.textContent = text;
    el.style.setProperty('--shout', color);
    el.classList.remove('go');
    void el.offsetWidth;               // restart the animation
    el.classList.add('go');
  }

  socket.on('state', (s) => {
    const before = state;
    state = s;
    clearTimeout(readyTimer);
    clearInterval(awayTimer);

    if (s.phase === 'waiting') {
      $('wait-code').textContent = s.code;
      $('wait-link').textContent = s.link;
      const src = `/qr.svg?code=${s.code}`;
      if ($('qr').getAttribute('src') !== src) $('qr').src = src;
      return show('waiting');
    }

    drawBoard(s);
    drawCue();
    const kicking = s.kicker === s.you;

    if (!before && s.phase !== 'aiming') Pitch.setup(s.you, kicking);   // page was reloaded

    if (s.phase === 'aiming') {
      const newTurn = !before || before.phase !== 'aiming' || before.kicker !== s.kicker;
      Pitch.setup(s.you, kicking);
      Controls.setMode('off');
      if (newTurn && !s.opponentAway) Sound.play('whistle');
      if (!s.opponentAway && kicking) {
        readyTimer = setTimeout(() => Controls.setMode('kick'), s.readyIn);
      }
    }

    if (s.phase === 'over') {
      Controls.setMode('off');
      const won = s.winner === s.you;
      $('over-title').textContent = won ? 'You win' : 'They win';
      $('final-me').textContent = s.scores[s.you];
      $('final-them').textContent = s.scores[1 - s.you];
      $('final-me').style.color = Pitch.KIT[s.you];
      $('final-them').style.color = Pitch.KIT[1 - s.you];
      $('over-text').textContent = s.opponentAway
        ? 'The other player lost their connection.'
        : 'A rematch swaps who kicks first.';
      return show('over');
    }

    if (s.opponentAway) {
      const until = Date.now() + s.awayMsLeft;
      const tick = () => pause('Other player dropped out',
        `Holding their place for ${Math.max(0, Math.ceil((until - Date.now()) / 1000))} seconds. They can rejoin with code ${s.code}.`);
      tick();
      awayTimer = setInterval(tick, 1000);
      return;
    }
    show('game');
  });

  socket.on('shot', (shot) => {
    if (!state) return;
    Pitch.shoot(shot);
    Sound.play('kick');
    const keeping = state.kicker !== state.you;
    Controls.setMode(keeping ? 'keep' : 'off');
    if (keeping) $('cue-role').textContent = 'Swipe now!';
  });

  socket.on('dive', (d) => Pitch.dive(d));

  socket.on('result', (r) => {
    Controls.setMode('off');
    Pitch.finish(r);
    Sound.play(r.goal ? 'goal' : 'save');
    shout(r.goal ? 'Goal' : 'Saved', Pitch.KIT[r.goal ? r.kicker : 1 - r.kicker]);
  });

  socket.on('closed', ({ reason }) => {
    toLobby({
      ended: 'Match ended.',
      timeout: 'Match closed because a player did not come back.',
      replaced: 'This match was opened somewhere else.',
    }[reason]);
  });

  /* ---------- Buttons ---------- */

  const tap = (id, fn) => $(id).addEventListener('click', fn);
  const endMatch = () => {
    if (socket.connected) socket.emit('end');   // the server answers with 'closed'
    else toLobby();
  };

  tap('create', create);
  tap('show-join', () => openJoin());
  tap('join-go', join);
  tap('join-back', () => toLobby());
  tap('cancel', endMatch);
  tap('pause-leave', endMatch);
  tap('end', endMatch);
  tap('leave', () => { if (confirm('End this match for both players?')) endMatch(); });
  tap('rematch', () => socket.emit('rematch'));
  tap('sound', () => { Sound.toggle(); drawSound(); });

  function drawSound() {
    $('sound').textContent = Sound.on ? 'Sound on' : 'Sound off';
    $('sound').setAttribute('aria-pressed', Sound.on);
  }

  // Own keypad instead of a text field: on iPhones, shaking the phone after typing
  // brings up the system's "Undo Typing" alert, which would interrupt every kick.
  function press(key) {
    if (key === 'Backspace') typed = typed.slice(0, -1);
    else if (KEYS.includes(key) && typed.length < 4) typed += key;
    notice('join-notice', '');
    drawCode();
  }
  for (const k of [...KEYS, 'Backspace']) {
    const b = document.createElement('button');
    b.textContent = k === 'Backspace' ? 'Delete' : k;
    if (k === 'Backspace') b.className = 'wide';
    b.addEventListener('click', () => press(k));
    $('keypad').append(b);
  }
  document.addEventListener('keydown', (e) => {
    if ($('join').hidden || e.ctrlKey || e.metaKey) return;
    press(e.key.length === 1 ? e.key.toUpperCase() : e.key);
  });

  /* ---------- Motion permission ---------- */

  document.querySelectorAll('[data-motion]').forEach((b) => b.addEventListener('click', Controls.requestMotion));

  const MOTION_TEXT = {
    on: 'Shake-to-kick is ready.',
    ask: '',
    unknown: '',
    none: 'No motion sensor found. You kick by pulling back and releasing.',
    denied: 'Motion access was not allowed. You kick by pulling back and releasing.',
    insecure: 'Shake-to-kick needs the https version of this server. Here you kick by pulling back and releasing.',
  };

  Controls.start((motion) => {
    document.querySelectorAll('[data-motion]').forEach((b) => { b.hidden = motion !== 'ask'; });
    document.querySelectorAll('[data-motion-status]').forEach((p) => { p.textContent = MOTION_TEXT[motion]; });
    drawCue();
  });

  /* ---------- Start ---------- */

  Controls.attach($('pitch'), Pitch.layout);
  Controls.on({
    // Socket.IO would queue these while offline and replay them later, so check first.
    kick: (dir, power) => { Controls.setMode('off'); if (socket.connected) socket.emit('kick', { dir, power }); },
    idleSwipe: () => {
      if (state && state.phase === 'aiming' && state.kicker !== state.you) {
        $('cue-how').textContent = 'Too early. Swipe after the ball is kicked.';
      }
    },
    dive: (dir, speed) => { if (socket.connected) socket.emit('dive', { dir, speed }); },
  });
  Pitch.init($('pitch'));
  drawSound();

  document.addEventListener('pointerup', Sound.unlock);
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  // Keep the screen awake: a kicker who shakes never touches it. Needs https.
  const keepAwake = () => {
    if (navigator.wakeLock && document.visibilityState === 'visible') navigator.wakeLock.request('screen').catch(() => {});
  };
  document.addEventListener('visibilitychange', () => {
    keepAwake();
    if (document.visibilityState === 'visible' && !socket.connected) socket.connect();
  });
  document.addEventListener('pointerup', keepAwake, { once: true });

  const invited = (new URLSearchParams(location.search).get('room') || '').toUpperCase();
  if (!seat && invited.length === 4 && [...invited].every((k) => KEYS.includes(k))) openJoin(invited);
})();
