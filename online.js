'use strict';
/* Monkey run online: main menu, rooms and synchronisation. Loaded after the game script. */
(() => {
let ws = null, net = null, wanted = null, tries = 0;
const orig = { monsters, rules, die, hud, guide, setupHunt, drawHands, padButtons, act, finish };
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
let nameVal = '', roleVal = 'escape', skinVal = 'R', status = null;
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
  const skins = choice([['B', 'أزرق'], ['R', 'أحمر'], ['N', 'أسود'], ['L', 'الحمم'], ['F', 'الثلج'], ...(giantWon() ? [['G', 'العملاق']] : [])], skinVal, v => (skinVal = v));
  skins.hidden = roleVal !== 'hunter';
  const parts = [name, choice([['escape', 'أنا الهارب'], ['hunter', 'أنا الوحش']], roleVal, v => { roleVal = v; skins.hidden = v !== 'hunter'; }), skins];
  parts.push(el('p', { textContent: 'لاعب واحد يصير وحش، والباقين يهربون دقيقة ونص. يبدأ اللعب إذا صرتوا اثنين.' }));
  if (kind === 'join') parts.unshift(code);
  const label = { quick: 'العب مع أي شخص', create: 'أنشئ السيرفر', join: 'ادخل' }[kind];
  parts.push(btn(label, () => {
    if (kind === 'join' && code.value.trim().length !== 5) { status.textContent = 'اكتب الكود كاملاً (5 خانات)'; return; }
    initAudio();
    try { localStorage.setItem('mr-name', nameVal); } catch {}
    wanted = { t: kind, code: code.value.trim().toUpperCase(), name: nameVal, role: roleVal, skin: skinVal, mode: 1 };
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
  wanted = null; net = null; spectator = false; resetLastPlayer(); freeBtn.hidden = true; endGrab(); playing = false; scare = null; peers.clear(); tags.replaceChildren();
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
    skinKind = wanted.skin; mode = 1;
    if (m.round) beginRound(m.round, m.level, m.taken);
    else { role = 'escape'; ends = 0; held = null; giantRound = false; startLevel(m.level, m.taken); if (!again) lobby(); }
  }
  if (!net) return;
  if (m.t === 'peer') { addPeer(m.player); say('دخل ' + m.player.name); hud(); }
  if (m.t === 'left') { const p = peers.get(m.id); if (p) { say('خرج ' + p.name); p.tag.remove(); peers.delete(m.id); hud(); } }
  if (m.t === 'host') { net.host = m.id; brains.clear(); }
  if (m.t === 'snap') for (const [id, pos, yaw, grips] of m.s) {
    const p = peers.get(id);
    if (p) { p.to = pos; p.yawTo = yaw; p.grips = grips; if (!p.pos) { p.pos = pos.slice(); p.yaw = yaw; } }
  }
  if (m.t === 'take') takeItem(m.id, peers.get(m.by));
  if (m.t === 'level') { net.level = m.level; startLevel(m.level, m.taken); say('المرحلة التالية!'); }
  if (m.t === 'round') beginRound(m, m.level, []);
  if (m.t === 'wait') { resetLastPlayer(); spectator = false; ends = 0; role = 'escape'; held = null; giantRound = false; startLevel(net.level, []); say('بانتظار لاعب ثاني…', 6); }
  if (m.t === 'held') onHeld(m.id);
  if (m.t === 'act') onAct(m.kind, m.part);
  if (m.t === 'released') onReleased(m.id);
  if (m.t === 'out') onOut(m.id);
  if (m.t === 'last') onLast(m.left);
  if (m.t === 'over') onOver(m);
}

/* ---------- rounds: one monster, everyone else runs for 90 seconds ---------- */
let ends = 0, held = null, hunterId = null, nextTimer = 0, spectator = false;
const freeBtn = el('button', { textContent: 'فكه', hidden: true, onclick: () => { if (net && grab && !grab.act) tx({ t: 'free' }); } });
freeBtn.style.cssText = 'background:#2b6cb0;color:#fff';
$('done').after(freeBtn);
function beginRound(r, level, taken_) {
  clearInterval(nextTimer); hunterId = r.hunter; held = null; freeBtn.hidden = true; spectator = false; resetLastPlayer();
  ends = performance.now() + r.left * 1000;
  role = r.hunter === net.id ? 'hunter' : 'escape';
  for (const p of peers.values()) { p.role = p.id === r.hunter ? 'hunter' : 'escape'; p.out = !!r.out?.includes(p.id); }
  giantRound = (r.hunter === net.id ? skinKind : peers.get(r.hunter)?.skin) === 'G';
  net.level = level; main.hidden = true; $('menu').style.display = 'none';
  startLevel(level, taken_);
  say(role === 'hunter' ? 'أنت الوحش! امسك الهاربين قبل ما يخلص الوقت' : 'اهرب من الوحش ' + (peers.get(r.hunter)?.name || '') + '!', 6);
  if (r.out?.includes(net.id)) watch('الجولة في آخرها، انتظر الجولة الجاية');
  if (r.last) { onLast(r.left); lastPlayerMusic.currentTime = Math.max(0, 120 - r.left); }
}
function watch(text) { spectator = true; playing = false; scare = null; say(text, 10); }
function onOut(id) {
  held = null; freeBtn.hidden = true; $('jaws').hidden = true;
  if (id === net.id) return watch('طلعت من الجولة، انتظر الجولة الجاية');
  const p = peers.get(id);
  if (p) { p.out = true; p.tag.hidden = true; say(p.name + ' طلع من الجولة', 3); }
  if (role === 'hunter') endGrab();
}
function onLast(left) {
  ends = performance.now() + left * 1000;
  checkLastPlayer(1, s => { ends = performance.now() + Math.min(s, left) * 1000; });
  say('بقي هارب واحد! رجع الوقت ' + Math.floor(left / 60) + ':' + String(Math.round(left % 60)).padStart(2, '0'), 5);
  hud();
}
function onHeld(id) {
  held = id;
  if (role === 'hunter') {
    const p = peers.get(id);
    if (p && p.pos) { startGrab(peerBody({ ...p, role: 'escape' })); freeBtn.hidden = false; say('مسكت ' + p.name + '! كله، اكسره، أو فكه', 10); }
  } else if (id === net.id) {
    const h = peers.get(hunterId);
    sfx.die(); P.vel = [0, 0, 0];
    if (h && h.pos) { P.yaw = Math.atan2(P.pos[0] - h.pos[0], P.pos[2] - h.pos[2]); P.pitch = 0; }
    for (const hand of hands) { hand.id = null; release(hand, false); }
    playing = false; scare = h ? { m: peerBody(h), t: 1.1, show: () => {} } : null;
    say('الوحش مسكك!', 10);
  } else say((peers.get(id)?.name || 'واحد') + ' انمسك!');
}
function onAct(kind, part) {
  const who = held === net.id ? '' : ' ' + (peers.get(held)?.name || '');
  if (kind === 'eat') sfx.chomp(); else sfx.crack();
  say((kind === 'eat' ? 'هَمْ! أكل ' : 'طَق! كسر ') + PARTS[part] + who, 2);
  if (held === net.id && kind === 'eat') {
    const jaws = $('jaws'); jaws.hidden = false;
    jaws.children[0].style.transform = jaws.children[1].style.transform = 'translateY(0)';
    setTimeout(() => (jaws.hidden = true), 500);
  }
}
function onReleased(id) {
  held = null; freeBtn.hidden = true;
  if (role === 'hunter') { endGrab(); say('فكيته! امسكه مرة ثانية', 3); }
  else if (id === net.id) { scare = null; playing = true; safeUntil = performance.now() + 5000; say('الوحش فكك، اهرب!', 3); }
}
function onOver(m) {
  ends = 0; held = null; freeBtn.hidden = true; endGrab(); scare = null; playing = false; resetLastPlayer(); net.level = (net.level + 1) % 5;
  const hunterWon = m.winner === 'hunter', iWon = hunterWon === (role === 'hunter');
  if (iWon) sfx.key(); else sfx.die();
  let left = m.next;
  const count = el('p', { textContent: 'الجولة الجاية بعد ' + left });
  show(el('h2', { textContent: iWon ? 'فزت! 🎉' : 'خسرت' }),
    el('p', { textContent: hunterWon ? 'الوحش مسك الكل وفاز.' : m.why === 'escaped' ? 'الهاربين طلعوا من الباب وفازوا.' : 'خلص الوقت وما مسك أحد. الهاربين فازوا.' }),
    count, btn('خروج من السيرفر', () => { tx({ t: 'leave' }); quit(); }, 'ghost'));
  clearInterval(nextTimer);
  nextTimer = setInterval(() => { count.textContent = 'الجولة الجاية بعد ' + Math.max(0, --left); if (left <= 0) clearInterval(nextTimer); }, 1000);
}
act = function (part) {
  const busy = grab && grab.act;
  orig.act(part);
  if (net && grab && grab.act && !busy) { freeBtn.hidden = true; tx({ t: 'act', kind: grab.act, part }); }
};
finish = function () {
  if (!net) return orig.finish();
  if (!grab) return;
  endGrab(); freeBtn.hidden = true; tx({ t: 'finish' });
};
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
  levelStart = P.pos.slice(); brains.clear();
  for (const p of peers.values()) if (p.bot) p.pos = p.to = null;
  mons = []; items = items.filter(i => !i.cube);     // the secret place is single player only
  if (role === 'hunter' && ends) {          // the monster starts at the far end, not next to the runners
    const a = gc(P.pos); let far = null, most = 0;
    for (let z = 0; z < Hh; z++) for (let x = 0; x < W; x++) if (walk(x, z)) { const n = path(a, [x, z]).length; if (n > most) { most = n; far = centre(x, z); } }
    if (far) P.pos = [far[0], R, far[2]];
  }
  spawn = P.pos.slice(); safeUntil = performance.now() + 4000;
  playing = true; started = true; end = ''; hud();
}
function lobby() {
  const bots = net.host !== net.id ? [] : [el('div', { className: 'row' },
    btn('أضف بوت 🤖', () => tx({ t: 'addbot', n: 1 }), 'ghost'), btn('أضف بوتين', () => tx({ t: 'addbot', n: 2 }), 'ghost'),
    btn('شيل البوتات', () => tx({ t: 'nobots' }), 'ghost'))];
  show(el('p', { textContent: 'كود السيرفر' }), el('div', { className: 'big', textContent: net.code }), ...bots,
    btn('نسخ الكود', () => { navigator.clipboard?.writeText(net.code).then(() => (status.textContent = 'تم النسخ'), () => (status.textContent = 'انسخه يدوياً')); }, 'ghost'),
    el('p', { textContent: 'أعط الكود لصاحبك: يفتح نفس الرابط ويختار «دخول سيرفر».' }),
    btn('ابدأ اللعب', () => (main.hidden = true)), btn('خروج من السيرفر', () => { tx({ t: 'leave' }); quit(); }, 'ghost'));
}
$('pause').onclick = () => {
  if (net) return lobby();                /* the online world keeps running */
  if (playing) menu('متوقف مؤقتاً', 'غيّر الدور أو الوضع، أو تابع.', 'تابع');
};
$('card').append(el('button', { textContent: 'لعب أونلاين', className: 'back', onclick: () => { playing = false; setup('quick'); } }));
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
  const left = Math.max(0, Math.ceil((ends - performance.now()) / 1000));
  $('keys').textContent = 'كود ' + net.code + ' · لاعبين ' + (peers.size + 1) + (ends
    ? ' · ' + (spectator ? 'متفرج' : role === 'hunter' ? 'أنت الوحش' : 'اهرب') + ' · ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0')
    : ' · بانتظار لاعب ثاني');
};
setInterval(() => { if (net) hud(); }, 500);
guide = function () {
  if (!net || role !== 'hunter') return orig.guide();
  const real = mons; mons = [...peers.values()].filter(p => p.role === 'escape' && !p.out && p.pos).map(p => ({ pos: p.pos }));
  orig.guide(); mons = real;
};
padButtons = function () { return main.hidden ? orig.padButtons() : [...main.querySelectorAll('button')].filter(b => b.offsetParent); };

/* no computer monsters online: the only monster is a player */
monsters = function (dt) { if (!net) return orig.monsters(dt); mons = []; };
rules = function (dt) {
  if (!net) return orig.rules(dt);
  if (cell(...gc(P.pos)) === 'P' && P.pos[1] < .8) return die('ابتلعتك الهاوية');
  if (role === 'hunter') return;
  for (const it of [...items]) if (len(sub(it.p, P.pos)) < 1.15) { tx({ t: 'take', id: it.id }); takeItem(it.id); }
  if (got >= total && Math.hypot(P.pos[0] - exit[0], P.pos[2] - exit[2]) < 1.3 && P.pos[1] < 2 && !net.asked) {
    net.asked = true; tx({ t: 'next', from: net.level }); setTimeout(() => { if (net) net.asked = false; }, 2000);
  }
  if (P.dead || !ends || held !== null || performance.now() < safeUntil) return;
  for (const p of peers.values()) if (p.role === 'hunter' && p.pos && len(sub(p.pos, P.pos)) < (p.skin === 'G' ? 1.9 : 1.1)) {
    safeUntil = performance.now() + 1000; return tx({ t: 'caught' });
  }
};

/* ---------- bots: the host's browser walks them away from the monster ---------- */
const brains = new Map();
let levelStart = [0, R, 0];
const randomCell = () => { let g; do g = [1 + Math.random() * (W - 2) | 0, 1 + Math.random() * (Hh - 2) | 0]; while (!walk(...g)); return g; };
function fleeTo(from, danger) {
  let best = null, score = -Infinity;
  for (let i = 0; i < 20; i++) {
    const g = randomCell(), way = path(from, g);
    if (!way.length) continue;
    let s = Math.random() * 4;
    if (danger) s += len(sub(centre(...g), danger)) - (way.some(c => len(sub(centre(...c), danger)) < CS * 1.5) ? 100 : 0);
    if (s > score) { score = s; best = way; }
  }
  return best || [];
}
setInterval(() => {
  if (!net || net.host !== net.id || !ends) return;
  const h = hunterId === net.id ? { pos: P.pos, skin: skinKind } : peers.get(hunterId), sent = [];
  for (const p of peers.values()) {
    if (!p.bot || p.out) continue;
    let b = brains.get(p.id);
    if (!b) brains.set(p.id, b = { at: (p.pos || levelStart).slice(), way: [], think: 0, yaw: 0, safe: performance.now() + 4000 });
    if (held !== p.id) {
      const near = h && h.pos && len(sub(h.pos, b.at)) < CS * 5;
      if ((b.think -= .066) <= 0 || !b.way.length) { b.think = near ? .8 : 3; b.way = fleeTo(gc(b.at), near ? h.pos : null); }
      if (b.way.length) {
        const c = centre(...b.way[0]), dx = c[0] - b.at[0], dz = c[2] - b.at[2], d = Math.hypot(dx, dz), step = (near ? 2.8 : 1.4) * .066;
        if (d <= step) { b.at = [c[0], R, c[2]]; b.way.shift(); }
        else { b.at = [b.at[0] + dx / d * step, R, b.at[2] + dz / d * step]; b.yaw = Math.atan2(-dx, -dz); }
      }
      if (h && h.pos && held === null && performance.now() > b.safe && len(sub(h.pos, b.at)) < (h.skin === 'G' ? 1.9 : 1.1)) {
        b.safe = performance.now() + 1000; tx({ t: 'caught', bot: p.id });
      }
    }
    sent.push([p.id, b.at.map(n => Math.round(n * 100) / 100), Math.round(b.yaw * 100) / 100]);
  }
  if (sent.length) tx({ t: 'bots', s: sent });
}, 66);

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
  const w = cv.clientWidth, h = cv.clientHeight, e = camPos(), f = fwd(P.yaw, P.pitch), s = [Math.cos(P.yaw), 0, -Math.sin(P.yaw)], u = cross(s, f),
    t = 1 / Math.tan((w / h < 1 ? 95 : 75) * Math.PI / 360);
  for (const p of peers.values()) {
    if (p.out) { p.tag.hidden = true; continue; }
    if (!p.pos || (grab && p.id === held)) continue;    // the held player is already drawn in the monster's hands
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
}, 66);
document.addEventListener('visibilitychange', () => { if (net && document.hidden) tx({ t: 'away' }); });

window.__net = () => ({ net, peers: [...peers.values()], tx });
home();
})();
