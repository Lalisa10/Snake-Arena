/**
 * Real-time Snake Arena game server.
 * Uses Express for static hosting and ws for WebSocket-based game state syncing.
 */
const path = require('path');
const http = require('http');
const express = require('express');
const WebSocket = require('ws');
const { randomUUID } = require('crypto');

const PORT = process.env.PORT || 3000;
const TICK_RATE_MS = 100;
const PING_INTERVAL_MS = 30000;

const CELL_SIZE = 20;
const GRID_WIDTH = 40; // 40 cells * 20px = 800px
const GRID_HEIGHT = 30; // 30 cells * 20px = 600px

const DIRECTIONS = {
  UP: { x: 0, y: -1 },
  DOWN: { x: 0, y: 1 },
  LEFT: { x: -1, y: 0 },
  RIGHT: { x: 1, y: 0 },
};

const STARTING_LENGTH = 4;

const app = express();
app.use(express.static(path.join(__dirname, '..', 'client')));

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const sockets = new Map(); // id -> ws connection
const players = new Map(); // id -> player state object

let food = spawnFood();
let tickCount = 0;

/**
 * Generate a random color that stands out on the dark snake board.
 */
function generateColor() {
  const hue = Math.floor(Math.random() * 360);
  const saturation = 70 + Math.floor(Math.random() * 20);
  const lightness = 50 + Math.floor(Math.random() * 10);
  return `hsl(${hue}, ${saturation}%, ${lightness}%)`;
}

function coordKey({ x, y }) {
  return `${x},${y}`;
}

function getAllOccupiedCells() {
  const cells = new Set();
  for (const player of players.values()) {
    if (!player.alive) continue;
    for (const segment of player.snakeBody) {
      cells.add(coordKey(segment));
    }
  }
  return cells;
}

function randomCell() {
  return {
    x: Math.floor(Math.random() * GRID_WIDTH),
    y: Math.floor(Math.random() * GRID_HEIGHT),
  };
}

function spawnFood() {
  const occupied = getAllOccupiedCells();
  let attempt = 0;
  while (true) {
    const candidate = randomCell();
    if (!occupied.has(coordKey(candidate))) {
      return candidate;
    }
    attempt += 1;
    if (attempt > GRID_WIDTH * GRID_HEIGHT) {
      // Fallback in the extremely unlikely case where the board is full.
      return candidate;
    }
  }
}

function spawnSnake() {
  const occupied = getAllOccupiedCells();
  const directionKeys = Object.keys(DIRECTIONS);
  let attempt = 0;

  while (attempt < 1000) {
    const head = randomCell();
    const dirKey = directionKeys[Math.floor(Math.random() * directionKeys.length)];
    const direction = DIRECTIONS[dirKey];

    const newBody = [];
    let valid = true;

    for (let i = 0; i < STARTING_LENGTH; i += 1) {
      const segment = {
        x: head.x - direction.x * i,
        y: head.y - direction.y * i,
      };
      if (
        segment.x < 0 ||
        segment.y < 0 ||
        segment.x >= GRID_WIDTH ||
        segment.y >= GRID_HEIGHT ||
        occupied.has(coordKey(segment))
      ) {
        valid = false;
        break;
      }
      newBody.push(segment);
    }

    if (valid) {
      return {
        body: newBody,
        direction: dirKey,
      };
    }

    attempt += 1;
  }

  // As a fallback, drop everyone near the center moving right.
  return {
    body: [
      { x: Math.floor(GRID_WIDTH / 2), y: Math.floor(GRID_HEIGHT / 2) },
      { x: Math.floor(GRID_WIDTH / 2) - 1, y: Math.floor(GRID_HEIGHT / 2) },
      { x: Math.floor(GRID_WIDTH / 2) - 2, y: Math.floor(GRID_HEIGHT / 2) },
      { x: Math.floor(GRID_WIDTH / 2) - 3, y: Math.floor(GRID_HEIGHT / 2) },
    ],
    direction: 'RIGHT',
  };
}

function sanitizeNickname(raw) {
  if (typeof raw !== 'string') {
    return 'Player';
  }
  const trimmed = raw.trim().substring(0, 20);
  return trimmed || 'Player';
}

function createPlayer({ id, nickname }) {
  const spawn = spawnSnake();
  return {
    id,
    nickname,
    color: generateColor(),
    snakeBody: spawn.body,
    direction: spawn.direction,
    pendingDirection: spawn.direction,
    score: 0,
    alive: true,
  };
}

function broadcast(data) {
  const payload = JSON.stringify(data);
  for (const socket of wss.clients) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(payload);
    }
  }
}

function broadcastState() {
  const snapshot = {
    type: 'state',
    tick: tickCount,
    players: Array.from(players.values()).map((player) => ({
      id: player.id,
      nickname: player.nickname,
      color: player.color,
      snakeBody: player.snakeBody,
      score: player.score,
      alive: player.alive,
    })),
    food,
    board: {
      width: GRID_WIDTH,
      height: GRID_HEIGHT,
      cellSize: CELL_SIZE,
    },
  };

  broadcast(snapshot);
}

function sendToPlayer(id, message) {
  const socket = sockets.get(id);
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify(message));
}

function removePlayer(id, reason = 'disconnected') {
  const existing = players.get(id);
  if (existing) {
    players.delete(id);
    console.log(`Removed player ${existing.nickname} (${id}) due to ${reason}`);
  }
  sockets.delete(id);
}

/**
 * Main game loop: advances all living snakes and broadcasts the shared state.
 */
function gameTick() {
  tickCount += 1;
  const occupied = new Set();

  for (const player of players.values()) {
    if (!player.alive) continue;
    for (const segment of player.snakeBody) {
      occupied.add(coordKey(segment));
    }
  }

  for (const player of Array.from(players.values())) {
    if (!player.alive) continue;

    const nextDirection = player.pendingDirection || player.direction;
    const vector = DIRECTIONS[nextDirection];
    if (!vector) {
      continue;
    }

    const currentHead = player.snakeBody[0];
    const nextHead = {
      x: currentHead.x + vector.x,
      y: currentHead.y + vector.y,
    };

    const tail = player.snakeBody[player.snakeBody.length - 1];
    const tailKey = coordKey(tail);

    // Tail will move unless we eat food, so free it temporarily to allow following through.
    occupied.delete(tailKey);

    const isOutOfBounds =
      nextHead.x < 0 ||
      nextHead.y < 0 ||
      nextHead.x >= GRID_WIDTH ||
      nextHead.y >= GRID_HEIGHT;

    const headKey = coordKey(nextHead);
    const hitsSnake = occupied.has(headKey);

    if (isOutOfBounds || hitsSnake) {
      player.alive = false;
      player.snakeBody = [];
      sendToPlayer(player.id, {
        type: 'event',
        event: 'gameOver',
        reason: isOutOfBounds ? 'wall' : 'collision',
      });
      console.log(`Player ${player.nickname} (${player.id}) died (${isOutOfBounds ? 'wall' : 'collision'})`);
      continue;
    }

    player.snakeBody.unshift(nextHead);
    occupied.add(headKey);

    if (food.x === nextHead.x && food.y === nextHead.y) {
      player.score += 1;
      // Keep the tail because the snake grows.
      occupied.add(tailKey);
      food = spawnFood();
      sendToPlayer(player.id, { type: 'event', event: 'ateFood' });
    } else {
      player.snakeBody.pop();
    }

    player.direction = nextDirection;
    player.pendingDirection = null;
  }

  broadcastState();
}

/**
 * Validate requested direction changes to avoid instant reversals.
 */
function queueDirectionChange(player, requested) {
  if (!DIRECTIONS[requested]) return;

  const currentDirection = DIRECTIONS[player.direction];
  const requestedDirection = DIRECTIONS[requested];

  const isOpposite =
    currentDirection.x + requestedDirection.x === 0 &&
    currentDirection.y + requestedDirection.y === 0;

  if (isOpposite) return;

  player.pendingDirection = requested;
}

wss.on('connection', (socket) => {
  const id = randomUUID();
  socket.id = id;
  socket.isAlive = true;
  sockets.set(id, socket);

  console.log(`Client connected: ${id}`);

  socket.send(
    JSON.stringify({
      type: 'init',
      id,
      board: {
        width: GRID_WIDTH,
        height: GRID_HEIGHT,
        cellSize: CELL_SIZE,
      },
    })
  );

  socket.on('pong', () => {
    socket.isAlive = true;
  });

  socket.on('message', (data) => {
    let parsed;
    try {
      parsed = JSON.parse(data.toString());
    } catch (err) {
      console.warn(`Failed to parse message from ${id}: ${data}`);
      return;
    }

    const { type } = parsed;
    if (type === 'join') {
      const nickname = sanitizeNickname(parsed.nickname);
      let player = players.get(id);
      if (!player) {
        player = createPlayer({ id, nickname });
        players.set(id, player);
      } else {
        // Treat as restart if we already have a record for this socket.
        Object.assign(player, createPlayer({ id, nickname }));
      }
      console.log(`Player joined: ${nickname} (${id})`);
      sendToPlayer(id, { type: 'event', event: 'joined', nickname: player.nickname, color: player.color });
      broadcastState();
      return;
    }

    const player = players.get(id);
    if (!player) {
      return;
    }

    if (type === 'move') {
      queueDirectionChange(player, parsed.direction);
    } else if (type === 'restart') {
      if (player.alive) return;
      const nickname = sanitizeNickname(player.nickname);
      const fresh = createPlayer({ id, nickname });
      // Preserve existing color for continuity.
      fresh.color = player.color;
      players.set(id, fresh);
      sendToPlayer(id, { type: 'event', event: 'restarted' });
      console.log(`Player restarted: ${fresh.nickname} (${id})`);
      broadcastState();
    }
  });

  socket.on('close', () => {
    removePlayer(id, 'connection closed');
    broadcastState();
  });

  socket.on('error', (error) => {
    console.error(`Socket error for ${id}:`, error);
  });
});

setInterval(() => {
  for (const socket of wss.clients) {
    if (socket.isAlive === false) {
      socket.terminate();
      continue;
    }

    socket.isAlive = false;
    socket.ping();
  }
}, PING_INTERVAL_MS);

setInterval(gameTick, TICK_RATE_MS);

server.listen(PORT, () => {
  console.log(`Snake Arena server running at http://localhost:${PORT}`);
});
