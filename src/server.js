import 'dotenv/config';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { ensureLocalTlsCert } from './tls.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

const PORT = Number(process.env.PORT || 3000);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 3443);

const certDir = path.join(PROJECT_ROOT, 'data', 'tls');
const { key, cert, ips } = await ensureLocalTlsCert(certDir);

const { app } = createApp({ tlsCertPath: path.join(certDir, 'server.crt') });

http.createServer(app).listen(PORT, '0.0.0.0', () => {
  console.log(`ProtectHer HTTP running at http://localhost:${PORT}`);
});

https.createServer({ key, cert }, app).listen(HTTPS_PORT, '0.0.0.0', () => {
  console.log(`ProtectHer HTTPS (iPhone / Safari Secure Context) running at https://localhost:${HTTPS_PORT}`);
  for (const ip of ips) {
    console.log(`  -> iPhone Wi-Fi URL: https://${ip}:${HTTPS_PORT}`);
  }
});
