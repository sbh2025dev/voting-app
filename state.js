// In-memory state for real-time broadcasting
// This is the "hot" state — DB is the source of truth, this is the fast cache
const liveSessions = {};

function getOrCreateLiveSession(code) {
  if (!liveSessions[code]) {
    liveSessions[code] = {
      users: {},         // socketId -> username
      activePollId: null,
      tallies: {},       // { option: count }
      votedUsers: new Set(),
    };
  }
  return liveSessions[code];
}

function removeLiveSession(code) {
  delete liveSessions[code];
}

function getLiveSession(code) {
  return liveSessions[code] || null;
}

module.exports = { getOrCreateLiveSession, removeLiveSession, getLiveSession };
