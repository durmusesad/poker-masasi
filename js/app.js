import { Game, bestHand, equity, RANKS, MAX_SEATS } from './engine.js?v=13';

const $ = s => document.querySelector(s);
const PREFIX = 'pokermasasi-dx26-';
const TABLE = 'tekmasa';           // herkes aynı masaya oturur
const SUIT = { s: '♠', h: '♥', d: '♦', c: '♣' };
const OFF_LIMIT = 120e3;           // 2 dk bağlanmayan oyuncu masadan kalkar

// Tarayıcı başına kimlik: sayfayı kapatıp açan aynı oyuncu olarak döner.
// Aynı tarayıcıda başka sekme bu kimlikle zaten oynuyorsa bu sekme kendine yeni kimlik alır.
let token = sessionStorage.getItem('pk_tab_token') || localStorage.getItem('pk_token');
if (!token) { token = crypto.randomUUID(); localStorage.setItem('pk_token', token); }
const bc = 'BroadcastChannel' in window ? new BroadcastChannel('pokermasasi') : null;
let tokenInUse = false;
if (bc) {
  bc.onmessage = e => {
    if (e.data?.q === 'kim' && mode && e.data.token === token) bc.postMessage({ a: 'bende', token });
    if (e.data?.a === 'bende' && e.data.token === token && !mode) tokenInUse = true;
  };
  bc.postMessage({ q: 'kim', token });
}
function ensureOwnToken() {
  if (!tokenInUse) return;
  token = crypto.randomUUID(); sessionStorage.setItem('pk_tab_token', token); tokenInUse = false;
}

let mode = null;        // 'host' | 'guest'
let peer = null;
let game = null;        // sadece krupiye tarayıcısında
let hostId = null;
const conns = new Map(); // krupiye: conn -> oyuncu id
let hostConn = null;     // misafir: krupiyeye bağlantı
let joined = false;
let myName = '';
let view = null, viewAt = 0;
let lastActionKey = '';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(n).toLocaleString('tr-TR');

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.h); toast.h = setTimeout(() => (t.hidden = true), ms);
}
function banner(msg) { const b = $('#banner'); b.textContent = msg || ''; b.hidden = !msg; }
function lobbyMsg(m) { $('#lobbyMsg').textContent = m || ''; }

function getName() {
  const n = $('#nameIn').value.trim().slice(0, 16);
  if (!n) { lobbyMsg('Önce adını yaz.'); $('#nameIn').focus(); return null; }
  localStorage.setItem('pk_name', n);
  return n;
}
function setBusy(b) { $('#enterBtn').disabled = b; }

// ---------- Giriş ----------
$('#nameIn').value = localStorage.getItem('pk_name') || '';
if (location.search) history.replaceState(null, '', location.pathname);
$('#enterBtn').onclick = () => {
  const n = getName(); if (!n) return;
  myName = n; setBusy(true); lobbyMsg('Masaya bağlanılıyor…');
  if (bc) bc.postMessage({ q: 'kim', token });
  setTimeout(() => { ensureOwnToken(); enterTries = 0; enter(); }, bc ? 250 : 0);
};
$('#nameIn').addEventListener('keydown', e => { if (e.key === 'Enter') $('#enterBtn').click(); });

function showGame() { $('#lobby').hidden = true; $('#game').hidden = false; }

// Masa tek: krupiye yoksa krupiye ol, varsa ona bağlan.
let enterTries = 0;
function enter() {
  if (peer && !peer.destroyed) peer.destroy();
  mode = null; hostConn = null;
  if (++enterTries > 5) { setBusy(false); lobbyMsg('Masaya bağlanılamadı. İnternetini kontrol edip tekrar dene.'); banner(joined ? 'Masaya bağlanılamadı. Sayfayı yenile.' : ''); return; }
  if (enterTries > 1) lobbyMsg(`Masaya bağlanılıyor… (${enterTries}. deneme)`);
  startHost();
}
const retryEnter = ms => setTimeout(enter, ms + Math.random() * 1500);

// ---------- Krupiye (masayı ilk açanın tarayıcısı) ----------
function loadSaved() {
  try {
    const sv = JSON.parse(localStorage.getItem('pk_table2') || 'null');
    return sv && Date.now() - sv.savedAt < 12 * 3600e3 && sv.hostId === token ? sv : null;
  } catch { return null; }
}

function startHost() {
  const p = new Peer(PREFIX + TABLE);
  peer = p;
  p.on('open', () => {
    mode = 'host'; enterTries = 0;
    if (!game) {
      const sv = loadSaved();
      game = new Game(sv ? sv.state : null);
      hostId = token; game.s.hostId = hostId; game.s.started = true;
      const now = Date.now();
      for (const q of game.players) {
        if (q.bot) game.removePlayer(q.id);
        else if (q.id !== hostId) { q.connected = false; q.offAt = now; }
      }
      game.addPlayer(hostId, myName);
    }
    setBusy(false); lobbyMsg(''); banner('');
    showGame(); broadcast();
    if (!hostTimer) hostTimer = setInterval(hostTick, 400);
  });
  p.on('connection', conn => {
    conn.on('data', m => onHostMsg(conn, m));
    conn.on('close', () => onConnClose(conn));
    conn.on('error', () => onConnClose(conn));
  });
  p.on('disconnected', () => { if (!p.destroyed && mode === 'host') setTimeout(() => p.reconnect(), 1500); });
  p.on('error', e => {
    if (peer !== p) return;
    if (e.type === 'unavailable-id' && !mode) { p.destroy(); startGuest(); }
    else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(e.type)) {
      if (!mode) { p.destroy(); retryEnter(2500); lobbyMsg('Sunucuya ulaşılamadı, tekrar deneniyor…'); }
      else banner('Bağlantı sorunu, yeniden deneniyor…');
    }
  });
}
let hostTimer = null;

function hostTick() {
  if (mode !== 'host') return;
  const now = Date.now();
  let ch = game.tick(now);
  for (const q of game.players) if (!q.connected && q.id !== hostId && q.offAt && now - q.offAt > OFF_LIMIT && !q.leaving) { game.removePlayer(q.id); ch = true; }
  if (ch) broadcast();
}

function onConnClose(conn) {
  const id = conns.get(conn);
  if (!conns.delete(conn) || !id) return;
  if (![...conns.values()].includes(id)) {
    game.setConnected(id, false);
    const q = game.find(id); if (q) q.offAt = Date.now();
    broadcast();
  }
}

function onHostMsg(conn, m) {
  if (!m || typeof m !== 'object') return;
  if (m.t === 'join') {
    const id = String(m.id || '').slice(0, 64);
    if (!id || id === hostId) { conn.send({ t: 'err', msg: 'Bu tarayıcı zaten masada.' }); return; }
    const p = game.addPlayer(id, String(m.name || '').trim().slice(0, 16) || 'Oyuncu');
    if (!p) { conn.send({ t: 'full' }); return; }
    p.offAt = 0;
    for (const [c, i] of conns) if (i === id && c !== conn) { conns.delete(c); c.close(); }
    conns.set(conn, id);
    broadcast();
    return;
  }
  const id = conns.get(conn);
  if (id) command(id, m);
}

function command(id, m) {
  if (mode === 'guest') { if (hostConn && hostConn.open) hostConn.send(m); return; }
  if (mode !== 'host') return;
  let err = null;
  const isHost = id === hostId;
  switch (m.t) {
    case 'act': err = game.act(id, m.a, m.amount); break;
    case 'rebuy': err = game.rebuy(id); break;
    case 'sit': game.setSitOut(id, m.out); break;
    case 'leave': game.removePlayer(id); break;
    case 'chat': err = game.addChat(id, m.text); break;
    case 'settings': if (isHost) game.updateSettings(m.v || {}); break;
    case 'kick': if (isHost) { const p = game.s.seats[m.seat]; if (p && p.id !== hostId) { game.removePlayer(p.id); for (const [c, i] of conns) if (i === p.id) { c.send({ t: 'kicked' }); conns.delete(c); setTimeout(() => c.close(), 300); } } } break;
    default: return;
  }
  if (err) sendErr(id, err);
  broadcast();
}

function sendErr(id, msg) {
  if (id === hostId) return toast(msg);
  for (const [c, i] of conns) if (i === id && c.open) c.send({ t: 'err', msg });
}

function broadcast() {
  for (const [c, id] of conns) if (c.open) c.send({ t: 'state', v: game.view(id) });
  view = game.view(hostId); viewAt = Date.now();
  render();
  try { localStorage.setItem('pk_table2', JSON.stringify({ hostId, state: game.s, savedAt: Date.now() })); } catch { }
}

// ---------- Misafir ----------
function startGuest() {
  const p = new Peer();
  peer = p;
  mode = 'guest';
  p.on('open', () => connectHost(p));
  p.on('disconnected', () => { if (!p.destroyed) setTimeout(() => p.reconnect(), 1500); });
  p.on('error', e => {
    if (peer !== p) return;
    if (e.type === 'peer-unavailable') {
      // Krupiye gitmiş: masayı biz devralmayı deneriz (ilk gelen krupiye olur)
      if (joined) banner('Masayı açan ayrıldı, masa yeniden kuruluyor…');
      p.destroy(); retryEnter(1500);
    } else if (['network', 'server-error', 'socket-error'].includes(e.type) && !joined) {
      p.destroy(); retryEnter(2500); lobbyMsg('Sunucuya ulaşılamadı, tekrar deneniyor…');
    }
  });
}

function connectHost(p) {
  if (p.destroyed || peer !== p) return;
  const conn = p.connect(PREFIX + TABLE, { reliable: true });
  hostConn = conn;
  const failT = setTimeout(() => { if (!conn.open && peer === p) { p.destroy(); retryEnter(1000); } }, 12000);
  conn.on('open', () => {
    clearTimeout(failT); conn.send({ t: 'join', id: token, name: myName });
    setTimeout(() => { if (!joined && peer === p) { p.destroy(); retryEnter(500); } }, 8000);
  });
  conn.on('data', m => {
    if (m.t === 'state') {
      if (!joined) { joined = true; setBusy(false); lobbyMsg(''); showGame(); }
      enterTries = 0; banner(''); view = m.v; viewAt = Date.now(); render();
    } else if (m.t === 'err') {
      if (joined) toast(m.msg);
      else if (m.msg.includes('zaten masada')) { token = crypto.randomUUID(); sessionStorage.setItem('pk_tab_token', token); conn.send({ t: 'join', id: token, name: myName }); }
      else { p.destroy(); setBusy(false); lobbyMsg(m.msg); }
    }
    else if (m.t === 'full') { p.destroy(); setBusy(false); lobbyMsg('Masa dolu (en fazla 5 kişi).'); if (joined) location.reload(); }
    else if (m.t === 'kicked') { p.destroy(); toast('Masadan çıkarıldın.', 5000); setTimeout(() => location.reload(), 1500); }
  });
  conn.on('close', () => {
    if (hostConn !== conn || p.destroyed || peer !== p) return;
    banner('Bağlantı koptu, yeniden bağlanılıyor…');
    p.destroy(); retryEnter(1500);
  });
}

const send = m => command(mode === 'host' ? hostId : token, m);

// ---------- Çizim ----------
function cardHTML(c, extra = '', attrs = '') {
  if (!c) return `<div class="card back ${extra}" ${attrs}></div>`;
  const r = c[0] === 'T' ? '10' : c[0];
  const red = c[1] === 'h' || c[1] === 'd';
  return `<div class="card ${red ? 'red' : ''} ${extra}" ${attrs}><span class="r">${r}<br>${SUIT[c[1]]}</span><span class="s">${SUIT[c[1]]}</span></div>`;
}

// Çipler: 5 renk, 5 değer. Giriş: 5'lik ve 10'luktan 10'ar, diğerlerinden 5'er = 1.025
const DENOMS = [[100, '#1f1f24'], [50, '#2f5fb3'], [25, '#2e8b57'], [10, '#c0392b'], [5, '#ece6d6']];
const START_SET = { 100: 5, 50: 5, 25: 5, 10: 10, 5: 10 };
// Miktarı çiplere böl. caps verilirse her değerden en fazla giriş setindeki kadar (büyükten küçüğe), artanı büyük çiplerle
function breakdown(n, caps = null) {
  const cnt = Object.fromEntries(DENOMS.map(([d]) => [d, 0]));
  if (caps) for (const [d] of DENOMS) { const k = Math.min(Math.floor(n / d), caps[d]); cnt[d] = k; n -= k * d; }
  for (const [d] of DENOMS) { const k = Math.floor(n / d); cnt[d] += k; n -= k * d; }
  return cnt;
}
const chipI = c => `<i style="--c:${c}"></i>`;
function chipsHTML(n, maxStacks = 4, per = 7) {
  const cnt = breakdown(n), stacks = [];
  for (const [d, c] of DENOMS) {
    let k = cnt[d];
    while (k > 0 && stacks.length < maxStacks) { const t = Math.min(k, per); stacks.push(Array(t).fill(c)); k -= t; }
  }
  return `<div class="chips">${stacks.map(s => `<div class="stack">${s.map(chipI).join('')}</div>`).join('')}</div>`;
}
// Oyuncunun kendi çipleri: her değer ayrı kule, altında adet
function myChipsHTML(n) {
  const cnt = breakdown(n, START_SET);
  return `<div class="chips mine">${DENOMS.filter(([d]) => cnt[d]).map(([d, c]) =>
    `<div class="col" data-den="${d}" data-n="${cnt[d]}" style="--c:${c}"><div class="stack">${Array(Math.min(cnt[d], 12)).fill(c).map(chipI).join('')}</div><span class="den" style="--c:${c}">${d}</span><span class="cnt">×${cnt[d]}</span></div>`).join('')}</div>`;
}

// Animasyonlar: her öğe anahtarıyla bir kez oynar; yeniden çizimde kaldığı yerden sürer
const anim = new Map();
let animHand = -1, primed = false;
function applyAnims() {
  const now = performance.now();
  const mid = el => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  for (const el of document.querySelectorAll('[data-k]')) {
    const k = el.dataset.k;
    let t = anim.get(k);
    if (t === undefined) { t = primed ? now + (+el.dataset.d || 0) : -1e9; anim.set(k, t); }
    const dur = +el.dataset.dur || 420, e = now - t;
    if (e >= dur) continue;
    const name = el.dataset.anim || 'fly';
    if (name === 'fly' || name === 'slide') {
      const f = el.dataset.from;
      const src = f === 'deck' ? $('#deck') : f === 'pot' ? $('#potChips') : document.querySelector(`.seat[data-seat="${f}"] .plate`);
      if (!src) continue;
      const [sx, sy] = mid(src), [tx, ty] = mid(el);
      el.style.setProperty('--dx', sx - tx + 'px'); el.style.setProperty('--dy', sy - ty + 'px');
    }
    el.style.animation = `${name} ${dur}ms cubic-bezier(.2,.75,.3,1) ${-e}ms both`;
  }
  primed = true;
}

// Koltuklar masanın kenarında: yarış pisti biçimine yakın süperelips
const se = (c, p = 0.62) => Math.sign(c) * Math.abs(c) ** p;
const avatarColor = s => `hsl(${[...s].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) % 360} 50% 40%)`;

function winCards() {
  const set = new Set();
  if (view?.phase === 'handover' && view.result?.showdown) for (const w of view.result.winners) for (const c of w.cards) set.add(c);
  return set;
}

function render() {
  if (!view) return;
  const v = view;
  const mySeat = v.me ? v.me.seat : 0;
  const wins = winCards();
  const winnerSeats = new Set(v.phase === 'handover' && v.result ? v.result.winners.map(w => w.seat) : []);

  // Masa ortası
  if (v.handNo !== animHand) { anim.clear(); animHand = v.handNo; }
  const meSeat = v.me && v.seats[v.me.seat];
  const hintCards = v.phase !== 'handover' ? hintHTML(v, meSeat, null).cards : new Set();
  const hc = c => hintCards.has(c) ? 'hl' : '';
  const H = v.handNo;
  const boardSlots = [];
  for (let i = 0; i < 5; i++) boardSlots.push(v.board[i]
    ? cardHTML(v.board[i], wins.has(v.board[i]) ? 'win' : (wins.size ? 'dim' : hc(v.board[i])), `data-k="bd${H}-${i}" data-from="deck" data-d="${i < 3 ? i * 160 : 0}" data-dur="480"`)
    : '<div class="card slot"></div>');
  $('#board').innerHTML = boardSlots.join('');
  $('#deck').hidden = v.phase === 'waiting';
  const betsOnTable = v.seats.reduce((a, p) => a + (p ? p.bet : 0), 0);
  const showPot = v.pot > 0 && v.phase !== 'handover';
  $('#potChips').innerHTML = showPot ? chipsHTML(v.pot, 6) : '';
  $('#pot').innerHTML = v.pot + betsOnTable > 0 && v.phase !== 'handover' ? `Pot <b>${fmt(v.pot + betsOnTable)}</b>` : '';
  let res = '';
  if (v.phase === 'handover' && v.result) {
    res = v.result.winners.map(w => `<div><b>${esc(w.name)}</b> ${fmt(w.amount)} kazandı${w.hand ? ` · ${esc(w.hand)}` : ''}</div>`).join('');
  } else if (v.phase === 'waiting') {
    res = `<div class="muted">En az 2 oyuncu bekleniyor…</div>`;
  }
  $('#result').innerHTML = res;

  // Koltuklar
  const html = [];
  // Oyuncuları kendimden başlayarak saat yönünde, masaya eşit aralıkla diz
  const occ = v.seats.filter(Boolean).sort((a, b) => ((a.seat - mySeat + MAX_SEATS) % MAX_SEATS) - ((b.seat - mySeat + MAX_SEATS) % MAX_SEATS));
  const slots = Math.max(occ.length, v.me ? 2 : 1);
  const dealt = occ.filter(p => p.cardCount || (p.hole && p.hole.length));
  const wonBy = new Map(v.phase === 'handover' && v.result ? v.result.winners.map(w => [w.seat, w.amount]) : []);
  for (const [i, p] of occ.entries()) {
    const ang = Math.PI / 2 + (v.me ? i : i + 0.5) * 2 * Math.PI / slots;
    const c = Math.cos(ang), s = Math.sin(ang);
    const x = 50 + 45 * se(c), y = 50 + 44 * se(s);
    const bx = 50 + 34 * se(c), by = 50 + (s < 0 ? 29 : 21) * se(s);
    const dx = 50 + 35 * se(Math.cos(ang - 0.28)), dy = 50 + 31 * se(Math.sin(ang - 0.28));
    const turn = v.toAct === p.seat && v.phase !== 'handover' && v.phase !== 'waiting';
    const cls = ['seat', p.isMe && 'me', turn && 'turn', p.folded && 'folded', !p.connected && 'off', winnerSeats.has(p.seat) && 'winner', (!p.inHand && v.phase !== 'waiting') && 'out'].filter(Boolean).join(' ');
    let cards = '';
    const di = dealt.indexOf(p);
    const dealAttr = r => `data-k="h${H}-${p.seat}-${r}" data-from="deck" data-d="${(r * dealt.length + di) * 120 + 80}"`;
    if (p.hole && p.hole.length) cards = p.hole.map((c, r) => cardHTML(c, wins.size ? (wins.has(c) ? 'win' : 'dim') : (p.isMe ? hc(c) : ''),
      p.isMe || v.phase !== 'handover' ? dealAttr(r) : `data-k="fl${H}-${p.seat}-${r}" data-anim="flip" data-d="${r * 90}" data-dur="500"`)).join('');
    else if (p.cardCount) cards = cardHTML(null, '', dealAttr(0)) + cardHTML(null, '', dealAttr(1));
    let status = p.lastAction ? esc(p.lastAction) : '';
    if (!p.connected) status = 'Bağlantı yok';
    else if (p.sitOut) status = 'Mola';
    else if (p.chips === 0 && !p.inHand) status = 'Fiş yok';
    const won = wonBy.get(p.seat);
    const said = (v.chat || []).filter(m => m.seat === p.seat && m.name === p.name && Date.now() - m.at < 5000).pop();
    html.push(`
      <div class="${cls}" data-seat="${p.seat}" style="left:${x}%;top:${y}%">
        ${said ? `<div class="bubble" style="animation-delay:${-(Date.now() - said.at)}ms">${esc(said.text)}</div>` : ''}
        <div class="hole">${cards}</div>
        <div class="plate">
          <div class="av" style="background:${avatarColor(p.name)}">${esc([...p.name][0].toUpperCase())}</div>
          <div class="info2">
            <div class="nm">${esc(p.name)}</div>
            <div class="ch">${fmt(p.chips)}</div>
          </div>
          ${status ? `<div class="st">${status}</div>` : ''}
          ${turn ? '<div class="timer"><i></i></div>' : ''}
        </div>
      </div>
      ${v.button === p.seat && v.phase !== 'waiting' ? `<div class="dealer" style="left:${dx}%;top:${dy}%" data-k="dl${H}" data-anim="pop" data-dur="400">D</div>` : ''}
      ${p.bet > 0 ? `<div class="bet" style="left:${bx}%;top:${by}%" data-k="b${H}${v.phase}${p.seat}-${p.bet}" data-from="${p.seat}" data-anim="slide" data-dur="380">${chipsHTML(p.bet, 3, 6)}<span>${fmt(p.bet)}</span></div>` : ''}
      ${won ? `<div class="bet won" style="left:${bx}%;top:${by}%" data-k="w${H}-${p.seat}" data-from="pot" data-anim="slide" data-d="350" data-dur="700">${chipsHTML(won, 4, 7)}<span>+${fmt(won)}</span></div>` : ''}`);
  }
  $('#seats').innerHTML = html.join('');
  applyAnims();

  // Üst bar
  $('#settingsBtn').hidden = !(v.me && v.me.isHost);
  $('#sitBtn').hidden = !v.me;
  if (v.me) $('#sitBtn').textContent = v.me.sitOut ? 'Oyuna dön' : 'Mola ver';

  renderActions();
  renderChat();
  tickTimer();
}

// ---------- El ipuçları (oyunu bilmeyenler için) ----------
const RNAME = { A: 'As', K: 'Papaz', Q: 'Kız', J: 'Vale', T: '10' };
const rn = r => RNAME[r] || r;
const cardTxt = c => `${rn(c[0])}${SUIT[c[1]]}`;
const SUIT_NAME = { s: 'maça', h: 'kupa', d: 'karo', c: 'sinek' };
let eqCache = { key: '', val: 0 };

function myEquity(hole, board, opp) {
  const key = hole.join() + '|' + board.join() + '|' + opp;
  if (eqCache.key !== key) eqCache = { key, val: equity(hole, board, opp, 400) };
  return eqCache.val;
}

// Elin ne olduğu, hangi kartların oluşturduğu ve olası çekişler
function analyzeHand(hole, board) {
  const all = [...hole, ...board];
  const out = { title: '', detail: '', draw: '', cards: new Set() };
  if (board.length === 0) {
    const [a, b] = hole;
    const hi = RANKS.indexOf(a[0]) >= RANKS.indexOf(b[0]) ? a : b, lo = hi === a ? b : a;
    if (a[0] === b[0]) { out.title = `Cep peri: iki ${rn(a[0])}`; out.detail = RANKS.indexOf(a[0]) >= RANKS.indexOf('T') ? 'Büyük cep peri: çok güçlü bir başlangıç!' : 'Elinde çift var; masaya üçüncüsü gelirse üçlü olur.'; hole.forEach(c => out.cards.add(c)); }
    else {
      out.title = `${rn(hi[0])} – ${rn(lo[0])}`;
      const notes = [];
      if (a[1] === b[1]) notes.push('aynı renk (floş şansı)');
      if (Math.abs(RANKS.indexOf(a[0]) - RANKS.indexOf(b[0])) === 1) notes.push('ardışık (kent şansı)');
      if (RANKS.indexOf(lo[0]) >= RANKS.indexOf('T')) notes.push('iki büyük kart');
      out.detail = notes.length ? 'Artısı: ' + notes.join(', ') + '.' : 'Henüz bir şey yok; masaya açılacak kartlar belirleyecek.';
    }
    return out;
  }
  const bh = bestHand(all);
  const cnt = {};
  for (const c of bh.cards) cnt[c[0]] = (cnt[c[0]] || 0) + 1;
  const ranksBy = n => Object.keys(cnt).filter(r => cnt[r] === n).sort((x, y) => RANKS.indexOf(y) - RANKS.indexOf(x));
  let key = [];
  switch (bh.cat) {
    case 0: {
      const top = hole.slice().sort((x, y) => RANKS.indexOf(y[0]) - RANKS.indexOf(x[0]))[0];
      out.title = 'Elinde bir şey yok';
      out.detail = `En yüksek kartın ${cardTxt(top)}. Masadaki bir kartla eşleşirsen per olur.`;
      key = [top]; break;
    }
    case 1: out.title = `Per (çift): iki ${rn(ranksBy(2)[0])}`; key = bh.cards.filter(c => cnt[c[0]] === 2); break;
    case 2: { const [x, y] = ranksBy(2); out.title = `Döper (iki çift): ${rn(x)} ve ${rn(y)} perleri`; key = bh.cards.filter(c => cnt[c[0]] === 2); break; }
    case 3: out.title = `Üçlü: üç ${rn(ranksBy(3)[0])}`; key = bh.cards.filter(c => cnt[c[0]] === 3); break;
    case 4: out.title = 'Kent (sıralı 5 kart)'; key = bh.cards; break;
    case 5: out.title = `Renk / Floş (5 ${SUIT_NAME[bh.cards[0][1]]})`; key = bh.cards; break;
    case 6: out.title = `Ful: ${rn(ranksBy(3)[0])} üçlü + ${rn(ranksBy(2)[0])} per`; key = bh.cards; break;
    case 7: out.title = `Kare: dört ${rn(ranksBy(4)[0])}!`; key = bh.cards.filter(c => cnt[c[0]] === 4); break;
    case 8: out.title = bh.name === 'Royal Flush' ? 'ROYAL FLUSH! 👑' : 'Sıralı Renk (Straight Flush)!'; key = bh.cards; break;
  }
  key.forEach(c => out.cards.add(c));
  if (bh.cat > 0) {
    const mine = key.filter(c => hole.includes(c)), table = key.filter(c => !hole.includes(c));
    out.detail = !mine.length
      ? 'Dikkat: bu el tamamen masada, herkesin elinde aynısı var.'
      : `Elindeki ${mine.map(cardTxt).join(' ')}${table.length ? ' + masadaki ' + table.map(cardTxt).join(' ') : ''}.`;
  }
  // Çekişler: bir kart sonra gelebilecek eller
  if (board.length < 5 && bh.cat < 5) {
    const bySuit = {};
    for (const c of all) (bySuit[c[1]] ||= []).push(c);
    for (const [su, cs] of Object.entries(bySuit)) if (cs.length === 4 && cs.some(c => hole.includes(c))) {
      out.draw = `Renge 1 kart kaldı: 4 ${SUIT_NAME[su]} var, bir ${SUIT_NAME[su]} daha gelirse floş!`;
      cs.forEach(c => out.cards.add(c));
    }
    if (!out.draw && bh.cat < 4) {
      const have = new Set(all.map(c => RANKS.indexOf(c[0]) + 2));
      if (have.has(14)) have.add(1);
      const holeR = new Set(hole.flatMap(c => { const v = RANKS.indexOf(c[0]) + 2; return v === 14 ? [14, 1] : [v]; }));
      const outs = new Set();
      for (let lo = 10; lo >= 1; lo--) {
        const win = [0, 1, 2, 3, 4].map(i => lo + i);
        const miss = win.filter(v => !have.has(v));
        if (miss.length === 1 && win.some(v => holeR.has(v))) outs.add(miss[0] === 1 ? 'A' : RANKS[miss[0] - 2]);
      }
      if (outs.size) out.draw = `Kente 1 kart kaldı: ${[...outs].map(rn).join(' veya ')} gelirse kent!`;
    }
  }
  return out;
}

function hintHTML(v, me, L) {
  if (!me || !me.hole || !me.hole.length || !me.inHand || me.folded || !['preflop', 'flop', 'turn', 'river'].includes(v.phase)) return { html: '', cards: new Set() };
  const a = analyzeHand(me.hole, v.board);
  const opp = Math.max(1, v.seats.filter(p => p && p.inHand && !p.folded && !p.isMe).length);
  const eq = myEquity(me.hole, v.board, opp);
  const pct = Math.round(eq * 100);
  const col = eq >= 0.6 ? '#3fbf7f' : eq >= 1 / (opp + 1) ? '#e7c15a' : '#d65a5a';
  let tip = '';
  if (L) {
    const pot = v.pot + v.seats.reduce((s, p) => s + (p ? p.bet : 0), 0);
    if (L.toCall > 0) {
      const need = L.toCall / (pot + L.toCall);
      tip = eq > need + 0.2 && L.canRaise ? '💡 Elin güçlü: <b>arttırmayı</b> düşünebilirsin.'
        : eq >= need ? `💡 <b>Görmek</b> mantıklı (gereken şans %${Math.round(need * 100)}, seninki %${pct}).`
        : `💡 Zayıf görünüyor: <b>pas</b> mantıklı (görmek için %${Math.round(need * 100)} şans gerekir).`;
    } else tip = eq > Math.max(0.55, 1.6 / (opp + 1)) && L.canRaise ? '💡 Elin iyi: <b>bahis</b> yapıp potu büyüt.' : '💡 Bahis yok: <b>kontrol</b> et, bedavaya devam.';
  }
  const html = `
    <div class="hint">
      <div class="hint-top"><b>${a.title}</b><span class="eq" style="color:${col}" title="Rastgele 400 el oynatılarak hesaplandı">%${pct} şans</span><button class="help" id="helpBtn" title="El sıralaması">?</button></div>
      ${a.draw ? `<div class="hint-d draw">🎯 ${a.draw}</div>` : ''}
      ${tip ? `<div class="hint-tip">${tip}</div>` : ''}
    </div>`;
  return { html, cards: a.cards };
}

// ---------- Hamle alanı: çiplerle arttırma ----------
let extra = 0, extraHist = [];
const chipColor = val => (DENOMS.find(([d]) => val >= d) || DENOMS[DENOMS.length - 1])[1];

function renderActions() {
  const v = view;
  const box = $('#actions');
  const me = v.me && v.seats[v.me.seat];
  const L = v.me && v.me.legal;
  const key = JSON.stringify([v.phase, v.handNo, v.toAct, v.currentBet, L, v.canStart, v.started, me && me.chips, me && me.bet, me && me.inHand, me && me.folded, v.me && v.me.sitOut, v.board.length, v.seats.filter(Boolean).length]);
  if (key === lastActionKey) return;
  lastActionKey = key;
  extra = 0; extraHist = [];
  clearThrown();

  if (!v.me) { box.innerHTML = '<div class="info">İzleyici olarak bakıyorsun.</div>'; return; }
  const hint = hintHTML(v, me, L).html;
  const mine = `
    <div class="mystack">
      ${me.chips > 0 ? myChipsHTML(me.chips) : ''}
      <div class="mystack-l"><small>Fişlerin</small><b>${fmt(me.chips)}</b>${me.bet > 0 ? `<small>Masada: ${fmt(me.bet)}</small>` : ''}</div>
    </div>`;

  if (L) {
    const pot = v.pot + v.seats.reduce((a, p) => a + (p ? p.bet : 0), 0);
    const room = L.maxTo - L.minTo;
    const rack = DENOMS.map(([d]) => d).reverse().filter(x => x <= room);
    const presets = [];
    const half = v.currentBet + Math.floor((pot + L.toCall) / 2), full = v.currentBet + pot + L.toCall;
    if (half > L.minTo && half < L.maxTo) presets.push(['½ Pot', half]);
    if (full > L.minTo && full < L.maxTo) presets.push(['Pot', full]);
    box.innerHTML = `
      <div class="act-l">${mine}${hint}</div>
      <div class="act-r">
      <div class="row main">
        <button class="btn fold" data-a="fold">Pas<small>elini bırak</small></button>
        ${L.canCheck ? '<button class="btn check" data-a="check">Kontrol<small>bedava devam</small></button>'
                     : `<button class="btn call" data-a="call">${L.toCall >= me.chips ? 'All-in' : 'Gör'} ${fmt(L.toCall)}<small>bahsi eşitle</small></button>`}
        ${L.canRaise ? `<button class="btn raise" data-a="raise" id="raiseBtn"></button>` : ''}
      </div>
      ${L.canRaise ? `
      <div class="raisebox">
        <div class="pile" id="pile"></div>
        <div class="rack">
          ${rack.map(x => `<button class="pchip" data-chip="${x}" style="--c:${chipColor(x)}" title="+${fmt(x)}"><span>${x}</span></button>`).join('')}
          <button class="pchip allin" data-to="${L.maxTo}" title="Tüm fişlerin"><span>ALL<br>IN</span></button>
        </div>
        <div class="rack-hint">Çipleri tutup masaya sürükle ya da fırlat · tıklarsan da eklenir</div>
        <div class="rack-x">
          ${presets.map(([n, a]) => `<button class="btn small" data-to="${a}">${n}</button>`).join('')}
          <button class="btn small ghost" id="undoChip">↶ Geri al</button>
          <button class="btn small ghost" id="clearChip">Sıfırla</button>
        </div>
      </div>` : ''}
      </div>`;
    const raiseTo = () => Math.min(L.maxTo, L.minTo + extra);
    const upd = () => {
      const b = $('#raiseBtn'); if (!b) return;
      const to = raiseTo();
      b.innerHTML = to >= L.maxTo ? `All-in ${fmt(L.maxTo)}<small>tüm fişlerin</small>` : `${L.isBet ? 'Bahis' : 'Arttır'} ${fmt(to)}<small>${extra ? 'çiplerle seçtin' : 'en az bu kadar'}</small>`;
      $('#pile').innerHTML = `${chipsHTML(to - L.myBet, 6, 8)}<div class="pile-l">${L.isBet ? 'Bahsin' : 'Arttırman'}: <b>${fmt(to)}</b></div>`;
      $('#undoChip').disabled = !extraHist.length; $('#clearChip').disabled = !extra;
      refreshMine();
    };
    upd();
    box.querySelectorAll('[data-a]').forEach(b => b.onclick = () => send({ t: 'act', a: b.dataset.a, amount: b.dataset.a === 'raise' ? raiseTo() : undefined }));
    // Bahse ekle: chip = masaya atılmış fiziksel çip (geri alınca o da kalkar)
    const add = (el, next, chip = null) => {
      if (next === extra) return false;
      extraHist.push({ v: extra, chip }); extra = next; if (el) flyChip(el); upd();
      return true;
    };
    throwCtx = {
      room: () => room - extra,
      land: ch => add(null, Math.min(room, extra + ch.val), ch),
    };
    box.querySelectorAll('[data-chip], .col[data-den]').forEach(b => bindChipDrag(b, () => +(b.dataset.chip || b.dataset.den), v => add(b, Math.min(room, extra + v))));
    box.querySelectorAll('[data-to]').forEach(b => b.onclick = () => add(b, Math.min(room, +b.dataset.to - L.minTo)));
    $('#undoChip')?.addEventListener('click', () => { const h = extraHist.pop(); if (h) { extra = h.v; if (h.chip) dropThrown(h.chip); upd(); } });
    $('#clearChip')?.addEventListener('click', () => { extraHist = []; extra = 0; clearThrown(); upd(); });
    bindHelp();
    return;
  }

  let info = '';
  if (v.phase === 'waiting') {
    info = '';
  } else if (v.phase === 'handover') {
    info = '<div class="info" id="nextIn"></div>';
  } else {
    const t = v.seats[v.toAct];
    info = `<div class="info">${me.inHand && !me.folded ? '' : (me.inHand ? 'Pas geçtin · ' : 'Sonraki eli bekliyorsun · ')}Sıra: <b>${t ? esc(t.name) : ''}</b></div>`;
  }
  const rebuy = me.chips === 0 && !(me.inHand && !me.folded && v.phase !== 'handover' && v.phase !== 'waiting')
    ? '<button class="btn primary" id="rebuyBtn">Yeniden fiş al</button>' : '';
  box.innerHTML = `<div class="act-l">${mine}${hint}</div>` + (info || rebuy ? `<div class="act-r">${info}${rebuy}</div>` : '');
  $('#rebuyBtn')?.addEventListener('click', () => send({ t: 'rebuy' }));
  bindHelp();
}

// ---------- Fiziksel çip: tut, sürükle, masaya fırlat ----------
// Çip masanın keçesinde kayar (sürtünme), kenara ve diğer çiplere çarpıp seker, hızlı atılınca havada zıplar.
// Keçede durursa bahse eklenir; keçeye hiç girmezse yerine geri döner.
let throwCtx = null;
const thrown = [];          // masadaki/uçan çipler
let physRaf = 0;
const CHIP_R = () => Math.max(17, Math.min(28, $('#table').clientWidth * 0.028));

function tableBox() {
  const t = $('#table').getBoundingClientRect(), f = $('#table .felt').getBoundingClientRect();
  return { t, fx: f.left - t.left, fy: f.top - t.top, fw: f.width, fh: f.height };
}
function layer() {
  let l = $('#throwLayer');
  if (!l) { l = document.createElement('div'); l.id = 'throwLayer'; $('#table').append(l); }
  return l;
}
// Stadyum (yarış pisti) biçimli keçe: en yakın orta çizgi noktası ve uzaklık
function feltNearest(b, x, y) {
  const horiz = b.fw >= b.fh, r = (horiz ? b.fh : b.fw) / 2;
  let cx, cy;
  if (horiz) { cy = b.fy + r; cx = Math.max(b.fx + r, Math.min(b.fx + b.fw - r, x)); }
  else { cx = b.fx + r; cy = Math.max(b.fy + r, Math.min(b.fy + b.fh - r, y)); }
  const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy) || 1e-6;
  return { r, d, nx: dx / d, ny: dy / d };
}
function drawChip(c) {
  const R = c.R, s = 1 + c.z / 70;
  c.el.style.transform = `translate(${c.x - R}px, ${c.y - R - c.z * .6}px) rotate(${c.rot}deg) scale(${s})`;
  c.el.style.setProperty('--sh', `${2 + c.z * .5}px`);
  c.el.style.setProperty('--sb', `${4 + c.z * .6}px`);
}
function makeChip(val, x, y) {
  const el = document.createElement('div');
  el.className = 'tchip';
  el.style.setProperty('--c', chipColor(val));
  const R = CHIP_R();
  el.style.width = el.style.height = R * 2 + 'px';
  el.innerHTML = `<span>${val}</span>`;
  layer().append(el);
  const c = { el, val, x, y, vx: 0, vy: 0, z: 0, vz: 0, rot: Math.random() * 360, spin: 0, R, entered: false, counted: false, state: 'drag' };
  thrown.push(c); drawChip(c);
  return c;
}

function bindChipDrag(src, valOf, onClick) {
  src.style.touchAction = 'none';
  src.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !throwCtx) return;
    const val = valOf();
    if (src.classList.contains('empty')) return;
    e.preventDefault();
    const b = tableBox();
    const sx = e.clientX, sy = e.clientY;
    let c = null, moved = false;
    const samples = [];
    const pos = ev => [ev.clientX - b.t.left, ev.clientY - b.t.top];
    const move = ev => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 7) {
        moved = true;
        if (val > throwCtx.room()) { toast('Bu kadar fişin yok / üst sınıra ulaştın'); cleanup(); return; }
        c = makeChip(val, ...pos(ev)); c.el.classList.add('held'); c.src = src;
        src.classList.add('grab');
      }
      if (!c) return;
      [c.x, c.y] = pos(ev);
      c.z = 14; drawChip(c);
      samples.push({ x: c.x, y: c.y, t: performance.now() });
      while (samples.length > 2 && samples[0].t < performance.now() - 90) samples.shift();
    };
    const up = () => {
      cleanup();
      if (!moved) { onClick(val); return; }
      if (!c) return;
      c.el.classList.remove('held');
      const a = samples[0], z = samples[samples.length - 1];
      const dt = Math.max(16, (z?.t || 0) - (a?.t || 0));
      // px/ms → px/kare (60 fps), aşırı hızları sınırla
      let vx = a ? (z.x - a.x) / dt * 16 : 0, vy = a ? (z.y - a.y) / dt * 16 : 0;
      const sp = Math.hypot(vx, vy), max = 55;
      if (sp > max) { vx *= max / sp; vy *= max / sp; }
      Object.assign(c, { vx, vy, vz: Math.min(Math.hypot(vx, vy) * .35, 11), spin: (Math.random() - .5) * Math.hypot(vx, vy) * 1.5, state: 'fly' });
      startPhys();
    };
    const cleanup = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); src.classList.remove('grab'); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  });
}

function startPhys() { if (!physRaf) { physLast = performance.now(); physRaf = requestAnimationFrame(physStep); } }
let physLast = 0;
function physStep(now) {
  physRaf = 0;
  const k = Math.min(2.5, (now - physLast) / 16.67); physLast = now;
  const b = tableBox();
  let active = false;
  const live = thrown.filter(c => c.state === 'fly' || c.state === 'rest');
  for (const c of live) {
    if (c.state !== 'fly') continue;
    active = true;
    // Havada: yerçekimi; yerde: keçe sürtünmesi
    if (c.z > 0 || c.vz > 0) {
      c.vz -= 0.9 * k; c.z += c.vz * k;
      if (c.z <= 0) { c.z = 0; c.vz = c.vz < -2.2 ? -c.vz * 0.45 : 0; c.vx *= 0.9; c.vy *= 0.9; }
    }
    const fr = Math.pow(c.z > 0 ? 0.995 : 0.92, k);
    c.vx *= fr; c.vy *= fr; c.spin *= fr;
    c.x += c.vx * k; c.y += c.vy * k; c.rot += c.spin * k;
    // Kenardan (deri rail) sekme
    const n = feltNearest(b, c.x, c.y), lim = n.r - c.R * 0.9;
    if (!c.entered && n.d < lim) c.entered = true;
    if (c.entered && n.d > lim) {
      c.x -= n.nx * (n.d - lim); c.y -= n.ny * (n.d - lim);
      const vn = c.vx * n.nx + c.vy * n.ny;
      if (vn > 0) { c.vx -= 1.65 * vn * n.nx; c.vy -= 1.65 * vn * n.ny; c.spin = -c.spin * .8 + vn * 3; bumpRail(); }
    }
    if (Math.hypot(c.vx, c.vy) < 0.12 && c.z === 0 && c.vz === 0) settle(c);
  }
  // Çip-çip çarpışması (eşit kütle, esnek çarpışma)
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const p = live[i], q = live[j];
    if (p.z > 8 || q.z > 8) continue;
    const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy), min = p.R + q.R;
    if (d >= min || d === 0) continue;
    const nx = dx / d, ny = dy / d, o = (min - d) / 2;
    p.x -= nx * o; p.y -= ny * o; q.x += nx * o; q.y += ny * o;
    const rel = (q.vx - p.vx) * nx + (q.vy - p.vy) * ny;
    if (rel < 0) {
      const imp = -rel * 0.9;
      p.vx -= imp * nx; p.vy -= imp * ny; q.vx += imp * nx; q.vy += imp * ny;
      for (const c of [p, q]) if (c.state === 'rest') c.state = 'fly';
      p.spin += imp * 4; q.spin -= imp * 4; active = true;
    }
  }
  for (const c of live) drawChip(c);
  if (active) physRaf = requestAnimationFrame(physStep);
}
function settle(c) {
  c.vx = c.vy = c.spin = 0;
  if (c.counted) { c.state = 'rest'; return; }
  const inside = feltNearest(tableBox(), c.x, c.y).d < feltNearest(tableBox(), c.x, c.y).r;
  if (inside && c.entered && throwCtx && c.val <= throwCtx.room()) {
    c.state = 'rest'; c.counted = true; c.el.classList.add('landed');
    throwCtx.land(c);
  } else returnChip(c);
}
// Keçeye girmeyen ya da sığmayan çip geldiği yere döner
function returnChip(c) {
  c.state = 'back';
  const t = $('#table').getBoundingClientRect(), r = c.src?.isConnected ? c.src.getBoundingClientRect() : null;
  const tx = r ? r.left + r.width / 2 - t.left : c.x, ty = r ? r.top + r.height / 2 - t.top : c.y + 200;
  c.el.animate([{ transform: c.el.style.transform }, { transform: `translate(${tx - c.R}px, ${ty - c.R}px) scale(.6)`, opacity: .2 }], { duration: 380, easing: 'cubic-bezier(.3,.6,.4,1)' }).onfinish = () => dropThrown(c, true);
}
function dropThrown(c, instant = false) {
  const i = thrown.indexOf(c); if (i >= 0) thrown.splice(i, 1);
  if (instant || !c.el.animate) return c.el.remove();
  c.state = 'gone';
  c.el.animate([{ opacity: 1 }, { opacity: 0, transform: c.el.style.transform + ' scale(.5)' }], { duration: 250 }).onfinish = () => c.el.remove();
}
function clearThrown() { for (const c of thrown.slice()) dropThrown(c); throwCtx = null; }
function bumpRail() {
  const r = $('#table .rail'); if (!r?.animate || bumpRail.t > performance.now() - 120) return;
  bumpRail.t = performance.now();
  r.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.004)' }, { transform: 'scale(1)' }], { duration: 160 });
}
// Masaya atılan çipler kendi kulelerinden eksilsin
function refreshMine() {
  const used = {};
  for (const c of thrown) if (c.counted) used[c.val] = (used[c.val] || 0) + 1;
  for (const col of document.querySelectorAll('.col[data-den]')) {
    const d = +col.dataset.den, left = Math.max(0, +col.dataset.n - (used[d] || 0));
    col.querySelector('.cnt').textContent = '×' + left;
    col.querySelectorAll('.stack i').forEach((i, k) => i.style.visibility = k < left ? '' : 'hidden');
    col.classList.toggle('empty', left === 0);
  }
}

// Tıklanan çip, yığına doğru uçar
function flyChip(src) {
  const pile = $('#pile');
  if (!pile || !src.animate) return;
  const a = src.getBoundingClientRect(), b = pile.getBoundingClientRect();
  const c = src.cloneNode(true);
  c.classList.add('flying');
  Object.assign(c.style, { left: a.left + 'px', top: a.top + 'px', width: a.width + 'px', height: a.height + 'px' });
  document.body.append(c);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2), dy = b.top + b.height / 2 - (a.top + a.height / 2);
  c.animate([
    { transform: 'translate(0,0) scale(1) rotate(0)' },
    { transform: `translate(${dx * .5}px, ${dy * .5 - 40}px) scale(.85) rotate(180deg)`, offset: .5 },
    { transform: `translate(${dx}px, ${dy}px) scale(.45) rotate(360deg)`, opacity: .2 },
  ], { duration: 420, easing: 'cubic-bezier(.3,.6,.4,1)' }).onfinish = () => c.remove();
  pile.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.08)' }, { transform: 'scale(1)' }], { duration: 250, delay: 380 });
}

function bindHelp() { $('#helpBtn')?.addEventListener('click', () => $('#helpDlg').showModal()); }

// ---------- Sohbet ----------
let chatSeen = 0, chatShown = 0;
const chatOpen = () => !$('#chat').classList.contains('closed');
function renderChat() {
  const list = view.chat || [];
  const last = list.length ? list[list.length - 1].i : 0;
  if (last !== chatShown) {
    chatShown = last;
    const box = $('#chatList');
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    box.innerHTML = list.length ? list.map(m => `<div class="cm${view.me && m.seat === view.me.seat && !m.bot ? ' mine' : ''}"><b style="color:${avatarColor(m.name).replace("40%)", "68%)")}">${esc(m.name)}</b> ${esc(m.text)}</div>`).join('')
      : '<div class="cm muted">Henüz mesaj yok. Selam ver! 👋</div>';
    if (atBottom || chatOpen()) box.scrollTop = box.scrollHeight;
  }
  if (chatOpen()) chatSeen = last;
  const unread = list.filter(m => m.i > chatSeen).length;
  $('#chatBadge').hidden = !unread; $('#chatBadge').textContent = unread;
}
$('#chatToggle').onclick = () => {
  const c = $('#chat'); c.classList.toggle('closed');
  localStorage.setItem('pk_chat', chatOpen() ? '1' : '0');
  if (chatOpen()) { $('#chatList').scrollTop = 1e9; $('#chatIn').focus(); }
  if (view) renderChat();
};
if ((localStorage.getItem('pk_chat') ?? (innerWidth >= 1700 ? '1' : '0')) === '0') $('#chat').classList.add('closed');
$('#chatForm').onsubmit = e => {
  e.preventDefault();
  const t = $('#chatIn').value.trim();
  if (!t) return;
  send({ t: 'chat', text: t }); $('#chatIn').value = '';
};
document.querySelectorAll('[data-say]').forEach(b => b.onclick = () => send({ t: 'chat', text: b.dataset.say }));

function tickTimer() {
  if (!view) return;
  const el = document.querySelector('.seat.turn .timer i');
  if (el) {
    const left = Math.max(0, view.turnLeft - (Date.now() - viewAt));
    const frac = left / (view.settings.turnSec * 1000);
    el.style.width = Math.min(100, frac * 100) + '%';
    el.classList.toggle('low', left < 8000);
  }
  const ni = $('#nextIn');
  if (ni) ni.textContent = `Yeni el ${Math.ceil(Math.max(0, view.nextHandIn - (Date.now() - viewAt)) / 1000)} sn içinde…`;
}
setInterval(tickTimer, 200);

// ---------- Üst bar düğmeleri ----------
$('#sitBtn').onclick = () => send({ t: 'sit', out: !view.me.sitOut });

const dlg = $('#settingsDlg');
$('#settingsBtn').onclick = () => {
  const f = dlg.querySelector('form');
  for (const k of ['startChips', 'sb', 'bb', 'turnSec']) f.elements[k].value = view.settings[k];
  $('#playerList').innerHTML = view.seats.filter(Boolean).map(p =>
    `<li><span>${esc(p.name)} · ${fmt(p.chips)}</span>${p.isMe ? '' : `<button type="button" class="btn small" data-kick="${p.seat}">Çıkar</button>`}</li>`).join('');
  $('#playerList').querySelectorAll('[data-kick]').forEach(b => b.onclick = () => { send({ t: 'kick', seat: +b.dataset.kick }); b.closest('li').remove(); });
  dlg.showModal();
};
dlg.addEventListener('close', () => {
  if (dlg.returnValue !== 'save') return;
  const f = dlg.querySelector('form');
  send({ t: 'settings', v: Object.fromEntries(['startChips', 'sb', 'bb', 'turnSec'].map(k => [k, f.elements[k].value])) });
  toast('Ayarlar kaydedildi');
});

window.addEventListener('beforeunload', e => { if (mode === 'host' && conns.size) { e.preventDefault(); e.returnValue = ''; } });
