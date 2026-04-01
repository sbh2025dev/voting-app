const socket = io();

const code = sessionStorage.getItem('vb_code');
const username = sessionStorage.getItem('vb_username');
const sessionName = sessionStorage.getItem('vb_name');

if (!code || !username) {
  window.location.href = '/join.html';
}

// Set display info
document.getElementById('session-name').textContent = sessionName || 'Voting Session';
document.getElementById('display-username').textContent = username;

// Views
const views = {
  waiting: document.getElementById('waiting-view'),
  poll: document.getElementById('poll-view'),
  ended: document.getElementById('ended-view'),
  sessionEnded: document.getElementById('session-ended-view'),
};

function showView(name) {
  Object.values(views).forEach(v => v.classList.add('hidden'));
  views[name].classList.remove('hidden');
}

// Join the session
socket.emit('join-session', { code, username });

let currentPollId = null;
let hasVoted = false;

socket.on('session-joined', () => {
  // already showing waiting view
});

socket.on('poll-started', ({ pollId, question, options, tallies, hasVoted: alreadyVoted }) => {
  currentPollId = pollId;
  hasVoted = alreadyVoted || false;
  showView('poll');

  document.getElementById('poll-question').textContent = question;
  renderOptions(options, tallies, null);

  if (hasVoted) {
    document.getElementById('vote-info').textContent = 'You have already voted on this poll.';
    disableOptions();
  } else {
    document.getElementById('vote-info').textContent = 'Tap an option to cast your vote.';
  }
});

function renderOptions(options, tallies, selectedOption) {
  const container = document.getElementById('vote-options');
  const totalVotes = Object.values(tallies || {}).reduce((s, v) => s + v, 0);

  container.innerHTML = options.map(opt => {
    const count = (tallies && tallies[opt]) || 0;
    const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
    const isSelected = opt === selectedOption;

    return `
      <div class="vote-option ${isSelected ? 'selected' : ''} ${hasVoted ? 'disabled' : ''}"
           data-option="${opt}" onclick="castVote('${opt.replace(/'/g, "\\'")}')">
        <div class="bar" style="width: ${pct}%"></div>
        <div class="content">
          <span class="option-label">${opt}</span>
          <span class="option-stats">${count} vote${count !== 1 ? 's' : ''} · ${pct}%</span>
        </div>
      </div>
    `;
  }).join('');
}

function disableOptions() {
  document.querySelectorAll('.vote-option').forEach(el => {
    el.classList.add('disabled');
  });
}

let selectedOption = null;

function castVote(option) {
  if (hasVoted || !currentPollId) return;

  hasVoted = true;
  selectedOption = option;
  socket.emit('cast-vote', { pollId: currentPollId, selected: option });

  document.getElementById('vote-info').textContent = `You voted for "${option}"`;

  // Highlight selected
  document.querySelectorAll('.vote-option').forEach(el => {
    el.classList.remove('selected');
    el.classList.add('disabled');
    if (el.dataset.option === option) {
      el.classList.add('selected');
    }
  });
}

socket.on('vote-confirmed', ({ selected }) => {
  selectedOption = selected;
});

socket.on('vote-update', ({ tallies, totalVotes }) => {
  if (!currentPollId) return;
  // Re-render bars with new tallies
  const optionEls = document.querySelectorAll('.vote-option');
  optionEls.forEach(el => {
    const opt = el.dataset.option;
    const count = tallies[opt] || 0;
    const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
    el.querySelector('.bar').style.width = pct + '%';
    el.querySelector('.option-stats').textContent = `${count} vote${count !== 1 ? 's' : ''} · ${pct}%`;
  });
});

socket.on('poll-ended', ({ pollId }) => {
  if (pollId === currentPollId) {
    currentPollId = null;
    hasVoted = false;
    selectedOption = null;
    showView('ended');
  }
});

socket.on('session-ended', () => {
  showView('sessionEnded');
  sessionStorage.clear();
});

socket.on('error', ({ message }) => {
  alert(message);
});

// Reconnect handling
socket.on('connect', () => {
  if (code && username) {
    socket.emit('join-session', { code, username });
  }
});
