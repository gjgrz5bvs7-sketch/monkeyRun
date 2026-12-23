'use strict';
/* Monkey run online: main menu, rooms and synchronisation. Loaded after the game script. */
(() => {
let ws = null, net = null, wanted = null, tries = 0;
const orig = { monsters, rules, die, hud, guide, setupHunt, drawHands, padButtons };
const peers = new Map();
const el = (tag, attrs = {}, ...kids) => { const n = document.createElement(tag); Object.assign(n, attrs); n.append(...kids); return n; };

/* ---------- menu ---------- */
document.head.append(el('style', { textContent: `
#main{position:fixed;inset:0;z-index:20;background:rgba(11,9,5,.95);display:flex;overflow:auto;direction:rtl;touch-action:pan-y;padding-left:16px;padding-right:16px}
#main[hidden],#main [hidden]{display:none!important}
#main .box{margin:auto;width:min(420px,100%);display:flex;flex-direction:column;gap:10px;text-align:center;padding-block:16px}
#main button{margin:0}#main input{font:inherit;font-size:20px;padding:10px;border-radius:8px;border:2px solid var(--yellow);background:#000;color:var(--ink);text-align:center;user-select:text;-webkit-user-select:text}
#main input.code{letter-spacing:8px;text-transform:uppercase;direction:ltr}
#main .ghost{background:transparent;color:var(--ink);border:1px solid var(--yellow);font-size:16px;padding:6px 14px}
#main .ghost.sel{background:var(--yellow);color:var(--dark)}
#main .row{display:flex;flex-wrap:wrap;gap:8px;justify-content:center}
#main .big{font-size:34px;font-weight:800;letter-spacing:6px;color:var(--yellow);direction:ltr}
#tags{position:fixed;inset:0;pointer-events:none;overflow:hidden}
#tags span{position:absolute;transform:translate(-50%,-100%);background:rgba(0,0,0,.6);padding:0 8px;border-radius:8px;font-size:14px;white-space:nowrap}` }));
const box = el('div', { className: 'box' }), main = el('div', { id: 'main' }, box), tags = el('div', { id: 'tags' });
document.body.append(tags, main);
const btn = (text, fn, cls) => el('button', { textContent: text, onclick: fn, className: cls || '' });
let nameVal = '', roleVal = 'escape', skinVal = 'R', modeVal = 1, status = null;
try { nameVal = localStorage.getItem('mr-name') || ''; } catch {}

function show(...nodes) {
  status = el('div');
  box.replaceChildren(el('h1', { textContent: 'Monkey run', dir: 'ltr' }), ...nodes, status);
  main.hidden = false; $('menu').style.display = 'none'; $('go').disabled = true;
}
function choice(options, value, set) {
  const row = el('div', { className: 'row' });
  for (const [v, label] of options) {
    const b = btn(label, () => { set(v); row.querySelectorAll('button').forEach(x => x.classList.toggle('sel', x === b)); }, 'ghost' + (v === value ? ' sel' : ''));
    row.append(b);
  }
  return row;
}
function home() {
  wanted = null;
  show(btn('لعب فردي', solo), btn('لعب أونلاين', () => setup('quick')), btn('إنشاء سيرفر', () => setup('create')), btn('دخول سيرفر', () => setup('join')));
}
function solo() {
  main.hidden = true; $('go').disabled = false; $('menu').style.display = 'flex';
}
function setup(kind) {
  const name = el('input', { placeholder: 'اسمك', maxLength: 14, value: nameVal, oninput: e => (nameVal = e.target.value) });
  const code = el('input', { placeholder: 'الكود', maxLength: 5, className: 'code', autocapitalize: 'characters', autocomplete: 'off' });
  const skins = choice([['B', 'أزرق'], ['R', 'أحمر'], ['N', 'أسود'], ['L', 'الحمم'], ['F', 'الثلج'], ['P', 'الطير']], skinVal, v => (skinVal = v));
  skins.hidden = roleVal !== 'hunter';
  const parts = [name, choice([['escape', 'أنا الهارب'], ['hunter', 'أنا الوحش']], roleVal, v => { roleVal = v; skins.hidden = v !== 'hunter'; }), skins];
  if (kind === 'create') parts.push(choice([[0, 'بلا وحوش'], [1, 'سهل'], [2, 'رعب']], modeVal, v => (modeVal = v)));
  if (kind === 'join') parts.unshift(code);
  const label = { quick: 'العب مع أي شخص', create: 'أنشئ السيرفر', join: 'ادخل' }[kind];
  parts.push(btn(label, () => {
    if (kind === 'join' && code.value.trim().length !== 5) { status.textContent = 'اكتب الكود كاملاً (5 خانات)'; return; }
    initAudio();
    try { localStorage.setItem('mr-name', nameVal); } catch {}
    wanted = { t: kind, code: code.value.trim().toUpperCase(), name: nameVal, role: roleVal, skin: skinVal, mode: modeVal };
    status.textContent = 'جاري الاتصال…'; tries = 0; connect();
  }), btn('رجوع', home, 'ghost'));
  show(...parts);
}

/* ---------- connection ---------- */
const tx = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
function connect() {
  if (ws) { ws.onclose = ws.onmessage = null; ws.close(); }
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  ws.onopen = () => tx(wanted);
  ws.onmessage = e => receive(JSON.parse(e.data));
  ws.onclose = () => {
    if (!wanted) return;
    if (++tries > 20) { quit(); status.textContent = 'انقطع الاتصال بالخادم'; return; }
    if (net) say('انقطع الاتصال، جاري إعادة المحاولة…', 3); else status.textContent = 'الخادم يستيقظ، انتظر دقيقة…';
    setTimeout(() => { if (wanted) connect(); }, 3000);
  };
}
function quit() {
  wanted = null; net = null; playing = false; scare = null; peers.clear(); tags.replaceChildren();
  if (ws) { ws.onclose = null; ws.close(); ws = null; }
  home();
}

function receive(m) {
  if (m.t === 'error') { wanted = null; status.textContent = m.text; return; }
  if (m.t === 'joined') {
    const again = !!net;
    net = { code: m.code, id: m.id, host: m.host, level: m.level, name: wanted.name };
    wanted = { ...wanted, t: 'join', code: m.code }; tries = 0;
    peers.clear(); tags.replaceChildren(); m.players.forEach(addPeer);
    role = wanted.role; skinKind = wanted.skin; mode = m.mode;
    startLevel(m.level, m.taken);
    if (!again) lobby();
  }
  if (!net) return;
  if (m.t === 'peer') { addPeer(m.player); say('دخل ' + m.player.name); hud(); }
  if (m.t === 'left') { const p = peers.get(m.id); if (p) { say('خرج ' + p.name); p.tag.remove(); peers.delete(m.id); hud(); } }
  if (m.t === 'host') net.host = m.id;
  if (m.t === 'snap') for (const [id, pos, yaw, grips] of m.s) {
    const p = peers.get(id);
    if (p) { p.to = pos; p.yawTo = yaw; p.grips = grips; if (!p.pos) { p.pos = pos.slice(); p.yaw = yaw; } }
  }
  if (m.t === 'w' && net.host !== net.id) syncMonsters(m.m);
  if (m.t === 'take') takeItem(m.id, peers.get(m.by));
  if (m.t === 'level') { net.level = m.level; startLevel(m.level, m.taken); say('المرحلة التالية!'); }
  if (m.t === 'caught') {
    const who = peers.get(m.id);
    if (who) say(m.by === net.id ? 'أمسكت ' + who.name + '!' : who.name + ' انمسك!');
  }
}
function addPeer(info) {
  if (info.id === net.id) return;
  const tag = el('span', { textContent: info.name, hidden: true }); tags.append(tag);
  peers.set(info.id, { ...info, tag, pos: null, to: null, yaw: 0, ph: 0, grips: [null, null] });
}

/* ---------- world ---------- */
let spawn = [0, R, 0], safeUntil = 0;
function startLevel(level, taken_) {
  taken.clear(); taken_.forEach(id => taken.add(id));
  scare = null; load(level);
  if (!mode) mons = [];
  spawn = P.pos.slice(); safeUntil = performance.now() + 4000;
  playing = true; started = true; end = ''; hud();
}
function lobby() {
  show(el('p', { textContent: 'كود السيرفر' }), el('div', { className: 'big', textContent: net.code }),
    btn('نسخ الكود', () => { navigator.clipboard?.writeText(net.code).then(() => (status.textContent = 'تم النسخ'), () => (status.textContent = 'انسخه يدوياً')); }, 'ghost'),
    el('p', { textContent: 'أعط الكود لصاحبك: يفتح نفس الرابط ويختار «دخول سيرفر».' }),
    btn('ابدأ اللعب', () => (main.hidden = true)), btn('خروج من السيرفر', () => { tx({ t: 'leave' }); quit(); }, 'ghost'));
}
$('pause').onclick = () => {
  if (net) return lobby();                /* the online world keeps running */
  if (playing) menu('متوقف مؤقتاً', 'غيّر الدور أو الوضع، أو تابع.', 'تابع');
};
$('card').append(el('button', { textContent: 'القائمة الرئيسية', className: 'back', onclick: () => location.reload() }));

function takeItem(id, by) {
  if (taken.has(id)) return;
  taken.add(id);
  const i = items.findIndex(x => x.id === id), secret = i >= 0 && items[i].secret;
  if (i >= 0) items.splice(i, 1);
  if (/:/.test(id) && !secret && role !== 'hunter') got++;
  sfx.key(); say(by ? by.name + ' أخذ ' + (secret ? 'سراً' : 'مفتاحاً') : secret ? 'وجدت مكاناً سرياً!' : 'مفتاح!'); hud();
}
function respawn() {
  P.pos = spawn.slice(); P.vel = [0, 0, 0]; P.dead = false; P.cling = 0;
  for (const h of hands) release(h, false);
  safeUntil = performance.now() + 4000; playing = true; end = '';
}
die = function (why, m) {
  if (!net) return orig.die(why, m);
  if (P.dead) return;
  P.dead = true; sfx.die(); say(why + ' — ترجع للبداية');
  if (!m) return respawn();
  playing = false; scare = { m, t: 1.1, show: respawn };
};
setupHunt = function () { if (!net) return orig.setupHunt(); items = []; say('أنت الوحش: امسك اللاعبين الهاربين', 6); };
hud = function () {
  if (!net) return orig.hud();
  $('keys').textContent = 'كود ' + net.code + ' · لاعبين ' + (peers.size + 1) + (role === 'hunter' ? '' : ' · المفاتيح ' + got + '/' + total);
};
guide = function () {
  if (!net || role !== 'hunter') return orig.guide();
  const real = mons; mons = [...peers.values()].filter(p => p.role === 'escape' && p.pos).map(p => ({ pos: p.pos }));
  orig.guide(); mons = real;
};
padButtons = function () { return main.hidden ? orig.padButtons() : [...main.querySelectorAll('button')].filter(b => b.offsetParent); };

/* the host runs the monsters; each one chases whichever runner is nearest */
monsters = function (dt) {
  if (!net) return orig.monsters(dt);
  if (!mode) return;
  if (net.host === net.id) {
    const targets = [...peers.values()].filter(p => p.role === 'escape' && p.pos).map(p => ({ pos: p.pos, yaw: p.yaw }));
    if (role === 'escape') targets.push({ pos: P.pos, yaw: P.yaw });
    if (targets.length) {
      const all = mons, me = { pos: P.pos, yaw: P.yaw, pitch: P.pitch, role }, realDie = die, t0 = clock;
      die = () => {}; role = 'escape';
      for (const m of all) {
        const near = targets.reduce((a, b) => (len(sub(a.pos, m.pos)) < len(sub(b.pos, m.pos)) ? a : b));
        P.pos = near.pos; P.yaw = near.yaw; if (near.pos !== me.pos) P.pitch = 0;
        mons = [m]; clock = t0; orig.monsters(dt); P.pitch = me.pitch;
      }
      mons = all; P.pos = me.pos; P.yaw = me.yaw; role = me.role; die = realDie; clock = t0 + dt;
    }
  } else for (const m of mons) if (m.to) {
    const k = Math.min(1, dt * 12);
    m.pos = add(m.pos, mul(sub(m.to, m.pos), k)); m.y += (m.ty - m.y) * k; m.ph += (m.tph - m.ph) * k;
  }
};
function syncMonsters(list) {
  mons = list.map((a, i) => {
    const [type, x, z, y, dx, dz, ph, crouch] = a;
    let m = mons[i];
    if (!m || m.type !== type) m = { type, pos: [x, 0, z], y, ph, home: [x, 0, z], t: 0, path: [], pt: 0, seen: false };
    Object.assign(m, { to: [x, 0, z], ty: y, tph: ph, dir: [dx, 0, dz], crouch });
    return m;
  });
}
function caughtBy(m, by) {
  tx({ t: 'caught', by }); die('انمسكت!', m);
}
rules = function (dt) {
  if (!net) return orig.rules(dt);
  if (cell(...gc(P.pos)) === 'P' && P.pos[1] < .8) return die('ابتلعتك الهاوية');
  if (role === 'hunter') return;
  for (const it of [...items]) if (len(sub(it.p, P.pos)) < 1.15) { tx({ t: 'take', id: it.id }); takeItem(it.id); }
  if (got >= total && Math.hypot(P.pos[0] - exit[0], P.pos[2] - exit[2]) < 1.3 && P.pos[1] < 2 && !net.asked) {
    net.asked = true; tx({ t: 'next', from: net.level }); setTimeout(() => { if (net) net.asked = false; }, 2000);
  }
  if (P.dead || performance.now() < safeUntil) return;
  for (const m of mons) if (Math.hypot(P.pos[0] - m.pos[0], P.pos[2] - m.pos[2]) < .8 && Math.abs(P.pos[1] - (m.y + .7)) < 1.05) return caughtBy(m, 0);
  for (const p of peers.values()) if (p.role === 'hunter' && p.pos && len(sub(p.pos, P.pos)) < 1.1)
    return caughtBy(peerBody(p), p.id);
};

/* ---------- other players ---------- */
function peerBody(p) {
  const hunter = p.role === 'hunter';
  return { type: hunter ? p.skin : 'S', v: p.id % 5, col: FURS[p.id % 5], scarf: [[.95,.65,.08],[.1,.6,.25],[.85,.85,.85],[.55,.15,.7],[.05,.55,.75]][p.id % 5],
    pos: [p.pos[0], 0, p.pos[2]], y: clamp(p.pos[1] - R, 0, H - (hunter ? 1.8 : 1.3)), dir: [-Math.sin(p.yaw), 0, -Math.cos(p.yaw)], ph: p.ph,
    grips: p.grips };
}
drawHands = function (dt) {
  orig.drawHands(dt);
  if (!net) return;
  const w = cv.clientWidth, h = cv.clientHeight, e = eyePos(), f = fwd(P.yaw, P.pitch), s = [Math.cos(P.yaw), 0, -Math.sin(P.yaw)], u = cross(s, f),
    t = 1 / Math.tan((w / h < 1 ? 95 : 75) * Math.PI / 360);
  for (const p of peers.values()) {
    if (!p.pos) continue;
    const k = Math.min(1, dt * 12), before = p.pos;
    p.pos = len(sub(p.to, p.pos)) > 4 ? p.to.slice() : add(p.pos, mul(sub(p.to, p.pos), k));
    p.yaw += Math.atan2(Math.sin(p.yawTo - p.yaw), Math.cos(p.yawTo - p.yaw)) * k;
    p.ph += len(sub(p.pos, before)) * 4;
    const body = peerBody(p);
    drawMonster(body, performance.now() / 1000);
    const head = [p.pos[0], body.y + (p.role === 'hunter' ? 1.9 : 1.35), p.pos[2]], d = sub(head, e), z = dot(d, f);
    p.tag.hidden = !(z > .3 && sees(e, head));
    if (!p.tag.hidden) { p.tag.style.left = (dot(d, s) / z * t / (w / h) + 1) / 2 * w + 'px'; p.tag.style.top = (1 - dot(d, u) / z * t) / 2 * h + 'px'; }
  }
};

/* send my state 15 times a second */
const r2 = v => v.map(n => Math.round(n * 100) / 100);
setInterval(() => {
  if (!net) return;
  tx({ t: 's', p: r2(P.pos), y: Math.round(P.yaw * 100) / 100, h: hands.map(h => (h.grip ? r2(h.grip.a) : null)) });
  if (net.host === net.id) tx({ t: 'w', m: mons.map(m => [m.type, ...r2([m.pos[0], m.pos[2], m.y, m.dir[0], m.dir[2], m.ph, m.crouch || 0])]) });
}, 66);
document.addEventListener('visibilitychange', () => { if (net && document.hidden) tx({ t: 'away' }); });

window.__net = () => ({ net, peers: [...peers.values()], tx });
home();
})();
