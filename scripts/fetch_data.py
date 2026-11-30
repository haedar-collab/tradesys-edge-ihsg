"""Tradesys Edge IDX · download OHLCV saham BEI dari Yahoo Finance (yfinance) dan tulis JSON untuk web app.

Dijalankan oleh GitHub Actions (.github/workflows/update.yml). Output di _site/data:
  data/s/<KODE>.json  riwayat penuh: D1 10 tahun + H1 ±730 hari (chart & backtest)
  data/l/<KODE>.json  versi ringan: D1 1.300 bar + H1 1.000 bar (scan)
  data/meta.json      waktu generate, daftar saham, nilai transaksi rata-rata 20 hari, error

Harga: kolom Close yfinance dengan auto_adjust=False = disesuaikan split/reverse split/bonus,
TIDAK disesuaikan dividen. Sengaja: harga tetap sama dengan harga yang bisa ditransaksikan
(fraksi & ARA/ARB valid) dan D1/H1 konsisten. Ex-date dividen tampil sebagai gap turun.
"""
import json, os, sys, time, math, datetime as dt
from pathlib import Path

import pandas as pd
import requests
import yfinance as yf

ROOT = Path(__file__).resolve().parent.parent
OUT = Path(os.environ.get("OUT_DIR", ROOT / "_site" / "data"))
SITE_URL = os.environ.get("SITE_URL", "").rstrip("/")
INDEX = ("IHSG", "^JKSE")
LITE_D, LITE_H = 1300, 1000
CHUNK = 25
WIB = dt.timezone(dt.timedelta(hours=7))


def universe():
    out = []
    for line in (ROOT / "config" / "universe.txt").read_text().splitlines():
        s = line.split("#")[0].strip().upper()
        if s and s.isalnum() and s not in out:
            out.append(s)
    return out


def to_cols(df, kind):
    """DataFrame (Open/High/Low/Close/Volume) → columns with t in unix seconds.
    Daily: t = tanggal 09:00 WIB (02:00 UTC). Hourly: t = awal bar."""
    if df is None or df.empty:
        return None
    df = df[~df.index.duplicated(keep="last")].dropna(subset=["Open", "High", "Low", "Close"])
    df = df[(df["Close"] > 0) & (df["High"] >= df["Low"])]
    if df.empty:
        return None
    if kind == "d":
        idx = pd.to_datetime(df.index)
        if idx.tz is not None:
            idx = idx.tz_convert("Asia/Jakarta").tz_localize(None)
        t = [int(dt.datetime(d.year, d.month, d.day, 2, tzinfo=dt.timezone.utc).timestamp()) for d in idx]
    else:
        idx = pd.to_datetime(df.index)
        if idx.tz is None:
            idx = idx.tz_localize("Asia/Jakarta")
        t = [int(x.timestamp()) for x in idx]
    rnd = lambda s: [round(float(x), 2) for x in s]
    cols = {"t": t, "o": rnd(df["Open"]), "h": rnd(df["High"]), "l": rnd(df["Low"]), "c": rnd(df["Close"]),
            "v": [int(x) if x == x else 0 for x in df["Volume"].fillna(0)]}
    return cols


def download(symbols, **kw):
    """Batch download with one retry per chunk; returns {yahoo_symbol: DataFrame}."""
    res = {}
    for i in range(0, len(symbols), CHUNK):
        part = symbols[i:i + CHUNK]
        for attempt in range(3):
            try:
                df = yf.download(part, group_by="ticker", auto_adjust=False, actions=False,
                                 threads=True, progress=False, **kw)
                for s in part:
                    try:
                        sub = df[s] if isinstance(df.columns, pd.MultiIndex) else df
                        if not sub.dropna(how="all").empty:
                            res[s] = sub
                    except KeyError:
                        pass
                break
            except Exception as e:  # rate limit / network
                print(f"chunk {i} attempt {attempt}: {e}", file=sys.stderr)
                time.sleep(5 * (attempt + 1))
        time.sleep(1.5)
    missing = [s for s in symbols if s not in res]
    for s in missing:  # one by one for whatever the batch missed
        try:
            df = yf.Ticker(s).history(auto_adjust=False, actions=False, **kw)
            if not df.empty:
                res[s] = df
        except Exception as e:
            print(f"{s}: {e}", file=sys.stderr)
        time.sleep(0.8)
    return res


def previous(kind, code):
    """Fallback: last deployed file (so a Yahoo hiccup does not wipe a ticker)."""
    if not SITE_URL:
        return None
    try:
        r = requests.get(f"{SITE_URL}/data/{kind}/{code}.json", timeout=20)
        if r.ok:
            return r.json()
    except Exception:
        pass
    return None


def cut(c, n):
    return {k: v[-n:] for k, v in c.items()} if c else None


def main():
    codes = universe()
    ysyms = [c + ".JK" for c in codes] + [INDEX[1]]
    print(f"{len(codes)} saham + IHSG")
    t0 = time.time()
    daily = download(ysyms, period="10y", interval="1d")
    start = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=729)).strftime("%Y-%m-%d")
    hourly = download(ysyms, start=start, interval="60m")
    print(f"download {time.time() - t0:.0f}s · D1 {len(daily)} · H1 {len(hourly)}")
    gen = int(time.time() * 1000)
    (OUT / "s").mkdir(parents=True, exist_ok=True)
    (OUT / "l").mkdir(parents=True, exist_ok=True)
    meta, errors = [], []
    for code, ys in [(c, c + ".JK") for c in codes] + [INDEX]:
        d = to_cols(daily.get(ys), "d")
        h = to_cols(hourly.get(ys), "h") if code != "IHSG" else None
        src = "yahoo"
        if not d or len(d["t"]) < 260 or (code != "IHSG" and not h):
            old = previous("s", code)
            if old and old.get("d"):
                d = d if d and len(d["t"]) >= 260 else old["d"]
                h = h or old.get("h")
                src = "cache"
                errors.append(f"{code}: data Yahoo tidak lengkap, memakai data deploy sebelumnya")
            elif not d or len(d["t"]) < 260:
                errors.append(f"{code}: tidak ada data / riwayat < 260 hari")
                continue
        full = {"s": code, "g": gen, "src": src, "d": d}
        lite = {"s": code, "g": gen, "src": src, "d": cut(d, LITE_D)}
        if h:
            full["h"], lite["h"] = h, cut(h, LITE_H)
        (OUT / "s" / f"{code}.json").write_text(json.dumps(full, separators=(",", ":")))
        (OUT / "l" / f"{code}.json").write_text(json.dumps(lite, separators=(",", ":")))
        c, v = d["c"][-20:], d["v"][-20:]
        val20 = sum(a * b for a, b in zip(c, v)) / max(1, len(c))
        meta.append({"s": code, "c": d["c"][-1], "pc": d["c"][-2] if len(d["c"]) > 1 else None,
                     "td": d["t"][-1], "th": h["t"][-1] if h else None, "val20": round(val20),
                     "nd": len(d["t"]), "nh": len(h["t"]) if h else 0, "src": src})
    (OUT / "meta.json").write_text(json.dumps({"gen": gen, "source": "Yahoo Finance via yfinance (split-adjusted, tidak dividend-adjusted)",
                                               "tickers": meta, "errors": errors}, separators=(",", ":")))
    print(f"{len(meta)} file · {len(errors)} catatan")
    for e in errors[:30]:
        print("  ", e)
    fundamentals(codes)
    if len([m for m in meta if m["s"] != "IHSG"]) < max(5, len(codes) // 3) or not any(m["s"] == "IHSG" for m in meta):
        print("::error::Terlalu banyak saham gagal diunduh — deploy dibatalkan")
        sys.exit(1)


def fundamentals(codes):
    """data/fundamentals.json: sector, valuation, quality and free float per stock (Yahoo Finance .info).
    Refreshed at most once a week (the previous deployed file is reused otherwise); failures never block the deploy."""
    path = OUT / "fundamentals.json"
    old = None
    if SITE_URL:
        try:
            r = requests.get(f"{SITE_URL}/data/fundamentals.json", timeout=20)
            old = r.json() if r.ok else None
        except Exception:
            old = None
    now = int(time.time() * 1000)
    have = (old or {}).get("data", {})
    fresh = old and now - old.get("gen", 0) < 7 * 864e5 and all(c in have for c in codes)
    if fresh and os.environ.get("FORCE_FUND") != "1":
        path.write_text(json.dumps(old, separators=(",", ":")))
        print(f"fundamentals: reuse ({len(have)} saham)")
        return
    num = lambda v: float(v) if isinstance(v, (int, float)) and math.isfinite(v) else None
    out, t0 = dict(have), time.time()
    for c in codes:
        if time.time() - t0 > 600:   # hard budget: 10 minutes, the rest keeps last week's values
            break
        try:
            i = yf.Ticker(c + ".JK").info or {}
            fl, so = num(i.get("floatShares")), num(i.get("sharesOutstanding"))
            out[c] = {"name": i.get("longName") or i.get("shortName"), "sector": i.get("sector"), "industry": i.get("industry"),
                      "pe": num(i.get("trailingPE")), "pb": num(i.get("priceToBook")), "roe": num(i.get("returnOnEquity")),
                      "der": num(i.get("debtToEquity")), "bvps": num(i.get("bookValue")), "eps": num(i.get("trailingEps")),
                      "floatPct": round(100 * fl / so, 1) if fl and so else None, "mcap": num(i.get("marketCap"))}
        except Exception as e:
            print(f"fundamentals {c}: {e}", file=sys.stderr)
        time.sleep(0.4)
    path.write_text(json.dumps({"gen": now, "source": "Yahoo Finance .info (sector = Yahoo classification; may lag one quarter)", "data": out}, separators=(",", ":")))
    print(f"fundamentals: {len(out)} saham diperbarui ({time.time() - t0:.0f}s)")


if __name__ == "__main__":
    main()
