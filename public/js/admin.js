const socket = io();

let activeSession = null;
let polls = [];

// ─── Auth ────────────────────────────────────

async function checkAuth() {
  try {
    const res = await fetch('/api/admin/me');
    if (!res.ok) {
      window.location.href = '/admin/login.html';
      return;
    }
    const data = await res.json();
    document.getElementById('admin-name').textContent = data.username;
  } catch {
    window.location.href = '/admin/login.html';
  }
}

async function logout() {
  await fetch('/api/admin/logout', { method: 'POST' });
  window.location.href = '/admin/login.html';
}

checkAuth();

// ─── Tabs ────────────────────────────────────

function switchTab(tab) {
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  event.target.classList.add('active');
  document.getElementById('active-tab').classList.toggle('hidden', tab !== 'active');
  document.getElementById('history-tab').classList.toggle('hidden', tab !== 'history');

  if (tab === 'history') loadHistory();
}

// ─── Session Management ──────────────────────

async function createSession() {
  const name = document.getElementById('new-session-name').value.trim();
  if (!name) return alert('Please enter a session name');

  const res = await fetch('/api/admin/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.error);

  activeSession = data;
  polls = [];
  showActiveSession();
}

async function showActiveSession() {
  document.getElementById('no-session').classList.add('hidden');
  document.getElementById('session-view').classList.remove('hidden');

  document.getElementById('active-session-name').textContent = activeSession.name;
  document.getElementById('active-session-code').textContent = activeSession.code;

  // Load QR
  try {
    const qrRes = await fetch(`/api/qr/${activeSession.code}`);
    const qrData = await qrRes.json();
    document.getElementById('qr-image').src = qrData.qr;
    document.getElementById('join-url').textContent = qrData.url;
  } catch (e) {
    console.error('QR load failed', e);
  }

  // Join socket room
  socket.emit('admin-join', { code: activeSession.code });

  renderPollQueue();
}

async function endSession() {
  if (!activeSession) return;
  if (!confirm('End this session? All users will be disconnected.')) return;

  socket.emit('admin:end-session', { code: activeSession.code });
  await fetch(`/api/admin/sessions/${activeSession.id}/end`, { method: 'POST' });

  activeSession = null;
  polls = [];
  document.getElementById('session-view').classList.add('hidden');
  document.getElementById('no-session').classList.remove('hidden');
}

// ─── Poll Management ─────────────────────────

function addOption() {
  const container = document.getElementById('option-inputs');
  const count = container.children.length + 1;
  const row = document.createElement('div');
  row.className = 'option-row';
  row.innerHTML = `
    <input type="text" placeholder="Option ${count}" class="poll-option-input">
    <button class="remove-btn" onclick="removeOption(this)">×</button>
  `;
  container.appendChild(row);
}

function removeOption(btn) {
  const container = document.getElementById('option-inputs');
  if (container.children.length <= 2) return alert('Need at least 2 options');
  btn.closest('.option-row').remove();
}

async function addPoll() {
  if (!activeSession) return;

  const question = document.getElementById('poll-question').value.trim();
  const optionInputs = document.querySelectorAll('.poll-option-input');
  const options = Array.from(optionInputs).map(i => i.value.trim()).filter(Boolean);

  if (!question) return alert('Please enter a question');
  if (options.length < 2) return alert('Need at least 2 options');
  if (new Set(options).size !== options.length) return alert('Options must be unique');

  const res = await fetch(`/api/admin/sessions/${activeSession.id}/polls`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, options }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.error);

  polls.push(data);
  document.getElementById('poll-count').textContent = polls.length;

  // Clear form
  document.getElementById('poll-question').value = '';
  const container = document.getElementById('option-inputs');
  container.innerHTML = `
    <div class="option-row">
      <input type="text" placeholder="Option 1" class="poll-option-input">
      <button class="remove-btn" onclick="removeOption(this)">×</button>
    </div>
    <div class="option-row">
      <input type="text" placeholder="Option 2" class="poll-option-input">
      <button class="remove-btn" onclick="removeOption(this)">×</button>
    </div>
  `;

  renderPollQueue();
}

function renderPollQueue() {
  const container = document.getElementById('poll-queue');
  if (polls.length === 0) {
    container.innerHTML = '<p style="text-align: center; color: var(--text-muted); padding: 20px;">No polls yet. Add one above.</p>';
    return;
  }

  container.innerHTML = polls.map((poll, idx) => {
    const options = Array.isArray(poll.options) ? poll.options : JSON.parse(poll.options);
    const isActive = poll.status === 'active';
    const isEnded = poll.status === 'ended';
    const isPending = poll.status === 'pending';

    let statusHtml = '';
    if (isActive) statusHtml = '<span class="poll-status active">Live</span>';
    else if (isEnded) statusHtml = '<span class="poll-status ended">Ended</span>';
    else statusHtml = '<span class="poll-status waiting">Pending</span>';

    let actionsHtml = '';
    if (isPending) {
      actionsHtml = `<button class="btn btn-success" onclick="startPoll(${poll.id})">▶ Start</button>`;
    } else if (isActive) {
      actionsHtml = `<button class="btn btn-danger" onclick="endPoll(${poll.id})">■ End Poll</button>`;
    }

    // Show tallies if active or ended
    let talliesHtml = '';
    if ((isActive || isEnded) && poll._tallies) {
      const total = Object.values(poll._tallies).reduce((s, v) => s + v, 0);
      talliesHtml = options.map(opt => {
        const count = poll._tallies[opt] || 0;
        const pct = total > 0 ? Math.round((count / total) * 100) : 0;
        return `
          <div class="result-bar-row">
            <span class="result-bar-label">${opt}</span>
            <div class="result-bar-track"><div class="result-bar-fill" style="width: ${pct}%"></div></div>
            <span class="result-bar-value">${count} (${pct}%)</span>
          </div>
        `;
      }).join('');
    }

    return `
      <div class="card ${isActive ? 'highlight' : ''}" id="poll-card-${poll.id}">
        ${statusHtml}
        <div class="question-display mb-8">${poll.question}</div>
        <div style="color: var(--text-muted); font-size: 0.85rem; margin-bottom: 12px;">
          ${options.join(' · ')}
        </div>
        ${talliesHtml}
        <div class="btn-group">${actionsHtml}</div>
      </div>
    `;
  }).join('');
}

function startPoll(pollId) {
  socket.emit('admin:start-poll', { pollId });
  // Optimistic update
  const poll = polls.find(p => p.id === pollId);
  if (poll) {
    // End any currently active poll locally
    polls.forEach(p => { if (p.status === 'active') p.status = 'ended'; });
    poll.status = 'active';
    const options = Array.isArray(poll.options) ? poll.options : JSON.parse(poll.options);
    poll._tallies = Object.fromEntries(options.map(o => [o, 0]));
    renderPollQueue();
  }
}

function endPoll(pollId) {
  socket.emit('admin:end-poll', { pollId });
  const poll = polls.find(p => p.id === pollId);
  if (poll) {
    poll.status = 'ended';
    renderPollQueue();
  }
}

// ─── Socket Events ───────────────────────────

socket.on('user-count', ({ count }) => {
  document.getElementById('user-count').textContent = count;
});

socket.on('vote-update', ({ tallies, totalVotes }) => {
  // Update the active poll's tallies
  const activePoll = polls.find(p => p.status === 'active');
  if (activePoll) {
    activePoll._tallies = tallies;
    renderPollQueue();
  }
});

socket.on('poll-started', ({ pollId, question, options, tallies }) => {
  const poll = polls.find(p => p.id === pollId);
  if (poll) {
    poll.status = 'active';
    poll._tallies = tallies;
    renderPollQueue();
  }
});

socket.on('poll-ended', ({ pollId, finalTallies }) => {
  const poll = polls.find(p => p.id === pollId);
  if (poll) {
    poll.status = 'ended';
    poll._tallies = finalTallies;
    renderPollQueue();
  }
});

// ─── History ─────────────────────────────────

async function loadHistory() {
  const res = await fetch('/api/admin/sessions');
  if (!res.ok) return;
  const sessions = await res.json();

  const container = document.getElementById('history-list');
  document.getElementById('history-detail').classList.add('hidden');
  container.classList.remove('hidden');

  if (sessions.length === 0) {
    container.innerHTML = '<p style="text-align: center; color: var(--text-muted); padding: 40px;">No sessions yet.</p>';
    return;
  }

  container.innerHTML = sessions.map(s => {
    const date = new Date(s.created_at).toLocaleDateString('en-US', {
      month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
    const status = s.ended_at ? 'Ended' : 'Active';

    return `
      <div class="session-item" onclick="loadSessionDetail(${s.id})">
        <div>
          <strong>${s.name}</strong>
          <div class="meta">${s.code} · ${s.pollCount} polls · ${s.participantCount} participants · ${date}</div>
        </div>
        <span class="arrow">→</span>
      </div>
    `;
  }).join('');
}

async function loadSessionDetail(sessionId) {
  const res = await fetch(`/api/admin/sessions/${sessionId}`);
  if (!res.ok) return;
  const session = await res.json();

  document.getElementById('history-list').classList.add('hidden');
  const detail = document.getElementById('history-detail');
  detail.classList.remove('hidden');

  const date = new Date(session.created_at).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit'
  });

  let pollsHtml = session.polls.map(poll => {
    const total = poll.totalVotes;
    const barsHtml = poll.options.map(opt => {
      const count = poll.tallies[opt] || 0;
      const pct = total > 0 ? Math.round((count / total) * 100) : 0;
      return `
        <div class="result-bar-row">
          <span class="result-bar-label">${opt}</span>
          <div class="result-bar-track"><div class="result-bar-fill" style="width: ${pct}%"></div></div>
          <span class="result-bar-value">${count} (${pct}%)</span>
        </div>
      `;
    }).join('');

    return `
      <div class="poll-result-card">
        <div class="poll-question">${poll.question}</div>
        <div style="color: var(--text-muted); font-size: 0.85rem; margin-bottom: 12px;">${total} total votes</div>
        ${barsHtml}
      </div>
    `;
  }).join('');

  if (session.polls.length === 0) {
    pollsHtml = '<p style="color: var(--text-muted); text-align: center;">No polls in this session.</p>';
  }

  detail.innerHTML = `
    <button class="btn btn-outline mb-16" onclick="loadHistory()">← Back to History</button>
    <h2>${session.name}</h2>
    <p class="subtitle">${session.code} · ${date} · ${session.participants.length} participants</p>
    ${pollsHtml}
  `;
}

// ─── Reconnect ───────────────────────────────

socket.on('connect', () => {
  if (activeSession) {
    socket.emit('admin-join', { code: activeSession.code });
  }
});
