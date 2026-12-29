'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { X509Certificate } = require('crypto');

const VIRTUAL = /docker|veth|vethernet|virtual|vmnet|vbox|br-|bridge|utun|tun|tap|tailscale|wsl|zt/i;

/** LAN IPv4 addresses, most likely Wi-Fi address first. */
function lanAddresses() {
  const score = ({ name, address }) =>
    (VIRTUAL.test(name) ? 10 : 0) +
    (address.startsWith('192.168.') ? 0 : address.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(address) ? 2 : 5);
  return Object.entries(os.networkInterfaces())
    .flatMap(([name, list]) => list.map((i) => ({ ...i, name })))
    .filter((i) => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
    .sort((a, b) => score(a) - score(b))
    .map((i) => i.address);
}

/**
 * Loads the self-signed certificate from certs/, or makes a new one when it is
 * missing, about to expire, or does not cover the current LAN address. Reusing it
 * means each phone only has to accept the warning once.
 */
async function loadCertificate(dir, addresses) {
  const keyFile = path.join(dir, 'key.pem');
  const certFile = path.join(dir, 'cert.pem');
  try {
    const cert = fs.readFileSync(certFile, 'utf8');
    const key = fs.readFileSync(keyFile, 'utf8');
    const x509 = new X509Certificate(cert);
    const fresh = Date.parse(x509.validTo) - Date.now() > 7 * 864e5;
    if (fresh && addresses.every((ip) => x509.checkIP(ip))) return { key, cert };
  } catch { /* no usable certificate yet */ }

  const { generate } = require('selfsigned');
  const pems = await generate([{ name: 'commonName', value: 'Penalty Shootout (local)' }], {
    keySize: 2048,
    algorithm: 'sha256',
    notAfterDate: new Date(Date.now() + 365 * 864e5),
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      {
        name: 'subjectAltName',
        altNames: [
          { type: 2, value: 'localhost' },
          ...['127.0.0.1', ...addresses].map((ip) => ({ type: 7, ip })),
        ],
      },
    ],
  });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(keyFile, pems.private, { mode: 0o600 });
  fs.writeFileSync(certFile, pems.cert);
  return { key: pems.private, cert: pems.cert };
}

module.exports = { lanAddresses, loadCertificate };
