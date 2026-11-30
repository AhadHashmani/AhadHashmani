/**
 * Self-signed certificate for the phone controller.
 *
 * Motion sensors are gated behind a secure context. Chrome enforces that
 * *silently*: listeners attach, no error is thrown, and events simply never
 * fire. So the phone URL has to be https:// even on a LAN, which means a dev
 * certificate and one "proceed anyway" tap on the phone.
 *
 * Shelling out to openssl keeps this dependency-free. If openssl is missing we
 * return null and the server runs without HTTPS: the laptop still plays with
 * the keyboard, only the phone remote is unavailable.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Every non-internal IPv4 address, LAN first. */
export function localAddresses() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) out.push(net.address);
    }
  }
  return out;
}

export function ensureCert(dir) {
  const keyPath = path.join(dir, 'dev-key.pem');
  const certPath = path.join(dir, 'dev-cert.pem');
  try {
    if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
      return { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };
    }
    const ip = localAddresses()[0] || '127.0.0.1';
    fs.mkdirSync(dir, { recursive: true });
    const base = [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', keyPath, '-out', certPath, '-days', '365',
      '-subj', `/CN=${ip}`,
    ];
    try {
      execFileSync('openssl', [
        ...base,
        '-addext', `subjectAltName=IP:${ip},IP:127.0.0.1,DNS:localhost`,
      ], { stdio: 'ignore' });
    } catch {
      // Older openssl has no -addext. The CN alone still carries a manual
      // "proceed anyway", which is all a dev cert needs.
      execFileSync('openssl', base, { stdio: 'ignore' });
    }
    return { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };
  } catch {
    return null;
  }
}
