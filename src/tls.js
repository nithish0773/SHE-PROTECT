import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import selfsigned from 'selfsigned';

/**
 * Return all non-internal IPv4 addresses on this machine (e.g. Wi-Fi LAN IP).
 * @returns {string[]}
 */
export function getLocalIPv4Addresses() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const iface of Object.values(nets)) {
    for (const addr of iface || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        ips.push(addr.address);
      }
    }
  }
  return ips;
}

/**
 * Load or generate a local self-signed TLS certificate with Subject Alternative Names
 * for localhost, 127.0.0.1, and all local LAN IPv4 addresses (required for iOS Safari GPS/Mic).
 *
 * @param {string} certDir
 * @returns {Promise<{ key: string, cert: string, ips: string[] }>}
 */
export async function ensureLocalTlsCert(certDir) {
  fs.mkdirSync(certDir, { recursive: true });
  const keyPath = path.join(certDir, 'server.key');
  const certPath = path.join(certDir, 'server.crt');
  const metaPath = path.join(certDir, 'meta.json');

  const ips = getLocalIPv4Addresses();
  const signature = JSON.stringify(ips.slice().sort());

  if (fs.existsSync(keyPath) && fs.existsSync(certPath) && fs.existsSync(metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      if (meta.signature === signature) {
        return {
          key: fs.readFileSync(keyPath, 'utf8'),
          cert: fs.readFileSync(certPath, 'utf8'),
          ips
        };
      }
    } catch {
      // Regenerate if metadata is unreadable
    }
  }

  const altNames = [
    { type: 2, value: 'localhost' },
    { type: 7, ip: '127.0.0.1' },
    ...ips.map((ip) => ({ type: 7, ip }))
  ];

  const generateFn = selfsigned.default?.generate || selfsigned.generate;
  const pems = await generateFn([{ name: 'commonName', value: 'ProtectHer Local HTTPS' }], {
    days: 365,
    keySize: 2048,
    algorithm: 'sha256',
    extensions: [{ name: 'subjectAltName', altNames }]
  });

  fs.writeFileSync(keyPath, pems.private, 'utf8');
  fs.writeFileSync(certPath, pems.cert, 'utf8');
  fs.writeFileSync(metaPath, JSON.stringify({ signature, ips }), 'utf8');

  return { key: pems.private, cert: pems.cert, ips };
}
