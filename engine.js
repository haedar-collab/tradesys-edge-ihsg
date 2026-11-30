/* Tradesys Edge IDX engine — port of Tradesys Edge Crypto to the Indonesia Stock Exchange (BEI), long only.
   Shared by the web app (index.html) and the GitHub Actions runner (scripts/scan.mjs).
   Pure computation; data comes from a provider {klines(sym, interval, limit), tickers(), fundamentals()}.
   Timeframes: Monthly context · Weekly bias · Daily execution (SMC zones, playbooks) · 1H trigger.
   Benchmark: IHSG (^JKSE). BEI microstructure (lot, tick, ARA/ARB, fees, liquidity) comes from params, never hard-coded. */
(function (root) {
"use strict";

const BENCH = "IHSG";
const DAY = 864e5;
const DEFAULTS = {
  modal: 100000000, risk: 1, top: 0, minValB: 5, pageTop: 0, minPrice: 50,
  emaFast: 20, emaMid: 50, emaSlow: 200,
  adxTrend: 25, adxRange: 20, rsiCap: 30, capDrop: 7, capVolMult: 2, rangeBand: 3,
  compPct: 10, confirmBars: 2,
  rsD1: 5, rsD2: 20, rsD3: 60, rsW30: 0.5, rsW7: 0.3, rsW90: 0.2, rsTopPct: 20, minFloat: 7.5,
  boVolMult: 1.5, minRR: 1.5, atrMin: 1, atrMax: 3, validBars: 3, emergVolMult: 2,
  corrMax: 0.8, ddLimit: 10, ddRecover: 5,
  smcStopAtr: 0.5, smcBuyOnly: 1, smcHtfBull: 1, btMinPF: 1, btMinTrades: 15, btMinSample: 100,
  minListingDays: 120, exclude: "", uma: "", scanMode: "all", watchlist: "",
  eventSizeMult: 0.5, eventHoursBefore: 24, eventHoursAfter: 2,
  // IDX modules
  sectorOn: 1, fundFilter: 1, flowOn: 1, araWarnPct: 3, umaSizeMult: 0.5,
  // BEI market rules (verify periodically; editable in Settings)
  lot: 100, feeBuy: 0.15, feeSell: 0.25, slip: 0.1, liqCap: 5,
  ticks: [{ lt: 200, tick: 1 }, { lt: 500, tick: 2 }, { lt: 2000, tick: 5 }, { lt: 5000, tick: 10 }, { lt: null, tick: 25 }],
  arRules: [
    { from: "2027-01-01", src: "Symmetric from 1 Jan 2027 (IDX announcement, Sep 2026) — verify", bands: [{ max: 10, ara: { abs: 1 }, arb: { abs: 1 } }, { max: 200, ara: 35, arb: 35 }, { max: 5000, ara: 25, arb: 25 }, { max: null, ara: 20, arb: 20 }] },
    { from: "2026-10-20", src: "Kep-00157/BEI/10-2026 + Rp11–14 adjustment (ARB Rp1)", bands: [{ max: 10, ara: { abs: 1 }, arb: { abs: 1 } }, { max: 14, ara: 35, arb: { abs: 1 } }, { max: 200, ara: 35, arb: 7 }, { max: 5000, ara: 25, arb: 7 }, { max: null, ara: 20, arb: 7 }] },
    { from: "2026-10-19", src: "Kep-00157/BEI/10-2026: asymmetric ARB 7%", bands: [{ max: 10, ara: { abs: 1 }, arb: { abs: 1 } }, { max: 200, ara: 35, arb: 7 }, { max: 5000, ara: 25, arb: 7 }, { max: null, ara: 20, arb: 7 }] },
    { from: "2026-09-28", src: "Minimum price Rp1, asymmetric ARB 15%", bands: [{ max: 10, ara: { abs: 1 }, arb: { abs: 1 } }, { max: 200, ara: 35, arb: 15 }, { max: 5000, ara: 25, arb: 15 }, { max: null, ara: 20, arb: 15 }] },
    { from: "2000-01-01", src: "Assumed ARB 15% for older periods (not verified per date)", bands: [{ max: 200, ara: 35, arb: 15 }, { max: 5000, ara: 25, arb: 15 }, { max: null, ara: 20, arb: 15 }] }],
  holidays: "2026-12-24,2026-12-25,2026-12-31,2027-01-01"
};

/* ---------- BEI microstructure ---------- */
function tickOf(p, P) { for (const r of (P && P.ticks) || DEFAULTS.ticks) { if (r.lt == null || p < r.lt) return r.tick; } return 1; }
function floorTick(p, P) { if (!isFinite(p)) return p; const tk = tickOf(p, P); return Math.max(1, Math.floor(p / tk + 1e-9) * tk); }
function ceilTick(p, P) { if (!isFinite(p)) return p; const tk = tickOf(p, P); return Math.ceil(p / tk - 1e-9) * tk; }
function roundTick(p, P) { if (!isFinite(p)) return p; const tk = tickOf(p, P); return Math.max(1, Math.round(p / tk) * tk); }
const ymd = ms => new Date(ms + 7 * 36e5).toISOString().slice(0, 10);
function arRule(ms, P) { const d = ymd(ms); let best = null; for (const r of (P && P.arRules) || DEFAULTS.arRules) if (r.from <= d && (!best || r.from > best.from)) best = r; return best; }
/* auto-rejection limits for the session that follows prevClose (ms = a time on that session's date) */
function limits(prevClose, ms, P) {
  const r = arRule(ms, P); if (!r || !(prevClose > 0)) return { ara: Infinity, arb: 0, src: "" };
  const b = r.bands.find(x => x.max == null || prevClose <= x.max) || r.bands[r.bands.length - 1];
  const d = v => typeof v === "object" ? v.abs : prevClose * v / 100;
  return { ara: floorTick(prevClose + d(b.ara), P), arb: Math.max(1, ceilTick(prevClose - d(b.arb), P)), araPct: typeof b.ara === "object" ? null : b.ara, arbPct: typeof b.arb === "object" ? null : b.arb, src: r.src, from: r.from };
}
const isHoliday = (ms, P) => String((P && P.holidays) || "").split(/[\s,]+/).includes(ymd(ms));
const isTradingDay = (ms, P) => { const wd = new Date(ms + 7 * 36e5).getUTCDay(); return wd !== 0 && wd !== 6 && !isHoliday(ms, P); };
/* ms + n BEI trading days (weekends and listed holidays skipped) */
function addTradingDays(ms, n, P) { let t = ms, k = 0; while (k < n) { t += DAY; if (isTradingDay(t, P)) k++; } return t; }
const roundTrip = P => ((+P.feeBuy || 0) + (+P.feeSell || 0) + 2 * (+P.slip || 0)) / 100;
const codeOf = s => String(s || "").toUpperCase().replace(/\.JK$/, "");
/* BEI facts for a price on the last daily bar: today's limits (from yesterday's close), tomorrow's limits (from today's close) */
function beiFacts(p, P) {
  const i = p.n - 1; if (i < 1) return null;
  const c = p.c[i], prev = p.c[i - 1], today = limits(prev, p.t[i], P), next = limits(c, addTradingDays(p.t[i], 1, P), P);
  const lockedUp = c >= today.ara;
  const lockedDown = c <= today.arb;
  const toAra = isFinite(today.ara) ? (today.ara / c - 1) * 100 : null, toArb = (c / today.arb - 1) * 100;
  return { tick: tickOf(c, P), prev, chg: (c / prev - 1) * 100, ara: today.ara, arb: today.arb, araPct: today.araPct, arbPct: today.arbPct, nextAra: next.ara, nextArb: next.arb, lockedUp, lockedDown,
    nearAra: !lockedUp && toAra != null && toAra <= (P.araWarnPct || 3), nearArb: !lockedDown && toArb <= (P.araWarnPct || 3), toAra, toArb, rule: today.src };
}

const REGIME = {
  Uptrend:    { playbooks: ["trend"],    mult: 1.0,  cap: 1.00, maxPos: 5, risk: "1–2%",           label: "Trend-following pullback" },
  Sideways:   { playbooks: ["meanrev"],  mult: 0.75, cap: 0.50, maxPos: 3, risk: "1%",             label: "Mean reversion" },
  Kompresi:   { playbooks: ["breakout"], mult: 0.75, cap: 0.40, maxPos: 3, risk: "1%",             label: "Breakout + retest" },
  Kapitulasi: { playbooks: ["panic"],    mult: 0.5,  cap: 0.50, maxPos: 2, risk: "1% per tranche", label: "Scaled capitulation entries" },
  Downtrend:  { playbooks: ["trend"],    mult: 0.5,  cap: 0.20, maxPos: 2, risk: "0.5–1%",         label: "Defensive · RS exceptions only" }
};
const PB_NAME = { trend: "Trend pullback", meanrev: "Mean reversion", breakout: "Breakout", panic: "Capitulation reversal", smc: "SMC" };
// Regime keys stay as stored in the database; these are the display names.
const REG_LABEL = { Uptrend: "Uptrend", Sideways: "Range", Kompresi: "Compression", Downtrend: "Downtrend", Kapitulasi: "Capitulation" };
const regName = k => REG_LABEL[k] || k;
const OPEN_STATUSES = ["baru", "diambil"];
const isStockToken = () => false; // stocks-only filter, kept for API compatibility

/* ---------- indicators ---------- */
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
function ema(a, p) { const k = 2 / (p + 1), o = []; let prev = null; for (let i = 0; i < a.length; i++) { if (i < p - 1) { o.push(null); continue; } if (prev === null) { let s = 0; for (let j = i - p + 1; j <= i; j++) s += a[j]; prev = s / p; } else prev = a[i] * k + prev * (1 - k); o.push(prev); } return o; }
function sma(a, p) { const o = []; let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= p) s -= a[i - p]; o.push(i < p - 1 ? null : s / p); } return o; }
function wilder(a, p) { const o = []; let prev = null, buf = []; for (let i = 0; i < a.length; i++) { const v = a[i]; if (v == null) { o.push(null); continue; } if (prev === null) { buf.push(v); if (buf.length < p) { o.push(null); continue; } prev = avg(buf); } else prev = (prev * (p - 1) + v) / p; o.push(prev); } return o; }
function rsi(c, p = 14) { const g = [null], l = [null]; for (let i = 1; i < c.length; i++) { const d = c[i] - c[i - 1]; g.push(Math.max(d, 0)); l.push(Math.max(-d, 0)); } const ag = wilder(g, p), al = wilder(l, p); return c.map((_, i) => ag[i] == null ? null : (al[i] === 0 ? 100 : 100 - 100 / (1 + ag[i] / al[i]))); }
function trueRange(h, l, c) { return h.map((_, i) => i === 0 ? h[0] - l[0] : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]))); }
const atr = (h, l, c, p = 14) => wilder(trueRange(h, l, c), p);
function adx(h, l, c, p = 14) {
  const pdm = [null], mdm = [null];
  for (let i = 1; i < h.length; i++) { const up = h[i] - h[i - 1], dn = l[i - 1] - l[i]; pdm.push(up > dn && up > 0 ? up : 0); mdm.push(dn > up && dn > 0 ? dn : 0); }
  const tr = trueRange(h, l, c); tr[0] = null;
  const str = wilder(tr, p), sp = wilder(pdm, p), sm = wilder(mdm, p);
  const dx = c.map((_, i) => { if (!str[i]) return null; const pdi = 100 * sp[i] / str[i], mdi = 100 * sm[i] / str[i]; return pdi + mdi === 0 ? 0 : 100 * Math.abs(pdi - mdi) / (pdi + mdi); });
  return wilder(dx, p);
}
function bbands(c, p = 20, m = 2) { const mid = sma(c, p); return c.map((_, i) => { if (mid[i] == null) return null; let s = 0; for (let j = i - p + 1; j <= i; j++) s += (c[j] - mid[i]) ** 2; const sd = Math.sqrt(s / p); return { mid: mid[i], up: mid[i] + m * sd, lo: mid[i] - m * sd, width: (2 * m * sd) / mid[i] }; }); }
function obv(c, v) { const o = [0]; for (let i = 1; i < c.length; i++) o.push(o[i - 1] + (c[i] > c[i - 1] ? v[i] : c[i] < c[i - 1] ? -v[i] : 0)); return o; }
function pivotsAll(h, l, k = 3) { const hi = [], lo = []; for (let i = k; i < h.length - k; i++) { let isH = true, isL = true; for (let j = i - k; j <= i + k; j++) { if (j === i) continue; if (h[j] >= h[i]) isH = false; if (l[j] <= l[i]) isL = false; } if (isH) hi.push(i); if (isL) lo.push(i); } return { hi, lo }; }
function pctRank(arr, i, win) { if (arr[i] == null) return null; let n = 0, le = 0; for (let j = Math.max(0, i - win + 1); j <= i; j++) { if (arr[j] == null) continue; n++; if (arr[j] <= arr[i]) le++; } return n ? 100 * le / n : null; }
function corr(a, b) { const n = Math.min(a.length, b.length); if (n < 10) return 0; const x = a.slice(-n), y = b.slice(-n), mx = avg(x), my = avg(y); let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; } return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0; }

/* ---------- series & preparation ---------- */
function series(kl, now = Date.now()) {
  const rows = kl.filter(r => Number(r[6]) < now);
  return { t: rows.map(r => Number(r[0])), ct: rows.map(r => Number(r[6])), o: rows.map(r => +r[1]), h: rows.map(r => +r[2]), l: rows.map(r => +r[3]), c: rows.map(r => +r[4]), v: rows.map(r => +r[7]) };
}
function prepare(d, P) {
  const bb = bbands(d.c), at = atr(d.h, d.l, d.c);
  return Object.assign({}, d, {
    n: d.c.length, e20: ema(d.c, P.emaFast), e50: ema(d.c, P.emaMid), e200: ema(d.c, P.emaSlow),
    rsi: rsi(d.c), atr: at, adx: adx(d.h, d.l, d.c), bb, bbw: bb.map(x => x ? x.width : null),
    atrp: at.map((x, i) => x == null ? null : x / d.c[i]), obv: obv(d.c, d.v), vsma: sma(d.v, 20), piv: pivotsAll(d.h, d.l, 3)
  });
}
function pivUpTo(p, i, k = 3) { return { hi: p.piv.hi.filter(x => x <= i - k), lo: p.piv.lo.filter(x => x <= i - k) }; }
function structureAt(p, i) { const pv = pivUpTo(p, i); if (pv.hi.length < 2 || pv.lo.length < 2) return "n/a"; const [h1, h2] = pv.hi.slice(-2).map(x => p.h[x]), [l1, l2] = pv.lo.slice(-2).map(x => p.l[x]); if (h2 > h1 && l2 > l1) return "HH-HL"; if (h2 < h1 && l2 < l1) return "LH-LL"; return "Mixed"; }
const vAvg = (p, i, n = 20) => avg(p.v.slice(Math.max(0, i - n), i));

/* ---------- regime ---------- */
function regimeRaw(p, i, P) {
  if (i < Math.max(P.emaSlow, 30) || p.e200[i] == null || p.adx[i] == null) return null;
  const c = p.c[i], v20 = vAvg(p, i), hi5 = Math.max(...p.c.slice(i - 5, i)), maxV5 = Math.max(...p.v.slice(i - 4, i + 1));
  const drop = c / hi5 - 1, st = structureAt(p, i), bbP = pctRank(p.bbw, i, 180), atP = pctRank(p.atrp, i, 180);
  const facts = { c, e20: p.e20[i], e50: p.e50[i], e200: p.e200[i], adx: p.adx[i], rsi: p.rsi[i], atrp: p.atrp[i], bbP, atP, st, drop, volX: v20 > 0 ? maxV5 / v20 : null };
  const f1 = x => x.toFixed(1);
  if (drop <= -P.capDrop / 100 && p.rsi[i] < P.rsiCap && (v20 > 0 ? maxV5 >= P.capVolMult * v20 : true)) return { reg: "Kapitulasi", why: `Down ${f1(drop * 100)}% in 5 days, RSI ${f1(p.rsi[i])}${v20 > 0 ? `, volume ${f1(maxV5 / v20)}× the 20-day average` : ""}.`, facts };
  if (c < p.e200[i] && p.e50[i] < p.e200[i] && st === "LH-LL") return { reg: "Downtrend", why: "Close below the 200 EMA, 50 EMA below the 200 EMA, LH–LL structure.", facts };
  if (bbP != null && atP != null && bbP <= P.compPct && atP <= P.compPct) return { reg: "Kompresi", why: `Bollinger Band width at the ${bbP.toFixed(0)}th and ATR% at the ${atP.toFixed(0)}th percentile of 180 days.`, facts };
  if (c > p.e200[i] && p.e50[i] > p.e200[i] && p.adx[i] > P.adxTrend && st === "HH-HL") return { reg: "Uptrend", why: `Close above the 200 EMA, 50 EMA above the 200 EMA, ADX ${f1(p.adx[i])}, HH–HL structure.`, facts };
  if (p.adx[i] < P.adxRange && Math.abs(c / p.e50[i] - 1) <= (P.rangeBand || 5) / 100) return { reg: "Sideways", why: `ADX ${f1(p.adx[i])} and price within ${f1(Math.abs(c / p.e50[i] - 1) * 100)}% of the 50 EMA.`, facts };
  if (c < p.e200[i]) return { reg: "Downtrend", why: "No rule fully met; price is below the 200 EMA, so it is treated as a (weak) downtrend.", facts, weak: true };
  return { reg: "Sideways", why: "No rule fully met; price is above the 200 EMA without a strong trend, so it is treated as a range.", facts, weak: true };
}
/* Effective regime per bar with N-bar confirmation (anti-whipsaw). */
function regimeTimeline(p, P) {
  const raw = [], eff = []; let cur = null;
  for (let i = 0; i < p.n; i++) {
    const r = regimeRaw(p, i, P); raw.push(r);
    if (!r) { eff.push(null); continue; }
    let ok = true; for (let k = 1; k < P.confirmBars; k++) if (!raw[i - k] || raw[i - k].reg !== r.reg) ok = false;
    if (ok || !cur) cur = r.reg;
    eff.push(cur);
  }
  return { raw, eff };
}

/* ---------- playbooks (evaluated at bar i of a prepared series) ---------- */
function setupAt(p, i, pb, P) {
  const c = p.c[i], at = p.atr[i], r = p.rsi, bb = p.bb[i];
  if (at == null || p.e50[i] == null || r[i] == null || i < 25) return null;
  const v20 = vAvg(p, i), hi20 = Math.max(...p.h.slice(i - 20, i)), lo20 = Math.min(...p.l.slice(i - 20, i));
  const pv = pivUpTo(p, i), lastHL = pv.lo.length ? p.l[pv.lo[pv.lo.length - 1]] : null, lastSH = pv.hi.length ? p.h[pv.hi[pv.hi.length - 1]] : null;
  let ok = false, checks = [], stop, tp1 = null, tp2 = null, tp3 = "Trailing", zone;
  if (pb === "trend") {
    const e20 = p.e20[i], e50 = p.e50[i];
    const nearE20 = c >= e20 && (c - e20) <= 1.5 * at, nearE50 = c >= e50 && (c - e50) <= 1.5 * at;
    checks = [["Pullback to 20/50 EMA", nearE20 || nearE50], ["RSI bouncing from 40–55", r[i] >= 40 && r[i] <= 58 && r[i] > r[i - 1]], ["New higher low (HH–HL)", structureAt(p, i) === "HH-HL"], ["Declining volume on pullback", avg(p.v.slice(i - 3, i + 1)) < v20]];
    ok = checks[0][1] && checks[1][1] && c > e50;
    stop = lastHL != null && lastHL < c ? lastHL : c - 1.5 * at;
    tp2 = lastSH && lastSH > c + at ? lastSH : null;
    zone = [nearE20 ? e20 : e50, c]; tp3 = "Trail below swing lows; exit on a close below the 50 EMA";
  } else if (pb === "meanrev") {
    checks = [["Price at lower Bollinger Band", !!bb && p.l[i] <= bb.lo * 1.01], ["RSI < 30", r[i] < 30], ["At 20-bar range support", c <= lo20 + 0.25 * (hi20 - lo20)]];
    ok = checks[0][1] && (checks[1][1] || checks[2][1]);
    stop = lo20 - 0.5 * at; tp1 = bb ? bb.mid : null; tp2 = hi20; zone = [Math.min(c, bb ? bb.lo : c), c]; tp3 = "Resistance range";
  } else if (pb === "breakout") {
    checks = [["Close above 20-bar resistance", c > hi20], [`Volume ≥ ${P.boVolMult}× average`, p.v[i] >= P.boVolMult * v20], ["Candle body > 50% of range", (c - p.o[i]) > 0.5 * (p.h[i] - p.l[i])]];
    ok = checks[0][1] && checks[1][1];
    stop = hi20 - 0.5 * at; tp1 = c + (hi20 - lo20); tp2 = c + 2 * (hi20 - lo20); zone = [hi20, c]; tp3 = "Trail after TP1; re-enter on a retest of resistance";
  } else if (pb === "panic") {
    const rng = p.h[i] - p.l[i], wick = Math.min(p.o[i], c) - p.l[i];
    const lows = pv.lo.slice(-1).concat([i]); const prevLow = pv.lo.length ? pv.lo[pv.lo.length - 1] : null;
    const div = prevLow != null && p.l[i] < p.l[prevLow] && r[i] > r[prevLow];
    const obvDiv = prevLow != null && p.l[i] < p.l[prevLow] && p.obv[i] > p.obv[prevLow];
    checks = [["Long lower wick (> 50% of range)", rng > 0 && wick / rng > 0.5], ["Climactic volume (≥ 2× average)", p.v[i] >= 2 * v20], ["RSI < 30", r[i] < 30], ["Bullish RSI/OBV divergence", div || obvDiv]];
    ok = checks.filter(x => x[1]).length >= 2 && (checks[0][1] || checks[3][1]);
    stop = p.l[i] - 0.5 * at; tp1 = p.e20[i]; tp2 = p.e50[i]; zone = [p.l[i] + 0.25 * rng, c]; tp3 = "Scale in tranches 2–4 if price extends lower";
    void lows;
  }
  if (!ok) return null;
  const entry = c, notes = [];
  if (entry - stop < P.atrMin * at) { stop = entry - P.atrMin * at; notes.push(`Stop widened to ${P.atrMin}× ATR`); }
  if (entry - stop > P.atrMax * at) { stop = entry - P.atrMax * at; notes.push(`Stop tightened to ${P.atrMax}× ATR`); }
  const R = entry - stop;
  if (tp2 == null || tp2 <= entry) tp2 = entry + 2 * R;
  if (tp1 == null || tp1 <= entry || tp1 >= tp2) tp1 = entry + Math.min(R, (tp2 - entry) / 2);
  const passed = checks.filter(x => x[1]).length;
  return { playbook: pb, entry, zone: [Math.min(...zone), Math.max(...zone)], stop, tp1, tp2, tp3, rr: (tp2 - entry) / R, atr: at,
    confidence: Math.round(100 * passed / checks.length), reasons: checks.filter(x => x[1]).map(x => x[0]), notes };
}

/* ---------- backtest (information only; never gates a signal) ---------- */
function backtest(coinPreps, btcPrep, btcTL, P) {
  const regAt = new Map(btcPrep.t.map((t, i) => [t, btcTL.eff[i]]));
  const stats = {};
  for (const p of coinPreps) {
    for (let i = 60; i < p.n - 2; i++) {
      const reg = regAt.get(p.t[i]); if (!reg) continue;
      for (const pb of REGIME[reg].playbooks) {
        const s = setupAt(p, i, pb, P); if (!s || s.rr < P.minRR) continue;
        const R = s.entry - s.stop, x = simExit(p, i + 1, Math.min(p.n, i + 21), s.entry, s.stop, s.tp1, s.tp2, null, pb);
        let res = x.r - roundTrip(P) * s.entry / R, j = x.j;
        const key = pb + "|" + reg; const st = stats[key] || (stats[key] = { playbook: pb, regime: reg, n: 0, wins: 0, sumR: 0 });
        st.n++; if (res > 0) st.wins++; st.sumR += res;
        i = j;
      }
    }
  }
  for (const k in stats) { const s = stats[k]; s.winRate = s.n ? s.wins / s.n : 0; s.avgR = s.n ? s.sumR / s.n : 0; }
  return stats;
}

/* ---------- helpers ---------- */
const wibParts = t => { const d = new Date(t + 7 * 3600e3); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() }; };
const pad = n => String(n).padStart(2, "0");
const dayKey = t => { const w = wibParts(t); return `${w.y}-${pad(w.m)}-${pad(w.d)}`; };
const fmtWIB = t => { const w = wibParts(t); return `${w.y}-${pad(w.m)}-${pad(w.d)} ${pad(w.h)}:${pad(w.mi)} UTC+7`; };
const fmtUTC = t => new Date(t).toISOString().slice(0, 16).replace("T", " ") + " UTC";
// IDR values: 1.2T (trillion), 850B (billion), 12M (million)
function fvol(x) { if (x == null || !isFinite(x)) return "–"; const a = Math.abs(x); return a >= 1e12 ? (x / 1e12).toFixed(2) + "T" : a >= 1e9 ? (x / 1e9).toFixed(a >= 1e11 ? 0 : 1) + "B" : a >= 1e6 ? (x / 1e6).toFixed(1) + "M" : a >= 1e3 ? Math.round(x / 1e3) + "K" : String(Math.round(x)); }
// IDR prices: whole rupiah (BEI ticks are ≥ Rp1); fractional values (index, averages) keep up to 2 decimals
function fp(x) { if (x == null || !isFinite(x)) return "–"; const r = Math.round(x * 100) / 100; return r.toLocaleString("en-US", { maximumFractionDigits: Number.isInteger(r) ? 0 : 2 }); }
const pct = (x, d = 1) => x == null || !isFinite(x) ? "–" : (x > 0 ? "+" : "") + x.toFixed(d) + "%";

async function pool(items, n, fn, onDone) { let idx = 0, done = 0; const out = new Array(items.length); await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (idx < items.length) { const k = idx++; try { out[k] = await fn(items[k]); } catch (e) { out[k] = { error: e }; } done++; onDone && onDone(done, items.length); } })); return out; }

/* Realised equity from the journal → drawdown in % of modal. */
function journalDrawdown(journal, modal) {
  const closed = journal.filter(j => j.status === "TP" || j.status === "SL" || j.status === "ditutup manual").sort((a, b) => (a.closedAt || a.loggedAt) - (b.closedAt || b.loggedAt));
  let eq = 0, peak = 0, dd = 0;
  for (const j of closed) {
    const exitPx = j.exitPrice != null ? j.exitPrice : j.status === "TP" ? j.tp2 : j.status === "SL" ? j.stop : j.entry;
    eq += (j.size || 0) * (exitPx / j.entry - 1); peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq);
  }
  const cur = peak - eq;
  return { maxPct: modal ? 100 * dd / modal : 0, curPct: modal ? 100 * cur / modal : 0, pnl: eq };
}

/* ---------- SMC analysis (Daily execution, Weekly bias) ---------- */
function structureEvents(p, k = 3) {
  const piv = p.piv; let trend = 0, lastHi = null, lastLo = null, hp = 0, lp = 0; const events = [];
  for (let i = 0; i < p.n; i++) {
    while (hp < piv.hi.length && piv.hi[hp] <= i - k) { lastHi = { i: piv.hi[hp], price: p.h[piv.hi[hp]], broken: false }; hp++; }
    while (lp < piv.lo.length && piv.lo[lp] <= i - k) { lastLo = { i: piv.lo[lp], price: p.l[piv.lo[lp]], broken: false }; lp++; }
    if (lastHi && !lastHi.broken && p.c[i] > lastHi.price) { events.push({ type: trend === -1 ? "CHoCH" : "BOS", dir: 1, level: lastHi.price, i, from: lastHi.i }); trend = 1; lastHi.broken = true; }
    if (lastLo && !lastLo.broken && p.c[i] < lastLo.price) { events.push({ type: trend === 1 ? "CHoCH" : "BOS", dir: -1, level: lastLo.price, i, from: lastLo.i }); trend = -1; lastLo.broken = true; }
  }
  return { events, trend, lastHi, lastLo };
}
/* ---------- event risk (US macro calendar) ----------
   Accepts TradingView economic-calendar rows ({title|indicator, date, country, importance}) or
   ForexFactory rows ({title, date, country:"USD", impact}). Tier 1 events halve new position sizes from
   eventHoursBefore before the release until eventHoursAfter after it; tier 2 events only warn. */
const EV_T1 = /(inflation rate|\bcpi\b|non ?-?farm|interest rate decision|federal funds rate|fomc (statement|press|economic projections)|fed press conference|\bpce\b)/i;
const EV_T2 = /(\bppi\b|retail sales|gdp|unemployment rate|fomc (meeting )?minutes|ism manufacturing|jolts|powell|fed chair)/i;
function normEvents(list) {
  const out = [], seen = new Set();
  for (const e of list || []) {
    const title = String(e.title || e.indicator || "").trim(); if (!title) continue;
    const country = String(e.country || "").toUpperCase(); if (country && country !== "US" && country !== "USD") continue;
    const at = Date.parse(e.date || e.at); if (!isFinite(at)) continue;
    const high = e.importance === 1 || /high/i.test(String(e.impact || "")) || e.tier;
    const tier = EV_T1.test(title) && !/minutes/i.test(title) ? 1 : EV_T2.test(title) ? 2 : (high ? 3 : 0); if (!tier || tier > 2) continue;
    const key = title.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + new Date(at).toISOString().slice(0, 13);
    if (seen.has(key)) continue; seen.add(key);
    out.push({ key, title, at, tier, forecast: e.forecast != null && e.forecast !== "" ? e.forecast : null, previous: e.previous != null && e.previous !== "" ? e.previous : null, unit: e.unit || "" });
  }
  return out.sort((a, b) => a.at - b.at);
}
function eventRisk(list, now, P) {
  const ev = normEvents(list), H = 3600e3;
  const active = ev.filter(e => e.tier === 1 && e.at - now <= (P.eventHoursBefore || 24) * H && now - e.at <= (P.eventHoursAfter || 2) * H);
  const watch = ev.filter(e => e.tier === 2 && e.at - now <= 12 * H && now - e.at <= 1 * H);
  const upcoming = ev.filter(e => e.at > now - 2 * H && e.at - now <= 8 * 24 * H);
  return { level: active.length ? "high" : watch.length ? "medium" : null, active, watch, upcoming, sizeMult: active.length ? (P.eventSizeMult != null ? +P.eventSizeMult : 0.5) : 1, known: Array.isArray(list) && list.length > 0 };
}
const inHours = (at, now) => { const h = (at - now) / 3600e3; return h >= 0 ? (h < 1 ? `in ${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `in ${Math.round(h)}h` : `in ${Math.floor(h / 24)}d ${Math.round(h % 24)}h`) : `${Math.round(-h * 10) / 10}h ago`; };

/* Daily early-mover features at bar j (backtested on ~1,000 days of BEI data data, Nov 2026):
   volNoPrice: 3-day volume >= 2x the prior 30-day average while price moved < 8% over 3 days (accumulation)
   baseBreak:  close above the 30-day high after a < 35% range, on >= 1.5x volume
   squeeze:    Bollinger width in the lowest 15% of the last 120 days, close above EMA50
   obvDiv:     OBV at a 30-day high while price is > 5% below its 30-day high
   rsAccel (set later from ranks): RS percentile up >= 30 points in 5 days, now between the 50th and 80th percentile */
function earlyFeatures(p, j) {
  const f = {}; if (j < 125) return f;
  const avgR = (a, i0, i1) => { let s = 0, n = 0; for (let k = i0; k <= i1; k++) { s += a[k]; n++; } return n ? s / n : 0; };
  const mxR = (a, i0, i1) => { let m = -Infinity; for (let k = i0; k <= i1; k++) if (a[k] != null && a[k] > m) m = a[k]; return m; };
  const mnR = (a, i0, i1) => { let m = Infinity; for (let k = i0; k <= i1; k++) if (a[k] != null && a[k] < m) m = a[k]; return m; };
  const c = p.c, v = p.v;
  const va = avgR(v, j - 32, j - 3); f.volX = va > 0 ? avgR(v, j - 2, j) / va : 0; f.volNoPrice = f.volX >= 2 && Math.abs(c[j] / c[j - 3] - 1) < 0.08;
  const ph = mxR(p.h, j - 30, j - 1), pl = mnR(p.l, j - 30, j - 1), v30 = avgR(v, j - 30, j - 1); f.bbVolX = v30 > 0 ? v[j] / v30 : 0; f.baseDays = 30;
  f.baseBreak = c[j] > ph && ph / pl - 1 < 0.35 && f.bbVolX >= 1.5;
  let below = 0, cnt = 0; for (let k = j - 120; k < j; k++) if (p.bbw[k] != null) { cnt++; if (p.bbw[k] < p.bbw[j]) below++; }
  f.bbPct = cnt ? 100 * below / cnt : 100; f.squeeze = p.bbw[j] != null && f.bbPct <= 15 && c[j] > p.e50[j];
  f.obvDiv = p.obv[j] >= mxR(p.obv, j - 30, j - 1) && c[j] < 0.95 * mxR(c, j - 30, j - 1);
  return f;
}
/* Structure events (BOS/CHoCH) and labelled swing points inside the chart window, for drawing. */
function smcChartData(p, ev, w0) {
  w0 = Math.max(0, w0);
  const events = ev.filter(e => e.i >= w0).map(e => ({ type: e.type, dir: e.dir, level: e.level, t: p.t[e.i], from: p.t[e.from] }));
  const pv = pivUpTo(p, p.n - 1), swings = [];
  pv.hi.forEach((x, k) => { if (x >= w0 && k > 0) swings.push({ t: p.t[x], px: p.h[x], hi: true, label: p.h[x] > p.h[pv.hi[k - 1]] ? "HH" : "LH" }); });
  pv.lo.forEach((x, k) => { if (x >= w0 && k > 0) swings.push({ t: p.t[x], px: p.l[x], hi: false, label: p.l[x] > p.l[pv.lo[k - 1]] ? "HL" : "LL" }); });
  return { events, swings };
}
/* ---------- multi-timeframe helpers: Weekly context (built from Daily candles) and 1H entry trigger ---------- */
/* Higher-timeframe context. IDX: Monthly candles built from Daily candles (bias is Weekly, execution Daily). */
function weeklyContext(pd, price) {
  if (!pd || pd.n < 40) return null;
  const W = []; let cur = null;
  for (let i = 0; i < pd.n; i++) { const d = new Date(pd.t[i] + 7 * 36e5), wk = d.getUTCFullYear() * 12 + d.getUTCMonth();
    if (!cur || cur.k !== wk) { cur = { k: wk, t: pd.t[i], o: pd.o[i], h: pd.h[i], l: pd.l[i], c: pd.c[i] }; W.push(cur); } else { cur.h = Math.max(cur.h, pd.h[i]); cur.l = Math.min(cur.l, pd.l[i]); cur.c = pd.c[i]; } }
  if (W.length < 12) return null;
  const c = W.map(w => w.c), h = W.map(w => w.h), l = W.map(w => w.l), e10 = ema(c, 10), n = W.length, last = c[n - 1];
  const slope = e10[n - 1] != null && e10[n - 4] != null ? e10[n - 1] / e10[n - 4] - 1 : 0;
  const piv = pivotsAll(h, l, 2), hiP = piv.hi.map(i => h[i]), loP = piv.lo.map(i => l[i]);
  const struct = hiP.length >= 2 && loP.length >= 2 ? (hiP[hiP.length - 1] > hiP[hiP.length - 2] && loP[loP.length - 1] > loP[loP.length - 2] ? "HH-HL" : hiP[hiP.length - 1] < hiP[hiP.length - 2] && loP[loP.length - 1] < loP[loP.length - 2] ? "LH-LL" : "Mixed") : "n/a";
  const trend = last > e10[n - 1] && slope > 0 && struct !== "LH-LL" ? "Bullish" : last < e10[n - 1] && slope < 0 && struct !== "HH-HL" ? "Bearish" : "Neutral";
  const px = price != null ? price : last;
  const res = [...new Set(piv.hi.filter(i => { for (let q = i + 1; q < n; q++) if (c[q] > h[i]) return false; return h[i] > px; }).map(i => h[i]))].sort((a, b) => a - b);
  const sup = [...new Set(piv.lo.map(i => l[i]).filter(x => x < px))].sort((a, b) => b - a);
  return { trend, struct, ema10: e10[n - 1], weeks: n, res: res.slice(0, 3), sup: sup.slice(0, 2), nearestRes: res[0] != null ? res[0] : null, resDistPct: res[0] != null ? (res[0] / px - 1) * 100 : null };
}
function ltfTrigger(p1, zone, at4, tf = "1H", look = 14) {
  if (!p1 || p1.n < 60 || !zone) return null;
  const n = p1.n, i = n - 1, c = p1.c[i], a1 = p1.atr[i] || at4 / 2, i0 = Math.max(0, n - look);
  let touch = -1; for (let q = i0; q < n; q++) if (p1.l[q] <= zone.hi) { touch = q; break; }
  const res = { state: "none", trigger: null, at: null, level: null, close: c, t: p1.ct[i] + 1, stop1h: null, touchedAt: touch >= 0 ? p1.t[touch] : null };
  if (c < zone.lo - 0.1 * at4) return Object.assign(res, { state: "broken" });
  if (touch < 0) return res;
  res.state = "touch";
  const lowSince = Math.min(...p1.l.slice(touch, n)); res.stop1h = Math.min(lowSince - 0.25 * a1, c - Math.max(a1, 0.5 * at4));
  // 1H bullish CHoCH/BOS after touching the zone
  const ev = structureEvents(p1).events.filter(e => e.dir === 1 && e.i >= touch && e.i >= i0);
  if (ev.length) { const e = ev[ev.length - 1]; return Object.assign(res, { state: "confirmed", trigger: `${tf} ${e.type}`, at: p1.t[e.i], level: e.level }); }
  // sweep and reclaim of a 1H swing low inside / just below the zone
  const piv = pivUpTo(p1, i, 2);
  for (const lo of piv.lo.filter(x => x >= n - 60).reverse()) { const L = p1.l[lo]; if (L > zone.hi || L < zone.lo - 0.5 * at4) continue;
    for (let q = Math.max(lo + 1, touch); q < n; q++) if (p1.l[q] < L && p1.c[q] > L && c > L && c > p1.o[q]) return Object.assign(res, { state: "confirmed", trigger: `${tf} sweep + reclaim`, at: p1.t[q], level: L }); }
  return res;
}
// early entry candidate: a 15m CHoCH/BOS or sweep-and-reclaim inside the Daily entry zone before the official 1H/Daily confirmation.
// It is an alert only: never a signal, never in the journal or the backtest.
function earlyCandidate(p15, a) {
  if (!p15) return null; // BEI: no 15m feed in the free data pipeline
  if (!a || !a.zone || a.watchOnly || !(a.signal === "WAIT" || a.signal === "BUY LIMIT") || !p15) return null;
  const t = ltfTrigger(p15, a.zone, a.atr, "15m", 16); if (!t || t.state !== "confirmed") return null;
  // 15m trend filter (close > EMA20 > EMA50): in a 40-day replay it cut the candidates in half and lifted the TP1 hit rate from 33% to 46%
  const k = p15.n - 1; if (!(p15.c[k] > p15.e20[k] && p15.e20[k] > p15.e50[k])) return null;
  const price = t.close, stop = t.stop1h, tgt = a.tp1 || a.tp2; if (!(stop < price) || !(tgt > price)) return null;
  return { sym: a.sym, zone: a.zone, trigger: t.trigger, at: t.at, level: t.level, price, stop, tp1: a.tp1, tp2: a.tp2, rr: (tgt - price) / (price - stop),
    id: `cand-${a.sym}-${Math.round(a.zone.lo * 1e8)}`, t: t.t };
}
/* ---------- classic technical analysis (information only; never changes a signal) ---------- */
function taFrame(p) {
  const n = p.n, i = n - 1; if (n < 60) return null;
  const c = p.c[i], items = [], vote = (k, v, st, note) => items.push({ k, v, st, note });
  // moving averages
  const e20 = p.e20[i], e50 = p.e50[i], e200 = p.e200[i];
  const stack = e20 != null && e50 != null && e200 != null ? (c > e20 && e20 > e50 && e50 > e200 ? "bull" : c < e20 && e20 < e50 && e50 < e200 ? "bear" : "neutral") : "neutral";
  vote("EMA 20/50/200", [e20, e50, e200].map(x => x == null ? "–" : fp(x)).join(" / "), stack, stack === "bull" ? "price above a rising stack" : stack === "bear" ? "price below a falling stack" : `price ${c > (e200 || c) ? "above" : "below"} EMA200, stack mixed`);
  if (e200 != null) vote("Price vs EMA200", pct((c / e200 - 1) * 100), c > e200 ? "bull" : "bear", c > e200 ? "long-term uptrend side" : "long-term downtrend side");
  // RSI
  const r = p.rsi[i], r3 = p.rsi[i - 3];
  if (r != null) { const st = r >= 70 ? "neutral" : r <= 30 ? "neutral" : r > 55 && r > r3 ? "bull" : r < 45 && r < r3 ? "bear" : "neutral";
    vote("RSI 14", r.toFixed(1), st, r >= 70 ? "overbought: pullback risk" : r <= 30 ? "oversold: bounce possible" : r > 50 ? (r > r3 ? "bullish momentum, rising" : "above 50, fading") : (r < r3 ? "bearish momentum, falling" : "below 50, recovering")); }
  // MACD 12/26/9
  const m12 = ema(p.c, 12), m26 = ema(p.c, 26), ml = p.c.map((_, k) => m12[k] != null && m26[k] != null ? m12[k] - m26[k] : null);
  const first = ml.findIndex(x => x != null), sig = first < 0 ? [] : [...Array(first).fill(null), ...ema(ml.slice(first), 9)];
  if (ml[i] != null && sig[i] != null) { const h = ml[i] - sig[i], hp = ml[i - 1] - sig[i - 1]; let cross = null; for (let k = i; k > i - 4 && k > first + 9; k--) { const a = ml[k] - sig[k], b = ml[k - 1] - sig[k - 1]; if (a > 0 && b <= 0) { cross = "bullish cross"; break; } if (a < 0 && b >= 0) { cross = "bearish cross"; break; } }
    vote("MACD 12/26/9", Math.abs(h / c * 100) < 0.005 ? "≈0%" : `${h >= 0 ? "+" : ""}${(h / c * 100).toFixed(2)}%`, h > 0 ? "bull" : "bear", `${cross ? cross + ", " : ""}histogram ${h > 0 ? "positive" : "negative"} and ${Math.abs(h) > Math.abs(hp) ? "growing" : "shrinking"}${ml[i] > 0 ? ", above zero" : ", below zero"}`); }
  // ADX / DI
  const pdm = [0], mdm = [0]; for (let k = 1; k < n; k++) { const up = p.h[k] - p.h[k - 1], dn = p.l[k - 1] - p.l[k]; pdm.push(up > dn && up > 0 ? up : 0); mdm.push(dn > up && dn > 0 ? dn : 0); }
  const tr = trueRange(p.h, p.l, p.c), str = wilder(tr, 14), sp = wilder(pdm, 14), sm = wilder(mdm, 14), ad = p.adx[i];
  if (ad != null && str[i]) { const pdi = 100 * sp[i] / str[i], mdi = 100 * sm[i] / str[i];
    vote("ADX 14 · DI", `${ad.toFixed(1)} · +${pdi.toFixed(0)}/−${mdi.toFixed(0)}`, ad < 20 ? "neutral" : pdi > mdi ? "bull" : "bear", `${ad >= 25 ? "strong" : ad >= 20 ? "moderate" : "weak / no"} trend${ad >= 20 ? (pdi > mdi ? ", buyers in control" : ", sellers in control") : ""}`); }
  // Bollinger
  const bb = p.bb[i]; if (bb) { const pb = (c - bb.lo) / (bb.up - bb.lo), wp = pctRank(p.bbw, i, 120);
    vote("Bollinger %B", (pb * 100).toFixed(0) + "%", pb > 0.8 ? "neutral" : pb > 0.5 ? "bull" : pb < 0.2 ? "neutral" : "bear", `${pb > 1 ? "above the upper band" : pb > 0.8 ? "near the upper band" : pb < 0 ? "below the lower band" : pb < 0.2 ? "near the lower band" : pb > 0.5 ? "upper half" : "lower half"}${wp != null && wp <= 15 ? " · squeeze (width in the lowest 15%)" : ""}`); }
  // volume & OBV
  const va = avg(p.v.slice(Math.max(0, i - 20), i)), vx = va > 0 ? p.v[i] / va : null;
  if (vx != null) vote("Volume vs 20-bar avg", vx.toFixed(2) + "×", vx >= 1.5 ? (c >= p.o[i] ? "bull" : "bear") : "neutral", vx >= 1.5 ? `heavy ${c >= p.o[i] ? "buying" : "selling"} bar` : vx < 0.7 ? "quiet" : "normal");
  if (i >= 20) { const ob = p.obv[i] - p.obv[i - 20], pr = c / p.c[i - 20] - 1;
    vote("OBV (20 bars)", ob >= 0 ? "rising" : "falling", ob >= 0 ? "bull" : "bear", ob >= 0 && pr < 0 ? "bullish divergence: accumulation while price falls" : ob < 0 && pr > 0 ? "bearish divergence: distribution while price rises" : ob >= 0 ? "volume confirms the rise" : "volume confirms the fall"); }
  const at = p.atrp[i]; if (at != null) vote("ATR 14", (at * 100).toFixed(2) + "%", "neutral", `typical bar range; ${pctRank(p.atrp, i, 120) >= 80 ? "volatility high" : pctRank(p.atrp, i, 120) <= 20 ? "volatility low" : "volatility normal"}`);
  // last closed candle pattern
  const o = p.o[i], h = p.h[i], l = p.l[i], body = Math.abs(c - o), rng = h - l || 1e-12, po = p.o[i - 1], pc = p.c[i - 1];
  let pattern = null;
  if (c > o && pc < po && c >= po && o <= pc) pattern = { name: "Bullish engulfing", st: "bull" };
  else if (c < o && pc > po && c <= po && o >= pc) pattern = { name: "Bearish engulfing", st: "bear" };
  else if (body / rng < 0.35 && Math.min(o, c) - l > 2 * body && h - Math.max(o, c) < body + 0.1 * rng) pattern = { name: "Hammer / pin bar", st: "bull" };
  else if (body / rng < 0.35 && h - Math.max(o, c) > 2 * body && Math.min(o, c) - l < body + 0.1 * rng) pattern = { name: "Shooting star", st: "bear" };
  else if (body / rng < 0.1) pattern = { name: "Doji", st: "neutral" };
  else if (h < p.h[i - 1] && l > p.l[i - 1]) pattern = { name: "Inside bar", st: "neutral" };
  else if (body / rng > 0.85) pattern = { name: c > o ? "Bullish marubozu" : "Bearish marubozu", st: c > o ? "bull" : "bear" };
  const bull = items.filter(x => x.st === "bull").length, bear = items.filter(x => x.st === "bear").length, scored = items.filter(x => x.k !== "ATR 14").length;
  const score = scored ? (bull - bear) / scored : 0;
  const rating = score >= 0.5 ? "Strong bullish" : score >= 0.15 ? "Bullish" : score <= -0.5 ? "Strong bearish" : score <= -0.15 ? "Bearish" : "Neutral";
  return { rating, score, bull, bear, neutral: scored - bull - bear, items, pattern, t: p.ct[i] + 1 };
}
function techAnalysis(p, pd) {
  const h4 = taFrame(p), d1 = pd && pd.n >= 60 ? taFrame(pd) : null, c = p.c[p.n - 1];
  let sr = null;
  if (pd && pd.n > 30) { const pv = pivUpTo(pd, pd.n - 1), hi = pv.hi.map(x => pd.h[x]), lo = pv.lo.map(x => pd.l[x]);
    const uniq = arr => arr.reduce((o, x) => (o.some(y => Math.abs(y / x - 1) < 0.005) ? o : [...o, x]), []);
    const res = uniq(hi.filter(x => x > c).sort((a, b) => a - b)).slice(0, 2), sup = uniq(lo.filter(x => x < c).sort((a, b) => b - a)).slice(0, 2);
    sr = { res, sup }; }
  return { h4, d1, sr };
}
/* ---------- supply & demand quality of a zone (information only) ---------- */
// visits after `from`: a new visit starts when a bar trades into [lo, hi] after a bar that did not
function zoneVisits(p, lo, hi, from, side) {
  const n = p.n; let visits = 0, inside = false, ongoing = false;
  for (let q = from; q < n; q++) { const touch = side === "demand" ? p.l[q] <= hi : p.h[q] >= lo; if (touch && !inside) visits++; inside = touch; if (q === n - 1) ongoing = touch; }
  return { prior: Math.max(0, visits - (ongoing ? 1 : 0)), ongoing };
}
function zoneOrigin(p, idx, at, side, upto, zlo, zhi) {
  // base: up to 4 small candles ending at idx; leg-in: 3 candles before the base; leg-out: from idx to the structure break (5–12 candles)
  let b0 = idx; while (b0 > Math.max(0, idx - 3) && Math.abs(p.c[b0 - 1] - p.o[b0 - 1]) <= 0.6 * (p.atr[b0 - 1] || at)) b0--;
  const baseN = idx - b0 + 1, i0 = Math.max(0, b0 - 3), legIn = p.c[Math.max(0, b0 - 1)] - p.c[i0];
  const j1 = Math.min(p.n - 1, Math.max(idx + 5, Math.min((upto || 0) - 1, idx + 12))), zHi = zhi != null ? zhi : Math.max(p.o[idx], p.c[idx]), zLo = zlo != null ? zlo : Math.min(p.o[idx], p.c[idx], p.l[idx]);
  const depart = side === "demand" ? (Math.max(...p.h.slice(idx, j1 + 1)) - zHi) / at : (zLo - Math.min(...p.l.slice(idx, j1 + 1))) / at;
  const pattern = side === "demand" ? (legIn < 0 ? "DBR" : "RBR") : (legIn > 0 ? "RBD" : "DBD");
  return { pattern, baseN, departAtr: isFinite(depart) ? Math.max(0, depart) : 0 };
}
function zoneQuality(p, zone, at, side, from) {
  if (!zone || zone.idx == null) return null;
  const o = zoneOrigin(p, zone.idx, at, side, from, zone.lo, zone.hi), v = zoneVisits(p, zone.lo, zone.hi, Math.max(zone.idx + 1, from || 0), side);
  const strength = o.departAtr >= 3 ? "Strong" : o.departAtr >= 1.5 ? "Moderate" : "Weak";
  const quality = v.prior >= 2 || strength === "Weak" ? "Weak" : v.prior === 1 || strength === "Moderate" ? "Moderate" : "Strong";
  return Object.assign(o, { strength, prior: v.prior, inNow: v.ongoing, fresh: v.prior === 0, quality,
    text: `${quality} · ${o.pattern} · base ${o.baseN} candle${o.baseN > 1 ? "s" : ""} · departure ${o.departAtr.toFixed(1)} ATR · ${v.prior === 0 ? (v.ongoing ? "fresh, first test now" : "fresh") : `tested ${v.prior}×`}` });
}
// nearest unbroken bearish order block above price (supply), for context against the targets
function supplyAbove(p, ev, c, at) {
  const n = p.n, out = [];
  for (const e of ev.filter(x => x.dir === -1 && x.i > n - 150)) {
    let m = e.from; for (let q = e.from; q <= e.i; q++) if (p.h[q] > p.h[m]) m = q;
    let ob = m; for (let q = m; q >= Math.max(0, m - 5); q--) if (p.c[q] > p.o[q]) { ob = q; break; }
    const lo = Math.min(p.o[ob], p.c[ob]), hi = p.h[ob];
    let broken = false; for (let q = e.i + 1; q < n; q++) if (p.c[q] > hi) { broken = true; break; }
    if (!broken && lo > c && hi > lo) out.push({ lo, hi, t: p.t[ob], idx: ob, from: e.i + 1 });
  }
  out.sort((a, b) => a.lo - b.lo);
  const z = out[0]; if (!z) return null;
  const q = zoneQuality(p, z, at, "supply", z.from);
  return { lo: z.lo, hi: z.hi, t: z.t, distPct: (z.lo / c - 1) * 100, q };
}
/* ---------- price action (information only): phase, swings, leg health, key levels, signal candle, false breaks ---------- */
function paFrame(p) {
  const n = p.n, i = n - 1; if (n < 60) return null;
  const pv = pivUpTo(p, i), at = p.atr[i] || (p.h[i] - p.l[i]);
  const sw = [...pv.hi.map(x => ({ i: x, hi: true, px: p.h[x] })), ...pv.lo.map(x => ({ i: x, hi: false, px: p.l[x] }))].sort((a, b) => a.i - b.i);
  const lab = []; let lh = null, ll = null;
  for (const s of sw) { if (s.hi) { if (lh != null) lab.push({ ...s, l: s.px > lh ? "HH" : "LH" }); lh = s.px; } else { if (ll != null) lab.push({ ...s, l: s.px > ll ? "HL" : "LL" }); ll = s.px; } }
  const seq = lab.slice(-5).map(x => x.l);
  const hs = pv.hi.slice(-3).map(x => p.h[x]), ls = pv.lo.slice(-3).map(x => p.l[x]);
  const up = hs.length >= 2 && ls.length >= 2 && hs[hs.length - 1] > hs[hs.length - 2] && ls[ls.length - 1] > ls[ls.length - 2];
  const dn = hs.length >= 2 && ls.length >= 2 && hs[hs.length - 1] < hs[hs.length - 2] && ls[ls.length - 1] < ls[ls.length - 2];
  const bbp = pctRank(p.bbw, i, 120), swAmp = lab.slice(-4).map((x, k, a) => k ? Math.abs(x.px - a[k - 1].px) : null).filter(x => x != null);
  const shrinking = swAmp.length >= 3 && swAmp[2] < swAmp[1] && swAmp[1] < swAmp[0];
  let phase = up ? "Uptrend" : dn ? "Downtrend" : "Range";
  if ((bbp != null && bbp <= 20) || (phase === "Range" && shrinking)) phase = "Compression";
  // broke the last swing? (structure change against the phase)
  const c = p.c[i];
  if (phase === "Uptrend" && ls.length && c < ls[ls.length - 1]) phase = "Range";
  if (phase === "Downtrend" && hs.length && c > hs[hs.length - 1]) phase = "Range";
  // last leg vs its correction
  let leg = null; const lastHi = pv.hi[pv.hi.length - 1], lastLo = pv.lo[pv.lo.length - 1];
  if (lastHi != null && lastLo != null) {
    if (lastHi > lastLo) { // latest swing is a high: up-leg lastLo→lastHi, correction since
      const imp = p.h[lastHi] - p.l[lastLo], low = Math.min(...p.l.slice(lastHi + 1)), cor = isFinite(low) ? p.h[lastHi] - Math.min(low, c) : 0;
      if (imp > 0) leg = { dir: "up", impulseAtr: imp / at, retrace: Math.max(0, cor / imp) };
    } else { const imp = p.h[lastHi] - p.l[lastLo], high = Math.max(...p.h.slice(lastLo + 1)), cor = isFinite(high) ? Math.max(high, c) - p.l[lastLo] : 0;
      if (imp > 0) leg = { dir: "down", impulseAtr: imp / at, retrace: Math.max(0, cor / imp) }; }
    if (leg) { const r = leg.retrace; leg.health = r > 1 ? "broken" : r > 0.62 ? "deep" : r >= 0.38 ? "normal" : "shallow";
      leg.text = leg.dir === "up" ? `pullback retraced ${Math.round(r * 100)}% of the last up-leg (${leg.impulseAtr.toFixed(1)} ATR)${r > 1 ? ": the up-leg is fully erased" : r > 0.62 ? ": deep, buyers weakening" : r >= 0.38 ? ": normal" : ": shallow, buyers strong"}`
        : `bounce retraced ${Math.round(r * 100)}% of the last down-leg (${leg.impulseAtr.toFixed(1)} ATR)${r > 1 ? ": the down-leg is fully erased" : r > 0.62 ? ": deep, sellers weakening" : r >= 0.38 ? ": normal" : ": shallow, sellers strong"}`; }
  }
  return { phase, seq, leg, shrinking };
}
function priceAction(p, pd, zone) {
  const n = p.n, i = n - 1, c = p.c[i], at = p.atr[i]; if (n < 80 || at == null) return null;
  const h4 = paFrame(p), d1 = pd && pd.n >= 60 ? paFrame(pd) : null;
  // key horizontal levels: Daily swing points of the last 200 bars plus Weekly swing points, clustered within 0.4 ATR
  const pts = [];
  const pv4 = pivUpTo(p, i); for (const x of [...pv4.hi, ...pv4.lo]) if (x > n - 200) pts.push(x === undefined ? null : (pv4.hi.includes(x) ? p.h[x] : p.l[x]));
  if (pd && pd.n > 30) { const pvd = pivUpTo(pd, pd.n - 1); for (const x of pvd.hi.slice(-12)) pts.push(pd.h[x]); for (const x of pvd.lo.slice(-12)) pts.push(pd.l[x]); }
  const tol = 0.4 * at, cl = [];
  for (const px of pts.filter(x => x != null).sort((a, b) => a - b)) { const g = cl[cl.length - 1]; if (g && px - g.max <= tol) { g.sum += px; g.n++; g.max = px; } else cl.push({ sum: px, n: 1, max: px }); }
  const lv = cl.map(g => g.sum / g.n).map(px => {
    let touches = 0, inTouch = false; for (let q = Math.max(0, n - 200); q < n; q++) { const t = p.l[q] <= px + tol && p.h[q] >= px - tol; if (t && !inTouch) touches++; inTouch = t; }
    return { px, touches, conf: !!(zone && px >= zone.lo - tol && px <= zone.hi + tol) }; }).filter(x => x.touches >= 2);
  const above = lv.filter(x => x.px > c + 0.1 * at).sort((a, b) => a.px - b.px).slice(0, 2).map(x => Object.assign(x, { side: "Resistance", distPct: (x.px / c - 1) * 100 }));
  const below = lv.filter(x => x.px < c - 0.1 * at).sort((a, b) => b.px - a.px).slice(0, 2).map(x => Object.assign(x, { side: "Support", distPct: (x.px / c - 1) * 100 }));
  // bullish signal candle inside the entry zone in the last 6 candles
  let zoneCandle = null;
  if (zone) for (let q = i; q > i - 6 && q > 1; q--) { if (p.l[q] > zone.hi || p.h[q] < zone.lo) continue;
    const o = p.o[q], cq = p.c[q], h = p.h[q], l = p.l[q], body = Math.abs(cq - o), rng = h - l || 1e-12;
    const pin = cq >= o - 0.1 * rng && Math.min(o, cq) - l >= 2 * body && Math.min(o, cq) - l >= 0.5 * rng;
    const eng = cq > o && p.c[q - 1] < p.o[q - 1] && cq >= p.o[q - 1] && o <= p.c[q - 1];
    if (pin || eng) { zoneCandle = { name: pin ? "Bullish pin bar" : "Bullish engulfing", ago: i - q, t: p.t[q] }; break; } }
  // false breaks of a key level in the last 10 candles
  let fake = null;
  for (let q = i; q > i - 10 && q > 0 && !fake; q--) for (const x of lv) {
    if (c > x.px && p.l[q] < x.px - 0.15 * at && p.c[q] > x.px && p.c[q - 1] > x.px - 0.15 * at) { fake = { dir: "bull", px: x.px, ago: i - q, text: `False breakdown below ${fp(x.px)} (${i - q === 0 ? "last candle" : `${i - q} candle${i - q > 1 ? "s" : ""} ago`}): sellers failed, bullish` }; break; }
    if (c < x.px && p.h[q] > x.px + 0.15 * at && p.c[q] < x.px && p.c[q - 1] < x.px + 0.15 * at) { fake = { dir: "bear", px: x.px, ago: i - q, text: `False breakout above ${fp(x.px)} (${i - q === 0 ? "last candle" : `${i - q} candle${i - q > 1 ? "s" : ""} ago`}): buyers failed, bearish` }; break; }
  }
  return { h4, d1, levels: [...above.reverse(), ...below], zoneCandle, fake, confluence: lv.some(x => x.conf) };
}
function smcAnalyze(p, pd, P, ctx) {
  const n = p.n, i = n - 1, c = p.c[i], at = p.atr[i]; if (n < 80 || at == null) return null;
  const st = structureEvents(p), ev = st.events, lastEv = ev[ev.length - 1] || null;
  const dSt = pd && pd.n > 30 ? structureEvents(pd) : null;
  const htf = dSt ? (dSt.trend === 1 ? "Bullish" : dSt.trend === -1 ? "Bearish" : "Neutral") : "Neutral";
  const dStruct = pd && pd.n > 30 ? structureAt(pd, pd.n - 1) : "n/a";
  // bullish order blocks from bullish BOS/CHoCH
  const obs = [];
  for (const e of ev.filter(x => x.dir === 1 && x.i > n - 150)) {
    let m = e.from; for (let q = e.from; q <= e.i; q++) if (p.l[q] < p.l[m]) m = q;
    let ob = m; for (let q = m; q >= Math.max(0, m - 5); q--) if (p.c[q] < p.o[q]) { ob = q; break; }
    const lo = p.l[ob], hi = p.c[ob] < p.o[ob] ? p.o[ob] : Math.max(p.o[ob], p.c[ob]);
    let broken = false, tests = 0; for (let q = e.i + 1; q < n; q++) { if (p.c[q] < lo) { broken = true; break; } if (p.l[q] <= hi) tests++; }
    if (!broken && hi > lo) obs.push({ lo, hi, t: p.t[ob], idx: ob, event: e.type, tests, originLow: p.l[m], from: e.i + 1 });
  }
  // unfilled bullish FVGs (last 80 bars)
  const fvgs = [];
  for (let q = Math.max(2, n - 80); q < n; q++) if (p.l[q] > p.h[q - 2]) {
    let lo = p.h[q - 2], hi = p.l[q], filled = false;
    for (let r = q + 1; r < n; r++) { if (p.l[r] <= lo) { filled = true; break; } hi = Math.min(hi, p.l[r]); }
    if (!filled && hi > lo) fvgs.push({ lo, hi, t: p.t[q], idx: q });
  }
  // liquidity
  const pv = pivUpTo(p, i);
  const highsAbove = pv.hi.filter(x => x > n - 160).map(x => ({ px: p.h[x], i: x })).filter(h => { if (h.px <= c) return false; for (let q = h.i + 1; q < n; q++) if (p.c[q] > h.px) return false; return true; }).sort((a, b) => a.px - b.px);
  const bsl = []; for (const h of highsAbove) { const eq = highsAbove.some(o => o !== h && Math.abs(o.px - h.px) <= 0.15 * at); if (!bsl.some(b => Math.abs(b.px - h.px) <= 0.15 * at)) bsl.push({ px: h.px, eq, t: p.t[h.i] }); }
  const lowsBelow = pv.lo.filter(x => x > n - 160).map(x => ({ px: p.l[x], i: x })).filter(l => l.px < c).sort((a, b) => b.px - a.px);
  let sweep = null; for (const l of pv.lo.filter(x => x > n - 60)) { for (let q = Math.max(l + 1, n - 10); q < n; q++) if (p.l[q] < p.l[l] && p.c[q] > p.l[l]) { sweep = { px: p.l[l], at: p.t[q] }; } }
  // dealing range from last bullish leg
  const lastBull = [...ev].reverse().find(x => x.dir === 1);
  let rLo = null, rHi = null;
  if (lastBull) { let m = lastBull.from; for (let q = lastBull.from; q <= lastBull.i; q++) if (p.l[q] < p.l[m]) m = q; rLo = p.l[m]; rHi = Math.max(...p.h.slice(m)); }
  else { rLo = Math.min(...p.l.slice(n - 60)); rHi = Math.max(...p.h.slice(n - 60)); }
  const eq = (rLo + rHi) / 2, posPct = rHi > rLo ? 100 * (c - rLo) / (rHi - rLo) : 50;
  const zoneLoc = posPct > 55 ? "Premium" : posPct < 45 ? "Discount" : "Equilibrium";
  // pick entry zone
  const near = obs.filter(o => o.lo < c * 1.002 && o.hi > c - 4 * at).sort((a, b) => b.hi - a.hi);
  const overlap = o => fvgs.find(f => f.lo < o.hi && f.hi > o.lo);
  let zone = near.find(o => o.hi <= eq * 1.01 && overlap(o)) || near.find(o => o.hi <= eq * 1.01) || near.find(o => overlap(o)) || near[0] || null;
  let zoneKind = zone ? "Order block" + (overlap(zone) ? " + FVG" : "") : null;
  if (!zone) { const f = fvgs.filter(f => f.hi <= c && f.hi > c - 4 * at).sort((a, b) => b.hi - a.hi)[0]; if (f) { zone = { lo: f.lo, hi: f.hi, t: f.t, idx: f.idx, tests: 0, from: f.idx + 1 }; zoneKind = "FVG"; } }
  const trend4 = st.trend === 1 ? "Bullish" : st.trend === -1 ? "Bearish" : "Neutral";
  const conf = [];
  if (htf === "Bullish") conf.push("Weekly bias bullish");
  if (lastEv && lastEv.dir === 1) conf.push(`Bullish ${lastEv.type} on Daily`);
  if (zone && zoneKind && zoneKind.includes("+ FVG")) conf.push("OB overlaps FVG");
  if (zone && zone.hi <= eq) conf.push("Zone in discount");
  if (sweep) conf.push("Recent sell-side liquidity sweep");
  const wk = weeklyContext(pd, c);
  if (wk && wk.trend === "Bullish") conf.push("Monthly trend bullish");
  if (ctx.rsPass) conf.push(`RS leader (#${ctx.rsRank})`);
  if (ctx.regime !== "Downtrend" && ctx.regime !== "Kapitulasi") conf.push(`Regime: ${regName(ctx.regime)}`);
  // IDX modules (information + confluence): sector rotation, flow proxy
  if (ctx.sector && ctx.sector.leading) conf.push(`Sector leading (${ctx.sector.name})`);
  if (ctx.flow && ctx.flow.label === "Accumulation") conf.push("Flow proxy: accumulation");
  const bei = beiFacts(p, P);
  const base = { bei, sector: ctx.sector || null, flow: ctx.flow || null, fund: ctx.fund || null, sym: ctx.sym, price: c, atr: at, htf, dStruct, trend4, lastEvent: lastEv ? { type: lastEv.type, dir: lastEv.dir, level: lastEv.level, t: p.t[lastEv.i] } : null,
    events: ev.slice(-4).map(e => ({ type: e.type, dir: e.dir, level: e.level, t: p.t[e.i] })), obs: obs.slice(-4), fvgs: fvgs.slice(-4), bsl: bsl.slice(0, 4), ssl: lowsBelow.slice(0, 3).map(l => ({ px: l.px, t: p.t[l.i] })), sweep,
    range: { lo: rLo, hi: rHi, eq, posPct, loc: zoneLoc }, zone, zoneKind, confluences: conf, rsRank: ctx.rsRank, regime: ctx.regime,
    candles: { t: p.t.slice(-90), o: p.o.slice(-90), h: p.h.slice(-90), l: p.l.slice(-90), c: p.c.slice(-90), v: p.v ? p.v.slice(-90) : null,
      e20: p.e20 ? p.e20.slice(-90) : null, e50: p.e50 ? p.e50.slice(-90) : null, e200: p.e200 ? p.e200.slice(-90) : null, emaLen: [P.emaFast, P.emaMid, P.emaSlow] },
    chart: smcChartData(p, ev, n - 90), candle: p.ct[i] + 1, weekly: wk, ta: ctx.bt ? null : techAnalysis(p, pd),
    zoneQ: zone ? zoneQuality(p, zone, at, "demand", zone.from) : null, supply: ctx.bt ? null : supplyAbove(p, ev, c, at), pa: ctx.bt ? null : priceAction(p, pd, zone) };
  // signal decision
  if (st.trend === -1 && htf !== "Bullish") return Object.assign(base, { signal: "AVOID", why: "Daily structure bearish and Weekly bias not bullish. Wait for a bullish Daily CHoCH." });
  if (!zone) return Object.assign(base, { signal: "WAIT", why: "No valid bullish order block or FVG below price. Wait for a pullback to form a zone." });
  if (st.trend === -1) return Object.assign(base, { signal: "WAIT", why: "Weekly bias bullish but Daily structure still bearish. Wait for a bullish Daily CHoCH before entering the zone." });
  const inZone = c <= zone.hi && c >= zone.lo;
  // The plan (entry, stop, TP1-3) is fixed the first time a zone is seen and reused until the zone is gone,
  // so the levels do not drift from one scan to the next.
  const key = `${ctx.sym}-${zone.t}`, fz = ctx.frozen && ctx.frozen[key];
  let entry, stop, tp1, tp2, tp3, tpSrc, planAt;
  if (fz) { entry = fz.entry; stop = fz.stop; tp1 = fz.tp1; tp2 = fz.tp2; tp3 = fz.tp3; tpSrc = (fz.tpSrc || ["", "", ""]).map(x => TPSRC_EN[x] || x); planAt = fz.createdAt; }
  else {
    entry = (zone.lo + zone.hi) / 2;
    stop = zone.lo - (P.smcStopAtr != null ? P.smcStopAtr : 0.25) * at; if (entry - stop < 0.5 * at) stop = entry - 0.5 * at; if (entry - stop > P.atrMax * at) stop = entry - P.atrMax * at;
    const R0 = entry - stop;
    let dHighs = []; if (pd && pd.n > 30) dHighs = pivUpTo(pd, pd.n - 1).hi.map(x => pd.h[x]).filter(x => x > entry);
    const wHighs = wk ? wk.res : [];
    const levels = [...new Set([...bsl.map(b => b.px), rHi, ...dHighs, ...wHighs])].filter(x => x > c && x >= entry + 0.8 * R0).sort((x, y) => x - y);
    const srcOf = x => bsl.some(b => b.px === x) ? (bsl.find(b => b.px === x).eq ? "Daily equal highs" : "Daily swing high") : x === rHi ? "Daily range high" : dHighs.includes(x) ? "Weekly swing high" : wHighs.includes(x) ? "Monthly swing high" : "measured move";
    tp1 = levels[0] != null ? levels[0] : entry + 1.5 * R0;
    tp2 = levels.find(x => x >= tp1 + 0.5 * R0) || tp1 + Math.max(R0, tp1 - entry);
    tp3 = levels.find(x => x >= tp2 + 0.5 * R0) || tp2 + Math.max(R0, 0.6 * (tp2 - entry));
    tpSrc = [srcOf(tp1), srcOf(tp2), srcOf(tp3)];
    planAt = p.ct[i] + 1;
    // BEI price fractions: entry to the nearest tick, stop and targets rounded down (conservative)
    entry = roundTick(entry, P); stop = floorTick(stop, P); if (stop >= entry) stop = floorTick(entry - tickOf(entry, P), P);
    tp1 = floorTick(tp1, P); tp2 = floorTick(tp2, P); tp3 = floorTick(tp3, P);
    if (tp1 <= entry) tp1 = ceilTick(entry + tickOf(entry, P), P); if (tp2 <= tp1) tp2 = tp1 + tickOf(tp1, P); if (tp3 <= tp2) tp3 = tp2 + tickOf(tp2, P);
  }
  const R = entry - stop;
  const rr = (tp2 - entry) / R;
  const fill = inZone ? c : entry, rrNow = fill > stop ? (tp2 - fill) / (fill - stop) : 0;
  const plan = { key, sym: ctx.sym, zoneLo: zone.lo, zoneHi: zone.hi, zoneT: zone.t, zoneKind, entry, stop, tp1, tp2, tp3, tpSrc, rr, createdAt: planAt };
  const bullCandle = p.c[i] > p.o[i] && (p.c[i] - p.l[i]) > 0.6 * (p.h[i] - p.l[i]);
  // 1H trigger: a 1H CHoCH/BOS or a sweep-and-reclaim after price tags the Daily zone confirms the entry before the Daily candle closes
  const ltf = ctx.p1h ? ltfTrigger(ctx.p1h, zone, at) : null;
  const ltfOk = !!(ltf && ltf.state === "confirmed" && ltf.close <= zone.hi + 0.6 * at && ltf.close >= zone.lo);
  let fillNow = fill, rrNowX = rrNow;
  if (ltfOk && !(inZone && (bullCandle || sweep))) { fillNow = ltf.close; rrNowX = fillNow > stop ? (tp2 - fillNow) / (fillNow - stop) : 0; }
  let signal, why;
  const dist = (c - zone.hi) / c, maxDist = Math.max(2.5 * at / c, 0.08);
  if (!inZone && dist > maxDist) { signal = "WAIT"; why = `Price in ${zoneLoc.toLowerCase()} (${posPct.toFixed(0)}% of range), ${(dist * 100).toFixed(1)}% above the ${zoneKind.toLowerCase()}. The plan applies only if price trades back into the zone.`; }
  else if (rr < P.minRR) { signal = "WAIT"; why = `Planned R:R to TP2 is only ${rr.toFixed(2)} (min ${P.minRR}); setup skipped until a new zone forms.`; }
  else if (inZone && (bullCandle || sweep) && rrNow < P.minRR) { signal = "WAIT"; why = `Confirmation in the zone, but at ${fp(c)} the R:R to TP2 is only ${rrNow.toFixed(2)} (min ${P.minRR}). Do not chase; wait for price to return near the planned entry ${fp(entry)}.`; }
  else if (inZone && (bullCandle || sweep)) { signal = "BUY"; why = `Price inside the ${zoneKind.toLowerCase()} with ${sweep ? "a sell-side liquidity sweep" : "a bullish Daily rejection candle"}.`; }
  else if (ltfOk && rrNowX < P.minRR) { signal = "WAIT"; why = `${ltf.trigger} confirmed in the ${zoneKind.toLowerCase()}, but at ${fp(fillNow)} the R:R to TP2 is only ${rrNowX.toFixed(2)} (min ${P.minRR}). Do not chase.`; }
  else if (ltfOk) { signal = "BUY"; why = `Price tagged the ${zoneKind.toLowerCase()} and the 1H confirmed it (${ltf.trigger}). Entry on the 1H trigger, before the Daily close.`; }
  else if (inZone) { signal = "BUY LIMIT"; why = `Price is in the ${zoneKind.toLowerCase()}; place a limit and wait for a bullish Daily confirmation.`; }
  else { signal = "BUY LIMIT"; why = `Wait for a pullback to the ${zoneKind.toLowerCase()} ${fp(zone.lo)}–${fp(zone.hi)}; invalid on a Daily close below the zone.`; }
  if (P.smcHtfBull && htf !== "Bullish" && signal !== "WAIT") { signal = "WAIT"; why = `Weekly bias ${htf.toLowerCase()}; SMC rules require a bullish Weekly bias.`; }
  if (P.smcBuyOnly && signal === "BUY LIMIT") { signal = "WAIT"; why = inZone ? `Price in the ${zoneKind.toLowerCase()}; wait for a 1H CHoCH, a sweep-and-reclaim or a bullish Daily rejection before entering.` : `Wait for price to reach the ${zoneKind.toLowerCase()} ${fp(zone.lo)}–${fp(zone.hi)}, then a 1H or Daily confirmation.`; }
  if (signal !== "WAIT") { if (bullCandle && inZone && !conf.includes("Bullish rejection candle in zone")) conf.push("Bullish rejection candle in zone"); }
  if (ltfOk) conf.push(`${ltf.trigger} in zone`);
  // BEI: a close locked at ARA has no realistic fill; a close at ARB means the stop may not fill
  let beiWarn = null;
  if (bei && bei.lockedUp && signal !== "WAIT" && signal !== "AVOID") { signal = "WAIT"; why = `Closed at the ARA limit (${fp(bei.ara)}): the buy queue is unlikely to fill. Wait for the next session.`; }
  if (bei && bei.lockedDown && signal === "BUY") { signal = "WAIT"; why = `Closed at the ARB limit (${fp(bei.arb)}): sellers locked the price. Wait for a session that trades freely.`; }
  if (bei && stop < bei.nextArb) beiWarn = `Stop ${fp(stop)} is below tomorrow's ARB ${fp(bei.nextArb)}: a stop-out could take more than one session.`;
  if (bei && tp1 > bei.nextAra) beiWarn = (beiWarn ? beiWarn + " " : "") + `TP1 ${fp(tp1)} is above tomorrow's ARA ${fp(bei.nextAra)}: it needs at least two sessions.`;
  if (bei && bei.nearAra) beiWarn = (beiWarn ? beiWarn + " " : "") + `Close is ${bei.toAra.toFixed(1)}% below today's ARA: do not chase.`;
  let weeklyWarn = null;
  if (wk && wk.nearestRes != null && wk.nearestRes > entry && wk.nearestRes < tp1) weeklyWarn = `Monthly resistance ${fp(wk.nearestRes)} sits before TP1 ${fp(tp1)}: consider taking more profit there.`;
  const sp = base.supply, supplyWarn = sp && sp.lo > entry && sp.lo < tp1 ? `Supply zone ${fp(sp.lo)}–${fp(sp.hi)} (${sp.q && sp.q.fresh ? "fresh" : "tested"}) sits before TP1 ${fp(tp1)}: price may stall there.` : null;
  if (wk && wk.trend === "Bearish" && signal !== "AVOID") weeklyWarn = (weeklyWarn ? weeklyWarn + " " : "") + "Monthly trend is bearish: a counter-trend long, keep size small and targets modest.";
  const ltfUsed = ltfOk && signal === "BUY" && !(inZone && (bullCandle || sweep));
  return Object.assign(base, { signal, why, entry, entryLo: zone.lo, entryHi: zone.hi, stop, tp1, tp2, tp3, tpSrc, rr, rr3: (tp3 - entry) / R, fill: ltfUsed ? fillNow : fill, rrNow: ltfUsed ? rrNowX : rrNow, plan, planNew: !fz, ltf, trigger: ltfUsed ? ltf.trigger : (signal === "BUY" ? (sweep && inZone ? "Daily sweep" : "Daily rejection candle") : null), weeklyWarn, supplyWarn, beiWarn, confidence: Math.min(100, Math.round(100 * conf.length / 10)) });
}

/* ---------- backtest of one signal: same playbook on the stock's own Daily history ---------- */
function windowPrep(p, i, win, P) {
  const a = Math.max(0, i - win + 1), sl = arr => arr.slice(a, i + 1);
  const w = { t: sl(p.t), ct: sl(p.ct), o: sl(p.o), h: sl(p.h), l: sl(p.l), c: sl(p.c), v: sl(p.v), e20: sl(p.e20), e50: sl(p.e50), e200: sl(p.e200), rsi: sl(p.rsi), atr: sl(p.atr), adx: sl(p.adx), bb: sl(p.bb), bbw: sl(p.bbw), atrp: sl(p.atrp), obv: sl(p.obv), vsma: sl(p.vsma) };
  w.n = w.c.length; w.piv = pivotsAll(w.h, w.l, 3); return w;
}
function prepUntil(pd, t) { if (!pd) return null; let k = pd.n - 1; while (k >= 0 && pd.ct[k] >= t) k--; return k < 40 ? null : windowPrep(pd, k, 300); }
function btVerdict(bt, P) {
  if (!bt || !bt.all) return null; const a = bt.all, pf = a.pf == null ? Infinity : a.pf;
  const minN = P.btMinSample || 100;
  if (a.n < minN) return { level: "warn", text: `Small backtest sample (${a.n} of ${minN} trades); information only` };
  if (pf < P.btMinPF) return { level: "block", text: `Backtest negative on this stock: ${a.n} trades, PF ${isFinite(pf) ? pf.toFixed(2) : "∞"}, ${a.avgR.toFixed(2)}R/trade (information only)` };
  return { level: "ok", text: `Backtest positive on this stock: ${a.n} trades, PF ${isFinite(pf) ? pf.toFixed(2) : "∞"}, ${a.avgR.toFixed(2)}R/trade` };
}
function statsOf(tr) {
  const n = tr.length, wins = tr.filter(x => x.r > 0), loss = tr.filter(x => x.r <= 0);
  const gp = wins.reduce((a, x) => a + x.r, 0), gl = -loss.reduce((a, x) => a + x.r, 0);
  let eq = 0, peak = 0, mdd = 0; const curve = [0]; for (const x of tr) { eq += x.r; peak = Math.max(peak, eq); mdd = Math.max(mdd, peak - eq); curve.push(+eq.toFixed(3)); }
  let streak = 0, maxStreak = 0; for (const x of tr) { if (x.r <= 0) { streak++; maxStreak = Math.max(maxStreak, streak); } else streak = 0; }
  return { n, winRate: n ? wins.length / n : 0, avgR: n ? (gp - gl) / n : 0, sumR: gp - gl, pf: gl > 0 ? gp / gl : (gp > 0 ? Infinity : 0), maxDD: mdd, maxLossStreak: maxStreak,
    tp1Rate: n ? tr.filter(x => x.tp1Hit).length / n : 0, avgBars: n ? tr.reduce((a, x) => a + x.bars, 0) / n : 0, curve };
}
// exits follow the execution plan on the cards: part at TP1 then the stop moves to breakeven, part at TP2,
// the SMC runner to TP3; a trailed runner (trend, breakout) is approximated by TP2
const EXIT_MODEL = { smc: { f1: 0.4, f2: 0.4 }, trend: { f1: 0.4, f2: 0.6 }, meanrev: { f1: 0.5, f2: 0.5 }, breakout: { f1: 0.5, f2: 0.5 }, panic: { f1: 0.5, f2: 0.5 } };
function simExit(p, from, end, entry, stop, tp1, tp2, tp3, pb) {
  const m = EXIT_MODEL[pb] || EXIT_MODEL.smc, R = entry - stop;
  let rem = 1, got = 0, cur = stop, stage = 0, j = from, tp1Hit = false;
  const take = (q, px) => { got += q * (px - entry) / R; rem -= q; };
  for (; j < end; j++) {
    // BEI: a bar locked limit-down (high = low, falling) cannot be sold; a gap below the stop fills at the open
    const locked = p.h[j] === p.l[j] && j > 0 && p.c[j] < p.c[j - 1];
    if (p.l[j] <= cur && !locked) { take(rem, Math.min(cur, p.o[j])); break; }
    if (stage === 0 && p.h[j] >= tp1) { take(m.f1, tp1); stage = 1; cur = entry; tp1Hit = true; }
    if (stage === 1 && p.h[j] >= tp2) { const q = tp3 && tp3 > tp2 && m.f1 + m.f2 < 1 ? m.f2 : rem; take(q, tp2); stage = 2; if (rem <= 1e-9) break; }
    if (stage === 2 && tp3 && p.h[j] >= tp3) { take(rem, tp3); break; }
  }
  if (rem > 1e-9) { j = Math.min(p.n - 1, end - 1); take(rem, p.c[j]); }
  return { r: got, j, tp1Hit };
}
function backtestSignal(raw4h, coinDaily, btcPrep, btcTL, sig, cfg, opts = {}) {
  const P = Object.assign({}, DEFAULTS, cfg || {}), now = opts.now || Date.now(), fee = opts.feePct != null ? opts.feePct / 100 : roundTrip(P) / 2;
  const p = prepare(series(raw4h, now), P), pb = sig.playbook, maxHold = pb === "smc" ? 30 : 20;
  const regAtT = t => { let k = btcPrep.n - 1; while (k >= 0 && btcPrep.ct[k] >= t) k--; return k >= 0 ? btcTL.eff[k] : null; };
  const trades = []; const start = pb === "smc" ? 120 : 60;
  for (let i = start; i < p.n - 2; i++) {
    let s = null, fillBar = i, entry, stop, tp1, tp2, tp3 = null;
    if (pb === "smc") {
      const a = smcAnalyze(windowPrep(p, i, 300), prepUntil(coinDaily, p.ct[i] + 1), P, { sym: sig.sym, rsPass: false, regime: regAtT(p.ct[i] + 1) || "Sideways", bt: true });
      if (!a || (a.signal !== "BUY" && a.signal !== "BUY LIMIT")) continue;
      entry = a.entry; stop = a.stop; tp1 = a.tp1; tp2 = a.tp2; tp3 = a.tp3 || null;
      if (a.signal === "BUY LIMIT") { fillBar = -1; for (let j = i + 1; j <= Math.min(p.n - 1, i + 6); j++) { if (p.l[j] <= entry) { fillBar = j; break; } if (p.c[j] < a.entryLo) break; } if (fillBar < 0) { i += 1; continue; } }
      s = true;
    } else {
      const x = setupAt(p, i, pb, P); if (!x || x.rr < P.minRR) continue;
      entry = x.entry; stop = x.stop; tp1 = x.tp1; tp2 = x.tp2; s = true;
    }
    if (!s || !(entry > stop)) continue;
    { const fb = fillBar === i ? i + 1 : fillBar; if (fb < p.n && fb > 0) { const lim = limits(p.c[fb - 1], p.t[fb], P); if (p.l[fb] >= lim.ara) { i = fb; continue; } } }
    const R = entry - stop; let r, j, tp1Hit = false;
    if (fillBar !== i && p.l[fillBar] <= stop) { r = -1; j = fillBar; }
    else { const x = simExit(p, fillBar + (fillBar === i ? 1 : 0), Math.min(p.n, fillBar + maxHold + 1), entry, stop, tp1, tp2, tp3, pb); r = x.r; j = x.j; tp1Hit = x.tp1Hit; }
    r -= 2 * fee * entry / R;
    const reg = regAtT(p.ct[i] + 1);
    trades.push({ t: p.ct[i] + 1, reg, entry, stop, tp2, r: +r.toFixed(3), tp1Hit, bars: Math.max(1, j - fillBar) });
    i = Math.max(i, j);
  }
  const same = trades.filter(x => x.reg === sig.regime);
  return { sym: sig.sym, playbook: pb, regime: sig.regime, from: p.t[0], to: p.ct[p.n - 1] + 1, bars: p.n, feePct: fee * 100, maxHold,
    all: statsOf(trades), same: statsOf(same), trades: trades.slice(-40).reverse(), allTrades: opts.full ? trades : undefined, at: now };
}

// ---------- per-stock backtest: every playbook on the stock's own Daily history (information only) ----------
function backtestCoin(raw4h, coinDaily, btcPrep, btcTL, sym, regime, cfg, opts = {}) {
  const P = Object.assign({}, DEFAULTS, cfg || {}), active = (REGIME[regime] && REGIME[regime].playbooks) || [];
  const order = ["smc", ...active.filter(x => x !== "smc"), ...Object.keys(PB_NAME).filter(x => x !== "smc" && !active.includes(x))];
  let meta = null; const rows = [];
  for (const pb of order) {
    const bt = backtestSignal(raw4h, coinDaily, btcPrep, btcTL, { sym, playbook: pb, regime }, P, opts);
    if (!meta) meta = { from: bt.from, to: bt.to, bars: bt.bars, feePct: bt.feePct };
    rows.push({ playbook: pb, name: PB_NAME[pb], active: active.includes(pb), maxHold: bt.maxHold, all: bt.all, same: bt.same, verdict: btVerdict(bt, P), last: bt.trades.slice(0, 5) });
  }
  return Object.assign({ sym, regime, at: opts.now || Date.now(), minTrades: P.btMinSample || 100, minPF: P.btMinPF, rows }, meta || {});
}

// pooled backtest: the same playbook rules on many stocks, so the sample can reach 100+ trades (information only)
function coinTrades(raw4h, coinDaily, btcPrep, btcTL, sym, cfg, opts = {}) {
  const P = Object.assign({}, DEFAULTS, cfg || {}), out = {};
  for (const pb of Object.keys(PB_NAME)) { const bt = backtestSignal(raw4h, coinDaily, btcPrep, btcTL, { sym, playbook: pb, regime: null }, P, Object.assign({}, opts, { full: true })); out[pb] = bt.allTrades.map(t => ({ t: t.t, reg: t.reg, r: t.r, tp1Hit: t.tp1Hit, bars: t.bars, sym })); }
  return out;
}
function poolStats(byCoin, regime, cfg) {
  const P = Object.assign({}, DEFAULTS, cfg || {}), minN = P.btMinSample || 100, active = (REGIME[regime] && REGIME[regime].playbooks) || [];
  const order = ["smc", ...active.filter(x => x !== "smc"), ...Object.keys(PB_NAME).filter(x => x !== "smc" && !active.includes(x))];
  const stocks = Object.keys(byCoin);
  return order.map(pb => {
    const tr = stocks.flatMap(sym => byCoin[sym][pb] || []).sort((a, b) => a.t - b.t), same = tr.filter(x => x.reg === regime);
    const all = statsOf(tr), sm = statsOf(same), pf = all.pf == null ? Infinity : all.pf;
    const verdict = all.n < minN ? { level: "warn", text: `Sample ${all.n} of ${minN} trades` } : pf < P.btMinPF ? { level: "block", text: `Negative over ${all.n} trades` } : { level: "ok", text: `Positive over ${all.n} trades` };
    const step = Math.max(1, Math.ceil(all.curve.length / 120));
    const nC = stocks.filter(sym => (byCoin[sym][pb] || []).length).length;
    return { playbook: pb, name: PB_NAME[pb], active: active.includes(pb), stocks: nC, stocks: nC,
      all: Object.assign({}, all, { curve: all.curve.filter((_, k) => k % step === 0 || k === all.curve.length - 1) }), same: Object.assign({}, sm, { curve: [] }), verdict };
  });
}

/* ---------- trading plan ---------- */
const TPSRC_EN = { "equal highs Daily": "Daily equal highs", "swing high Daily": "Daily swing high", "high range Daily": "Daily range high", "swing high Daily": "Weekly swing high", "proyeksi": "measured move" };
const PLAN_OLD_DEFAULTS = {};
const PLAN_DEFAULTS = {
  targetMonthlyPct: 3, monthlyLossLimitPct: 6, maxConsecSL: 3, cooldownDays: 2, maxTradesPerDay: 2, minTradesForParamChange: 20,
  goal: "Grow the account consistently with long-only BEI swing trades, small risk per trade, strict IHSG regime discipline and liquid stocks only.",
  routine: "After the close (16:15 UTC+7, data refreshes about 16:40): read alerts, check the IHSG regime, open the dashboard only for a new signal or a position alert.\nBefore 09:00 UTC+7: re-check the plan against the pre-opening price; skip any stock gapping through the zone or near ARA.\nDuring sessions: act only on 1H triggers in a zone; avoid the first 15 minutes of session I.\nFriday after close: weekly review (Weekly candle closed).\nStart of month: monthly review; parameters may only be changed here.",
  checklist: "IHSG regime and playbook aligned, no circuit breaker active\nZone and structure confirmed on the Daily TradingView chart (OB/demand, liquidity)\nNo earnings release, cum-dividend date, RUPS or index rebalancing in the next 2 sessions\nNot on the FCA board, not suspended, no UMA or special notation\nBuy order priced on a valid tick, stop and take-profit planned at the card's lot size\nI accept a loss equal to the risk shown on this card (a gap or ARB lock can exceed it)",
  exec_trend: "Scale in with two limit orders: 50% at the top of the zone, 50% at the EMA. Stop at the card level. At TP1 take 30–50% and move the stop to breakeven. Trail the rest below Weekly swing lows; exit fully on a Weekly close below the 50 EMA.",
  exec_meanrev: "Limit buy in the entry zone. Stop below range support. At TP1 (BB midline) take 50% and move the stop to breakeven. Close the rest at TP2 (range resistance). Exit on a Weekly close below support.",
  exec_breakout: "Enter 50% on the breakout close and 50% on the retest. Stop below the breakout level. At TP1 (measured move) take 50%, trail the rest. Skip if the breakout candle closed near ARA.",
  exec_panic: "Scale in with 3–4 tranches (25% each) from the entry zone down. Stop below the capitulation low. At TP1 (20 EMA) take 50%; close the rest at TP2 (50 EMA).",
  exec_smc: "Enter only on an SMC BUY (price in the zone plus a 1H CHoCH or sweep-and-reclaim, or a bullish Weekly rejection or sweep); no resting limit orders beforehand. Enter at the signal price, in whole lots. Stop and TP1–TP3 follow the card (valid ticks) and stay fixed while the zone is valid. At TP1 sell 40% and move the stop to breakeven; at TP2 sell 40%; run the rest to TP3. Invalid on a Daily close below the zone.",
  haltResetAt: 0
};
function parseWatchlist(x) { const out = []; for (let b of String(x || "").toUpperCase().replace(/\.JK\b/g, "").split(/[^A-Z0-9]+/)) { if (!b || b === BENCH) continue; if (!out.includes(b)) out.push(b); } return out; }
// R of a closed journal row. With the TP1 scale-out ticked (or a TP close without an exit price), the playbook's TP1 share
// is booked at TP1 and the rest at the exit price, matching the execution plan and the backtest
function closedR(j) {
  const exitPx = j.exitPrice != null ? j.exitPrice : j.status === "TP" ? j.tp2 : j.status === "SL" ? j.stop : j.entry;
  const R = j.entry - j.stop, part = j.tp1Taken === true || (j.tp1Taken == null && j.status === "TP" && j.exitPrice == null);
  const f1 = part && j.tp1 > j.entry ? (EXIT_MODEL[j.playbook] || EXIT_MODEL.smc).f1 : 0;
  const ret = f1 * (j.tp1 / j.entry - 1) + (1 - f1) * (exitPx / j.entry - 1);
  return { r: R > 0 ? ret * j.entry / R : 0, pnl: (j.size || 0) * ret, partial: f1 > 0 };
}
const isClosed = j => j.status === "TP" || j.status === "SL" || j.status === "ditutup manual";
function journalStats(journal, from = 0, to = Infinity) {
  const rows = journal.filter(j => isClosed(j) && (j.closedAt || j.loggedAt) >= from && (j.closedAt || j.loggedAt) < to).map(j => Object.assign({ j }, closedR(j)));
  const by = {};
  for (const x of rows) { const k = x.j.playbook + "|" + x.j.regime; const b = by[k] || (by[k] = { playbook: x.j.playbook, regime: x.j.regime, n: 0, wins: 0, sumR: 0, pnl: 0 }); b.n++; if (x.r > 0) b.wins++; b.sumR += x.r; b.pnl += x.pnl; }
  const n = rows.length, wins = rows.filter(x => x.r > 0).length, sumR = rows.reduce((a, x) => a + x.r, 0), pnl = rows.reduce((a, x) => a + x.pnl, 0);
  return { n, wins, winRate: n ? wins / n : 0, avgR: n ? sumR / n : 0, sumR, pnl, byKey: Object.values(by) };
}
function monthStart(t) { const w = wibParts(t); return Date.UTC(w.y, w.m - 1, 1) - 7 * 3600e3; }
function planStatus(journal, plan, modal, now = Date.now()) {
  const p = Object.assign({}, PLAN_DEFAULTS, plan || {});
  const reasons = []; let halted = false, until = null;
  const closed = journal.filter(isClosed).sort((a, b) => (a.closedAt || a.loggedAt) - (b.closedAt || b.loggedAt));
  let streak = 0, lastSL = 0;
  for (let k = closed.length - 1; k >= 0; k--) { const j = closed[k]; if ((j.closedAt || j.loggedAt) <= (p.haltResetAt || 0)) break; if (closedR(j).r < 0) { streak++; lastSL = Math.max(lastSL, j.closedAt || j.loggedAt); } else break; }
  if (streak >= p.maxConsecSL) { const end = lastSL + p.cooldownDays * 864e5; if (now < end) { halted = true; until = end; reasons.push(`${streak} consecutive losses (limit ${p.maxConsecSL}); ${p.cooldownDays}-day cooldown, or save a review to resume`); } }
  const ms = monthStart(now), month = journalStats(journal, ms, Infinity);
  const monthPct = modal ? 100 * month.pnl / modal : 0;
  if (monthPct <= -p.monthlyLossLimitPct) { halted = true; const w = wibParts(now); until = Date.UTC(w.m === 12 ? w.y + 1 : w.y, w.m === 12 ? 0 : w.m, 1) - 7 * 3600e3; reasons.push(`Month-to-date loss ${monthPct.toFixed(1)}% hit the ${p.monthlyLossLimitPct}% limit; trading halted until next month`); }
  const dayStart = Date.parse(dayKey(now) + "T00:00:00+07:00");
  const takenToday = journal.filter(j => j.takenAt && j.takenAt >= dayStart).length;
  const dayFull = takenToday >= p.maxTradesPerDay;
  const sinceParam = journal.filter(j => isClosed(j) && (j.closedAt || 0) >= (p.paramChangedAt || 0)).length;
  return { halted, until, reasons, streak, monthPct, monthR: month.sumR, monthN: month.n, takenToday, dayFull, targetPct: p.targetMonthlyPct, sinceParam, canChangeParams: sinceParam >= p.minTradesForParamChange, plan: p };
}

/* ---------- IDX modules ---------- */
/* Flow proxy (stand-in for bandarmology): accumulation/distribution read from price and traded value only.
   It is NOT broker summary or foreign flow (not available for free); treat it as weak evidence. */
function flowProxy(p, j) {
  if (j == null) j = p.n - 1; if (j < 45) return null;
  let mfv = 0, vs = 0, upV = 0, dnV = 0, acc = 0, dist = 0; const va = avg(p.v.slice(j - 40, j - 20)) || avg(p.v.slice(0, j)) || 0;
  for (let k = j - 19; k <= j; k++) { const rng = p.h[k] - p.l[k], mfm = rng > 0 ? ((p.c[k] - p.l[k]) - (p.h[k] - p.c[k])) / rng : 0; mfv += mfm * p.v[k]; vs += p.v[k];
    if (p.c[k] > p.c[k - 1]) { upV += p.v[k]; if (va && p.v[k] > va) acc++; } else if (p.c[k] < p.c[k - 1]) { dnV += p.v[k]; if (va && p.v[k] > va) dist++; } }
  const cmf = vs ? mfv / vs : 0, udr = dnV ? upV / dnV : (upV ? 3 : 1), v20 = avg(p.v.slice(j - 19, j + 1)), vz = va ? v20 / va : 1;
  const obvUp = p.obv[j] > p.obv[j - 20], prUp = p.c[j] > p.c[j - 20];
  let score = 50 + 100 * cmf + 4 * (acc - dist) + 12 * Math.max(-1, Math.min(1, Math.log(udr))) + (obvUp ? 5 : -5);
  score = Math.round(Math.max(0, Math.min(100, score)));
  const label = score >= 62 ? "Accumulation" : score <= 38 ? "Distribution" : "Neutral";
  const why = [`CMF(20) ${cmf >= 0 ? "+" : ""}${cmf.toFixed(2)}`, `${acc} up-days vs ${dist} down-days on above-average value`, `up/down value ${udr.toFixed(2)}×`, `20D value ${vz.toFixed(2)}× the prior 20D`];
  if (obvUp && !prUp) why.push("OBV rising while price is flat or lower (possible accumulation)");
  if (!obvUp && prUp) why.push("OBV falling while price rises (possible distribution)");
  return { score, label, cmf, acc, dist, udr, vz, obvUp, why };
}
/* Sector rotation (RRG-style): average RS score vs IHSG and its 5-day change, per sector */
function sectorRotation(rs) {
  const by = {};
  for (const r of rs) { const k = r.sector; if (!k) continue; const b = by[k] || (by[k] = { name: k, n: 0, sum: 0, sum5: 0, n5: 0, d30: 0, above: 0, members: [] }); b.n++; b.sum += r.score; b.d30 += r.d30 || 0; if (r.score5 != null) { b.sum5 += r.score5; b.n5++; } if (r.aboveE50) b.above++; b.members.push(r); }
  const out = Object.values(by).filter(b => b.n >= 2).map(b => { const score = b.sum / b.n, s5 = b.n5 ? b.sum5 / b.n5 : score, delta = score - s5;
    const status = score >= 0 && delta >= 0 ? "Leading" : score < 0 && delta >= 0 ? "Improving" : score >= 0 ? "Weakening" : "Lagging";
    return { name: b.name, n: b.n, score, delta, d30: b.d30 / b.n, breadth: 100 * b.above / b.n, status, top: b.members.sort((x, y) => y.score - x.score).slice(0, 3).map(m => m.sym) }; })
    .sort((a, b) => b.score - a.score);
  out.forEach((s, k) => { s.rank = k + 1; s.leading = s.status === "Leading" && k < Math.max(1, Math.ceil(out.length / 3)); });
  return out;
}
/* Fundamental quality gate (hard filter) and notes. Data: yfinance (quarterly-ish, may lag). */
function fundCheck(f, P) {
  if (!f) return { ok: true, known: false, notes: [] };
  const notes = []; let ok = true, why = null;
  if (P.fundFilter && f.bvps != null && f.bvps <= 0) { ok = false; why = "Negative equity (book value ≤ 0)"; }
  if (f.pe == null && f.eps != null && f.eps < 0) notes.push("Loss-making (negative EPS)");
  if (f.der != null && f.der > 300) notes.push(`High leverage (D/E ${Math.round(f.der)}%)`);
  if (f.roe != null && f.roe < 0) notes.push(`Negative ROE (${(f.roe * 100).toFixed(1)}%)`);
  return { ok, why, known: true, notes };
}

/* ---------- full scan ---------- */
async function scan(provider, cfg, ctx = {}, onProgress = () => {}) {
  const P = Object.assign({}, DEFAULTS, cfg || {});
  const now = ctx.now || Date.now();
  const journal = ctx.journal || [];
  const messages = [];
  const warnings = [];
  const H = "TRADESYS EDGE IDX";

  onProgress(0.03, "Loading IHSG…");
  const bdR = await provider.klines(BENCH, "1d", 1300);
  const btc = prepare(series(bdR, now), P), btc4 = btc;
  if (btc.n < 220) throw { code: "tool_error", message: "IHSG history too short (" + btc.n + " daily bars)", retryable: true };
  const tl = regimeTimeline(btc, P), i = btc.n - 1;
  const lastRaw = tl.raw[i], effReg = tl.eff[i];
  const confirmed = lastRaw && lastRaw.reg === effReg;
  const effRaw = confirmed ? lastRaw : [...tl.raw].reverse().find(r => r && r.reg === effReg) || lastRaw;
  const j4 = i;
  const h4 = btc.c[j4] > btc.e50[j4] && btc.e20[j4] > btc.e50[j4] ? "Up" : btc.c[j4] < btc.e50[j4] && btc.e20[j4] < btc.e50[j4] ? "Down" : "Mixed";
  const v20 = vAvg(btc, i), low20 = Math.min(...btc.l.slice(i - 20, i)), dayChg = btc.c[i] / btc.c[i - 1] - 1;
  const brake = btc.c[i] < low20 && (v20 > 0 ? btc.v[i] >= P.emergVolMult * v20 : dayChg <= -0.02) ? { volX: v20 > 0 ? btc.v[i] / v20 : null, low20, close: btc.c[i] } : null;
  const cfgR = REGIME[effReg];
  const regime = { reg: effReg, why: effRaw.why, weak: !!effRaw.weak, confirmed, lastRaw: lastRaw.reg, facts: effRaw.facts, h4, h4reg: null,
    ethbtc: null, breadth: null, dominance: null, candleClose: btc.ct[i] + 1, cfg: cfgR };
  let s0 = i; while (s0 > 0 && tl.eff[s0 - 1] === effReg) s0--; regime.since = btc.t[s0];
  const regimeChanged = ctx.prevRegime && ctx.prevRegime !== effReg ? { from: ctx.prevRegime, to: effReg } : null;
  if (regimeChanged) messages.push({ kind: "regime", text: `🔄 ${H} · IHSG REGIME CHANGE: ${regName(regimeChanged.from)} → ${regName(effReg)}\nWhy: ${effRaw.why}\nPlaybook: ${cfgR.label}\nMax exposure: ${Math.round(cfgR.cap * 100)}% · max ${cfgR.maxPos} positions` });
  if (brake) messages.push({ kind: "brake", text: `🚨 ${H} · CIRCUIT BREAKER: IHSG close ${fp(btc.c[i])} below the 20-day low (${fp(low20)})${brake.volX ? ` on ${brake.volX.toFixed(1)}× average volume` : ` (${(dayChg * 100).toFixed(1)}% today)`}.\nTighten stops or exit weak positions; no new entries until the index stabilises.` });

  // universe
  onProgress(0.08, "Building the BEI universe…");
  const tick = await provider.tickers();
  const fund = (provider.fundamentals ? await provider.fundamentals().catch(() => null) : null) || {};
  const EXCL = new Set(parseWatchlist(P.exclude)), UMA = new Set(parseWatchlist(P.uma));
  const WL = parseWatchlist(P.watchlist), listMode = P.scanMode === "list" && WL.length > 0;
  const tickSet = new Set(tick.map(t => t.symbol)), listMissing = listMode ? WL.filter(b => !tickSet.has(b)) : [];
  const excluded = listMissing.map(b => ({ sym: b, why: "Watchlist: no data for this code (add it to config/universe.txt)" }));
  const uni = (listMode ? tick.filter(t => WL.includes(t.symbol)) : tick.filter(t => {
      const s = t.symbol; if (s === BENCH) return false;
      if (EXCL.has(s)) { excluded.push({ sym: s, why: "Excluded (FCA / suspended / user list)" }); return false; }
      if (+t.quoteVolume < P.minValB * 1e9) return false;
      if (+t.lastPrice < P.minPrice) { excluded.push({ sym: s, why: `Price below Rp${P.minPrice}` }); return false; }
      return true; }))
    .filter(t => t.symbol !== BENCH).sort((a, b) => b.quoteVolume - a.quoteVolume).slice(0, Math.min(P.top > 0 ? P.top : Infinity, ctx.maxPairs > 0 ? ctx.maxPairs : Infinity));
  const uniAll = tick.filter(t => t.symbol !== BENCH).length;
  const qv = Object.fromEntries(uni.map(t => [t.symbol, +t.quoteVolume]));
  const lastPx = Object.fromEntries(tick.map(t => [t.symbol, +t.lastPrice]));
  const watchSyms = new Set(journal.filter(j => OPEN_STATUSES.includes(j.status)).map(j => j.sym));
  for (const s of watchSyms) if (qv[s] == null) { const t = tick.find(x => x.symbol === s); if (t) qv[s] = +t.quoteVolume; }
  const dailySyms = [...new Set([...uni.map(t => t.symbol), ...watchSyms])].filter(s => s !== BENCH);

  const dailyRaw = await pool(dailySyms, ctx.concurrency || 6, async sym => ({ sym, p: prepare(series(await provider.klines(sym, "1d", 700), now), P) }),
    (n, tot) => onProgress(0.1 + 0.55 * n / tot, `Scanning Daily ${n}/${tot} stocks…`));
  const daily = {}; let failed = 0;
  dailyRaw.forEach(x => { if (!x || x.error) { failed++; return; } daily[x.sym] = x.p; });
  daily[BENCH] = btc;
  if (failed) warnings.push(`${failed} stocks failed to load and were skipped.`);
  if (failed === dailySyms.length && failed) throw dailyRaw[0].error;

  // RS vs IHSG
  const btcMap = new Map(btc.t.map((t, q) => [dayKey(t), btc.c[q]]));
  const bAt = (t) => btcMap.get(dayKey(t));
  const rs = [];
  let adv = 0, dec = 0, above = 0, cntB = 0;
  for (const t of uni) {
    const sym = t.symbol; const p = daily[sym];
    if (!p || p.n < P.minListingDays) { if (p) excluded.push({ sym, why: `Short history (${p.n} days < ${P.minListingDays})` }); continue; }
    const c = p.c, j = p.n - 1;
    // stale: no trading in the last 5 sessions
    if (p.t[j] < btc.t[i] - 7 * DAY) { excluded.push({ sym, why: "No recent trading (stale, possibly suspended)" }); continue; }
    { const w = c.slice(-20); if (Math.max(...w) === Math.min(...w)) { excluded.push({ sym, why: "Price did not move in 20 sessions (illiquid / suspended)" }); continue; } }
    const f = fund[sym] || null, fc = fundCheck(f, P);
    if (!fc.ok) { excluded.push({ sym, why: fc.why }); continue; }
    cntB++; if (c[j] > p.e50[j]) above++; if (c[j] > c[j - 1]) adv++; else if (c[j] < c[j - 1]) dec++;
    const rel = (n, k = j) => { if (k - n < 0) return null; const b1 = bAt(p.t[k]), b0 = bAt(p.t[k - n]); if (b1 == null || b0 == null) return null; return (c[k] / c[k - n] - 1) * 100 - (b1 / b0 - 1) * 100; };
    const d7 = rel(P.rsD1), d30 = rel(P.rsD2), d90 = rel(P.rsD3);
    if (d7 == null || d30 == null) continue;
    const score = P.rsW30 * d30 + P.rsW7 * d7 + P.rsW90 * (d90 == null ? d30 : d90);
    const score5 = (() => { const k = j - 5; const a = rel(P.rsD2, k), b = rel(P.rsD1, k), cc = rel(P.rsD3, k); if (a == null || b == null) return null; return P.rsW30 * a + P.rsW7 * b + P.rsW90 * (cc == null ? a : cc); })();
    const early = earlyFeatures(p, j);
    const ratio = p.t.map((tt, q) => { const b = bAt(tt); return b ? c[q] / b : null; }).filter(v => v != null);
    const rp = { h: ratio, l: ratio, n: ratio.length }; rp.piv = pivotsAll(ratio, ratio, 3);
    const rStruct = structureAt(rp, ratio.length - 1);
    const re = ema(ratio, 20), m = ratio.length - 1;
    const ratioUp = rStruct === "HH-HL" || (m > 25 && ratio[m] > re[m] && re[m] > re[m - 5]);
    const fl = P.flowOn ? flowProxy(p, j) : null;
    const bei = beiFacts(p, P);
    rs.push({ sym, d7, d30, d90, score, score5, early, ratioUp, ratioStruct: rStruct, aboveE50: c[j] > p.e50[j], obvUp: p.obv[j] > p.obv[j - 10], qv: qv[sym],
      float: f && f.floatPct != null ? f.floatPct / 100 : null, sector: f && f.sector ? f.sector : null, fund: f, fundNotes: fc.notes, flow: fl, bei, uma: UMA.has(sym), chg: bei ? bei.chg : null });
  }
  regime.breadth = cntB ? { pct: 100 * above / cntB, adv, dec, n: cntB } : null;
  regime.ethbtc = regime.breadth ? { up: regime.breadth.pct >= 50, last: regime.breadth.pct } : null;
  rs.sort((a, b) => b.score - a.score); rs.forEach((r, q) => r.rank = q + 1);
  const topN = Math.max(1, Math.ceil(rs.length * P.rsTopPct / 100)), cut = listMode ? 0 : rs.length ? rs[topN - 1].score : 0;
  rs.forEach(r => { r.top = listMode ? r.score > 0 : r.rank <= topN; });
  // Early watch (pre-breakout): stocks not yet in the RS top showing signs of starting to outperform
  { const by5 = rs.filter(r => r.score5 != null).sort((a, b) => b.score5 - a.score5); by5.forEach((r, q) => { r.rank5 = q + 1; });
    const L = rs.length, L5 = by5.length, pc = (rk, n) => n > 1 ? 1 - (rk - 1) / (n - 1) : 0.5;
    for (const r of rs) { const f = r.early || {}; const pNow = pc(r.rank, L), p5 = r.rank5 ? pc(r.rank5, L5) : null;
      f.rsAccel = p5 != null && pNow - p5 >= 0.3 && pNow >= 0.5 && !r.top;
      f.flowAcc = !!(r.flow && r.flow.label === "Accumulation");
      const sc = (f.rsAccel ? 30 : 0) + (f.volNoPrice ? 20 : 0) + (f.baseBreak ? 20 : 0) + (f.squeeze ? 10 : 0) + (f.obvDiv ? 10 : 0) + (f.flowAcc ? 10 : 0);
      const why = [];
      if (f.rsAccel) why.push(`RS rank #${r.rank5} → #${r.rank} in 5 sessions`);
      if (f.volNoPrice) why.push(`Value ${f.volX.toFixed(1)}× average without a big price move`);
      if (f.baseBreak) why.push(`Breakout from a ${f.baseDays}-session base on ${f.bbVolX.toFixed(1)}× value`);
      if (f.squeeze) why.push(`Volatility squeeze (BB width in the lowest ${Math.round(f.bbPct)}%) above EMA50`);
      if (f.obvDiv) why.push("OBV at a 30-session high while price is below its high");
      if (f.flowAcc) why.push(`Flow proxy: accumulation (score ${r.flow.score})`);
      if (r.bei && r.bei.nearAra) why.push("⚠️ closed near ARA: do not chase");
      r.earlyScore = r.top ? 0 : sc; r.earlyWhy = why; } }
  rs.forEach(r => { r.floatOk = r.float == null ? null : r.float * 100 >= P.minFloat; r.pass = r.top && r.ratioUp && r.aboveE50 && r.obvUp && r.floatOk !== false; });
  // sector rotation
  const sectors = P.sectorOn ? sectorRotation(rs) : [];
  const secOf = name => sectors.find(s => s.name === name) || null;
  rs.forEach(r => { const s = secOf(r.sector); r.sectorStatus = s ? s.status : null; r.sectorLeading = !!(s && s.leading); });

  const earlyMovers = rs.filter(r => !r.top && r.earlyScore >= 35).sort((a, b) => b.earlyScore - a.earlyScore || a.rank - b.rank).slice(0, 12)
    .map(r => ({ sym: r.sym, score: r.earlyScore, tier: r.earlyScore >= 60 ? "Strong" : r.earlyScore >= 45 ? "Building" : "Early", why: r.earlyWhy, rank: r.rank, rank5: r.rank5 || null, rsScore: r.score, qv: r.qv, d7: r.d7, d30: r.d30, sector: r.sector }));

  onProgress(0.68, "Running backtests…");
  const bt = backtest(Object.keys(daily).filter(s => s !== BENCH).map(s => daily[s]), btc, tl, P);

  // candidates → Daily SMC / playbooks (bias: Weekly)
  let cands = rs.filter(r => r.pass).map(r => ({ sym: r.sym, rank: r.rank, score: r.score }));
  const earlyWatch = earlyMovers.filter(e => e.score >= 45 && !cands.some(c => c.sym === e.sym)).slice(0, 8).map(e => e.sym);
  const listWatch = listMode ? rs.filter(r => !cands.some(c => c.sym === r.sym) && !earlyWatch.includes(r.sym)).map(r => r.sym) : [];
  const h4Syms = [...new Set([...cands.map(c => c.sym), ...[...watchSyms].filter(s => daily[s]), ...earlyWatch, ...listWatch])];
  const wRaw = await pool(h4Syms, ctx.concurrency || 6, async sym => ({ sym, p: prepare(series(await provider.klines(sym, "1w", 400), now), P) }),
    (n, tot) => onProgress(0.72 + 0.12 * n / tot, `Checking Weekly bias ${n}/${tot}…`));
  const h4d = {}, weekly = {}; for (const s of h4Syms) if (daily[s]) h4d[s] = daily[s];
  wRaw.forEach(x => { if (x && !x.error) weekly[x.sym] = x.p; });
  const ctxOf = sym => { const r0 = rs.find(r => r.sym === sym) || {}; return { sector: r0.sector ? Object.assign({ name: r0.sector }, secOf(r0.sector) || {}) : null, flow: r0.flow || null, fund: r0.fund || null }; };
  const need1h = h4Syms.filter(sym => { const p = h4d[sym]; if (!p) return false; try { const a0 = smcAnalyze(p, weekly[sym], P, { sym, rsPass: false, regime: effReg, frozen: ctx.frozen || {}, bt: true }); return !!(a0 && a0.zone && a0.signal !== "AVOID" && a0.price <= a0.zone.hi + a0.atr && a0.price >= a0.zone.lo - 0.5 * a0.atr); } catch (e) { return false; } });
  const h1d = {};
  if (need1h.length) { const h1Raw = await pool(need1h, ctx.concurrency || 6, async sym => ({ sym, p: prepare(series(await provider.klines(sym, "1h", 400), now), P) }), (n, tot) => onProgress(0.86, `Checking 1H triggers ${n}/${tot}…`)); h1Raw.forEach(x => { if (x && !x.error && x.p.n >= 60) h1d[x.sym] = x.p; }); }
  const smc = [];
  for (const c of cands) { const p = h4d[c.sym]; if (!p) continue; try { const a = smcAnalyze(p, weekly[c.sym], P, Object.assign({ sym: c.sym, rsRank: c.rank || null, rsPass: !!c.rank, regime: effReg, frozen: ctx.frozen || {}, p1h: h1d[c.sym] }, ctxOf(c.sym))); if (a) { a.qv = qv[c.sym] != null ? qv[c.sym] : null; smc.push(a); } } catch (e) { warnings.push(`SMC analysis failed for ${c.sym}.`); } }
  for (const sym of listWatch) { const p = h4d[sym]; if (!p) continue; try { const r0 = rs.find(r => r.sym === sym), a = smcAnalyze(p, weekly[sym], P, Object.assign({ sym, rsRank: null, rsPass: false, regime: effReg, frozen: {}, p1h: h1d[sym] }, ctxOf(sym))); if (a) { a.qv = qv[sym] != null ? qv[sym] : null; a.watchOnly = true; a.rsRank = r0 ? r0.rank : null;
      const why = r0 && r0.score <= 0 ? "underperforming IHSG" : "RS filters not met (stock/IHSG structure, EMA50, OBV or free float)";
      if (a.signal === "BUY" || a.signal === "BUY LIMIT") { a.setup = a.signal; a.signal = "WAIT"; a.why = `Watchlist only, ${why}: no signal is issued. SMC setup would be ${a.setup}: ${a.why}`; }
      else a.why = `Watchlist only, ${why}. ${a.why}`;
      smc.push(a); } } catch (e) { warnings.push(`SMC ${sym}: ${e.message}`); } }
  const earlySmc = [];
  for (const sym of earlyWatch) { const p = h4d[sym]; if (!p) continue; try { const a = smcAnalyze(p, weekly[sym], P, Object.assign({ sym, rsRank: null, rsPass: false, regime: effReg, frozen: {}, p1h: h1d[sym] }, ctxOf(sym))); if (a) { a.qv = qv[sym] != null ? qv[sym] : null; a.early = true; earlySmc.push(a); } } catch (e) { warnings.push(`SMC ${sym}: ${e.message}`); } }
  const taken = journal.filter(j => j.status === "diambil");
  const pending = journal.filter(j => j.status === "baru" && (!j.validUntil || now <= j.validUntil));
  const usedUsd = taken.reduce((s, j) => s + (+j.size || 0), 0), pendingUsd = pending.reduce((s, j) => s + (+j.size || 0), 0);
  const capUsd = P.modal * cfgR.cap;
  const dd = journalDrawdown(journal, P.modal);
  const ddMode = dd.curPct >= P.ddLimit ? 0.5 : 1;
  const existingIds = new Set(journal.map(j => j.id));
  const signals = [], rejected = [];
  const evRisk = eventRisk(ctx.macro || [], now, P);
  let freeUsd = Math.max(0, capUsd - usedUsd - pendingUsd), slots = Math.max(0, cfgR.maxPos - taken.length - pending.length);
  const dRet = sym => { const p = daily[sym]; if (!p) return null; const r = []; for (let q = Math.max(1, p.n - 30); q < p.n; q++) r.push(p.c[q] / p.c[q - 1] - 1); return r; };
  const raw = [];
  const sid = (t, code, pb) => `SIG-${dayKey(t).replace(/-/g, "")}-${code}-${pb}`;
  for (const c of cands) {
    const p = h4d[c.sym]; if (!p) continue; const q = p.n - 1;
    for (const pb of cfgR.playbooks) {
      const s = setupAt(p, q, pb, P); if (!s) continue;
      s.entry = roundTick(s.entry, P); s.stop = floorTick(s.stop, P); s.tp1 = floorTick(s.tp1, P); s.tp2 = floorTick(s.tp2, P);
      if (!(s.entry > s.stop) || !(s.tp2 > s.entry)) continue; s.rr = (s.tp2 - s.entry) / (s.entry - s.stop);
      const r0 = rs.find(r => r.sym === c.sym) || {};
      Object.assign(s, { sym: c.sym, rsRank: c.rank || null, rsScore: c.score != null ? c.score : null, candle: p.ct[q] + 1, regime: effReg, bei: r0.bei || null, sector: r0.sector || null, flow: r0.flow ? { score: r0.flow.score, label: r0.flow.label } : null });
      if (r0.sectorLeading) s.reasons.push(`Sector leading (${r0.sector})`);
      if (r0.flow && r0.flow.label === "Accumulation") s.reasons.push("Flow proxy: accumulation");
      s.id = sid(s.candle, s.sym, s.playbook);
      s.validUntil = addTradingDays(s.candle, P.validBars, P);
      raw.push(s);
    }
  }
  for (const a of smc) {
    if (a.signal !== "BUY" && a.signal !== "BUY LIMIT") continue;
    const buyNow = a.signal === "BUY";
    raw.push({ id: `SMC-${a.sym}-${dayKey(a.zone.t).replace(/-/g, "")}`, sym: a.sym, playbook: "smc", regime: effReg, rsRank: a.rsRank,
      rsScore: (rs.find(r => r.sym === a.sym) || {}).score ?? null, entry: buyNow ? a.fill : a.entry, zone: [a.entryLo, a.entryHi], stop: a.stop, tp1: a.tp1, tp2: a.tp2,
      tp3: `${fp(a.tp3)} (${a.tpSrc[2]})`, tp3px: a.tp3, rr: buyNow ? a.rrNow : a.rr, confidence: a.confidence, reasons: a.confluences, notes: [a.signal + ": " + a.why, ...(a.weeklyWarn ? [a.weeklyWarn] : []), ...(a.beiWarn ? [a.beiWarn] : [])],
      candle: a.candle, validUntil: addTradingDays(a.candle, P.validBars, P), atr: a.atr, smcSignal: a.signal, planKey: a.plan.key,
      trigger: a.trigger || null, stop1h: a.ltf && a.ltf.stop1h != null && a.trigger && /^1H/.test(a.trigger) ? floorTick(a.ltf.stop1h, P) : null, weeklyWarn: a.weeklyWarn || null, weeklyTrend: a.weekly ? a.weekly.trend : null, zoneQ: a.zoneQ ? a.zoneQ.text : null, supplyWarn: a.supplyWarn || null,
      beiWarn: a.beiWarn || null, bei: a.bei || null, sector: a.sector ? a.sector.name : null, flow: a.flow ? { score: a.flow.score, label: a.flow.label } : null });
  }
  raw.sort((a, b) => b.confidence - a.confidence || b.rr - a.rr);
  const activeSym = new Set(journal.filter(j => j.status === "diambil" || (j.status === "baru" && (!j.validUntil || now <= j.validUntil))).map(j => j.sym));
  const usedSym = new Set();
  const btCache = {};
  for (const s of raw) {
    const mult = cfgR.mult * ddMode; s.notes = s.notes || [];
    if (existingIds.has(s.id)) { const j = journal.find(x => x.id === s.id); if (j && (j.status === "diambil" || j.status === "baru")) { usedSym.add(s.sym); } continue; }
    if (activeSym.has(s.sym) || usedSym.has(s.sym)) { rejected.push({ sym: s.sym, playbook: s.playbook, why: "Stock already has an active signal or open position (one plan per stock)" }); continue; }
    if (s.bei && s.bei.lockedUp) { rejected.push({ sym: s.sym, playbook: s.playbook, why: `Closed at ARA (${fp(s.bei.ara)}): no realistic fill` }); continue; }
    if (s.rr < P.minRR) { rejected.push({ sym: s.sym, playbook: s.playbook, why: `R:R ${s.rr.toFixed(2)} below the ${P.minRR} minimum` }); continue; }
    if ((s.tp1 / s.entry - 1) < 3 * roundTrip(P)) { rejected.push({ sym: s.sym, playbook: s.playbook, why: `TP1 is less than 3× the round-trip cost (${(roundTrip(P) * 100).toFixed(2)}%)` }); continue; }
    if (slots <= 0) { rejected.push({ sym: s.sym, playbook: s.playbook, why: `Max ${cfgR.maxPos} positions for the ${regName(effReg)} regime reached (${taken.length} open + ${pending.length} pending signal${pending.length === 1 ? "" : "s"})` }); continue; }
    if (freeUsd <= 0) { rejected.push({ sym: s.sym, playbook: s.playbook, why: `Exposure cap of ${Math.round(cfgR.cap * 100)}% for the ${regName(effReg)} regime reached (open positions + pending signals)` }); continue; }
    const myRet = dRet(s.sym); let corrWith = null;
    for (const t of [...taken, ...pending, ...signals]) { if (t.sym === s.sym) { corrWith = t.sym; break; } const r2 = dRet(t.sym); if (myRet && r2 && corr(myRet, r2) > P.corrMax) { corrWith = t.sym; break; } }
    if (corrWith) { rejected.push({ sym: s.sym, playbook: s.playbook, why: `Correlation > ${P.corrMax} with ${taken.some(t => t.sym === corrWith) ? "open position" : pending.some(t => t.sym === corrWith) ? "pending signal" : "new signal"} ${corrWith} (counts as one position)` }); continue; }
    if (ctx.btFilter !== false) {
      try {
        const k = s.sym + "|" + s.playbook;
        if (!btCache[k]) { const r4 = await provider.klines(s.sym, "1d", 1300); btCache[k] = backtestSignal(r4, weekly[s.sym] || null, btc, tl, s, P, { now }); }
        const b = btCache[k], strip = x => ({ n: x.n, winRate: x.winRate, avgR: x.avgR, sumR: x.sumR, pf: isFinite(x.pf) ? x.pf : null, maxDD: x.maxDD, maxLossStreak: x.maxLossStreak, tp1Rate: x.tp1Rate });
        s.btSignal = { at: b.at, all: strip(b.all), same: strip(b.same), from: b.from, to: b.to };
        s.btVerdict = btVerdict(s.btSignal, P);
      } catch (e) { s.notes.push("Stock backtest unavailable on this scan"); }
    }
    let size = (P.modal * (P.risk / 100) * mult) / ((s.entry - s.stop) / s.entry);
    if (ddMode < 1) s.notes.push(`Journal drawdown ${dd.curPct.toFixed(1)}% ≥ ${P.ddLimit}%: half size`);
    if (effReg === "Downtrend") s.notes.push("IHSG downtrend regime: half size (RS exception)");
    if (evRisk.sizeMult < 1) { size *= evRisk.sizeMult; const e0 = evRisk.active[0]; s.notes.push(`Event risk: US ${e0.title} ${inHours(e0.at, now)} — size ×${evRisk.sizeMult}`); }
    if (UMA.has(s.sym)) { size *= P.umaSizeMult; s.notes.push(`UMA / special notation flag: size ×${P.umaSizeMult}`); }
    if (size > freeUsd) { size = freeUsd; s.notes.push("Size capped by remaining regime exposure"); }
    const liqMax = qv[s.sym] ? qv[s.sym] * P.liqCap / 100 : Infinity;
    if (size > liqMax) { size = liqMax; s.notes.push(`Size capped at ${P.liqCap}% of the 20-day average traded value`); }
    const lots = Math.floor(size / (s.entry * P.lot));
    if (lots < 1) { rejected.push({ sym: s.sym, playbook: s.playbook, why: `Position below 1 lot at this risk (1 lot = Rp${fp(s.entry * P.lot)})` }); continue; }
    size = lots * P.lot * s.entry;
    s.lots = lots; s.shares = lots * P.lot;
    s.size = size; s.sizePct = 100 * size / P.modal; s.riskUsd = size * (s.entry - s.stop) / s.entry; s.mult = mult;
    s.isNew = true;
    s.qv = qv[s.sym] != null ? qv[s.sym] : null; signals.push(s); usedSym.add(s.sym); freeUsd -= size; slots--;
  }
  for (const s of signals.filter(x => x.isNew)) messages.push({ kind: "signal", text: signalText(s) });

  const zoneWatch = [];
  for (const a of smc) {
    if (!a.zone || a.signal === "BUY" || a.signal === "AVOID") continue;
    const inZone = a.price <= a.zone.hi && a.price >= a.zone.lo, dist = (a.price - a.zone.hi) / a.price;
    zoneWatch.push({ sym: a.sym, lo: a.zone.lo, hi: a.zone.hi, t: a.zone.t, kind: a.zoneKind, price: a.price, inZone, distPct: dist * 100, signal: a.signal });
    if (inZone && !a.watchOnly) messages.push({ kind: "zone", id: `zone-${a.sym}-${a.zone.t}`, text: `📍 ${H} · ${a.sym} entered the ${a.zoneKind} ${fp(a.zone.lo)}–${fp(a.zone.hi)} (price ${fp(a.price)}).\nNot a signal yet: wait for a 1H CHoCH or sweep-and-reclaim, or a bullish Daily rejection or sell-side sweep, then check the plan in the Analysis tab.` });
  }
  const positions = [];
  for (const jr of journal.filter(j => j.status === "diambil")) {
    const px = lastPx[jr.sym]; if (px == null) continue;
    const R = jr.entry - jr.stop, units = (jr.size || 0) / jr.entry, p4 = h4d[jr.sym] || daily[jr.sym];
    let trail = null, trailT = null;
    if (p4) { const q = p4.n - 1, lows = pivUpTo(p4, q).lo.filter(k => p4.t[k] > (jr.takenAt || jr.candle || 0) - DAY); const k = lows[lows.length - 1]; if (k != null) { const lvl = floorTick(p4.l[k] - 0.25 * p4.atr[q], P); if (lvl > jr.stop && lvl < px) { trail = lvl; trailT = p4.t[k]; } } }
    const hitTp1 = px >= jr.tp1 || (jr.hits && jr.hits.tp1);
    if (trail != null && trail > jr.entry) messages.push({ kind: "trail", id: `${jr.id}-trail-${trailT}`, text: `⬆️ ${jr.sym}: new Daily higher low. Suggested trailing stop ${fp(trail)} (current ${fp(jr.stop)}, entry ${fp(jr.entry)}); locks in ${pct((trail / jr.entry - 1) * 100)}.` });
    positions.push({ id: jr.id, sym: jr.sym, playbook: jr.playbook, entry: jr.entry, stop: jr.stop, tp1: jr.tp1, tp2: jr.tp2, price: px, pnlUsd: units * (px - jr.entry), pnlPct: (px / jr.entry - 1) * 100, pnlR: R > 0 ? (px - jr.entry) / R : 0, trail, hitTp1: !!hitTp1, size: jr.size, lots: jr.lots || null });
  }
  const smcSignals = [];
  const updates = [];
  for (const jr of journal.filter(j => j.status === "diambil")) {
    const px = lastPx[jr.sym]; if (px == null) continue;
    let lo = px, hi = px; const p4h = h4d[jr.sym] || daily[jr.sym], since = jr.takenAt || 0;
    if (p4h && since) for (let q = 0; q < p4h.n; q++) if (p4h.ct[q] >= since) { lo = Math.min(lo, p4h.l[q]); hi = Math.max(hi, p4h.h[q]); }
    const wick = (lvl, x) => x === px ? `at ${fp(px)}` : `Daily ${lvl} ${fp(x)} · price now ${fp(px)}`;
    const hit = (kind, text) => { updates.push({ id: jr.id, sym: jr.sym, hit: kind, text }); messages.push({ kind: "position", id: jr.id + "-" + kind, text }); };
    if (lo <= jr.stop) hit("sl", `🔻 ${H} · STOPPED OUT: ${jr.sym} ${wick("low", px <= jr.stop ? px : lo)} (stop ${fp(jr.stop)}). Sell the position and update the journal.`);
    else if (hi >= jr.tp2) hit("tp2", `🎯 ${H} · TP2 HIT: ${jr.sym} ${wick("high", px >= jr.tp2 ? px : hi)} (TP2 ${fp(jr.tp2)}). Take profit or trail the remainder.`);
    else if (hi >= jr.tp1) hit("tp1", `✅ ${H} · TP1 HIT: ${jr.sym} ${wick("high", px >= jr.tp1 ? px : hi)} (TP1 ${fp(jr.tp1)}). Move the stop to breakeven.`);
    const wp = weekly[jr.sym];
    if (jr.playbook === "trend" && wp && wp.n > 50) { const q = wp.n - 1; if (wp.c[q] < wp.e50[q]) hit("trail", `⚠️ ${H} · ${jr.sym}: Weekly close ${fp(wp.c[q])} below the 50 EMA (${fp(wp.e50[q])}). Trend-pullback exit rule triggered.`); }
  }
  const today = dayKey(btc.t[i]);
  const rsHistory = (ctx.rsHistory || []).filter(h => h.day !== today);
  const todaySnap = { day: today, regime: effReg, pass: rs.filter(r => r.pass).map(r => r.sym), top10: rs.slice(0, 10).map(r => ({ sym: r.sym, score: +r.score.toFixed(2) })) };
  const hist = [todaySnap, ...rsHistory].slice(0, 30);
  const cnt = {}; for (const h of hist) if (h.regime === "Downtrend") for (const s of h.pass || []) cnt[s] = (cnt[s] || 0) + 1;
  const downDays = hist.filter(h => h.regime === "Downtrend").length;
  const leaders = Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([sym, n]) => ({ sym, n, of: downDays }));

  { const byAt = {}; for (const e of evRisk.active) if (e.at > now) (byAt[e.at] = byAt[e.at] || []).push(e);
    for (const [at, es] of Object.entries(byAt)) { const t = +at, det = es.map(e => `${e.title}${e.forecast != null ? ` (forecast ${e.forecast}${e.unit}${e.previous != null ? `, previous ${e.previous}${e.unit}` : ""})` : ""}`).join("\n• ");
      messages.push({ kind: "event", id: `event-${new Date(t).toISOString().slice(0, 16)}`, text:
        `⚠️ ${H} · EVENT RISK: US ${es.map(e => e.title).join(" + ")} ${inHours(t, now)} (${fmtWIB(t)})\n• ${det}\nNew positions at ${Math.round(100 * evRisk.sizeMult)}% size until ${P.eventHoursAfter}h after the release. US data moves foreign flow and the rupiah; check stops on open positions.` }); } }

  { const dow = (new Date(now + 7 * 3600e3).getUTCDay() + 6) % 7, wk = dayKey(now - dow * DAY);
    for (const e of earlyMovers.filter(x => x.score >= 45)) messages.push({ kind: "early", id: `early-${e.sym}-${wk}`, text:
      `👀 ${H} · EARLY WATCH ${e.sym} · score ${e.score} (${e.tier})${e.sector ? ` · ${e.sector}` : ""}\n${e.why.map(w => "• " + w).join("\n")}\nRS rank #${e.rank} of ${rs.length} (not yet in the top ${P.rsTopPct}%) · avg value 20D Rp${fvol(e.qv)}\nWatchlist only — not a buy signal. Wait for price at an SMC zone with a 1H or Daily confirmation.` }); }

  let summary = null;
  if (ctx.lastSummaryDay !== today && wibParts(now).h >= 16 && now >= btc.ct[i]) {
    const lead = sectors.filter(s => s.leading).map(s => s.name);
    summary = { day: today, text: `📊 ${H} · DAILY BRIEF ${today}\nIHSG regime: ${regName(effReg)}${confirmed ? "" : " (unconfirmed)"} since ${dayKey(regime.since)}\nPlaybook: ${cfgR.label} · max exposure ${Math.round(cfgR.cap * 100)}%\nIHSG ${fp(btc.c[i])} (${pct(dayChg * 100)}) · trend ${h4}${regime.breadth ? ` · breadth ${regime.breadth.pct.toFixed(0)}% above EMA50 (${regime.breadth.adv}▲/${regime.breadth.dec}▼)` : ""}${lead.length ? `\nLeading sectors: ${lead.join(", ")}` : ""}\n\nTop 10 relative strength vs IHSG:\n${rs.slice(0, 10).map(r => `${r.rank}. ${r.sym} ${pct(r.score)} · Rp${fvol(r.qv)}${r.pass ? " ✓" : ""}`).join("\n")}${evRisk.upcoming.filter(e => e.tier === 1).length ? `\nNext US macro risk: ${evRisk.upcoming.find(e => e.tier === 1).title} ${fmtWIB(evRisk.upcoming.find(e => e.tier === 1).at)}` : ""}${earlyMovers.length ? `\n\nEarly watch: ${earlyMovers.slice(0, 5).map(e => `${e.sym} ${e.score}`).join(", ")}` : ""}\n\nActive signals: ${signals.length ? signals.map(s => `${s.sym} (${PB_NAME[s.playbook]})`).join(", ") : "none"}\nOpen positions: ${taken.length} · exposure ${Math.round(100 * usedUsd / P.modal)}%${(() => { const ec = edgeCheck(journal); return ec.n >= ec.minN ? `\nEdge check (${ec.n} trades): live ${ec.avgR >= 0 ? "+" : ""}${ec.avgR.toFixed(2)}R/trade${ec.expR != null ? ` vs backtest ${ec.expR >= 0 ? "+" : ""}${ec.expR.toFixed(2)}R` : ""} · ${ec.label}` : ""; })()}` };
    messages.push({ kind: "summary", text: summary.text });
  }

  onProgress(1, "Done");
  return {
    at: now, params: P, regime, regimeChanged, brake, rs, cut, topN, earlyMovers, earlySmc, eventRisk: evRisk, signals, rejected, updates, leaders, todaySnap, summary, messages, warnings, backtest: bt, floatMap: {}, smc, smcSignals, zoneWatch, positions, excluded, sectors,
    plansOut: smc.filter(a => a.plan && a.planNew).map(a => a.plan), universe: { eligible: uniAll, scanned: uni.length, mode: listMode ? "list" : "all", watchlist: listMode ? WL : null, missing: listMissing },
    exposure: { usedUsd, capUsd, takenCount: taken.length, drawdown: dd },
    btcSeries: { t: btc.t.slice(-150), c: btc.c.slice(-150), e50: btc.e50.slice(-150), e200: btc.e200.slice(-150) },
    btcPrepForBacktest: btc, btcTL: tl, dailyPreps: daily, weeklyPreps: weekly
  };
}

function signalText(s) {
  const v = s.btVerdict, b = v ? `\n${v.level === "warn" ? "⚠️" : "✅"} ${v.text}` : "";
  return `🟢 TRADESYS EDGE IDX · NEW SIGNAL ${s.sym} · ${PB_NAME[s.playbook]}${s.smcSignal ? " " + s.smcSignal : ""}\nID: ${s.id}\nIHSG regime: ${regName(s.regime)}${s.rsRank ? ` · RS #${s.rsRank} (${pct(s.rsScore)})` : ""}${s.sector ? ` · ${s.sector}` : ""}${s.qv != null ? `\nAvg value 20D: Rp${fvol(s.qv)}` : ""}\nDaily candle: ${fmtWIB(s.candle)}\nEntry zone: ${fp(s.zone[0])} – ${fp(s.zone[1])}\nEntry: ${fp(s.entry)}\nStop: ${fp(s.stop)} (${pct((s.stop / s.entry - 1) * 100)})\nTP1: ${fp(s.tp1)} · TP2: ${fp(s.tp2)} · TP3: ${s.tp3}${s.trigger ? `\nTrigger: ${s.trigger}${s.stop1h != null ? ` (aggressive 1H stop ${fp(s.stop1h)})` : ""}` : ""}\nR:R to TP2: ${s.rr.toFixed(2)} · Confidence: ${s.confidence}${s.weeklyTrend ? ` · Monthly ${s.weeklyTrend.toLowerCase()}` : ""}${s.flow ? ` · Flow proxy ${s.flow.label.toLowerCase()} (${s.flow.score})` : ""}${s.zoneQ ? `\nZone quality: ${s.zoneQ} (info)` : ""}${s.bei ? `\nBEI: tick Rp${s.bei.tick} · tomorrow ARA ${fp(s.bei.nextAra)} / ARB ${fp(s.bei.nextArb)}` : ""}${s.beiWarn ? `\n⚠️ ${s.beiWarn}` : ""}${s.weeklyWarn ? `\n⚠️ ${s.weeklyWarn}` : ""}${s.supplyWarn ? `\n⚠️ ${s.supplyWarn}` : ""}\nPosition: ${s.lots} lot (${(s.shares || 0).toLocaleString("en-US")} shares) ≈ Rp${Math.round(s.size).toLocaleString("en-US")} (${s.sizePct.toFixed(1)}% of equity, risk Rp${Math.round(s.riskUsd).toLocaleString("en-US")})\nConfluence: ${s.reasons.join(", ")}${b}\nValid until: ${fmtWIB(s.validUntil)}`;
}

/* Record of a signal as stored in the signal store / journal. */
function signalRecord(s, source) {
  return { id: s.id, sym: s.sym, playbook: s.playbook, regime: s.regime, rsRank: s.rsRank, rsScore: s.rsScore, entry: s.entry, zoneLo: s.zone[0], zoneHi: s.zone[1],
    stop: s.stop, tp1: s.tp1, tp2: s.tp2, tp3: s.tp3, rr: s.rr, size: s.size, sizePct: s.sizePct, riskUsd: s.riskUsd, confidence: s.confidence, reasons: s.reasons, notes: s.notes,
    btSignal: s.btSignal || null, planKey: s.planKey || null, tp3px: s.tp3px != null ? s.tp3px : null, smcSignal: s.smcSignal || null, candle: s.candle, validUntil: s.validUntil, qv: s.qv != null ? s.qv : null, status: "baru", loggedAt: Date.now(), source, atr: s.atr,
    trigger: s.trigger || null, stop1h: s.stop1h != null ? s.stop1h : null, weeklyWarn: s.weeklyWarn || null, weeklyTrend: s.weeklyTrend || null, zoneQ: s.zoneQ || null, supplyWarn: s.supplyWarn || null,
    lots: s.lots || null, shares: s.shares || null, beiWarn: s.beiWarn || null, sector: s.sector || null, flow: s.flow || null, bei: s.bei ? { tick: s.bei.tick, nextAra: s.bei.nextAra, nextArb: s.bei.nextArb } : null };
}

// ---------- edge check: realised expectancy from the journal vs the backtest each signal carried ----------
function edgeCheck(journal, opt = {}) {
  const minN = opt.minN || 10, from = opt.from || 0;
  const rows = journal.filter(j => isClosed(j) && (j.closedAt || j.loggedAt || 0) >= from)
    .sort((a, b) => (a.closedAt || a.loggedAt || 0) - (b.closedAt || b.loggedAt || 0))
    .map(j => { const c = closedR(j), bt = j.btSignal || null, ref = bt ? (bt.same && bt.same.n >= 8 ? bt.same : bt.all && bt.all.n ? bt.all : null) : null;
      return { j, r: c.r, pnl: c.pnl, expR: ref ? ref.avgR : null, expWin: ref ? ref.winRate : null, delayH: j.takenAt && j.candle ? Math.max(0, (j.takenAt - j.candle) / 36e5) : null }; });
  const n = rows.length, sum = a => a.reduce((x, y) => x + y, 0), mean = a => a.length ? sum(a) / a.length : null;
  const rs = rows.map(x => x.r), wins = rs.filter(r => r > 0), losses = rs.filter(r => r <= 0);
  const avgR = mean(rs), sd = n > 1 ? Math.sqrt(sum(rs.map(r => (r - avgR) ** 2)) / (n - 1)) : null;
  const gp = sum(wins), gl = -sum(losses), pf = gl > 0 ? gp / gl : (gp > 0 ? Infinity : null);
  let eq = 0, peak = 0, dd = 0, streak = 0, maxStreak = 0; const curve = [], expCurve = []; let eqx = 0;
  for (const x of rows) { eq += x.r; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); streak = x.r <= 0 ? streak + 1 : 0; maxStreak = Math.max(maxStreak, streak); curve.push(eq); eqx += x.expR != null ? x.expR : 0; expCurve.push(eqx); }
  const withBt = rows.filter(x => x.expR != null), expR = mean(withBt.map(x => x.expR)), expWin = mean(withBt.map(x => x.expWin));
  const liveOnBt = mean(withBt.map(x => x.r)), diff = expR != null && liveOnBt != null ? liveOnBt - expR : null;
  const se = sd != null && withBt.length > 1 ? sd / Math.sqrt(withBt.length) : null, t = diff != null && se ? diff / se : null;
  let status = "collect", label = "Collecting data";
  if (n >= minN && withBt.length >= Math.min(minN, 5)) {
    if (t != null && t <= -2) { status = "bad"; label = "Underperforming the backtest"; }
    else if (t != null && t <= -1 && diff < -0.1) { status = "watch"; label = "Below the backtest: watch"; }
    else { status = "ok"; label = "In line with the backtest"; }
  } else if (n >= minN) { status = avgR > 0 ? "ok" : "watch"; label = avgR > 0 ? "Positive expectancy" : "Negative expectancy: watch"; }
  // execution diagnostics
  const diag = [];
  const overSl = rows.filter(x => x.r < -1.1);
  if (overSl.length) diag.push({ k: "sl", sev: overSl.length / Math.max(1, n) >= 0.15 ? "bad" : "watch", n: overSl.length, avg: mean(overSl.map(x => x.r)), text: `${overSl.length} loss${overSl.length > 1 ? "es" : ""} beyond −1R (avg ${mean(overSl.map(x => x.r)).toFixed(2)}R): stop not honoured or slippage. Place the stop order right after entry.` });
  const man = rows.filter(x => x.j.status === "ditutup manual");
  if (man.length) { const m = mean(man.map(x => x.r)); diag.push({ k: "manual", sev: m < (expR != null ? expR : 0) ? "watch" : "ok", n: man.length, avg: m, text: `${man.length} manual close${man.length > 1 ? "s" : ""} averaging ${m >= 0 ? "+" : ""}${m.toFixed(2)}R${expR != null ? ` vs +${expR.toFixed(2)}R expected` : ""}. ${m < (expR != null ? expR : 0) ? "Early exits are cutting winners; let the plan's TP and trail work." : "Manual exits are not hurting."}` }); }
  const avgWin = mean(wins), avgLoss = mean(losses);
  if (n >= minN && expWin != null) { const lw = wins.length / n; if (lw < expWin - 0.12) diag.push({ k: "win", sev: "watch", text: `Win rate ${Math.round(lw * 100)}% vs ${Math.round(expWin * 100)}% in backtest. Check entry quality: are you entering before confirmation or chasing far from the zone?` }); }
  const delays = rows.map(x => x.delayH).filter(v => v != null).sort((a, b) => a - b), medDelay = delays.length ? delays[Math.floor(delays.length / 2)] : null;
  if (medDelay != null && medDelay > 30) diag.push({ k: "delay", sev: "watch", text: `Median ${medDelay.toFixed(0)}h between the signal candle and your entry. Late entries give away part of the R:R; act on the next session (before the following Daily close).` });
  // by playbook
  const by = {};
  for (const x of rows) { const k = x.j.playbook || "?"; const b = by[k] || (by[k] = { playbook: k, n: 0, wins: 0, sumR: 0, expSum: 0, expN: 0 }); b.n++; if (x.r > 0) b.wins++; b.sumR += x.r; if (x.expR != null) { b.expSum += x.expR; b.expN++; } }
  const byPb = Object.values(by).map(b => ({ playbook: b.playbook, n: b.n, winRate: b.wins / b.n, avgR: b.sumR / b.n, expR: b.expN ? b.expSum / b.expN : null })).sort((a, b) => b.n - a.n);
  const last = rows.slice(-20).map(x => x.r);
  return { n, nBt: withBt.length, minN, winRate: n ? wins.length / n : null, avgR, sd, pf, avgWin, avgLoss, sumR: sum(rs), maxDD: dd, maxStreak, expR, expWin, liveOnBt, diff, t, status, label, diag, byPb, curve, expCurve, last20: last.length ? mean(last) : null, medDelay };
}
const API = { BENCH, tickOf, floorTick, ceilTick, roundTick, limits, arRule, beiFacts, addTradingDays, isTradingDay, roundTrip, flowProxy, sectorRotation, fundCheck, codeOf, earlyCandidate, EXIT_MODEL, fvol, eventRisk, normEvents, inHours, REG_LABEL, regName, isStockToken, DEFAULTS, REGIME, PB_NAME, OPEN_STATUSES, scan, backtest, signalRecord, signalText, prepare, series, regimeTimeline, setupAt, fp, pct, dayKey, fmtWIB, fmtUTC, journalDrawdown, smcAnalyze, techAnalysis, priceAction, weeklyContext, ltfTrigger, backtestSignal, backtestCoin, coinTrades, poolStats, statsOf, btVerdict, PLAN_DEFAULTS, PLAN_OLD_DEFAULTS, planStatus, journalStats, closedR, edgeCheck, parseWatchlist, ind: { ema, sma, rsi, atr, adx, bbands, obv } };
if (typeof module !== "undefined" && module.exports) module.exports = API; else root.RadarEngine = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
