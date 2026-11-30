"""Synthetic BEI-like data in the exact layout of scripts/fetch_data.py (for offline tests only)."""
import json, math, random, datetime as dt, sys
from pathlib import Path
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "test/data"); (OUT/"l").mkdir(parents=True, exist_ok=True)
random.seed(7)
end = dt.date(2026, 11, 27)
days = []; d = end
while len(days) < 1300:
    if d.weekday() < 5: days.append(d)
    d -= dt.timedelta(days=1)
days.reverse()
def tick(p): return 1 if p < 200 else 2 if p < 500 else 5 if p < 2000 else 10 if p < 5000 else 25
def rt(p): t = tick(p); return max(1, round(p / t) * t)
SECT = ["Financials", "Energy", "Basic Materials", "Consumer Non-Cyclicals", "Infrastructures", "Technology", "Property & Real Estate", "Healthcare"]
codes = ["BBRI","BBCA","BMRI","BBNI","TLKM","ASII","ANTM","ADRO","PTBA","ITMG","MDKA","INCO","UNVR","ICBP","INDF","CPIN","JPFA","EXCL","ISAT","GOTO","BUKA","EMTK","BSDE","CTRA","PWON","KLBF","MIKA","HEAL","AKRA","MEDC","PGAS","BRIS","ARTO","AMRT","ERAA","MAPI","SMGR","INTP","TPIA","BRPT"]
ihsg = []; p = 6000.0; drift_seq = []
for k in range(len(days)):
    reg = math.sin(k / 160.0) * 0.0009 + 0.0002
    drift_seq.append(reg); r = reg + random.gauss(0, 0.009); o = p * (1 + random.gauss(0, 0.002)); c = p * (1 + r)
    h = max(o, c) * (1 + abs(random.gauss(0, 0.004))); l = min(o, c) * (1 - abs(random.gauss(0, 0.004)))
    ihsg.append((o, h, l, c, int(random.uniform(15e9, 25e9)))); p = c
def ts(day, hour=2): return int(dt.datetime(day.year, day.month, day.day, hour, tzinfo=dt.timezone.utc).timestamp())
def cols(rows, tlist): return {"t": tlist, "o": [round(r[0], 2) for r in rows], "h": [round(r[1], 2) for r in rows], "l": [round(r[2], 2) for r in rows], "c": [round(r[3], 2) for r in rows], "v": [r[4] for r in rows]}
meta = []; fund = {}
gen = int(dt.datetime(2026, 11, 27, 10, 0, tzinfo=dt.timezone.utc).timestamp() * 1000)
for ci, code in enumerate(codes):
    beta = random.uniform(0.6, 1.4); alpha = random.uniform(-0.0006, 0.0009); p = random.choice([150, 450, 1200, 3500, 8000]) * random.uniform(0.8, 1.2)
    vol = random.uniform(0.012, 0.03); base_v = random.uniform(2e6, 2e8) / max(1, p / 1000)
    rows = []; hours = []; ht = []
    for k, day in enumerate(days):
        ir = ihsg[k][3] / (ihsg[k - 1][3] if k else ihsg[k][3]) - 1
        r = alpha + beta * ir + random.gauss(0, vol)
        if k == len(days) - 60 and ci % 5 == 0: alpha += 0.002   # a few late leaders
        r = max(min(r, 0.24), -0.069)
        o = rt(p * (1 + random.gauss(0, 0.004))); c = rt(p * (1 + r)); h = rt(max(o, c) * (1 + abs(random.gauss(0, vol / 3)))); l = rt(min(o, c) * (1 - abs(random.gauss(0, vol / 3))))
        h = max(h, o, c); l = min(l, o, c); v = int(base_v * random.uniform(0.5, 1.8) * (1 + 3 * abs(r)))
        rows.append((o, h, l, c, v))
        if k >= len(days) - 300:
            px = o
            for hh in [2, 3, 4, 6, 7, 8]:
                c2 = rt(px + (c - o) / 6 + random.gauss(0, p * vol / 4)); hi = max(px, c2) * (1 + abs(random.gauss(0, vol / 8))); lo = min(px, c2) * (1 - abs(random.gauss(0, vol / 8)))
                hours.append((px, hi, lo, c2, v // 6)); ht.append(int(dt.datetime(day.year, day.month, day.day, hh, tzinfo=dt.timezone.utc).timestamp())); px = c2
        p = c
    j = {"s": code, "g": gen, "src": "synthetic", "d": cols(rows, [ts(d) for d in days]), "h": cols(hours, ht)}
    (OUT / "l" / f"{code}.json").write_text(json.dumps(j, separators=(",", ":")))
    val20 = sum(r[3] * r[4] for r in rows[-20:]) / 20
    meta.append({"s": code, "c": rows[-1][3], "pc": rows[-2][3], "td": ts(days[-1]), "th": ht[-1], "val20": round(val20), "nd": len(rows), "nh": len(hours), "src": "synthetic"})
    fund[code] = {"name": code + " Tbk", "sector": SECT[ci % len(SECT)], "pe": round(random.uniform(5, 30), 1), "pb": round(random.uniform(0.6, 5), 2), "roe": round(random.uniform(-0.05, 0.25), 3), "der": round(random.uniform(10, 250)), "bvps": round(random.uniform(-10, 3000)) if code == "BUKA" else round(random.uniform(100, 3000)), "eps": 10, "floatPct": round(random.uniform(5, 60), 1), "mcap": int(random.uniform(1e12, 9e14))}
(OUT / "l" / "IHSG.json").write_text(json.dumps({"s": "IHSG", "g": gen, "src": "synthetic", "d": cols(ihsg, [ts(d) for d in days])}, separators=(",", ":")))
meta.append({"s": "IHSG", "c": ihsg[-1][3], "pc": ihsg[-2][3], "td": ts(days[-1]), "th": None, "val20": 0, "nd": len(ihsg), "nh": 0, "src": "synthetic"})
(OUT / "meta.json").write_text(json.dumps({"gen": gen, "source": "SYNTHETIC TEST DATA", "tickers": meta, "errors": []}))
(OUT / "fundamentals.json").write_text(json.dumps({"gen": gen, "source": "synthetic", "data": fund}))
print("ok", len(codes))
