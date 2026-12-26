'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 40 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
};

/* ------------------------------------------------------------------ */
/* Oyun durumu                                                         */
/* ------------------------------------------------------------------ */

function freshGame(series) {
  return {
    phase: 'setup',          // 'setup' | 'playing'
    board: [],
    turn: 'purple',          // 'purple' | 'yellow'
    winner: null,            // null | 'purple' | 'yellow'
    series: series || { purple: 0, yellow: 0 },
    updatedAt: Date.now()
  };
}

let game = freshGame();
const sseClients = new Set();

function broadcast() {
  game.updatedAt = Date.now();
  const payload = `data: ${JSON.stringify(game)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function other(team) {
  return team === 'purple' ? 'yellow' : 'purple';
}

/* ------------------------------------------------------------------ */
/* Haftanın Malum Olayı — arşiv                                        */
/* ------------------------------------------------------------------ */

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'olay.json');
const IMG_DIR = path.join(DATA_DIR, 'images');
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'malum2027';
const adminTokens = new Set();

let olayWeeks = {};
function loadOlay() {
  try {
    olayWeeks = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    olayWeeks = {};
  }
}
function saveOlay() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(olayWeeks, null, 2));
}
loadOlay();

function getCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    if (part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

function isAdmin(req) {
  const token = getCookie(req, 'mm_admin');
  return Boolean(token && adminTokens.has(token));
}

function saveOlayWeek(week, winner, candidates) {
  const w = Number(week);
  if (!Number.isInteger(w) || w < 1 || w > 52) return { ok: false, error: 'Geçersiz hafta.' };
  if (!Array.isArray(candidates)) return { ok: false, error: 'Geçersiz aday listesi.' };

  const clean = [];
  for (let i = 0; i < candidates.length && i < 10; i += 1) {
    const c = candidates[i] || {};
    const title = String(c.title || '').trim().slice(0, 120);
    let image = null;
    if (typeof c.image === 'string' && c.image.length) {
      if (c.image.startsWith('data:image/')) {
        image = saveDataUrlImage(c.image, w, i);
      } else if (/^[\w.-]+$/.test(c.image)) {
        image = c.image;
      }
    }
    clean.push({ title, image });
  }

  let win = null;
  if (winner !== null && winner !== undefined && winner !== '') {
    win = Number(winner);
    if (!Number.isInteger(win) || win < 0 || win >= clean.length) {
      return { ok: false, error: 'Geçersiz kazanan.' };
    }
  }

  olayWeeks[String(w)] = { winner: win, candidates: clean };
  saveOlay();
  return { ok: true };
}

function saveDataUrlImage(dataUrl, week, index) {
  const m = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return null;
  let ext = m[1].toLowerCase();
  if (ext === 'jpeg') ext = 'jpg';
  let buf;
  try {
    buf = Buffer.from(m[2], 'base64');
  } catch {
    return null;
  }
  if (buf.length > 8 * 1024 * 1024) return null;
  const fname = `wk${week}_${index}.${ext}`;
  fs.mkdirSync(IMG_DIR, { recursive: true });
  fs.writeFileSync(path.join(IMG_DIR, fname), buf);
  return fname;
}


/* ------------------------------------------------------------------ */
/* Doğrulama                                                           */
/* ------------------------------------------------------------------ */

const TEAMS = new Set(['purple', 'yellow', 'neutral']);

function validateBoard(board) {
  if (!Array.isArray(board) || board.length !== 20) {
    return 'Tam 20 kart gerekiyor.';
  }
  const seen = new Set();
  for (const card of board) {
    if (!card || typeof card.word !== 'string') return 'Geçersiz kart verisi.';
    const word = card.word.trim().replace(/\s+/g, ' ');
    if (!word) return 'Boş isim bırakılamaz.';
    if (word.length > 32) return `İsim çok uzun: ${word.slice(0, 32)}…`;
    if (!TEAMS.has(card.type)) return 'Geçersiz takım rengi.';
    const key = word.toLocaleUpperCase('en-US');
    if (seen.has(key)) return `Aynı isim iki kez girilmiş: ${word}`;
    seen.add(key);
  }
  const count = (t) => board.filter((c) => c.type === t).length;
  if (count('purple') !== 8) return 'Mor takımda tam 8 isim olmalı.';
  if (count('yellow') !== 8) return 'Sarı takımda tam 8 isim olmalı.';
  if (count('neutral') !== 4) return 'Tam 4 sivil isim olmalı.';
  return null;
}

function sanitizeWord(word) {
  return word.trim().replace(/\s+/g, ' ').slice(0, 32).toLocaleUpperCase('en-US');
}

/* ------------------------------------------------------------------ */
/* Aksiyonlar                                                          */
/* ------------------------------------------------------------------ */

function startGame(board) {
  const error = validateBoard(board);
  if (error) return { ok: false, error };

  game = {
    phase: 'playing',
    board: board.map((card, i) => ({
      id: i,
      word: sanitizeWord(card.word),
      type: card.type,
      revealed: false
    })),
    turn: 'purple',
    winner: null,
    series: game.series,
    updatedAt: Date.now()
  };
  broadcast();
  return { ok: true };
}

function revealCard(id) {
  if (game.phase !== 'playing' || game.winner) return { ok: false, error: 'Oyun aktif değil.' };
  const card = game.board.find((c) => c.id === id);
  if (!card) return { ok: false, error: 'Kart bulunamadı.' };
  if (card.revealed) return { ok: false, error: 'Bu kart zaten açık.' };

  card.revealed = true;

  // Yanlış tahmin (rakip ya da sivil) sırayı rakibe geçirir.
  if (card.type === 'neutral' || card.type !== game.turn) {
    game.turn = other(game.turn);
  }

  const remaining = (team) => game.board.filter((c) => c.type === team && !c.revealed).length;
  if (remaining('purple') === 0) game.winner = 'purple';
  else if (remaining('yellow') === 0) game.winner = 'yellow';

  if (game.winner) game.series[game.winner] += 1;

  broadcast();
  return { ok: true };
}

function endTurn() {
  if (game.phase !== 'playing' || game.winner) return { ok: false, error: 'Oyun aktif değil.' };
  game.turn = other(game.turn);
  broadcast();
  return { ok: true };
}

function resetGame() {
  game = freshGame(game.series);
  broadcast();
  return { ok: true };
}

function resetSeries() {
  game = freshGame({ purple: 0, yellow: 0 });
  broadcast();
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* HTTP yardımcıları                                                   */
/* ------------------------------------------------------------------ */

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('Gövde çok büyük.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(new Error('Geçersiz JSON.'));
      }
    });
    req.on('error', reject);
  });
}

function serveFile(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bulunamadı');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const revalidate = ['.html', '.css', '.js', '.json'].includes(ext);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': revalidate ? 'no-cache' : 'public, max-age=604800'
    });
    res.end(data);
  });
}

/* ------------------------------------------------------------------ */
/* Sunucu                                                              */
/* ------------------------------------------------------------------ */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);

  // Canlı akış (Server-Sent Events)
  if (pathname === '/events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('retry: 1500\n\n');
    res.write(`data: ${JSON.stringify(game)}\n\n`);
    sseClients.add(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
    return;
  }

  if (pathname === '/api/state' && req.method === 'GET') {
    return sendJson(res, 200, game);
  }

  if (pathname === '/api/start' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const result = startGame(body.board);
      return sendJson(res, result.ok ? 200 : 400, result);
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: error.message });
    }
  }

  if (pathname === '/api/reveal' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const result = revealCard(Number(body.id));
      return sendJson(res, result.ok ? 200 : 400, result);
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: error.message });
    }
  }

  if (pathname === '/api/end-turn' && req.method === 'POST') {
    const result = endTurn();
    return sendJson(res, result.ok ? 200 : 400, result);
  }

  if (pathname === '/api/reset' && req.method === 'POST') {
    return sendJson(res, 200, resetGame());
  }

  if (pathname === '/api/reset-series' && req.method === 'POST') {
    return sendJson(res, 200, resetSeries());
  }

  // ---- Haftanın Malum Olayı ----

  if (pathname === '/api/olay' && req.method === 'GET') {
    return sendJson(res, 200, { weeks: olayWeeks });
  }

  if (pathname.startsWith('/api/olay/img/') && req.method === 'GET') {
    const file = path.basename(pathname.slice('/api/olay/img/'.length));
    if (!/^[\w.-]+$/.test(file)) {
      return sendJson(res, 400, { ok: false, error: 'Geçersiz dosya adı.' });
    }
    const filePath = path.join(IMG_DIR, file);
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Bulunamadı');
    }
    return serveFile(res, filePath);
  }

  if (pathname === '/api/olay/admin/login' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      if (String(body.password || '') === ADMIN_PASSWORD) {
        const token = crypto.randomBytes(24).toString('hex');
        adminTokens.add(token);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'Set-Cookie': `mm_admin=${token}; HttpOnly; Path=/; SameSite=Lax`
        });
        return res.end(JSON.stringify({ ok: true }));
      }
      return sendJson(res, 401, { ok: false, error: 'Şifre hatalı.' });
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: error.message });
    }
  }

  if (pathname === '/api/olay/admin/check' && req.method === 'GET') {
    return sendJson(res, 200, { ok: isAdmin(req) });
  }

  if (pathname === '/api/olay/admin/logout' && req.method === 'POST') {
    const token = getCookie(req, 'mm_admin');
    if (token) adminTokens.delete(token);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Set-Cookie': 'mm_admin=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0'
    });
    return res.end(JSON.stringify({ ok: true }));
  }

  if (pathname === '/api/olay/admin/save' && req.method === 'POST') {
    if (!isAdmin(req)) {
      return sendJson(res, 401, { ok: false, error: 'Yönetici girişi gerekli.' });
    }
    try {
      const body = await readJsonBody(req);
      const result = saveOlayWeek(body.week, body.winner, body.candidates);
      return sendJson(res, result.ok ? 200 : 400, result);
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: error.message });
    }
  }


  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendJson(res, 405, { ok: false, error: 'Desteklenmeyen metot.' });
  }

  // Temiz URL yönlendirmeleri
  if (pathname === '/malumnames') {
    return serveFile(res, path.join(PUBLIC_DIR, 'malumnames.html'));
  }
  if (pathname === '/malumfufu') {
    return serveFile(res, path.join(PUBLIC_DIR, 'malumfufu.html'));
  }
  if (pathname === '/olay') {
    return serveFile(res, path.join(PUBLIC_DIR, 'olay.html'));
  }

  // Statik dosyalar
  let filePath = pathname === '/' ? path.join(PUBLIC_DIR, 'index.html') : path.join(PUBLIC_DIR, pathname);
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== path.join(PUBLIC_DIR, 'index.html')) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Yasak');
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Bulunamadı');
  }
  serveFile(res, resolved);
});

server.listen(PORT, () => {
  console.log(`Malum Mecra ${PORT} portunda çalışıyor → http://localhost:${PORT}`);
});
