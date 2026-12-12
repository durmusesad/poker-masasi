# Poker Masası

Arkadaşlarla tarayıcıdan, kayıt olmadan Texas Hold'em (sanal fiş, gerçek para yok).

**Oyna:** https://durmusesad.github.io/poker-masasi/

## Nasıl çalışır
- Biri "Yeni masa aç" der, davet linkini paylaşır; diğerleri linke girip katılır (en fazla 9 kişi).
- Tek masa, oyun Cloudflare Worker + Durable Object üzerinde çalışır (`server/`); sayfa GitHub Pages’te, oyuncular WebSocket ile bağlanır. Sunucu güncellemesi: `cd server && npx wrangler deploy`.
  Her oyuncuya sadece kendi kartları gönderilir.
- Masa sahibinin sekmesi kapanırsa oyun durur; aynı tarayıcıdan "Önceki masanı geri aç" ile kaldığı yerden devam edilir.

- Banka: kalkan ya da sayfayı yenileyen oyuncunun fişi sunucuda durur. Fiş yetmeyince bankadan çip katlarıyla kredi çekilir, borç herkese açık yazılır.

## Dosyalar
- `js/engine.js` — oyun kuralları (kör, bahis turları, yan potlar, el değerlendirme)
- `js/app.js` — bağlantı ve arayüz
