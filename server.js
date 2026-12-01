'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { Game } = require('./game');

const PORT = process.env.PORT || 8080;
const DATA = process.env.DATA_FILE || path.join(__dirname, 'data', 'rooms.json');
const PUB = path.join(__dirname, 'public');
const rooms = new Map(); // code -> room

// ---- persistence (so a server restart keeps tables) ----
function load() {
  try {
    const o = JSON.parse(fs.readFileSync(DATA, 'utf8'));
    for (const r of o) { if (r.game) r.game = Game.fromJSON(r.game); r.seats.forEach(s => s && (s.online = false)); rooms.set(r.code, r); }
  } catch (e) { /* none yet */ }
}
let saveTimer = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    fs.mkdirSync(path.dirname(DATA), { recursive: true });
    const arr = [...rooms.values()].map(r => ({ ...r, game: r.game ? r.game.toJSON() : null }));
    fs.writeFileSync(DATA + '.tmp', JSON.stringify(arr)); fs.renameSync(DATA + '.tmp', DATA);
  }, 500);
}
load();
setInterval(() => { // drop tables idle for 2 days
  const cutoff = Date.now() - 2 * 864e5;
  for (const [c, r] of rooms) if (r.touched < cutoff) rooms.delete(c);
  save();
}, 36e5);

function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c; do { c = ''; for (let i = 0; i < 4; i++) c += A[crypto.randomInt(A.length)]; } while (rooms.has(c));
  return c;
}
const clean = n => String(n || '').replace(/[<>]/g, '').trim().slice(0, 16) || 'Player';

// ---- static files ----
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/health') { res.end('ok'); return; }
  let p = u.pathname === '/' || /^\/[A-Za-z]{4}$/.test(u.pathname) ? '/index.html' : u.pathname;
  const f = path.join(PUB, path.normalize(p).replace(/^(\.\.[\/\\])+/, ''));
  if (!f.startsWith(PUB)) { res.writeHead(403); res.end(); return; }
  fs.readFile(f, (err, buf) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
});

// ---- websockets ----
const wss = new WebSocketServer({ server });
const conns = new Map(); // ws -> {code, token}

function seatOf(room, token) { return room.seats.findIndex(s => s && s.token === token); }
function broadcast(room) {
  room.touched = Date.now(); save();
  for (const [ws, c] of conns) if (c.code === room.code && ws.readyState === 1) sendState(ws, room, c.token);
}
function sendState(ws, room, token) {
  const seat = seatOf(room, token);
  ws.send(JSON.stringify({
    t: 'state', code: room.code, mySeat: seat < 0 ? null : seat, isHost: room.host === token,
    seats: room.seats.map(s => s ? { name: s.name, online: !!s.online } : null),
    stickDealer: room.stickDealer,
    game: room.game ? room.game.view(seat < 0 ? null : seat) : null,
    log: room.game ? room.game.log.slice(-6) : [],
  }));
}
function err(ws, m) { ws.send(JSON.stringify({ t: 'error', msg: m })); }
function setOnline(room, token, on) { const i = seatOf(room, token); if (i >= 0) room.seats[i].online = on; }

wss.on('connection', ws => {
  ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    const c = conns.get(ws);
    if (m.t === 'create') {
      const token = m.token || crypto.randomUUID();
      const code = newCode();
      const room = { code, host: token, stickDealer: !!m.stickDealer, seats: [{ name: clean(m.name), token, online: true }, null, null, null], game: null, touched: Date.now() };
      rooms.set(code, room); conns.set(ws, { code, token });
      ws.send(JSON.stringify({ t: 'joined', code, token }));
      broadcast(room); return;
    }
    if (m.t === 'hello') { // join a room (spectate until seated) / reconnect
      const code = String(m.code || '').toUpperCase(); const room = rooms.get(code);
      if (!room) return err(ws, `No table with code ${code}. Check the code and try again.`);
      const token = m.token || crypto.randomUUID();
      conns.set(ws, { code, token });
      if (m.name && seatOf(room, token) >= 0) room.seats[seatOf(room, token)].name = clean(m.name);
      setOnline(room, token, true);
      ws.send(JSON.stringify({ t: 'joined', code, token }));
      broadcast(room); return;
    }
    if (!c) return err(ws, 'Join a table first.');
    const room = rooms.get(c.code); if (!room) return err(ws, 'That table is gone.');
    const seat = seatOf(room, c.token);
    if (m.t === 'sit') {
      const i = m.seat | 0;
      if (i < 0 || i > 3) return;
      if (room.seats[i] && room.seats[i].token !== c.token) {
        // Allow taking over an offline player's seat once a game is underway (for a dropped phone).
        if (!(room.game && !room.seats[i].online && m.takeover)) return err(ws, 'That seat is taken.');
      }
      if (seat >= 0 && room.game) return err(ws, 'Game already started.');
      if (seat >= 0) room.seats[seat] = null;
      room.seats[i] = { name: clean(m.name), token: c.token, online: true };
      if (room.game) room.game.names = room.seats.map(s => s && s.name);
      broadcast(room); return;
    }
    if (m.t === 'stand') { if (seat >= 0 && !room.game) { room.seats[seat] = null; if (room.host === c.token) room.host = (room.seats.find(s => s) || {}).token || room.host; broadcast(room); } return; }
    if (m.t === 'setting') { if (room.host !== c.token || room.game) return; room.stickDealer = !!m.stickDealer; broadcast(room); return; }
    if (m.t === 'start') {
      if (room.game && room.game.phase !== 'gameover') return err(ws, 'Game already running.');
      if (room.seats.some(s => !s)) return err(ws, 'Need 4 players seated.');
      room.game = new Game({ stickDealer: room.stickDealer, rng: m.seed != null && process.env.TEST_SEED ? seeded(m.seed) : undefined });
      room.game.names = room.seats.map(s => s.name);
      room.game.msg(`New game. ${room.seats[room.game.dealer].name} deals first.`);
      broadcast(room); return;
    }
    if (m.t === 'act') {
      if (!room.game) return err(ws, 'Game not started.');
      if (seat < 0) return err(ws, "You're watching, not seated.");
      const e = room.game.act(seat, m.a || {});
      if (e) return err(ws, e);
      broadcast(room); return;
    }
  });
  ws.on('close', () => {
    const c = conns.get(ws); conns.delete(ws);
    if (!c) return; const room = rooms.get(c.code); if (!room) return;
    const still = [...conns.values()].some(x => x.code === c.code && x.token === c.token);
    if (!still) { setOnline(room, c.token, false); broadcast(room); }
  });
});
setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); } }, 25000);

function seeded(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

server.listen(PORT, () => console.log(`Euchre server on :${PORT}`));
module.exports = { server, rooms };
