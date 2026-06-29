const socket = io();

const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'];
const GAME_TIME_SECONDS = 10 * 60; // 10 minutes per player for the whole game

// ===== STATE =====
let chess = new Chess();
let mode = 'bot'; // 'bot' | 'online'
let myColor = 'w'; // which color the human at this browser plays
let gameId = null; // online match id assigned by the server
let selectedSquare = null;
let legalTargets = [];
let lastMove = null; // { from, to } for highlight
let flipped = false;
let botThinking = false;
let resigned = false;
let drawnByAgreement = false;
let timedOut = false;
let onlineEnded = false; // game_ended / opponent_disconnected received from server
let capturedByPlayer = []; // pieces captured by me (the human at this browser)
let capturedByOpponent = []; // my pieces captured by the opponent
let timeLeft = { w: GAME_TIME_SECONDS, b: GAME_TIME_SECONDS };
let timerInterval = null;
let difficulty = 4; // 1 (weakest) – 8 (strongest), chosen from the menu modal

// ===== ELEMENTS =====
const boardEl = document.getElementById('board');
let currentBoardEl = boardEl; // renderBoard()/clicks target this — swapped to the puzzle board in puzzle mode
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
const difficultyModalEl = document.getElementById('difficulty-modal');
const difficultyLevelsEl = document.getElementById('difficulty-levels');
const queueCounterEl = document.getElementById('queue-counter');

const screenProfileEl = document.getElementById('screen-profile');

function showScreen(el) {
  [screenMenuEl, screenWaitingEl, screenGameEl, screenPuzzleEl, screenProfileEl].forEach((s) => s.classList.add('hidden'));
  el.classList.remove('hidden');
}

// ===== PROFILE: nickname, avatar, board theme, stats, recent games, friends =====
const BOARD_THEMES = {
  classic: { name: 'Классика', light: '#e9e2cf', dark: '#5d574b', hlLight: '#d8c78c', hlDark: '#6f6440' },
  walnut: { name: 'Орех', light: '#e8d2a6', dark: '#7b4f33', hlLight: '#d9c069', hlDark: '#8a623f' },
  forest: { name: 'Лес', light: '#ebe7d6', dark: '#4f6b4a', hlLight: '#cfe08a', hlDark: '#5f7e52' },
  ocean: { name: 'Океан', light: '#e3edf2', dark: '#3a6478', hlLight: '#bfe0ea', hlDark: '#4d7d92' },
  slate: { name: 'Графит', light: '#d9d6d0', dark: '#3c3c40', hlLight: '#c9c2a8', hlDark: '#54544f' },
};

const PROFILE_KEY = 'chess_profile';
const STATS_KEY = 'chess_stats';
const RECENT_KEY = 'chess_recent';
const FRIENDS_KEY = 'chess_friends';

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) {
    return fallback;
  }
}

function saveJSON(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

let profile = loadJSON(PROFILE_KEY, { nickname: 'maple_sente', rating: 2188, avatar: null, theme: 'classic' });
let stats = loadJSON(STATS_KEY, { games: 0, wins: 0, losses: 0, draws: 0 });
let recentGames = loadJSON(RECENT_KEY, []);
let friends = loadJSON(FRIENDS_KEY, []);

// ===== TELEGRAM WEB APP =====
// Running inside Telegram (opened via the bot's "web_app" button)? Tell the
// client we're ready, expand to full height, and pull the player's Telegram
// name/photo into the profile once (only before they've set their own).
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
  if (profile.avatar) {
    el.style.backgroundImage = `url(${profile.avatar})`;
    el.textContent = '';
  } else {
    el.style.backgroundImage = 'none';
    el.textContent = initialsOf(profile.nickname);
  }
}

function applyProfileToUI() {
  document.getElementById('header-name').textContent = profile.nickname;
  document.getElementById('header-rating').textContent = profile.rating;
  applyAvatarTo(document.getElementById('header-avatar'));

  ingamePlayerNameEl.textContent = profile.nickname;
  ingamePlayerRatingEl.textContent = profile.rating;
  applyAvatarTo(ingamePlayerAvatarEl);

  document.getElementById('profile-rating').textContent = profile.rating;
  const nicknameInput = document.getElementById('nickname-input');
  if (document.activeElement !== nicknameInput) nicknameInput.value = profile.nickname;
  applyAvatarTo(document.getElementById('profile-avatar'));

  document.getElementById('stat-games').textContent = stats.games;
  document.getElementById('stat-wins').textContent = stats.wins;
  document.getElementById('stat-losses').textContent = stats.losses;
  document.getElementById('stat-draws').textContent = stats.draws;
}

function renderThemeSwatches() {
  const wrap = document.getElementById('theme-swatches');
  wrap.innerHTML = '';
  Object.keys(BOARD_THEMES).forEach((key) => {
    const t = BOARD_THEMES[key];
    const sw = document.createElement('div');
    sw.className = 'theme-swatch' + (profile.theme === key ? ' theme-swatch-active' : '');
    sw.title = t.name;
    sw.innerHTML = `<div style="background:${t.light}"></div><div style="background:${t.dark}"></div><div style="background:${t.dark}"></div><div style="background:${t.light}"></div>`;
    sw.addEventListener('click', () => {
      profile.theme = key;
      saveJSON(PROFILE_KEY, profile);
      renderThemeSwatches();
      renderBoard();
    });
    wrap.appendChild(sw);
  });
}

function renderRecentGames() {
  const list = document.getElementById('recent-games-list');
  list.innerHTML = '';
  if (recentGames.length === 0) {
    list.innerHTML = '<div style="padding:24px;text-align:center;color:#7e766a;font-size:13px;">Пока нет сыгранных партий</div>';
    return;
  }
  recentGames.slice().reverse().forEach((g) => {
    const row = document.createElement('div');
    row.className = 'recent-game-row';
    const resultColor = g.result === 'win' ? '#6fae9a' : g.result === 'loss' ? '#c75c4f' : '#e0a857';
    const resultLabel = g.result === 'win' ? 'Победа' : g.result === 'loss' ? 'Поражение' : 'Ничья';
    row.innerHTML = `
      <span style="color:#cfc7b9;">vs ${g.opponent} <span style="color:#7e766a;font-size:11px;">(${g.mode})</span></span>
      <span style="font-weight:700;color:${resultColor};">${resultLabel}</span>
      <span style="color:#7e766a;font-family:'JetBrains Mono',monospace;font-size:12px;">${g.date}</span>
    `;
    list.appendChild(row);
  });
}

function renderFriends() {
  const list = document.getElementById('friends-list');
  list.innerHTML = '';
  if (friends.length === 0) {
    list.innerHTML = '<div style="padding:12px 4px;text-align:center;color:#7e766a;font-size:13px;">Список друзей пуст</div>';
    return;
  }
  friends.forEach((name, idx) => {
    const row = document.createElement('div');
    row.className = 'friend-row';
    row.innerHTML = `<span>${name}</span>`;
    const removeBtn = document.createElement('span');
    removeBtn.textContent = '✕';
    removeBtn.style.cursor = 'pointer';
    removeBtn.style.color = '#8a8275';
    removeBtn.addEventListener('click', () => {
      friends.splice(idx, 1);
      saveJSON(FRIENDS_KEY, friends);
      renderFriends();
    });
    row.appendChild(removeBtn);
    list.appendChild(row);
  });
}

document.getElementById('profile-trigger').addEventListener('click', () => {
  renderThemeSwatches();
  renderRecentGames();
  renderFriends();
  applyProfileToUI();
  showScreen(screenProfileEl);
});

document.getElementById('btn-profile-to-menu').addEventListener('click', () => {
  showScreen(screenMenuEl);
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

document.getElementById('tab-btn-recent').addEventListener('click', () => {
  document.getElementById('tab-btn-recent').classList.add('profile-tab-active');
  document.getElementById('tab-btn-recent').style.color = '#f4efe4';
  document.getElementById('tab-btn-friends').classList.remove('profile-tab-active');
  document.getElementById('tab-btn-friends').style.color = '#8a8275';
  document.getElementById('tab-panel-recent').classList.remove('hidden');
  document.getElementById('tab-panel-friends').classList.add('hidden');
});

document.getElementById('tab-btn-friends').addEventListener('click', () => {
  document.getElementById('tab-btn-friends').classList.add('profile-tab-active');
  document.getElementById('tab-btn-friends').style.color = '#f4efe4';
  document.getElementById('tab-btn-recent').classList.remove('profile-tab-active');
  document.getElementById('tab-btn-recent').style.color = '#8a8275';
  document.getElementById('tab-panel-friends').classList.remove('hidden');
  document.getElementById('tab-panel-recent').classList.add('hidden');
});

document.getElementById('btn-add-friend').addEventListener('click', () => {
  const input = document.getElementById('friend-name-input');
  const name = input.value.trim();
  if (!name) return;
  friends.push(name);
  saveJSON(FRIENDS_KEY, friends);
  input.value = '';
  renderFriends();
});

function recordGameResult(result, opponentName, modeLabel) {
  stats.games += 1;
  if (result === 'win') stats.wins += 1;
  else if (result === 'loss') stats.losses += 1;
  else stats.draws += 1;
  saveJSON(STATS_KEY, stats);

  recentGames.push({
    opponent: opponentName,
    result,
    mode: modeLabel,
    date: new Date().toLocaleDateString('ru-RU'),
  });
  if (recentGames.length > 30) recentGames.shift();
  saveJSON(RECENT_KEY, recentGames);
}

function opponentColor(color) {
  return color === 'w' ? 'b' : 'w';
}

function sideName(color) {
  return color === 'w' ? 'Белые' : 'Чёрные';
}

function colorLabel(color) {
  const isMe = color === myColor;
  const who = mode === 'bot' ? (isMe ? 'вы' : 'Stockfish') : (isMe ? 'вы' : 'соперник');
  return `${sideName(color)} (${who})`;
}

// ===== DIFFICULTY MODAL (bot mode) =====
const DIFFICULTY_LABELS = {
  1: 'Новичок', 2: 'Новичок', 3: 'Любитель', 4: 'Любитель',
  5: 'Опытный', 6: 'Опытный', 7: 'Мастер', 8: 'Гроссмейстер',
};

for (let level = 1; level <= 8; level++) {
  const btn = document.createElement('button');
  btn.className = 'difficulty-btn';
  btn.innerHTML = `${level}<span>${DIFFICULTY_LABELS[level]}</span>`;
  btn.addEventListener('click', () => {
    difficulty = level;
    difficultyModalEl.classList.add('hidden');
    startBotGame();
  });
  difficultyLevelsEl.appendChild(btn);
}

document.getElementById('mode-bot').addEventListener('click', () => {
  difficultyModalEl.classList.remove('hidden');
});
document.getElementById('btn-cancel-difficulty').addEventListener('click', () => {
  difficultyModalEl.classList.add('hidden');
});

// ===== ONLINE MATCHMAKING =====
document.getElementById('mode-online').addEventListener('click', () => {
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

socket.on('queue_left', () => {
  showScreen(screenMenuEl);
});

socket.on('game_start', ({ gameId: gid, color, fen }) => {
  gameId = gid;
  mode = 'online';
  myColor = color;
  flipped = color === 'b';
  currentBoardEl = boardEl;

  gameModeLabelEl.textContent = '10 MIN · vs PLAYER';
  oppAvatarEl.textContent = 'OP';
  oppNameEl.textContent = 'Opponent';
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

socket.on('move_rejected', () => {
  clearSelection();
  renderBoard();
});

socket.on('draw_offered', () => {
  if (window.confirm('Соперник предлагает ничью. Принять?')) {
    socket.emit('accept_draw', { gameId });
  }
});

socket.on('game_ended', ({ reason, winnerColor }) => {
  if (mode !== 'online' || onlineEnded || reason === 'board') return;
  // 'board' (checkmate/stalemate/etc.) is already detected locally from the
  // synced FEN in move_made — only resign/draw/timeout need this event.

  onlineEnded = true;
  stopTimer();
  clearSelection();
  renderBoard();

  let text;
  if (reason === 'resign') text = `${colorLabel(winnerColor)} победили — соперник сдался.`;
  else if (reason === 'draw') text = 'Ничья по соглашению.';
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
  showMessage('Соперник отключился от игры. Вы победили.');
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

// ===== BOT MODE START =====
function startBotGame() {
  mode = 'bot';
  myColor = 'w';
  gameId = null;
  flipped = false;
  currentBoardEl = boardEl;

  gameModeLabelEl.textContent = '10 MIN · vs COMPUTER';
  oppAvatarEl.textContent = 'AI';
  oppNameEl.textContent = 'Stockfish';
  oppRatingEl.textContent = '2400';
  btnNewGameEl.classList.remove('hidden');

  chess = new Chess();
  startGameCommon();
}

document.getElementById('btn-new-game').addEventListener('click', () => {
  if (mode === 'bot') startBotGame();
});

// ===== SHARED GAME SETUP =====
function startGameCommon() {
  selectedSquare = null;
  legalTargets = [];
  lastMove = null;
  botThinking = false;
  resigned = false;
  drawnByAgreement = false;
  timedOut = false;
  onlineEnded = false;
  capturedByPlayer = [];
  capturedByOpponent = [];
  timeLeft = { w: GAME_TIME_SECONDS, b: GAME_TIME_SECONDS };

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

  if (mode === 'online') {
    socket.emit('resign', { gameId });
    return;
  }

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
    showMessage('Предложение ничьей отправлено соперникy…');
    setTimeout(() => {
      if (!isGameOver()) hideMessage();
    }, 2500);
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
      const light = (r + c) % 2 === 0;
      const isHighlighted = lastMove && (square === lastMove.from || square === lastMove.to);
      const theme = BOARD_THEMES[profile.theme] || BOARD_THEMES.classic;

      let bg;
      if (isHighlighted) bg = light ? theme.hlLight : theme.hlDark;
      else bg = light ? theme.light : theme.dark;

      const cell = document.createElement('div');
      cell.className = 'sq';
      cell.style.background = bg;
      cell.dataset.square = square;

      if (square === selectedSquare) {
        cell.style.boxShadow = 'inset 0 0 0 3px #e0a857';
      }
      if (square === checkSquare) {
        cell.style.boxShadow = 'inset 0 0 0 3px #c75c4f';
      }

      // Rank label on the leftmost displayed column, file label on bottom displayed row.
      const isLeftCol = c === colOrder[0];
      const isBottomRow = r === rowOrder[rowOrder.length - 1];
      const labelColor = light ? '#9a9078' : '#cdc6b3';

      if (isLeftCol) {
        const rankLabel = document.createElement('span');
        rankLabel.className = 'sq-rank-label';
        rankLabel.style.color = labelColor;
        rankLabel.textContent = RANKS[r];
        cell.appendChild(rankLabel);
      }
      if (isBottomRow) {
        const fileLabel = document.createElement('span');
        fileLabel.className = 'sq-file-label';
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
      if (p && p.type === 'k' && p.color === turnColor) {
        return FILES[c] + RANKS[r];
      }
    }
  }
  return null;
}

// ===== CLICK-TO-MOVE =====
function onSquareClick(square) {
  if (botThinking || isGameOver()) return;
  if (chess.turn() !== myColor) return; // only act on your own turn

  const piece = chess.get(square);

  if (selectedSquare) {
    const move = legalTargets.find((m) => m.to === square);
    if (move) {
      makeMove(selectedSquare, square);
      return;
    }
    if (piece && piece.color === chess.turn()) {
      selectSquare(square);
    } else {
      clearSelection();
      renderBoard();
    }
    return;
  }

  if (piece && piece.color === chess.turn()) {
    selectSquare(square);
  }
}

function selectSquare(square) {
  selectedSquare = square;
  legalTargets = chess.moves({ square, verbose: true });
  renderBoard();
}

function clearSelection() {
  selectedSquare = null;
  legalTargets = [];
}

function makeMove(from, to) {
  if (mode === 'online') {
    // Server-authoritative: send the move and wait for the broadcasted
    // 'move_made' to actually update the board (avoids local/server desync).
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
  if (move.color === myColor) {
    capturedByPlayer.push(move.captured); // I captured an opponent's piece
  } else {
    capturedByOpponent.push(move.captured); // opponent captured my piece
  }
}

// ===== BOT AI (greedy: prefer best capture, otherwise random) =====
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

  // Lower difficulty = higher chance of ignoring the best move and
  // playing a random legal one instead (a simple "blunder rate").
  const blunderChance = (8 - difficulty) / 8 * 0.6;
  if (Math.random() < blunderChance) {
    return moves[Math.floor(Math.random() * moves.length)];
  }

  let best = null;
  let bestScore = -Infinity;

  for (const move of moves) {
    let score = 0;
    if (move.captured) score += PIECE_VALUE[move.captured] * 10;
    if (move.flags.includes('p')) score += 8;
    score += Math.random();

    if (score > bestScore) {
      bestScore = score;
      best = move;
    }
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
  // capturedByOpponent are MY pieces (myColor) the opponent took; capturedByPlayer
  // are the OPPONENT's pieces I took — render each tray in its real chess color.
  oppCapturedEl.innerHTML = capturedByOpponent
    .map((t) => `<span class="captured-piece piece-sprite p-${myColor}${t}"></span>`)
    .join('');
  playerCapturedEl.innerHTML = capturedByPlayer
    .map((t) => `<span class="captured-piece piece-sprite p-${opponentColor(myColor)}${t}"></span>`)
    .join('');

  const playerMaterial = capturedByPlayer.reduce((sum, t) => sum + PIECE_VALUE[t], 0);
  const oppMaterial = capturedByOpponent.reduce((sum, t) => sum + PIECE_VALUE[t], 0);
  const diff = playerMaterial - oppMaterial;
  materialDiffEl.textContent = diff > 0 ? `+${diff}` : '';
}

// ===== MOVE HISTORY =====
function renderHistory() {
  const history = chess.history();
  movesListEl.innerHTML = '';

  for (let i = 0; i < history.length; i += 2) {
    const moveNo = i / 2 + 1;
    const white = history[i] || '';
    const black = history[i + 1] || '';
    const isLastRow = i >= history.length - 2;
    const lastIsBlack = isLastRow && history.length % 2 === 0;
    const lastIsWhite = isLastRow && history.length % 2 === 1;

    const row = document.createElement('div');
    row.className = 'move-row';
    row.style.background = (moveNo % 2 === 0) ? 'rgba(255,255,255,.012)' : 'transparent';

    const noSpan = document.createElement('span');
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
function updateSideStatus() {
  if (isGameOver()) {
    playerStatusEl.textContent = 'Game over';
    playerStatusEl.style.color = '#7e766a';
    playerDotEl.style.background = '#5e5749';
    playerDotEl.style.animation = 'none';
    oppStatusEl.textContent = mode === 'bot' ? `Computer · Level ${difficulty}` : 'Game over';
    return;
  }

  if (botThinking) {
    oppStatusEl.textContent = 'Thinking…';
    playerStatusEl.textContent = 'Opponent’s move';
    playerStatusEl.style.color = '#7e766a';
    playerDotEl.style.background = '#5e5749';
    playerDotEl.style.animation = 'none';
    return;
  }

  oppStatusEl.textContent = mode === 'bot' ? `Computer · Level ${difficulty}` : 'Online';

  if (chess.turn() === myColor) {
    playerStatusEl.textContent = chess.in_check() ? 'Your move — Check!' : 'Your move';
    playerStatusEl.style.color = '#e0a857';
    playerDotEl.style.background = '#e0a857';
    playerDotEl.style.animation = 'tickpulse 1.4s ease-in-out infinite';
  } else {
    playerStatusEl.textContent = 'Opponent’s move';
    playerStatusEl.style.color = '#7e766a';
    playerDotEl.style.background = '#5e5749';
    playerDotEl.style.animation = 'none';
  }
}

function isGameOver() {
  return chess.game_over() || resigned || drawnByAgreement || timedOut || onlineEnded;
}

function handleGameEnd() {
  if (resigned || drawnByAgreement || timedOut || onlineEnded) return true;
  if (!chess.game_over()) return false;

  stopTimer();

  let text;
  let result;
  if (chess.in_checkmate()) {
    const winnerColor = chess.turn() === 'w' ? 'b' : 'w';
    text = `Мат! Победили ${colorLabel(winnerColor)}.`;
    result = winnerColor === myColor ? 'win' : 'loss';
  } else if (chess.in_stalemate()) {
    text = 'Пат — ничья.';
    result = 'draw';
  } else if (chess.in_threefold_repetition()) {
    text = 'Ничья (троекратное повторение).';
    result = 'draw';
  } else if (chess.insufficient_material()) {
    text = 'Ничья (недостаточно материала).';
    result = 'draw';
  } else if (chess.in_draw()) {
    text = 'Ничья.';
    result = 'draw';
  } else {
    text = 'Игра завершена.';
    result = 'draw';
  }

  showMessage(text);
  updateSideStatus();
  recordGameResult(result, mode === 'bot' ? 'Stockfish' : 'соперник', mode === 'bot' ? 'бот' : 'онлайн');
  return true;
}

function showMessage(text) {
  gameMessageEl.textContent = text;
  gameMessageEl.style.display = 'block';
}

function hideMessage() {
  gameMessageEl.style.display = 'none';
}

// ===== GAME CLOCK (10 min per player for the whole game, like a real chess
// clock — only the side on move counts down; running out loses on time) =====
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
  if (isGameOver()) {
    stopTimer();
    return;
  }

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

// Time runs out: that side loses on time, regardless of board position.
function handleTimeout(turn) {
  if (isGameOver()) return;

  if (mode === 'online') {
    stopTimer();
    socket.emit('timeout', { gameId, color: turn });
    return;
  }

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
  playerClockEl.textContent = formatTime(timeLeft[myColor]);
  oppClockEl.textContent = formatTime(timeLeft[opponentColor(myColor)]);
  playerClockEl.style.color = timeLeft[myColor] <= 30 ? '#c75c4f' : '#f4efe4';
  oppClockEl.style.color = timeLeft[opponentColor(myColor)] <= 30 ? '#c75c4f' : '#6f685c';
}

function formatTime(seconds) {
  const m = Math.floor(seconds / 60).toString().padStart(2, '0');
  const s = (seconds % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

// ===== PUZZLES =====
const puzzleBoardEl = document.getElementById('puzzle-board');
const puzzleBoardWrapEl = document.getElementById('puzzle-board-wrap');
const puzzleStarsEl = document.getElementById('puzzle-stars');
const puzzleDescriptionEl = document.getElementById('puzzle-description');
const puzzleStatusEl = document.getElementById('puzzle-status');
const puzzleStatsEl = document.getElementById('puzzle-stats');
const puzzleHistoryEl = document.getElementById('puzzle-history');
const btnPuzzleActionEl = document.getElementById('btn-puzzle-action');
const btnPuzzleRevealEl = document.getElementById('btn-puzzle-reveal');

let puzzleSolution = []; // remaining UCI moves to solve, alternating you/opponent
let puzzleStep = 0;
let puzzleActive = false; // true while a puzzle is loaded and waiting for your move
let puzzleRevealed = false;
let puzzleSolvedCount = 0;
let puzzleAttemptsCount = 0;
let puzzleHistoryList = [];
let puzzleAutoplayTimer = null;

function uciToMove(uci) {
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const promotion = uci.length > 4 ? uci[4] : undefined;
  return promotion ? { from, to, promotion } : { from, to };
}

function starString(n) {
  return '★'.repeat(n) + '☆'.repeat(5 - n);
}

document.getElementById('mode-puzzle').addEventListener('click', () => {
  showScreen(screenPuzzleEl);
});

document.getElementById('btn-puzzle-to-menu').addEventListener('click', () => {
  clearTimeout(puzzleAutoplayTimer);
  showScreen(screenMenuEl);
});

btnPuzzleActionEl.addEventListener('click', () => {
  if (puzzleActive) return; // visible only when no attempt is in progress
  loadNextPuzzle();
});

btnPuzzleRevealEl.addEventListener('click', () => {
  if (!puzzleActive) return;
  clearTimeout(puzzleAutoplayTimer);
  puzzleRevealed = true;
  clearSelection();

  // Replay every remaining solution move instantly so the player sees the answer.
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
  btnPuzzleActionEl.disabled = true;
  btnPuzzleActionEl.textContent = 'Загрузка…';
  btnPuzzleRevealEl.classList.add('hidden');
  puzzleStatusEl.textContent = '';

  let data;
  try {
    const res = await fetch('/api/puzzle');
    if (!res.ok) throw new Error(`bad status ${res.status}`);
    data = await res.json();
  } catch (e) {
    btnPuzzleActionEl.disabled = false;
    btnPuzzleActionEl.textContent = 'Повторить';
    btnPuzzleActionEl.classList.remove('hidden');
    puzzleDescriptionEl.textContent = 'Не удалось загрузить задачу';
    puzzleStarsEl.style.color = '#3a352a';
    puzzleStatusEl.textContent = 'Проверьте подключение к интернету и попробуйте снова.';
    puzzleStatusEl.style.color = '#c75c4f';
    puzzleBoardWrapEl.classList.add('hidden');
    return;
  }

  mode = 'puzzle';
  chess = new Chess();
  chess.load(data.fen);
  myColor = data.sideToMove;
  flipped = myColor === 'b';
  currentBoardEl = puzzleBoardEl;
  selectedSquare = null;
  legalTargets = [];
  lastMove = null;

  puzzleSolution = data.solution;
  puzzleStep = 0;
  puzzleActive = true;
  puzzleRevealed = false;
  puzzleAttemptsCount += 1;

  puzzleDescriptionEl.textContent = data.description;
  puzzleStarsEl.textContent = starString(data.stars);
  puzzleStarsEl.style.color = '#e0a857';
  puzzleStatusEl.textContent = 'Ваш ход';
  puzzleStatusEl.style.color = '#8a8275';
  puzzleBoardWrapEl.classList.remove('hidden');
  btnPuzzleActionEl.classList.add('hidden');
  btnPuzzleActionEl.disabled = false;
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
    if (move) {
      attemptPuzzleMove(selectedSquare, square);
      return;
    }
    if (piece && piece.color === chess.turn()) {
      selectSquare(square);
    } else {
      clearSelection();
      renderBoard();
    }
    return;
  }

  if (piece && piece.color === chess.turn()) {
    selectSquare(square);
  }
}

function attemptPuzzleMove(from, to) {
  const expected = uciToMove(puzzleSolution[puzzleStep]);
  const applied = chess.move({ from, to, promotion: 'q' });
  if (!applied) return;

  const correct = applied.from === expected.from && applied.to === expected.to;

  if (!correct) {
    chess.undo();
    clearSelection();
    renderBoard();
    puzzleStatusEl.textContent = 'Неверно ✗ Попробуйте другой ход.';
    puzzleStatusEl.style.color = '#c75c4f';
    return;
  }

  lastMove = { from: applied.from, to: applied.to };
  clearSelection();
  puzzleStep += 1;
  puzzleStatusEl.textContent = 'Верно! ✓';
  puzzleStatusEl.style.color = '#7fae6f';
  renderBoard();

  if (puzzleStep >= puzzleSolution.length) {
    finishPuzzle('solved');
    return;
  }

  // Auto-play the opponent's forced reply, then it's your move again.
  puzzleAutoplayTimer = setTimeout(() => {
    const reply = uciToMove(puzzleSolution[puzzleStep]);
    const appliedReply = chess.move({ from: reply.from, to: reply.to, promotion: reply.promotion || 'q' });
    if (appliedReply) {
      lastMove = { from: appliedReply.from, to: appliedReply.to };
      puzzleStep += 1;
    }
    renderBoard();

    if (puzzleStep >= puzzleSolution.length) {
      finishPuzzle('solved');
    } else {
      puzzleStatusEl.textContent = 'Верно! ✓ Ваш ход';
      puzzleStatusEl.style.color = '#8a8275';
    }
  }, 550);
}

function finishPuzzle(result) {
  puzzleActive = false;

  if (result === 'solved') {
    puzzleSolvedCount += 1;
    puzzleStatusEl.textContent = 'Верно! ✓ Задача решена.';
    puzzleStatusEl.style.color = '#7fae6f';
  } else {
    puzzleStatusEl.textContent = 'Решение показано.';
    puzzleStatusEl.style.color = '#8a8275';
  }

  addPuzzleHistoryEntry(result);
  updatePuzzleStats();

  btnPuzzleRevealEl.classList.add('hidden');
  btnPuzzleActionEl.textContent = 'Следующая задача →';
  btnPuzzleActionEl.classList.remove('hidden');
}

function addPuzzleHistoryEntry(result) {
  puzzleHistoryList.unshift({
    description: puzzleDescriptionEl.textContent,
    stars: puzzleStarsEl.textContent,
    result,
    time: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
  });
  renderPuzzleHistory();
}

function renderPuzzleHistory() {
  puzzleHistoryEl.innerHTML = puzzleHistoryList
    .map((entry) => {
      const icon = entry.result === 'solved'
        ? '<span style="color:#7fae6f;">✓</span>'
        : '<span style="color:#8a8275;">↷</span>';
      const label = entry.result === 'solved' ? 'Решено' : 'Показано решение';
      return `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 16px;font-size:13px;color:#cfc7b9;">
        <span>${icon} ${entry.description}</span>
        <span style="color:#9a9082;font-family:'JetBrains Mono',monospace;font-size:11px;">${entry.stars} · ${label} · ${entry.time}</span>
      </div>`;
    })
    .join('');
}

function updatePuzzleStats() {
  puzzleStatsEl.textContent = `Решено: ${puzzleSolvedCount} из ${puzzleAttemptsCount}`;
}

// ===== INIT =====
// The menu screen is shown by default (see index.html); a match only
// starts once a difficulty is picked (bot) or a queue pairing happens (online).
applyProfileToUI();
