const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const ENGINE = require('../public/engine/gameEngine.js');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const DATA_DIR = path.join(__dirname, '..', 'data', 'rooms');

fs.mkdirSync(DATA_DIR, { recursive: true });

// Active SSE subscribers per room code
const roomClients = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
};

function generateRoomCode() {
  const words = ['WOLF', 'HAWK', 'IRON', 'RUNE', 'PEAK', 'ZEUS', 'MIST', 'LION', 'OAKS', 'STAR'];
  const w = words[crypto.randomInt(0, words.length)];
  const n = crypto.randomInt(10, 99);
  return `${w}${n}`;
}

function roomFilePath(code) {
  const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!clean || clean.length > 16) return null;
  return path.join(DATA_DIR, `${clean}.json`);
}

function readRoom(code) {
  const fp = roomFilePath(code);
  if (!fp || !fs.existsSync(fp)) return null;
  try {
    return JSON.parse(fs.readFileSync(fp, 'utf8'));
  } catch {
    return null;
  }
}

function writeRoom(code, state, seatsOverride) {
  const fp = roomFilePath(code);
  if (!fp) return false;
  const existing = readRoom(code);
  const seats = seatsOverride !== undefined ? seatsOverride : ((existing && existing.seats) || {});
  const version = ((existing && typeof existing.version === 'number') ? existing.version : 0) + 1;
  const record = {
    code: code.toUpperCase(),
    updatedAt: new Date().toISOString(),
    version,
    seats,
    state,
  };
  fs.writeFileSync(fp, JSON.stringify(record));
  return record;
}

function getRoomPresence(code, record) {
  const upper = String(code || '').toUpperCase();
  const clients = roomClients.get(upper);
  const onlineClientIds = new Set();
  if (clients) {
    for (const c of clients) {
      if (c && c.clientId) onlineClientIds.add(c.clientId);
    }
  }
  const seats = (record && record.seats) || {};
  const seatStatus = {};
  for (const [pid, info] of Object.entries(seats)) {
    if (info && info.clientId) {
      seatStatus[pid] = {
        clientId: info.clientId,
        active: onlineClientIds.has(info.clientId),
      };
    }
  }
  return {
    onlineCount: clients ? clients.size : 0,
    seatStatus,
  };
}

function enrichRoomPayload(code, record, extra) {
  if (!record) return null;
  return Object.assign({}, record, {
    version: record.version || 0,
    seats: record.seats || {},
    presence: getRoomPresence(code, record),
  }, extra || null);
}

function broadcastRoom(code, record, senderClientId) {
  const clients = roomClients.get(code.toUpperCase());
  if (!clients) return;
  const payload = `data: ${JSON.stringify(enrichRoomPayload(code, record, { senderClientId: senderClientId || null }))}\n\n`;
  for (const client of clients) {
    try {
      client.res.write(payload);
    } catch {
      clients.delete(client);
    }
  }
}

function broadcastPresence(code, record) {
  const clients = roomClients.get(code.toUpperCase());
  if (!clients || !record) return;
  const payload = `data: ${JSON.stringify({
    type: 'presence',
    code: code.toUpperCase(),
    version: record.version || 0,
    seats: record.seats || {},
    presence: getRoomPresence(code, record),
  })}\n\n`;
  for (const client of clients) {
    try {
      client.res.write(payload);
    } catch {
      clients.delete(client);
    }
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 5 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  // Health check
  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, mode: 'live-and-async' });
  }

  // Create online room
  if (req.method === 'POST' && pathname === '/api/rooms') {
    try {
      const body = await readJsonBody(req);
      if (!body.state) return sendJson(res, 400, { error: 'Missing game state' });
      let code = generateRoomCode();
      while (readRoom(code)) code = generateRoomCode();
      const seats = {};
      if (body.clientId && body.hostPlayerId) {
        seats[body.hostPlayerId] = {
          clientId: String(body.clientId),
          claimedAt: new Date().toISOString(),
        };
      }
      const record = writeRoom(code, body.state, seats);
      return sendJson(res, 201, enrichRoomPayload(code, record));
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  // Room routes: /api/rooms/:code, /api/rooms/:code/state, /api/rooms/:code/events, /api/rooms/:code/horde-defense, /api/rooms/:code/claim-seat
  const roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9_-]{2,16})(?:\/(state|events|horde-defense|claim-seat))?$/);
  if (roomMatch) {
    const code = roomMatch[1].toUpperCase();
    const sub = roomMatch[2];

    if (req.method === 'GET' && !sub) {
      const record = readRoom(code);
      if (!record) return sendJson(res, 404, { error: 'Room not found' });
      return sendJson(res, 200, enrichRoomPayload(code, record));
    }

    if (req.method === 'PUT' && sub === 'state') {
      try {
        const body = await readJsonBody(req);
        if (!body.state) return sendJson(res, 400, { error: 'Missing game state' });
        const senderClientId = body.clientId ? String(body.clientId) : null;
        const existing = readRoom(code);
        if (existing && existing.state) {
          // Never let a stale push revert a human seat takeover back into a Bot
          const existingSeats = existing.seats || {};
          const prevById = new Map((existing.state.players || []).map((p) => [p.id, p]));
          if (Array.isArray(body.state.players)) {
            for (const p of body.state.players) {
              const prevP = prevById.get(p.id);
              if (p.isBot && prevP && !prevP.isBot && existingSeats[p.id] && existingSeats[p.id].clientId) {
                p.isBot = false;
              }
            }
          }
          if (existing.state.humanCaveMazeDone && !body.state.humanCaveMazeDone) {
            body.state.humanCaveMazeDone = true;
          }
        }
        const record = writeRoom(code, body.state);
        broadcastRoom(code, record, senderClientId);
        return sendJson(res, 200, { ok: true, version: record.version, updatedAt: record.updatedAt, presence: getRoomPresence(code, record) });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'POST' && sub === 'claim-seat') {
      try {
        const body = await readJsonBody(req);
        const record = readRoom(code);
        if (!record || !record.state) return sendJson(res, 404, { error: 'Room not found' });
        const { playerId, clientId, takeOverBot } = body || {};
        if (!playerId || !clientId) return sendJson(res, 400, { error: 'Missing playerId or clientId' });
        const targetPlayer = (record.state.players || []).find((p) => p.id === playerId);
        if (!targetPlayer || targetPlayer.eliminated) {
          return sendJson(res, 404, { error: 'Commander seat not available' });
        }

        const seats = Object.assign({}, record.seats || {});
        const presence = getRoomPresence(code, record);
        const existing = seats[playerId];
        if (
          existing &&
          existing.clientId &&
          existing.clientId !== String(clientId) &&
          presence.seatStatus[playerId] &&
          presence.seatStatus[playerId].active
        ) {
          return sendJson(res, 409, { error: 'That commander is already actively played by another player.' });
        }

        if (targetPlayer.isBot) {
          if (!takeOverBot) {
            return sendJson(res, 400, { error: 'That seat is controlled by a Bot.' });
          }
          targetPlayer.isBot = false;
          if (Array.isArray(record.state.logs)) {
            record.state.logs.unshift({
              turn: record.state.turn || 1,
              text: `🌐 A human commander joined and took over ${targetPlayer.name}!`,
              kind: 'turn',
            });
          }
        }

        // Release any previous seat held by this clientId so one tab doesn't lock multiple seats
        for (const [pid, s] of Object.entries(seats)) {
          if (s && s.clientId === String(clientId) && pid !== playerId) {
            delete seats[pid];
          }
        }
        seats[playerId] = {
          clientId: String(clientId),
          claimedAt: new Date().toISOString(),
        };

        const updated = writeRoom(code, record.state, seats);
        broadcastRoom(code, updated, String(clientId));
        return sendJson(res, 200, {
          ok: true,
          playerId,
          version: updated.version,
          seats: updated.seats,
          presence: getRoomPresence(code, updated),
          state: updated.state,
          updatedAt: updated.updatedAt,
        });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'POST' && sub === 'horde-defense') {
      try {
        const body = await readJsonBody(req);
        const record = readRoom(code);
        if (!record || !record.state) return sendJson(res, 404, { error: 'Room not found' });
        const { raidId, playerId, mashCount, consume } = body || {};
        if (!raidId || !playerId) return sendJson(res, 400, { error: 'Missing raidId or playerId' });
        let result = null;
        if (mashCount !== undefined && mashCount !== null) {
          result = ENGINE.resolveHordeDefense(record.state, raidId, playerId, mashCount);
        }
        if (consume) {
          ENGINE.consumeHordeRaid(record.state, raidId, playerId);
        }
        const updated = writeRoom(code, record.state);
        broadcastRoom(code, updated, body && body.clientId ? String(body.clientId) : null);
        return sendJson(res, 200, { ok: true, version: updated.version, result, state: updated.state, updatedAt: updated.updatedAt });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'GET' && sub === 'events') {
      const clientId = url.searchParams.get('clientId') || `anon_${crypto.randomBytes(4).toString('hex')}`;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(': connected\n\n');
      if (!roomClients.has(code)) roomClients.set(code, new Set());
      const entry = { res, clientId };
      roomClients.get(code).add(entry);

      const recOnJoin = readRoom(code);
      if (recOnJoin) broadcastPresence(code, recOnJoin);

      const keepAlive = setInterval(() => {
        try { res.write(': ping\n\n'); } catch {}
      }, 25000);

      req.on('close', () => {
        clearInterval(keepAlive);
        const set = roomClients.get(code);
        if (set) {
          set.delete(entry);
          if (set.size === 0) roomClients.delete(code);
        }
        const recOnLeave = readRoom(code);
        if (recOnLeave) broadcastPresence(code, recOnLeave);
      });
      return;
    }
  }

  // Static frontend files
  let relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const fullPath = path.resolve(PUBLIC_DIR, relPath);
  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  const ext = path.extname(fullPath);
  const contentType = MIME[ext] || 'application/octet-stream';
  const stat = fs.statSync(fullPath);
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (m) {
      const start = m[1] ? Math.min(Number(m[1]), stat.size - 1) : 0;
      const end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
      res.writeHead(206, {
        'Content-Type': contentType,
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
      });
      fs.createReadStream(fullPath, { start, end }).pipe(res);
      return;
    }
  }
  res.writeHead(200, {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Content-Length': stat.size,
  });
  fs.createReadStream(fullPath).pipe(res);
});

server.listen(PORT, () => {
  console.log(`Realms of Command server listening on http://localhost:${PORT}`);
});
