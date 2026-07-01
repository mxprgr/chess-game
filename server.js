const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { Chess } = require('chess.js');
const { randomUUID } = require('crypto');
const { TelegramBot } = require('node-telegram-bot-api');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

// Never hardcode the bot token here — set TELEGRAM_BOT_TOKEN as an
// environment variable on the host (e.g. Railway's Variables tab).
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const PUBLIC_URL = process.env.PUBLIC_URL || 'https://chess-game-production-f6d1.up.railway.app';

app.use(express.static(path.join(__dirname, 'public')));

// ===== Telegram bot: /start sends a button that opens this app as a Telegram Web App =====
const telegramStatus = { tokenSet: Boolean(TELEGRAM_BOT_TOKEN), publicUrl: PUBLIC_URL, botUsername: null, lastError: null };

if (TELEGRAM_BOT_TOKEN) {
  try {
    const bot = new TelegramBot(TELEGRAM_BOT_TOKEN, { polling: true });

    // node-telegram-bot-api is an EventEmitter — an unhandled 'error' event
    // crashes the whole Node process, taking the rest of the server down
    // with it. These two handlers just log instead.
    bot.on('error', (err) => {
      telegramStatus.lastError = err.message;
      console.error('Telegram bot error:', err.message);
    });

    bot.on('polling_error', (err) => {
      telegramStatus.lastError = err.message;
      console.error('Telegram polling error:', err.message);
    });

    bot.getMe()
      .then((me) => {
        telegramStatus.botUsername = me.username;
        console.log(`Telegram bot started (polling) as @${me.username}.`);
      })
      .catch((err) => {
        telegramStatus.lastError = err.message;
        console.error('Telegram getMe failed — token is likely invalid/revoked:', err.message);
      });

    bot.onText(/\/start/, (msg) => {
      bot.sendMessage(msg.chat.id, 'Готовы сыграть? Жмите кнопку ниже, чтобы открыть шахматы.', {
        reply_markup: {
          inline_keyboard: [[{ text: '♞ Играть в шахматы', web_app: { url: PUBLIC_URL } }]],
        },
      }).catch((err) => {
        telegramStatus.lastError = err.message;
        console.error('Telegram sendMessage failed:', err.message);
      });
    });
  } catch (err) {
    telegramStatus.lastError = err.message;
    console.error('Telegram bot failed to initialize:', err.message);
  }
} else {
  console.log('TELEGRAM_BOT_TOKEN not set — Telegram bot disabled.');
}

// Diagnostic endpoint — never exposes the token itself, just whether it's
// configured and whether the bot could authenticate with Telegram.
app.get('/api/telegram-status', (req, res) => res.json(telegramStatus));

// ===== Matchmaking queue (FIFO, pairs of 2) =====
const waitingQueue = [];

// gameId -> { chess, players: { w: socketId, b: socketId }, status }
const games = new Map();

function opponentColor(color) {
  return color === 'w' ? 'b' : 'w';
}

function findGameBySocket(socketId) {
  for (const [gameId, game] of games) {
    if (game.players.w === socketId || game.players.b === socketId) {
      return { gameId, game };
    }
  }
  return null;
}

// ===== Puzzles (Lichess API, with a small in-memory cache) =====
const PUZZLE_CACHE_TARGET = 5;
const puzzleCache = [];
let puzzleFetchInFlight = false;

// Lichess gives the full game PGN plus `initialPly`: the position the puzzle
// starts from is reached by replaying the PGN UP TO AND INCLUDING that ply
// (verified empirically — `puzzle.solution[0]` is already the first move the
// *solver* must find from that exact position, not a pre-played setup move).
function processLichessPuzzle(data) {
  const { game, puzzle } = data;
  const moves = game.pgn.trim().split(/\s+/);
  const replay = new Chess();

  for (let i = 0; i <= puzzle.initialPly; i++) {
    if (!moves[i]) break;
    replay.move(moves[i]);
  }

  const rating = puzzle.rating;
  const stars = rating < 1200 ? 1 : rating < 1500 ? 2 : rating < 1800 ? 3 : rating < 2200 ? 4 : 5;

  let description = 'Найдите лучший ход';
  const mateTheme = (puzzle.themes || []).find((t) => /^mateIn\d+$/.test(t));
  if (mateTheme) {
    const n = mateTheme.match(/\d+/)[0];
    description = `Мат в ${n} ход${n === '1' ? '' : 'а'}`;
  }

  return {
    id: puzzle.id,
    fen: replay.fen(),
    sideToMove: replay.turn(),
    solution: puzzle.solution,
    rating,
    stars,
    description,
  };
}

async function fetchLichessPuzzle() {
  const res = await fetch('https://lichess.org/api/puzzle/next');
  if (!res.ok) throw new Error(`Lichess API responded ${res.status}`);
  const data = await res.json();
  return processLichessPuzzle(data);
}

async function refillPuzzleCache() {
  if (puzzleFetchInFlight) return;
  puzzleFetchInFlight = true;
  try {
    while (puzzleCache.length < PUZZLE_CACHE_TARGET) {
      puzzleCache.push(await fetchLichessPuzzle());
    }
  } catch (e) {
    console.error('Failed to refill puzzle cache:', e.message);
  } finally {
    puzzleFetchInFlight = false;
  }
}

refillPuzzleCache();

app.get('/api/puzzle', async (req, res) => {
  try {
    let puzzle;
    if (puzzleCache.length === 0) {
      puzzle = await fetchLichessPuzzle();
    } else {
      puzzle = puzzleCache.shift();
    }
    res.json(puzzle);
    refillPuzzleCache(); // top the cache back up in the background
  } catch (e) {
    console.error('Puzzle fetch failed:', e.message);
    res.status(502).json({ error: 'puzzle_unavailable' });
  }
});

function broadcastOnlineCount() {
  io.emit('online_count', io.sockets.sockets.size);
}

io.on('connection', (socket) => {
  broadcastOnlineCount();

  socket.on('join_queue', () => {
    if (!waitingQueue.includes(socket.id)) {
      waitingQueue.push(socket.id);
    }

    if (waitingQueue.length >= 2) {
      const idA = waitingQueue.shift();
      const idB = waitingQueue.shift();

      const gameId = randomUUID();
      const chess = new Chess();
      const aIsWhite = Math.random() < 0.5;
      const players = aIsWhite ? { w: idA, b: idB } : { w: idB, b: idA };
      games.set(gameId, { chess, players, status: 'ongoing' });

      const socketA = io.sockets.sockets.get(idA);
      const socketB = io.sockets.sockets.get(idB);

      if (socketA) {
        socketA.join(gameId);
        socketA.emit('game_start', { gameId, color: players.w === idA ? 'w' : 'b', fen: chess.fen() });
      }
      if (socketB) {
        socketB.join(gameId);
        socketB.emit('game_start', { gameId, color: players.w === idB ? 'w' : 'b', fen: chess.fen() });
      }
    } else {
      socket.emit('queue_update', { count: waitingQueue.length, needed: 2 });
    }
  });

  socket.on('leave_queue', () => {
    const idx = waitingQueue.indexOf(socket.id);
    if (idx !== -1) waitingQueue.splice(idx, 1);
    socket.emit('queue_left');
  });

  socket.on('make_move', ({ gameId, from, to, promotion }) => {
    const game = games.get(gameId);
    if (!game || game.status !== 'ongoing') return;

    const { chess, players } = game;
    const turnColor = chess.turn();
    if (players[turnColor] !== socket.id) return; // not this player's turn

    let move;
    try {
      move = chess.move({ from, to, promotion: promotion || 'q' });
    } catch (e) {
      move = null;
    }

    if (!move) {
      socket.emit('move_rejected', { reason: 'illegal' });
      return;
    }

    io.to(gameId).emit('move_made', {
      move: { from: move.from, to: move.to, captured: move.captured || null, color: move.color },
      fen: chess.fen(),
    });

    if (chess.isGameOver()) {
      game.status = 'finished';
      io.to(gameId).emit('game_ended', { reason: 'board' });
    }
  });

  socket.on('resign', ({ gameId }) => {
    const game = games.get(gameId);
    if (!game || game.status !== 'ongoing') return;

    game.status = 'finished';
    const resignerColor = game.players.w === socket.id ? 'w' : 'b';
    io.to(gameId).emit('game_ended', {
      reason: 'resign',
      winnerColor: opponentColor(resignerColor),
    });
  });

  socket.on('offer_draw', ({ gameId }) => {
    const game = games.get(gameId);
    if (!game || game.status !== 'ongoing') return;

    const offererColor = game.players.w === socket.id ? 'w' : 'b';
    const opponentId = game.players[opponentColor(offererColor)];
    const opponentSocket = io.sockets.sockets.get(opponentId);
    if (opponentSocket) opponentSocket.emit('draw_offered');
  });

  socket.on('accept_draw', ({ gameId }) => {
    const game = games.get(gameId);
    if (!game || game.status !== 'ongoing') return;

    game.status = 'finished';
    io.to(gameId).emit('game_ended', { reason: 'draw' });
  });

  socket.on('timeout', ({ gameId, color }) => {
    const game = games.get(gameId);
    if (!game || game.status !== 'ongoing') return;

    game.status = 'finished';
    io.to(gameId).emit('game_ended', { reason: 'timeout', winnerColor: opponentColor(color) });
  });

  socket.on('disconnect', () => {
    broadcastOnlineCount();
    const idx = waitingQueue.indexOf(socket.id);
    if (idx !== -1) waitingQueue.splice(idx, 1);

    const found = findGameBySocket(socket.id);
    if (found && found.game.status === 'ongoing') {
      found.game.status = 'finished';
      const myColor = found.game.players.w === socket.id ? 'w' : 'b';
      const opponentId = found.game.players[opponentColor(myColor)];
      const opponentSocket = io.sockets.sockets.get(opponentId);
      if (opponentSocket) opponentSocket.emit('opponent_disconnected');
    }
  });
});

process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err));
process.on('uncaughtException', (err) => console.error('Uncaught exception:', err));

server.listen(PORT, () => {
  console.log(`Chess server running on port ${PORT}`);
});
