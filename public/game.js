const socket = io();

const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'];

// ===== FORMAT / DIFFICULTY / VARIANT STATE =====
const FORMATS = [
  { t: '1+0',  n: 'Пуля',     label: '1 мин',  time: 60   },
  { t: '3+0',  n: 'Блиц',     label: '3 мин',  time: 180  },
  { t: '5+0',  n: 'Блиц',     label: '5 мин',  time: 300  },
  { t: '10+0', n: 'Рапид',    label: '10 мин', time: 600  },
  { t: '30+0', n: 'Классика', label: '30 мин', time: 1800 },
];
const DIFFICULTIES = [
  { t: 'Лёгкий',       n: 'для новичка', level: 2 },
  { t: 'Средний',      n: 'уверенный',   level: 4 },
  { t: 'Сложный',      n: 'опытный',     level: 6 },
  { t: 'Гроссмейстер', n: 'максимум',    level: 8 },
];
const VARIANTS = [
  { t: 'standard', n: 'Обычные',      sub: 'классические шахматы' },
  { t: 'chess960', n: 'Шахматы 960',  sub: 'случайная расстановка' },
];
let selectedFormat = '5+0';
let gameTimeSeconds = 300;
let selectedDiff = 'Средний';
let selectedVariant = 'standard';

// ===== CHESS 960 =====
function generateChess960Fen() {
  const rank = Array(8).fill(null);
  // dark bishop on odd file (1,3,5,7)
  rank[[1,3,5,7][Math.floor(Math.random()*4)]] = 'b';
  // light bishop on even file (0,2,4,6)
  rank[[0,2,4,6][Math.floor(Math.random()*4)]] = 'b';
  // queen on any of remaining 6
  let empty = rank.reduce((a,v,i)=>v===null?[...a,i]:a,[]);
  rank[empty.splice(Math.floor(Math.random()*empty.length),1)[0]] = 'q';
  // 2 knights on any of remaining 5
  empty = rank.reduce((a,v,i)=>v===null?[...a,i]:a,[]);
  rank[empty.splice(Math.floor(Math.random()*empty.length),1)[0]] = 'n';
  empty = rank.reduce((a,v,i)=>v===null?[...a,i]:a,[]);
  rank[empty.splice(Math.floor(Math.random()*empty.length),1)[0]] = 'n';
  // remaining 3 slots: rook, king, rook
  const last3 = rank.reduce((a,v,i)=>v===null?[...a,i]:a,[]);
  rank[last3[0]] = 'r'; rank[last3[1]] = 'k'; rank[last3[2]] = 'r';
  const blackRank = rank.join('');
  const whiteRank = rank.map(p=>p.toUpperCase()).join('');
  return `${blackRank}/pppppppp/8/8/8/8/PPPPPPPP/${whiteRank} w KQkq - 0 1`;
}

// ===== GAME STATE =====
let chess = new Chess();
let mode = 'bot'; // 'bot' | 'online' | 'puzzle'
let myColor = 'w';
let gameId = null;
let selectedSquare = null;
let legalTargets = [];
let lastMove = null;
let flipped = false;
let botThinking = false;
let resigned = false;
let drawnByAgreement = false;
let timedOut = false;
let onlineEnded = false;
let capturedByPlayer = [];
let capturedByOpponent = [];
let timeLeft = { w: gameTimeSeconds, b: gameTimeSeconds };
let timerInterval = null;
let difficulty = 4;

// ===== ELEMENTS =====
const boardEl = document.getElementById('board');
let currentBoardEl = boardEl;
const moveCounterEl = document.getElementById('move-counter');
const gameModeLabelEl = document.getElementById('game-mode-label');
const gameMessageEl = document.getElementById('game-message');
const movesListEl = document.getElementById('moves-list');
const oppCapturedEl = document.getElementById('opp-captured');
const playerCapturedEl = document.getElementById('player-captured');
const oppClockEl = document.getElementById('opp-clock');
const playerClockEl = document.getElementById('player-clock');
const oppStatusEl = document.getElementById('opp-status');
const playerStatusEl = document.getElementById('player-status');
const playerDotEl = document.getElementById('player-dot');
const materialDiffEl = document.getElementById('material-diff');
const oppAvatarEl = document.getElementById('opp-avatar');
const oppNameEl = document.getElementById('opp-name');
const oppRatingEl = document.getElementById('opp-rating');
const btnNewGameEl = document.getElementById('btn-new-game');
const ingamePlayerNameEl = document.getElementById('ingame-player-name');
const ingamePlayerRatingEl = document.getElementById('ingame-player-rating');
const ingamePlayerAvatarEl = document.getElementById('ingame-player-avatar');

// ===== SCREENS =====
const screenMenuEl = document.getElementById('screen-menu');
const screenWaitingEl = document.getElementById('screen-waiting');
const screenGameEl = document.getElementById('screen-game');
const screenPuzzleEl = document.getElementById('screen-puzzle');
const screenProfileEl = document.getElementById('screen-profile');
const screenTasksEl = document.getElementById('screen-tasks');
const screenFriendsEl = document.getElementById('screen-friends');
const difficultyModalEl = document.getElementById('difficulty-modal');
const modalOnlineEl = document.getElementById('modal-online');
const queueCounterEl = document.getElementById('queue-counter');
const bottomNavEl = document.getElementById('bottom-nav');

function showScreen(el) {
  [screenMenuEl, screenWaitingEl, screenGameEl, screenPuzzleEl, screenProfileEl, screenTasksEl, screenFriendsEl]
    .forEach((s) => s.classList.add('hidden'));
  el.classList.remove('hidden');

  // show/hide bottom nav based on current screen
  const noNavScreens = [screenGameEl, screenPuzzleEl, screenWaitingEl];
  if (noNavScreens.includes(el)) {
    bottomNavEl.style.display = 'none';
  } else {
    bottomNavEl.style.display = '';
    // sync active nav button
    const screenKey = el === screenMenuEl ? 'menu'
      : el === screenTasksEl   ? 'tasks'
      : el === screenFriendsEl ? 'friends'
      : el === screenProfileEl ? 'profile'
      : null;
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.screen === screenKey);
    });
  }
}

// ===== BOTTOM NAV =====
document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.screen;
    if (target === 'menu') { showScreen(screenMenuEl); }
    else if (target === 'tasks') { renderTasksList(); showScreen(screenTasksEl); }
    else if (target === 'friends') { renderFriendsScreen(); showScreen(screenFriendsEl); }
    else if (target === 'profile') {
      renderThemeSwatches();
      renderRecentGames();
      renderProfileFriends();
      applyProfileToUI();
      showScreen(screenProfileEl);
    }
  });
});

// ===== PROFILE: localStorage, themes, friends =====
const BOARD_THEMES = {
  classic: { name: 'Классика',  light: '#ffedb0', dark: '#86d35a', hlLight: '#ffd24a', hlDark: '#5fb848' },
  candy:   { name: 'Конфетки',  light: '#ffe3f2', dark: '#ff9fd2', hlLight: '#ffd24a', hlDark: '#ff7ab8' },
  ocean:   { name: 'Океан',     light: '#d6f0ff', dark: '#5bc0ff', hlLight: '#ffd24a', hlDark: '#3aa8f0' },
  grape:   { name: 'Виноград',  light: '#ece1ff', dark: '#a988ff', hlLight: '#ffd24a', hlDark: '#8f6ff0' },
};

const PROFILE_KEY = 'chess_profile';
const STATS_KEY   = 'chess_stats';
const RECENT_KEY  = 'chess_recent';
const FRIENDS_KEY = 'chess_friends';

function loadJSON(key, fallback) {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; }
  catch (e) { return fallback; }
}
function saveJSON(key, value) { localStorage.setItem(key, JSON.stringify(value)); }

let profile = loadJSON(PROFILE_KEY, { nickname: 'maple_sente', rating: 2188, avatar: null, theme: 'classic' });
let stats = loadJSON(STATS_KEY, { games: 0, wins: 0, losses: 0, draws: 0 });
let recentGames = loadJSON(RECENT_KEY, []);
let friends = loadJSON(FRIENDS_KEY, []);

// ===== TELEGRAM WEB APP =====
const tg = window.Telegram && window.Telegram.WebApp;
if (tg) {
  tg.ready();
  tg.expand();
  const tgUser = tg.initDataUnsafe && tg.initDataUnsafe.user;
  if (tgUser && !profile.telegramSynced) {
    profile.nickname = tgUser.username || tgUser.first_name || profile.nickname;
    if (tgUser.photo_url) profile.avatar = tgUser.photo_url;
    profile.telegramSynced = true;
    saveJSON(PROFILE_KEY, profile);
  }
}

function initialsOf(name) {
  return (name || '').trim().slice(0, 2).toUpperCase() || 'MS';
}

function applyAvatarTo(el) {
  if (!el) return;
  if (profile.avatar) {
    el.style.backgroundImage = `url(${profile.avatar})`;
    el.textContent = '';
  } else {
    el.style.backgroundImage = 'none';
    el.textContent = initialsOf(profile.nickname);
  }
}

function applyProfileToUI() {
  // hidden compat elements
  const headerNameEl = document.getElementById('header-name');
  if (headerNameEl) headerNameEl.textContent = profile.nickname;
  const headerRatingEl = document.getElementById('header-rating');
  if (headerRatingEl) headerRatingEl.textContent = profile.rating;

  // nav avatar
  applyAvatarTo(document.getElementById('header-avatar'));
  // profile btn in menu header (same element via profile-btn > nav-avatar)
  const menuAvatar = document.querySelector('.profile-btn .nav-avatar');
  if (menuAvatar) applyAvatarTo(menuAvatar);

  // in-game player
  ingamePlayerNameEl.textContent = profile.nickname;
  ingamePlayerRatingEl.textContent = profile.rating;
  applyAvatarTo(ingamePlayerAvatarEl);

  // profile screen
  const profileRatingEl = document.getElementById('profile-rating');
  if (profileRatingEl) profileRatingEl.textContent = profile.rating;
  const nicknameInput = document.getElementById('nickname-input');
  if (nicknameInput && document.activeElement !== nicknameInput) nicknameInput.value = profile.nickname;
  applyAvatarTo(document.getElementById('profile-avatar'));

  document.getElementById('stat-games').textContent = stats.games;
  document.getElementById('stat-wins').textContent = stats.wins;
  document.getElementById('stat-losses').textContent = stats.losses;
  document.getElementById('stat-draws').textContent = stats.draws;
}

function renderThemeSwatches() {
  const wrap = document.getElementById('theme-swatches');
  if (!wrap) return;
  wrap.innerHTML = '';
  Object.keys(BOARD_THEMES).forEach((key) => {
    const t = BOARD_THEMES[key];
    const btn = document.createElement('button');
    btn.className = 'theme-swatch-btn' + (profile.theme === key ? ' active' : '');
    btn.title = t.name;
    btn.style.background = `conic-gradient(${t.light} 90deg, ${t.dark} 90deg 180deg, ${t.light} 180deg 270deg, ${t.dark} 270deg)`;
    btn.addEventListener('click', () => {
      profile.theme = key;
      saveJSON(PROFILE_KEY, profile);
      renderThemeSwatches();
      renderBoard();
    });
    wrap.appendChild(btn);
  });
}

function renderRecentGames() {
  const list = document.getElementById('recent-games-list');
  if (!list) return;
  list.innerHTML = '';
  if (recentGames.length === 0) {
    list.innerHTML = '<div style="padding:20px;text-align:center;font-weight:700;font-size:13px;color:rgba(20,20,20,.4);">Пока нет сыгранных партий</div>';
    return;
  }
  recentGames.slice().reverse().forEach((g) => {
    const card = document.createElement('div');
    card.className = 'recent-game-card';
    const tag   = g.result === 'win' ? 'В' : g.result === 'loss' ? 'П' : 'Н';
    const tagBg = g.result === 'win' ? '#bfe84a' : g.result === 'loss' ? '#ff7a7a' : '#e4dff0';
    card.innerHTML = `
      <div class="result-badge" style="background:${tagBg}">${tag}</div>
      <div class="recent-opp-info">
        <div class="recent-opp-name">vs ${g.opponent}</div>
        <div class="recent-format">${g.mode}</div>
      </div>
      <div class="recent-date">${g.date}</div>
    `;
    list.appendChild(card);
  });
}

function renderFriends() {
  // Legacy: update the hidden friends-list element
  const list = document.getElementById('friends-list');
  if (!list) return;
  list.innerHTML = '';
  friends.forEach((name, idx) => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:8px 0;font-size:13px;';
    row.innerHTML = `<span style="font-weight:700">${name}</span>`;
    const removeBtn = document.createElement('span');
    removeBtn.textContent = '✕';
    removeBtn.style.cssText = 'cursor:pointer;color:#8a82a0;font-size:16px;';
    removeBtn.addEventListener('click', () => {
      friends.splice(idx, 1);
      saveJSON(FRIENDS_KEY, friends);
      renderFriends();
      renderFriendsScreen();
      renderProfileFriends();
    });
    row.appendChild(removeBtn);
    list.appendChild(row);
  });
}

const FRIEND_AVATARS = ['#ffd24a','#ffb84d','#bfe84a','#ff9fd2','#a988ff','#5bc0ff'];
const FRIEND_GLYPHS  = ['♞','♟','♛','♜','♝','♚'];

function renderFriendsScreen() {
  const list = document.getElementById('friends-screen-list');
  if (!list) return;
  list.innerHTML = '';
  if (friends.length === 0) {
    list.innerHTML = '<div style="padding:24px;text-align:center;font-weight:700;font-size:14px;color:rgba(20,20,20,.5);">Список друзей пуст</div>';
    return;
  }
  friends.forEach((name, idx) => {
    const hue   = FRIEND_AVATARS[idx % FRIEND_AVATARS.length];
    const glyph = FRIEND_GLYPHS[idx % FRIEND_GLYPHS.length];
    const card  = document.createElement('div');
    card.className = 'friend-card';
    card.innerHTML = `
      <div class="friend-avatar" style="background:${hue}"><span style="margin-bottom:-3px">${glyph}</span></div>
      <div class="friend-info">
        <div class="friend-name">${name}</div>
        <div class="friend-status">
          <span class="friend-status-dot" style="background:#b9b2c9"></span>
          <span style="font-weight:700;font-size:12px;color:#8a82a0;">не в сети</span>
        </div>
      </div>
      <button class="friend-btn" style="background:#fff">Профиль</button>
    `;
    card.querySelector('.friend-btn').addEventListener('click', () => {/* future: open friend profile */});
    // allow remove via long press / right-click? skip for now
    list.appendChild(card);
  });
}

function renderProfileFriends() {
  const row = document.getElementById('profile-friends-row');
  if (!row) return;
  row.innerHTML = '';
  if (friends.length === 0) {
    row.innerHTML = '<div style="font-weight:700;font-size:13px;color:rgba(20,20,20,.4)">Друзей пока нет</div>';
    return;
  }
  friends.slice(0, 4).forEach((name, idx) => {
    const hue   = FRIEND_AVATARS[idx % FRIEND_AVATARS.length];
    const glyph = FRIEND_GLYPHS[idx % FRIEND_GLYPHS.length];
    const chip  = document.createElement('div');
    chip.className = 'profile-friend-chip';
    chip.innerHTML = `
      <div class="profile-friend-avatar" style="background:${hue}">
        <span style="margin-bottom:-3px">${glyph}</span>
        <div class="profile-friend-dot" style="background:#b9b2c9"></div>
      </div>
      <span class="profile-friend-name">${name}</span>
    `;
    row.appendChild(chip);
  });
}

// ===== PROFILE SCREEN HANDLERS =====
document.getElementById('profile-trigger').addEventListener('click', () => {
  renderThemeSwatches();
  renderRecentGames();
  renderProfileFriends();
  applyProfileToUI();
  showScreen(screenProfileEl);
});

document.getElementById('btn-profile-to-menu').addEventListener('click', () => {
  showScreen(screenMenuEl);
});

document.getElementById('btn-profile-to-friends').addEventListener('click', () => {
  renderFriendsScreen();
  showScreen(screenFriendsEl);
});

document.getElementById('nickname-input').addEventListener('input', (e) => {
  profile.nickname = e.target.value.trim() || 'maple_sente';
  saveJSON(PROFILE_KEY, profile);
  applyProfileToUI();
});

document.getElementById('btn-upload-avatar').addEventListener('click', () => {
  document.getElementById('avatar-file-input').click();
});

document.getElementById('avatar-file-input').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    profile.avatar = reader.result;
    saveJSON(PROFILE_KEY, profile);
    applyProfileToUI();
  };
  reader.readAsDataURL(file);
});

// keep legacy tab elements alive but inert
['tab-btn-recent','tab-btn-friends'].forEach((id) => {
  const el = document.getElementById(id);
  if (el) el.addEventListener('click', () => {});
});

// ===== FRIENDS SCREEN HANDLERS =====
document.getElementById('btn-friends-add-toggle').addEventListener('click', () => {
  const form = document.getElementById('friends-add-form');
  form.classList.toggle('hidden');
  if (!form.classList.contains('hidden')) {
    document.getElementById('friend-name-input-screen').focus();
  }
});

document.getElementById('btn-add-friend-screen').addEventListener('click', () => {
  const input = document.getElementById('friend-name-input-screen');
  const name  = input.value.trim();
  if (!name) return;
  friends.push(name);
  saveJSON(FRIENDS_KEY, friends);
  input.value = '';
  document.getElementById('friends-add-form').classList.add('hidden');
  renderFriendsScreen();
  renderProfileFriends();
});

// ===== STATS =====
function recordGameResult(result, opponentName, modeLabel) {
  stats.games += 1;
  if (result === 'win')       stats.wins   += 1;
  else if (result === 'loss') stats.losses += 1;
  else                        stats.draws  += 1;
  saveJSON(STATS_KEY, stats);

  recentGames.push({
    opponent: opponentName,
    result,
    mode:     modeLabel,
    date:     new Date().toLocaleDateString('ru-RU'),
  });
  if (recentGames.length > 30) recentGames.shift();
  saveJSON(RECENT_KEY, recentGames);
}

// ===== FORMAT / DIFFICULTY / VARIANT MODAL HELPERS =====
function renderVariantPills(containerId, isOnline) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.innerHTML = '';
  VARIANTS.forEach((v) => {
    const btn = document.createElement('button');
    const active = v.t === selectedVariant;
    btn.className = 'format-pill' + (active ? (isOnline ? ' active-green' : ' active') : '');
    btn.innerHTML = `<div class="pill-time">${v.n}</div><div class="pill-name">${v.sub}</div>`;
    btn.addEventListener('click', () => {
      selectedVariant = v.t;
      renderVariantPills(containerId, isOnline);
    });
    container.appendChild(btn);
  });
}

function renderFormatPills(containerId, isOnline) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.innerHTML = '';
  FORMATS.forEach((f) => {
    const btn = document.createElement('button');
    const active = f.t === selectedFormat;
    btn.className = 'format-pill' + (active ? (isOnline ? ' active-green' : ' active') : '');
    btn.innerHTML = `<div class="pill-time">${f.label}</div><div class="pill-name">${f.n}</div>`;
    btn.addEventListener('click', () => {
      selectedFormat   = f.t;
      gameTimeSeconds  = f.time;
      renderFormatPills(containerId, isOnline);
    });
    container.appendChild(btn);
  });
}

function renderDiffPills() {
  const container = document.getElementById('difficulty-levels');
  if (!container) return;
  container.innerHTML = '';
  DIFFICULTIES.forEach((d) => {
    const btn = document.createElement('button');
    btn.className = 'diff-pill' + (d.t === selectedDiff ? ' active' : '');
    btn.innerHTML = `<div class="pill-time">${d.t}</div><div class="pill-name">${d.n}</div>`;
    btn.addEventListener('click', () => {
      selectedDiff = d.t;
      difficulty   = d.level;
      renderDiffPills();
    });
    container.appendChild(btn);
  });
}

// ===== SOLO MODAL =====
document.getElementById('mode-bot').addEventListener('click', () => {
  renderVariantPills('variant-pills', false);
  renderFormatPills('format-pills', false);
  renderDiffPills();
  difficultyModalEl.classList.remove('hidden');
});

document.getElementById('btn-cancel-difficulty').addEventListener('click', () => {
  difficultyModalEl.classList.add('hidden');
});

difficultyModalEl.addEventListener('click', (e) => {
  if (e.target === difficultyModalEl) difficultyModalEl.classList.add('hidden');
});

document.getElementById('btn-start-solo').addEventListener('click', () => {
  difficultyModalEl.classList.add('hidden');
  startBotGame();
});

// ===== ONLINE MODAL =====
document.getElementById('mode-online').addEventListener('click', () => {
  renderVariantPills('variant-pills-online', true);
  renderFormatPills('format-pills-online', true);
  modalOnlineEl.classList.remove('hidden');
});

document.getElementById('btn-cancel-online').addEventListener('click', () => {
  modalOnlineEl.classList.add('hidden');
});

modalOnlineEl.addEventListener('click', (e) => {
  if (e.target === modalOnlineEl) modalOnlineEl.classList.add('hidden');
});

document.getElementById('btn-start-online').addEventListener('click', () => {
  modalOnlineEl.classList.add('hidden');
  socket.emit('join_queue');
  queueCounterEl.textContent = '1 / 2 игроков готовы';
  showScreen(screenWaitingEl);
});

document.getElementById('btn-cancel-queue').addEventListener('click', () => {
  socket.emit('leave_queue');
});

socket.on('queue_update', ({ count, needed }) => {
  queueCounterEl.textContent = `${count} / ${needed} игроков готовы`;
});

socket.on('queue_left', () => { showScreen(screenMenuEl); });

// ===== ONLINE GAME START =====
socket.on('game_start', ({ gameId: gid, color, fen }) => {
  gameId   = gid;
  mode     = 'online';
  myColor  = color;
  flipped  = color === 'b';
  currentBoardEl = boardEl;

  const fmt = FORMATS.find((f) => f.t === selectedFormat) || FORMATS[2];
  gameModeLabelEl.textContent = `${fmt.n} · ${selectedFormat}`;
  oppAvatarEl.textContent = 'OP';
  oppAvatarEl.style.backgroundImage = 'none';
  oppAvatarEl.classList.add('avatar-text');
  oppNameEl.textContent   = 'Соперник';
  oppRatingEl.textContent = '—';
  btnNewGameEl.classList.add('hidden');

  chess = new Chess();
  chess.load(fen);
  startGameCommon();
});

socket.on('move_made', ({ move, fen }) => {
  if (mode !== 'online') return;
  chess.load(fen);
  lastMove = { from: move.from, to: move.to };
  recordCapture(move);
  clearSelection();
  afterMove();
  handleGameEnd();
});

socket.on('move_rejected', () => { clearSelection(); renderBoard(); });

socket.on('draw_offered', () => {
  if (window.confirm('Соперник предлагает ничью. Принять?')) {
    socket.emit('accept_draw', { gameId });
  }
});

socket.on('game_ended', ({ reason, winnerColor }) => {
  if (mode !== 'online' || onlineEnded || reason === 'board') return;
  onlineEnded = true;
  stopTimer();
  clearSelection();
  renderBoard();

  let text;
  if (reason === 'resign')  text = `${colorLabel(winnerColor)} победили — соперник сдался.`;
  else if (reason === 'draw')    text = 'Ничья по соглашению.';
  else if (reason === 'timeout') text = `Время вышло! Победили ${colorLabel(winnerColor)}.`;
  else text = 'Игра завершена.';

  showMessage(text);
  updateSideStatus();

  if (reason === 'draw') recordGameResult('draw', 'соперник', 'онлайн');
  else recordGameResult(winnerColor === myColor ? 'win' : 'loss', 'соперник', 'онлайн');
});

socket.on('opponent_disconnected', () => {
  if (mode !== 'online' || onlineEnded) return;
  onlineEnded = true;
  stopTimer();
  showMessage('Соперник отключился. Вы победили.');
  updateSideStatus();
  recordGameResult('win', 'соперник', 'онлайн');
});

document.getElementById('btn-to-menu').addEventListener('click', () => {
  if (mode === 'online' && gameId && !isGameOver()) {
    socket.emit('resign', { gameId });
  }
  stopTimer();
  gameId = null;
  showScreen(screenMenuEl);
});

// ===== BOT MODE =====
function startBotGame() {
  mode     = 'bot';
  myColor  = 'w';
  gameId   = null;
  flipped  = false;
  currentBoardEl = boardEl;

  const fmt = FORMATS.find((f) => f.t === selectedFormat) || FORMATS[2];
  const is960 = selectedVariant === 'chess960';
  gameModeLabelEl.textContent = `${fmt.n} · ${fmt.label}${is960 ? ' · 960' : ''}`;

  oppAvatarEl.textContent = '♟';
  oppAvatarEl.style.backgroundImage = 'none';
  oppAvatarEl.style.fontSize = '28px';
  oppAvatarEl.style.alignItems = 'flex-end';
  oppNameEl.textContent   = 'Stockfish';
  oppRatingEl.textContent = '2400';
  btnNewGameEl.classList.remove('hidden');

  chess = new Chess();
  if (is960) {
    const fen960 = generateChess960Fen();
    chess.load(fen960);
  }
  startGameCommon();
}

document.getElementById('btn-new-game').addEventListener('click', () => {
  if (mode === 'bot') startBotGame();
});

// ===== SHARED GAME SETUP =====
function startGameCommon() {
  selectedSquare    = null;
  legalTargets      = [];
  lastMove          = null;
  botThinking       = false;
  resigned          = false;
  drawnByAgreement  = false;
  timedOut          = false;
  onlineEnded       = false;
  capturedByPlayer  = [];
  capturedByOpponent= [];
  timeLeft = { w: gameTimeSeconds, b: gameTimeSeconds };

  hideMessage();
  applyProfileToUI();
  renderBoard();
  renderCaptured();
  renderHistory();
  updateMoveCounter();
  updateSideStatus();
  showScreen(screenGameEl);
  startTimer();
}

document.getElementById('btn-flip').addEventListener('click', () => {
  flipped = !flipped;
  renderBoard();
});

document.getElementById('btn-resign').addEventListener('click', () => {
  if (isGameOver()) return;
  if (mode === 'online') { socket.emit('resign', { gameId }); return; }
  resigned = true;
  stopTimer();
  showMessage(`Вы сдались. Победили ${colorLabel(opponentColor(myColor))}.`);
  updateSideStatus();
  recordGameResult('loss', 'Stockfish', 'бот');
});

document.getElementById('btn-draw').addEventListener('click', () => {
  if (isGameOver()) return;
  if (mode === 'online') {
    socket.emit('offer_draw', { gameId });
    showMessage('Предложение ничьей отправлено…');
    setTimeout(() => { if (!isGameOver()) hideMessage(); }, 2500);
    return;
  }
  drawnByAgreement = true;
  stopTimer();
  showMessage('Ничья по соглашению.');
  updateSideStatus();
  recordGameResult('draw', 'Stockfish', 'бот');
});

// ===== BOARD RENDERING =====
function renderBoard() {
  currentBoardEl.innerHTML = '';
  const board = chess.board();
  const checkSquare = findKingInCheckSquare();
  const rowOrder = flipped ? [...Array(8).keys()].reverse() : [...Array(8).keys()];
  const colOrder = flipped ? [...Array(8).keys()].reverse() : [...Array(8).keys()];

  for (const r of rowOrder) {
    for (const c of colOrder) {
      const square = FILES[c] + RANKS[r];
      const light  = (r + c) % 2 === 0;
      const isHighlighted = lastMove && (square === lastMove.from || square === lastMove.to);
      const theme  = BOARD_THEMES[profile.theme] || BOARD_THEMES.classic;

      let bg;
      if (isHighlighted) bg = light ? theme.hlLight : theme.hlDark;
      else               bg = light ? theme.light   : theme.dark;

      const cell = document.createElement('div');
      cell.className      = 'sq';
      cell.style.background = bg;
      cell.dataset.square = square;

      if (square === selectedSquare)  cell.style.boxShadow = 'inset 0 0 0 3px rgba(20,20,20,.5)';
      if (square === checkSquare)     cell.style.boxShadow = 'inset 0 0 0 3px #ff4444';

      const isLeftCol    = c === colOrder[0];
      const isBottomRow  = r === rowOrder[rowOrder.length - 1];
      const labelColor   = light ? 'rgba(20,20,20,.4)' : 'rgba(20,20,20,.3)';

      if (isLeftCol) {
        const rankLabel = document.createElement('span');
        rankLabel.className   = 'sq-rank-label';
        rankLabel.style.color = labelColor;
        rankLabel.textContent = RANKS[r];
        cell.appendChild(rankLabel);
      }
      if (isBottomRow) {
        const fileLabel = document.createElement('span');
        fileLabel.className   = 'sq-file-label';
        fileLabel.style.color = labelColor;
        fileLabel.textContent = FILES[c];
        cell.appendChild(fileLabel);
      }

      const piece = board[r][c];
      if (piece) {
        const span = document.createElement('span');
        span.className = `sq-piece piece-sprite p-${piece.color}${piece.type}`;
        cell.appendChild(span);
      }

      const targetMove = legalTargets.find((m) => m.to === square);
      if (targetMove) {
        const hint = document.createElement('div');
        hint.className = targetMove.captured ? 'sq-capture-ring' : 'sq-move-dot';
        cell.appendChild(hint);
      }

      cell.addEventListener('click', () => {
        if (mode === 'puzzle') onPuzzleSquareClick(square);
        else onSquareClick(square);
      });
      currentBoardEl.appendChild(cell);
    }
  }
}

function findKingInCheckSquare() {
  if (!chess.in_check()) return null;
  const turnColor = chess.turn();
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.type === 'k' && p.color === turnColor) return FILES[c] + RANKS[r];
    }
  }
  return null;
}

// ===== CLICK-TO-MOVE =====
function onSquareClick(square) {
  if (botThinking || isGameOver()) return;
  if (chess.turn() !== myColor) return;
  const piece = chess.get(square);
  if (selectedSquare) {
    const move = legalTargets.find((m) => m.to === square);
    if (move) { makeMove(selectedSquare, square); return; }
    if (piece && piece.color === chess.turn()) { selectSquare(square); }
    else { clearSelection(); renderBoard(); }
    return;
  }
  if (piece && piece.color === chess.turn()) selectSquare(square);
}

function selectSquare(square) {
  selectedSquare = square;
  legalTargets   = chess.moves({ square, verbose: true });
  renderBoard();
}

function clearSelection() {
  selectedSquare = null;
  legalTargets   = [];
}

function makeMove(from, to) {
  if (mode === 'online') {
    clearSelection();
    renderBoard();
    socket.emit('make_move', { gameId, from, to, promotion: 'q' });
    return;
  }
  const move = chess.move({ from, to, promotion: 'q' });
  if (!move) return;
  lastMove = { from: move.from, to: move.to };
  recordCapture(move);
  clearSelection();
  afterMove();
  if (handleGameEnd()) return;
  if (chess.turn() === 'b') {
    botThinking = true;
    updateSideStatus();
    setTimeout(makeBotMove, 600);
  }
}

function recordCapture(move) {
  if (!move.captured) return;
  if (move.color === myColor) capturedByPlayer.push(move.captured);
  else                        capturedByOpponent.push(move.captured);
}

// ===== BOT AI =====
function makeBotMove() {
  const move = pickBotMove();
  botThinking = false;
  if (!move) return;
  const applied = chess.move({ from: move.from, to: move.to, promotion: 'q' });
  lastMove = { from: applied.from, to: applied.to };
  recordCapture(applied);
  afterMove();
  handleGameEnd();
}

function pickBotMove() {
  const moves = chess.moves({ verbose: true });
  if (moves.length === 0) return null;
  const blunderChance = (8 - difficulty) / 8 * 0.6;
  if (Math.random() < blunderChance) return moves[Math.floor(Math.random() * moves.length)];
  let best = null, bestScore = -Infinity;
  for (const move of moves) {
    let score = 0;
    if (move.captured)          score += PIECE_VALUE[move.captured] * 10;
    if (move.flags.includes('p')) score += 8;
    score += Math.random();
    if (score > bestScore) { bestScore = score; best = move; }
  }
  return best;
}

function afterMove() {
  renderBoard();
  renderCaptured();
  renderHistory();
  updateMoveCounter();
  updateSideStatus();
  renderTimers();
}

// ===== CAPTURED PIECES + MATERIAL =====
function renderCaptured() {
  oppCapturedEl.innerHTML = capturedByOpponent
    .map((t) => `<span class="captured-piece piece-sprite p-${myColor}${t}"></span>`).join('');
  playerCapturedEl.innerHTML = capturedByPlayer
    .map((t) => `<span class="captured-piece piece-sprite p-${opponentColor(myColor)}${t}"></span>`).join('');
  const diff = capturedByPlayer.reduce((s, t) => s + PIECE_VALUE[t], 0)
             - capturedByOpponent.reduce((s, t) => s + PIECE_VALUE[t], 0);
  materialDiffEl.textContent = diff > 0 ? `+${diff}` : '';
}

// ===== MOVE HISTORY =====
function renderHistory() {
  const history = chess.history();
  movesListEl.innerHTML = '';
  for (let i = 0; i < history.length; i += 2) {
    const moveNo   = i / 2 + 1;
    const white    = history[i]     || '';
    const black    = history[i + 1] || '';
    const lastIsBlack = i >= history.length - 2 && history.length % 2 === 0;
    const lastIsWhite = i >= history.length - 2 && history.length % 2 === 1;
    const row = document.createElement('div');
    row.className = 'move-row';
    const noSpan    = document.createElement('span');
    noSpan.className = 'move-no';
    noSpan.textContent = `${moveNo}.`;
    const whiteSpan = document.createElement('span');
    whiteSpan.className = 'move-cell' + (lastIsWhite ? ' move-cell-active' : '');
    whiteSpan.textContent = white;
    const blackSpan = document.createElement('span');
    blackSpan.className = 'move-cell' + (lastIsBlack ? ' move-cell-active' : '');
    blackSpan.textContent = black;
    row.appendChild(noSpan);
    row.appendChild(whiteSpan);
    row.appendChild(blackSpan);
    movesListEl.appendChild(row);
  }
  movesListEl.scrollTop = movesListEl.scrollHeight;
}

function updateMoveCounter() {
  const fullMoveNo = Math.floor(chess.history().length / 2) + 1;
  moveCounterEl.textContent = `Move ${fullMoveNo}`;
}

// ===== STATUS =====
function opponentColor(color) { return color === 'w' ? 'b' : 'w'; }
function sideName(color)      { return color === 'w' ? 'Белые' : 'Чёрные'; }
function colorLabel(color) {
  const isMe  = color === myColor;
  const who   = mode === 'bot' ? (isMe ? 'вы' : 'Stockfish') : (isMe ? 'вы' : 'соперник');
  return `${sideName(color)} (${who})`;
}

function updateSideStatus() {
  if (isGameOver()) {
    playerStatusEl.textContent = 'Game over';
    playerDotEl.style.background  = '#b9b2c9';
    playerDotEl.style.animation   = 'none';
    oppStatusEl.textContent = mode === 'bot' ? `Компьютер · ${selectedDiff}` : 'Game over';
    return;
  }
  if (botThinking) {
    oppStatusEl.textContent    = 'Думает…';
    playerStatusEl.textContent = 'Ход соперника';
    playerDotEl.style.background = '#b9b2c9';
    playerDotEl.style.animation  = 'none';
    return;
  }
  oppStatusEl.textContent = mode === 'bot' ? `Компьютер · ${selectedDiff}` : 'Онлайн';
  if (chess.turn() === myColor) {
    playerStatusEl.textContent   = chess.in_check() ? 'Ваш ход — Шах!' : 'Ваш ход';
    playerDotEl.style.background = '#ffd24a';
    playerDotEl.style.animation  = 'tickpulse 1.4s ease-in-out infinite';
  } else {
    playerStatusEl.textContent   = 'Ход соперника';
    playerDotEl.style.background = '#b9b2c9';
    playerDotEl.style.animation  = 'none';
  }
}

function isGameOver() {
  return chess.game_over() || resigned || drawnByAgreement || timedOut || onlineEnded;
}

function handleGameEnd() {
  if (resigned || drawnByAgreement || timedOut || onlineEnded) return true;
  if (!chess.game_over()) return false;
  stopTimer();
  let text, result;
  if (chess.in_checkmate()) {
    const winnerColor = chess.turn() === 'w' ? 'b' : 'w';
    text   = `Мат! Победили ${colorLabel(winnerColor)}.`;
    result = winnerColor === myColor ? 'win' : 'loss';
  } else if (chess.in_stalemate()) {
    text = 'Пат — ничья.'; result = 'draw';
  } else if (chess.in_threefold_repetition()) {
    text = 'Ничья (троекратное повторение).'; result = 'draw';
  } else if (chess.insufficient_material()) {
    text = 'Ничья (недостаточно материала).'; result = 'draw';
  } else {
    text = 'Ничья.'; result = 'draw';
  }
  showMessage(text);
  updateSideStatus();
  recordGameResult(result, mode === 'bot' ? 'Stockfish' : 'соперник', mode === 'bot' ? 'бот' : 'онлайн');
  return true;
}

function showMessage(text) { gameMessageEl.textContent = text; gameMessageEl.style.display = 'block'; }
function hideMessage()     { gameMessageEl.style.display = 'none'; }

// ===== GAME CLOCK =====
function startTimer() {
  stopTimer();
  renderTimers();
  timerInterval = setInterval(tickTimer, 1000);
}
function stopTimer() {
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = null;
}
function tickTimer() {
  if (isGameOver()) { stopTimer(); return; }
  const turn = chess.turn();
  timeLeft[turn] -= 1;
  if (timeLeft[turn] <= 0) {
    timeLeft[turn] = 0;
    renderTimers();
    handleTimeout(turn);
    return;
  }
  renderTimers();
}
function handleTimeout(turn) {
  if (isGameOver()) return;
  if (mode === 'online') { stopTimer(); socket.emit('timeout', { gameId, color: turn }); return; }
  stopTimer();
  clearSelection();
  renderBoard();
  const winnerColor = opponentColor(turn);
  showMessage(`Время вышло! Победили ${colorLabel(winnerColor)}.`);
  timedOut = true;
  updateSideStatus();
  recordGameResult(winnerColor === myColor ? 'win' : 'loss', 'Stockfish', 'бот');
}
function renderTimers() {
  playerClockEl.textContent  = formatTime(timeLeft[myColor]);
  oppClockEl.textContent     = formatTime(timeLeft[opponentColor(myColor)]);
  playerClockEl.style.color  = timeLeft[myColor] <= 30 ? '#ff4444' : '#141414';
  oppClockEl.style.color     = '#141414';
}
function formatTime(seconds) {
  const m = Math.floor(seconds / 60).toString().padStart(2, '0');
  const s = (seconds % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

// ===== TASKS SCREEN =====
const TASKS_TOTAL        = 15;
const TASKS_PROGRESS_KEY = 'chess_task_progress';
let taskProgress = loadJSON(TASKS_PROGRESS_KEY, { completed: 0 });
let activeTaskLevel = null;

const TASK_LEVELS = [
  { section: 'НОВИЧОК' },
  { n: 1,  title: 'Мат в 1 ход',       sub: 'Найди мат за один ход'       },
  { n: 2,  title: 'Вилка',              sub: 'Атака двух фигур'            },
  { n: 3,  title: 'Связка',             sub: 'Обездвижь фигуру'            },
  { n: 4,  title: 'Открытый шах',       sub: 'Раскрой линию атаки'         },
  { section: 'СРЕДНИЙ' },
  { n: 5,  title: 'Мат в 2 хода',       sub: 'Двухходовая комбинация'      },
  { n: 6,  title: 'Двойной удар',       sub: 'Одновременная атака'         },
  { n: 7,  title: 'Жертва фигуры',      sub: 'Материал за инициативу'      },
  { n: 8,  title: 'Спёртый мат',        sub: 'Король без выхода'           },
  { n: 9,  title: 'Пешечный прорыв',    sub: 'Проведи в ферзи'             },
  { n: 10, title: 'Цугцванг',           sub: 'Любой ход проигрывает'       },
  { n: 11, title: 'Мат в 2 хода II',    sub: 'Сложнее предыдущего'         },
  { n: 12, title: 'Мат в 3 хода',       sub: 'Форсированный мат'           },
  { section: 'ЭКСПЕРТ' },
  { n: 13, title: 'Атака Кидда',        sub: 'Дебютная ловушка'            },
  { n: 14, title: 'Итальянская игра',   sub: 'Разыграй дебют'              },
  { n: 15, title: 'Жертва ладьи',       sub: 'Стратегическая жертва'       },
];

function renderTasksList() {
  const list = document.getElementById('tasks-list');
  if (!list) return;
  list.innerHTML = '';

  const currentLevel = taskProgress.completed + 1;
  document.getElementById('tasks-completed-count').textContent = taskProgress.completed;
  document.getElementById('tasks-total-count').textContent = `/${TASKS_TOTAL} уровней`;
  document.getElementById('tasks-progress-fill').style.width =
    `${Math.round((taskProgress.completed / TASKS_TOTAL) * 100)}%`;

  TASK_LEVELS.forEach((item) => {
    if (item.section) {
      const label = document.createElement('div');
      label.className   = 'task-section-label';
      label.textContent = item.section;
      list.appendChild(label);
      return;
    }

    const level = item.n;
    const st    = level < currentLevel ? 'done' : level === currentLevel ? 'current' : 'locked';

    const card = document.createElement('div');
    card.className = `task-card ${st}`;

    const badge = document.createElement('div');
    badge.className = `task-badge ${st}`;
    badge.textContent = st === 'done' ? '✓' : st === 'current' ? String(level) : '—';

    const info = document.createElement('div');
    info.className = 'task-info';
    info.innerHTML = `
      <div class="task-title${st === 'locked' ? ' locked' : ''}">${item.title}</div>
      <div class="task-sub${st === 'locked'   ? ' locked' : ''}">${item.sub}</div>
    `;

    const status = document.createElement('div');
    status.className = 'task-status';
    if (st === 'done')    { status.textContent = '★★★'; status.style.color = '#ffd24a'; }
    else if (st === 'current') { status.textContent = 'Играть →'; status.style.color = '#141414'; }
    else                  { status.textContent = '🔒'; status.style.color = '#9a92b0'; }

    card.appendChild(badge);
    card.appendChild(info);
    card.appendChild(status);

    if (st !== 'locked') {
      card.addEventListener('click', () => openTaskLevel(level));
    }

    list.appendChild(card);
  });
}

function openTaskLevel(level) {
  activeTaskLevel = level;
  document.getElementById('btn-puzzle-to-menu').textContent = '← Уровни';
  document.getElementById('puzzle-title').textContent = `Уровень ${level}`;
  showScreen(screenPuzzleEl);
  loadNextPuzzle();
}

function completeActiveTaskLevel() {
  if (activeTaskLevel === taskProgress.completed + 1) {
    taskProgress.completed = activeTaskLevel;
    saveJSON(TASKS_PROGRESS_KEY, taskProgress);
  }
}

document.getElementById('mode-puzzle').addEventListener('click', () => {
  renderTasksList();
  showScreen(screenTasksEl);
});

// ===== PUZZLES =====
const puzzleBoardEl      = document.getElementById('puzzle-board');
const puzzleBoardWrapEl  = document.getElementById('puzzle-board-wrap');
const puzzleStarsEl      = document.getElementById('puzzle-stars');
const puzzleDescriptionEl= document.getElementById('puzzle-description');
const puzzleStatusEl     = document.getElementById('puzzle-status');
const puzzleStatsEl      = document.getElementById('puzzle-stats');
const puzzleHistoryEl    = document.getElementById('puzzle-history');
const btnPuzzleActionEl  = document.getElementById('btn-puzzle-action');
const btnPuzzleRevealEl  = document.getElementById('btn-puzzle-reveal');

let puzzleSolution      = [];
let puzzleStep          = 0;
let puzzleActive        = false;
let puzzleRevealed      = false;
let puzzleSolvedCount   = 0;
let puzzleAttemptsCount = 0;
let puzzleHistoryList   = [];
let puzzleAutoplayTimer = null;

function uciToMove(uci) {
  const from = uci.slice(0, 2);
  const to   = uci.slice(2, 4);
  const promotion = uci.length > 4 ? uci[4] : undefined;
  return promotion ? { from, to, promotion } : { from, to };
}

function starString(n) { return '★'.repeat(n) + '☆'.repeat(5 - n); }

document.getElementById('btn-puzzle-to-menu').addEventListener('click', () => {
  clearTimeout(puzzleAutoplayTimer);
  if (activeTaskLevel !== null) {
    activeTaskLevel = null;
    document.getElementById('btn-puzzle-to-menu').textContent = '← Menu';
    renderTasksList();
    showScreen(screenTasksEl);
  } else {
    showScreen(screenMenuEl);
  }
});

btnPuzzleActionEl.addEventListener('click', () => {
  if (puzzleActive) return;
  if (activeTaskLevel !== null && btnPuzzleActionEl.dataset.action === 'next-level') {
    activeTaskLevel = null;
    document.getElementById('btn-puzzle-to-menu').textContent = '← Menu';
    renderTasksList();
    showScreen(screenTasksEl);
    return;
  }
  loadNextPuzzle();
});

btnPuzzleRevealEl.addEventListener('click', () => {
  if (!puzzleActive) return;
  clearTimeout(puzzleAutoplayTimer);
  puzzleRevealed = true;
  clearSelection();
  while (puzzleStep < puzzleSolution.length) {
    const mv = uciToMove(puzzleSolution[puzzleStep]);
    const applied = chess.move({ from: mv.from, to: mv.to, promotion: mv.promotion || 'q' });
    if (!applied) break;
    lastMove = { from: applied.from, to: applied.to };
    puzzleStep += 1;
  }
  renderBoard();
  finishPuzzle('revealed');
});

async function loadNextPuzzle() {
  clearTimeout(puzzleAutoplayTimer);
  puzzleActive = false;
  delete btnPuzzleActionEl.dataset.action;
  btnPuzzleActionEl.disabled  = true;
  btnPuzzleActionEl.textContent = 'Загрузка…';
  btnPuzzleRevealEl.classList.add('hidden');
  puzzleStatusEl.textContent = '';

  let data;
  try {
    const res = await fetch('/api/puzzle');
    if (!res.ok) throw new Error(`bad status ${res.status}`);
    data = await res.json();
  } catch (e) {
    btnPuzzleActionEl.disabled  = false;
    btnPuzzleActionEl.textContent = 'Повторить';
    btnPuzzleActionEl.classList.remove('hidden');
    puzzleDescriptionEl.textContent = 'Не удалось загрузить задачу';
    puzzleStarsEl.style.color      = '#d4cce6';
    puzzleStatusEl.textContent     = 'Проверьте подключение к интернету.';
    puzzleStatusEl.style.color     = '#ff4444';
    puzzleBoardWrapEl.classList.add('hidden');
    return;
  }

  mode       = 'puzzle';
  chess      = new Chess();
  chess.load(data.fen);
  myColor    = data.sideToMove;
  flipped    = myColor === 'b';
  currentBoardEl = puzzleBoardEl;
  selectedSquare = null;
  legalTargets   = [];
  lastMove       = null;

  puzzleSolution      = data.solution;
  puzzleStep          = 0;
  puzzleActive        = true;
  puzzleRevealed      = false;
  puzzleAttemptsCount += 1;

  puzzleDescriptionEl.textContent = data.description;
  puzzleStarsEl.textContent       = starString(data.stars);
  puzzleStarsEl.style.color       = '#ffd24a';
  puzzleStatusEl.textContent      = 'Ваш ход';
  puzzleStatusEl.style.color      = 'rgba(20,20,20,.5)';
  puzzleBoardWrapEl.classList.remove('hidden');
  btnPuzzleActionEl.classList.add('hidden');
  btnPuzzleActionEl.disabled  = false;
  btnPuzzleRevealEl.classList.remove('hidden');

  updatePuzzleStats();
  renderBoard();
}

function onPuzzleSquareClick(square) {
  if (!puzzleActive || puzzleRevealed) return;
  if (chess.turn() !== myColor) return;
  const piece = chess.get(square);
  if (selectedSquare) {
    const move = legalTargets.find((m) => m.to === square);
    if (move) { attemptPuzzleMove(selectedSquare, square); return; }
    if (piece && piece.color === chess.turn()) { selectSquare(square); }
    else { clearSelection(); renderBoard(); }
    return;
  }
  if (piece && piece.color === chess.turn()) selectSquare(square);
}

function attemptPuzzleMove(from, to) {
  const expected = uciToMove(puzzleSolution[puzzleStep]);
  const applied  = chess.move({ from, to, promotion: 'q' });
  if (!applied) return;
  const correct = applied.from === expected.from && applied.to === expected.to;
  if (!correct) {
    chess.undo();
    clearSelection();
    renderBoard();
    puzzleStatusEl.textContent = 'Неверно ✗ Попробуйте другой ход.';
    puzzleStatusEl.style.color = '#ff4444';
    return;
  }
  lastMove = { from: applied.from, to: applied.to };
  clearSelection();
  puzzleStep += 1;
  puzzleStatusEl.textContent = 'Верно! ✓';
  puzzleStatusEl.style.color = '#5fb848';
  renderBoard();
  if (puzzleStep >= puzzleSolution.length) { finishPuzzle('solved'); return; }
  puzzleAutoplayTimer = setTimeout(() => {
    const reply = uciToMove(puzzleSolution[puzzleStep]);
    const appliedReply = chess.move({ from: reply.from, to: reply.to, promotion: reply.promotion || 'q' });
    if (appliedReply) { lastMove = { from: appliedReply.from, to: appliedReply.to }; puzzleStep += 1; }
    renderBoard();
    if (puzzleStep >= puzzleSolution.length) { finishPuzzle('solved'); }
    else { puzzleStatusEl.textContent = 'Верно! ✓ Ваш ход'; puzzleStatusEl.style.color = 'rgba(20,20,20,.5)'; }
  }, 550);
}

function finishPuzzle(result) {
  puzzleActive = false;
  if (result === 'solved') {
    puzzleSolvedCount += 1;
    puzzleStatusEl.textContent = 'Верно! ✓ Задача решена.';
    puzzleStatusEl.style.color = '#5fb848';
  } else {
    puzzleStatusEl.textContent = 'Решение показано.';
    puzzleStatusEl.style.color = 'rgba(20,20,20,.5)';
  }
  addPuzzleHistoryEntry(result);
  updatePuzzleStats();
  btnPuzzleRevealEl.classList.add('hidden');
  btnPuzzleActionEl.classList.remove('hidden');
  if (activeTaskLevel !== null && result === 'solved') {
    completeActiveTaskLevel();
    btnPuzzleActionEl.textContent   = 'Уровни →';
    btnPuzzleActionEl.dataset.action = 'next-level';
  } else if (activeTaskLevel !== null) {
    btnPuzzleActionEl.textContent = 'Попробовать снова';
    delete btnPuzzleActionEl.dataset.action;
  } else {
    btnPuzzleActionEl.textContent = 'Следующая задача →';
    delete btnPuzzleActionEl.dataset.action;
  }
}

function addPuzzleHistoryEntry(result) {
  puzzleHistoryList.unshift({
    description: puzzleDescriptionEl.textContent,
    stars:  puzzleStarsEl.textContent,
    result,
    time:   new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
  });
  renderPuzzleHistory();
}

function renderPuzzleHistory() {
  puzzleHistoryEl.innerHTML = puzzleHistoryList.map((entry) => {
    const icon  = entry.result === 'solved'
      ? '<span style="color:#5fb848;">✓</span>'
      : '<span style="color:rgba(20,20,20,.4);">↷</span>';
    const label = entry.result === 'solved' ? 'Решено' : 'Показано решение';
    return `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 16px;font-size:13px;font-weight:700;">
      <span>${icon} ${entry.description}</span>
      <span style="color:rgba(20,20,20,.4);font-size:11px;">${entry.stars} · ${label} · ${entry.time}</span>
    </div>`;
  }).join('');
}

function updatePuzzleStats() {
  puzzleStatsEl.textContent = `Решено: ${puzzleSolvedCount} из ${puzzleAttemptsCount}`;
}

// ===== ONLINE COUNT =====
socket.on('online_count', (count) => {
  const label = `${count} ${pluralPlayers(count)} в сети`;
  const el1 = document.getElementById('online-count-label');
  const el2 = document.getElementById('online-count-modal');
  if (el1) el1.textContent = label;
  if (el2) el2.textContent = `${count} ${pluralPlayers(count)} сейчас в сети`;
});

function pluralPlayers(n) {
  const mod10 = n % 10, mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'игрок';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return 'игрока';
  return 'игроков';
}

// ===== INIT =====
applyProfileToUI();
