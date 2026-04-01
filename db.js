const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, 'data', 'voting.db');
const db = new Database(dbPath);

// Enable WAL mode for better concurrent read performance
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Initialize tables
db.exec(`
  CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    admin_id INTEGER NOT NULL REFERENCES admins(id),
    name TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    ended_at DATETIME
  );

  CREATE TABLE IF NOT EXISTS polls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL REFERENCES sessions(id),
    question TEXT NOT NULL,
    options TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    started_at DATETIME,
    ended_at DATETIME,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS votes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    poll_id INTEGER NOT NULL REFERENCES polls(id),
    username TEXT NOT NULL,
    selected TEXT NOT NULL,
    cast_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(poll_id, username)
  );

  CREATE TABLE IF NOT EXISTS participants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL REFERENCES sessions(id),
    username TEXT NOT NULL,
    joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(session_id, username)
  );
`);

// Prepared statements for performance
const stmts = {
  // Admin
  createAdmin: db.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)'),
  getAdminByUsername: db.prepare('SELECT * FROM admins WHERE username = ?'),
  getAdminById: db.prepare('SELECT id, username, created_at FROM admins WHERE id = ?'),

  // Sessions
  createSession: db.prepare('INSERT INTO sessions (code, admin_id, name) VALUES (?, ?, ?)'),
  getSession: db.prepare('SELECT * FROM sessions WHERE code = ?'),
  getSessionById: db.prepare('SELECT * FROM sessions WHERE id = ?'),
  getSessionsByAdmin: db.prepare('SELECT * FROM sessions WHERE admin_id = ? ORDER BY created_at DESC'),
  endSession: db.prepare('UPDATE sessions SET ended_at = CURRENT_TIMESTAMP WHERE id = ?'),

  // Polls
  createPoll: db.prepare('INSERT INTO polls (session_id, question, options, sort_order) VALUES (?, ?, ?, ?)'),
  getPollsBySession: db.prepare('SELECT * FROM polls WHERE session_id = ? ORDER BY sort_order ASC'),
  getPollById: db.prepare('SELECT * FROM polls WHERE id = ?'),
  startPoll: db.prepare("UPDATE polls SET status = 'active', started_at = CURRENT_TIMESTAMP WHERE id = ?"),
  endPoll: db.prepare("UPDATE polls SET status = 'ended', ended_at = CURRENT_TIMESTAMP WHERE id = ?"),

  // Votes
  castVote: db.prepare('INSERT OR IGNORE INTO votes (poll_id, username, selected) VALUES (?, ?, ?)'),
  getVotesByPoll: db.prepare('SELECT * FROM votes WHERE poll_id = ?'),
  getVoteTallies: db.prepare('SELECT selected, COUNT(*) as count FROM votes WHERE poll_id = ? GROUP BY selected'),
  hasUserVoted: db.prepare('SELECT 1 FROM votes WHERE poll_id = ? AND username = ?'),

  // Participants
  addParticipant: db.prepare('INSERT OR IGNORE INTO participants (session_id, username) VALUES (?, ?)'),
  getParticipants: db.prepare('SELECT * FROM participants WHERE session_id = ? ORDER BY joined_at ASC'),
  getParticipantCount: db.prepare('SELECT COUNT(*) as count FROM participants WHERE session_id = ?'),
};

// Helper to generate a random session code
function generateCode(length = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no ambiguous chars
  let code = '';
  for (let i = 0; i < length; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

// Generate a unique session code
function generateUniqueCode() {
  let code;
  let attempts = 0;
  do {
    code = generateCode();
    attempts++;
  } while (stmts.getSession.get(code) && attempts < 100);
  return code;
}

module.exports = { db, stmts, generateUniqueCode };
