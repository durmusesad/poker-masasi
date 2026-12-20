// Mal varlığı: tapular (renk setleri) ve işletme lisansları. Pencereler, plaka rozetleri, kağıt koyma, sezon duyurusu.
import { COLORS, PROPS, PROP, sellValue, stakeValue } from './engine.js?v=32';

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

// El sonu: işletme gelirleri ve el değiştiren kağıtlar
export function resultExtraHTML(r) {
  if (!r) return '';
  const inc = (r.income || []).map(x => `<span class="inc">💼 ${esc(x.name)} <b>+${fmt(x.amount)}</b></span>`).join('');
  const pap = (r.papers || []).map(t => `<div class="rp">${esc(t)}</div>`).join('');
  return (inc ? `<div class="r-inc">${inc}</div>` : '') + pap;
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
      <div class="mkt-tabs" role="tablist">
        <button type="button" role="tab" data-tab="tapu">🏠 Tapular</button>
        <button type="button" role="tab" data-tab="lisans">💼 İşletmeler</button>
      </div>
      <button type="button" class="mkt-x" data-act="close" aria-label="Kapat">✕</button>
    </div>
    <div class="mkt-body" id="mktBody"></div>
    <div class="mkt-sheet" id="mktSheet" hidden></div>`;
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
  checkAnnounce(v);
  if ($('#mktDlg').open) draw();
  if ($('#stakeDlg').open && !(v.me && v.me.legal && v.me.legal.canStake)) $('#stakeDlg').close();
}

// ---------- Pencere çizimi ----------
function draw(force = false) {
  const v = view(); if (!v) return;
  const key = JSON.stringify([mode, sel, offer, arm, v.props, v.offers, v.acct, v.champions, v.season, v.settings && v.settings.startChips]);
  if (!force && key === mkKey) return;
  mkKey = key;
  document.querySelectorAll('#mktDlg [data-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === mode));
  $('#mktDlg').dataset.mode = mode;
  const body = $('#mktBody'), st = body.scrollTop;
  body.innerHTML = (mode === 'tapu' ? deedsHTML(v) : licsHTML(v));
  body.scrollTop = st;
  const sh = $('#mktSheet');
  const sk = JSON.stringify([sel, offer, arm, sel && ownerOf(v, sel), v.acct, v.offers, myPapers(v)]);
  if (sk !== sheetKey || force) { sheetKey = sk; sh.innerHTML = sel ? sheetHTML(v, PROP[sel]) : ''; }
  sh.hidden = !sel;
}

function summaryHTML(v) {
  const a = v.acct, sets = a ? a.sets : [];
  const pips = Array.from({ length: SETS_TO_WIN }, (_, i) => {
    const c = sets[i] && COLOR[sets[i]];
    return `<i class="${c ? 'on' : ''}" style="${c ? `--g:${c.hex}` : ''}">${c ? '✓' : ''}</i>`;
  }).join('');
  const income = PROPS.filter(x => x.kind === 'lisans' && ownerOf(v, x.key)?.me).reduce((t, x) => t + x.income, 0);
  return `<div class="mkt-sum">
    <div class="sum-sets"><span class="pips">${pips}</span><span><small>Setlerin</small><b>${sets.length}/${SETS_TO_WIN}</b></span></div>
    <div><small>Fişin</small><b>${a ? fmt(a.chips) : '—'}</b></div>
    ${mode === 'lisans' ? `<div><small>Her el</small><b class="g">+${fmt(income)}</b></div>` : `<div><small>Sezon</small><b>${v.season || 1}</b></div>`}
  </div>
  ${!a ? '<p class="mkt-note">Alım satım için önce masaya otur.</p>'
    : a.overdue ? '<p class="mkt-note bad">⚠ Vadesi geçmiş borcun var: alım yapamazsın, 20. elde banka kağıtlarına haciz koyar.</p>'
    : !a.free ? '<p class="mkt-note">Elin sürüyor. El bitince (ya da fold edince) alıp satabilirsin.</p>' : ''}`;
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
    ${inc.length ? `<h3>Gelen teklifler <em>${inc.length}</em></h3>${inc.map(o => row(o, `
      <button type="button" class="btn small ok${arm === 'acc:' + o.no ? ' sure' : ''}" data-act="accept" data-no="${o.no}">${arm === 'acc:' + o.no ? 'Emin misin?' : 'Kabul'}</button>
      <button type="button" class="btn small" data-act="reject" data-no="${o.no}">Red</button>`)).join('')}` : ''}
    ${out.length ? `<h3>Verdiğin teklifler</h3>${out.map(o => row(o, `<button type="button" class="btn small" data-act="cancel" data-no="${o.no}">İptal</button>`)).join('')}` : ''}
  </section>`;
}

function ownerTag(o) {
  if (!o) return '<span class="ow bank">Bankada</span>';
  return `<span class="ow${o.me ? ' me' : ''}">${o.me ? 'Senin' : esc(o.o)}</span>`;
}

function deedsHTML(v) {
  const groups = COLORS.map(c => {
    const xs = DEEDS.filter(x => x.color === c.c);
    const os = xs.map(x => ownerOf(v, x.key));
    const names = os.filter(Boolean).map(o => (o.me ? 'Sen' : o.o));
    const done = os.every(o => o && o.o === os[0].o && o.me === os[0].me);
    const cnt = {}; for (const n of names) cnt[n] = (cnt[n] || 0) + 1;
    const who = done ? `✓ ${names[0] === 'Sen' ? 'Setin tamam' : esc(names[0]) + ' tamamladı'}`
      : names.length ? Object.entries(cnt).map(([n, k]) => `${esc(n)} ${k}/3`).join(' · ') : 'Hepsi bankada';
    const mine = os.filter(o => o && o.me).length;
    return `<section class="grp${done ? ' done' : ''}${mine ? ' has' : ''}" style="--g:${c.hex}">
      <header><b>${esc(c.name)}</b><span>${who}</span></header>
      <div class="deeds">${xs.map((x, i) => cardHTML(v, x, ['Ucuz', 'Orta', 'Pahalı'][i])).join('')}</div>
    </section>`;
  }).join('');
  return `${summaryHTML(v)}${offersHTML(v)}
    <div class="mkt-board">${groups}</div>
    ${rulesHTML()}${champsHTML(v)}`;
}

function cardHTML(v, x, tier) {
  const o = ownerOf(v, x.key);
  const cls = ['paper', x.kind === 'tapu' ? 'deed' : 'lic', o && 'taken', o && o.me && 'mine', o && o.st && 'staked', sel === x.key && 'sel'].filter(Boolean).join(' ');
  const g = x.kind === 'tapu' ? COLOR[x.color].hex : '#c9a050';
  return `<button type="button" class="${cls}" data-key="${x.key}" style="--g:${g}" aria-pressed="${sel === x.key}">
    <span class="band">${x.kind === 'tapu' ? `<small>${tier}</small>` : '<small>Lisans</small>'}</span>
    <span class="ico">${x.icon}</span>
    <span class="pn">${esc(x.name)}</span>
    <span class="pr">${fmt(x.price)}</span>
    ${x.kind === 'lisans' ? `<span class="inc">+${fmt(x.income)} <small>/ el</small></span><span class="pb">${payback(x)} elde amorti</span>` : ''}
    ${ownerTag(o)}
    ${o && o.st ? '<span class="stamp">MASADA</span>' : ''}
  </button>`;
}

function licsHTML(v) {
  return `${summaryHTML(v)}${offersHTML(v)}
    <p class="mkt-lead">İşletme sahibi, oynadığı <b>her elin sonunda</b> geliri kazanır. Her işletmeden oyunda tek bir lisans var.</p>
    <div class="mkt-lics">${LICS.map(x => cardHTML(v, x)).join('')}</div>
    ${rulesHTML()}${champsHTML(v)}`;
}

function rulesHTML() {
  return `<details class="mkt-rules"${localStorage.getItem('pk_rules_seen') ? '' : ' open'}>
    <summary>Nasıl oynanır?</summary>
    <ul>
      <li>🏆 <b>2 renk setini</b> (aynı renkten 3 tapu) ilk tamamlayan sezonu kazanır; herkes yeni sezona baştan başlar.</li>
      <li>🏦 Her kağıttan oyunda <b>1 tane</b> var. Bankadaysa liste fiyatına alırsın, başkasındaysa ona <b>teklif</b> verirsin (fiş ve/veya kendi kağıtların).</li>
      <li>💸 Kağıdını bankaya her an <b>değerinin %80'ine</b> satabilirsin.</li>
      <li>📜 Elde fişin yetmezse sıran gelince kağıdını <b>değerinin yarısıyla</b> masaya koyabilirsin; eli kazanan alır.</li>
      <li>💼 İşletme lisansları oynadığın her elin sonunda gelir getirir.</li>
      <li>⭐ <b>Kredi notu</b> 10'dan başlar, borçsuz her elde +1. En fazla <b>notun 1.000 katı</b> kredi çekebilirsin.</li>
      <li>⏳ Kredi %20 faizli, vadesi <b>10 el</b>; borçluyken not her el −2. Vade geçerse faiz %30, not her el −5; <b>20. elde</b> kağıtlarına haciz, yetmezse fişin gider (iflas).</li>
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
      <span><small>Masada</small><b>${fmt(stakeValue(x.key))}</b></span>
      ${x.kind === 'lisans' ? `<span><small>Gelir</small><b class="g">+${fmt(x.income)}/el</b></span>` : ''}
    </div>`;
  let act = '';
  const block = !a ? 'Önce masaya otur.' : a.overdue && !o ? 'Vadesi geçmiş borcun var.' : !a.free ? 'Elin sürüyor, el bitince.' : '';
  if (!o) {
    const short = a ? x.price - a.chips : 0;
    const why = block || (short > 0 ? `Fişin yetmiyor (${fmt(short)} eksik)` : '');
    act = `<button type="button" class="btn primary wide" data-act="buy" ${why ? 'disabled' : ''}>Satın al · ${fmt(x.price)}</button>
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
  return `<div class="sh-head" style="--g:${g ? g.hex : '#c9a050'}">
      <span class="sh-ic">${x.icon}</span>
      <span class="sh-t"><b>${esc(x.name)}</b><small>${g ? `${esc(g.name)} seti` : 'İşletme lisansı'} · ${o ? (o.me ? 'senin' : esc(o.o) + ' oyuncusunda') : 'bankada'}${o && o.st ? ' · masada' : ''}</small></span>
      <button type="button" class="mkt-x" data-act="unsel" aria-label="Kapat">✕</button>
    </div>${facts}<div class="sh-act">${act}</div>`;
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
