# Penalty Shootout

A two-player penalty shootout for two phones on the same Wi-Fi. One computer runs the server; the phones just open a web page. First to 10 goals wins.

## Run it

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
git clone https://github.com/ambundo-ronald/penalty-shootout.git
cd penalty-shootout
npm install
npm run start:https     # shake-to-kick works
```

The terminal prints the address (for example `https://192.168.1.20:3443`) and a QR code. Open it on both phones.

1. Each phone shows a certificate warning, because the certificate is made on your own computer. Accept it:
   - **iPhone (Safari):** Show Details > visit this website > Visit Website
   - **Android (Chrome):** Advanced > Proceed
2. On iPhone, tap **Allow motion for shake-to-kick**.
3. Player 1 taps **Create match**. Player 2 scans the QR code on player 1's screen, or taps **Join with a code**.

### Without the warning

```bash
npm start               # http://192.168.1.20:3000
```

There is no warning over plain http, but phone browsers block motion sensors there, so you kick by dragging instead.

### Options

| Option | Default | |
|---|---|---|
| `--https` | off | Self-signed HTTPS, needed for shake |
| `--port 3000` | 3000, or `PORT` | HTTP port. With `--https` it redirects to the HTTPS port |
| `--https-port 3443` | 3443 | HTTPS port |

Example: `node server.js --https --port 8080 --https-port 8443`

## Put it online

To play without a computer running at home, or from different networks:

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/ambundo-ronald/penalty-shootout)

Render gives it an `https://` address, so shake-to-kick works with no certificate warning. On the free plan the server sleeps when unused, so the first visit can take about a minute, and matches in progress are lost if it restarts.

## How to play

Your goal is always at the bottom of your screen. You swap roles after every shot.

- **Kick by shaking:** tilt left or right to aim (a marker shows where), then shake. A harder shake is a faster shot.
- **Kick by dragging:** pull back on the pitch and release, like a slingshot. A longer pull is a faster shot. This always works, even with shake on.
- **Keep goal:** swipe left, up or right once the ball is kicked. Any swipe on the pitch makes your keeper dive; a faster one dives quicker and further. You get one dive per shot, and swipes before the kick do not count.

If a phone loses Wi-Fi, the match pauses and its place is held for 2 minutes. It reconnects by itself. If the tab was closed, open the address again and join with the same code. A shot in the air when someone drops is retaken.

## If the phones cannot connect

- Check that both phones and the computer are on the same network. Guest networks often stop devices from seeing each other.
- Allow Node.js through the computer's firewall when asked (Windows: private networks).
- If the terminal lists more than one address, try the others.
- If your computer's address changes, the server makes a new certificate and each phone asks once more. To force a new one, delete the `certs` folder.

## Files

| File | |
|---|---|
| `server.js` | Startup, HTTP/HTTPS, QR codes |
| `lib/match.js` | Rooms, turns, scoring, reconnecting. The server decides every result |
| `lib/network.js` | Finds the LAN address, creates the certificate |
| `public/physics.js` | Shot and dive maths, shared by server and browser |
| `public/controls.js` | Shake, tilt, drag and swipe |
| `public/pitch.js`, `sound.js`, `app.js` | Drawing, sound and vibration, screens |
| `test/` | `npm test` |

To change the feel, edit the "Tuning knobs" at the top of `public/physics.js` (ball and keeper speed) and `public/controls.js` (shake and swipe sensitivity). The goal limit and timings are in `DEFAULTS` in `lib/match.js`. Restart the server and reload the phones after a change.

## License

[MIT](LICENSE)
