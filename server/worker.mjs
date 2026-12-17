// Poker Masası sunucusu (Cloudflare Worker + Durable Object).
// Tek masa: oyun motoru burada çalışır, oyuncular WebSocket ile bağlanır.
import { Game } from '../js/engine.js';

const VERSION = 31;                 // sayfa sürümü: eski sayfa açık olan kendini yeniler
const OFF_LIMIT = 10e3;             // sadece sunucu yeniden başlayınca: oyuncuların geri bağlanma payı
const SILENT_LIMIT = 12e3;          // bu kadar süre ses vermeyen bağlantı kopmuş sayılır (nabız 4 sn'de bir)
const ORIGINS = ['https://durmusesad.github.io', 'http://localhost:8765'];

export default {
  async fetch(req, env) {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('poker-masasi ok');
    const o = req.headers.get('Origin');
    if (o && !ORIGINS.includes(o)) return new Response('origin', { status: 403 });
    const stub = env.TABLE.get(env.TABLE.idFromName('tekmasa'));
    return stub.fetch(req);
  },
};

export class PokerTable {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.conns = new Map();         // ws -> oyuncu id (oturmamış izleyiciler de)
    this.names = new Map();         // id -> ad (koltuk seçince kullanılır)
    this.seen = new Map();          // ws -> son mesaj zamanı
    this.game = null;
    this.timer = null;
    this.dirty = false;
    ctx.blockConcurrencyWhile(async () => {
      let s = await ctx.storage.get('s');
      if (s && s.settings.bb < 100) s = null;   // eski (5-100'lük çip) masa: yeni çiplerle sıfırdan
      // Herkesi sıfırlama siteden yapılamaz: wrangler.toml'daki RESET artırılıp deploy edilince bir kez çalışır
      const reset = String(env.RESET ?? '0');
      if (String((await ctx.storage.get('reset')) ?? '0') !== reset) {
        s = null;
        await ctx.storage.delete('s');
        await ctx.storage.put('reset', reset);
      }
      this.game = new Game(s || null);
      if (this.game.s.phase === 'waiting') for (const p of this.game.players) p.ready = false;
      // Sunucu yeniden başladıysa herkes bağlantısız sayılır, geri gelince devam eder
      const now = Date.now();
      for (const p of this.game.players) { p.connected = false; p.offAt = p.offAt || now; }
    });
  }

  async fetch(req) {
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    this.onOpen(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), 400);
  }
  stop() { clearInterval(this.timer); this.timer = null; }

  save() {
    if (this.dirty) return;
    this.dirty = true;
    setTimeout(() => { this.dirty = false; this.ctx.storage.put('s', this.game.s).catch(() => { }); }, 1500);
  }

  online(id) { for (const [ws, i] of this.conns) if (i === id) return true; return false; }

  // Masa sahibi (ayarlar/çıkarma yetkisi): masadaki en eski bağlı oyuncu
  pickHost() {
    const g = this.game, h = g.find(g.s.hostId);
    if (h && h.connected) return;
    const next = g.players.find(p => p.connected);
    g.s.hostId = next ? next.id : null;
  }

  broadcast() {
    this.pickHost();
    for (const [ws, id] of this.conns) { try { ws.send(JSON.stringify({ t: 'state', v: this.game.view(id) })); } catch { } }
    this.save();
  }
  sendTo(id, m) { for (const [ws, i] of this.conns) if (i === id) { try { ws.send(JSON.stringify(m)); } catch { } } }

  onOpen(ws) {
    this.start();
    this.seen.set(ws, Date.now());
    ws.addEventListener('message', e => { try { this.onMsg(ws, e.data); } catch (err) { console.error(err); } });
    const close = () => this.onClose(ws);
    ws.addEventListener('close', close);
    ws.addEventListener('error', close);
  }

  onMsg(ws, raw) {
    this.seen.set(ws, Date.now());
    if (typeof raw !== 'string' || raw.length > 4096) return;
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    const g = this.game;
    if (m.t === 'ping') { ws.send('{"t":"pong"}'); return; }
    if (m.t === 'join') {
      // Masaya izleyici olarak gelir; daha önce oturmuşsa koltuğuna geri döner
      const id = String(m.id || '').slice(0, 64);
      if (!id) return;
      const name = String(m.name || '').trim().slice(0, 16) || 'Oyuncu';
      this.names.set(id, name);
      ws.send(JSON.stringify({ t: 'hello', ver: VERSION }));
      const p = g.find(id);
      if (p) { g.addPlayer(id, name); p.offAt = 0; }
      // Aynı oyuncu başka bağlantıdan geldiyse eskisini kapat
      for (const [w, i] of this.conns) if (i === id && w !== ws) { this.conns.delete(w); try { w.send(JSON.stringify({ t: 'replaced' })); w.close(1000, 'replaced'); } catch { } }
      this.conns.set(ws, id);
      this.broadcast();
      return;
    }
    const id = this.conns.get(ws);
    if (!id) return;
    if (m.t === 'log') { console.log('istemci:', String(m.msg || '').slice(0, 500)); return; }
    let err = null;
    const isHost = id === g.s.hostId;
    switch (m.t) {
      case 'take': {
        if (g.find(id)) { err = 'Zaten oturuyorsun.'; break; }
        const seat = Math.floor(Number(m.seat));
        const p = g.addPlayer(id, this.names.get(id) || 'Oyuncu', seat);
        if (!p) err = 'Bu koltuk dolu.';
        else p.offAt = 0;
        break;
      }
      case 'stand': g.removePlayer(id); break;
      case 'ready': g.setReady(id, m.v); break;
      case 'act': err = g.act(id, m.a, m.amount); break;
      case 'bank': err = g.bank(id, m.op, m.cnt); break;
      case 'market': err = g.market(id, m); break;
      case 'stake': err = g.stake(id, String(m.key || '')); break;
      case 'sit': g.setSitOut(id, !!m.out); break;
      case 'leave': g.removePlayer(id); break;
      case 'chat': err = g.addChat(id, m.text); break;
      case 'settings': if (isHost) g.updateSettings(m.v || {}); break;
      case 'kick': if (isHost) {
        const p = g.s.seats[m.seat];
        if (p && p.id !== id) {
          g.removePlayer(p.id); this.sendTo(p.id, { t: 'kicked' });
          for (const [w, i] of this.conns) if (i === p.id) { this.conns.delete(w); try { w.close(1000, 'kicked'); } catch { } }
        }
      } break;
      default: return;
    }
    if (err) this.sendTo(id, { t: 'err', msg: err });
    this.broadcast();
  }

  // Bağlantısı kopan oyuncu hemen masadan düşer: elin ortasındaysa eli bırakılır,
  // tek rakip kaldıysa pot ona geçer ve el biter.
  onClose(ws) {
    this.seen.delete(ws);
    const id = this.conns.get(ws);
    if (!this.conns.delete(ws) || !id) return;
    if (!this.online(id) && this.game.find(id)) {
      this.game.setConnected(id, false);
      this.game.removePlayer(id);
      this.broadcast();
    }
  }

  tick() {
    const now = Date.now();
    // Sessizce kopan bağlantılar (internet gitti, telefon kilitlendi)
    for (const [ws, t] of this.seen) if (now - t > SILENT_LIMIT) { try { ws.close(1000, 'timeout'); } catch { } this.onClose(ws); }
    const g = this.game;
    let ch = false;
    try { ch = g.tick(now); } catch (e) { console.error('tick', e); }
    for (const p of g.players) {
      if (p.connected || !p.offAt || now - p.offAt <= OFF_LIMIT) continue;
      // Takılı kalmış "kalkıyor" işaretli oyuncu: el oynanmıyorsa doğrudan kaldır
      if (p.leaving) { if (!g.inBetting()) { g.unseat(p); ch = true; } }
      else { g.removePlayer(p.id); ch = true; }
    }
    // Masada kimse kalmadıysa yeni masa (bankadaki fişler ve borçlar durur)
    if (!g.players.length && g.s.handNo) {
      const keep = ['bank', 'props', 'offers', 'offerNo', 'champions', 'season', 'announce'];
      const ng = new Game(); for (const k of keep) if (g.s[k] !== undefined) ng.s[k] = g.s[k];
      this.game = ng; ch = true;
    }
    if (ch) this.broadcast();
    // Kimse bağlı değilse ve masa boşsa zamanlayıcıyı durdur (Durable Object uyuyabilsin)
    if (!this.conns.size && !this.game.players.some(p => p.offAt && now - p.offAt <= OFF_LIMIT)) this.stop();
  }
}
