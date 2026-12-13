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

function writeRoom(code, state) {
  const fp = roomFilePath(code);
  if (!fp) return false;
  const record = {
    code: code.toUpperCase(),
    updatedAt: new Date().toISOString(),
    state,
  };
  fs.writeFileSync(fp, JSON.stringify(record));
  return record;
}

function broadcastRoom(code, record) {
  const clients = roomClients.get(code.toUpperCase());
  if (!clients) return;
  const payload = `data: ${JSON.stringify(record)}\n\n`;
  for (const res of clients) {
    try {
      res.write(payload);
    } catch {
      clients.delete(res);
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
      const record = writeRoom(code, body.state);
      return sendJson(res, 201, record);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  // Room routes: /api/rooms/:code, /api/rooms/:code/state, /api/rooms/:code/events, /api/rooms/:code/horde-defense
  const roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9_-]{2,16})(?:\/(state|events|horde-defense))?$/);
  if (roomMatch) {
    const code = roomMatch[1].toUpperCase();
    const sub = roomMatch[2];

    if (req.method === 'GET' && !sub) {
      const record = readRoom(code);
      if (!record) return sendJson(res, 404, { error: 'Room not found' });
      return sendJson(res, 200, record);
    }

    if (req.method === 'PUT' && sub === 'state') {
      try {
        const body = await readJsonBody(req);
        if (!body.state) return sendJson(res, 400, { error: 'Missing game state' });
        const record = writeRoom(code, body.state);
        broadcastRoom(code, record);
        return sendJson(res, 200, { ok: true, updatedAt: record.updatedAt });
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
        broadcastRoom(code, updated);
        return sendJson(res, 200, { ok: true, result, state: updated.state, updatedAt: updated.updatedAt });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'GET' && sub === 'events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(': connected\n\n');
      if (!roomClients.has(code)) roomClients.set(code, new Set());
      roomClients.get(code).add(res);

      const keepAlive = setInterval(() => {
        try { res.write(': ping\n\n'); } catch {}
      }, 25000);

      req.on('close', () => {
        clearInterval(keepAlive);
        const set = roomClients.get(code);
        if (set) {
          set.delete(res);
          if (set.size === 0) roomClients.delete(code);
        }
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
