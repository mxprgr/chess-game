const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { Chess } = require('chess.js');
const { randomUUID } = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));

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

io.on('connection', (socket) => {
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

server.listen(PORT, () => {
  console.log(`Chess server running on port ${PORT}`);
});
