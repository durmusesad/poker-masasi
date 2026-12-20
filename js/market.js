// Mal varlığı: tapular (renk setleri) ve işletme lisansları. Pencereler, plaka rozetleri, kağıt koyma, sezon duyurusu.
import { COLORS, PROPS, PROP, sellValue, stakeValue } from './engine.js?v=36';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(n).toLocaleString('tr-TR');
const COLOR = Object.fromEntries(COLORS.map(c => [c.c, c]));
const DEEDS = PROPS.filter(x => x.kind === 'tapu');
const LICS = PROPS.filter(x => x.kind === 'lisans');
const ORDER = Object.fromEntries(PROPS.map((x, i) => [x.key, i]));
const SETS_TO_WIN = 2;

let ctx = null;              // { send, toast, getView }
let mode = 'tapu';           // açık sekme: tapu | lisans
let sel = null;              // seçili kağıt
let offer = null;            // { key, chips, give: [] } hazırlanan teklif
let arm = '';                // iki dokunuşlu işlemler: 'sell:key' / 'acc:no'
let armT = 0;
let mkKey = '', sheetKey = '', badgeKey = '';
let seenOffer = -1;

// ---------- Yardımcılar ----------
const send = m => ctx.send(m);
const view = () => ctx.getView();
const ownerOf = (v, k) => (v.props || {})[k] || null;
const myPapers = v => PROPS.filter(x => ownerOf(v, x.key)?.me).map(x => x.key);
const payback = x => Math.ceil(x.price / x.income);
export function dueText(due) {
  const ms = due - Date.now();
  if (ms <= 0) return 'vadesi geçti';
  const d = Math.floor(ms / 864e5), h = Math.floor(ms % 864e5 / 36e5), m = Math.floor(ms % 36e5 / 6e4);
  return d ? `${d} gün ${h} saat` : h ? `${h} saat ${m} dk` : `${Math.max(1, m)} dk`;
}
function disarmLater() {
  clearTimeout(armT);
  armT = setTimeout(() => { arm = ''; draw(true); }, 3200);
}

// Plaka ve defterdeki küçük kağıt şeridi: renk başına kareler, tamamlanan set altın çerçeveli, lisanslar altın küçük kart
export function papersRowHTML(papers, sets = []) {
  if (!papers || !papers.length) return '';
  const own = new Set(papers), done = new Set(sets || []);
  let h = '';
  for (const c of COLORS) {
    const mine = DEEDS.filter(x => x.color === c.c && own.has(x.key));
    if (!mine.length) continue;
    h += `<span class="pg${done.has(c.c) ? ' done' : ''}" style="--g:${c.hex}">${mine.map(() => '<i></i>').join('')}</span>`;
  }
  const lic = LICS.filter(x => own.has(x.key));
  if (lic.length) h += `<span class="pl">${lic.map(x => `<i>${x.icon}</i>`).join('')}</span>`;
  const title = papers.slice().sort((a, b) => ORDER[a] - ORDER[b]).map(k => PROP[k] ? PROP[k].name : k).join(', ');
  return `<span class="pp" title="${esc(title)}">${h}</span>`;
}

// El sonu: el değiştiren kağıtlar. İşletme geliri burada YOK — pot kazancıyla karışmasın diye
// app.js köşedeki ayrı kartta (revealIncome) gösterir.
export function resultExtraHTML(r) {
  if (!r) return '';
  return (r.papers || []).map(t => `<div class="rp">${esc(t)}</div>`).join('');
}

// ---------- Kurulum ----------
const ICON_DEED = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11 12 4l9 7M5.5 9.5V20h13V9.5M10 20v-5h4v5"/></svg>';
const ICON_BIZ = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h16l-1-4H5zM4 9v2a2.6 2.6 0 0 0 5.3 0 2.6 2.6 0 0 0 5.4 0 2.6 2.6 0 0 0 5.3 0V9M5.5 13v7h13v-7M10 20v-4h4v4"/></svg>';

export function initMarket(c) {
  ctx = c;
  const bar = $('.topbar'), anchor = $('#sitBtn');
  const mk = (id, ic, long, short, m) => {
    const b = document.createElement('button');
    b.id = id; b.type = 'button'; b.className = 'btn small mkt-btn';
    b.innerHTML = `${ic}<span class="long">${long}</span><span class="short">${short}</span><b class="mkt-badge" hidden></b>`;
    b.onclick = () => openMarket(m);
    bar.insertBefore(b, anchor);
    return b;
  };
  mk('deedBtn', ICON_DEED, '<i class="emo">🏠</i> Tapular', 'Tapu', 'tapu');
  mk('bizBtn', ICON_BIZ, '<i class="emo">💼</i> İşletmeler', 'İşletme', 'lisans');

  const d = document.createElement('dialog');
  d.id = 'mktDlg'; d.className = 'mkt';
  d.innerHTML = `
    <div class="mkt-head">
      <span class="mkt-logo" id="mktLogo" aria-hidden="true"></span>
      <div class="mkt-title"><h2 id="mktTitle">Tapular</h2><small id="mktSub"></small></div>
      <button type="button" class="mkt-x" data-act="close" aria-label="Kapat">✕</button>
    </div>
    <div class="mkt-tabs" role="tablist">
      <button type="button" role="tab" data-tab="tapu"><i>🏠</i> Tapular<b class="tb" id="tabDeedN"></b></button>
      <button type="button" role="tab" data-tab="lisans"><i>💼</i> İşletmeler<b class="tb" id="tabBizN"></b></button>
    </div>
    <div class="mkt-body" id="mktBody"></div>
    <div class="mkt-sheet" id="mktSheet" hidden></div>
    <div class="mkt-fx" id="mktFx" aria-hidden="true"></div>`;
  document.body.append(d);
  d.addEventListener('click', onClick);
  d.addEventListener('click', e => { if (e.target === d) d.close(); });   // arka plana dokununca kapan
  d.addEventListener('close', () => { sel = null; offer = null; arm = ''; });

  const s = document.createElement('dialog');
  s.id = 'stakeDlg'; s.className = 'mkt stake';
  document.body.append(s);
  s.addEventListener('click', e => {
    if (e.target === s) return s.close();
    const b = e.target.closest('[data-stake]');
    if (b) { send({ t: 'stake', key: b.dataset.stake }); s.close(); }
    if (e.target.closest('[data-act="close"]')) s.close();
  });

  const a = document.createElement('div');
  a.id = 'seasonAnn'; a.className = 'mkt-ann'; a.hidden = true;
  a.onclick = () => (a.hidden = true);
  document.body.append(a);
}

export function openMarket(m) {
  mode = m; sel = null; offer = null; arm = '';
  const d = $('#mktDlg');
  if (!d.open) d.showModal();
  draw(true);
  $('#mktBody').scrollTop = 0;
}

// Her durum güncellemesinde
export function renderMarket(v) {
  if (!ctx) return;
  const inc = (v.offers || []).filter(o => !o.mine);
  const bk = JSON.stringify(inc.map(o => [o.no, o.key]));
  if (bk !== badgeKey) {
    badgeKey = bk;
    const n = k => inc.filter(o => PROP[o.key]?.kind === k).length;
    for (const [id, k] of [['#deedBtn', 'tapu'], ['#bizBtn', 'lisans']]) {
      const b = $(id + ' .mkt-badge'), c = n(k);
      b.hidden = !c; b.textContent = c;
    }
  }
  // Yeni gelen teklif: kısa bildirim
  const top = inc.reduce((a, o) => Math.max(a, o.no), 0);
  if (seenOffer >= 0 && top > seenOffer) {
    const o = inc.find(o => o.no === top);
    ctx.toast(`📜 ${o.from}, ${PROP[o.key].icon} ${PROP[o.key].name} için teklif verdi`, 4000);
  }
  seenOffer = Math.max(seenOffer, top, 0);
  celebrate(v);
  checkAnnounce(v);
  if ($('#mktDlg').open) draw();
  if ($('#stakeDlg').open && !(v.me && v.me.legal && v.me.legal.canStake)) $('#stakeDlg').close();
}

// ---------- Kutlama: yeni kağıt / tamamlanan set ----------
let prevMine = null, prevSets = null, fxKey = '', fxT = 0;
function celebrate(v) {
  const mine = myPapers(v), sets = (v.acct && v.acct.sets) || [];
  if (prevMine && v.acct) {
    const fresh = mine.filter(k => !prevMine.includes(k));
    const newSet = sets.find(c => !prevSets.includes(c));
    if (newSet) fx('set', DEEDS.find(x => x.color === newSet && fresh.includes(x.key))?.key || fresh[0], newSet, sets.length);
    else if (fresh.length) fx('buy', fresh[0]);
  }
  prevMine = mine; prevSets = sets.slice();
}
function fx(kind, key, color, n) {
  const x = key && PROP[key];
  if (kind === 'set') ctx.toast(`🏆 ${COLOR[color].name} seti tamam! (${n}/${SETS_TO_WIN})`, 4000);
  else if (x) ctx.toast(`🎉 ${x.icon} ${x.name} artık senin!`, 3000);
  if (!$('#mktDlg').open) return;
  fxKey = key || '';
  const el = $('#mktFx'), g = kind === 'set' ? COLOR[color].hex : x && x.kind === 'tapu' ? COLOR[x.color].hex : '#e2b84a';
  const bits = Array.from({ length: 18 }, (_, i) => `<i style="--a:${i * 20}deg;--d:${(i % 3) * 40}ms;--c:${['#f1d488', g, '#fff3e0'][i % 3]}"></i>`).join('');
  el.innerHTML = `<div class="burst ${kind}" style="--g:${g}">${bits}<b>${kind === 'set' ? `SET TAMAM!<small>${n}/${SETS_TO_WIN}</small>` : `${x ? x.icon : '🎉'} SENİN!`}</b></div>`;
  el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
  clearTimeout(fxT);
  fxT = setTimeout(() => { fxKey = ''; el.classList.remove('on'); el.innerHTML = ''; if ($('#mktDlg').open) draw(true); }, kind === 'set' ? 2600 : 1700);
  draw(true);
}

// ---------- Pencere çizimi ----------
function draw(force = false) {
  const v = view(); if (!v) return;
  const key = JSON.stringify([mode, sel, offer, arm, fxKey, v.props, v.offers, v.acct, v.champions, v.season]);
  if (!force && key === mkKey) return;
  mkKey = key;
  document.querySelectorAll('#mktDlg [data-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === mode));
  $('#mktDlg').dataset.mode = mode;
  const mine = new Set(myPapers(v));
  $('#tabDeedN').textContent = `${DEEDS.filter(x => mine.has(x.key)).length}/${DEEDS.length}`;
  $('#tabBizN').textContent = `${LICS.filter(x => mine.has(x.key)).length}/${LICS.length}`;
  $('#mktLogo').innerHTML = (mode === 'tapu' ? ICON_DEED : ICON_BIZ).replace('class="ic"', 'class="mk-ic"');
  $('#mktTitle').textContent = mode === 'tapu' ? 'Tapular' : 'İşletmeler';
  $('#mktSub').textContent = mode === 'tapu' ? `${COLORS.length} renk · ${PROPS.filter(x => x.kind === 'tapu').length} tapu · ${SETS_TO_WIN} set = şampiyonluk` : `${PROPS.filter(x => x.kind === 'lisans').length} lisans · oyuna girdiğin her el gelir`;
  const body = $('#mktBody'), st = body.scrollTop;
  body.innerHTML = (mode === 'tapu' ? deedsHTML(v) : licsHTML(v));
  body.scrollTop = st;
  const sh = $('#mktSheet');
  const sk = JSON.stringify([sel, offer, arm, sel && ownerOf(v, sel), v.acct, v.offers, myPapers(v)]);
  if (sk !== sheetKey || force) { sheetKey = sk; sh.innerHTML = sel ? sheetHTML(v, PROP[sel]) : ''; }
  sh.hidden = !sel;
  $('#mktDlg').classList.toggle('has-sheet', !!sel);
}

// Sahip rozetinin rengi isme göre sabit
const hue = s => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.codePointAt(0)) % 360; return h; };
const avatar = name => `<i class="av" style="--h:${hue(name)}">${esc(String(name).trim().charAt(0).toLocaleUpperCase('tr-TR') || '?')}</i>`;

function statusNote(v) {
  const a = v.acct;
  return !a ? '<p class="mkt-note">Alım satım için önce masaya otur.</p>'
    : a.overdue ? '<p class="mkt-note bad">⚠ Vadesi geçmiş borcun var: alım yapamazsın, 20. elde banka kağıtlarına haciz koyar.</p>'
    : !a.free ? '<p class="mkt-note">⏳ Elin sürüyor. El bitince (ya da fold edince) alıp satabilirsin.</p>' : '';
}

// Tapu özeti: şampiyonluk hedefi + renk ilerlemesi
function deedHeroHTML(v) {
  const a = v.acct, sets = a ? a.sets : [];
  const slots = Array.from({ length: SETS_TO_WIN }, (_, i) => {
    const c = sets[i] && COLOR[sets[i]];
    return c ? `<span class="slot on" style="--g:${c.hex}"><b>✓</b><small>${esc(c.name)}</small></span>`
      : `<span class="slot"><b>${i + 1}</b><small>set</small></span>`;
  }).join('<span class="slot-plus">+</span>');
  const per = COLORS.map(c => {
    const xs = DEEDS.filter(x => x.color === c.c);
    const os = xs.map(x => ownerOf(v, x.key));
    return { c, mine: os.filter(o => o && o.me).length, other: os.filter(o => o && !o.me).length, done: sets.includes(c.c) };
  });
  // En yakın set: rakibin elinde kağıt olmayanlar öncelikli
  const open = per.filter(p => !p.done && p.mine).sort((x, y) => (x.other - y.other) || (y.mine - x.mine))[0];
  const hint = sets.length >= SETS_TO_WIN ? 'Şampiyonsun!'
    : open ? `${open.c.name} setine ${3 - open.mine} tapu kaldı${open.other ? ' · rakipte kağıt var, teklif ver' : ''}`
    : sets.length ? `Bir set daha: şampiyonluk!` : 'Aynı renkten 3 tapu topla';
  const meters = per.map(p => `<button type="button" class="cm${p.done ? ' done' : ''}${p.mine ? ' has' : ''}" data-jump="${p.c.c}" style="--g:${p.c.hex}" aria-label="${esc(p.c.name)}: sende ${p.mine}/3">
      <span class="dots">${[0, 1, 2].map(i => `<i class="${i < p.mine ? 'm' : i < p.mine + p.other ? 'o' : ''}"></i>`).join('')}</span>
      <small>${esc(p.c.name.split(' ')[0])}</small></button>`).join('');
  const mineN = DEEDS.filter(x => ownerOf(v, x.key)?.me).length;
  return `<section class="mk-hero">
    <div class="goal">
      <div class="slots">${slots}</div>
      <div class="goal-t"><small>Şampiyonluk yolu</small><b>${sets.length}<em>/${SETS_TO_WIN} set</em></b><span>${esc(hint)}</span></div>
    </div>
    <div class="cms">${meters}</div>
    <div class="hero-stats">
      <div><small>Fişin</small><b>${a ? fmt(a.chips) : '—'}</b></div>
      <div><small>Tapuların</small><b>${mineN}<em>/${DEEDS.length}</em></b></div>
      <div><small>Sezon</small><b>${v.season || 1}</b></div>
    </div>
  </section>`;
}

// İşletme özeti: el başı gelir
function bizHeroHTML(v) {
  const a = v.acct;
  const own = LICS.filter(x => ownerOf(v, x.key)?.me);
  const income = own.reduce((t, x) => t + x.income, 0);
  const inBank = LICS.filter(x => !ownerOf(v, x.key)).length;
  return `<section class="mk-hero biz">
    <div class="inc-big">
      <span class="coin" aria-hidden="true">💰</span>
      <div><small>İşletme gelirin</small><b>+${fmt(income)}<em> / el</em></b>
      <span>Sadece <b>oyuna girdiğin</b> (pota fiş koyduğun) her elin sonunda gelir. Kartı görüp fold edersen gelir yok.</span></div>
    </div>
    <div class="hero-stats">
      <div><small>Fişin</small><b>${a ? fmt(a.chips) : '—'}</b></div>
      <div><small>İşletmen</small><b>${own.length}<em>/${LICS.length}</em></b></div>
      <div><small>Bankada</small><b>${inBank}</b></div>
    </div>
  </section>`;
}

function offersHTML(v) {
  const list = (v.offers || []).filter(o => PROP[o.key]);
  if (!list.length) return '';
  const what = o => [o.chips ? `<b>${fmt(o.chips)}</b> fiş` : '', ...o.give.map(k => PROP[k] ? `${PROP[k].icon} ${esc(PROP[k].name)}` : '')].filter(Boolean).join(' + ');
  const inc = list.filter(o => !o.mine), out = list.filter(o => o.mine);
  const row = (o, btns) => `<div class="of${o.mine ? ' out' : ''}">
      <span class="of-ic">${PROP[o.key].icon}</span>
      <span class="of-t">${o.mine
        ? `<b>${esc(o.to)}</b> · ${esc(PROP[o.key].name)} için teklifin: ${what(o)}`
        : `<b>${esc(o.from)}</b> senin <b>${esc(PROP[o.key].name)}</b> için ${what(o)} veriyor`}</span>
      <span class="of-b">${btns}</span></div>`;
  return `<section class="mkt-offers">
    ${inc.length ? `<h3>📨 Gelen teklifler <em>${inc.length}</em></h3>${inc.map(o => row(o, `
      <button type="button" class="btn small ok${arm === 'acc:' + o.no ? ' sure' : ''}" data-act="accept" data-no="${o.no}">${arm === 'acc:' + o.no ? 'Emin misin?' : 'Kabul'}</button>
      <button type="button" class="btn small" data-act="reject" data-no="${o.no}">Red</button>`)).join('')}` : ''}
    ${out.length ? `<h3>Verdiğin teklifler</h3>${out.map(o => row(o, `<button type="button" class="btn small" data-act="cancel" data-no="${o.no}">İptal</button>`)).join('')}` : ''}
  </section>`;
}

function ownerTag(o) {
  if (!o) return '<span class="ow bank">Bankada</span>';
  if (o.me) return '<span class="ow me">★ Senin</span>';
  return `<span class="ow">${avatar(o.o)}<span>${esc(o.o)}</span></span>`;
}

function deedsHTML(v) {
  const groups = COLORS.map(c => {
    const xs = DEEDS.filter(x => x.color === c.c);
    const os = xs.map(x => ownerOf(v, x.key));
    const names = os.filter(Boolean).map(o => (o.me ? 'Sen' : o.o));
    const done = os.every(o => o && o.o === os[0].o && o.me === os[0].me);
    const cnt = {}; for (const n of names) cnt[n] = (cnt[n] || 0) + 1;
    const mine = os.filter(o => o && o.me).length;
    const who = done ? (names[0] === 'Sen' ? 'Setin tamam!' : `${esc(names[0])} tamamladı`)
      : names.length ? Object.entries(cnt).map(([n, k]) => `${esc(n)} ${k}`).join(' · ') : 'Hepsi bankada';
    return `<section class="grp${done ? ' done' : ''}${mine ? ' has' : ''}" id="grp-${c.c}" style="--g:${c.hex}">
      <header><span class="sw"></span><b>${esc(c.name)}</b>
        <span class="who">${who}</span>
        ${done ? '<em class="setb">SET ✓</em>' : `<span class="dots">${[0, 1, 2].map(i => `<i class="${i < mine ? 'm' : ''}"></i>`).join('')}</span>`}</header>
      <div class="deeds">${xs.map((x, i) => cardHTML(v, x, ['Ucuz', 'Orta', 'Pahalı'][i])).join('')}</div>
    </section>`;
  }).join('');
  return `${deedHeroHTML(v)}${statusNote(v)}${offersHTML(v)}
    <div class="mkt-board">${groups}</div>
    ${rulesHTML()}${champsHTML(v)}`;
}

function cardHTML(v, x, tier) {
  const o = ownerOf(v, x.key);
  const cls = ['paper', x.kind === 'tapu' ? 'deed' : 'lic', o && 'taken', o && o.me && 'mine', o && o.st && 'staked', sel === x.key && 'sel', fxKey === x.key && 'just'].filter(Boolean).join(' ');
  const g = x.kind === 'tapu' ? COLOR[x.color].hex : '#c9a050';
  const label = `${x.name}, ${fmt(x.price)}${x.kind === 'lisans' ? `, her el +${fmt(x.income)}` : ''}, ${o ? (o.me ? 'senin' : o.o + ' oyuncusunda') : 'bankada'}`;
  if (x.kind === 'lisans') return `<button type="button" class="${cls}" data-key="${x.key}" style="--g:${g}" aria-pressed="${sel === x.key}" aria-label="${esc(label)}">
    <span class="awn" aria-hidden="true"></span>
    <span class="ico">${x.icon}</span>
    <span class="txt"><span class="pn">${esc(x.name)}</span>
      <span class="inc">+${fmt(x.income)}<small> / el</small></span>
      <span class="pb">≈${payback(x)} elde kendini öder</span></span>
    <span class="foot"><span class="pr">${fmt(x.price)}</span>${ownerTag(o)}</span>
    ${o && o.st ? '<span class="stamp">MASADA</span>' : ''}
  </button>`;
  return `<button type="button" class="${cls}" data-key="${x.key}" style="--g:${g}" aria-pressed="${sel === x.key}" aria-label="${esc(label)}">
    <span class="band"><small>${tier}</small></span>
    <span class="ico">${x.icon}</span>
    <span class="pn">${esc(x.name)}</span>
    <span class="pr">${fmt(x.price)}</span>
    ${ownerTag(o)}
    ${o && o.st ? '<span class="stamp">MASADA</span>' : ''}
  </button>`;
}

function licsHTML(v) {
  return `${bizHeroHTML(v)}${statusNote(v)}${offersHTML(v)}
    <div class="mkt-lics">${LICS.map(x => cardHTML(v, x)).join('')}</div>
    ${rulesHTML()}${champsHTML(v)}`;
}

function rulesHTML() {
  return `<details class="mkt-rules"${localStorage.getItem('pk_rules_seen') ? '' : ' open'}>
    <summary>Nasıl oynanır?</summary>
    <ul>
      <li><span>🏆</span><span><b>2 renk setini</b> (aynı renkten 3 tapu) ilk tamamlayan sezonu kazanır; herkes yeni sezona baştan başlar.</span></li>
      <li><span>🏦</span><span>Her kağıttan oyunda <b>1 tane</b> var. Bankadaysa liste fiyatına alırsın, başkasındaysa ona <b>teklif</b> verirsin (fiş ve/veya kendi kağıtların).</span></li>
      <li><span>💸</span><span>Kağıdını bankaya her an <b>değerinin %80'ine</b> satabilirsin.</span></li>
      <li><span>📜</span><span>Elde fişin yetmezse sıran gelince kağıdını <b>değerinin yarısıyla</b> masaya koyabilirsin; eli kazanan alır.</span></li>
      <li><span>💼</span><span>İşletme geliri sadece <b>oyuna girdiğin</b> (o elde pota kendi fişini koyduğun) elin sonunda gelir. Kartını görüp fold edersen gelir yok.</span></li>
      <li><span>⭐</span><span><b>Kredi notu</b> 10'dan başlar, borçsuz her elde +1. En fazla <b>notun 1.000 katı</b> kredi çekebilirsin.</span></li>
      <li><span>⏳</span><span>Kredi %20 faizli, vadesi <b>10 el</b>; borçluyken not her el −2. Vade geçerse faiz %30, not her el −5; <b>20. elde</b> kağıtlarına haciz, yetmezse fişin gider (iflas).</span></li>
    </ul>
  </details>`;
}

function champsHTML(v) {
  const c = v.champions || [];
  if (!c.length) return '';
  return `<section class="mkt-champs"><h3>🏆 Şampiyonlar</h3><ol>${c.map(x =>
    `<li><span>${x.season}. sezon</span><b>${esc(x.name)}</b><em>${(x.sets || []).map(esc).join(' + ')}</em></li>`).join('')}</ol></section>`;
}

// Seçili kağıdın alt paneli: bilgiler ve işlemler
function sheetHTML(v, x) {
  if (!x) return '';
  const o = ownerOf(v, x.key), a = v.acct;
  const g = x.kind === 'tapu' ? COLOR[x.color] : null;
  const facts = `<div class="facts">
      <span><small>Fiyat</small><b>${fmt(x.price)}</b></span>
      <span><small>Bankaya satış</small><b>${fmt(sellValue(x.key))}</b></span>
      <span><small>Masaya koyunca</small><b>${fmt(stakeValue(x.key))}</b></span>
      ${x.kind === 'lisans' ? `<span class="hi"><small>Oyuna girdiğin her el</small><b class="g">+${fmt(x.income)}</b></span>` : ''}
    </div>`;
  let setLine = '';
  if (g) {
    const xs = DEEDS.filter(d => d.color === x.color);
    setLine = `<div class="sh-set">${xs.map(d => { const od = ownerOf(v, d.key);
      return `<span class="${d.key === x.key ? 'cur' : ''}${od && od.me ? ' m' : od ? ' o' : ''}">${d.icon}<small>${od ? (od.me ? 'sen' : esc(od.o)) : 'banka'}</small></span>`; }).join('')}</div>`;
  }
  let act = '';
  const block = !a ? 'Önce masaya otur.' : a.overdue && !o ? 'Vadesi geçmiş borcun var.' : !a.free ? 'Elin sürüyor, el bitince.' : '';
  if (!o) {
    const short = a ? x.price - a.chips : 0;
    const why = block || (short > 0 ? `Fişin yetmiyor (${fmt(short)} eksik)` : '');
    act = `<button type="button" class="btn primary wide buy" data-act="buy" ${why ? 'disabled' : ''}>Satın al · ${fmt(x.price)}</button>
      ${why ? `<p class="why">${why}</p>` : ''}`;
  } else if (o.me) {
    const why = o.st ? 'Bu kağıt şu an masada.' : block;
    const sure = arm === 'sell:' + x.key;
    act = `<button type="button" class="btn wide sell${sure ? ' sure' : ''}" data-act="sell" ${why ? 'disabled' : ''}>${sure ? `Emin misin? ${fmt(sellValue(x.key))} alacaksın` : `Bankaya sat · ${fmt(sellValue(x.key))}`}</button>
      ${why ? `<p class="why">${why}</p>` : `<p class="why">Rakiplerin bu kağıda teklif verebilir; gelen teklifler yukarıda görünür.</p>`}`;
  } else {
    const mineOut = (v.offers || []).find(q => q.mine && q.key === x.key);
    if (offer && offer.key === x.key) act = offerFormHTML(v, x);
    else act = `<button type="button" class="btn primary wide" data-act="offer" ${block ? 'disabled' : ''}>${mineOut ? 'Teklifi değiştir' : `${esc(o.o)} oyuncusuna teklif ver`}</button>
      ${block ? `<p class="why">${block}</p>` : mineOut ? `<p class="why">Açık teklifin: ${fmt(mineOut.chips)} fiş${mineOut.give.length ? ' + ' + mineOut.give.map(k => PROP[k]?.name).join(', ') : ''}</p>` : ''}`;
  }
  return `<div class="sh-grip" aria-hidden="true"></div>
    <div class="sh-head" style="--g:${g ? g.hex : '#c9a050'}">
      <span class="sh-ic ${x.kind}">${x.icon}</span>
      <span class="sh-t"><b>${esc(x.name)}</b><small>${g ? `${esc(g.name)} seti` : 'İşletme lisansı'} · ${o ? (o.me ? 'senin' : esc(o.o) + ' oyuncusunda') : 'bankada'}${o && o.st ? ' · masada' : ''}</small></span>
      <button type="button" class="mkt-x" data-act="unsel" aria-label="Kapat">✕</button>
    </div>${setLine}${facts}<div class="sh-act">${act}</div>`;
}

function offerFormHTML(v, x) {
  const mine = myPapers(v).filter(k => !ownerOf(v, k).st);
  const chips = offer.chips, have = v.acct ? v.acct.chips : 0;
  const giveVal = offer.give.reduce((t, k) => t + PROP[k].price, 0);
  return `<div class="ofr">
    <div class="ofr-row"><span class="lbl">Fiş</span>
      <div class="stepper">
        <button type="button" data-step="-1000">−1000</button><button type="button" data-step="-100">−100</button>
        <output>${fmt(chips)}</output>
        <button type="button" data-step="100">+100</button><button type="button" data-step="1000">+1000</button>
      </div></div>
    <div class="ofr-quick">
      <button type="button" data-set="${x.price}">Fiyatı ${fmt(x.price)}</button>
      <button type="button" data-set="${Math.round(x.price * 1.25 / 100) * 100}">+%25</button>
      <button type="button" data-set="${Math.round(x.price * 1.5 / 100) * 100}">+%50</button>
      <button type="button" data-set="0">0</button>
    </div>
    ${mine.length ? `<div class="ofr-row col"><span class="lbl">Takasa kat <small>(kendi kağıtların)</small></span>
      <div class="gives">${mine.map(k => { const p = PROP[k], on = offer.give.includes(k);
        return `<button type="button" class="give${on ? ' on' : ''}" data-give="${k}" style="--g:${p.kind === 'tapu' ? COLOR[p.color].hex : '#c9a050'}" aria-pressed="${on}">${p.icon} ${esc(p.name)}</button>`; }).join('')}</div></div>` : ''}
    <p class="why">${chips > have ? `<span class="bad">Fişin ${fmt(have)}, teklifin fazla.</span>` : `Toplam: ${fmt(chips + giveVal)} değerinde · liste fiyatı ${fmt(x.price)}`}</p>
    <div class="ofr-go"><button type="button" class="btn" data-act="offerCancel">Vazgeç</button>
      <button type="button" class="btn primary" data-act="offerSend" ${(!chips && !offer.give.length) || chips > have ? 'disabled' : ''}>Teklifi gönder</button></div>
  </div>`;
}

function onClick(e) {
  const v = view(); if (!v) return;
  const t = e.target;
  const tab = t.closest('[data-tab]');
  if (tab) { mode = tab.dataset.tab; sel = null; offer = null; arm = ''; draw(true); $('#mktBody').scrollTop = 0; return; }
  const jump = t.closest('[data-jump]');
  if (jump) {
    const g = $('#grp-' + jump.dataset.jump);
    if (g) { g.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' }); g.classList.remove('flash'); void g.offsetWidth; g.classList.add('flash'); }
    return;
  }
  const card = t.closest('[data-key]');
  if (card) { sel = sel === card.dataset.key ? null : card.dataset.key; offer = null; arm = ''; draw(true); return; }
  const st = t.closest('[data-step]'), set = t.closest('[data-set]'), gv = t.closest('[data-give]');
  if (offer && (st || set)) {
    offer.chips = Math.max(0, st ? offer.chips + +st.dataset.step : +set.dataset.set);
    return draw(true);
  }
  if (offer && gv) {
    const k = gv.dataset.give;
    offer.give = offer.give.includes(k) ? offer.give.filter(x => x !== k) : [...offer.give, k];
    return draw(true);
  }
  if (t.closest('summary')) localStorage.setItem('pk_rules_seen', '1');
  const b = t.closest('[data-act]'); if (!b || b.disabled) return;
  const no = Number(b.dataset.no);
  switch (b.dataset.act) {
    case 'close': $('#mktDlg').close(); break;
    case 'unsel': sel = null; offer = null; arm = ''; draw(true); break;
    case 'buy': send({ t: 'market', op: 'buy', key: sel }); break;
    case 'sell':
      if (arm !== 'sell:' + sel) { arm = 'sell:' + sel; disarmLater(); draw(true); break; }
      arm = ''; send({ t: 'market', op: 'sell', key: sel }); break;
    case 'offer': {
      const prev = (v.offers || []).find(q => q.mine && q.key === sel);
      offer = { key: sel, chips: prev ? prev.chips : PROP[sel].price, give: prev ? prev.give.slice() : [] };
      draw(true); break;
    }
    case 'offerCancel': offer = null; draw(true); break;
    case 'offerSend':
      send({ t: 'market', op: 'offer', key: offer.key, chips: offer.chips, give: offer.give });
      ctx.toast('Teklif gönderildi'); offer = null; draw(true); break;
    case 'accept':
      if (arm !== 'acc:' + no) { arm = 'acc:' + no; disarmLater(); draw(true); break; }
      arm = ''; send({ t: 'market', op: 'accept', no }); break;
    case 'reject': send({ t: 'market', op: 'reject', no }); break;
    case 'cancel': send({ t: 'market', op: 'cancel', no }); break;
  }
}

// ---------- Kağıt koy (fiş yetmeyince) ----------
export function stakeButtonHTML(L) {
  return L && L.canStake ? '<button type="button" class="btn small stake-btn" id="stakeBtn">📜 Kağıt koy<small>fişin yetmiyor</small></button>' : '';
}
export function openStake() {
  const v = view(); if (!v) return;
  const list = myPapers(v).filter(k => !ownerOf(v, k).st).sort((a, b) => PROP[a].price - PROP[b].price);
  const d = $('#stakeDlg');
  d.innerHTML = `<div class="mkt-head"><h2>📜 Kağıdını masaya koy</h2><button type="button" class="mkt-x" data-act="close" aria-label="Kapat">✕</button></div>
    <p class="mkt-lead">Kağıt <b>değerinin yarısı</b> kadar fiş sayılır. Eli kaybedersen kağıt kazananın olur.</p>
    <div class="stake-list">${list.map(k => { const x = PROP[k], g = x.kind === 'tapu' ? COLOR[x.color].hex : '#c9a050';
      return `<button type="button" class="stake-row" data-stake="${k}" style="--g:${g}"><span class="ico">${x.icon}</span><span class="pn">${esc(x.name)}<small>değeri ${fmt(x.price)}</small></span><b>+${fmt(stakeValue(k))}</b></button>`; }).join('')
      || '<p class="mkt-note">Masaya koyabileceğin kağıdın yok.</p>'}</div>`;
  if (!d.open) d.showModal();
}

// ---------- Sezon duyurusu ----------
function checkAnnounce(v) {
  const a = v.announce; if (!a || !a.at) return;
  const seen = +localStorage.getItem('pk_announce') || 0;
  if (a.at <= seen) return;
  localStorage.setItem('pk_announce', String(a.at));
  if (Date.now() - a.at > 30 * 60e3) return;   // eski duyuruyu yeniden gösterme
  const el = $('#seasonAnn');
  const conf = Array.from({ length: 26 }, (_, i) => `<i style="--x:${(i * 37) % 100}%;--d:${(i * 0.13) % 1.6}s;--c:${['#e2b84a', '#f4ead2', '#c9a050', '#b8303c'][i % 4]}"></i>`).join('');
  el.innerHTML = `<div class="conf">${conf}</div><div class="ann-card"><div class="ann-cup">🏆</div><h2>Sezon bitti!</h2><p>${esc(a.text.replace(/^🏆\s*/, ''))}</p><small>dokun, kapat</small></div>`;
  el.hidden = false;
  clearTimeout(checkAnnounce.t);
  checkAnnounce.t = setTimeout(() => (el.hidden = true), 8000);
}
