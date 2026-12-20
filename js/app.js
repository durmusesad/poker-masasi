import { bestHand, equity, RANKS, MAX_SEATS, PROP } from './engine.js?v=34';
import { initMarket, renderMarket, papersRowHTML, resultExtraHTML, stakeButtonHTML, openStake } from './market.js?v=34';

const $ = s => document.querySelector(s);
// Oyun sunucusu (Cloudflare Worker). Yerelde test için localhost:8080.
const SERVER = /^(localhost|127\.0\.0\.1)$/.test(location.hostname)
  ? 'ws://localhost:8787'
  : 'wss://poker-masasi.durmusesad568.workers.dev';
const SUIT = { s: '♠', h: '♥', d: '♦', c: '♣' };
const VER = 34;   // sunucudaki VERSION ile aynı olmalı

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

let mode = null;        // bağlanırken/bağlıyken dolu
let ws = null;
let stopped = false;    // masadan çıkarıldı / başka sekmede açıldı: yeniden bağlanma
let wsTries = 0;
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
  $('#nameIn').blur(); myName = n; setBusy(true); lobbyMsg('Masaya bağlanılıyor…');
  if (bc) bc.postMessage({ q: 'kim', token });
  setTimeout(() => { ensureOwnToken(); wsTries = 0; stopped = false; connect(); }, bc ? 250 : 0);
};
$('#nameIn').addEventListener('keydown', e => { if (e.key === 'Enter') $('#enterBtn').click(); });

function showGame() { $('#lobby').hidden = true; $('#game').hidden = false; fitTable(); }

// ---------- Sunucu bağlantısı ----------
let lastMsg = 0;
// Telefonda bağlantı bazen "açık" görünür ama ölüdür: eskisini bırak, hemen yenisini kur (koltuk korunur)
function reconnect() {
  wsTries = 0; connect();   // eskisini sunucu, yenisi katılınca kapatır (önce kapatırsak koltuk gider)
}
function connect() {
  mode = 'ws';
  const w = new WebSocket(SERVER);
  ws = w;
  // Sunucu uyuyorsa ilk açılış birkaç saniye sürebilir
  const slowT = setTimeout(() => { if (!joined && w.readyState === 0) lobbyMsg('Masa hazırlanıyor, birkaç saniye…'); }, 3000);
  const failT = setTimeout(() => { if (w.readyState !== 1) w.close(); }, 20000);
  w.onopen = () => {
    clearTimeout(failT); wsTries = 0; w.send(JSON.stringify({ t: 'join', id: token, name: myName }));
    // Nabız: sunucu sessiz kalan bağlantıyı kopmuş sayar
    lastMsg = Date.now();
    const hb = setInterval(() => {
      if (ws !== w || w.readyState !== 1) return clearInterval(hb);
      if (Date.now() - lastMsg > 6500) { clearInterval(hb); return reconnect(); }   // açık görünüyor ama ölü
      w.send('{"t":"ping"}');
    }, 4000);
  };
  w.onmessage = e => {
    if (ws !== w) return;
    lastMsg = Date.now();
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.t === 'hello') {
      // Sayfa eskiyse (tarayıcı önbelleği) bir kez taze sürümü yükle
      if (m.ver > VER && sessionStorage.getItem('pk_reload') !== String(m.ver)) {
        sessionStorage.setItem('pk_reload', String(m.ver));
        location.replace(location.pathname + '?yeni=' + m.ver);
      }
      return;
    }
    if (m.t === 'state') {
      if (!joined) { joined = true; setBusy(false); lobbyMsg(''); showGame(); }
      banner(''); view = m.v; viewAt = Date.now();
      try { render(); } catch (err) { lastActionKey = ''; report('çizim: ' + (err.stack || err)); }
      setTimeout(checkReach, 700);
    } else if (m.t === 'err') { bankMove = null; lastActionKey = ''; toast(m.msg); }   // reddedilen hamle: düğmeler ve çipler baştan kurulsun
    else if (m.t === 'full') { stopped = true; w.close(); setBusy(false); mode = null; lobbyMsg('Masa dolu (en fazla 5 kişi). Biri kalkınca tekrar dene.'); }
    else if (m.t === 'kicked') { stopped = true; toast('Masadan çıkarıldın.', 5000); setTimeout(() => location.reload(), 1500); }
    else if (m.t === 'replaced') { stopped = true; banner('Masa başka bir sekmede açıldı. Buradan devam etmek için sayfayı yenile.'); }
  };
  w.onclose = () => {
    clearTimeout(failT); clearTimeout(slowT);
    if (ws !== w || stopped) return;
    wsTries++;
    if (!joined && wsTries >= 4) { setBusy(false); mode = null; lobbyMsg('Sunucuya bağlanılamadı. İnternetini kontrol edip tekrar dene.'); return; }
    if (joined) banner('Bağlantı koptu, yeniden bağlanılıyor…');
    else lobbyMsg(`Masaya bağlanılıyor… (${wsTries + 1}. deneme)`);
    setTimeout(() => { if (ws === w && !stopped) connect(); }, Math.min(6000, 800 * wsTries));
  };
}
// Telefon uykudan dönünce hemen yeniden bağlan
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && joined && !stopped && ws && ws.readyState > 1) { wsTries = 0; connect(); }
});

const send = m => {
  if (!ws || ws.readyState !== 1) return toast('Bağlantı bekleniyor…');
  const w = ws, at = Date.now();
  w.send(JSON.stringify(m));
  // Sunucu her isteğe cevap verir; gelmiyorsa bağlantı ölmüştür
  setTimeout(() => { if (ws === w && !stopped && lastMsg < at) { toast('Bağlantı yenileniyor, tekrar dene'); lastActionKey = ''; reconnect(); } }, 3000);
};
initMarket({ send, toast, getView: () => view });
// Sayfada hata olursa sunucu günlüğüne düşsün
let reported = 0;
const report = msg => { if (reported++ < 5 && ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'log', msg: `v${VER} ${innerWidth}x${innerHeight} ${String(msg).slice(0, 400)}` })); };
// Sıra bendeyken düğmelerin üstü örtülüyse (basılamıyorsa) sunucu günlüğüne düşsün
let reachKey = '';
function checkReach() {
  if (!view?.me?.legal || reachKey === view.handNo + view.phase || document.querySelector('dialog[open]')) return;
  reachKey = view.handNo + view.phase;
  const bad = [...document.querySelectorAll('#actions .main .btn:not(.undo), #actions .tray .col')].filter(e => {
    const r = e.getBoundingClientRect(); return !e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });
  if (bad.length) report(`basılamayan: ${bad.map(e => e.id || e.dataset.a || e.dataset.den)} | ${navigator.userAgent}`);
}
addEventListener('error', e => report(`${e.message} @${e.lineno}:${e.colno}`));
addEventListener('unhandledrejection', e => report(e.reason && e.reason.stack || e.reason));

// ---------- Telefon (dikey): ayrı yerleşim, biçimi phone.css'te ----------
const phoneMq = matchMedia('(max-width: 640px)');
const isPhone = () => phoneMq.matches;
// Telefonda bütün düğmeler tek alt çubukta toplanır
function placeBar() {
  if (isPhone()) $('.topbar').append($('#chatToggle'), $('#standBtn'));
  else { $('#chat').prepend($('#chatToggle')); $('#toast').before($('#standBtn')); }
}
placeBar();
phoneMq.addEventListener('change', placeBar);
// Telefonda oyuncular masanın dışında: 2 ve 3 üstte, 1-0-4 altta. Keçede sadece kart, bahis ve krupiye düğmesi var.
let phoneGeo = null;
function phoneSpots(k) {
  const { W, H, top, bot, hole } = phoneGeo;
  const x = [W / 2, W / 6, W / 4, W * 3 / 4, W * 5 / 6][k], up = k === 2 || k === 3;
  const side = [1, 1, -1, 1, -1][k];
  return { bx: x, by: up ? top + 25 : H - bot - hole - 20, dx: x + side * (up ? 70 : 54), dy: up ? top + 26 : H - bot - 24 };
}

// ---------- Çizim ----------
function cardHTML(c, extra = '', attrs = '') {
  if (!c) return `<div class="card back ${extra}" ${attrs}></div>`;
  const r = c[0] === 'T' ? '10' : c[0];
  const red = c[1] === 'h' || c[1] === 'd';
  return `<div class="card ${red ? 'red' : ''} ${extra}" ${attrs}><span class="r">${r}<br>${SUIT[c[1]]}</span><span class="s">${SUIT[c[1]]}</span></div>`;
}

// Çipler: 5 renk, 5 değer. Giriş: 100'lük ve 200'lükten 10'ar, diğerlerinden 5'er = 20.500
const DENOMS = [[2000, '#1f1f24'], [1000, '#2f5fb3'], [500, '#2e8b57'], [200, '#c0392b'], [100, '#ece6d6']];
const START_SET = { 2000: 5, 1000: 5, 500: 5, 200: 10, 100: 10 };
const chipLabel = d => `<i class="${d >= 1000 ? 'lg' : ''}">${d}</i>`;
// Miktarı çiplere böl. caps verilirse her değerden en fazla giriş setindeki kadar (büyükten küçüğe), artanı büyük çiplerle
function breakdown(n, caps = null) {
  const cnt = Object.fromEntries(DENOMS.map(([d]) => [d, 0]));
  if (caps) for (const [d] of DENOMS) { const k = Math.min(Math.floor(n / d), caps[d]); cnt[d] = k; n -= k * d; }
  for (const [d] of DENOMS) { const k = Math.floor(n / d); cnt[d] += k; n -= k * d; }
  return cnt;
}
const chipI = c => `<i style="--c:${c}"></i>`;
// Masadaki bahis/pot: üstten görünen, hafif dağınık düz çipler (en fazla max tane)
function chipsHTML(n, max = 6) {
  const cnt = breakdown(n), list = [];
  for (const [d, c] of DENOMS) for (let k = 0; k < cnt[d] && list.length < max; k++) list.push(c);
  // Sabit "rastgele" dağılım: aynı miktar hep aynı görünsün
  let seed = n % 9973;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  return `<div class="flat">${list.map((c, i) => `<i style="--c:${c};--x:${(rnd() - .5) * 10 + i * 9}px;--y:${(rnd() - .5) * 8}px;--r:${rnd() * 360}deg"></i>`).join('')}</div>`;
}
// Oyuncunun kendi çipleri: her değer ayrı kule, altında adet
// Oyuncunun kendi çipleri: her değerden tek çip (üstten), köşesinde adet
// Elindeki çiplerin dökümü (istemcide tutulur): bozdurunca/ödeyince değişir, toplam sunucuyla uyumlu kalır
let myComp = null;
let bankMove = null;   // sunucudan onayı beklenen banka işlemi
const compSum = c => DENOMS.reduce((a, [d]) => a + d * (c[d] || 0), 0);
// Döküme göre ödeme: önce büyükten küçüğe tam öder; yetmezse daha büyük bir çipi verip para üstünü alır
function payFrom(comp, amt) {
  const c = { ...comp }, used = Object.fromEntries(DENOMS.map(([d]) => [d, 0]));
  for (const [d] of DENOMS) { const k = Math.min(c[d], Math.floor(amt / d)); c[d] -= k; used[d] += k; amt -= k * d; }
  if (amt > 0) {
    const big = DENOMS.slice().reverse().find(([d]) => d > amt && c[d] > 0);
    if (big) {
      c[big[0]]--; used[big[0]]++;
      const ch = breakdown(big[0] - amt);
      for (const [d] of DENOMS) c[d] += ch[d];
    } else return null;
  }
  return { comp: c, used };
}
function syncComp(total) {
  if (!myComp) { myComp = breakdown(total, START_SET); return myComp; }
  const cur = compSum(myComp);
  // Bankadan seçilen çipler aynen gelir / ödenenler aynen gider
  if (bankMove && total - cur === bankMove.sum) {
    const next = Object.fromEntries(DENOMS.map(([d]) => [d, myComp[d] + bankMove.sign * (bankMove.cnt[d] || 0)]));
    bankMove = null;
    if (Object.values(next).every(n => n >= 0)) return (myComp = next);
  }
  if (total > cur) { const add = breakdown(total - cur); for (const [d] of DENOMS) myComp[d] += add[d]; }
  else if (total < cur) { const r = payFrom(myComp, cur - total); myComp = r ? r.comp : breakdown(total, START_SET); }
  return myComp;
}
// Bir çipi bir alt değerlere boz
const BREAK = { 2000: { 1000: 2 }, 1000: { 500: 2 }, 500: { 200: 2, 100: 1 }, 200: { 100: 2 } };
function breakChip(d, free) {
  if (!BREAK[d]) { toast('100\'lük çip daha fazla bozulamaz'); return false; }
  if (!myComp || free <= 0) return false;
  myComp[d]--;
  for (const [k, n] of Object.entries(BREAK[d])) myComp[k] += n;
  toast(`${fmt(d)}'lik bozuldu: ${Object.entries(BREAK[d]).sort((a, b) => b[0] - a[0]).map(([k, n]) => `${n}×${fmt(+k)}`).join(' + ')}`, 1800);
  return true;
}
// Elindeki (masaya atılmamış) çiplerle tam bu miktar yapılabilir mi?
function canForm(cnt, amt) {
  const u = amt / 100; if (!Number.isInteger(u)) return false;
  let ok = new Uint8Array(u + 1); ok[0] = 1;
  for (const [d] of DENOMS) { const w = d / 100; for (let k = 0; k < (cnt[d] || 0); k++) { for (let x = u; x >= w; x--) if (ok[x - w]) ok[x] = 1; if (ok[u]) return true; } }
  return !!ok[u];
}
function myChipsHTML(n) {
  const cnt = syncComp(n);
  return `<div class="tray">${DENOMS.slice().reverse().map(([d, c]) =>
    `<div class="col${cnt[d] ? '' : ' empty'}" data-den="${d}" data-n="${cnt[d]}" style="--c:${c}" title="${fmt(d)}'lik çip">
       <div class="tchip-top"><span>${chipLabel(d)}</span></div><b class="cnt">${cnt[d]}</b>
     </div>`).join('')}</div>`;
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

// ---------- Koltuklar: masanın arkasında/önünde duran kumarhane koltukları ----------
// Uzak taraftakiler (üst) önden görünür ve masanın arkasında kalır; yakın taraftakiler arkadan görünür, masanın önünde durur.
const CHAIR_FRONT = `
  <defs>
    <linearGradient id="chL" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8e2633"/><stop offset="1" stop-color="#4c0d16"/></linearGradient>
    <linearGradient id="chS" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7a1e2a"/><stop offset="1" stop-color="#3e0a12"/></linearGradient>
  </defs>
  <rect x="44" y="96" width="12" height="18" fill="#2a1a10"/>
  <ellipse cx="50" cy="114" rx="24" ry="4" fill="#1a0f08"/>
  <path d="M16 74 V30 Q16 6 50 6 Q84 6 84 30 V74 Z" fill="url(#chL)" stroke="#c9a050" stroke-width="2.5"/>
  <path d="M24 70 V32 Q24 15 50 15 Q76 15 76 32 V70" fill="none" stroke="#00000040" stroke-width="2"/>
  <g fill="#e2b84a"><circle cx="38" cy="30" r="2"/><circle cx="62" cy="30" r="2"/><circle cx="50" cy="42" r="2"/><circle cx="38" cy="54" r="2"/><circle cx="62" cy="54" r="2"/></g>
  <path d="M38 30 L50 42 L62 30 M38 54 L50 42 L62 54" stroke="#00000030" stroke-width="1.5" fill="none"/>
  <rect x="3" y="56" width="17" height="34" rx="8" fill="url(#chS)" stroke="#c9a050" stroke-width="2"/>
  <rect x="80" y="56" width="17" height="34" rx="8" fill="url(#chS)" stroke="#c9a050" stroke-width="2"/>
  <rect x="12" y="70" width="76" height="26" rx="10" fill="url(#chS)" stroke="#c9a050" stroke-width="2"/>`;
const CHAIR_BACK = `
  <defs>
    <linearGradient id="cbL" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6e1a24"/><stop offset="1" stop-color="#3a0910"/></linearGradient>
  </defs>
  <rect x="3" y="40" width="17" height="30" rx="8" fill="#4c0d16" stroke="#c9a050" stroke-width="2"/>
  <rect x="80" y="40" width="17" height="30" rx="8" fill="#4c0d16" stroke="#c9a050" stroke-width="2"/>
  <path d="M16 96 V30 Q16 6 50 6 Q84 6 84 30 V96 Z" fill="url(#cbL)" stroke="#c9a050" stroke-width="2.5"/>
  <path d="M50 12 V92" stroke="#00000035" stroke-width="2"/>
  <path d="M22 88 H78" stroke="#c9a05088" stroke-width="1.5"/>`;
let chairsKey = '';
function renderChairs(N, seatAng) {
  if (isPhone()) { if (chairsKey !== 'tel') { chairsKey = 'tel'; $('#chairsBack').innerHTML = $('#chairsFront').innerHTML = ''; } return; }
  const occ = view.seats.map(p => !!p).join();
  const key = N + '|' + (view.me ? view.me.seat : -1) + '|' + occ + '|' + innerWidth;
  if (key === chairsKey) return;
  chairsKey = key;
  const back = [], front = [];
  for (let k = 0; k < N; k++) {
    const a = seatAng(k), c = Math.cos(a), s = Math.sin(a);
    const far = s < 0;
    const x = 50 + 48 * se(c), y = far ? 50 + 47 * se(s) : 50 + 49 * se(s);
    const cls = `chair ${far ? 'far' : 'near'}${view.seats[k] ? ' taken' : ''}`;
    const el = `<div class="${cls}" style="left:${x}%;top:${y}%"><svg viewBox="0 0 100 ${far ? 118 : 100}" aria-hidden="true">${far ? CHAIR_FRONT : CHAIR_BACK}</svg></div>`;
    (far ? back : front).push(el);
  }
  $('#chairsBack').innerHTML = back.join('');
  $('#chairsFront').innerHTML = front.join('');
}

// Tur bitince oyuncuların önündeki bahisler ortadaki pota kayarak toplanır
let lastStreet = '';
function gatherSnapshot() {
  return [...document.querySelectorAll('#seats .bet:not(.won)')].map(el => ({ html: el.innerHTML, r: el.getBoundingClientRect() }));
}
function gatherAnim(before, v) {
  const street = v.handNo + ':' + v.board.length + ':' + v.phase;
  const prev = lastStreet; lastStreet = street;
  const sameHand = prev.split(':')[0] === String(v.handNo);
  const betsGone = !document.querySelector('#seats .bet:not(.won)');
  if (!before.length || !sameHand || prev === street || !betsGone) return;
  const pot = $('#potChips').getBoundingClientRect();
  const tx = pot.left + pot.width / 2, ty = pot.top + pot.height / 2;
  for (const b of before) {
    const g = document.createElement('div');
    g.className = 'bet ghost'; g.innerHTML = b.html;
    Object.assign(g.style, { position: 'fixed', left: b.r.left + b.r.width / 2 + 'px', top: b.r.top + b.r.height / 2 + 'px', zIndex: 20 });
    document.body.append(g);
    const dx = tx - (b.r.left + b.r.width / 2), dy = ty - (b.r.top + b.r.height / 2);
    g.animate([{ transform: 'translate(-50%,-50%)' }, { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.85)`, opacity: .3 }],
      { duration: 650, easing: 'cubic-bezier(.4,.1,.3,1)' }).onfinish = () => g.remove();
  }
}

// ---------- İşletme geliri: pot kazancından AYRI gösterilir ----------
// Sunucu geliri el sonunda fişe ekler; istemci önce pot kazancını gösterir, ~1,3 sn sonra geliri köşedeki
// ayrı kartla ve fiş sayacında ayrı bir "+X işletme" artışıyla verir. O ana kadar sayaçlarda gelir payı düşülür.
const INC_DELAY = 1300;
let incHand = -1, incShown = true, incTimer = 0, incHide = 0, incAt = 0;
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function incomeOf(v, seat) {
  const r = v.result;
  return v.phase === 'handover' && r ? (r.income || []).filter(x => x.seat === seat).reduce((t, x) => t + x.amount, 0) : 0;
}
function pendingIncome(v, seat) { return v.phase === 'handover' && v.handNo === incHand && !incShown ? incomeOf(v, seat) : 0; }
const licNames = (v, seat) => ((v.seats[seat] || {}).papers || []).filter(k => PROP[k] && PROP[k].kind === 'lisans').map(k => PROP[k].name);
const joinTr = a => a.length < 2 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' ve ' + a[a.length - 1];
function scheduleIncome(v) {
  if (v.phase !== 'handover' || !v.result || incHand === v.handNo) return;
  incHand = v.handNo; incShown = false;
  const r = v.result;
  if (!(r.income || []).length && !(r.missedIncome || []).length) { incShown = true; return; }
  // Sayfa el sonunun ortasında açıldıysa beklemeden göster
  const late = v.nextHandIn != null && v.nextHandIn < 1500;
  clearTimeout(incTimer);
  // Pot çipleri kazanana ~1 sn'de kayar; el kartsız bittiyse (3 sn'lik sonuç) biraz daha erken
  incTimer = setTimeout(() => { incShown = true; try { revealIncome(); } catch (e) { report('gelir: ' + (e.stack || e)); } }, late ? 0 : r.showdown ? INC_DELAY : 950);
}
function incomeBox() {
  let b = document.getElementById('incomeFx');
  if (!b) { b = document.createElement('div'); b.id = 'incomeFx'; b.className = 'income-fx'; b.setAttribute('aria-live', 'polite'); document.body.appendChild(b); }
  return b;
}
function revealIncome() {
  const v = view;
  if (!v || v.phase !== 'handover' || v.handNo !== incHand || !v.result) return;
  const r = v.result, my = v.me ? v.me.seat : -1;
  const mine = (r.income || []).filter(x => x.seat === my).reduce((t, x) => t + x.amount, 0);
  const others = (r.income || []).filter(x => x.seat !== my);
  const missed = (r.missedIncome || []).find(x => x.seat === my);
  const b = incomeBox();
  let h = '';
  if (mine) h += `<div class="ifx-card me"><span class="ifx-ic">💼</span><div class="ifx-tx"><small>İşletme geliri</small><b>+${fmt(mine)}</b>${licNames(v, my).length ? `<em>${esc(joinTr(licNames(v, my)))}</em>` : ''}</div></div>`;
  if (missed) h += `<div class="ifx-card miss"><span class="ifx-ic">⚠</span><div class="ifx-tx"><small>Gelir kaçtı</small><span>Oyuna girmediğin için ${esc(joinTr(licNames(v, my)) || 'işletme')} gelirini (+${fmt(missed.amount)}) kaçırdın.</span></div></div>`;
  if (others.length) h += `<div class="ifx-list">${others.map(x => `<div><span>💼 ${esc(x.name)}</span><b>+${fmt(x.amount)}</b></div>`).join('')}</div>`;
  b.innerHTML = h;
  b.classList.remove('show'); void b.offsetWidth; b.classList.add('show'); incAt = Date.now();
  clearTimeout(incHide); incHide = setTimeout(() => b.classList.remove('show'), missed ? 6000 : 4500);
  // Sayaçlar artık geliri de göstersin
  lastActionKey = '';
  render();
  if (mine) countUpMine(mine);
}
function countUpMine(add) {
  const el = $('#actions .bank b'); if (!el) return;
  const to = Number(el.textContent.replace(/\D/g, '')) || 0, from = to - add;
  const tag = document.createElement('em'); tag.className = 'inc-up'; tag.textContent = `+${fmt(add)} işletme`;
  el.parentElement.appendChild(tag); setTimeout(() => tag.remove(), 1800);
  el.parentElement.classList.add('inc-glow'); setTimeout(() => el.parentElement && el.parentElement.classList.remove('inc-glow'), 1400);
  if (reduceMotion()) return;
  const t0 = performance.now(), D = 800;
  const step = now => {
    if (!el.isConnected) return;
    const k = Math.min(1, (now - t0) / D), e = 1 - (1 - k) ** 3;
    el.textContent = fmt(Math.round((from + add * e) / 100) * 100);
    if (k < 1) requestAnimationFrame(step); else el.textContent = fmt(to);
  };
  el.textContent = fmt(from); requestAnimationFrame(step);
}

// ---------- Keyif: el adı rozeti, kutlama, kazanma serisi, sıra uyarısı, all-in damgası ----------
const BIG_HANDS = new Set(['Kent', 'Renk', 'Full House', 'Kare', 'Sıralı Renk']);
const BIG_POT = 8000;
// Kazanma serisi (bu tarayıcının gördüğü eller): isim -> üst üste kazanılan el
let streak = {}, streakHand = -1;
try { const o = JSON.parse(sessionStorage.getItem('pk_streak') || '{}'); streak = o.s || {}; streakHand = o.h ?? -1; } catch { }
function updateStreak(v) {
  if (v.phase !== 'handover' || !v.result || v.handNo === streakHand) return;
  streakHand = v.handNo;
  const won = new Set(v.result.winners.map(w => w.name));
  for (const p of v.seats) if (p && p.inHand) streak[p.name] = won.has(p.name) ? (streak[p.name] || 0) + 1 : 0;
  try { sessionStorage.setItem('pk_streak', JSON.stringify({ s: streak, h: streakHand })); } catch { }
}
let celebrated = -1;
function celebrate(v) {
  if (v.phase !== 'handover' || !v.result || celebrated === v.handNo) return;
  celebrated = v.handNo;
  const my = v.me ? v.me.seat : -1;
  const w = v.result.winners.find(x => x.seat === my);
  if (!w) return;
  const meP = v.seats[my];
  const big = w.amount >= BIG_POT || BIG_HANDS.has(w.hand) || (meP && meP.allIn);
  if (navigator.vibrate) try { navigator.vibrate(big ? [30, 60, 40] : 25); } catch { }
  if (big && !reduceMotion()) chipRain(w.amount >= BIG_POT * 2 || BIG_HANDS.has(w.hand) ? 34 : 22);
}
function chipRain(n) {
  const box = document.createElement('div'); box.className = 'chip-rain'; box.setAttribute('aria-hidden', 'true');
  let h = '';
  for (let i = 0; i < n; i++) {
    const [, c] = DENOMS[Math.floor(Math.random() * DENOMS.length)];
    h += `<i style="--c:${c};left:${(Math.random() * 100).toFixed(1)}%;--d:${(Math.random() * .7).toFixed(2)}s;--t:${(1.3 + Math.random() * .9).toFixed(2)}s;--r:${Math.round(360 + Math.random() * 720)}deg;--s:${(.7 + Math.random() * .6).toFixed(2)}"></i>`;
  }
  box.innerHTML = h; document.body.appendChild(box);
  setTimeout(() => box.remove(), 3400);
}
// Sıra sana gelince: kısa titreşim + hamle alanında nazik parıltı; sekme arka plandaysa başlıkta uyarı
let wasMyTurn = false;
const baseTitle = document.title;
function turnPing(v) {
  const mine = !!(v.me && v.me.legal && v.toAct === v.me.seat);
  if (mine && !wasMyTurn) {
    if (navigator.vibrate) try { navigator.vibrate(35); } catch { }
    const a = $('#actions'); a.classList.remove('my-turn-ping'); void a.offsetWidth; a.classList.add('my-turn-ping');
    if (document.hidden) document.title = '🔔 Sıra sende · ' + baseTitle;
  }
  if (!mine && wasMyTurn) document.title = baseTitle;
  wasMyTurn = mine;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) document.title = baseTitle; });
// All-in damgası: bir oyuncu all-in olunca masanın ortasında kısa bir "ALL-IN" yazısı
let allinSeen = new Set(), allinHand = -1;
function allinStamp(v) {
  if (v.handNo !== allinHand) { allinHand = v.handNo; allinSeen = new Set(); }
  if (!['preflop', 'flop', 'turn', 'river'].includes(v.phase)) return;   // sonuç ekranında damga basma
  for (const p of v.seats) {
    if (!p || !p.allIn || allinSeen.has(p.seat)) continue;
    allinSeen.add(p.seat);
    if (!primed) continue;   // sayfa açılırken eski all-in'ler için damga basma
    const t = document.createElement('div'); t.className = 'allin-stamp'; t.innerHTML = `ALL-IN<small>${esc(p.name)}</small>`;
    $('#table').appendChild(t); setTimeout(() => t.remove(), 1700);
  }
}
function funFx(v) {
  try {
    updateStreak(v); celebrate(v); turnPing(v); allinStamp(v);
    // Yeni el başlayınca gelir kartı kalksın
    const b = document.getElementById('incomeFx');
    if (b && b.classList.contains('show')) {
      if (v.phase !== 'handover' && v.phase !== 'waiting') b.classList.remove('show');
      // Telefonda kart alt çubuğun üstünde: Hazırım düğmesi gelince en az ~2 sn gösterilmişse kalksın
      else if (v.phase === 'waiting' && isPhone()) { clearTimeout(incHide); incHide = setTimeout(() => b.classList.remove('show'), Math.max(0, 2000 - (Date.now() - incAt))); }
    }
  } catch (e) { report('keyif: ' + (e.stack || e)); }
}

function render() {
  if (!view) return;
  const v = view;
  try { scheduleIncome(v); } catch (e) { report('gelir: ' + (e.stack || e)); }
  const mySeat = v.me ? v.me.seat : 0;
  if (document.body.classList.contains('seated') !== !!v.me) { document.body.classList.toggle('seated', !!v.me); fitTable(); }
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
  $('#potChips').innerHTML = showPot ? chipsHTML(v.pot, 8) : '';
  $('#pot').innerHTML = v.pot + betsOnTable > 0 && v.phase !== 'handover' ? `Pot <b>${fmt(v.pot + betsOnTable)}</b>` : '';
  let res = '';
  if (v.phase === 'handover' && v.result) {
    // Sadece pot kazancı; işletme geliri ayrı kartta (revealIncome)
    res = `<div class="r-wins">${v.result.winners.map(w => {
      const st = streak[w.name] || 0;
      return `<div class="r-win"><span class="r-who"><b>${esc(w.name)}</b> potu aldı</span> <span class="r-amt">+${fmt(w.amount)}</span>${w.hand
        ? ` <span class="hand-badge${BIG_HANDS.has(w.hand) ? ' big' : ''}" data-k="hb${H}-${w.seat}" data-anim="badgeIn" data-d="250" data-dur="650">${esc(w.hand)}</span>` : ''}${st >= 3
        ? ` <span class="r-streak">🔥 ${st} el üst üste</span>` : ''}</div>`;
    }).join('')}</div>` + resultExtraHTML(v.result);
  } else if (v.phase === 'waiting') {
    const seated = v.seats.filter(p => p && p.connected && !p.sitOut);
    const rd = seated.filter(p => p.ready).length;
    res = `<div class="muted">${seated.length < 2 ? 'En az 2 oyuncu bekleniyor… Boş koltuğa oturabilirsin.'
      : `Yeni el için herkesin hazır olması bekleniyor <b>${rd}/${seated.length}</b>`}</div>`;
  }
  $('#result').innerHTML = res;

  // Koltuklar
  const html = [];
  // 5 sabit koltuk; oturuyorsam benimki hep altta, saat yönünde diğerleri
  const N = v.maxSeats || MAX_SEATS;
  const seatAng = k => Math.PI / 2 + k * 2 * Math.PI / N;   // koltuklar sabit: herkes oturduğu yerde oynar
  const occ = v.seats.filter(Boolean);
  renderChairs(N, seatAng);
  for (let k = 0; k < N; k++) if (!v.seats[k]) {
    const a = seatAng(k), x = 50 + 45 * se(Math.cos(a)), y = 50 + 44 * se(Math.sin(a));
    if (isPhone()) {
      html.push(`<div class="seat empty k${k}"><svg viewBox="0 0 100 118" aria-hidden="true">${CHAIR_FRONT}</svg>${v.me
        ? '<span class="seat-tag">Boş</span>' : `<button class="seat-tag take" data-take="${k}">Otur</button>`}</div>`);
      continue;
    }
    html.push(`<div class="seat empty${v.me ? '' : ' can'}" style="left:${x}%;top:${y}%">${v.me
      ? '<span class="seat-tag">Boş koltuk</span>'
      : `<button class="seat-tag take" data-take="${k}">＋ Otur</button>`}</div>`);
  }
  const dealt = occ.filter(p => p.cardCount || (p.hole && p.hole.length));
  const wonBy = new Map(v.phase === 'handover' && v.result ? v.result.winners.map(w => [w.seat, w.amount]) : []);
  for (const p of occ) {
    const ang = seatAng(p.seat);
    const c = Math.cos(ang), s = Math.sin(ang);
    const x = 50 + 45 * se(c), y = 50 + 44 * se(s);
    const bx = 50 + 34 * se(c), by = 50 + (s < 0 ? 29 : 21) * se(s);
    const dx = 50 + 35 * se(Math.cos(ang - 0.28)), dy = 50 + 31 * se(Math.sin(ang - 0.28));
    const ph = isPhone() && phoneGeo ? phoneSpots(p.seat) : null;
    const at = (l, t, pl, pt) => ph ? `left:${pl}px;top:${pt}px` : `left:${l}%;top:${t}%`;
    const turn = v.toAct === p.seat && v.phase !== 'handover' && v.phase !== 'waiting';
    const bigWin = winnerSeats.has(p.seat) && ((wonBy.get(p.seat) || 0) >= BIG_POT || v.result.winners.some(w => w.seat === p.seat && BIG_HANDS.has(w.hand)));
    const cls = ['seat', 'k' + p.seat, p.isMe && 'me', turn && 'turn', p.folded && 'folded', !p.connected && 'off', winnerSeats.has(p.seat) && 'winner', bigWin && 'bigwin', (!p.inHand && v.phase !== 'waiting') && 'out'].filter(Boolean).join(' ');
    const st = streak[p.name] || 0;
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
    else if (v.phase === 'waiting') status = p.ready ? '<span class="rdy">✓ Hazır</span>' : 'Hazır değil';
    const won = wonBy.get(p.seat);
    const said = (v.chat || []).filter(m => m.seat === p.seat && m.name === p.name && Date.now() - m.at < 5000).pop();
    html.push(`
      <div class="${cls}" data-seat="${p.seat}"${ph ? '' : ` style="left:${x}%;top:${y}%"`}>
        ${said ? `<div class="bubble" style="animation-delay:${-(Date.now() - said.at)}ms">${esc(said.text)}</div>` : ''}
        <div class="hole">${cards}</div>
        <div class="plate">
          <div class="av" style="background:${avatarColor(p.name)}">${esc([...p.name][0].toUpperCase())}</div>
          <div class="info2">
            <div class="nm">${esc(p.name)}${st >= 2 ? `<span class="streak" title="${st} el üst üste kazandı">🔥${st}</span>` : ''}</div>
            <div class="ch">${fmt(p.chips - pendingIncome(v, p.seat))}</div>
            ${papersRowHTML(p.papers, p.sets)}
            ${p.debt ? `<div class="debt">Borç ${fmt(p.debt)}</div>` : ''}
          </div>
          ${status ? `<div class="st">${status}</div>` : ''}
          ${turn ? '<div class="timer"><i></i></div>' : ''}
        </div>
      </div>
      ${v.button === p.seat && v.phase !== 'waiting' ? `<div class="dealer" style="${at(dx, dy, ph?.dx, ph?.dy)}" data-k="dl${H}" data-anim="pop" data-dur="400">D</div>` : ''}
      ${p.bet > 0 ? `<div class="bet" style="${at(bx, by, ph?.bx, ph?.by)}" data-k="b${H}${v.phase}${p.seat}-${p.bet}" data-from="${p.seat}" data-anim="slide" data-dur="380">${chipsHTML(p.bet, 5)}<span>${fmt(p.bet)}</span></div>` : ''}
      ${won ? `<div class="bet won" style="${at(bx, by, ph?.bx, ph?.by)}" data-k="w${H}-${p.seat}" data-from="pot" data-anim="slide" data-d="350" data-dur="700">${chipsHTML(won, 7)}<span>+${fmt(won)}</span></div>` : ''}`);
  }
  const before = gatherSnapshot();
  $('#seats').innerHTML = html.join('');
  gatherAnim(before, v);
  applyAnims();

  // Üst bar
  $('#sitBtn').hidden = !v.me;
  $('#standBtn').hidden = !v.me;
  if (v.me) $('#sitBtn span').textContent = v.me.sitOut ? (isPhone() ? 'Dön' : 'Oyuna dön') : (isPhone() ? 'Mola' : 'Mola ver');

  renderActions();
  funFx(v);
  renderChat();
  renderBank();
  renderMarket(v);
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
  if (L && L.mustOpen) tip = '💡 Bu elin ilk bahsini sen açıyorsun.';
  else if (L) {
    const pot = v.pot + v.seats.reduce((s, p) => s + (p ? p.bet : 0), 0);
    if (L.toCall > 0) {
      const need = L.toCall / (pot + L.toCall);
      tip = eq > need + 0.2 && L.canRaise ? '💡 Elin güçlü: <b>raise</b> düşünebilirsin.'
        : eq >= need ? `💡 <b>Call</b> mantıklı (gereken şans %${Math.round(need * 100)}, seninki %${pct}).`
        : `💡 Zayıf görünüyor: <b>fold</b> mantıklı (call için %${Math.round(need * 100)} şans gerekir).`;
    } else tip = eq > Math.max(0.55, 1.6 / (opp + 1)) && L.canRaise ? '💡 Elin iyi: <b>bet</b> yapıp potu büyüt.' : '💡 Bahis yok: <b>check</b> et, bedavaya devam.';
  }
  const html = `
    <div class="hint">
      <div class="hint-top"><b>${a.title}</b><span class="eq" style="color:${col}" title="Rastgele 400 el oynatılarak hesaplandı">%${pct} şans</span><button class="help" id="helpBtn" title="El sıralaması">?</button></div>
      ${a.draw ? `<div class="hint-d draw">🎯 ${a.draw}</div>` : ''}
      ${tip ? `<div class="hint-tip">${tip}</div>` : ''}
    </div>`;
  return { html, cards: a.cards };
}

// ---------- Hamle alanı: bahis sadece çip sürükleyerek ----------
let thrownSum = 0;   // bu hamlede masaya atılan çiplerin toplamı
const chipColor = val => (DENOMS.find(([d]) => val >= d) || DENOMS[DENOMS.length - 1])[1];

function renderActions() {
  const v = view;
  const box = $('#actions');
  const me = v.me && v.seats[v.me.seat];
  const L = v.me && v.me.legal;
  const shownChips = me ? me.chips - pendingIncome(v, me.seat) : 0;   // işletme geliri ayrı, birazdan eklenir
  const key = JSON.stringify([v.seats.map(p => p && [p.ready, p.connected, p.sitOut]), v.me && v.me.seat, v.phase, v.handNo, v.toAct, v.currentBet, L, v.canStart, v.started, me && me.chips, shownChips, me && me.bet, me && me.inHand, me && me.folded, v.me && v.me.sitOut, v.board.length, v.seats.filter(Boolean).length, me && me.papers]);
  if (key === lastActionKey) return;
  lastActionKey = key;
  thrownSum = 0;
  clearThrown();

  if (!v.me) {
    box.innerHTML = v.seats.some(p => !p)
      ? '<div class="info big-info">👆 Masadaki boş bir koltuğa tıklayıp otur</div>'
      : '<div class="info big-info">Masa dolu, izliyorsun. Bir koltuk boşalınca oturabilirsin.</div>';
    return;
  }
  const hint = hintHTML(v, me, L).html;
  const mine = `
    <div class="mystack">
      <div class="bank"><small>Fişlerin</small><b>${fmt(shownChips)}</b>${me.bet > 0 ? `<em>Masada ${fmt(me.bet)}</em>` : ''}</div>
      ${myChipsHTML(shownChips)}
    </div>`;

  if (L) {
    // Masaya atılan çipler (thrownSum) bu hamlede koyacağın miktardır. Düğme ancak yeterli çip atılınca açılır.
    const mineAll = me.chips, landed = [];
    box.innerHTML = `
      <div class="act-l">${mine}${hint}</div>
      <div class="act-r">
        <div class="bet-guide" id="betGuide"></div>
        ${stakeButtonHTML(L)}
        <div class="row main">
          <button class="btn fold" data-a="fold">Fold<small>elini bırak</small></button>
          ${L.toCall > 0
            ? `<button class="btn call" id="callBtn">${L.toCall >= mineAll ? 'All-in' : 'Call'} ${fmt(Math.min(L.toCall, mineAll))}<small>otomatik öde</small></button>`
            : L.mustOpen ? `<button class="btn call" id="addBtn"></button>`   // açılışta check yok: yerinde çip ekleme düğmesi
            : `<button class="btn check" data-a="check" id="checkBtn">Check<small>bahis yok, geç</small></button>`}
          <button class="btn raise" id="raiseBtn" disabled></button>
          <button class="btn allin" id="allinBtn" ${L.canRaise || L.toCall >= mineAll ? '' : 'disabled'}>All-in<small>${fmt(mineAll)}</small></button>
          <button class="btn undo" id="undoChip" disabled title="Son atılan çipi geri al">↶<small>geri al</small></button>
        </div>
      </div>`;
    // Atılan miktara göre ne yapılacağı
    const decide = () => {
      const T = thrownSum, to = L.myBet + T;
      const RB = v.currentBet ? 'Raise' : 'Bet';
      // Açılış bahsi çip sürüklemeden de konabilir: düğme en küçük bahisle hazır bekler
      if (T === 0 && L.mustOpen) return { ok: true, a: 'raise', to: L.minTo, label: `${RB} ${fmt(L.minTo - L.myBet)}`, sub: 'bahsi koy' };
      if (T === 0) return { ok: false, label: RB, sub: 'çip sürükle' };
      if (T >= mineAll) return { ok: true, a: to <= v.currentBet ? 'call' : 'raise', to, label: `All-in ${fmt(T)}`, sub: 'tüm fişlerin' };
      if (to < v.currentBet) return { ok: false, label: `Call ${fmt(L.toCall)}`, sub: `${fmt(L.toCall - T)} daha at` };
      if (to === v.currentBet) return { ok: true, a: 'call', label: `Call ${fmt(T)}`, sub: 'bahsi eşitle' };
      if (!L.canRaise) return { ok: false, label: 'Raise yok', sub: `fazlasını geri al` };
      if (to < L.minTo) return { ok: false, label: RB, sub: `en az ${fmt(L.minTo - L.myBet)}` };
      return { ok: true, a: 'raise', to, label: `${RB} ${fmt(T)}`, sub: v.currentBet ? `toplam ${fmt(to)}` : 'bahsi koy' };
    };
    const smallest = left => { const x = DENOMS.slice().reverse().find(([d]) => left[d] > 0); return x && x[0]; };
    const upd = () => {
      const d = decide(), b = $('#raiseBtn');
      b.disabled = !d.ok; b.classList.toggle('ready', d.ok);
      b.innerHTML = `${d.label}<small>${d.sub}</small>`;
      if ($('#checkBtn')) $('#checkBtn').disabled = !L.canCheck || thrownSum > 0;
      $('#undoChip').disabled = !thrownSum;
      const left = {}; for (const [dd] of DENOMS) left[dd] = myComp[dd] - landed.filter(c => c.val === dd).length;
      if ($('#addBtn')) {
        const d0 = smallest(left);
        $('#addBtn').disabled = !d0;
        $('#addBtn').innerHTML = `+${fmt(d0 || MIN_CHIP)}<small>çip ekle</small>`;
      }
      const need = Math.min(L.toCall, mineAll) - thrownSum;
      const noChange = need > 0 && !canForm(left, need);
      $('#betGuide').innerHTML = L.mustOpen ? `İlk bahis sende: <b>çip at ya da Bet'e bas</b>`
        : L.toCall > 0 ? `Call için <b>${fmt(L.toCall)}</b> · attığın: <b>${fmt(thrownSum)}</b>${noChange ? ` · <span class="warn">bozuk yok, çipe dokun</span>` : ''}`
        : `Bet için çip sürükle ya da <b>check</b> · attığın: <b>${fmt(thrownSum)}</b>`;
      refreshMine();
    };
    $('#stakeBtn')?.addEventListener('click', openStake);
    box.querySelector('[data-a="fold"]').onclick = () => send({ t: 'act', a: 'fold' });
    $('#checkBtn')?.addEventListener('click', () => send({ t: 'act', a: 'check' }));
    $('#raiseBtn').onclick = () => {
      const d = decide(); if (!d.ok) return;
      for (const ch of landed) if (myComp[ch.val] > 0) myComp[ch.val]--;
      send({ t: 'act', a: d.a, amount: d.to });
    };
    $('#addBtn')?.addEventListener('click', () => {
      const left = {}; for (const [d] of DENOMS) left[d] = myComp[d] - landed.filter(c => c.val === d).length;
      const d = smallest(left);
      if (d && d <= mineAll - thrownSum) autoChips({ [d]: 1 }).forEach(c => throwCtx.land(c));
    });
    // Otomatik Call: gereken miktarı çiplerinden kendisi atar (gerekirse bozdurup para üstü alır)
    $('#callBtn')?.addEventListener('click', () => {
      if (thrownSum) { while (landed.length) { const ch = landed.pop(); ch.counted = false; returnChip(ch); } thrownSum = 0; }
      const amt = Math.min(L.toCall, mineAll);
      const r = payFrom(myComp, amt);
      if (r) { autoChips(r.used); myComp = r.comp; }
      send({ t: 'act', a: 'call' });
    });
    // All-in: yanlışlıkla basılmasın diye iki dokunuş
    let sure = 0;
    $('#allinBtn').onclick = () => {
      const b = $('#allinBtn');
      if (!sure) {
        b.classList.add('sure'); b.innerHTML = 'Emin misin?<small>tekrar dokun</small>';
        sure = setTimeout(() => { sure = 0; if (b.isConnected) { b.classList.remove('sure'); b.innerHTML = `All-in<small>${fmt(mineAll)}</small>`; } }, 3000);
        return;
      }
      clearTimeout(sure); b.disabled = true;
      while (landed.length) { const ch = landed.pop(); ch.counted = false; returnChip(ch); }
      thrownSum = 0;
      autoChips({ ...myComp });
      send(L.toCall >= mineAll ? { t: 'act', a: 'call' } : { t: 'act', a: 'raise', amount: L.myBet + mineAll });
    };
    throwCtx = {
      room: () => mineAll - thrownSum,
      land: ch => { thrownSum += ch.val; landed.push(ch); upd(); return true; },
    };
    const bindTray = () => box.querySelectorAll('.tray .col[data-den]').forEach(c => bindChipDrag(c, () => +c.dataset.den, d => {
      if (breakChip(d, +c.querySelector('.cnt').textContent)) { box.querySelector('.tray').outerHTML = myChipsHTML(me.chips); bindTray(); upd(); }
    }));
    bindTray();
    $('#undoChip').onclick = () => {
      const ch = landed.pop(); if (!ch) return;
      thrownSum -= ch.val; ch.counted = false; returnChip(ch); upd();
    };
    upd();   // düğmeler bağlandıktan SONRA: burada hata çıksa bile Fold/Call/All-in çalışır
    bindHelp();
    return;
  }

  let info = '';
  if (v.phase === 'waiting') {
    const seated = v.seats.filter(p => p && p.connected && !p.sitOut);
    info = me.chips === 0 ? '' : me.ready
      ? `<button class="btn ready on big" id="readyBtn">✓ Hazırsın<small>vazgeçmek için tıkla</small></button>`
      : `<button class="btn primary big" id="readyBtn">Hazırım</button>`;
    info += `<div class="info">${seated.length < 2 ? 'Oyun için en az 2 kişi gerekli.' : `${seated.filter(p => p.ready).length}/${seated.length} kişi hazır · herkes hazır olunca başlar`}</div>`;
  } else if (v.phase === 'handover') {
    info = '<div class="info" id="nextIn"></div>';
  } else {
    const t = v.seats[v.toAct];
    info = `<div class="info">${me.inHand && !me.folded ? '' : (me.inHand ? 'Fold ettin · ' : 'Sonraki eli bekliyorsun · ')}Sıra: <b>${t ? esc(t.name) : ''}</b></div>`;
  }
  const rebuy = me.chips === 0 && v.me.canBank
    ? '<button class="btn primary big" id="rebuyBtn">Bankadan kredi çek</button>' : '';
  box.innerHTML = `<div class="act-l">${mine}${hint}</div>` + (info || rebuy ? `<div class="act-r">${info}${rebuy}</div>` : '');
  $('#rebuyBtn')?.addEventListener('click', openBank);
  const bindBreak = () => box.querySelectorAll('.tray .col[data-den]').forEach(c => c.addEventListener('click', () => {
    if (breakChip(+c.dataset.den, +c.dataset.n)) { box.querySelector('.tray').outerHTML = myChipsHTML(me.chips); bindBreak(); }
  }));
  bindBreak();
  $('#readyBtn')?.addEventListener('click', () => send({ t: 'ready', v: !me.ready }));
  bindHelp();
}

// ---------- Fiziksel çip: tut, sürükle, masaya fırlat ----------
// Çip masanın keçesinde kayar (sürtünme), kenara ve diğer çiplere çarpıp seker, hızlı atılınca havada zıplar.
// Keçede durursa bahse eklenir; keçeye hiç girmezse yerine geri döner.
let throwCtx = null;
const thrown = [];          // masadaki/uçan çipler
let physRaf = 0;
const MIN_CHIP = 100;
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
// Yuvarlak köşeli keçe (bilgisayarda tam stadyum): köşe yarıçapı kadar içerideki dikdörtgene en yakın nokta ve uzaklık
function feltNearest(b, x, y) {
  const half = Math.min(b.fw, b.fh) / 2, r = isPhone() && phoneGeo ? Math.min(half, phoneGeo.rad) : half;
  const cx = Math.max(b.fx + r, Math.min(b.fx + b.fw - r, x)), cy = Math.max(b.fy + r, Math.min(b.fy + b.fh - r, y));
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
  el.innerHTML = `<span>${chipLabel(val)}</span>`;
  layer().append(el);
  const c = { el, val, x, y, vx: 0, vy: 0, z: 0, vz: 0, rot: Math.random() * 360, spin: 0, R, entered: false, counted: false, state: 'drag' };
  thrown.push(c); drawChip(c);
  return c;
}

function bindChipDrag(src, valOf, onClick) {
  src.style.touchAction = 'none';
  src.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !throwCtx) return;
    const val = valOf(), pid = e.pointerId;
    if (src.classList.contains('empty')) return;
    e.preventDefault();
    try { src.setPointerCapture(pid); } catch { }
    const b = tableBox();
    const sx = e.clientX, sy = e.clientY;
    let c = null, moved = false;
    const samples = [];
    const pos = ev => [ev.clientX - b.t.left, ev.clientY - b.t.top];
    const move = ev => {
      if (ev.pointerId !== pid) return;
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
    const up = ev => {
      if (ev.pointerId !== pid) return;
      cleanup();
      if (!moved) { if (ev.type === 'pointerup') onClick(val); return; }
      if (!c) return;
      c.el.classList.remove('held');
      const a = samples[0], z = samples[samples.length - 1];
      const dt = Math.max(16, (z?.t || 0) - (a?.t || 0));
      // px/ms → px/kare (60 fps), aşırı hızları sınırla
      let vx = a ? (z.x - a.x) / dt * 16 : 0, vy = a ? (z.y - a.y) / dt * 16 : 0;
      const sp = Math.hypot(vx, vy), max = 55;
      if (sp > max) { vx *= max / sp; vy *= max / sp; }
      Object.assign(c, { vx, vy, vz: Math.min(Math.hypot(vx, vy) * .35, 11), spin: (Math.random() - .5) * Math.hypot(vx, vy) * 1.5, state: 'fly' });
      // Keçenin üstünde bırakıldıysa hemen sayılır (kayması sadece görüntü)
      const n = feltNearest(tableBox(), c.x, c.y);
      if (n.d < n.r - c.R * 0.9) enterFelt(c);
      startPhys(); setTimeout(startPhys, 600);
    };
    const cleanup = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); src.classList.remove('grab'); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  });
}

// Çip keçeye girdiği an bahse eklenir (bir daha çıkamaz); fişin yetmiyorsa geri döner
function enterFelt(c) {
  if (c.entered) return;
  c.entered = true;
  if (c.counted) return;
  if (!throwCtx || c.val > throwCtx.room()) return returnChip(c);
  c.counted = true; c.el.classList.add('landed');
  throwCtx.land(c);
}
function startPhys() {
  // Telefon uyuyunca/uygulama değişince bekleyen kare hiç gelmeyebilir: takılı kalmışsa yeniden başlat
  if (physRaf && performance.now() - physLast > 400) { cancelAnimationFrame(physRaf); physRaf = 0; }
  if (!physRaf) { physLast = performance.now(); physRaf = requestAnimationFrame(physStep); }
}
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
    if (!c.entered && n.d < lim) { enterFelt(c); if (c.state !== 'fly') continue; }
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
// Hamle gönderilince masadaki çipler önündeki bahis yığınına, tur bittiyse ortadaki pota uçar
function clearThrown() {
  const tb = $('#table').getBoundingClientRect();
  const mine = view && view.me && document.querySelector(`#seats .bet[data-from="${view.me.seat}"]`);
  const tgt = (mine || $('#potChips')).getBoundingClientRect();
  const tx = tgt.left + tgt.width / 2 - tb.left, ty = tgt.top + tgt.height / 2 - tb.top;
  for (const c of thrown.slice()) {
    if (!c.counted || !c.el.animate) { dropThrown(c); continue; }
    const i = thrown.indexOf(c); if (i >= 0) thrown.splice(i, 1);
    c.state = 'gone';
    c.el.animate([{ transform: c.el.style.transform }, { transform: `translate(${tx - c.R}px, ${ty - c.R}px) scale(.5)`, opacity: .2 }],
      { duration: 550, easing: 'cubic-bezier(.4,.1,.3,1)' }).onfinish = () => c.el.remove();
  }
  throwCtx = null;
}
function bumpRail() {
  const r = $('#table .rail'); if (!r?.animate || bumpRail.t > performance.now() - 120) return;
  bumpRail.t = performance.now();
  r.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.004)' }, { transform: 'scale(1)' }], { duration: 160 });
}
// Masaya atılan çipler kendi kulelerinden eksilsin
function refreshMine() {
  const used = {};
  for (const c of thrown) if (c.counted) used[c.val] = (used[c.val] || 0) + 1;
  // Sadece kendi çiplerim: Banka penceresindeki çipler de .col[data-den], onlarda adet rozeti yok (hata verip düğmeleri öldürüyordu)
  for (const col of document.querySelectorAll('#actions .tray .col[data-den]')) {
    const d = +col.dataset.den, left = Math.max(0, +col.dataset.n - (used[d] || 0));
    col.querySelector('.cnt').textContent = left;
    col.classList.toggle('empty', left === 0);
  }
}

// Otomatik Call: kullanılan çipler kendi kulelerinden masaya fırlar (sonra clearThrown bahse uçurur)
function autoChips(used) {
  const t = $('#table').getBoundingClientRect(), b = tableBox();
  let i = 0;
  const made = [];
  for (const [d] of DENOMS) for (let k = 0; k < used[d] && i < 12; k++, i++) {
    const col = document.querySelector(`.tray .col[data-den="${d}"]`), r = col && col.getBoundingClientRect();
    const sx = r ? r.left + r.width / 2 - t.left : b.fx + b.fw / 2, sy = r ? r.top + r.height / 2 - t.top : b.fy + b.fh;
    const c = makeChip(d, sx, sy);
    const tx = b.fx + b.fw / 2 + (Math.random() - .5) * b.fw * .25, ty = b.fy + b.fh * .62 + (Math.random() - .5) * b.fh * .15;
    Object.assign(c, { x: tx, y: ty, state: 'rest', counted: true, entered: true, src: col });
    c.el.classList.add('landed');
    if (c.el.animate) c.el.animate([{ transform: `translate(${sx - c.R}px, ${sy - c.R}px) scale(1.1)` }, { transform: `translate(${tx - c.R}px, ${ty - c.R - 30}px) scale(1.2)`, offset: .5 }, { transform: `translate(${tx - c.R}px, ${ty - c.R}px)` }],
      { duration: 360, delay: i * 50, easing: 'ease-out', fill: 'backwards' });
    drawChip(c); made.push(c);
  }
  return made;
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

// ---------- Banka: kredi çek / borç öde, herkesin borcu açık ----------
let pick = {};                       // seçilen çipler: değer -> adet
const pickSum = () => compSum(pick);
const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n));
let bankKey = '';
function openBank() { pick = {}; bankKey = ''; $('#bankDlg').showModal(); renderBank(); }
// Kredi notu rozeti: halka 40 puanda dolar; 10 altı kırmızı, 20 ve üstü yeşil
const SCORE_FULL = 40;
const scoreTone = n => n < 10 ? 'low' : n < 20 ? 'mid' : 'high';
function scoreRing(n, big) {
  const r = 16, c = 2 * Math.PI * r, f = Math.max(0, Math.min(1, n / SCORE_FULL));
  return `<span class="bk-score ${scoreTone(n)}${big ? ' big' : ''}" role="img" aria-label="Kredi notu ${n}">
    <svg viewBox="0 0 40 40" aria-hidden="true"><circle class="tr" cx="20" cy="20" r="${r}"/><circle class="fg" cx="20" cy="20" r="${r}"
      stroke-dasharray="${(f * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 20 20)"/></svg><b>${n}</b></span>`;
}
// Vade çubuğu: 20 kutu; ilk 10 vade, sonraki 10 gecikme (sonunda haciz)
function loanTrack(L) {
  let h = '';
  for (let k = 1; k <= 20; k++) h += `<i class="${k <= 10 ? 'v' : 'g'}${k <= L.age ? ' on' : ''}${k === Math.max(1, L.age) && L.age > 0 ? ' now' : ''}"></i>`;
  return `<div class="bk-track${L.late ? ' late' : ''}" aria-hidden="true">${h}</div>`;
}
function renderBank() {
  try { renderBankInner(); } catch (e) { console.error(e); report('renderBank: ' + (e && e.message)); }
}
function renderBankInner() {
  const v = view, list = v.bank || [];
  const debtors = list.filter(a => a.debt).sort((a, b) => b.debt - a.debt);
  const mini = debtors.slice(0, 5).map(a => `<span><i>${esc(a.name)}</i><b>${fmt(a.debt)}</b></span>`).join('') || '<span><i>Kimsenin borcu yok</i></span>';
  if ($('#bankMini').innerHTML !== mini) $('#bankMini').innerHTML = mini;
  const dlg = $('#bankDlg');
  if (!dlg.open) return;
  const me = v.me && v.seats[v.me.seat];
  const a = v.acct;
  const key = JSON.stringify([list, v.me && v.me.canBank, me && me.chips, v.phase, pick, a]);
  if (key === bankKey) return;
  bankKey = key;
  const start = v.settings.startChips;

  // ---- Masa defteri: telefonda da tek sütun kart ----
  $('#bankCount').textContent = list.length ? `· ${list.length} kişi` : '';
  $('#bankRows').innerHTML = list.map(r => {
    const diff = r.net - start, L = r.loan;
    const tag = !r.debt ? '' : r.late ? `<em class="tag late">Gecikti · haciz ${L ? L.seizeIn : 0} el</em>` : `<em class="tag owe">Vade ${L ? L.left : 0} el</em>`;
    return `<li class="bk-row${r.isMe ? ' mine' : ''}${r.seated ? '' : ' away'}${r.late ? ' late' : ''}">
      ${scoreRing(r.score)}
      <div class="who">
        <div class="nm"><b>${esc(r.name)}</b>${r.isMe ? '<small class="me">sen</small>' : ''}${r.seated ? '' : '<small>kalktı</small>'}${r.sets ? `<small class="setn">🏆 ${r.sets} set</small>` : ''}</div>
        <div class="pap">${papersRowHTML(r.papers) || '<span class="none">kağıt yok</span>'}${tag}</div>
      </div>
      <dl class="nums">
        <div><dt>Fiş</dt><dd>${fmt(r.chips)}</dd></div>
        <div><dt>Borç</dt><dd class="${r.debt ? (r.late ? 'late' : 'owe') : 'zero'}">${r.debt ? fmt(r.debt) : '—'}</dd></div>
        <div><dt>Net</dt><dd class="${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}">${fmt(r.net)}</dd></div>
      </dl>
    </li>`;
  }).join('') || '<li class="bk-empty">Henüz kimse oturmadı.</li>';

  // ---- Çip seçimi ----
  const sum = pickSum(), ok = !!(me && v.me.canBank);
  $('#bankPick').innerHTML = DENOMS.slice().reverse().map(([d, c]) =>
    `<button type="button" class="col" data-den="${d}" style="--c:${c}" ${ok ? '' : 'disabled'} aria-label="${fmt(d)}'lik çip ekle, seçili ${pick[d] || 0}">
       <span class="tchip-top"><span>${chipLabel(d)}</span></span>${pick[d] ? `<b class="cnt">${pick[d]}</b>` : ''}</button>`).join('');
  $('#bankSum').textContent = fmt(sum);
  $('#bankClear').disabled = !sum;

  // ---- Kendi kartın ----
  const debt = a ? a.debt : 0, late = !!(a && a.overdue), maxC = v.me ? v.me.maxCredit : 0, L = a && a.loan;
  const score = a ? a.score : 10;
  const status = !L ? `<b class="ok">Borcun yok</b><small>Not her el +1</small>`
    : L.late ? `<b class="late">Vade geçti · %30</b><small>${L.seizeIn ? `Haciz: ${L.seizeIn} el` : 'Bu el haciz'} · not −5/el</small>`
    : `<b class="owe">Vadeye ${L.left} el</b><small>Not −2/el</small>`;
  $('#bankStats').innerHTML = a ? `
    <div class="bk-me-top">
      ${scoreRing(score, true)}
      <div class="bk-me-id"><small>Kredi notun</small><span>En fazla <b>${fmt(score * 1000)}</b> kredi</span></div>
      <div class="bk-me-st${late ? ' late' : ''}">${status}</div>
    </div>
    <div class="bk-me-grid">
      <div><small>Fişin</small><b>${fmt(a.chips)}</b></div>
      <div><small>Borcun</small><b class="${debt ? (late ? 'late' : 'owe') : 'zero'}">${debt ? fmt(debt) : '—'}</b></div>
      <div><small>Çekebileceğin</small><b class="${maxC ? 'g' : 'zero'}">${maxC ? fmt(maxC) : '—'}</b></div>
    </div>
    ${L ? `<div class="bk-due${late ? ' late' : ''}">${loanTrack(L)}<div class="bk-track-lbl"><span>Çekildi</span><span>Vade · 10. el</span><span>Haciz · 20. el</span></div></div>` : ''}` : '';
  $('#bankStats').hidden = !a;
  $('#bankDraw').disabled = !ok || !sum || sum > maxC || !!debt;
  $('#bankPay').disabled = !ok || !sum || sum > debt || sum > me.chips;
  $('#bankPay').hidden = !debt;
  $('#bankDraw').hidden = !!debt && !!a;
  $('#bankPay').classList.toggle('primary', !!debt);
  const owe = n => Math.ceil(n * 12 / 1000) * 100;
  const note = $('#bankNote');
  note.classList.toggle('bad', late);
  note.textContent = !me ? 'Kredi çekmek için önce bir koltuğa otur.'
    : !ok ? 'Elin sürüyor. El bitince ya da fold edince bankaya gelebilirsin.'
    : late ? `⚠ Vaden geçti: faiz %30'a çıktı, notun her el 5 düşüyor. ${L.seizeIn} el sonra banka kağıtlarına haciz koyar, yetmezse fişini alır; o da yetmezse iflas edersin.`
    : debt && sum ? (sum > debt ? `Borcun ${fmt(debt)}: fazlasını ödeyemezsin.` : sum > me.chips ? 'O kadar fişin yok.' : `${fmt(sum)} ödersen borcun ${fmt(debt - sum)} olur.`)
    : debt ? `Borcun ${fmt(debt)} · vadeye ${L ? L.left : 0} el var. Ödemek için çip seç. Açık borç varken yeni kredi çekilmez.`
    : sum > maxC ? `Kredi notun ${score}: en fazla ${fmt(maxC)} çekebilirsin (not × 1.000).`
    : sum ? `${fmt(sum)} çekersen borcun ${fmt(owe(sum))} olur (%20 faiz). Vade 10 el; bu sürede notun her el 2 düşer.`
    : 'Çekmek istediğin çiplere dokun. Kredi %20 faizli, vadesi 10 el; 20. elde haciz.';
}
function bankDo(op) {
  const cnt = { ...pick }, sum = pickSum(), sign = op === 'draw' ? 1 : -1;
  if (!sum) return;
  bankMove = { cnt, sign, sum: sign * sum };
  send({ t: 'bank', op, cnt });
  $('#bankDlg').close();
  bankFly(cnt, sign);
}
// Çipler bankadan önüne (ya da önünden bankaya) uçar
function bankFly(cnt, sign) {
  const mid = el => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  const tray = $('.tray'); if (!tray || !tray.animate) return;
  const A = mid($('#bankBtn')), B = mid(tray), [f, t] = sign > 0 ? [A, B] : [B, A];
  let i = 0;
  for (const [d, c] of DENOMS) for (let k = 0; k < (cnt[d] || 0) && i < 12; k++, i++) {
    const el = document.createElement('div');
    el.className = 'tchip bankfly'; el.style.setProperty('--c', c); el.innerHTML = `<span>${chipLabel(d)}</span>`;
    document.body.append(el);
    const at = (p, s) => `translate(${p[0] - 20}px, ${p[1] - 20}px) scale(${s})`;
    el.animate([{ transform: at(f, .6), opacity: 0 }, { opacity: 1, offset: .15 }, { transform: at(t, 1), opacity: 1 }],
      { duration: 620, delay: i * 55, easing: 'cubic-bezier(.3,.6,.3,1)', fill: 'backwards' }).onfinish = () => el.remove();
  }
}
$('#bankBtn').onclick = openBank;
// pointerdown: telefonda peş peşe hızlı dokunuşlar da sayılsın (çift dokunuş engeli click'i yutuyor)
const addPick = e => { const b = e.target.closest('[data-den]'); if (!b || b.disabled) return; pick[b.dataset.den] = (pick[b.dataset.den] || 0) + 1; renderBank(); };
$('#bankPick').addEventListener('pointerdown', e => { if (e.button === 0) addPick(e); });
$('#bankPick').addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault(); const d = e.target.dataset.den; addPick(e); $(`#bankPick [data-den="${d}"]`)?.focus();
});
$('#bankClear').onclick = () => { pick = {}; renderBank(); };
$('#bankDraw').onclick = () => bankDo('draw');
$('#bankPay').onclick = () => bankDo('pay');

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
  if (chatOpen()) { $('#chatList').scrollTop = 1e9; if (!isPhone()) $('#chatIn').focus(); }
  if (view) renderChat();
};
if (isPhone() || (localStorage.getItem('pk_chat') ?? (innerWidth >= 1700 ? '1' : '0')) === '0') $('#chat').classList.add('closed');
// Telefonda sohbet masanın üstünü örter: dışına dokununca kapanır
document.addEventListener('pointerdown', e => {
  if (isPhone() && chatOpen() && !e.target.closest('#chat, #chatToggle, dialog')) { $('#chat').classList.add('closed'); localStorage.setItem('pk_chat', '0'); }
});
$('#chatForm').onsubmit = e => {
  e.preventDefault();
  const t = $('#chatIn').value.trim();
  if (!t) return;
  send({ t: 'chat', text: t }); $('#chatIn').value = '';
};
document.querySelectorAll('[data-say]').forEach(b => b.onclick = () => send({ t: 'chat', text: b.dataset.say }));

// ---------- Ekrana sığdırma: sayfa kaymaz, masa kalan alana sığar ----------
// Telefon: masa tam genişlik; üstte ve altta oyuncu şeridi, kart boyu kalan yüksekliğe göre
function fitPhone(wrap, t) {
  const { width: W, height: H } = wrap.getBoundingClientRect();
  const top = 74, bot = 74, inner = H - top - bot - 16;
  const mine = Math.round(Math.max(36, Math.min(52, inner * .17)));
  const hole = Math.round(mine * 1.4) - 2;
  const cw = Math.floor(Math.max(32, Math.min((W - 50) / 5 - 6, (inner - hole - 98) / 1.4, 66)));
  phoneGeo = { W, H, top, bot, hole, rad: 78 };
  Object.assign(t.style, { width: W + 'px', height: H + 'px', marginTop: 0, marginBottom: 0 });
  for (const [k, n] of Object.entries({ '--top': top, '--bot': bot, '--hole': hole, '--mine': mine, '--cw': cw })) t.style.setProperty(k, n + 'px');
}
function fitTable() {
  const wrap = $('.table-wrap'), t = $('#table');
  if (!wrap || $('#game').hidden) return;
  if (isPhone()) return fitPhone(wrap, t);
  phoneGeo = null; t.style.height = '';
  for (const k of ['--top', '--bot', '--hole', '--mine', '--cw']) t.style.removeProperty(k);
  const A = 2;                                  // masa en/boy oranı
  const px = 0.09, pt = 0.13, pb = 0.11;        // koltuk/oyuncu payları
  const r = wrap.getBoundingClientRect();
  const W = Math.max(200, Math.min(r.width / (1 + 2 * px), r.height / (1 / A + pt + pb)));
  t.style.width = W + 'px';
  t.style.marginTop = W * pt + 'px';
  t.style.marginBottom = W * pb + 'px';
}
// Telefonda düğmeler 'click' beklemeden parmak kalkınca çalışır (iPhone bazı click'leri yutuyor)
let tapBtn = null, tapX = 0, tapY = 0, tapDone = 0;
const actBox = $('#actions');
actBox.addEventListener('pointerdown', e => { tapBtn = e.pointerType === 'mouse' ? null : e.target.closest('button'); tapX = e.clientX; tapY = e.clientY; });
actBox.addEventListener('pointerup', e => {
  const b = tapBtn; tapBtn = null;
  if (!b || b.disabled || !b.isConnected) return;
  // Parmak kaysa da düğmenin üstünde (ya da hemen yanında) kalktıysa sayılır
  const r = b.getBoundingClientRect(), pad = 14;
  if (Math.hypot(e.clientX - tapX, e.clientY - tapY) > 24 && (e.clientX < r.left - pad || e.clientX > r.right + pad || e.clientY < r.top - pad || e.clientY > r.bottom + pad)) return;
  b.click(); tapDone = Date.now();
});
actBox.addEventListener('pointercancel', () => { tapBtn = null; });
// Aynı dokunuşun ardından gelen gerçek click ikinci kez çalışmasın
document.addEventListener('click', e => { if (e.isTrusted && Date.now() - tapDone < 500 && e.target.closest('#actions')) { e.stopPropagation(); e.preventDefault(); } }, true);
// Çipte sayfa kaydırma/uzun basma hareketi başlamasın
for (const ev of ['touchstart', 'touchmove']) actBox.addEventListener(ev, e => { if (e.cancelable && e.target.closest('.tray .col')) e.preventDefault(); }, { passive: false });
// Klavye kapanınca sayfa kaymış kalmasın
const unscroll = () => { if (!document.activeElement?.matches('input') && (scrollY || document.body.scrollTop)) { scrollTo(0, 0); document.body.scrollTop = 0; } };
document.addEventListener('focusout', () => setTimeout(unscroll, 80));
visualViewport?.addEventListener('resize', () => setTimeout(unscroll, 80));
// Masa alanı hangi sebeple değişirse değişsin yeniden sığdır
if ('ResizeObserver' in window) new ResizeObserver(() => requestAnimationFrame(() => { fitTable(); if (view && isPhone()) render(); })).observe($('.table-wrap'));
addEventListener('resize', () => { fitTable(); chairsKey = ''; if (view) render(); });
// Çift dokunuşla/iki parmakla yakınlaştırma olmasın (iOS)
for (const ev of ['gesturestart', 'gesturechange', 'dblclick']) document.addEventListener(ev, e => e.preventDefault(), { passive: false });
let lastTouchEnd = 0;
document.addEventListener('touchend', e => { const n = Date.now(); if (n - lastTouchEnd < 320 && !e.target.closest('input, button, .tray, dialog')) e.preventDefault(); lastTouchEnd = n; }, { passive: false });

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
$('#standBtn').onclick = () => send({ t: 'stand' });
$('#seats').addEventListener('click', e => { const b = e.target.closest('[data-take]'); if (b) send({ t: 'take', seat: +b.dataset.take }); });


