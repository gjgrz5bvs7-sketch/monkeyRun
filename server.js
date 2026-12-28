'use strict';
/* Monkey run: game files + real-time room server */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000, MAX_PLAYERS = 6, MAX_ROOMS = 200;
/* a round: one player is the monster, the rest run. Times in ms. */
const ROUND = +process.env.ROUND_MS || 90000, BREAK = +process.env.BREAK_MS || 8000,
      HEAD_START = +(process.env.HEAD_START_MS || 5000), HOLD = 10000, IMMUNE = 5000,
      LAST = +process.env.LAST_MS || 120000;

/* database: a history of rooms and joins. Live positions stay in memory. */
let db = null;
try {
  const { DatabaseSync } = require('node:sqlite');
  db = new DatabaseSync(process.env.DB_FILE || path.join(__dirname, 'monkeyrun.db'));
  db.exec(`CREATE TABLE IF NOT EXISTS rooms(code TEXT, public INTEGER, created TEXT, closed TEXT, peak INTEGER);
           CREATE TABLE IF NOT EXISTS joins(code TEXT, name TEXT, at TEXT);`);
} catch (e) { console.warn('database disabled:', e.message); }
const sql = (q, ...a) => { try { db && db.prepare(q).run(...a); } catch (e) { console.warn(e.message); } };
const now = () => new Date().toISOString();

const FILES = { '/': ['index.html', 'text/html'], '/online.js': ['online.js', 'text/javascript'] };
FILES['/last-player.js'] = ['last-player.js', 'text/javascript'];
function sendSound(req, res) {                          // Safari needs byte ranges to play audio
  const file = path.join(__dirname, 'last-player.mp3');
  fs.stat(file, (err, st) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    let from = 0, to = st.size - 1;
    if (m && (m[1] || m[2])) {
      if (m[1]) { from = +m[1]; if (m[2]) to = Math.min(+m[2], to); }
      else from = Math.max(0, st.size - +m[2]);
      if (from > to) { res.writeHead(416, { 'content-range': 'bytes */' + st.size }); return res.end(); }
      res.statusCode = 206;
      res.setHeader('content-range', `bytes ${from}-${to}/${st.size}`);
    }
    res.setHeader('content-type', 'audio/mpeg');
    res.setHeader('accept-ranges', 'bytes');
    res.setHeader('content-length', to - from + 1);
    fs.createReadStream(file, { start: from, end: to }).pipe(res);
  });
}
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/health') { res.end('ok rooms=' + rooms.size); return; }
  if (url === '/last-player.mp3') return sendSound(req, res);
  const f = FILES[url];
  if (!f) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': f[1] + '; charset=utf-8', 'cache-control': 'no-cache' });
  fs.createReadStream(path.join(__dirname, f[0])).pipe(res);
});

const rooms = new Map();
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newCode() {
  let c;
  do c = Array.from({ length: 5 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
  while (rooms.has(c));
  return c;
}
const num = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0);
const vec = v => (Array.isArray(v) && v.length === 3 ? v.map(n => num(n, -20, 200)) : null);
const send = (ws, m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
const cast = (room, m, except) => { for (const p of room.players.values()) if (p.id !== except) send(p.ws, m); };
const info = p => ({ id: p.id, name: p.name, role: p.role, skin: p.skin, bot: !!p.bot });
/* bots are runners only; the host's browser moves them */
const humans = room => [...room.players.values()].filter(p => !p.bot);
function addBots(room, n) {
  const waiting = !room.round;
  for (let i = 0; i < n && room.players.size < MAX_PLAYERS; i++) {
    const used = new Set([...room.players.values()].map(p => p.name));
    let k = 1; while (used.has('بوت ' + k)) k++;
    const bot = { id: room.nextId++, ws: { readyState: 0 }, bot: true, name: 'بوت ' + k, role: 'escape', skin: 'R', state: null };
    room.players.set(bot.id, bot);
    cast(room, { t: 'peer', player: info(bot) });
    const r = room.round;
    if (r && r.play) { if (r.last) { r.out.add(bot.id); cast(room, { t: 'out', id: bot.id }); } else r.runners++; }
  }
  if (waiting && room.players.size > 1) startRound(room);
}
function removeBot(room, bot) {
  room.players.delete(bot.id);
  cast(room, { t: 'left', id: bot.id });
  const r = room.round;
  if (!r) return;
  if (room.players.size < 2) { clearTimers(room); room.round = null; cast(room, { t: 'wait' }); }
  else { if (r.held === bot.id) release(room); checkLast(room); }
}

function makeRoom(isPublic, mode) {
  const room = { code: newCode(), public: isPublic, mode, level: 4, host: null, players: new Map(), taken: new Set(), nextId: 1, emptySince: Date.now(), peak: 0 };
  rooms.set(room.code, room);
  sql('INSERT INTO rooms(code,public,created,peak) VALUES(?,?,?,0)', room.code, isPublic ? 1 : 0, now());
  return room;
}
function clearTimers(room) { clearTimeout(room.timer); clearTimeout(room.holdTimer); }
function startRound(room) {
  clearTimers(room);
  if (room.players.size < 2) { room.round = null; return cast(room, { t: 'wait' }); }
  const all = humans(room), wanting = all.filter(p => p.role === 'hunter'), pool = wanting.length ? wanting : all;
  room.round = { play: true, hunter: pool[crypto.randomInt(pool.length)].id, ends: Date.now() + ROUND, safe: Date.now() + HEAD_START, held: null, acted: false, immune: new Map(), out: new Set(), runners: room.players.size - 1, last: false };
  room.taken.clear();
  for (const p of room.players.values()) if (p.bot) p.state = null;
  cast(room, { t: 'round', hunter: room.round.hunter, level: room.level, left: ROUND / 1000 });
  setEnd(room, ROUND);
}
/* runners still in the round (not caught out) */
const alive = room => [...room.players.keys()].filter(id => id !== room.round.hunter && !room.round.out.has(id));
function setEnd(room, ms) {
  clearTimeout(room.timer);
  room.round.ends = Date.now() + ms;
  room.timer = setTimeout(() => {
    const won = alive(room).some(id => id !== room.round.held);
    endRound(room, won ? 'runners' : 'hunter', won ? 'time' : 'caught');
  }, ms);
}
/* one runner left (out of two or more): the clock goes back to 2:00, once per round */
function checkLast(room) {
  const r = room.round;
  if (!r || !r.play) return;
  const n = alive(room).length;
  if (n === 0) return endRound(room, 'hunter', 'caught');
  if (n !== 1 || r.last || r.runners < 2) return;
  r.last = true;
  setEnd(room, LAST);
  cast(room, { t: 'last', left: LAST / 1000 });
}
function eliminate(room) {
  const r = room.round;
  if (!r || !r.play || r.held === null) return;
  const id = r.held;
  clearTimeout(room.holdTimer);
  r.held = null;
  r.out.add(id);
  cast(room, { t: 'out', id });
  checkLast(room);
}
function endRound(room, winner, why) {
  const r = room.round;
  if (!r || !r.play) return;
  clearTimers(room);
  r.play = false; r.held = null;
  room.level = (room.level + 1) % 5;
  cast(room, { t: 'over', winner, why, next: BREAK / 1000 });
  room.timer = setTimeout(() => startRound(room), BREAK);
}
function release(room) {
  const r = room.round;
  if (!r || r.held === null) return;
  clearTimeout(room.holdTimer);
  r.immune.set(r.held, Date.now() + IMMUNE);
  cast(room, { t: 'released', id: r.held });
  r.held = null;
}
function enter(ws, room, msg) {
  leave(ws);
  if (room.players.size >= MAX_PLAYERS) { const bot = [...room.players.values()].find(p => p.bot); if (bot) removeBot(room, bot); }
  const player = {
    id: room.nextId++, ws,
    name: String(msg.name || 'قرد').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 14) || 'قرد',
    role: msg.role === 'hunter' ? 'hunter' : 'escape',
    skin: 'BRNLFG'.includes(msg.skin) && String(msg.skin).length === 1 ? msg.skin : 'R',
    state: null
  };
  room.players.set(player.id, player);
  if (!room.players.has(room.host)) room.host = player.id;
  room.emptySince = 0;
  room.peak = Math.max(room.peak, room.players.size);
  ws.room = room; ws.player = player;
  sql('INSERT INTO joins(code,name,at) VALUES(?,?,?)', room.code, player.name, now());
  const cur = room.round && room.round.play ? room.round : null;
  if (cur) { if (cur.last) cur.out.add(player.id); else cur.runners++; }   // late joiners watch the last chase
  send(ws, { t: 'joined', code: room.code, id: player.id, host: room.host, level: room.level, mode: room.mode,
             taken: [...room.taken], players: [...room.players.values()].map(info),
             round: room.round && room.round.play ? { hunter: room.round.hunter, left: (room.round.ends - Date.now()) / 1000, out: [...room.round.out], last: room.round.last } : null });
  cast(room, { t: 'peer', player: info(player) }, player.id);
  if (!room.round) { if (room.players.size > 1) startRound(room); }
}
function newHost(room, avoid) {
  const next = humans(room).map(p => p.id).find(id => id !== avoid);
  if (next !== undefined && next !== room.host) { room.host = next; cast(room, { t: 'host', id: next }); }
}
function leave(ws) {
  const { room, player } = ws;
  if (!room) return;
  ws.room = ws.player = null;
  room.players.delete(player.id);
  cast(room, { t: 'left', id: player.id });
  if (!humans(room).length) room.players.clear();         // bots do not stay alone
  if (room.host === player.id) newHost(room, player.id);
  if (!room.players.size) room.emptySince = Date.now();
  const r = room.round;
  if (!r) return;
  if (room.players.size < 2) { clearTimers(room); room.round = null; cast(room, { t: 'wait' }); }
  else if (r.play && r.hunter === player.id) startRound(room);   // the monster left: pick another
  else {
    if (r.held === player.id) release(room);
    checkLast(room);
  }
}

/* slow down code guessing */
const fails = new Map();
setInterval(() => fails.clear(), 60000);

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
wss.on('connection', (ws, req) => {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0];
  ws.alive = true; ws.budget = 120;
  ws.on('pong', () => (ws.alive = true));
  ws.on('error', () => {});
  ws.on('close', () => leave(ws));
  ws.on('message', data => {
    if (--ws.budget < 0) return;                       // flood protection
    let m; try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object') return;
    const room = ws.room, me = ws.player;
    const mode = [0, 1, 2].includes(m.mode) ? m.mode : 1;

    if (m.t === 'create' || m.t === 'quick') {
      let target = m.t === 'quick' && [...rooms.values()].find(r => r.public && r.players.size && humans(r).length < MAX_PLAYERS);
      if (!target) {
        if (rooms.size >= MAX_ROOMS) return send(ws, { t: 'error', text: 'الخادم ممتلئ، حاول بعد قليل' });
        target = makeRoom(m.t === 'quick', mode);
      }
      return enter(ws, target, m);
    }
    if (m.t === 'join') {
      if ((fails.get(ip) || 0) >= 12) return send(ws, { t: 'error', text: 'محاولات كثيرة، انتظر دقيقة' });
      const target = rooms.get(String(m.code || '').toUpperCase().trim());
      if (!target) { fails.set(ip, (fails.get(ip) || 0) + 1); return send(ws, { t: 'error', text: 'الكود غير صحيح' }); }
      if (humans(target).length >= MAX_PLAYERS) return send(ws, { t: 'error', text: 'السيرفر ممتلئ' });
      return enter(ws, target, m);
    }
    if (!room) return;
    const isHost = room.host === me.id, botOf = id => { const p = room.players.get(id); return isHost && p && p.bot ? p : null; };
    if (m.t === 'addbot') { if (isHost) addBots(room, m.n === 2 ? 2 : 1); return; }
    if (m.t === 'nobots') { if (isHost) for (const p of [...room.players.values()]) if (p.bot) removeBot(room, p); return; }
    if (m.t === 'bots') {
      for (const e of Array.isArray(m.s) ? m.s.slice(0, MAX_PLAYERS) : []) {
        const bot = Array.isArray(e) && botOf(e[0]), p = bot && vec(e[1]);
        if (p) bot.state = [bot.id, p, num(e[2], -1e4, 1e4), [null, null]];
      }
      return;
    }
    if (m.t === 's') {
      const p = vec(m.p);
      if (p) me.state = [me.id, p, num(m.y, -1e4, 1e4), [vec(m.h && m.h[0]), vec(m.h && m.h[1])]];
    } else if (m.t === 'take' && typeof m.id === 'string' && m.id.length < 16 && !room.taken.has(m.id) && room.taken.size < 100 && !(room.round && room.round.out.has(me.id))) {
      room.taken.add(m.id);
      cast(room, { t: 'take', id: m.id, by: me.id });
    } else if (m.t === 'next' && m.from === room.level) {
      const r = room.round;
      if (r) { if (r.play && me.id !== r.hunter && !r.out.has(me.id)) endRound(room, 'runners', 'escaped'); }
      else { room.level = (room.level + 1) % 5; room.taken.clear(); cast(room, { t: 'level', level: room.level, taken: [] }); }
    } else if (m.t === 'caught') {
      const r = room.round, t = Date.now(), who = m.bot === undefined ? me : botOf(m.bot);
      if (!who || !r || !r.play || who.id === r.hunter || r.out.has(who.id) || r.held !== null || t < r.safe || t < (r.immune.get(who.id) || 0)) return;
      r.held = who.id; r.acted = false;
      cast(room, { t: 'held', id: who.id });
      room.holdTimer = setTimeout(() => release(room), HOLD);
    } else if (room.round && room.round.play && me.id === room.round.hunter && room.round.held !== null && ['act', 'free', 'finish'].includes(m.t)) {
      if (m.t === 'free' && !room.round.acted) release(room);
      else if (m.t === 'finish') eliminate(room);
      else if (m.t === 'act' && ['eat', 'crush'].includes(m.kind) && ['head', 'armR', 'armL', 'belly'].includes(m.part)) {
        room.round.acted = true;
        clearTimeout(room.holdTimer);
        room.holdTimer = setTimeout(() => eliminate(room), HOLD);
        cast(room, { t: 'act', kind: m.kind, part: m.part }, me.id);
      }
    } else if (m.t === 'leave') leave(ws);
  });
});

/* 15 snapshots a second */
setInterval(() => {
  for (const room of rooms.values()) {
    const states = [...room.players.values()].map(p => p.state).filter(Boolean);
    if (states.length) cast(room, { t: 'snap', s: states });
  }
}, 66);
setInterval(() => { for (const ws of wss.clients) ws.budget = 120; }, 1000);
setInterval(() => {                                     // drop dead connections, close empty rooms
  for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); }
}, 20000);
setInterval(() => {
  for (const [code, r] of rooms) if (!r.players.size && Date.now() - r.emptySince > 120000) {
    sql('UPDATE rooms SET closed=?, peak=? WHERE code=? AND closed IS NULL', now(), r.peak, code);
    clearTimers(r);
    rooms.delete(code);
  }
}, 10000);

server.listen(PORT, () => console.log('Monkey run on http://localhost:' + PORT));
