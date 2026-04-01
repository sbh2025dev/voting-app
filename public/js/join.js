const socket = io();

// Pre-fill session code from URL
const params = new URLSearchParams(window.location.search);
if (params.get('session')) {
  document.getElementById('session-code').value = params.get('session').toUpperCase();
}

function showError(msg) {
  const el = document.getElementById('error-msg');
  el.textContent = msg;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 5000);
}

function joinSession() {
  const code = document.getElementById('session-code').value.trim().toUpperCase();
  const username = document.getElementById('username').value.trim();

  if (!code) return showError('Please enter a session code');
  if (!username) return showError('Please pick a username');

  document.getElementById('join-btn').disabled = true;
  document.getElementById('join-btn').textContent = 'Joining...';

  socket.emit('join-session', { code, username });
}

// Enter key support
document.getElementById('username').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinSession();
});
document.getElementById('session-code').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') document.getElementById('username').focus();
});

socket.on('session-joined', ({ code, name, username }) => {
  // Store session info and redirect to voting page
  sessionStorage.setItem('vb_code', code);
  sessionStorage.setItem('vb_username', username);
  sessionStorage.setItem('vb_name', name);
  window.location.href = '/user.html';
});

socket.on('error', ({ message }) => {
  showError(message);
  document.getElementById('join-btn').disabled = false;
  document.getElementById('join-btn').textContent = 'Join Session →';
});
