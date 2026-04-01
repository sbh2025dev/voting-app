const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const session = require('express-session');
const path = require('path');
const QRCode = require('qrcode');
const { stmts } = require('./db');
const { getOrCreateLiveSession, removeLiveSession, getLiveSession } = require('./state');
const adminRoutes = require('./routes/admin');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || 'localhost';

// Session middleware
const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || 'change-this-in-production-' + Math.random(),
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 24 * 60 * 60 * 1000 } // 24 hours
});

app.use(sessionMiddleware);
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Share session with Socket.IO
io.engine.use(sessionMiddleware);

// API routes
app.use('/api/admin', adminRoutes);

// QR code endpoint
app.get('/api/qr/:code', async (req, res) => {
  const session = stmts.getSession.get(req.params.code);
  if (!session) return res.status(404).json({ error: 'Session not found' });

  const baseUrl = process.env.BASE_URL || `http://${HOST}:${PORT}`;
  const joinUrl = `${baseUrl}/join.html?session=${req.params.code}`;

  try {
    const qrDataUrl = await QRCode.toDataURL(joinUrl, {
      width: 400,
      margin: 2,
      color: { dark: '#1a1a2e', light: '#ffffff' }
    });
    res.json({ qr: qrDataUrl, url: joinUrl });
  } catch (err) {
    res.status(500).json({ error: 'QR generation failed' });
  }
});

// Validate session code
app.get('/api/session/:code', (req, res) => {
  const session = stmts.getSession.get(req.params.code.toUpperCase());
  if (!session) return res.status(404).json({ error: 'Session not found' });
  if (session.ended_at) return res.status(410).json({ error: 'Session has ended' });
  res.json({ code: session.code, name: session.name });
});

// ─── Socket.IO ────────────────────────────────────────────────

io.on('connection', (socket) => {
  let currentSession = null;
  let currentUsername = null;

  // User joins a session
  socket.on('join-session', ({ code, username }) => {
    code = (code || '').toUpperCase();
    username = (username || '').trim();

    if (!code || !username) {
      return socket.emit('error', { message: 'Session code and username required' });
    }
    if (username.length > 30) {
      return socket.emit('error', { message: 'Username too long (max 30 chars)' });
    }

    const dbSession = stmts.getSession.get(code);
    if (!dbSession) {
      return socket.emit('error', { message: 'Session not found' });
    }
    if (dbSession.ended_at) {
      return socket.emit('error', { message: 'Session has ended' });
    }

    // Check if username is taken by another connected user
    const live = getOrCreateLiveSession(code);
    const existingUser = Object.values(live.users).find(u => u === username);
    if (existingUser) {
      return socket.emit('error', { message: 'Username already taken in this session' });
    }

    // Register participant
    stmts.addParticipant.run(dbSession.id, username);

    currentSession = code;
    currentUsername = username;
    live.users[socket.id] = username;

    socket.join(code);
    socket.emit('session-joined', { code, name: dbSession.name, username });

    // Notify admin of user count
    io.to(code + ':admin').emit('user-count', {
      count: Object.keys(live.users).length
    });

    // If there's an active poll, send it to the joining user
    if (live.activePollId) {
      const poll = stmts.getPollById.get(live.activePollId);
      if (poll && poll.status === 'active') {
        const hasVoted = !!stmts.hasUserVoted.get(poll.id, username);
        socket.emit('poll-started', {
          pollId: poll.id,
          question: poll.question,
          options: JSON.parse(poll.options),
          tallies: { ...live.tallies },
          hasVoted,
        });
      }
    }
  });

  // Admin joins their session room
  socket.on('admin-join', ({ code }) => {
    code = (code || '').toUpperCase();
    socket.join(code + ':admin');
    socket.join(code);

    const live = getOrCreateLiveSession(code);
    socket.emit('user-count', { count: Object.keys(live.users).length });
  });

  // Admin starts a poll
  socket.on('admin:start-poll', ({ pollId }) => {
    const poll = stmts.getPollById.get(pollId);
    if (!poll) return socket.emit('error', { message: 'Poll not found' });

    const session = stmts.getSessionById.get(poll.session_id);
    if (!session) return;

    // End any currently active poll in this session
    const activePolls = stmts.getPollsBySession.all(session.id);
    activePolls.forEach(p => {
      if (p.status === 'active') {
        stmts.endPoll.run(p.id);
      }
    });

    // Start this poll
    stmts.startPoll.run(pollId);

    const options = JSON.parse(poll.options);
    const live = getOrCreateLiveSession(session.code);
    live.activePollId = pollId;
    live.tallies = Object.fromEntries(options.map(o => [o, 0]));
    live.votedUsers = new Set();

    // Load any existing votes (in case of restart)
    const existingVotes = stmts.getVoteTallies.all(pollId);
    existingVotes.forEach(v => {
      live.tallies[v.selected] = v.count;
    });
    const existingVoteRecords = stmts.getVotesByPoll.all(pollId);
    existingVoteRecords.forEach(v => live.votedUsers.add(v.username));

    io.to(session.code).emit('poll-started', {
      pollId,
      question: poll.question,
      options,
      tallies: { ...live.tallies },
    });
  });

  // User casts a vote
  socket.on('cast-vote', ({ pollId, selected }) => {
    if (!currentSession || !currentUsername) {
      return socket.emit('error', { message: 'Not in a session' });
    }

    const poll = stmts.getPollById.get(pollId);
    if (!poll || poll.status !== 'active') {
      return socket.emit('error', { message: 'Poll is not active' });
    }

    const options = JSON.parse(poll.options);
    if (!options.includes(selected)) {
      return socket.emit('error', { message: 'Invalid option' });
    }

    const live = getLiveSession(currentSession);
    if (!live) return;

    if (live.votedUsers.has(currentUsername)) {
      return socket.emit('error', { message: 'You have already voted' });
    }

    // Write to DB
    const result = stmts.castVote.run(pollId, currentUsername, selected);
    if (result.changes === 0) {
      return socket.emit('error', { message: 'You have already voted' });
    }

    // Update live state
    live.tallies[selected] = (live.tallies[selected] || 0) + 1;
    live.votedUsers.add(currentUsername);

    // Confirm to voter
    socket.emit('vote-confirmed', { selected });

    // Broadcast updated tallies
    io.to(currentSession).emit('vote-update', {
      tallies: { ...live.tallies },
      totalVotes: live.votedUsers.size,
    });
  });

  // Admin ends a poll
  socket.on('admin:end-poll', ({ pollId }) => {
    const poll = stmts.getPollById.get(pollId);
    if (!poll) return;

    stmts.endPoll.run(pollId);

    const session = stmts.getSessionById.get(poll.session_id);
    if (!session) return;

    const live = getLiveSession(session.code);
    const tallies = live ? { ...live.tallies } : {};

    if (live) {
      live.activePollId = null;
      live.tallies = {};
      live.votedUsers = new Set();
    }

    io.to(session.code).emit('poll-ended', {
      pollId,
      finalTallies: tallies,
    });
  });

  // Admin ends entire session
  socket.on('admin:end-session', ({ code }) => {
    code = (code || '').toUpperCase();
    const dbSession = stmts.getSession.get(code);
    if (dbSession) {
      stmts.endSession.run(dbSession.id);
      // End any active polls
      const polls = stmts.getPollsBySession.all(dbSession.id);
      polls.forEach(p => {
        if (p.status === 'active') stmts.endPoll.run(p.id);
      });
    }

    io.to(code).emit('session-ended', {});
    removeLiveSession(code);
  });

  // Disconnect
  socket.on('disconnect', () => {
    if (currentSession) {
      const live = getLiveSession(currentSession);
      if (live) {
        delete live.users[socket.id];
        io.to(currentSession + ':admin').emit('user-count', {
          count: Object.keys(live.users).length
        });
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`\n  🗳️  Voting app running at http://${HOST}:${PORT}`);
  console.log(`  📋 Admin panel: http://${HOST}:${PORT}/admin/login.html\n`);
});
