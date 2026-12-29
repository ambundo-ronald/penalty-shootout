'use strict';
const http = require('http');
const https = require('https');
const path = require('path');
const { parseArgs } = require('util');
const express = require('express');
const QRCode = require('qrcode');
const { Server } = require('socket.io');
const { attachMatches } = require('./lib/match');
const { lanAddresses, loadCertificate } = require('./lib/network');

const HELP = `Usage: node server.js [--https] [--port 3000] [--https-port 3443]

  --https        Serve over HTTPS with a self-signed certificate. Phones need this
                 for shake-to-kick; without it kicks use drag and release.
  --port         HTTP port (default 3000, or the PORT variable)
  --https-port   HTTPS port (default 3443)`;

function readOptions() {
  try {
    const { values } = parseArgs({
      options: {
        https: { type: 'boolean', default: false },
        port: { type: 'string', default: process.env.PORT || '3000' },
        'https-port': { type: 'string', default: '3443' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
    return values;
  } catch (err) {
    console.error(`${err.message}\n\n${HELP}`);
    process.exit(1);
  }
}

function listen(server, port) {
  return new Promise((resolve) => {
    server.once('error', (err) => {
      console.error(err.code === 'EADDRINUSE'
        ? `Port ${port} is already in use. Stop the other program or pick another port (see --help).`
        : err.message);
      process.exit(1);
    });
    server.listen(Number(port), '0.0.0.0', resolve);
  });
}

async function main() {
  const opts = readOptions();
  if (opts.help) return console.log(HELP);

  const addresses = lanAddresses();
  const scheme = opts.https ? 'https' : 'http';
  const port = opts.https ? opts['https-port'] : opts.port;
  const app = express();

  // A match created on this computer via localhost still needs a link phones can open.
  // Behind a hosting service's proxy, the public address is in the forwarded headers.
  const linkFor = (headers, code) => {
    const first = (name) => String(headers[name] || '').split(',')[0].trim();
    const host = first('x-forwarded-host') || headers.host;
    const publicScheme = first('x-forwarded-proto') === 'https' ? 'https' : scheme;
    const local = !host || /^(localhost|127\.|\[::1\])/.test(host);
    const reachable = local && addresses[0] ? `${addresses[0]}:${port}` : host;
    return `${publicScheme}://${reachable}/?room=${code}`;
  };

  app.disable('x-powered-by');
  app.get('/qr.svg', async (req, res) => {
    const code = String(req.query.code || '');
    if (!/^[A-Z0-9]{4}$/.test(code)) return res.sendStatus(400);
    const svg = await QRCode.toString(linkFor(req.headers, code), { type: 'svg', margin: 2 });
    res.type('svg').send(svg);
  });
  app.use(express.static(path.join(__dirname, 'public')));

  const server = opts.https
    ? https.createServer(await loadCertificate(path.join(__dirname, 'certs'), addresses), app)
    : http.createServer(app);

  // Socket.IO rather than bare WebSockets: it falls back to plain HTTPS requests if a
  // phone refuses a WebSocket to a self-signed certificate. The short heartbeat makes
  // a lost Wi-Fi connection show up within a few seconds.
  const io = new Server(server, { pingInterval: 2000, pingTimeout: 4000, maxHttpBufferSize: 10000 });
  attachMatches(io, { linkFor });
  await listen(server, port);

  if (opts.https) {
    // Anyone who types the http:// address is sent to the https:// one.
    await listen(http.createServer((req, res) => {
      const host = (req.headers.host || addresses[0] || 'localhost').replace(/:\d+$/, '');
      res.writeHead(302, { Location: `https://${host}:${port}${req.url}` }).end();
    }), opts.port);
  }

  const url = `${scheme}://${addresses[0] || 'localhost'}:${port}`;
  console.log('\n  PENALTY SHOOTOUT is running\n');
  if (addresses.length) {
    console.log(`  Open on both phones (same Wi-Fi):  ${url}\n`);
    console.log(await QRCode.toString(url, { type: 'terminal', small: true }));
    for (const ip of addresses.slice(1)) console.log(`  If that does not load, try:  ${scheme}://${ip}:${port}`);
  } else {
    console.log(`  No network found. Connect to Wi-Fi and restart. For now: ${url}`);
  }
  console.log(opts.https
    ? '  Each phone shows a certificate warning once. Accept it to continue:\n' +
      '    iPhone:  Show Details > visit this website > Visit Website\n' +
      '    Android: Advanced > Proceed\n'
    : '  Kicks use drag and release over http. For shake-to-kick, restart with:\n' +
      '    npm run start:https\n');
  console.log('  Press Ctrl+C to stop.\n');
}

main();
