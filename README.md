# Snake Arena

Real-time multiplayer Snake built to demonstrate two-way communication over WebSockets. The Node.js server owns the game state and broadcasts updates to plain HTML/Canvas clients 10 times a second.

## Features
- Multiplayer arena: every connected browser controls its own snake.
- Server-authoritative simulation with collision detection and food spawning.
- WebSocket heartbeat (ping/pong) to keep connections alive for cloud deploys.
- Lightweight UI: Canvas board, scoreboard, player overlay, and sound cue on food.

## Quick Start

### Requirements
- Node.js 18+ (LTS recommended)
- npm (bundled with Node)

### Install Dependencies
```bash
npm install express ws
```

### Run the Server
```bash
node server/server.js
```

The server hosts both the WebSocket endpoint (`ws://localhost:3000`) and the static client files. Open <http://localhost:3000> in one or more browser tabs to play.

## Gameplay
- Enter a nickname when prompted.
- Use the arrow keys to steer; your snake moves automatically every tick.
- Eat the red square to grow and score points.
- Collide with a wall or snake to die; press spacebar to respawn.

## Project Layout
```
client/
  index.html   # UI markup and inline styles
  client.js    # WebSocket handling, rendering, controls
server/
  server.js    # Express static server + ws game loop
README.md
```

## How It Works
- **Networking**: `ws` manages WebSocket connections. Messages include `init`, periodic `state` snapshots, and `event` notifications (game over, restart, food).
- **Game Loop**: `server/server.js` advances the world every 100 ms, resolves collisions, and spawns food/snakes on demand.
- **Rendering**: `client/client.js` keeps the canvas smooth with `requestAnimationFrame`, drawing the most recent snapshot while showing HUD stats.
- **Heartbeat**: A 30 s ping/pong interval prevents idle disconnects, making the app ready for platforms such as Render or Heroku (enable TLS to upgrade to `wss://`).

## Deploying
Set `PORT` via environment variable if required by your hosting provider. Serve over HTTPS to allow browsers to upgrade to secure WebSockets (`wss://`).

---
Enjoy demoing real-time gameplay—open a few tabs and watch the snakes compete!***
