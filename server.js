'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const EngineModule = require('../src/engine.js');

const ROOT_DIR = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 3000);
const MAX_SEATS = 6;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

// Minimal RFC 6455 WebSocket frame encoder/decoder (zero npm dependencies)
function sendWsFrame(socket, dataObj) {
  if (!socket || socket.destroyed) return;
  const payload = Buffer.from(JSON.stringify(dataObj), 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(len, 6);
  }
  socket.write(Buffer.concat([header, payload]));
}

function attachWsDecoder(socket, onMessage, onClose) {
  let buffer = Buffer.alloc(0);

  socket.on('data', function (chunk) {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 2) {
      const firstByte = buffer[0];
      const secondByte = buffer[1];
      const opcode = firstByte & 0x0f;
      const masked = (secondByte & 0x80) !== 0;
      let payloadLen = secondByte & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buffer.length < 4) return;
        payloadLen = buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buffer.length < 10) return;
        payloadLen = buffer.readUInt32BE(6);
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (buffer.length < offset + maskLen + payloadLen) return;

      const mask = masked ? buffer.subarray(offset, offset + 4) : null;
      offset += maskLen;
      const payload = Buffer.from(buffer.subarray(offset, offset + payloadLen));
      buffer = buffer.subarray(offset + payloadLen);

      if (opcode === 0x8) {
        socket.end();
        return;
      }
      if (opcode === 0x9) {
        // Ping -> Pong
        const pong = Buffer.alloc(2);
        pong[0] = 0x8a;
        pong[1] = 0;
        socket.write(pong);
        continue;
      }
      if (masked && mask) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= mask[i % 4];
        }
      }
      if (opcode === 0x1) {
        try {
          onMessage(JSON.parse(payload.toString('utf8')));
        } catch (e) {}
      }
    }
  });

  socket.on('close', onClose);
  socket.on('error', onClose);
}

// Auto-matchmaking rooms
const rooms = new Map();

function createRoom(config) {
  const id = 'room_' + Math.random().toString(36).slice(2, 8);
  const engine = new EngineModule.PokerEngine({
    smallBlind: config.smallBlind || 10,
    bigBlind: config.bigBlind || 20,
    startingStack: config.startingStack || 2000,
  });
  const room = {
    id: id,
    engine: engine,
    clients: new Map(), // playerId -> { socket, name, avatar, stack }
    runoutTimer: null,
  };

  engine.onEvent(function (evt) {
    if (evt.type === 'ALLIN_RUNOUT_STEP') {
      clearTimeout(room.runoutTimer);
      room.runoutTimer = setTimeout(function () {
        room.engine.stepAllInRunout();
      }, 950);
    }
    broadcastRoomState(room, evt.type, evt.payload);
  });

  rooms.set(id, room);
  return room;
}

function findOrCreateOpenRoom(config) {
  for (const room of rooms.values()) {
    if (room.clients.size < MAX_SEATS) {
      return room;
    }
  }
  return createRoom(config);
}

function broadcastRoomState(room, eventType, payload) {
  for (const [playerId, client] of room.clients.entries()) {
    const snapshot = {
      mode: 'pvp',
      viewerId: playerId,
      publicState: room.engine.getPublicState(playerId),
      legalActions: room.engine.getLegalActions(playerId),
      history: room.engine.history.slice(-120),
      options: {
        smallBlind: room.engine.config.smallBlind,
        bigBlind: room.engine.config.bigBlind,
        startingStack: room.engine.config.startingStack,
      },
    };
    sendWsFrame(client.socket, {
      type: 'STATE_UPDATE',
      eventType: eventType,
      payload: payload,
      snapshot: snapshot,
      history: snapshot.history,
    });
  }
}

const server = http.createServer(function (req, res) {
  const cleanUrl = (req.url || '/').split('?')[0];
  if (cleanUrl === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('ok');
    return;
  }

  const relPath = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
  const fullPath = path.resolve(ROOT_DIR, relPath);

  const isAllowed =
    fullPath === path.join(ROOT_DIR, 'index.html') ||
    fullPath === path.join(ROOT_DIR, 'styles.css') ||
    fullPath === path.join(ROOT_DIR, 'tests.html') ||
    fullPath.startsWith(path.join(ROOT_DIR, 'src') + path.sep);

  if (!fullPath.startsWith(ROOT_DIR) || !isAllowed) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(fullPath, function (err, content) {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
});

server.on('upgrade', function (req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
  );

  let joinedRoom = null;
  let joinedPlayerId = null;

  // Keep WebSocket alive behind cloud reverse proxies (Render, Railway, etc.)
  const pingTimer = setInterval(function () {
    if (socket.destroyed) {
      clearInterval(pingTimer);
      return;
    }
    const ping = Buffer.alloc(2);
    ping[0] = 0x89;
    ping[1] = 0;
    socket.write(ping);
  }, 25000);

  attachWsDecoder(socket, function (msg) {
    if (msg.type === 'AUTO_MATCH') {
      const room = findOrCreateOpenRoom({
        smallBlind: msg.smallBlind,
        bigBlind: msg.bigBlind,
        startingStack: msg.startingStack,
      });
      joinedRoom = room;
      joinedPlayerId = msg.playerId || ('u_' + Math.random().toString(36).slice(2, 8));
      const avatars = ['👑', '🦊', '🦁', '🐼', '🐯', '⚡'];
      const avatar = avatars[room.clients.size % avatars.length];

      room.clients.set(joinedPlayerId, {
        socket: socket,
        id: joinedPlayerId,
        name: String(msg.name || 'プレイヤー').slice(0, 14),
        avatar: avatar,
        stack: room.engine.config.startingStack,
      });

      if (room.engine.street === EngineModule.STREETS.IDLE) {
        const players = Array.from(room.clients.values()).map(function (c) {
          return {
            id: c.id,
            name: c.name,
            isHuman: true,
            avatar: c.avatar,
            personality: 'human',
            stack: c.stack,
          };
        });
        room.engine.setupPlayers(players);
      } else {
        room.engine.players.push({
          id: joinedPlayerId,
          name: String(msg.name || 'プレイヤー').slice(0, 14),
          seatIndex: room.engine.players.length,
          isHuman: true,
          personality: 'human',
          avatar: avatar,
          stack: room.engine.config.startingStack,
          holeCards: [],
          bet: 0,
          totalCommitted: 0,
          folded: true,
          allIn: false,
          sittingOut: true,
          hasActed: false,
          canRaise: false,
          lastAction: null,
          lastActionText: '次ハンドから参加',
          busted: false,
        });
      }

      sendWsFrame(socket, {
        type: 'MATCH_JOINED',
        roomId: room.id,
        playerCount: room.clients.size,
      });
      broadcastRoomState(room, 'PVP_PLAYER_JOINED', { playerId: joinedPlayerId });

      if (room.clients.size >= 2 && room.engine.street === EngineModule.STREETS.IDLE) {
        setTimeout(function () {
          if (room.clients.size >= 2 && room.engine.street === EngineModule.STREETS.IDLE) {
            room.engine.startHand();
          }
        }, 700);
      }
    } else if (msg.type === 'START_HAND' && joinedRoom) {
      if (joinedRoom.clients.size >= 2) {
        joinedRoom.engine.startHand();
      }
    } else if (msg.type === 'ACTION' && joinedRoom && joinedPlayerId) {
      try {
        joinedRoom.engine.applyAction(joinedPlayerId, msg.actionType, msg.targetAmount);
      } catch (e) {}
    } else if (msg.type === 'REBUY' && joinedRoom && joinedPlayerId) {
      const target = joinedRoom.engine.players.find(function (p) { return p.id === joinedPlayerId; });
      if (target) {
        target.stack = joinedRoom.engine.config.startingStack;
        target.sittingOut = false;
        target.busted = false;
        broadcastRoomState(joinedRoom, 'REBUY', {});
      }
    }
  }, function () {
    clearInterval(pingTimer);
    if (joinedRoom && joinedPlayerId) {
      joinedRoom.clients.delete(joinedPlayerId);
      const p = joinedRoom.engine.players.find(function (pl) { return pl.id === joinedPlayerId; });
      if (p) {
        p.sittingOut = true;
        p.folded = true;
      }
      if (joinedRoom.clients.size === 0) {
        clearTimeout(joinedRoom.runoutTimer);
        rooms.delete(joinedRoom.id);
      } else {
        broadcastRoomState(joinedRoom, 'PVP_PLAYER_LEFT', { playerId: joinedPlayerId });
      }
    }
  });
});

server.listen(PORT, '0.0.0.0', function () {
  console.log('Royal Holdem Server running at http://localhost:' + PORT);
});
