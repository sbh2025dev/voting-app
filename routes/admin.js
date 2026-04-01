const express = require('express');
const bcrypt = require('bcrypt');
const router = express.Router();
const { stmts, generateUniqueCode } = require('../db');
const { requireAdmin } = require('../auth');

// Register
router.post('/register', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }
  if (password.length < 4) {
    return res.status(400).json({ error: 'Password must be at least 4 characters' });
  }
  try {
    const existing = stmts.getAdminByUsername.get(username);
    if (existing) {
      return res.status(409).json({ error: 'Username already taken' });
    }
    const hash = await bcrypt.hash(password, 10);
    const result = stmts.createAdmin.run(username, hash);
    req.session.adminId = result.lastInsertRowid;
    res.json({ success: true, username });
  } catch (err) {
    res.status(500).json({ error: 'Registration failed' });
  }
});

// Login
router.post('/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }
  try {
    const admin = stmts.getAdminByUsername.get(username);
    if (!admin) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const match = await bcrypt.compare(password, admin.password_hash);
    if (!match) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    req.session.adminId = admin.id;
    res.json({ success: true, username: admin.username });
  } catch (err) {
    res.status(500).json({ error: 'Login failed' });
  }
});

// Logout
router.post('/logout', (req, res) => {
  req.session.destroy();
  res.json({ success: true });
});

// Check auth status
router.get('/me', requireAdmin, (req, res) => {
  const admin = stmts.getAdminById.get(req.session.adminId);
  if (!admin) return res.status(401).json({ error: 'Not found' });
  res.json({ username: admin.username, id: admin.id });
});

// Create a new voting session
router.post('/sessions', requireAdmin, (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: 'Session name required' });

  const code = generateUniqueCode();
  const result = stmts.createSession.run(code, req.session.adminId, name);
  const session = stmts.getSessionById.get(result.lastInsertRowid);
  res.json(session);
});

// Get all sessions for this admin
router.get('/sessions', requireAdmin, (req, res) => {
  const sessions = stmts.getSessionsByAdmin.all(req.session.adminId);
  // Attach poll count and participant count to each session
  const enriched = sessions.map(s => {
    const polls = stmts.getPollsBySession.all(s.id);
    const participantCount = stmts.getParticipantCount.get(s.id).count;
    return { ...s, pollCount: polls.length, participantCount };
  });
  res.json(enriched);
});

// Get a specific session with polls and results
router.get('/sessions/:id', requireAdmin, (req, res) => {
  const session = stmts.getSessionById.get(req.params.id);
  if (!session || session.admin_id !== req.session.adminId) {
    return res.status(404).json({ error: 'Session not found' });
  }
  const polls = stmts.getPollsBySession.all(session.id);
  const participants = stmts.getParticipants.all(session.id);

  // Attach vote tallies to each poll
  const pollsWithResults = polls.map(p => {
    const tallies = stmts.getVoteTallies.all(p.id);
    const totalVotes = tallies.reduce((sum, t) => sum + t.count, 0);
    return {
      ...p,
      options: JSON.parse(p.options),
      tallies: Object.fromEntries(tallies.map(t => [t.selected, t.count])),
      totalVotes,
    };
  });

  res.json({ ...session, polls: pollsWithResults, participants });
});

// Add a poll to a session
router.post('/sessions/:id/polls', requireAdmin, (req, res) => {
  const session = stmts.getSessionById.get(req.params.id);
  if (!session || session.admin_id !== req.session.adminId) {
    return res.status(404).json({ error: 'Session not found' });
  }
  if (session.ended_at) {
    return res.status(400).json({ error: 'Session has ended' });
  }

  const { question, options } = req.body;
  if (!question || !options || !Array.isArray(options) || options.length < 2) {
    return res.status(400).json({ error: 'Question and at least 2 options required' });
  }

  const existingPolls = stmts.getPollsBySession.all(session.id);
  const sortOrder = existingPolls.length;

  const result = stmts.createPoll.run(session.id, question, JSON.stringify(options), sortOrder);
  const poll = stmts.getPollById.get(result.lastInsertRowid);
  res.json({ ...poll, options: JSON.parse(poll.options) });
});

// End a session
router.post('/sessions/:id/end', requireAdmin, (req, res) => {
  const session = stmts.getSessionById.get(req.params.id);
  if (!session || session.admin_id !== req.session.adminId) {
    return res.status(404).json({ error: 'Session not found' });
  }
  stmts.endSession.run(session.id);
  res.json({ success: true });
});

module.exports = router;
