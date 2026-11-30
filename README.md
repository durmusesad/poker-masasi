# Poker Masası

Arkadaşlarla tarayıcıdan, kayıt olmadan Texas Hold'em (sanal fiş, gerçek para yok).

**Oyna:** https://durmusesad.github.io/poker-masasi/

## Nasıl çalışır
- Biri "Yeni masa aç" der, davet linkini paylaşır; diğerleri linke girip katılır (en fazla 9 kişi).
- Sunucu yok: masayı açanın tarayıcısı krupiyedir, oyuncular ona WebRTC ([PeerJS](https://peerjs.com)) ile bağlanır.
  Her oyuncuya sadece kendi kartları gönderilir.
- Masa sahibinin sekmesi kapanırsa oyun durur; aynı tarayıcıdan "Önceki masanı geri aç" ile kaldığı yerden devam edilir.

## Dosyalar
- `js/engine.js` — oyun kuralları (kör, bahis turları, yan potlar, el değerlendirme)
- `js/app.js` — bağlantı ve arayüz
