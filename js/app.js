import { Game, bestHand, MAX_SEATS } from './engine.js?v=7';

const $ = s => document.querySelector(s);
const PREFIX = 'pokermasasi-dx26-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SUIT = { s: '♠', h: '♥', d: '♦', c: '♣' };

// Sekme başına kimlik: yenilemede aynı oyuncu kalır, iki sekme iki ayrı oyuncu olur.
let token = sessionStorage.getItem('pk_token');
if (!token) { token = crypto.randomUUID(); sessionStorage.setItem('pk_token', token); }

let mode = null;        // 'host' | 'guest'
let code = null;
let peer = null;
let game = null;        // sadece ev sahibinde
let hostId = null;
const conns = new Map(); // ev sahibi: conn -> oyuncu id
let hostConn = null;     // misafir: ev sahibine bağlantı
let joined = false;
let view = null, viewAt = 0;
let raiseTo = 0;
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

function genCode() {
  const a = new Uint32Array(4); crypto.getRandomValues(a);
  return [...a].map(x => CODE_CHARS[x % CODE_CHARS.length]).join('');
}
function getName() {
  const n = $('#nameIn').value.trim().slice(0, 16);
  if (!n) { lobbyMsg('Önce adını yaz.'); $('#nameIn').focus(); return null; }
  localStorage.setItem('pk_name', n);
  return n;
}
function setBusy(b) { for (const id of ['#createBtn', '#joinBtn', '#restoreBtn']) $(id).disabled = b; }

// ---------- Lobi ----------
$('#nameIn').value = localStorage.getItem('pk_name') || '';
const urlCode = new URLSearchParams(location.search).get('masa');
if (urlCode) { $('#codeIn').value = urlCode.toUpperCase(); (($('#nameIn').value) ? $('#joinBtn') : $('#nameIn')).focus(); }

const saved = (() => { try { return JSON.parse(localStorage.getItem('pk_host') || 'null'); } catch { return null; } })();
if (saved && Date.now() - saved.savedAt < 12 * 3600e3) {
  $('#restoreBtn').hidden = false;
  $('#restoreBtn').textContent = `Önceki masanı geri aç (${saved.code})`;
}

$('#createBtn').onclick = () => { const n = getName(); if (n) startHost(genCode(), n, null); };
$('#restoreBtn').onclick = () => { const n = getName(); if (n) startHost(saved.code, n, saved); };
$('#joinBtn').onclick = () => {
  const n = getName(); if (!n) return;
  const c = $('#codeIn').value.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,6}$/.test(c)) { lobbyMsg('Geçerli bir masa kodu yaz.'); return; }
  startGuest(c, n);
};
$('#codeIn').addEventListener('keydown', e => { if (e.key === 'Enter') $('#joinBtn').click(); });

function showGame() {
  $('#lobby').hidden = true; $('#game').hidden = false;
  $('#codeLbl').textContent = code;
  history.replaceState(null, '', `?masa=${code}`);
}

// ---------- Ev sahibi ----------
function startHost(c, name, restore, attempt = 0) {
  setBusy(true); lobbyMsg('Masa açılıyor…');
  mode = 'host'; code = c;
  if (!game) {
    game = new Game(restore ? restore.state : null);
    hostId = restore ? restore.hostId : token;
    game.s.hostId = hostId;
    for (const p of game.players) if (p.id !== hostId && !p.bot) p.connected = false;
    game.addPlayer(hostId, name);
  }
  peer = new Peer(PREFIX + c.toLowerCase());
  peer.on('open', () => {
    setBusy(false); lobbyMsg('');
    showGame(); broadcast();
    if (!hostTimer) hostTimer = setInterval(() => { if (game.tick(Date.now())) broadcast(); }, 400);
  });
  peer.on('connection', conn => {
    conn.on('data', m => onHostMsg(conn, m));
    conn.on('close', () => onConnClose(conn));
    conn.on('error', () => onConnClose(conn));
  });
  peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => peer.reconnect(), 1500); });
  peer.on('error', e => {
    if (e.type === 'unavailable-id') {
      peer.destroy();
      if (restore && attempt < 6) { lobbyMsg('Eski bağlantı kapanması bekleniyor…'); setTimeout(() => startHost(c, name, restore, attempt + 1), 5000); }
      else if (restore) { setBusy(false); lobbyMsg('Bu kod hâlâ kullanımda. Biraz sonra tekrar dene.'); }
      else startHost(genCode(), name, null);
    } else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(e.type)) {
      if ($('#game').hidden) { setBusy(false); lobbyMsg('Sunucuya bağlanılamadı. İnternetini kontrol et.'); }
      else banner('Bağlantı sorunu, yeniden deneniyor…');
    } else if (e.type !== 'peer-unavailable') toast('Hata: ' + e.type);
  });
}
let hostTimer = null;

function onConnClose(conn) {
  const id = conns.get(conn);
  if (!conns.delete(conn) || !id) return;
  if (![...conns.values()].includes(id)) { game.setConnected(id, false); broadcast(); }
}

function onHostMsg(conn, m) {
  if (!m || typeof m !== 'object') return;
  if (m.t === 'join') {
    const id = String(m.id || '').slice(0, 64);
    if (!id || id === hostId) { conn.send({ t: 'err', msg: 'Geçersiz oyuncu.' }); return; }
    const p = game.addPlayer(id, String(m.name || '').trim().slice(0, 16) || 'Oyuncu');
    if (!p) { conn.send({ t: 'full' }); return; }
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
  let err = null;
  const isHost = id === hostId;
  switch (m.t) {
    case 'act': err = game.act(id, m.a, m.amount); break;
    case 'rebuy': err = game.rebuy(id); break;
    case 'sit': game.setSitOut(id, m.out); break;
    case 'leave': game.removePlayer(id); break;
    case 'start': if (isHost) { game.s.started = true; if (!game.inBetting()) game.startHand() || (err = 'En az 2 oyuncu gerekli.'); } break;
    case 'addbot': if (isHost && !game.addBot()) err = 'Masa dolu.'; break;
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
  try { localStorage.setItem('pk_host', JSON.stringify({ code, hostId, state: game.s, savedAt: Date.now() })); } catch { }
}

// ---------- Misafir ----------
function startGuest(c, name) {
  setBusy(true); lobbyMsg('Masaya bağlanılıyor…');
  mode = 'guest'; code = c;
  peer = new Peer();
  peer.on('open', () => connectHost(name));
  peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => peer.reconnect(), 1500); });
  peer.on('error', e => {
    if (e.type === 'peer-unavailable') {
      if (!joined) { setBusy(false); lobbyMsg(`${c} kodlu masa bulunamadı. Kodu kontrol et; masa sahibinin sayfası açık olmalı.`); peer.destroy(); }
      else { banner('Masa sahibine ulaşılamıyor, yeniden deneniyor…'); setTimeout(() => connectHost(name), 4000); }
    } else if (!joined && ['network', 'server-error', 'socket-error'].includes(e.type)) {
      setBusy(false); lobbyMsg('Sunucuya bağlanılamadı. İnternetini kontrol et.');
    }
  });
}

function connectHost(name) {
  if (peer.destroyed) return;
  const conn = peer.connect(PREFIX + code.toLowerCase(), { reliable: true });
  hostConn = conn;
  const failT = setTimeout(() => { if (!conn.open && !joined) { setBusy(false); lobbyMsg('Bağlantı kurulamadı. Tekrar dene.'); } }, 15000);
  conn.on('open', () => { clearTimeout(failT); conn.send({ t: 'join', id: token, name }); });
  conn.on('data', m => {
    if (m.t === 'state') {
      if (!joined) { joined = true; setBusy(false); lobbyMsg(''); showGame(); }
      banner(''); view = m.v; viewAt = Date.now(); render();
    } else if (m.t === 'err') toast(m.msg);
    else if (m.t === 'full') { setBusy(false); lobbyMsg('Masa dolu (9 kişi).'); peer.destroy(); }
    else if (m.t === 'kicked') { peer.destroy(); toast('Masadan çıkarıldın.', 5000); setTimeout(() => location.href = location.pathname, 1500); }
  });
  conn.on('close', () => {
    if (hostConn !== conn || peer.destroyed || !joined) return;
    banner('Bağlantı koptu, yeniden bağlanılıyor…');
    setTimeout(() => connectHost(name), 2500);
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

// Çip kuleleri: miktarı renkli çiplere böl
const DENOMS = [[5000, '#e0751f'], [1000, '#d9b43a'], [500, '#7a3db8'], [100, '#2a2a2e'], [25, '#1d8a4c'], [5, '#c22f35'], [1, '#e8e6df']];
function chipsHTML(n, maxStacks = 4, per = 7) {
  const stacks = [];
  for (const [d, c] of DENOMS) {
    let k = Math.floor(n / d); n -= k * d;
    while (k > 0 && stacks.length < maxStacks) { const t = Math.min(k, per); stacks.push(Array(t).fill(c)); k -= t; }
  }
  return `<div class="chips">${stacks.map(s => `<div class="stack">${s.map(c => `<i style="--c:${c}"></i>`).join('')}</div>`).join('')}</div>`;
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
const avatarColor = s => `hsl(${[...s].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) % 360} 45% 38%)`;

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
  const H = v.handNo;
  const boardSlots = [];
  for (let i = 0; i < 5; i++) boardSlots.push(v.board[i]
    ? cardHTML(v.board[i], wins.has(v.board[i]) ? 'win' : (wins.size ? 'dim' : ''), `data-k="bd${H}-${i}" data-from="deck" data-d="${i < 3 ? i * 160 : 0}" data-dur="480"`)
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
    res = `<div class="muted">${v.started ? 'En az 2 oyuncu bekleniyor…' : 'Oyun henüz başlamadı'}</div>`;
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
    if (p.hole && p.hole.length) cards = p.hole.map((c, r) => cardHTML(c, wins.size ? (wins.has(c) ? 'win' : 'dim') : '',
      p.isMe || v.phase !== 'handover' ? dealAttr(r) : `data-k="fl${H}-${p.seat}-${r}" data-anim="flip" data-d="${r * 90}" data-dur="500"`)).join('');
    else if (p.cardCount) cards = cardHTML(null, '', dealAttr(0)) + cardHTML(null, '', dealAttr(1));
    let status = p.lastAction ? esc(p.lastAction) : '';
    if (!p.connected) status = 'Bağlantı yok';
    else if (p.sitOut) status = 'Mola';
    else if (p.chips === 0 && !p.inHand) status = 'Fiş yok';
    const won = wonBy.get(p.seat);
    html.push(`
      <div class="${cls}" data-seat="${p.seat}" style="left:${x}%;top:${y}%">
        <div class="hole">${cards}</div>
        <div class="plate">
          <div class="av" style="background:${avatarColor(p.name)}">${p.isBot ? '🤖' : esc([...p.name][0].toUpperCase())}</div>
          <div class="info2">
            <div class="nm">${p.isHost ? '<span title="Masa sahibi">★</span> ' : ''}${esc(p.name)}</div>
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
  $('#botBtn').hidden = !(v.me && v.me.isHost) || v.seats.every(Boolean);
  $('#sitBtn').hidden = !v.me;
  if (v.me) $('#sitBtn').textContent = v.me.sitOut ? 'Oyuna dön' : 'Mola ver';

  renderActions();
  $('#log').innerHTML = v.log.slice().reverse().map(l => `<div>${esc(l)}</div>`).join('');
  tickTimer();
}

function myHandName() {
  const me = view.me && view.seats[view.me.seat];
  if (!me || !me.hole || !me.hole.length) return '';
  const all = [...me.hole, ...view.board];
  if (all.length >= 5) return bestHand(all).name;
  return me.hole[0][0] === me.hole[1][0] ? 'Bir Çift' : 'Yüksek Kart';
}

function renderActions() {
  const v = view;
  const box = $('#actions');
  const me = v.me && v.seats[v.me.seat];
  const L = v.me && v.me.legal;
  const key = JSON.stringify([v.phase, v.handNo, v.toAct, v.currentBet, L, v.canStart, v.started, me && me.chips, me && me.inHand, v.me && v.me.sitOut, v.board.length]);
  if (key === lastActionKey) return;
  lastActionKey = key;

  const hand = myHandName();
  const handLbl = hand ? `<div class="handname">Elin: <b>${hand}</b></div>` : '';

  if (!v.me) { box.innerHTML = '<div class="info">İzleyici olarak bakıyorsun.</div>'; return; }

  if (L) {
    const pot = v.pot + v.seats.reduce((a, p) => a + (p ? p.bet : 0), 0);
    raiseTo = Math.min(L.maxTo, Math.max(L.minTo, raiseTo || L.minTo));
    const presets = [];
    if (L.canRaise) {
      const potTo = v.currentBet + (pot + L.toCall); // pot büyüklüğünde arttırma
      const half = v.currentBet + Math.floor((pot + L.toCall) / 2);
      presets.push(['Min', L.minTo]);
      if (half > L.minTo && half < L.maxTo) presets.push(['½ Pot', half]);
      if (potTo > L.minTo && potTo < L.maxTo) presets.push(['Pot', potTo]);
      presets.push(['All-in', L.maxTo]);
    }
    box.innerHTML = `
      ${handLbl}
      <div class="row main">
        <button class="btn fold" data-a="fold">Pas</button>
        ${L.canCheck ? '<button class="btn check" data-a="check">Kontrol</button>'
                     : `<button class="btn call" data-a="call">${L.toCall >= me.chips ? 'All-in' : 'Gör'} ${fmt(L.toCall)}</button>`}
        ${L.canRaise ? `<button class="btn raise" data-a="raise" id="raiseBtn"></button>` : ''}
      </div>
      ${L.canRaise && L.maxTo > L.minTo ? `
      <div class="row raise-row">
        ${presets.map(([n, a]) => `<button class="btn small preset" data-to="${a}">${n}</button>`).join('')}
        <input id="raiseRange" type="range" min="${L.minTo}" max="${L.maxTo}" step="1" value="${raiseTo}">
        <input id="raiseNum" type="number" min="${L.minTo}" max="${L.maxTo}" value="${raiseTo}">
      </div>` : ''}`;
    const upd = () => {
      const b = $('#raiseBtn'); if (!b) return;
      const allIn = raiseTo >= L.maxTo;
      b.textContent = allIn ? `All-in ${fmt(L.maxTo)}` : `${L.isBet ? 'Bahis' : 'Arttır'} ${fmt(raiseTo)}`;
      if ($('#raiseRange')) $('#raiseRange').value = raiseTo;
      if ($('#raiseNum') && document.activeElement !== $('#raiseNum')) $('#raiseNum').value = raiseTo;
    };
    upd();
    box.querySelectorAll('[data-a]').forEach(b => b.onclick = () => {
      const a = b.dataset.a;
      send({ t: 'act', a, amount: a === 'raise' ? raiseTo : undefined });
      raiseTo = 0;
    });
    box.querySelectorAll('.preset').forEach(b => b.onclick = () => { raiseTo = +b.dataset.to; upd(); });
    const clamp = x => Math.min(L.maxTo, Math.max(L.minTo, Math.floor(+x || 0)));
    $('#raiseRange')?.addEventListener('input', e => { raiseTo = clamp(e.target.value); upd(); });
    $('#raiseNum')?.addEventListener('input', e => { raiseTo = clamp(e.target.value); upd(); });
    return;
  }

  let info = '';
  if (v.phase === 'waiting') {
    if (v.me.isHost && !v.started) {
      info = v.canStart
        ? '<button class="btn primary big" id="startBtn">Oyunu başlat</button>'
        : '<div class="info">Arkadaşlarına davet linkini gönder ya da bota karşı oyna. En az 2 oyuncu gerekli.</div><button class="btn primary big" id="botStartBtn">🤖 Bot ekle</button>';
    } else info = `<div class="info">${v.started ? 'Oyuncu bekleniyor…' : 'Masa sahibinin oyunu başlatması bekleniyor…'}</div>`;
  } else if (v.phase === 'handover') {
    info = '<div class="info" id="nextIn"></div>';
  } else {
    const t = v.seats[v.toAct];
    info = `<div class="info">${me.inHand && !me.folded ? '' : (me.inHand ? 'Pas geçtin. ' : 'Bir sonraki eli bekliyorsun. ')}Sıra: <b>${t ? esc(t.name) : ''}</b></div>`;
  }
  const rebuy = me.chips === 0 && !(me.inHand && !me.folded && v.phase !== 'handover' && v.phase !== 'waiting')
    ? '<button class="btn primary" id="rebuyBtn">Yeniden fiş al</button>' : '';
  box.innerHTML = handLbl + info + rebuy;
  $('#startBtn')?.addEventListener('click', () => send({ t: 'start' }));
  $('#botStartBtn')?.addEventListener('click', () => send({ t: 'addbot' }));
  $('#rebuyBtn')?.addEventListener('click', () => send({ t: 'rebuy' }));
}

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
$('#copyBtn').onclick = async () => {
  const link = `${location.origin}${location.pathname}?masa=${code}`;
  try { await navigator.clipboard.writeText(link); toast('Davet linki kopyalandı'); }
  catch { prompt('Davet linki:', link); }
};
$('#botBtn').onclick = () => send({ t: 'addbot' });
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
