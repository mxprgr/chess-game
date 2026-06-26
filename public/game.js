const socket = io();

const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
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

// ===== SCREENS =====
const screenMenuEl = document.getElementById('screen-menu');
const screenWaitingEl = document.getElementById('screen-waiting');
const screenGameEl = document.getElementById('screen-game');
const difficultyModalEl = document.getElementById('difficulty-modal');
const difficultyLevelsEl = document.getElementById('difficulty-levels');
const queueCounterEl = document.getElementById('queue-counter');

function showScreen(el) {
  [screenMenuEl, screenWaitingEl, screenGameEl].forEach((s) => s.classList.add('hidden'));
  el.classList.remove('hidden');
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
// "Задачи" пока без действий.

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
});

socket.on('opponent_disconnected', () => {
  if (mode !== 'online' || onlineEnded) return;
  onlineEnded = true;
  stopTimer();
  showMessage('Соперник отключился от игры. Вы победили.');
  updateSideStatus();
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
});

// ===== BOARD RENDERING =====
function renderBoard() {
  boardEl.innerHTML = '';
  const board = chess.board();
  const checkSquare = findKingInCheckSquare();

  const rowOrder = flipped ? [...Array(8).keys()].reverse() : [...Array(8).keys()];
  const colOrder = flipped ? [...Array(8).keys()].reverse() : [...Array(8).keys()];

  for (const r of rowOrder) {
    for (const c of colOrder) {
      const square = FILES[c] + RANKS[r];
      const light = (r + c) % 2 === 0;
      const isHighlighted = lastMove && (square === lastMove.from || square === lastMove.to);

      let bg;
      if (isHighlighted) bg = light ? '#d8c78c' : '#6f6440';
      else bg = light ? '#e9e2cf' : '#5d574b';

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
        span.className = 'sq-piece';
        span.textContent = GLYPH[piece.type];
        if (piece.color === 'w') {
          span.style.color = '#f4efe4';
          span.style.textShadow = '0 2px 3px rgba(0,0,0,.40), 0 1px 0 rgba(0,0,0,.25)';
          span.style.webkitTextStroke = '0.6px rgba(60,52,42,.28)';
        } else {
          span.style.color = '#2a2620';
          span.style.textShadow = '0 1px 0 rgba(245,240,228,.22), 0 2px 4px rgba(0,0,0,.30)';
          span.style.webkitTextStroke = '0.5px rgba(0,0,0,.15)';
        }
        cell.appendChild(span);
      }

      const targetMove = legalTargets.find((m) => m.to === square);
      if (targetMove) {
        const hint = document.createElement('div');
        hint.className = targetMove.captured ? 'sq-capture-ring' : 'sq-move-dot';
        cell.appendChild(hint);
      }

      cell.addEventListener('click', () => onSquareClick(square));
      boardEl.appendChild(cell);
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
  oppCapturedEl.innerHTML = capturedByOpponent
    .map((t) => `<span class="captured-piece" style="color:#cdc6b8;text-shadow:0 1px 1px rgba(0,0,0,.4);">${GLYPH[t]}</span>`)
    .join('');
  playerCapturedEl.innerHTML = capturedByPlayer
    .map((t) => `<span class="captured-piece" style="color:#7a7263;text-shadow:0 1px 1px rgba(0,0,0,.3);">${GLYPH[t]}</span>`)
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
  if (chess.in_checkmate()) {
    const winnerColor = chess.turn() === 'w' ? 'b' : 'w';
    text = `Мат! Победили ${colorLabel(winnerColor)}.`;
  } else if (chess.in_stalemate()) {
    text = 'Пат — ничья.';
  } else if (chess.in_threefold_repetition()) {
    text = 'Ничья (троекратное повторение).';
  } else if (chess.insufficient_material()) {
    text = 'Ничья (недостаточно материала).';
  } else if (chess.in_draw()) {
    text = 'Ничья.';
  } else {
    text = 'Игра завершена.';
  }

  showMessage(text);
  updateSideStatus();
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

// ===== INIT =====
// The menu screen is shown by default (see index.html); a match only
// starts once a difficulty is picked (bot) or a queue pairing happens (online).
