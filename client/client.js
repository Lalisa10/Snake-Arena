/**
 * Client-side controller for the Snake Arena demo.
 * Responsible for:
 *   - opening the WebSocket connection and exchanging JSON messages
 *   - rendering the shared game state on a canvas in real-time
 *   - forwarding keyboard input back to the server
 */
const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');
const overlay = document.getElementById('overlay');
const scoreboardBody = document.getElementById('scoreboard-body');
const playerCountEl = document.getElementById('player-count');
const tickEl = document.getElementById('tick');
const connectionStatusEl = document.getElementById('connection-status');
const debugLogEl = document.getElementById('debug-log');

let socket;
let nickname = '';
let myPlayerId = null;
let latestState = null;
let board = { width: 800, height: 600, cellSize: 20 };
let isGameOver = false;
let audioContext = null;

function promptForNickname() {
  let name = window.prompt('Choose your nickname:', 'Player');
  if (name === null) {
    name = '';
  }
  name = name.trim();
  if (!name) {
    name = `Player${Math.floor(Math.random() * 900) + 100}`;
  }
  return name.substring(0, 20);
}

function ensureAudioContext() {
  if (!audioContext) {
    try {
      audioContext = new AudioContext();
    } catch (err) {
      console.warn('AudioContext unavailable:', err);
    }
  }
}

function playChime() {
  if (!audioContext) return;
  const duration = 0.1;
  const now = audioContext.currentTime;
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();

  oscillator.type = 'triangle';
  oscillator.frequency.value = 880;
  gain.gain.setValueAtTime(0.2, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

  oscillator.connect(gain).connect(audioContext.destination);
  oscillator.start(now);
  oscillator.stop(now + duration);
}

function updateCanvasSize(nextBoard) {
  if (!nextBoard) return;
  const desiredWidth = nextBoard.width * nextBoard.cellSize;
  const desiredHeight = nextBoard.height * nextBoard.cellSize;
  if (canvas.width !== desiredWidth || canvas.height !== desiredHeight) {
    canvas.width = desiredWidth;
    canvas.height = desiredHeight;
  }
}

function setOverlay(message) {
  if (message) {
    overlay.textContent = message;
    overlay.classList.add('visible');
  } else {
    overlay.classList.remove('visible');
  }
}

function logDebug(message) {
  debugLogEl.textContent = message;
}

function sendMessage(payload) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify(payload));
}

function applyStateUpdate(state) {
  latestState = state;
  board = state.board || board;
  updateCanvasSize(board);

  const aliveCount = state.players.filter((p) => p.alive).length;
  playerCountEl.textContent = `Players: ${aliveCount}`;
  tickEl.textContent = `Tick: ${state.tick ?? 0}`;

  const sortedPlayers = [...state.players].sort((a, b) => b.score - a.score);
  scoreboardBody.innerHTML = '';
  for (const player of sortedPlayers) {
    const row = document.createElement('tr');
    if (!player.alive) {
      row.style.opacity = '0.4';
    }
    const nameCell = document.createElement('td');
    nameCell.textContent = player.nickname;
    nameCell.style.color = player.color;
    if (player.id === myPlayerId) {
      nameCell.style.fontWeight = 'bold';
    }

    const lengthCell = document.createElement('td');
    lengthCell.textContent = player.snakeBody.length;

    const scoreCell = document.createElement('td');
    scoreCell.textContent = player.score;

    row.append(nameCell, lengthCell, scoreCell);
    scoreboardBody.appendChild(row);
  }

  if (myPlayerId) {
    const me = state.players.find((p) => p.id === myPlayerId);
    if (me && !me.alive && !isGameOver) {
      isGameOver = true;
      setOverlay('Game over! Press space to respawn.');
    }
    if (me && me.alive && isGameOver) {
      isGameOver = false;
      setOverlay('');
    }
  }
}

function handleServerEvent(message) {
  if (message.event === 'gameOver') {
    isGameOver = true;
    const reason = message.reason === 'collision' ? 'You crashed!' : 'You hit the wall!';
    setOverlay(`${reason} Press space to respawn.`);
  } else if (message.event === 'restarted') {
    isGameOver = false;
    setOverlay('');
  } else if (message.event === 'joined') {
    connectionStatusEl.textContent = `Connected as ${message.nickname}`;
  } else if (message.event === 'ateFood') {
    playChime();
  }
}

function connect() {
  const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
  socket = new WebSocket(`${protocol}://${window.location.host}`);

  socket.addEventListener('open', () => {
    connectionStatusEl.textContent = 'Connected';
    logDebug('WebSocket connected.');
  });

  socket.addEventListener('close', () => {
    connectionStatusEl.textContent = 'Disconnected';
    logDebug('Connection closed. Refresh to rejoin.');
    setOverlay('Connection lost. Refresh to rejoin.');
  });

  socket.addEventListener('error', () => {
    connectionStatusEl.textContent = 'Error';
    logDebug('A WebSocket error occurred.');
  });

  socket.addEventListener('message', (event) => {
    let data;
    try {
      data = JSON.parse(event.data);
    } catch (err) {
      console.warn('Invalid message from server:', event.data);
      return;
    }

    if (data.type === 'init') {
      myPlayerId = data.id;
      updateCanvasSize(data.board);
      sendMessage({ type: 'join', nickname });
      return;
    }

    if (data.type === 'state') {
      applyStateUpdate(data);
      return;
    }

    if (data.type === 'event') {
      handleServerEvent(data);
    }
  });
}

/**
 * Render loop: runs independently of the server tick so the canvas stays smooth.
 * Always uses the most recent state snapshot we received from the server.
 */
function render() {
  requestAnimationFrame(render);

  ctx.fillStyle = '#05070c';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (!latestState) {
    return;
  }

  const { cellSize } = board;

  // Draw a faint grid for orientation.
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.12)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= canvas.width; x += cellSize) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, canvas.height);
    ctx.stroke();
  }
  for (let y = 0; y <= canvas.height; y += cellSize) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(canvas.width, y + 0.5);
    ctx.stroke();
  }

  // Draw food as a glowing square.
  ctx.fillStyle = '#ef4444';
  const foodX = latestState.food.x * cellSize;
  const foodY = latestState.food.y * cellSize;
  ctx.fillRect(foodX, foodY, cellSize, cellSize);

  // Draw every snake as per the shared state snapshot.
  for (const player of latestState.players) {
    if (!player.alive || player.snakeBody.length === 0) continue;
    ctx.fillStyle = player.color;
    ctx.strokeStyle = 'rgba(5, 5, 5, 0.35)';
    ctx.lineWidth = 2;

    player.snakeBody.forEach((segment, index) => {
      const drawX = segment.x * cellSize;
      const drawY = segment.y * cellSize;
      ctx.beginPath();
      ctx.rect(drawX, drawY, cellSize, cellSize);
      ctx.fill();
      ctx.stroke();

      if (index === 0) {
        ctx.fillStyle = '#f8fafc';
        ctx.globalAlpha = 0.8;
        ctx.fillRect(drawX + cellSize * 0.25, drawY + cellSize * 0.25, cellSize * 0.5, cellSize * 0.5);
        ctx.globalAlpha = 1;
        ctx.fillStyle = player.color;
      }
    });
  }
}

document.addEventListener('keydown', (event) => {
  ensureAudioContext();

  const controls = {
    ArrowUp: 'UP',
    ArrowDown: 'DOWN',
    ArrowLeft: 'LEFT',
    ArrowRight: 'RIGHT',
  };

  if (event.key in controls) {
    sendMessage({ type: 'move', direction: controls[event.key] });
    event.preventDefault();
    return;
  }

  if (event.code === 'Space') {
    if (isGameOver) {
      sendMessage({ type: 'restart' });
    }
    event.preventDefault();
  }
});

nickname = promptForNickname();
connect();
render();
