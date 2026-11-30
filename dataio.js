/* Tradesys Edge IDX · data provider over the static files published by GitHub Actions (scripts/fetch_data.py):
     data/meta.json            {gen, tickers:[{s,c,pc,td,th,val20,...}], errors}
     data/l/<CODE>.json        {s, d:{t,o,h,l,c,v}, h:{...}}  (t in unix seconds; D1 t = 09:00 WIB, H1 t = bar start)
     data/fundamentals.json    {gen, data:{CODE:{sector, industry, pe, pb, roe, der, bvps, eps, floatPct, mcap, name}}}
   Rows are returned in the Binance kline layout the engine expects:
     [openTime, open, high, low, close, volume(shares), closeTime, value(IDR)]
   Shared by the browser (index.html) and Node (scripts/scan.mjs). */
(function (root) {
"use strict";
const DAYCT = 7.25 * 36e5;                       // 09:00 WIB bar start → 16:15 WIB (after the closing auction)
const wDay = ms => Math.floor((ms + 7 * 36e5) / 864e5);
const dayClose = ms => wDay(ms) * 864e5 - 7 * 36e5 + 16.25 * 36e5;

function rowsOf(c, kind) {
  if (!c || !c.t) return [];
  const out = [];
  for (let i = 0; i < c.t.length; i++) {
    const t = c.t[i] * 1000, o = +c.o[i], h = +c.h[i], l = +c.l[i], cl = +c.c[i], v = +c.v[i] || 0;
    if (!(o > 0 && h > 0 && l > 0 && cl > 0 && h >= l)) continue;
    const ct = kind === "d" ? t + DAYCT : Math.min(t + 36e5, dayClose(t)) ;
    out.push([t, o, h, l, cl, v, ct - 1, v * cl]);
  }
  return out;
}
/* Monday–Friday weeks; a week closes on Friday 16:15 WIB (an unfinished week is dropped by series() via closeTime) */
function weekly(D) {
  const out = []; let cur = null, wk = null;
  for (const r of D) {
    const w = Math.floor((wDay(r[0]) + 3) / 7);
    if (w !== wk) { if (cur) out.push(cur); wk = w; cur = [r[0], r[1], r[2], r[3], r[4], r[5], (7 * w + 1) * 864e5 - 7 * 36e5 + 16.25 * 36e5 - 1, r[7]]; }
    else { cur[2] = Math.max(cur[2], r[2]); cur[3] = Math.min(cur[3], r[3]); cur[4] = r[4]; cur[5] += r[5]; cur[7] += r[7]; }
  }
  if (cur) out.push(cur);
  return out;
}

/* loadJson(relPath) → Promise<object|null>. cacheMs: re-use loaded files for that long. */
function makeProvider(loadJson, opts = {}) {
  const cache = new Map(), ttl = opts.cacheMs || 10 * 60e3;
  const get = async rel => { const hit = cache.get(rel); if (hit && Date.now() - hit.at < ttl) return hit.p; const p = loadJson(rel).catch(e => { cache.delete(rel); throw e; }); cache.set(rel, { at: Date.now(), p }); return p; };
  const fileOf = async sym => { const j = await get(`l/${encodeURIComponent(sym)}.json`); if (!j || !j.d) { const e = new Error(`no data for ${sym}`); e.code = "not_found"; throw e; } return j; };
  return {
    clear() { cache.clear(); },
    async meta() { return get("meta.json"); },
    async klines(sym, interval, limit) {
      const j = await fileOf(sym);
      let rows = interval === "1h" ? rowsOf(j.h, "h") : rowsOf(j.d, "d");
      if (interval === "1w") rows = weekly(rows);
      return limit ? rows.slice(-limit) : rows;
    },
    async tickers() {
      const m = await get("meta.json"); if (!m || !Array.isArray(m.tickers)) throw new Error("meta.json missing");
      return m.tickers.map(t => ({ symbol: t.s, lastPrice: t.c, prevClose: t.pc, quoteVolume: t.val20 || 0, priceChangePercent: t.pc ? (t.c / t.pc - 1) * 100 : null, lastT: t.td ? t.td * 1000 : null, src: t.src }));
    },
    async fundamentals() { try { const f = await get("fundamentals.json"); return (f && f.data) || {}; } catch (e) { return {}; } }
  };
}
const API = { makeProvider, rowsOf, weekly, dayClose, DAYCT };
if (typeof module !== "undefined" && module.exports) module.exports = API; else root.IdxData = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
