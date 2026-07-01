const path = require('path');
const fs   = require('fs');
const express = require('express');
const http    = require('http');
const { Server }    = require('socket.io');
const { Chess }     = require('chess.js');
const { randomUUID } = require('crypto');
const { TelegramBot } = require('node-telegram-bot-api');

const app    = express();
const server = http.createServer(app);
const io     = new Server(server);

const PORT       = process.env.PORT || 3000;
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const PUBLIC_URL = process.env.PUBLIC_URL || 'https://chess-game-production-f6d1.up.railway.app';

app.use(express.static(path.join(__dirname, 'public')));

// ===== USER STORE (file-backed) =====
const USERS_FILE = path.join(__dirname, 'users.json');

function loadUsers() {
  try { return JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')); }
  catch { return {}; }
}
function saveUsers() {
  try { fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2)); }
  catch (e) { console.error('saveUsers failed:', e.message); }
}

// users[tgId] = { tgId, nickname, username, chatId, avatar, theme, stats, friends, requestsIn, requestsOut }
let users = loadUsers();

// socket.id → tgId
const socketToTgId = new Map();
// tgId → socket.id (last active)
const tgIdToSocket = new Map();

function getUserByUsername(username) {
  const u = username.replace(/^@/, '').toLowerCase();
  return Object.values(users).find((p) => (p.username || '').toLowerCase() === u);
}

// ===== TELEGRAM BOT =====
const telegramStatus = { tokenSet: Boolean(TELEGRAM_BOT_TOKEN), publicUrl: PUBLIC_URL, botUsername: null, lastError: null };
let bot = null;

if (TELEGRAM_BOT_TOKEN) {
  try {
    bot = new TelegramBot(TELEGRAM_BOT_TOKEN, { polling: true });

    bot.on('error',         (err) => { telegramStatus.lastError = err.message; console.error('TG bot error:', err.message); });
    bot.on('polling_error', (err) => { telegramStatus.lastError = err.message; console.error('TG polling error:', err.message); });

    bot.getMe().then((me) => {
      telegramStatus.botUsername = me.username;
      console.log(`Telegram bot started as @${me.username}`);
    }).catch((err) => {
      telegramStatus.lastError = err.message;
      console.error('TG getMe failed:', err.message);
    });

    bot.onText(/\/start(?:\s+(.+))?/, (msg, match) => {
      const chatId = msg.chat.id;
      const param  = match[1];

      // Store chatId for Telegram users
      const tgId = String(msg.from.id);
      if (users[tgId]) {
        users[tgId].chatId = chatId;
        saveUsers();
      }

      // Handle invite deep-link: /start invite_<inviterTgId>
      if (param && param.startsWith('invite_')) {
        const inviterTgId = param.slice(7);
        const inviterSockId = tgIdToSocket.get(inviterTgId);
        if (inviterSockId) {
          const inviterSock = io.sockets.sockets.get(inviterSockId);
          if (inviterSock) {
            inviterSock.emit('invite_accepted_via_bot', { fromTgId: tgId });
          }
        }
        bot.sendMessage(chatId, '✅ Принято! Открывай игру — партия начнётся автоматически.', {
          reply_markup: { inline_keyboard: [[{ text: '♟ Открыть шахматы', web_app: { url: PUBLIC_URL } }]] },
        }).catch(() => {});
        return;
      }

      bot.sendMessage(chatId, 'Готовы сыграть? Жмите кнопку ниже, чтобы открыть шахматы.', {
        reply_markup: { inline_keyboard: [[{ text: '♞ Играть в шахматы', web_app: { url: PUBLIC_URL } }]] },
      }).catch((err) => { telegramStatus.lastError = err.message; });
    });

    bot.on('callback_query', (query) => {
      const data = query.data || '';
      if (data.startsWith('accept_invite:')) {
        const inviterTgId = data.slice(14);
        const accepterTgId = String(query.from.id);
        bot.answerCallbackQuery(query.id, { text: 'Приглашение принято!' }).catch(() => {});
        // Notify both via sockets
        const inviterSockId = tgIdToSocket.get(inviterTgId);
        if (inviterSockId) {
          const s = io.sockets.sockets.get(inviterSockId);
          if (s) s.emit('invite_accepted_via_bot', { fromTgId: accepterTgId });
        }
      }
    });

  } catch (err) {
    telegramStatus.lastError = err.message;
    console.error('Telegram bot failed to initialize:', err.message);
  }
} else {
  console.log('TELEGRAM_BOT_TOKEN not set — Telegram bot disabled.');
}

app.get('/api/telegram-status', (req, res) => res.json(telegramStatus));

// ===== MATCHMAKING =====
const waitingQueue = [];
// gameId -> { chess, players: { w, b }, status }
const games = new Map();
// private invite rooms: inviterTgId -> { inviterSocketId, chess960, timeSeconds }
const pendingInvites = new Map();

function opponentColor(color) { return color === 'w' ? 'b' : 'w'; }

function findGameBySocket(socketId) {
  for (const [gameId, game] of games) {
    if (game.players.w === socketId || game.players.b === socketId) return { gameId, game };
  }
  return null;
}

function getDisplayName(socketId) {
  const tgId = socketToTgId.get(socketId);
  return tgId && users[tgId] ? (users[tgId].nickname || users[tgId].username || 'Игрок') : 'Игрок';
}

// ===== PUZZLES =====
const PUZZLE_CACHE_TARGET = 5;
const puzzleCache = [];
let puzzleFetchInFlight = false;

function processLichessPuzzle(data) {
  const { game, puzzle } = data;
  const moves  = game.pgn.trim().split(/\s+/);
  const replay = new Chess();
  for (let i = 0; i <= puzzle.initialPly; i++) { if (!moves[i]) break; replay.move(moves[i]); }

  const rating = puzzle.rating;
  const stars  = rating < 1200 ? 1 : rating < 1500 ? 2 : rating < 1800 ? 3 : rating < 2200 ? 4 : 5;
  let description = 'Найдите лучший ход';
  const mateTheme = (puzzle.themes || []).find((t) => /^mateIn\d+$/.test(t));
  if (mateTheme) { const n = mateTheme.match(/\d+/)[0]; description = `Мат в ${n} ход${n === '1' ? '' : 'а'}`; }

  return { id: puzzle.id, fen: replay.fen(), sideToMove: replay.turn(), solution: puzzle.solution, rating, stars, description };
}

async function fetchLichessPuzzle() {
  const res = await fetch('https://lichess.org/api/puzzle/next');
  if (!res.ok) throw new Error(`Lichess API responded ${res.status}`);
  return processLichessPuzzle(await res.json());
}

async function refillPuzzleCache() {
  if (puzzleFetchInFlight) return;
  puzzleFetchInFlight = true;
  try { while (puzzleCache.length < PUZZLE_CACHE_TARGET) { puzzleCache.push(await fetchLichessPuzzle()); } }
  catch (e) { console.error('Failed to refill puzzle cache:', e.message); }
  finally { puzzleFetchInFlight = false; }
}
refillPuzzleCache();

app.get('/api/puzzle', async (req, res) => {
  try {
    const puzzle = puzzleCache.length === 0 ? await fetchLichessPuzzle() : puzzleCache.shift();
    res.json(puzzle);
    refillPuzzleCache();
  } catch (e) {
    console.error('Puzzle fetch failed:', e.message);
    res.status(502).json({ error: 'puzzle_unavailable' });
  }
});

// ===== ONLINE COUNT =====
function broadcastOnlineCount() {
  io.emit('online_count', io.sockets.sockets.size);
}

// ===== SOCKET HANDLERS =====
io.on('connection', (socket) => {
  broadcastOnlineCount();

  // ---- Profile registration ----
  socket.on('register_profile', ({ tgId, nickname, username, chatId, avatar, theme, stats }) => {
    if (!tgId) return;
    socketToTgId.set(socket.id, String(tgId));
    tgIdToSocket.set(String(tgId), socket.id);

    const id = String(tgId);
    if (!users[id]) {
      users[id] = { tgId: id, nickname: nickname || username || 'Игрок', username: username || '', chatId: chatId || null, avatar: avatar || null, theme: theme || 'classic', stats: stats || { games:0,wins:0,losses:0,draws:0 }, friends: [], requestsIn: [], requestsOut: [] };
    } else {
      if (nickname)  users[id].nickname = nickname;
      if (username)  users[id].username = username;
      if (chatId)    users[id].chatId   = chatId;
      if (avatar)    users[id].avatar   = avatar;
      if (theme)     users[id].theme    = theme;
      if (stats)     users[id].stats    = stats;
    }
    saveUsers();
    socket.emit('profile_synced', users[id]);

    // Check pending friend requests that arrived while offline
    const pending = users[id].requestsIn || [];
    if (pending.length > 0) {
      const details = pending.map((rid) => ({ tgId: rid, nickname: users[rid] ? (users[rid].nickname || users[rid].username) : rid }));
      socket.emit('pending_friend_requests', details);
    }
  });

  socket.on('save_profile_field', ({ tgId, field, value }) => {
    const id = String(tgId);
    if (!users[id]) return;
    const allowed = ['nickname','theme','stats'];
    if (!allowed.includes(field)) return;
    users[id][field] = value;
    saveUsers();
  });

  // ---- Friend system ----
  socket.on('find_user', ({ username }) => {
    const found = getUserByUsername(username);
    if (!found) { socket.emit('find_user_result', { error: 'not_found' }); return; }
    socket.emit('find_user_result', { user: { tgId: found.tgId, nickname: found.nickname, username: found.username } });
  });

  socket.on('send_friend_request', ({ toTgId }) => {
    const myTgId = socketToTgId.get(socket.id);
    if (!myTgId || !toTgId || myTgId === toTgId) return;
    const to = users[String(toTgId)];
    const me = users[myTgId];
    if (!to || !me) { socket.emit('friend_request_result', { error: 'user_not_found' }); return; }

    if (me.friends.includes(toTgId)) { socket.emit('friend_request_result', { error: 'already_friends' }); return; }
    if (!to.requestsIn.includes(myTgId)) to.requestsIn.push(myTgId);
    if (!me.requestsOut.includes(toTgId)) me.requestsOut.push(toTgId);
    saveUsers();

    // Notify target if online
    const targetSockId = tgIdToSocket.get(String(toTgId));
    if (targetSockId) {
      const s = io.sockets.sockets.get(targetSockId);
      if (s) s.emit('friend_request_received', { tgId: myTgId, nickname: me.nickname || me.username });
    }
    socket.emit('friend_request_result', { ok: true });
  });

  socket.on('accept_friend_request', ({ fromTgId }) => {
    const myTgId = socketToTgId.get(socket.id);
    if (!myTgId) return;
    const me   = users[myTgId];
    const from = users[String(fromTgId)];
    if (!me || !from) return;

    me.requestsIn   = me.requestsIn.filter((id) => id !== fromTgId);
    from.requestsOut = from.requestsOut.filter((id) => id !== myTgId);
    if (!me.friends.includes(fromTgId))   me.friends.push(fromTgId);
    if (!from.friends.includes(myTgId)) from.friends.push(myTgId);
    saveUsers();

    socket.emit('friends_updated');
    const fromSockId = tgIdToSocket.get(String(fromTgId));
    if (fromSockId) {
      const s = io.sockets.sockets.get(fromSockId);
      if (s) s.emit('friend_request_accepted', { tgId: myTgId, nickname: me.nickname || me.username });
    }
  });

  socket.on('decline_friend_request', ({ fromTgId }) => {
    const myTgId = socketToTgId.get(socket.id);
    if (!myTgId) return;
    const me   = users[myTgId];
    const from = users[String(fromTgId)];
    if (me)   me.requestsIn    = me.requestsIn.filter((id) => id !== fromTgId);
    if (from) from.requestsOut = from.requestsOut.filter((id) => id !== myTgId);
    saveUsers();
    socket.emit('friends_updated');
  });

  socket.on('remove_friend', ({ tgId: targetId }) => {
    const myTgId = socketToTgId.get(socket.id);
    if (!myTgId) return;
    const me     = users[myTgId];
    const target = users[String(targetId)];
    if (me)     me.friends     = me.friends.filter((id) => id !== targetId);
    if (target) target.friends = target.friends.filter((id) => id !== myTgId);
    saveUsers();
    socket.emit('friends_updated');
  });

  socket.on('get_friends', () => {
    const myTgId = socketToTgId.get(socket.id);
    if (!myTgId || !users[myTgId]) { socket.emit('friends_data', { friends: [], requestsIn: [], requestsOut: [] }); return; }
    const me = users[myTgId];
    const expand = (ids) => ids.map((id) => {
      const u = users[id];
      return u ? { tgId: id, nickname: u.nickname || u.username, username: u.username, online: tgIdToSocket.has(id) } : { tgId: id, nickname: id, online: false };
    });
    socket.emit('friends_data', {
      friends:     expand(me.friends || []),
      requestsIn:  expand(me.requestsIn  || []),
      requestsOut: expand(me.requestsOut || []),
    });
  });

  // ---- Friend game invite ----
  socket.on('invite_friend', ({ toTgId, chess960, timeSeconds }) => {
    const myTgId = socketToTgId.get(socket.id);
    if (!myTgId) return;
    const me     = users[myTgId];
    const friend = users[String(toTgId)];
    if (!me) return;

    // Store invite
    pendingInvites.set(myTgId, { inviterSocketId: socket.id, chess960: !!chess960, timeSeconds: timeSeconds || 300 });

    const myName = me.nickname || me.username || 'Игрок';

    // If friend is online, send socket invite
    const friendSockId = tgIdToSocket.get(String(toTgId));
    if (friendSockId) {
      const s = io.sockets.sockets.get(friendSockId);
      if (s) {
        s.emit('game_invite', { fromTgId: myTgId, fromName: myName, chess960: !!chess960, timeSeconds: timeSeconds || 300 });
        socket.emit('invite_sent', { ok: true, via: 'socket' });
        return;
      }
    }

    // Friend offline → send Telegram bot message
    if (bot && friend && friend.chatId) {
      const fmt = timeSeconds ? `${Math.round(timeSeconds/60)} мин` : '5 мин';
      const mode960 = chess960 ? ' · Шахматы 960' : '';
      bot.sendMessage(friend.chatId,
        `♟ *${myName}* приглашает тебя сыграть!\n\nФормат: ${fmt}${mode960}`,
        {
          parse_mode: 'Markdown',
          reply_markup: {
            inline_keyboard: [[
              { text: '✅ Принять', callback_data: `accept_invite:${myTgId}` },
              { text: '❌ Отклонить', callback_data: `decline_invite:${myTgId}` },
            ]],
          },
        }
      ).catch((err) => console.error('Bot invite send failed:', err.message));
      socket.emit('invite_sent', { ok: true, via: 'telegram' });
    } else {
      socket.emit('invite_sent', { ok: false, error: 'friend_offline' });
    }
  });

  socket.on('accept_game_invite', ({ fromTgId }) => {
    const invite = pendingInvites.get(String(fromTgId));
    if (!invite) return;
    pendingInvites.delete(String(fromTgId));

    const idA = invite.inviterSocketId;
    const idB = socket.id;

    const chess = new Chess();
    if (invite.chess960) {
      // Load a random 960 position (client sends FEN via join, but server generates too)
      // We'll use standard FEN for now; client handles 960 display
    }
    const gameId   = randomUUID();
    const aIsWhite = Math.random() < 0.5;
    const players  = aIsWhite ? { w: idA, b: idB } : { w: idB, b: idA };
    games.set(gameId, { chess, players, status: 'ongoing' });

    const sockA = io.sockets.sockets.get(idA);
    const sockB = io.sockets.sockets.get(idB);
    if (sockA) { sockA.join(gameId); sockA.emit('game_start', { gameId, color: players.w === idA ? 'w' : 'b', fen: chess.fen(), opponentName: getDisplayName(idB), chess960: invite.chess960, timeSeconds: invite.timeSeconds }); }
    if (sockB) { sockB.join(gameId); sockB.emit('game_start', { gameId, color: players.w === idB ? 'w' : 'b', fen: chess.fen(), opponentName: getDisplayName(idA), chess960: invite.chess960, timeSeconds: invite.timeSeconds }); }
  });

  // ---- Matchmaking ----
  socket.on('join_queue', () => {
    if (!waitingQueue.includes(socket.id)) waitingQueue.push(socket.id);

    if (waitingQueue.length >= 2) {
      const idA = waitingQueue.shift();
      const idB = waitingQueue.shift();

      const gameId   = randomUUID();
      const chess    = new Chess();
      const aIsWhite = Math.random() < 0.5;
      const players  = aIsWhite ? { w: idA, b: idB } : { w: idB, b: idA };
      games.set(gameId, { chess, players, status: 'ongoing' });

      const sockA = io.sockets.sockets.get(idA);
      const sockB = io.sockets.sockets.get(idB);

      if (sockA) { sockA.join(gameId); sockA.emit('game_start', { gameId, color: players.w === idA ? 'w' : 'b', fen: chess.fen(), opponentName: getDisplayName(idB) }); }
      if (sockB) { sockB.join(gameId); sockB.emit('game_start', { gameId, color: players.w === idB ? 'w' : 'b', fen: chess.fen(), opponentName: getDisplayName(idA) }); }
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
    if (players[chess.turn()] !== socket.id) return;

    let move;
    try { move = chess.move({ from, to, promotion: promotion || 'q' }); }
    catch { move = null; }
    if (!move) { socket.emit('move_rejected', { reason: 'illegal' }); return; }

    io.to(gameId).emit('move_made', { move: { from: move.from, to: move.to, captured: move.captured || null, color: move.color }, fen: chess.fen() });
    if (chess.isGameOver()) { game.status = 'finished'; io.to(gameId).emit('game_ended', { reason: 'board' }); }
  });

  socket.on('resign', ({ gameId }) => {
    const game = games.get(gameId);
    if (!game || game.status !== 'ongoing') return;
    game.status = 'finished';
    const resignerColor = game.players.w === socket.id ? 'w' : 'b';
    io.to(gameId).emit('game_ended', { reason: 'resign', winnerColor: opponentColor(resignerColor) });
  });

  socket.on('offer_draw', ({ gameId }) => {
    const game = games.get(gameId);
    if (!game || game.status !== 'ongoing') return;
    const offererColor = game.players.w === socket.id ? 'w' : 'b';
    const opponentId   = game.players[opponentColor(offererColor)];
    const oppSock      = io.sockets.sockets.get(opponentId);
    if (oppSock) oppSock.emit('draw_offered');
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
    const tgId = socketToTgId.get(socket.id);
    if (tgId) {
      socketToTgId.delete(socket.id);
      if (tgIdToSocket.get(tgId) === socket.id) tgIdToSocket.delete(tgId);
    }

    broadcastOnlineCount();
    const idx = waitingQueue.indexOf(socket.id);
    if (idx !== -1) waitingQueue.splice(idx, 1);

    const found = findGameBySocket(socket.id);
    if (found && found.game.status === 'ongoing') {
      found.game.status = 'finished';
      const myColor    = found.game.players.w === socket.id ? 'w' : 'b';
      const opponentId = found.game.players[opponentColor(myColor)];
      const oppSock    = io.sockets.sockets.get(opponentId);
      if (oppSock) oppSock.emit('opponent_disconnected');
    }
  });
});

process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err));
process.on('uncaughtException',  (err) => console.error('Uncaught exception:', err));

server.listen(PORT, () => console.log(`Chess server running on port ${PORT}`));
