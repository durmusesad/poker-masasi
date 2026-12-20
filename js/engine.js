// Texas Hold'em oyun motoru — sadece masayı açan (ev sahibi) tarayıcıda çalışır.
export const RANKS = '23456789TJQKA';
const SUITS = 'shdc';
export const MAX_SEATS = 5;
export const MIN_BET = 100;   // en küçük çip: en küçük bahis/arttırma
const CHIPS = [100, 200, 500, 1000, 2000];
// Kredi notu: herkes 10 ile başlar, borçsuz geçen her elde +1; en fazla notun 1000 katı kredi çekilir
const START_CHIPS = 20500;   // herkes 20.500 fişle başlar (sabit)
const TURN_SEC = 30;         // hamle süresi (sabit)
const SCORE_START = 10;
const SCORE_MULT = 1000;
const LOAN_RATE = 0.2;       // kredi %20 faizli (peşin borca yazılır)
const LATE_RATE = 0.3;       // vade geçince faiz %30'a çıkar
const LOAN_HANDS = 10;       // vade: 10 el; bu sürede her el not −2
const SEIZE_HANDS = 20;      // 20. elin sonunda hâlâ borç varsa haciz, yetmezse iflas
const SCORE_LOAN = -2, SCORE_LATE = -5;
const SELL_RATE = 0.8;       // kağıt bankaya değerinin %80'ine satılır
const STAKE_RATE = 0.5;      // masaya konan kağıt değerinin yarısı sayılır
const SETS_TO_WIN = 2;       // 2 renk setini tamamlayan sezonu kazanır
const up100 = n => Math.ceil(n / 100 - 1e-9) * 100;   // 1000*1.1 = 1100.0000000000002 → 1200 olmasın

// ---------- Kağıtlar: her tapu ve lisanstan oyunda 1 tane ----------
// Tapular 6 renk × 3 (ucuz/orta/pahalı): amaç set tamamlamak. Lisanslar her oynanan elde gelir getirir.
export const COLORS = [
  { c: 'kara', name: 'Kara', hex: '#8b5a2b' },
  { c: 'deniz', name: 'Deniz', hex: '#2f86c9' },
  { c: 'konut', name: 'Konut', hex: '#d46aa6' },
  { c: 'luks', name: 'Lüks araç', hex: '#e08a2c' },
  { c: 'hava', name: 'Hava', hex: '#d13f3f' },
  { c: 'arazi', name: 'Arazi', hex: '#d9b53a' },
  { c: 'organ', name: 'Organ', hex: '#8a4bc4' },
  { c: 'aile', name: 'Aile', hex: '#3f9a6b' },
];
export const PROPS = [
  ['bisiklet', '🚲', 'Bisiklet', 'kara', 3000], ['motor', '🏍️', 'Motor', 'kara', 6000], ['araba', '🚗', 'Araba', 'kara', 10000],
  ['sandal', '🛶', 'Sandal', 'deniz', 5000], ['tekne', '🚤', 'Tekne', 'deniz', 10000], ['yat', '🛥️', 'Yat', 'deniz', 18000],
  ['daire', '🏢', 'Daire', 'konut', 8000], ['ev', '🏡', 'Müstakil ev', 'konut', 15000], ['villa', '🏰', 'Villa', 'konut', 25000],
  ['klasik', '🚙', 'Klasik araba', 'luks', 10000], ['spor', '🏎️', 'Spor araba', 'luks', 20000], ['super', '🚀', 'Süper araba', 'luks', 32000],
  ['balon', '🎈', 'Balon', 'hava', 14000], ['heli', '🚁', 'Helikopter', 'hava', 28000], ['ucak', '✈️', 'Özel uçak', 'hava', 45000],
  ['bag', '🍇', 'Bağ evi', 'arazi', 18000], ['ciftlik', '🌾', 'Çiftlik', 'arazi', 35000], ['ada', '🏝️', 'Özel ada', 'arazi', 60000],
  // Kara mizah (arkadaş masası): organlar ve aile
  ['dalak', '🫘', 'Dalak', 'organ', 22000], ['kalp', '🫀', 'Kalp', 'organ', 42000], ['akciger', '🫁', 'Akciğer', 'organ', 70000],
  ['cocuk', '👶', 'Çocuğun', 'aile', 28000], ['kari', '💍', 'Karın', 'aile', 52000], ['kaynana', '👵', 'Kaynanan', 'aile', 90000],
].map(([key, icon, name, color, price]) => ({ key, icon, name, color, price, kind: 'tapu' })).concat([
  ['bufe', '🥪', 'Büfe', 21000, 1500], ['berber', '💈', 'Berber', 30000, 2100], ['kafe', '☕', 'Kafe', 45000, 3200],
  ['restoran', '🍽️', 'Restoran', 75000, 5400], ['kulup', '🪩', 'Gece kulübü', 120000, 8800], ['otel', '🏨', 'Otel', 180000, 13500],
  ['avm', '🛍️', 'AVM', 240000, 17500],
  ['kumarhane', '🎰', 'Kumarhane', 300000, 23000],
].map(([key, icon, name, price, income]) => ({ key, icon, name, price, income, kind: 'lisans' })));
// Prototipsiz: 'constructor', '__proto__' gibi anahtarlar kağıt sayılmasın
export const PROP = Object.assign(Object.create(null), Object.fromEntries(PROPS.map(x => [x.key, x])));
export const sellValue = k => PROP[k].price * SELL_RATE;
export const stakeValue = k => PROP[k].price * STAKE_RATE;
const HAND_NAMES = ['Yüksek Kart', 'Bir Çift', 'İki Çift', 'Üçlü', 'Kent', 'Renk', 'Full House', 'Kare', 'Sıralı Renk'];
const BETTING = ['preflop', 'flop', 'turn', 'river'];

const rankVal = c => RANKS.indexOf(c[0]) + 2;

function randInt(n) {
  const a = new Uint32Array(1);
  const lim = Math.floor(0x100000000 / n) * n;
  let x;
  do { crypto.getRandomValues(a); x = a[0]; } while (x >= lim);
  return x % n;
}

export function newDeck() {
  const d = [];
  for (const s of SUITS) for (const r of RANKS) d.push(r + s);
  for (let i = d.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

export function eval5(cs) {
  const r = cs.map(rankVal).sort((a, b) => b - a);
  const flush = cs.every(c => c[1] === cs[0][1]);
  let straightHigh = 0;
  if (new Set(r).size === 5) {
    if (r[0] - r[4] === 4) straightHigh = r[0];
    else if (r[0] === 14 && r[1] === 5) straightHigh = 5;
  }
  const cnt = {};
  for (const x of r) cnt[x] = (cnt[x] || 0) + 1;
  const groups = Object.entries(cnt).map(([k, v]) => [v, +k]).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const ord = groups.map(g => g[1]);
  let cat, kick;
  if (straightHigh && flush) { cat = 8; kick = [straightHigh]; }
  else if (groups[0][0] === 4) { cat = 7; kick = ord; }
  else if (groups[0][0] === 3 && groups[1][0] === 2) { cat = 6; kick = ord; }
  else if (flush) { cat = 5; kick = r; }
  else if (straightHigh) { cat = 4; kick = [straightHigh]; }
  else if (groups[0][0] === 3) { cat = 3; kick = ord; }
  else if (groups[0][0] === 2 && groups[1][0] === 2) { cat = 2; kick = ord; }
  else if (groups[0][0] === 2) { cat = 1; kick = ord; }
  else { cat = 0; kick = r; }
  let score = cat;
  for (let i = 0; i < 5; i++) score = score * 15 + (kick[i] || 0);
  return score;
}

export function bestHand(cards) {
  if (cards.length < 5) return null;
  let best = -1, combo = null;
  const n = cards.length;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++)
    for (let d = c + 1; d < n; d++) for (let e = d + 1; e < n; e++) {
      const h = [cards[a], cards[b], cards[c], cards[d], cards[e]];
      const sc = eval5(h);
      if (sc > best) { best = sc; combo = h; }
    }
  const cat = Math.floor(best / 15 ** 5);
  let name = HAND_NAMES[cat];
  if (cat === 8 && Math.floor(best / 15 ** 4) % 15 === 14) name = 'Royal Flush';
  return { score: best, cat, name, cards: combo };
}

export class Game {
  constructor(saved) {
    this.s = saved || {
      settings: {},
      seats: Array(MAX_SEATS).fill(null),
      hostId: null, started: false, button: -1, phase: 'waiting',
      board: [], deck: [], currentBet: 0, minRaise: 0, toAct: -1,
      handNo: 0, log: [], result: null, turnDeadline: 0, nextHandAt: 0,
    };
    // Masa ayarları sabit: kimse değiştiremez
    this.s.settings = { startChips: START_CHIPS, sb: 100, bb: 200, turnSec: TURN_SEC };
    this.s.chat ||= [];
    this.s.chatNo ||= 0;
    this.s.bank ||= {};   // id -> { name, start, debt, chips, seen, score, loanAt, late }: masadan kalksa da fişi, borcu ve notu durur
    this.s.props ||= {};  // kağıt -> sahibinin kimliği (yoksa bankada)
    this.s.offers ||= []; // takas teklifleri
    this.s.offerNo ||= 0;
    this.s.staked ||= {}; // bu elde masaya konan kağıtlar: kağıt -> { id, v }
    this.s.champions ||= [];
    this.s.season ||= 1;
    // Eski (günlü vadeli) hesapları yeni kredi notu düzenine geçir: eski borcun vadesi şimdiden başlar
    for (const a of Object.values(this.s.bank)) {
      if (a.score == null) a.score = SCORE_START;
      if (a.debt && a.loanAt == null) a.loanAt = this.s.handNo;
      delete a.due; delete a.lateAt;
    }
    for (const p of this.players) this.account(p);
  }

  addChat(id, text) {
    const p = this.find(id);
    text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!p || !text) return 'Mesaj boş.';
    const now = Date.now();
    if (now - (p.lastChat || 0) < 600) return 'Biraz yavaş :)';
    p.lastChat = now;
    this.s.chat.push({ i: ++this.s.chatNo, name: p.name, seat: p.seat, bot: !!p.bot, text, at: now });
    if (this.s.chat.length > 40) this.s.chat.shift();
    return null;
  }

  botTalk(p, big) {
    if (!p.bot || Math.random() > (big ? 0.55 : 0.2)) return;
    const lines = big ? ['Bu pot benim! 😎', 'Teşekkürler, teşekkürler 🙏', 'Blöf müydü sence? 😏', 'Bugün şanslı günümdeyim 🍀']
                      : ['👍', 'İyi oyun', 'Hehe 😄', 'Kolay geldi', 'Sırada ne var?'];
    p.lastChat = 0;
    this.addChat(p.id, lines[randInt(lines.length)]);
  }

  get players() { return this.s.seats.filter(Boolean); }
  find(id) { return this.players.find(p => p.id === id); }
  inBetting() { return BETTING.includes(this.s.phase); }
  log(m) { this.s.log.push(m); if (this.s.log.length > 40) this.s.log.shift(); }

  nextSeat(from, pred) {
    for (let i = 1; i <= MAX_SEATS; i++) {
      const k = (((from + i) % MAX_SEATS) + MAX_SEATS) % MAX_SEATS;
      const p = this.s.seats[k];
      if (p && pred(p)) return k;
    }
    return -1;
  }

  // seat verilirse o koltuğa oturur (boş olmalı), verilmezse ilk boş koltuğa
  addPlayer(id, name, seat = -1) {
    let p = this.find(id);
    if (p) { if (name) p.name = name; p.connected = true; p.leaving = false; return p; }
    if (seat < 0) seat = this.s.seats.findIndex(x => !x);
    if (!(seat >= 0 && seat < MAX_SEATS) || this.s.seats[seat]) return null;
    p = {
      id, name, seat, chips: this.s.bank[id] ? this.s.bank[id].chips : this.s.settings.startChips, hole: [], folded: false, allIn: false,
      bet: 0, contrib: 0, acted: false, inHand: false, connected: true, sitOut: false,
      lastAction: '', leaving: false, shown: false, ready: false,
    };
    this.s.seats[seat] = p;
    this.account(p);
    this.log(`${name} masaya oturdu.`);
    return p;
  }

  // ---------- Banka ----------
  // Net durum = elindeki fiş - borç - başlangıç fişi
  account(p) {
    const start = this.s.settings.startChips;
    return (this.s.bank[p.id] ||= { name: p.name, start, debt: 0, chips: start, seen: Date.now(), score: SCORE_START });
  }
  // Koltuğu boşalt; fişi hesabında kalır, geri oturunca aynı fişle devam eder
  unseat(p) {
    const a = this.account(p);
    Object.assign(a, { name: p.name, chips: p.chips, seen: Date.now() });
    this.s.seats[p.seat] = null;
    // Hiç kazanıp kaybetmemiş ve borcu olmayanı tutmaya gerek yok; defter en fazla 60 kişi
    if (p.bot || (!a.debt && a.chips === a.start && a.score === SCORE_START && !this.papersOf(p.id).length)) this.dropAccount(p.id);
    const away = Object.keys(this.s.bank).filter(id => !this.find(id));
    if (away.length > 60) this.dropAccount(away.sort((x, y) => this.s.bank[x].seen - this.s.bank[y].seen)[0]);
    this.log(`${p.name} masadan kalktı.`);
  }
  // El oynarken kasaya gidilmez (fold ettiysen serbest)
  canBank(p) { return !p.leaving && !(this.inBetting() && p.inHand && !p.folded); }
  // Miktar sadece çip adetleriyle gelir: { 2000: 1, 500: 3 }
  chipSum(cnt) {
    let t = 0;
    for (const [d, n] of Object.entries(cnt && typeof cnt === 'object' ? cnt : {})) {
      if (!CHIPS.includes(+d) || !Number.isInteger(n) || n < 0 || n > 1000) return 0;
      t += +d * n;
    }
    return t;
  }
  bank(id, op, cnt) {
    const p = this.find(id);
    if (!p) return 'Önce bir koltuğa otur.';
    if (!this.canBank(p)) return 'El bitince bankaya gidebilirsin.';
    const amt = this.chipSum(cnt), a = this.account(p);
    if (!amt) return 'Önce çip seç.';
    if (op === 'draw') {
      if (a.debt) return 'Önce açık borcunu kapat: aynı anda tek kredi.';
      const max = this.maxDraw(p.id);
      if (amt > max) return max ? `Kredi notun ${a.score}: en fazla ${max} çekebilirsin.` : 'Kredi notun çok düşük. Borçsuz geçen her elde 1 artar.';
      const owe = up100(amt * (1 + LOAN_RATE));
      p.chips += amt; a.debt = owe; a.loanAt = this.s.handNo; a.late = false;
      this.log(`${p.name} bankadan ${amt} kredi çekti (borç ${owe}, vade ${LOAN_HANDS} el).`);
    } else if (op === 'pay') {
      if (amt > a.debt) return 'Borcundan fazlasını ödeyemezsin.';
      if (amt > p.chips) return 'O kadar fişin yok.';
      p.chips -= amt; a.debt -= amt;
      if (!a.debt) this.clearLoan(a);
      this.log(`${p.name} bankaya ${amt} ödedi.`);
    } else return 'Bilinmeyen işlem.';
    return null;
  }
  // Herkesin gördüğü defter (kimlikler gizli kalır)
  ledger(id) {
    const live = this.inBetting();
    return Object.entries(this.s.bank).map(([k, a]) => {
      const p = this.find(k);
      const chips = p ? p.chips + (live ? p.contrib : 0) : a.chips;
      const papers = this.papersOf(k), worth = papers.reduce((t, x) => t + sellValue(x), 0);
      return { name: p ? p.name : a.name, seated: !!p, isMe: k === id, debt: a.debt, chips, net: chips + worth - a.debt,
        papers, sets: this.setsOf(k).length, score: a.score ?? SCORE_START, late: this.overdue(k), loan: this.loanInfo(k) };
    }).sort((x, y) => y.sets - x.sets || y.net - x.net);
  }

  // ---------- Kağıtlar ----------
  papersOf(id) { return Object.keys(this.s.props).filter(k => this.s.props[k] === id); }
  setsOf(id) { return COLORS.filter(c => PROPS.every(x => x.color !== c.c || this.s.props[x.key] === id)).map(c => c.c); }
  chipsOf(id) { const p = this.find(id); return p ? p.chips : (this.s.bank[id]?.chips ?? 0); }
  addChips(id, n) { const p = this.find(id); if (p) p.chips += n; else if (this.s.bank[id]) this.s.bank[id].chips += n; }
  nameOf(id) { return this.find(id)?.name || this.s.bank[id]?.name || '?'; }
  // Elin içinde değilse (ya da masada değilse) alışveriş serbest
  free(id) { const p = this.find(id); return !p || this.canBank(p); }
  overdue(id) { const a = this.s.bank[id]; return !!(a && a.debt && a.late); }
  // Kredi sınırı yalnızca nota bağlı: not × 1000
  creditLimit(id) { const a = this.s.bank[id]; return Math.max(0, a ? a.score ?? SCORE_START : SCORE_START) * SCORE_MULT; }
  maxDraw(id) {
    const a = this.s.bank[id]; if (!a || a.debt) return 0;
    return Math.floor(this.creditLimit(id) / 100) * 100;
  }
  // Kalan vade (el): vadeden önce pozitif; geçtiyse hacze kalan el sayısı negatif değil, ayrı verilir
  loanInfo(id) {
    const a = this.s.bank[id]; if (!a || !a.debt) return null;
    const age = this.s.handNo - a.loanAt;
    return { age, left: Math.max(0, LOAN_HANDS - age), seizeIn: Math.max(0, SEIZE_HANDS - age), late: !!a.late };
  }
  clearLoan(a) { a.debt = 0; a.loanAt = null; a.late = false; }
  // Her el sonunda: kredi notu ve vade. Borçsuz ve masada oturan +1; borçlu vade içinde −2, vade geçince −5.
  // 10. elin sonunda borç kalırsa faiz %30'a çıkar; 20. elin sonunda kağıtlara haciz, yetmezse fiş, o da yetmezse iflas.
  creditTick() {
    const s = this.s;
    for (const [id, a] of Object.entries(s.bank)) {
      a.score ??= SCORE_START;
      if (!a.debt) { if (this.find(id)) a.score++; continue; }
      const age = s.handNo - a.loanAt;
      if (age <= 0) continue;   // krediyi bu el sürerken (fold edip) çektiyse bu el sayılmaz
      a.score = Math.max(0, a.score + (age > LOAN_HANDS ? SCORE_LATE : SCORE_LOAN));
      if (age >= LOAN_HANDS && !a.late) {
        a.late = true;
        a.debt = up100(a.debt * (1 + LATE_RATE) / (1 + LOAN_RATE));
        this.log(`${this.nameOf(id)} kredisinin vadesini kaçırdı: faiz %30'a çıktı, borç ${a.debt}.`);
      }
      if (age >= SEIZE_HANDS) this.seize(id, a);
    }
  }
  seize(id, a) {
    const papers = this.papersOf(id).filter(k => !this.s.staked[k]).sort((x, y) => PROP[x].price - PROP[y].price);
    for (const k of papers) {
      if (a.debt <= 0) break;
      const v = sellValue(k);
      this.moveProp(k, null);
      a.debt -= v;
      this.log(`Banka, ${this.nameOf(id)} oyuncusunun ${PROP[k].name} kağıdına haciz koydu (${v}).`);
    }
    if (a.debt < 0) this.addChips(id, -a.debt);
    if (a.debt > 0) {
      const have = this.chipsOf(id);
      if (have >= a.debt) { this.addChips(id, -a.debt); this.log(`Banka, ${this.nameOf(id)} oyuncusunun fişinden ${a.debt} tahsil etti.`); }
      else { this.addChips(id, -have); this.log(`${this.nameOf(id)} iflas etti: fişi sıfırlandı, kalan ${a.debt - have} borcu silindi.`); }
    }
    this.clearLoan(a);
  }
  dropAccount(id) {
    for (const k of this.papersOf(id)) delete this.s.props[k];
    this.s.offers = this.s.offers.filter(o => o.from !== id && o.to !== id);
    delete this.s.bank[id];
  }
  // Kağıdın sahibi değişince ona dair bekleyen teklifler düşer
  moveProp(k, to) {
    if (to) this.s.props[k] = to; else delete this.s.props[k];
    this.s.offers = this.s.offers.filter(o => o.key !== k && !o.give.includes(k));
  }
  market(id, m) {
    const a = this.s.bank[id];
    if (!a) return 'Önce bir koltuğa otur.';
    const op = m.op, x = PROP[m.key];
    if (op === 'buy' || op === 'sell' || op === 'offer') {
      if (!x) return 'Böyle bir kağıt yok.';
      if (!this.free(id)) return 'El bitince (ya da fold edince) yapabilirsin.';
    }
    const owner = x && this.s.props[x.key];
    if (op === 'buy') {
      if (owner) return 'Bu kağıt artık başkasının. Teklif verebilirsin.';
      if (this.overdue(id)) return 'Vadesi geçmiş borcun varken alım yapamazsın.';
      if (this.chipsOf(id) < x.price) return 'Fişin yetmiyor.';
      this.addChips(id, -x.price); this.moveProp(x.key, id);
      this.log(`${this.nameOf(id)} ${x.name} ${x.kind === 'tapu' ? 'tapusunu' : 'lisansını'} aldı (${x.price}).`);
      this.checkWin();
    } else if (op === 'sell') {
      if (owner !== id) return 'Bu kağıt senin değil.';
      if (this.s.staked[x.key]) return 'Bu kağıt şu an masada.';
      this.addChips(id, sellValue(x.key)); this.moveProp(x.key, null);
      this.log(`${this.nameOf(id)} ${x.name} kağıdını bankaya ${sellValue(x.key)} karşılığı sattı.`);
    } else if (op === 'offer') {
      if (!owner) return 'Bu kağıt bankada, doğrudan satın alabilirsin.';
      if (owner === id) return 'Bu kağıt zaten senin.';
      const chips = Math.floor(Number(m.chips) || 0);
      const give = [...new Set(Array.isArray(m.give) ? m.give.map(String) : [])].filter(k => PROP[k]);
      if (chips < 0 || chips % 100 || chips > 1e7) return 'Teklif 100\'ün katı olmalı.';
      if (!chips && !give.length) return 'Fiş ya da kağıt teklif et.';
      if (give.some(k => this.s.props[k] !== id || this.s.staked[k])) return 'Teklif ettiğin kağıtlar senin olmalı.';
      if (chips > this.chipsOf(id)) return 'Teklif ettiğin kadar fişin yok.';
      this.s.offers = this.s.offers.filter(o => !(o.from === id && o.key === x.key));
      if (this.s.offers.filter(o => o.from === id).length >= 10) return 'En fazla 10 açık teklifin olabilir.';
      this.s.offers.push({ no: ++this.s.offerNo, from: id, to: owner, key: x.key, chips, give, at: Date.now() });
      this.log(`${this.nameOf(id)}, ${this.nameOf(owner)} oyuncusunun ${x.name} kağıdına teklif verdi.`);
    } else if (op === 'cancel' || op === 'reject' || op === 'accept') {
      const o = this.s.offers.find(o => o.no === Number(m.no));
      if (!o) return 'Teklif artık geçerli değil.';
      if (op === 'cancel') { if (o.from !== id) return 'Bu teklif senin değil.'; }
      else if (o.to !== id) return 'Bu teklif sana değil.';
      // Geçici engeller teklifi düşürmez: el bitince tekrar kabul edilebilir
      if (op === 'accept') {
        if (!this.free(id) || !this.free(o.from)) return 'Taraflardan biri şu an elde. El bitince tekrar dene.';
        if ([o.key, ...o.give].some(k => this.s.staked[k])) return 'Kağıtlardan biri şu an masada. El bitince tekrar dene.';
      }
      this.s.offers = this.s.offers.filter(q => q !== o);
      if (op === 'reject') this.log(`${this.nameOf(id)} ${PROP[o.key].name} teklifini reddetti.`);
      if (op !== 'accept') return null;
      const ok = this.s.props[o.key] === id && o.give.every(k => this.s.props[k] === o.from);
      if (!ok) return 'Kağıtların sahibi değişmiş, teklif düştü.';
      if (this.chipsOf(o.from) < o.chips) return 'Teklif verenin fişi artık yetmiyor, teklif düştü.';
      this.addChips(o.from, -o.chips); this.addChips(id, o.chips);
      this.moveProp(o.key, o.from);
      for (const k of o.give) this.moveProp(k, id);
      this.log(`Takas: ${PROP[o.key].name} → ${this.nameOf(o.from)}${o.chips ? ` (${o.chips} fiş)` : ''}${o.give.length ? ` + ${o.give.map(k => PROP[k].name).join(', ')} → ${this.nameOf(id)}` : ''}.`);
      this.checkWin();
    } else return 'Bilinmeyen işlem.';
    return null;
  }
  // Fişi yetmeyen oyuncu sırası gelince kağıdını değerinin yarısıyla masaya koyar
  stake(id, key) {
    const s = this.s, p = this.find(id), x = PROP[key];
    if (!p || !x) return 'Geçersiz.';
    if (!this.inBetting() || s.toAct !== p.seat) return 'Kağıdı ancak sıra sendeyken koyabilirsin.';
    if (s.props[key] !== id || s.staked[key]) return 'Bu kağıt senin değil ya da zaten masada.';
    if (p.chips >= Math.max(s.currentBet - p.bet, this.mustOpen() ? MIN_BET : 1)) return 'Fişin yeterliyken kağıt koyamazsın.';
    const v = stakeValue(key);
    s.staked[key] = { id, v };
    p.chips += v;
    this.log(`${p.name} ${x.name} kağıdını masaya koydu (${v}).`);
    return null;
  }
  // El sonunda: masadaki kağıtlar ve işletme gelirleri
  settleHand() {
    const s = this.s, res = s.result || {}, notes = [];
    const won = {};
    for (const w of res.winners || []) { const p = s.seats[w.seat]; if (p) won[p.id] = (won[p.id] || 0) + w.amount; }
    for (const [k, st] of Object.entries(s.staked)) {
      const owner = this.find(st.id), x = PROP[k];
      delete s.staked[k];
      if (!owner) continue;
      // Koyduğu fişi kullanmadıysa (ya da kazandıysa) kağıt onda kalır, karşılığı fişten düşer
      if (owner.chips >= st.v) { owner.chips -= st.v; continue; }
      // Kullandıysa: elinde kalanı bankaya gider, kağıdı bu elde en çok kazanan kalan farkı ödeyip alır
      const rest = st.v - owner.chips; owner.chips = 0;
      // Kendi kağıdı geri dönen kazananın fişi farka yetmeyebilir: ödeyebilenler arasından en çok kazanan
      const top = Object.entries(won).filter(([i, n]) => i !== st.id && n >= rest && this.find(i)?.chips >= rest).sort((a, b) => b[1] - a[1])[0];
      const w = top && this.find(top[0]);
      if (w) { w.chips -= rest; won[w.id] -= rest; this.moveProp(k, w.id); notes.push(`📜 ${x.icon} ${x.name} → ${w.name}`); }
      else { this.moveProp(k, null); notes.push(`📜 ${x.icon} ${x.name} bankaya geçti`); }
      this.log(notes[notes.length - 1].slice(3));
    }
    const income = [], missed = [];
    for (const p of this.players) {
      // İşletme geliri sadece oyuna GİRENE: bu elde pota kendi isteğiyle fiş koymuş olmalı (kartı görüp fold eden almaz)
      if (!p.inHand) continue;
      const inc = this.papersOf(p.id).reduce((t, k) => t + (PROP[k].income || 0), 0);
      if (!inc) continue;
      if (p.contrib > 0) { p.chips += inc; income.push({ seat: p.seat, name: p.name, amount: inc }); }
      else missed.push({ seat: p.seat, name: p.name, amount: inc });
    }
    res.papers = notes; res.income = income; res.missedIncome = missed;
    this.creditTick();
    this.checkWin();
  }
  checkWin() {
    // El oynanırken sezon bitmez (pot yeni sezona taşınırdı); el sonunda settleHand tekrar bakar
    if (this.inBetting()) return;
    for (const id of new Set(Object.values(this.s.props))) {
      const sets = this.setsOf(id);
      if (sets.length >= SETS_TO_WIN) return this.endSeason(id, sets);
    }
  }
  endSeason(id, sets) {
    const s = this.s, name = this.nameOf(id);
    const setNames = sets.map(c => COLORS.find(x => x.c === c).name);
    s.champions.unshift({ name, season: s.season, sets: setNames, at: Date.now() });
    s.champions = s.champions.slice(0, 20);
    const text = `🏆 ${name} ${setNames.join(' + ')} setlerini tamamlayıp ${s.season}. sezonu kazandı! Yeni sezon başladı: herkes ${s.settings.startChips} fişle başlıyor.`;
    s.season++;
    s.bank = {}; s.props = {}; s.offers = []; s.staked = {};
    for (const p of this.players) { p.chips = s.settings.startChips; this.account(p); }
    s.announce = { text, at: Date.now() };
    s.chat.push({ i: ++s.chatNo, name: '🏆 Sezon', seat: -1, bot: true, text, at: Date.now() });
    this.log(text);
  }
  addBot() {
    const used = new Set(this.players.map(p => p.name));
    const name = BOT_NAMES.find(n => !used.has(n)) || `Bot ${this.s.handNo}${this.players.length}`;
    const p = this.addPlayer('bot-' + crypto.randomUUID(), name);
    if (p) p.bot = true;
    return p;
  }

  setConnected(id, v) {
    const p = this.find(id);
    if (!p) return;
    p.connected = v;
    if (!v && this.inBetting() && this.s.toAct === p.seat) this.s.turnDeadline = Math.min(this.s.turnDeadline, Date.now() + 3000);
  }

  removePlayer(id) {
    const p = this.find(id);
    if (!p) return;
    if (this.inBetting() && p.inHand && !p.folded) {
      p.leaving = true;
      if (this.s.toAct === p.seat) { this.act(id, 'fold'); return; }
      p.folded = true; p.lastAction = 'Fold';
      const live = this.players.filter(q => q.inHand && !q.folded);
      if (live.length === 1) this.winUncontested(live[0]);
      return;
    }
    // El oynanırken (bahis dışı ara anlarda) kalkış el sonuna kalır; sonuç ekranında ve beklemede hemen kalkar
    if (p.inHand && this.inBetting()) { p.leaving = true; return; }
    this.unseat(p);
  }

  setReady(id, v) {
    const p = this.find(id);
    if (!p || this.s.phase !== 'waiting') return;
    p.ready = !!v;
  }
  // Oyun başlamadıysa: masadaki (bağlı, molada olmayan, fişi olan) herkes hazır ve en az 2 kişi
  allReady() {
    const e = this.eligible();
    return e.length >= 2 && e.every(p => p.ready);
  }

  eligible() { return this.players.filter(p => p.chips > 0 && !p.sitOut && !p.leaving && p.connected); }
  canStart() { return this.eligible().length >= 2; }

  put(p, a) {
    a = Math.min(a, p.chips);
    p.chips -= a; p.bet += a; p.contrib += a;
    if (p.chips === 0) p.allIn = true;
  }

  startHand() {
    const s = this.s;
    const elig = this.eligible();
    if (elig.length < 2) { s.phase = 'waiting'; return false; }
    s.handNo++; s.board = []; s.result = null; s.deck = newDeck();
    for (const p of this.players) {
      Object.assign(p, { hole: [], folded: false, allIn: false, bet: 0, contrib: 0, acted: false, inHand: elig.includes(p), lastAction: '', shown: false });
    }
    const inH = p => p.inHand;
    s.button = this.nextSeat(s.button, inH);
    // Kör bahis yok: krupiyenin solundaki (saat yönünde sıradaki) oyuncu açılış bahsini koyar
    const P = k => s.seats[k];
    const first = this.nextSeat(s.button, inH);
    for (let r = 0; r < 2; r++) {
      let k = first;
      do { P(k).hole.push(s.deck.pop()); k = this.nextSeat(k, inH); } while (k !== first);
    }
    s.currentBet = 0;
    s.minRaise = MIN_BET;
    s.phase = 'preflop';
    this.log(`— El #${s.handNo} — Krupiye: ${s.seats[s.button].name}`);
    s.toAct = s.button;
    this.advanceTurn();
    return true;
  }

  needs(p) {
    return p.inHand && !p.folded && !p.allIn && (!p.acted || p.bet < this.s.currentBet);
  }

  advanceTurn() {
    const s = this.s;
    const live = this.players.filter(p => p.inHand && !p.folded);
    if (live.length === 1) return this.winUncontested(live[0]);
    const actors = live.filter(p => !p.allIn);
    const done = actors.length === 0 || (actors.length === 1 && actors[0].bet >= s.currentBet);
    if (!done) {
      const nxt = this.nextSeat(s.toAct, p => this.needs(p));
      if (nxt >= 0) {
        s.toAct = nxt;
        const p = s.seats[nxt];
        s.turnDeadline = Date.now() + (p.connected ? s.settings.turnSec * 1000 : 3000);
        if (p.bot) s.botAt = Date.now() + 800 + randInt(1200);
        return;
      }
    }
    this.endStreet();
  }

  endStreet() {
    const s = this.s;
    for (const p of this.players) { p.bet = 0; p.acted = false; if (p.inHand && !p.folded && !p.allIn) p.lastAction = ''; }
    s.currentBet = 0;
    s.minRaise = MIN_BET;
    const next = { preflop: 'flop', flop: 'turn', turn: 'river', river: 'showdown' }[s.phase];
    s.phase = next;
    if (next === 'showdown') return this.showdown();
    s.deck.pop(); // yakılan kart
    const n = next === 'flop' ? 3 : 1;
    for (let i = 0; i < n; i++) s.board.push(s.deck.pop());
    this.log(`${{ flop: 'Flop', turn: 'Turn', river: 'River' }[next]}: ${s.board.join(' ')}`);
    s.toAct = s.button;
    this.advanceTurn();
  }

  act(id, action, amount) {
    const s = this.s;
    if (!this.inBetting()) return 'Şu an hamle yapılamaz.';
    const p = s.seats[s.toAct];
    if (!p || p.id !== id) return 'Sıra sende değil.';
    const toCall = s.currentBet - p.bet;
    if (action === 'fold') {
      p.folded = true; p.lastAction = 'Fold';
    } else if (action === 'check') {
      if (toCall > 0) return 'Check yapamazsın, bahis var.';
      if (this.mustOpen()) return 'Elin ilk bahsini sen açmalısın: çip at ya da fold et.';
      p.lastAction = 'Check';
    } else if (action === 'call') {
      if (toCall <= 0) return 'Call edilecek bahis yok.';
      const a = Math.min(toCall, p.chips);
      this.put(p, a);
      p.lastAction = p.allIn ? `All-in ${p.bet}` : `Call ${a}`;
    } else if (action === 'raise') {
      if (p.acted) return 'Bu turda yeniden raise yapamazsın.';
      const maxTo = p.bet + p.chips;
      let to = Math.floor(Number(amount));
      if (!Number.isFinite(to)) return 'Geçersiz miktar.';
      if (to >= maxTo) to = maxTo;
      if (to <= s.currentBet) return 'Miktar mevcut bahisten büyük olmalı.';
      const minTo = s.currentBet + s.minRaise;
      if (to < minTo && to < maxTo) return `En az ${minTo} olmalı.`;
      const wasBet = s.currentBet === 0;
      const raiseSize = to - s.currentBet;
      this.put(p, to - p.bet);
      if (raiseSize >= s.minRaise) {
        s.minRaise = raiseSize;
        for (const o of this.players) if (o !== p) o.acted = false;
      }
      s.currentBet = to;
      p.lastAction = p.allIn ? `All-in ${to}` : (wasBet ? `Bet ${to}` : `Raise ${to}`);
    } else return 'Bilinmeyen hamle.';
    p.acted = true;
    this.log(`${p.name}: ${p.lastAction}`);
    this.advanceTurn();
    return null;
  }

  // İlk turda henüz bahis yoksa sıradaki kontrol edemez, bahis açmalı
  mustOpen() { return this.s.phase === 'preflop' && this.s.currentBet === 0; }

  winUncontested(w) {
    const total = this.players.reduce((a, p) => a + p.contrib, 0);
    w.chips += total;
    this.s.result = { winners: [{ seat: w.seat, name: w.name, amount: total, hand: null, cards: [] }], showdown: false };
    this.log(`${w.name} ${total} kazandı.`);
    this.botTalk(w, total >= MIN_BET * 30);
    this.finishHand(3000);
  }

  showdown() {
    const s = this.s;
    const live = this.players.filter(p => p.inHand && !p.folded);
    const ev = {};
    for (const p of live) { ev[p.seat] = bestHand([...p.hole, ...s.board]); p.shown = true; }
    const contribs = this.players.filter(p => p.contrib > 0);
    const levels = [...new Set(contribs.map(p => p.contrib))].sort((a, b) => a - b);
    const pots = [];
    let prev = 0;
    for (const L of levels) {
      let amt = 0;
      for (const p of contribs) amt += Math.min(p.contrib, L) - Math.min(p.contrib, prev);
      const elig = live.filter(p => p.contrib >= L);
      const key = elig.map(p => p.seat).join(',');
      const last = pots[pots.length - 1];
      if (last && (elig.length === 0 || last.key === key)) last.amount += amt;
      else if (elig.length) pots.push({ amount: amt, elig, key });
      prev = L;
    }
    const won = {};
    const order = p => (p.seat - s.button - 1 + MAX_SEATS) % MAX_SEATS;
    for (const pot of pots) {
      const top = Math.max(...pot.elig.map(p => ev[p.seat].score));
      const ws = pot.elig.filter(p => ev[p.seat].score === top).sort((a, b) => order(a) - order(b));
      // En küçük çip 100: pay 100'ün katı olarak bölünür, artan çipler sıradakilere gider
      const share = Math.floor(pot.amount / ws.length / 100) * 100;
      let rem = pot.amount - share * ws.length;
      for (const w of ws) {
        const extra = Math.min(rem, 100);
        const a = share + extra;
        rem -= extra;
        w.chips += a;
        won[w.seat] = (won[w.seat] || 0) + a;
      }
    }
    const winners = Object.entries(won).map(([seat, amount]) => {
      const p = s.seats[+seat];
      return { seat: +seat, name: p.name, amount, hand: ev[seat].name, cards: ev[seat].cards };
    });
    for (const p of live) p.lastAction = ev[p.seat].name;
    for (const w of winners) { this.log(`${w.name} ${w.amount} kazandı (${w.hand}).`); this.botTalk(s.seats[w.seat], w.amount >= MIN_BET * 30); }
    s.result = { winners, showdown: true, hands: Object.fromEntries(live.map(p => [p.seat, ev[p.seat].name])) };
    this.finishHand(7000);
  }

  finishHand(delay) {
    const s = this.s;
    s.phase = 'handover';
    s.toAct = -1;
    s.currentBet = 0;
    this.settleHand();
    for (const p of this.players) {
      p.bet = 0;
      if (p.leaving) this.unseat(p);
      else if (p.chips === 0 && p.inHand) this.log(`${p.name} fişlerini bitirdi.`);
      if (p.bot && p.chips === 0 && s.seats[p.seat]) { p.chips = s.settings.startChips; this.log(`${p.name} yeniden ${p.chips} fiş aldı.`); }
    }
    s.nextHandAt = Date.now() + delay;
  }

  setSitOut(id, v) {
    const p = this.find(id);
    if (p) p.sitOut = !!v;
  }

  // true dönerse durum değişti → yayınla
  tick(now) {
    const s = this.s;
    if (this.inBetting() && s.seats[s.toAct]?.bot && now >= (s.botAt || 0)) {
      const p = s.seats[s.toAct];
      const d = botDecide(this, p);
      if (this.act(p.id, d.a, d.to)) this.act(p.id, s.currentBet > p.bet ? 'call' : 'check');
      return true;
    }
    if (this.inBetting() && now > s.turnDeadline) {
      const p = s.seats[s.toAct];
      this.act(p.id, s.currentBet > p.bet || this.mustOpen() ? 'fold' : 'check');   // açılış bahsinde check yok: süre dolunca fold
      p.lastAction += ' (süre)';
      return true;
    }
    // Her el sonunda masa temizlenir; yeni el herkes yeniden "Hazırım" deyince başlar
    if (s.phase === 'handover' && now > s.nextHandAt) {
      s.phase = 'waiting'; s.board = []; s.result = null; s.currentBet = 0; s.toAct = -1;
      for (const p of this.players) if (p.leaving) this.unseat(p);
      for (const p of this.players) Object.assign(p, { hole: [], bet: 0, contrib: 0, inHand: false, folded: false, allIn: false, lastAction: '', shown: false, ready: false });
      return true;
    }
    if (s.phase === 'waiting' && this.allReady()) return this.startHand();
    return false;
  }

  view(id) {
    const s = this.s;
    const me = this.find(id);
    const reveal = s.phase === 'handover';
    const now = Date.now();
    const v = {
      phase: s.phase, board: s.board, button: s.button, toAct: s.toAct, handNo: s.handNo,
      currentBet: s.currentBet, settings: s.settings, log: s.log.slice(-12), result: s.result,
      started: s.started, canStart: this.canStart(), chat: s.chat, maxSeats: MAX_SEATS,
      pot: this.players.reduce((a, p) => a + p.contrib - p.bet, 0),
      turnLeft: this.inBetting() ? Math.max(0, s.turnDeadline - now) : 0,
      nextHandIn: s.phase === 'handover' ? Math.max(0, s.nextHandAt - now) : 0,
      seats: s.seats.map(p => p && {
        seat: p.seat, name: p.name, chips: p.chips, bet: p.bet, folded: p.folded, allIn: p.allIn,
        inHand: p.inHand, connected: p.connected, sitOut: p.sitOut, lastAction: p.lastAction, ready: !!p.ready,
        debt: this.account(p).debt, papers: this.papersOf(p.id), sets: this.setsOf(p.id), isMe: p.id === id, isHost: p.id === s.hostId, isBot: !!p.bot,
        hole: p.id === id || (reveal && p.shown) ? p.hole : null,
        cardCount: p.inHand && !p.folded ? p.hole.length : 0,
      }),
      bank: this.ledger(id),
      props: Object.fromEntries(Object.entries(s.props).map(([k, o]) => [k, { o: this.nameOf(o), me: o === id, st: !!s.staked[k] }])),
      offers: s.offers.filter(o => o.from === id || o.to === id).map(o => ({
        no: o.no, key: o.key, chips: o.chips, give: o.give, mine: o.from === id, from: this.nameOf(o.from), to: this.nameOf(o.to), at: o.at })),
      champions: s.champions.slice(0, 8), season: s.season, announce: s.announce || null,
      acct: s.bank[id] ? { chips: this.chipsOf(id), free: this.free(id), overdue: this.overdue(id), debt: s.bank[id].debt, loan: this.loanInfo(id),
        score: s.bank[id].score ?? SCORE_START, maxDraw: this.maxDraw(id), limit: this.creditLimit(id), sets: this.setsOf(id) } : null,
      me: null,
    };
    if (me) {
      v.me = { seat: me.seat, isHost: id === s.hostId, sitOut: me.sitOut, canBank: this.canBank(me), maxCredit: this.maxDraw(id), legal: null };
      if (this.inBetting() && s.toAct === me.seat) {
        const toCall = Math.min(s.currentBet - me.bet, me.chips);
        const maxTo = me.bet + me.chips;
        v.me.legal = {
          toCall, canCheck: s.currentBet - me.bet <= 0 && !this.mustOpen(), mustOpen: this.mustOpen(),
          canRaise: !me.acted && maxTo > s.currentBet,
          minTo: Math.min(s.currentBet + s.minRaise, maxTo), maxTo,
          isBet: s.currentBet === 0, myBet: me.bet,
          canStake: me.chips < Math.max(s.currentBet - me.bet, this.mustOpen() ? MIN_BET : 1) && this.papersOf(id).some(k => !s.staked[k]),
        };
      }
    }
    return v;
  }
}

// ---------- Bot ----------
const BOT_NAMES = ['Ali', 'Ayşe', 'Can', 'Zeynep', 'Mert', 'Elif', 'Kaan', 'Deniz'];

// Monte Carlo: elin, rastgele rakip elleri ve kalan masa kartlarına karşı kazanma payı
export function equity(hole, board, opponents, iters = 250) {
  const known = new Set([...hole, ...board]);
  const rest = [];
  for (const su of SUITS) for (const r of RANKS) if (!known.has(r + su)) rest.push(r + su);
  let score = 0;
  for (let it = 0; it < iters; it++) {
    const need = 5 - board.length + 2 * opponents;
    for (let i = 0; i < need; i++) { const j = i + randInt(rest.length - i); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    let k = 0;
    const b = board.concat(rest.slice(k, k + 5 - board.length)); k += 5 - board.length;
    const mine = bestHand([...hole, ...b]).score;
    let best = 0, ties = 0, lost = false;
    for (let o = 0; o < opponents; o++) {
      const sc = bestHand([rest[k++], rest[k++], ...b]).score;
      if (sc > mine) { lost = true; break; }
      if (sc === mine) ties++;
    }
    if (!lost) score += 1 / (ties + 1);
  }
  return score / iters;
}

function botDecide(g, p) {
  const s = g.s;
  const live = g.players.filter(q => q.inHand && !q.folded && q !== p);
  const eq = equity(p.hole, s.board, Math.max(1, live.length));
  const toCall = Math.min(s.currentBet - p.bet, p.chips);
  const pot = g.players.reduce((a, q) => a + q.contrib, 0);
  const maxTo = p.bet + p.chips;
  const canRaise = !p.acted && maxTo > s.currentBet;
  const minTo = Math.min(s.currentBet + s.minRaise, maxTo);
  const raise = frac => ({ a: 'raise', to: Math.min(maxTo, Math.max(minTo, s.currentBet + Math.floor((pot + toCall) * frac))) });
  const r = Math.random();
  const fair = 1 / (live.length + 1); // ortalama bir elin payı
  if (canRaise && eq > Math.max(0.75, fair * 2.2) && r < 0.85) return raise(r < 0.15 ? 9 : 0.75);
  if (canRaise && eq > fair * 1.5 && r < 0.45) return raise(0.5);
  if (toCall <= 0) return canRaise && r < 0.12 ? raise(0.5) : { a: 'check' }; // ara sıra blöf
  const odds = toCall / (pot + toCall);
  if (eq >= odds + 0.03 || (eq >= odds - 0.05 && r < 0.3)) return { a: 'call' };
  return { a: 'fold' };
}
