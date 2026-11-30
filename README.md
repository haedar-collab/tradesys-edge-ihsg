# Tradesys Edge IDX · Web App Gratis

**Live:** https://haedar-collab.github.io/tradesys-edge-ihsg/

Versi saham BEI dari **Tradesys Edge Crypto**: regime IHSG + relative strength vs IHSG + rotasi sektor + zona SMC, **long only**, swing (Weekly bias → Daily plan → 1H trigger). Tab, jurnal, review, edge check, backtest, dan alert sama dengan versi crypto; mesinnya disesuaikan dengan mikrostruktur BEI.

> Hanya **sinyal dan alert**. Tidak ada koneksi ke broker dan tidak pernah memasang order. Bukan nasihat keuangan.

## Arsitektur (gratis, tanpa server)

```
GitHub Actions (terjadwal, hari bursa)                      GitHub Pages
 ├─ scripts/fetch_data.py   Yahoo Finance → JSON  ───────▶   data/l/*.json, data/s/*.json, data/meta.json
 │                           + fundamentals (mingguan) ──▶   data/fundamentals.json (sektor, PER, PBV, ROE, DER, free float)
 ├─ scripts/scan.mjs        engine.js (sama dengan web) ─▶   data/signals.json + Telegram (TG_TOKEN, TG_CHAT)
 └─ deploy Pages  ───────────────────────────────────────▶   index.html + engine.js + dataio.js
                                                             Browser: scan, chart, backtest, risiko, jurnal (localStorage)
```

Jadwal data (WIB): tiap jam 09:20–15:20, lalu 16:40 dan 18:30. Data Yahoo untuk BEI tertunda ±15 menit dan cron GitHub bisa telat 5–30 menit, jadi cocok untuk **swing**, bukan scalping. Halaman memindai saat dibuka dan setiap kali file data baru terbit (dicek tiap 5 menit).

## Cara pasang

1. Buat repo **publik** baru, mis. `tradesys-edge-ihsg`, lalu upload semua file (termasuk folder `.github`, `config`, `scripts`).
2. **Settings → Pages → Source: GitHub Actions**.
3. **Actions → Update BEI data & deploy → Run workflow** (run pertama ±10–15 menit: OHLCV + fundamental ±156 saham).
4. Buka `https://<user>.github.io/tradesys-edge-ihsg/`. Di HP: menu browser → *Add to Home screen*.
5. Telegram 24 jam (opsional): **Settings → Secrets and variables → Actions** → `TG_TOKEN` (dari @BotFather) dan `TG_CHAT`.
6. Setelah mengubah parameter/universe di aplikasi: **Settings → Telegram alerts (GitHub) → Download config.json**, upload ke `config/config.json` agar scan GitHub memakai parameter yang sama.

Universe ada di `config/universe.txt` (default 156 saham likuid, nilai transaksi rata-rata ≥ Rp5 M per 30 Nov 2026).

## Tab

| Tab | Isi |
|---|---|
| **Today** | Keputusan hari ini (trade / tidak), action items, regime, exposure, P/L bulan ini |
| **Market** | Regime IHSG (Daily) + breadth, **rotasi sektor (kuadran Leading/Improving/Weakening/Lagging)**, RS leaders vs IHSG, **Early watch** (pra-breakout), kalender makro AS, tabel RS lengkap (free float, sektor, flow proxy, dekat ARA) |
| **Analysis** | Trade plan per saham: Monthly → Weekly → Daily → 1H, chart, price action, technical analysis, zone quality, **kotak BEI** (fraksi, ARA/ARB hari ini & besok, lot, liquidity cap, sektor, flow proxy, fundamental), backtest |
| **Watchlist / Signals** | Sinyal aktif: entry, SL, TP1–TP3 (kelipatan fraksi), **ukuran dalam lot**, checklist, backtest |
| **Positions & Risk** | Posisi terbuka, exposure vs batas regime, korelasi, event risk |
| **Journal & Review** | Jurnal R, win rate, edge check live vs backtest, review mingguan/bulanan, export CSV |
| **Entry guide / Settings** | Aturan eksekusi; parameter strategi, **aturan pasar BEI**, modul IDX, trading plan, notifikasi, backup |

## Yang diadaptasi dari versi crypto

| Crypto | IDX |
|---|---|
| Regime BTC Daily | Regime **IHSG** Daily (kapitulasi −7%/5 hari, range ±3% dari EMA50) + breadth (% saham > EMA50) |
| RS vs BTC 7/30/90 hari | RS vs IHSG **5/20/60 hari bursa** |
| Daily bias · 4H plan · 1H trigger · 15m kandidat | **Weekly bias · Daily plan · 1H trigger** · Monthly konteks (15m tidak tersedia) |
| Volume 24h USDT, float CoinGecko | Nilai transaksi rata-rata 20 hari (Rp), free float dari Yahoo |
| Ukuran posisi USDT | **Lot** (dibulatkan ke bawah), dibatasi % nilai transaksi 20 hari |
| ETH/BTC, BTC dominance | Breadth, advancers/decliners |
| — | **Rotasi sektor**, **flow proxy** (akumulasi/distribusi), **gate fundamental**, **ARA/ARB** |

### Aturan BEI yang dimodelkan (semua bisa diubah di Settings, tidak di-hardcode)
- Lot 100 lembar; fraksi harga <200→1, <500→2, <2.000→5, <5.000→10, ≥5.000→25. Entry dibulatkan ke fraksi terdekat; stop dan TP dibulatkan **ke bawah**.
- ARA/ARB berversi tanggal (ARB asimetris 7% sejak 19 Okt 2026, Rp1 untuk Rp11–14 sejak 20 Okt 2026, simetris mulai 1 Jan 2027 — **verifikasi** dengan SK BEI terbaru).
  - Saham ditutup di ARA → tidak ada sinyal (antrean tidak realistis). Ditutup di ARB → BUY ditahan.
  - Peringatan bila stop di bawah ARB besok, TP1 di atas ARA besok, atau harga ≤3% dari ARA.
  - Backtest: entry dilewati bila bar entry terkunci ARA; bar terkunci ARB tidak bisa dijual; gap di bawah stop terisi di harga open.
- Fee beli 0,15%, jual 0,25% (termasuk PPh final 0,1%), slippage 0,1%/sisi; TP1 harus ≥ 3× biaya bolak-balik.
- Daftar FCA/suspensi (dikecualikan) dan UMA/notasi (ukuran ×0,5) diisi manual di Settings. Saham tanpa transaksi 5 sesi diberi status stale.
- Masa berlaku sinyal dalam **hari bursa** (akhir pekan dan libur di Settings dilewati). Settlement T+2 tidak dimodelkan per hari.

## Batasan yang perlu diketahui

- **Belum ada edge yang terbukti.** Sinyal mewarisi aturan versi crypto; bobot Early watch dan flow proxy masih hipotesis. Jalankan backtest gabungan, lalu paper trade dengan jurnal sebelum modal sungguhan. Backtest hanya informasi, tidak pernah menjadi syarat sinyal.
- **Flow proxy bukan broker summary/foreign flow** (tidak tersedia gratis). Ia membaca akumulasi dari harga dan nilai transaksi (CMF, up/down value, OBV) — bukti lemah.
- **Sektor = klasifikasi Yahoo**, bukan IDX-IC resmi. Fundamental bisa tertinggal satu kuartal.
- Yahoo Finance tidak resmi: bisa tertunda, kena rate limit, atau kosong (data deploy sebelumnya dipakai). Harga disesuaikan split, **tidak** disesuaikan dividen (agar fraksi & ARA/ARB valid); ex-date tampak sebagai gap turun.
- Survivorship bias: universe = saham yang likuid hari ini.
- Jurnal tersimpan di `localStorage` browser; pakai Backup/Restore untuk pindah perangkat. Scan GitHub tidak bisa membaca jurnal browser.

## Struktur

```
index.html            UI (dibangun dari Tradesys Edge Crypto oleh build/port.py)
engine.js             mesin analisis (dipakai browser dan scripts/scan.mjs)
dataio.js             provider data statis → format kline
scripts/fetch_data.py unduh data Yahoo + fundamental
scripts/scan.mjs      scan server + Telegram
config/universe.txt   daftar saham · config/config.json  parameter untuk scan GitHub
build/                port.py, runtime.js, i18n_idx.json (regenerasi UI: python3 build/port.py <crypto index.html> index.html)
test/                 data sintetis + smoke test Node/Playwright
```

*Bukan nasihat keuangan.*
