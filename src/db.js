import { DatabaseSync } from 'node:sqlite';
import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Initialize and return a SQLite database connection with schema and seed data.
 * @param {string} dbPath - File path for SQLite database or ':memory:' for tests.
 * @returns {DatabaseSync}
 */
export function initDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'police', 'lawyer', 'admin')),
      phone TEXT DEFAULT '',
      address TEXT DEFAULT '',
      specialization TEXT DEFAULT '',
      experience_years INTEGER DEFAULT 0,
      rating REAL DEFAULT 4.5,
      location_city TEXT DEFAULT 'Mysuru',
      voice_keywords TEXT DEFAULT 'help me,save me,sos,protect me,bachao',
      level1_command TEXT DEFAULT 'HELP ME',
      level2_command TEXT DEFAULT 'HELP ME POLICE',
      is_active INTEGER DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS emergency_contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT DEFAULT '',
      relationship TEXT NOT NULL,
      is_favourite INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS complaints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      incident_at TEXT NOT NULL,
      latitude REAL,
      longitude REAL,
      location_text TEXT DEFAULT '',
      evidence_path TEXT DEFAULT '',
      assigned_police_id INTEGER,
      status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'Assigned', 'In Review', 'Resolved')),
      police_notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (assigned_police_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS legal_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      lawyer_id INTEGER NOT NULL,
      complaint_id INTEGER,
      notes TEXT DEFAULT '',
      lawyer_response TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'Accepted', 'Rejected')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (lawyer_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (complaint_id) REFERENCES complaints(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS sos_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      description TEXT DEFAULT '',
      latitude REAL,
      longitude REAL,
      map_link TEXT DEFAULT '',
      audio_path TEXT DEFAULT '',
      evidence_path TEXT DEFAULT '',
      trigger_type TEXT NOT NULL DEFAULT 'manual' CHECK(trigger_type IN ('manual', 'voice')),
      trigger_phrase TEXT DEFAULT '',
      emergency_level INTEGER NOT NULL DEFAULT 1 CHECK(emergency_level IN (1, 2)),
      emergency_type TEXT NOT NULL DEFAULT 'Normal Emergency',
      voice_command TEXT DEFAULT '',
      alert_datetime TEXT DEFAULT '',
      notification_status TEXT NOT NULL DEFAULT 'Pending',
      police_assistance_status TEXT NOT NULL DEFAULT 'Not Required',
      status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN ('Active', 'Resolved')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      resolved_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS location_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sos_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      recorded_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (sos_id) REFERENCES sos_alerts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notification_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sos_id INTEGER NOT NULL,
      recipient_name TEXT NOT NULL,
      recipient_email TEXT DEFAULT '',
      recipient_phone TEXT DEFAULT '',
      channel TEXT NOT NULL,
      subject TEXT NOT NULL,
      message_body TEXT NOT NULL,
      delivery_status TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (sos_id) REFERENCES sos_alerts(id) ON DELETE CASCADE
    );
  `);

  ensureSchemaMigrations(db);
  seedInitialData(db);
  return db;
}

/**
 * Safely add new columns to existing databases without deleting user data.
 * @param {DatabaseSync} db
 */
function ensureSchemaMigrations(db) {
  const addColumnIfMissing = (table, column, definition) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };

  addColumnIfMissing('users', 'level1_command', "TEXT DEFAULT 'HELP ME'");
  addColumnIfMissing('users', 'level2_command', "TEXT DEFAULT 'HELP ME POLICE'");
  addColumnIfMissing('emergency_contacts', 'is_favourite', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('sos_alerts', 'emergency_level', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('sos_alerts', 'emergency_type', "TEXT NOT NULL DEFAULT 'Normal Emergency'");
  addColumnIfMissing('sos_alerts', 'voice_command', "TEXT DEFAULT ''");
  addColumnIfMissing('sos_alerts', 'alert_datetime', "TEXT DEFAULT ''");
  addColumnIfMissing('sos_alerts', 'notification_status', "TEXT NOT NULL DEFAULT 'Pending'");
  addColumnIfMissing('sos_alerts', 'police_assistance_status', "TEXT NOT NULL DEFAULT 'Not Required'");
}

/**
 * Populate default accounts, lawyers, contacts, and sample records when database is empty.
 * @param {DatabaseSync} db
 */
function seedInitialData(db) {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  if (countRow.count > 0) return;

  const defaultPass = bcrypt.hashSync('Password@123', 10);

  const insertUser = db.prepare(`
    INSERT INTO users (
      full_name, email, password_hash, role, phone, address,
      specialization, experience_years, rating, location_city
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const userRes = insertUser.run(
    'Ananya Sharma',
    'user@protecther.local',
    defaultPass,
    'user',
    '+91 9876543210',
    'Agrahara, Fort Mohalla, Mysuru, Karnataka',
    '',
    0,
    5.0,
    'Mysuru'
  );
  const userId = Number(userRes.lastInsertRowid);

  const policeRes = insertUser.run(
    'Inspector Kavitha Rao',
    'police@protecther.local',
    defaultPass,
    'police',
    '+91 9845011100',
    'Devaraja Police Station, Mysuru',
    'Women Safety Cell',
    10,
    4.9,
    'Mysuru'
  );
  const policeId = Number(policeRes.lastInsertRowid);

  const lawyer1Res = insertUser.run(
    'Advocate Rajesh Kumar',
    'lawyer@protecther.local',
    defaultPass,
    'lawyer',
    '+91 9845122201',
    'City Court Complex, Mysuru',
    'Domestic Violence & Family Law',
    12,
    4.8,
    'City Court Complex, Mysuru'
  );
  const lawyer1Id = Number(lawyer1Res.lastInsertRowid);

  const lawyer2Res = insertUser.run(
    'Advocate Priya Sharma',
    'priya.lawyer@protecther.local',
    defaultPass,
    'lawyer',
    '+91 9845122202',
    'High Court Legal Cell, Mysuru',
    'Women Rights & Criminal Law',
    8,
    4.5,
    'High Court Area'
  );
  const lawyer2Id = Number(lawyer2Res.lastInsertRowid);

  insertUser.run(
    'Advocate Sampath',
    'sampath.lawyer@protecther.local',
    defaultPass,
    'lawyer',
    '+91 9845122203',
    'District Legal Services, Mysuru',
    'Women Rights & Criminal Law',
    7,
    4.0,
    'Mysuru'
  );

  insertUser.run(
    'System Administrator',
    'admin@protecther.local',
    defaultPass,
    'admin',
    '+91 9845099900',
    'ProtectHer Command Center, Mysuru',
    'Platform Operations',
    5,
    5.0,
    'Mysuru'
  );

  const insertContact = db.prepare(`
    INSERT INTO emergency_contacts (user_id, name, phone, email, relationship, is_favourite)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insertContact.run(userId, 'Siddaraju M', '+91 9159383481', 'siddaraju@example.com', 'Brother', 1);
  insertContact.run(userId, 'Niveditha R', '+91 9731108566', 'niveditha@example.com', 'Sister', 1);
  insertContact.run(userId, 'Pavan B Y', '+91 8867037447', 'pavan@example.com', 'Friend', 0);

  const insertComplaint = db.prepare(`
    INSERT INTO complaints (
      user_id, title, category, description, incident_at,
      latitude, longitude, location_text, assigned_police_id, status, police_notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertComplaint.run(
    userId,
    'Evening Commute Harassment Near Bus Stand',
    'Public Harassment',
    'Reported repeated stalking near the city bus terminal during evening hours.',
    '2026-04-12 19:30',
    12.3051,
    76.6552,
    'Mysuru City Bus Stand, Mysuru',
    policeId,
    'In Review',
    'Assigned to patrol unit for CCTV verification.'
  );
  insertComplaint.run(
    userId,
    'Threatening Messages from Unknown Number',
    'Cyber Harassment',
    'Receiving intimidating calls and messages over the past two days.',
    '2026-04-13 10:15',
    12.2995,
    76.6568,
    'Fort Mohalla, Mysuru',
    policeId,
    'Pending',
    ''
  );

  const insertLegalReq = db.prepare(`
    INSERT INTO legal_requests (user_id, lawyer_id, notes, status)
    VALUES (?, ?, ?, ?)
  `);
  insertLegalReq.run(userId, lawyer1Id, 'Need guidance on filing a Zero FIR and restraining order.', 'Pending');
  insertLegalReq.run(userId, lawyer2Id, 'Requesting consultation for cyber harassment complaint.', 'Pending');
}
