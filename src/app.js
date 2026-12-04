import express from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { fileURLToPath } from 'node:url';
import { initDatabase } from './db.js';
import { dispatchSosNotifications, getMessagingStatus, verifyMessagingStatus } from './notifications.js';
import { LEGAL_RIGHTS_GUIDE, EMERGENCY_HELPLINES } from './legalGuide.js';
import {
  classifyVoiceCommand,
  DEFAULT_LEVEL1_COMMAND,
  DEFAULT_LEVEL2_COMMAND,
  validateVoiceCommands
} from './voiceCommands.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

const ALLOWED_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.pdf',
  '.doc',
  '.docx',
  '.webm',
  '.mp4',
  '.m4a',
  '.aac',
  '.ogg',
  '.wav'
]);

const ALLOWED_MIME_PREFIXES = ['image/', 'audio/', 'video/mp4', 'video/webm', 'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument'];

function parseCookies(cookieHeader = '') {
  const cookies = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    if (key) cookies[key] = val;
  }
  return cookies;
}

function sanitizeUser(row) {
  if (!row) return null;
  const { password_hash, ...safe } = row;
  return safe;
}

function parseCoordinate(val, min = -180, max = 180) {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

function parseCoordinatePair(rawLat, rawLng) {
  const lat = parseCoordinate(rawLat, -90, 90);
  const lng = parseCoordinate(rawLng, -180, 180);
  if (lat === null || lng === null) return { lat: null, lng: null };
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return { lat: null, lng: null };
  return { lat, lng };
}

function isAllowedUpload(file) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mime = (file.mimetype || '').toLowerCase();
  const extOk = !ext || ALLOWED_EXTENSIONS.has(ext);
  const mimeOk = !mime || ALLOWED_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix)) || mime === 'application/octet-stream';
  return extOk && mimeOk;
}

/**
 * Create a sliding-window in-memory rate limiter for auth endpoints.
 */
function createRateLimiter(maxRequests = 30, windowMs = 15 * 60 * 1000) {
  const hits = new Map();
  return (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const recent = (hits.get(ip) || []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      return res.status(429).json({ error: 'Too many authentication attempts. Please try again later.' });
    }
    recent.push(now);
    hits.set(ip, recent);
    next();
  };
}

/**
 * Create and configure the Express application.
 * @param {object} [options]
 * @param {string} [options.dbPath]
 * @param {string} [options.uploadDir]
 * @param {string} [options.tlsCertPath]
 * @returns {{ app: import('express').Express, db: import('node:sqlite').DatabaseSync }}
 */
export function createApp(options = {}) {
  const dbPath = options.dbPath || path.join(PROJECT_ROOT, 'data', 'protecther.sqlite');
  const uploadRoot = options.uploadDir || path.join(PROJECT_ROOT, 'uploads');
  const audioDir = path.join(uploadRoot, 'audio');
  const evidenceDir = path.join(uploadRoot, 'evidence');

  fs.mkdirSync(audioDir, { recursive: true });
  fs.mkdirSync(evidenceDir, { recursive: true });

  const db = initDatabase(dbPath);
  const app = express();
  app.disable('x-powered-by');

  // Security headers & iOS Safari permissions policy
  app.use((req, res, next) => {
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'microphone=(self), geolocation=(self), camera=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self';"
    );
    if (isHttps) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Allow Android WebView virtual host origin while blocking untrusted cross-origin API requests
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    const host = req.headers.host;
    const isAndroidVirtualHost = origin === 'https://appassets.androidplatform.net';

    if (isAndroidVirtualHost) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
      res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        return res.status(204).end();
      }
      return next();
    }

    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (origin && host) {
      try {
        const originHost = new URL(origin).host;
        if (originHost !== host) {
          return res.status(403).json({ error: 'Cross-origin request blocked.' });
        }
      } catch {
        return res.status(403).json({ error: 'Invalid Origin header.' });
      }
    }
    next();
  });

  const storage = multer.diskStorage({
    destination: (_req, file, cb) => {
      cb(null, file.fieldname === 'audio' ? audioDir : evidenceDir);
    },
    filename: (_req, file, cb) => {
      const rawExt = path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 10);
      const fallbackExt = file.fieldname === 'audio' ? (file.mimetype?.includes('mp4') ? '.m4a' : '.webm') : '.bin';
      const ext = rawExt && ALLOWED_EXTENSIONS.has(rawExt) ? rawExt : fallbackExt;
      const prefix = file.fieldname === 'audio' ? 'sos_voice_' : 'evidence_';
      cb(null, `${prefix}${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`);
    }
  });

  const upload = multer({
    storage,
    limits: { fileSize: 10 * 1024 * 1024, fieldSize: 5 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (!isAllowedUpload(file)) {
        return cb(new Error('Unsupported or unsafe file type. Allowed: images, audio, PDF, DOC/DOCX.'));
      }
      cb(null, true);
    }
  });

  const authRateLimiter = createRateLimiter(30, 15 * 60 * 1000);

  function authenticate(req, res, next) {
    const cookies = parseCookies(req.headers.cookie);
    const headerToken = req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice(7).trim()
      : null;
    const token = cookies.protecther_session || headerToken;

    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const row = db
      .prepare(
        `SELECT u.* FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token = ? AND s.expires_at > datetime('now') AND u.is_active = 1`
      )
      .get(token);

    if (!row) {
      return res.status(401).json({ error: 'Invalid or expired session' });
    }

    req.user = sanitizeUser(row);
    req.sessionToken = token;
    next();
  }

  function requireRole(...roles) {
    return (req, res, next) => {
      if (!req.user || !roles.includes(req.user.role)) {
        return res.status(403).json({ error: 'Insufficient permissions for this action' });
      }
      next();
    };
  }

  function issueSessionCookie(req, res, userId) {
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', '+7 days'))`).run(
      token,
      userId
    );
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    const secureFlag = isHttps ? '; Secure' : '';
    res.setHeader(
      'Set-Cookie',
      `protecther_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${secureFlag}; Max-Age=${7 * 24 * 3600}`
    );
    return token;
  }

  // Authorized file download endpoint (prevents cross-user access to uploaded evidence/audio)
  app.get('/uploads/:kind/:filename', authenticate, (req, res) => {
    const { kind, filename } = req.params;
    if (!['audio', 'evidence'].includes(kind)) {
      return res.status(404).json({ error: 'File category not found' });
    }
    const safeName = path.basename(filename);
    const relPath = `/uploads/${kind}/${safeName}`;
    const absPath = path.resolve(kind === 'audio' ? audioDir : evidenceDir, safeName);

    if (!absPath.startsWith(path.resolve(uploadRoot)) || !fs.existsSync(absPath)) {
      return res.status(404).json({ error: 'File not found' });
    }

    if (!['police', 'admin'].includes(req.user.role)) {
      const ownsSos = db
        .prepare('SELECT id FROM sos_alerts WHERE user_id = ? AND (audio_path = ? OR evidence_path = ?)')
        .get(req.user.id, relPath, relPath);
      const ownsComplaint = db
        .prepare('SELECT id FROM complaints WHERE user_id = ? AND evidence_path = ?')
        .get(req.user.id, relPath);
      if (!ownsSos && !ownsComplaint) {
        return res.status(403).json({ error: 'Not authorized to access this uploaded file.' });
      }
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(absPath);
  });

  // Optional iOS local HTTPS certificate download for trusting LAN HTTPS in iOS Settings
  app.get('/api/ios-cert', (_req, res) => {
    const certPath = options.tlsCertPath || path.join(PROJECT_ROOT, 'data', 'tls', 'server.crt');
    if (!fs.existsSync(certPath)) {
      return res.status(404).json({ error: 'HTTPS certificate not initialized yet.' });
    }
    res.setHeader('Content-Type', 'application/x-x509-ca-cert');
    res.setHeader('Content-Disposition', 'attachment; filename="protecther-local.cer"');
    res.sendFile(path.resolve(certPath));
  });

  app.use(express.static(path.join(PROJECT_ROOT, 'public')));

  // Health check
  app.get('/api/health', (req, res) => {
    const ms = getMessagingStatus();
    res.json({
      ok: true,
      service: 'ProtectHer / She Protect',
      secure: Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https'),
      emailConfigured: ms.emailConfigured,
      smtpVerified: ms.smtpVerified,
      timestamp: new Date().toISOString()
    });
  });

  // Public overview stats for landing page
  app.get('/api/public/overview', (_req, res) => {
    const lawyers = db.prepare(`SELECT COUNT(*) AS count FROM users WHERE role = 'lawyer' AND is_active = 1`).get().count;
    const alerts = db.prepare(`SELECT COUNT(*) AS count FROM sos_alerts`).get().count;
    const complaints = db.prepare(`SELECT COUNT(*) AS count FROM complaints`).get().count;
    res.json({ lawyers, alerts, complaints, helplines: EMERGENCY_HELPLINES });
  });

  // --- Auth Routes ---
  app.post('/api/auth/register', authRateLimiter, (req, res) => {
    const { full_name, email, password, role = 'user', phone = '', address = '', specialization = '' } = req.body;

    if (!full_name?.trim() || !email?.trim() || !password) {
      return res.status(400).json({ error: 'Full name, email, and password are required.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    const allowedRoles = ['user', 'lawyer', 'police'];
    const safeRole = allowedRoles.includes(role) ? role : 'user';

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email.trim());
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const hash = bcrypt.hashSync(password, 10);
    const result = db
      .prepare(
        `INSERT INTO users (full_name, email, password_hash, role, phone, address, specialization)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        full_name.trim(),
        email.trim().toLowerCase(),
        hash,
        safeRole,
        phone.trim(),
        address.trim(),
        specialization.trim()
      );

    const user = sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(Number(result.lastInsertRowid)));
    const token = issueSessionCookie(req, res, user.id);
    res.status(201).json({ user, token });
  });

  app.post('/api/auth/login', authRateLimiter, (req, res) => {
    const { email, password, role } = req.body;
    if (!email?.trim() || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const userRow = db.prepare('SELECT * FROM users WHERE email = ?').get(email.trim());
    if (!userRow || !bcrypt.compareSync(password, userRow.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    if (!userRow.is_active) {
      return res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
    }
    if (role && userRow.role !== role) {
      return res.status(403).json({
        error: `This account is registered as "${userRow.role}", not "${role}". Please select the matching role.`
      });
    }

    const token = issueSessionCookie(req, res, userRow.id);
    res.json({ user: sanitizeUser(userRow), token });
  });

  app.post('/api/auth/logout', authenticate, (req, res) => {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(req.sessionToken);
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.setHeader(
      'Set-Cookie',
      `protecther_session=; Path=/; HttpOnly; SameSite=Lax${isHttps ? '; Secure' : ''}; Max-Age=0`
    );
    res.json({ ok: true });
  });

  app.get('/api/auth/me', authenticate, (req, res) => {
    const userId = req.user.id;
    const stats = {
      complaintsCount: db.prepare('SELECT COUNT(*) AS c FROM complaints WHERE user_id = ?').get(userId).c,
      contactsCount: db.prepare('SELECT COUNT(*) AS c FROM emergency_contacts WHERE user_id = ?').get(userId).c,
      requestsCount: db.prepare('SELECT COUNT(*) AS c FROM legal_requests WHERE user_id = ?').get(userId).c,
      pendingRequestsCount: db
        .prepare(`SELECT COUNT(*) AS c FROM legal_requests WHERE user_id = ? AND status = 'Pending'`)
        .get(userId).c,
      activeSos: db
        .prepare(`SELECT * FROM sos_alerts WHERE user_id = ? AND status = 'Active' ORDER BY id DESC LIMIT 1`)
        .get(userId) || null
    };
    res.json({ user: req.user, stats, messagingStatus: getMessagingStatus() });
  });

  app.get('/api/system/messaging-status', authenticate, async (req, res) => {
    const verify = req.query?.verify === '1' || req.query?.verify === 'true';
    const status = await verifyMessagingStatus({
      verifySmtp: verify,
      customTransporter: options.emailTransporter || null
    });
    res.json(status);
  });

  // --- Custom Voice Commands Routes ---
  app.get('/api/voice-commands', authenticate, (req, res) => {
    const level1 = req.user.level1_command || DEFAULT_LEVEL1_COMMAND;
    const level2 = req.user.level2_command || DEFAULT_LEVEL2_COMMAND;
    const validation = validateVoiceCommands(level1, level2);
    res.json({
      level1_command: level1,
      level2_command: level2,
      voice_keywords: req.user.voice_keywords || level1.toLowerCase(),
      defaults: {
        level1_command: DEFAULT_LEVEL1_COMMAND,
        level2_command: DEFAULT_LEVEL2_COMMAND
      },
      validation
    });
  });

  app.put('/api/voice-commands', authenticate, (req, res) => {
    const { level1_command, level2_command, acknowledge_single_word = false, restore_defaults = false } = req.body || {};
    const targetL1 = restore_defaults ? DEFAULT_LEVEL1_COMMAND : level1_command;
    const targetL2 = restore_defaults ? DEFAULT_LEVEL2_COMMAND : level2_command;

    const validation = validateVoiceCommands(targetL1, targetL2);
    if (!validation.valid) {
      return res.status(400).json({ error: validation.errors[0], validation });
    }
    if (validation.requiresSingleWordAck && !acknowledge_single_word && !restore_defaults) {
      return res.status(400).json({
        error: 'Single-word emergency commands carry false-trigger risk. Please acknowledge the warning after testing before saving.',
        requiresSingleWordAck: true,
        validation
      });
    }

    const keywordsLower = validation.normalizedLevel1.toLowerCase();
    db.prepare('UPDATE users SET level1_command = ?, level2_command = ?, voice_keywords = ? WHERE id = ?').run(
      validation.normalizedLevel1,
      validation.normalizedLevel2,
      keywordsLower,
      req.user.id
    );

    const updated = sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id));
    res.json({
      user: updated,
      level1_command: updated.level1_command,
      level2_command: updated.level2_command,
      validation
    });
  });

  // --- Profile Routes ---
  app.put('/api/profile', authenticate, (req, res) => {
    const { full_name, phone = '', address = '', voice_keywords } = req.body;
    if (!full_name?.trim()) {
      return res.status(400).json({ error: 'Full name cannot be empty.' });
    }

    const keywords =
      typeof voice_keywords === 'string' && voice_keywords.trim()
        ? voice_keywords
            .split(',')
            .map((k) => k.trim().toLowerCase())
            .filter(Boolean)
            .join(',')
        : req.user.voice_keywords;

    db.prepare('UPDATE users SET full_name = ?, phone = ?, address = ?, voice_keywords = ? WHERE id = ?').run(
      full_name.trim(),
      phone.trim(),
      address.trim(),
      keywords,
      req.user.id
    );

    const updated = sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id));
    res.json({ user: updated });
  });

  app.put('/api/profile/password', authenticate, (req, res) => {
    const { current_password, new_password } = req.body;
    if (!current_password || !new_password || String(new_password).length < 6) {
      return res.status(400).json({ error: 'Current password and a new password (min 6 chars) are required.' });
    }

    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!bcrypt.compareSync(current_password, row.password_hash)) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }

    const hash = bcrypt.hashSync(new_password, 10);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, req.user.id);
    res.json({ ok: true, message: 'Password updated successfully.' });
  });

  // --- Emergency Contacts ---
  app.get('/api/contacts', authenticate, (req, res) => {
    const contacts = db
      .prepare('SELECT * FROM emergency_contacts WHERE user_id = ? ORDER BY is_favourite DESC, id DESC')
      .all(req.user.id);
    res.json({ contacts });
  });

  app.post('/api/contacts', authenticate, (req, res) => {
    const { name, phone, email = '', relationship, is_favourite = false } = req.body;
    if (!name?.trim() || !phone?.trim() || !relationship?.trim()) {
      return res.status(400).json({ error: 'Name, phone number, and relationship are required.' });
    }

    const favFlag = is_favourite === true || is_favourite === 1 || is_favourite === '1' ? 1 : 0;
    const result = db
      .prepare('INSERT INTO emergency_contacts (user_id, name, phone, email, relationship, is_favourite) VALUES (?, ?, ?, ?, ?, ?)')
      .run(req.user.id, name.trim(), phone.trim(), email.trim(), relationship.trim(), favFlag);

    const contact = db.prepare('SELECT * FROM emergency_contacts WHERE id = ?').get(Number(result.lastInsertRowid));
    res.status(201).json({ contact });
  });

  app.patch('/api/contacts/:id/favourite', authenticate, (req, res) => {
    const contactId = Number(req.params.id);
    const existing = db
      .prepare('SELECT * FROM emergency_contacts WHERE id = ? AND user_id = ?')
      .get(contactId, req.user.id);
    if (!existing) {
      return res.status(404).json({ error: 'Emergency contact not found.' });
    }
    const nextFav =
      req.body?.is_favourite !== undefined ? (req.body.is_favourite ? 1 : 0) : existing.is_favourite ? 0 : 1;
    db.prepare('UPDATE emergency_contacts SET is_favourite = ? WHERE id = ? AND user_id = ?').run(
      nextFav,
      contactId,
      req.user.id
    );
    const contact = db.prepare('SELECT * FROM emergency_contacts WHERE id = ?').get(contactId);
    res.json({ contact });
  });

  app.delete('/api/contacts/:id', authenticate, (req, res) => {
    const resDel = db
      .prepare('DELETE FROM emergency_contacts WHERE id = ? AND user_id = ?')
      .run(Number(req.params.id), req.user.id);

    if (resDel.changes === 0) {
      return res.status(404).json({ error: 'Emergency contact not found.' });
    }
    res.json({ ok: true });
  });

  // --- Complaints ---
  app.get('/api/complaints', authenticate, (req, res) => {
    const complaints = db
      .prepare(
        `SELECT c.*, p.full_name AS assigned_police_name
         FROM complaints c
         LEFT JOIN users p ON p.id = c.assigned_police_id
         WHERE c.user_id = ?
         ORDER BY c.id DESC`
      )
      .all(req.user.id);
    res.json({ complaints });
  });

  app.post('/api/complaints', authenticate, upload.single('evidence'), (req, res) => {
    const { title, category, description, incident_at, latitude, longitude, location_text = '' } = req.body;
    if (!title?.trim() || !category?.trim() || !description?.trim() || !incident_at?.trim()) {
      return res.status(400).json({ error: 'Title, category, description, and incident date/time are required.' });
    }

    const policeOfficer = db.prepare(`SELECT id FROM users WHERE role = 'police' AND is_active = 1 LIMIT 1`).get();
    const evidencePath = req.file ? `/uploads/evidence/${req.file.filename}` : '';
    const lat = parseCoordinate(latitude);
    const lng = parseCoordinate(longitude);

    const result = db
      .prepare(
        `INSERT INTO complaints (
          user_id, title, category, description, incident_at,
          latitude, longitude, location_text, evidence_path, assigned_police_id, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        req.user.id,
        title.trim(),
        category.trim(),
        description.trim(),
        incident_at.trim(),
        lat,
        lng,
        location_text.trim() || (lat !== null && lng !== null ? `${lat.toFixed(5)}, ${lng.toFixed(5)}` : 'Manual Entry'),
        evidencePath,
        policeOfficer ? policeOfficer.id : null,
        policeOfficer ? 'Assigned' : 'Pending'
      );

    const complaint = db
      .prepare(
        `SELECT c.*, p.full_name AS assigned_police_name
         FROM complaints c
         LEFT JOIN users p ON p.id = c.assigned_police_id
         WHERE c.id = ?`
      )
      .get(Number(result.lastInsertRowid));

    res.status(201).json({ complaint });
  });

  // --- Legal Assistance Center ---
  app.get('/api/lawyers', authenticate, (_req, res) => {
    const lawyers = db
      .prepare(
        `SELECT id, full_name, email, phone, specialization, experience_years, rating, location_city
         FROM users WHERE role = 'lawyer' AND is_active = 1 ORDER BY rating DESC`
      )
      .all();
    res.json({ lawyers });
  });

  app.get('/api/legal/guide', authenticate, (_req, res) => {
    res.json({ rights: LEGAL_RIGHTS_GUIDE, helplines: EMERGENCY_HELPLINES });
  });

  app.get('/api/geocode/reverse', authenticate, async (req, res) => {
    const lat = parseCoordinate(req.query.lat);
    const lng = parseCoordinate(req.query.lng);
    if (lat === null || lng === null || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return res.status(400).json({ error: 'Valid latitude and longitude are required.' });
    }
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1`;
      const geoRes = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ProtectHer/1.0'
        },
        signal: AbortSignal.timeout(2500)
      });
      if (!geoRes.ok) {
        return res.json({ address: null });
      }
      const data = await geoRes.json();
      const addr = data?.address || {};
      const parts = [
        addr.road || addr.pedestrian || addr.neighbourhood || addr.suburb,
        addr.city || addr.town || addr.village || addr.county,
        addr.state
      ].filter(Boolean);
      const formatted = parts.length ? parts.join(', ') : data?.display_name || null;
      return res.json({ address: formatted });
    } catch {
      return res.json({ address: null });
    }
  });

  app.get('/api/legal-requests', authenticate, (req, res) => {
    const requests = db
      .prepare(
        `SELECT lr.*, l.full_name AS lawyer_name, l.specialization AS lawyer_specialization
         FROM legal_requests lr
         JOIN users l ON l.id = lr.lawyer_id
         WHERE lr.user_id = ?
         ORDER BY lr.id DESC`
      )
      .all(req.user.id);
    res.json({ requests });
  });

  app.post('/api/legal-requests', authenticate, (req, res) => {
    const { lawyer_id, complaint_id = null, notes = '' } = req.body;
    const lawyer = db.prepare(`SELECT id FROM users WHERE id = ? AND role = 'lawyer'`).get(Number(lawyer_id));
    if (!lawyer) {
      return res.status(404).json({ error: 'Selected lawyer not found.' });
    }

    const result = db
      .prepare('INSERT INTO legal_requests (user_id, lawyer_id, complaint_id, notes) VALUES (?, ?, ?, ?)')
      .run(req.user.id, lawyer.id, complaint_id ? Number(complaint_id) : null, notes.trim());

    const created = db
      .prepare(
        `SELECT lr.*, l.full_name AS lawyer_name, l.specialization AS lawyer_specialization
         FROM legal_requests lr
         JOIN users l ON l.id = lr.lawyer_id
         WHERE lr.id = ?`
      )
      .get(Number(result.lastInsertRowid));

    res.status(201).json({ request: created });
  });

  // --- SOS & Voice-Activated Emergency System ---
  app.get('/api/sos', authenticate, (req, res) => {
    const alerts = db
      .prepare('SELECT * FROM sos_alerts WHERE user_id = ? ORDER BY id DESC LIMIT 20')
      .all(req.user.id);

    const getLogs = db.prepare('SELECT * FROM notification_logs WHERE sos_id = ? ORDER BY id ASC');
    const getTrail = db.prepare('SELECT * FROM location_history WHERE sos_id = ? ORDER BY id ASC');

    const enriched = alerts.map((a) => ({
      ...a,
      notifications: getLogs.all(a.id),
      trail: getTrail.all(a.id)
    }));

    res.json({ alerts: enriched });
  });

  app.post(
    '/api/sos',
    authenticate,
    upload.single('evidence'),
    async (req, res) => {
      const {
        description = '',
        latitude,
        longitude,
        trigger_type = 'manual',
        trigger_phrase = '',
        voice_command = '',
        emergency_level
      } = req.body;

      const { lat, lng } = parseCoordinatePair(latitude, longitude);
      const mapLink = lat !== null && lng !== null ? `https://www.google.com/maps?q=${lat},${lng}` : '';

      // Voice recordings / audio attachments are intentionally disabled for SOS alerts
      const evidenceFile = req.file;
      const audioPath = '';
      const evidencePath = evidenceFile ? `/uploads/evidence/${evidenceFile.filename}` : '';
      const safeTrigger = trigger_type === 'voice' ? 'voice' : 'manual';

      const rawCommand = String(voice_command || trigger_phrase || '').trim();
      let level = Number(emergency_level) === 2 ? 2 : 1;
      let emergencyType = safeTrigger === 'voice' ? 'Normal Emergency' : 'Manual SOS';
      let normalizedCommand = rawCommand;

      if (safeTrigger === 'voice') {
        if (!rawCommand) {
          return res.status(400).json({ error: 'Voice emergency command is required.' });
        }
        const classified = classifyVoiceCommand(rawCommand, {
          level1Command: req.user.level1_command || DEFAULT_LEVEL1_COMMAND,
          level2Command: req.user.level2_command || DEFAULT_LEVEL2_COMMAND,
          customKeywords: req.user.voice_keywords
        });
        if (!classified.matched) {
          return res.status(400).json({ error: 'Unrecognized voice emergency command.' });
        }
        // Level 2 always overrides Level 1
        level = Math.max(level, classified.level);
        emergencyType = level === 2 ? 'High-Risk Emergency' : classified.emergencyType;
        normalizedCommand = level === 2 ? (req.user.level2_command || DEFAULT_LEVEL2_COMMAND) : classified.command;
      } else if (level === 2) {
        emergencyType = 'High-Risk Emergency';
      }

      // Duplicate prevention: ignore repeated voice trigger at same or lower level within 15 seconds
      if (safeTrigger === 'voice') {
        const recentSameOrHigher = db
          .prepare(
            `SELECT * FROM sos_alerts
             WHERE user_id = ?
               AND status = 'Active'
               AND emergency_level >= ?
               AND created_at >= datetime('now', '-15 seconds')
             ORDER BY id DESC LIMIT 1`
          )
          .get(req.user.id, level);

        if (recentSameOrHigher) {
          return res.status(409).json({
            error: `Duplicate emergency alert prevented. Level ${recentSameOrHigher.emergency_level} alert #${recentSameOrHigher.id} is already active.`,
            duplicate: true,
            alert: recentSameOrHigher
          });
        }
      }

      // Escalate existing active Level 1 SOS to Level 2 without creating duplicate SOS records
      if (level === 2) {
        const activeLevel1 = db
          .prepare(
            `SELECT * FROM sos_alerts
             WHERE user_id = ? AND status = 'Active' AND emergency_level = 1
             ORDER BY id DESC LIMIT 1`
          )
          .get(req.user.id);

        if (activeLevel1) {
          const nextLat = lat !== null ? lat : activeLevel1.latitude;
          const nextLng = lng !== null ? lng : activeLevel1.longitude;
          const nextMap =
            nextLat !== null && nextLng !== null ? `https://www.google.com/maps?q=${nextLat},${nextLng}` : activeLevel1.map_link || '';
          const escDesc = description.trim() || activeLevel1.description || 'Escalated to Level 2 Police Emergency';

          db.prepare(
            `UPDATE sos_alerts
             SET emergency_level = 2,
                 emergency_type = 'High-Risk Emergency',
                 voice_command = ?,
                 trigger_phrase = ?,
                 description = ?,
                 latitude = ?,
                 longitude = ?,
                 map_link = ?,
                 police_assistance_status = 'Initiated (Call 112 Recommended)'
             WHERE id = ?`
          ).run(
            normalizedCommand || activeLevel1.voice_command,
            trigger_phrase.trim() || normalizedCommand || activeLevel1.trigger_phrase,
            escDesc,
            nextLat,
            nextLng,
            nextMap,
            activeLevel1.id
          );

          if (lat !== null && lng !== null) {
            db.prepare('INSERT INTO location_history (sos_id, user_id, latitude, longitude) VALUES (?, ?, ?, ?)').run(
              activeLevel1.id,
              req.user.id,
              lat,
              lng
            );
          }

          const updatedAlert = db.prepare('SELECT * FROM sos_alerts WHERE id = ?').get(activeLevel1.id);
          const contacts = db
            .prepare('SELECT * FROM emergency_contacts WHERE user_id = ? ORDER BY is_favourite DESC, id ASC')
            .all(req.user.id);
          const { notifications, emailSummary, smsSummary, smsText, policeDispatchConfirmed } =
            await dispatchSosNotifications({
              db,
              user: req.user,
              alert: updatedAlert,
              contacts,
              customTransporter: options.emailTransporter,
              customSmsSender: options.smsSender,
              isEscalation: true
            });
          const finalAlert = db.prepare('SELECT * FROM sos_alerts WHERE id = ?').get(activeLevel1.id);
          return res.status(200).json({
            alert: finalAlert,
            notifications,
            emailSummary,
            smsSummary,
            smsText,
            policeDispatchConfirmed,
            escalated: true
          });
        }
      }

      const alertDatetime = new Date().toISOString();
      const result = db
        .prepare(
          `INSERT INTO sos_alerts (
            user_id, description, latitude, longitude, map_link,
            audio_path, evidence_path, trigger_type, trigger_phrase,
            emergency_level, emergency_type, voice_command, alert_datetime,
            notification_status, police_assistance_status, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, 'Active')`
        )
        .run(
          req.user.id,
          description.trim(),
          lat,
          lng,
          mapLink,
          audioPath,
          evidencePath,
          safeTrigger,
          trigger_phrase.trim() || normalizedCommand,
          level,
          emergencyType,
          normalizedCommand,
          alertDatetime,
          level === 2 ? 'Initiated (Call 112 Recommended)' : 'Not Required'
        );

      const alertId = Number(result.lastInsertRowid);
      if (lat !== null && lng !== null) {
        db.prepare('INSERT INTO location_history (sos_id, user_id, latitude, longitude) VALUES (?, ?, ?, ?)').run(
          alertId,
          req.user.id,
          lat,
          lng
        );
      }

      const initialAlert = db.prepare('SELECT * FROM sos_alerts WHERE id = ?').get(alertId);
      const contacts = db
        .prepare('SELECT * FROM emergency_contacts WHERE user_id = ? ORDER BY is_favourite DESC, id ASC')
        .all(req.user.id);
      const { notifications, emailSummary, smsSummary, smsText, policeDispatchConfirmed } = await dispatchSosNotifications({
        db,
        user: req.user,
        alert: initialAlert,
        contacts,
        customTransporter: options.emailTransporter,
        customSmsSender: options.smsSender
      });

      const alert = db.prepare('SELECT * FROM sos_alerts WHERE id = ?').get(alertId);
      res.status(201).json({ alert, notifications, emailSummary, smsSummary, smsText, policeDispatchConfirmed });
    }
  );

  app.post('/api/sos/:id/location', authenticate, (req, res) => {
    const sosId = Number(req.params.id);
    const { lat, lng } = parseCoordinatePair(req.body.latitude, req.body.longitude);

    if (lat === null || lng === null) {
      return res.status(400).json({ error: 'Valid latitude and longitude are required.' });
    }

    const alert = db.prepare('SELECT * FROM sos_alerts WHERE id = ? AND user_id = ?').get(sosId, req.user.id);
    if (!alert) {
      return res.status(404).json({ error: 'SOS alert not found.' });
    }
    if (alert.status !== 'Active') {
      return res.status(400).json({ error: 'SOS alert is already resolved.' });
    }

    const mapLink = `https://www.google.com/maps?q=${lat},${lng}`;
    db.prepare('UPDATE sos_alerts SET latitude = ?, longitude = ?, map_link = ? WHERE id = ?').run(
      lat,
      lng,
      mapLink,
      sosId
    );
    db.prepare('INSERT INTO location_history (sos_id, user_id, latitude, longitude) VALUES (?, ?, ?, ?)').run(
      sosId,
      req.user.id,
      lat,
      lng
    );

    const updated = db.prepare('SELECT * FROM sos_alerts WHERE id = ?').get(sosId);
    const trail = db.prepare('SELECT * FROM location_history WHERE sos_id = ? ORDER BY id ASC').all(sosId);
    res.json({ alert: updated, trail });
  });

  app.post('/api/sos/:id/escalate', authenticate, async (req, res) => {
    const sosId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM sos_alerts WHERE id = ? AND user_id = ?').get(sosId, req.user.id);
    if (!existing) {
      return res.status(404).json({ error: 'SOS alert not found.' });
    }
    if (existing.status !== 'Active') {
      return res.status(400).json({ error: 'Cannot escalate a resolved SOS alert.' });
    }
    if (Number(existing.emergency_level) === 2) {
      return res.status(200).json({ alert: existing, escalated: false, alreadyLevel2: true });
    }

    const { lat, lng } = parseCoordinatePair(req.body?.latitude, req.body?.longitude);
    const nextLat = lat !== null ? lat : existing.latitude;
    const nextLng = lng !== null ? lng : existing.longitude;
    const nextMap =
      nextLat !== null && nextLng !== null ? `https://www.google.com/maps?q=${nextLat},${nextLng}` : existing.map_link || '';
    const cmd = String(req.body?.voice_command || req.user.level2_command || DEFAULT_LEVEL2_COMMAND).trim().slice(0, 80);

    db.prepare(
      `UPDATE sos_alerts
       SET emergency_level = 2,
           emergency_type = 'High-Risk Emergency',
           voice_command = ?,
           latitude = ?,
           longitude = ?,
           map_link = ?,
           police_assistance_status = 'Initiated (Call 112 Recommended)'
       WHERE id = ?`
    ).run(cmd, nextLat, nextLng, nextMap, sosId);

    if (lat !== null && lng !== null) {
      db.prepare('INSERT INTO location_history (sos_id, user_id, latitude, longitude) VALUES (?, ?, ?, ?)').run(
        sosId,
        req.user.id,
        lat,
        lng
      );
    }

    const updatedAlert = db.prepare('SELECT * FROM sos_alerts WHERE id = ?').get(sosId);
    const contacts = db
      .prepare('SELECT * FROM emergency_contacts WHERE user_id = ? ORDER BY is_favourite DESC, id ASC')
      .all(req.user.id);
    const { notifications, emailSummary, smsSummary, smsText, policeDispatchConfirmed } =
      await dispatchSosNotifications({
        db,
        user: req.user,
        alert: updatedAlert,
        contacts,
        customTransporter: options.emailTransporter,
        customSmsSender: options.smsSender,
        isEscalation: true
      });
    const finalAlert = db.prepare('SELECT * FROM sos_alerts WHERE id = ?').get(sosId);
    res.json({ alert: finalAlert, notifications, emailSummary, smsSummary, smsText, policeDispatchConfirmed, escalated: true });
  });

  app.post('/api/sos/:id/resolve', authenticate, (req, res) => {
    const sosId = Number(req.params.id);
    const alert = db.prepare('SELECT * FROM sos_alerts WHERE id = ?').get(sosId);
    if (!alert) {
      return res.status(404).json({ error: 'SOS alert not found.' });
    }
    if (alert.user_id !== req.user.id && !['police', 'admin'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Not authorized to resolve this alert.' });
    }

    db.prepare(`UPDATE sos_alerts SET status = 'Resolved', resolved_at = datetime('now') WHERE id = ?`).run(sosId);
    const updated = db.prepare('SELECT * FROM sos_alerts WHERE id = ?').get(sosId);
    res.json({ alert: updated });
  });

  // --- Police Portal Routes ---
  app.get('/api/police/overview', authenticate, requireRole('police', 'admin'), (_req, res) => {
    const sosAlerts = db
      .prepare(
        `SELECT s.*, u.full_name AS user_name, u.phone AS user_phone, u.email AS user_email
         FROM sos_alerts s
         JOIN users u ON u.id = s.user_id
         ORDER BY CASE WHEN s.status = 'Active' THEN 0 ELSE 1 END, s.emergency_level DESC, s.id DESC`
      )
      .all();

    const complaints = db
      .prepare(
        `SELECT c.*, u.full_name AS user_name, u.phone AS user_phone
         FROM complaints c
         JOIN users u ON u.id = c.user_id
         ORDER BY c.id DESC`
      )
      .all();

    res.json({ sosAlerts, complaints });
  });

  app.patch('/api/police/complaints/:id', authenticate, requireRole('police', 'admin'), (req, res) => {
    const { status, police_notes = '' } = req.body;
    const allowed = ['Pending', 'Assigned', 'In Review', 'Resolved'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: 'Invalid complaint status.' });
    }

    const result = db
      .prepare('UPDATE complaints SET status = ?, police_notes = ?, assigned_police_id = ? WHERE id = ?')
      .run(status, police_notes.trim(), req.user.id, Number(req.params.id));

    if (result.changes === 0) {
      return res.status(404).json({ error: 'Complaint not found.' });
    }

    const updated = db.prepare('SELECT * FROM complaints WHERE id = ?').get(Number(req.params.id));
    res.json({ complaint: updated });
  });

  // --- Lawyer Portal Routes ---
  app.get('/api/lawyer/requests', authenticate, requireRole('lawyer', 'admin'), (req, res) => {
    const query =
      req.user.role === 'admin'
        ? `SELECT lr.*, u.full_name AS client_name, u.phone AS client_phone, u.email AS client_email,
                  l.full_name AS lawyer_name
           FROM legal_requests lr
           JOIN users u ON u.id = lr.user_id
           JOIN users l ON l.id = lr.lawyer_id
           ORDER BY lr.id DESC`
        : `SELECT lr.*, u.full_name AS client_name, u.phone AS client_phone, u.email AS client_email
           FROM legal_requests lr
           JOIN users u ON u.id = lr.user_id
           WHERE lr.lawyer_id = ?
           ORDER BY lr.id DESC`;

    const requests = req.user.role === 'admin' ? db.prepare(query).all() : db.prepare(query).all(req.user.id);
    res.json({ requests });
  });

  app.patch('/api/lawyer/requests/:id', authenticate, requireRole('lawyer', 'admin'), (req, res) => {
    const { status, lawyer_response = '' } = req.body;
    if (!['Accepted', 'Rejected', 'Pending'].includes(status)) {
      return res.status(400).json({ error: 'Invalid request status.' });
    }

    const existing = db.prepare('SELECT * FROM legal_requests WHERE id = ?').get(Number(req.params.id));
    if (!existing) {
      return res.status(404).json({ error: 'Legal request not found.' });
    }
    if (req.user.role !== 'admin' && existing.lawyer_id !== req.user.id) {
      return res.status(403).json({ error: 'You can only update your own assigned requests.' });
    }

    db.prepare('UPDATE legal_requests SET status = ?, lawyer_response = ? WHERE id = ?').run(
      status,
      lawyer_response.trim(),
      existing.id
    );

    const updated = db.prepare('SELECT * FROM legal_requests WHERE id = ?').get(existing.id);
    res.json({ request: updated });
  });

  // --- Admin Portal Routes ---
  app.get('/api/admin/overview', authenticate, requireRole('admin'), (_req, res) => {
    const users = db
      .prepare(
        `SELECT id, full_name, email, role, phone, specialization, location_city, is_active, created_at
         FROM users ORDER BY id DESC`
      )
      .all();
    const notifications = db.prepare('SELECT * FROM notification_logs ORDER BY id DESC LIMIT 50').all();
    const sosAlerts = db
      .prepare(
        `SELECT s.*, u.full_name AS user_name
         FROM sos_alerts s JOIN users u ON u.id = s.user_id
         ORDER BY s.id DESC`
      )
      .all();
    const complaints = db
      .prepare(
        `SELECT c.*, u.full_name AS user_name
         FROM complaints c JOIN users u ON u.id = c.user_id
         ORDER BY c.id DESC`
      )
      .all();

    res.json({ users, notifications, sosAlerts, complaints });
  });

  app.patch('/api/admin/users/:id/toggle', authenticate, requireRole('admin'), (req, res) => {
    const targetId = Number(req.params.id);
    if (targetId === req.user.id) {
      return res.status(400).json({ error: 'Cannot deactivate your own admin account.' });
    }
    const target = db.prepare('SELECT id, is_active FROM users WHERE id = ?').get(targetId);
    if (!target) {
      return res.status(404).json({ error: 'User not found.' });
    }
    const nextState = target.is_active ? 0 : 1;
    db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(nextState, targetId);
    res.json({ id: targetId, is_active: nextState });
  });

  // Error middleware (handles multer & validation errors cleanly)
  app.use((err, _req, res, _next) => {
    if (err instanceof multer.MulterError) {
      return res.status(400).json({ error: `File upload error: ${err.message}` });
    }
    if (err.message?.includes('Unsupported or unsafe file type')) {
      return res.status(400).json({ error: err.message });
    }
    res.status(500).json({ error: err.message || 'Internal server error' });
  });

  return { app, db };
}
