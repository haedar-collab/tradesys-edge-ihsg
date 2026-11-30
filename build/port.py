"""Builds Tradesys Edge IDX index.html from the Tradesys Edge Crypto web app (haedar-collab/tradesys-crypto).
Usage: python3 build/port.py <crypto index.html> <out index.html>
Each exact replacement asserts its expected count so an upstream change fails loudly instead of silently."""
import re, sys
from pathlib import Path

SRC, OUT = Path(sys.argv[1]), Path(sys.argv[2])
HERE = Path(__file__).resolve().parent
lines = SRC.read_text().split("\n")
idx = lambda pred: next(i for i, l in enumerate(lines) if pred(l))
rt0 = idx(lambda l: "Tradesys Edge Crypto · web edition runtime" in l) - 1          # <script> of the runtime
en0 = idx(lambda l: "Tradesys Edge Crypto engine" in l) - 1                         # <script> of the engine
en1 = next(i for i in range(en0, len(lines)) if lines[i].strip() == "</script>")
head, ui = "\n".join(lines[:rt0]), "\n".join(lines[en1 + 1:])
assert lines[rt0].strip() == "<script>" and lines[en0].strip() == "<script>"

def R(s, a, b, n=1):
    c = s.count(a)
    if n is not None and c != n:
        raise SystemExit(f"expected {n}× got {c}×: {a[:120]!r}")
    return s.replace(a, b)

def RX(s, pat, rep, n=None, flags=0):
    s2, c = re.subn(pat, rep, s, flags=flags)
    if n is not None and c != n:
        raise SystemExit(f"regex expected {n}× got {c}×: {pat}")
    return s2

# ------------------------------------------------------------------ code edits (UI script) ------------------------------------------------------------------
u = ui
u = R(u, 'const BIN = "Binance", CG = "CoinGecko", TV = "TradingView";', 'const BIN = "BEI", CG = "none", TV = "TradingView";')
u = R(u, '''  ["Account & risk",[["modal","Account equity (USDT)",10],''', '''  ["Account & risk",[["modal","Account equity (IDR)",1000000],''')
u = R(u, '''["excludeStocks","Skip tokenized stocks (1 = yes)",1],["minVolM","Min 24h volume (M USDT)",0.1],["minFloat","Min float (%)",5],["minListingDays","Min listing age (days)",10],["exclude","Exclude coins (comma-separated)","text"]]],''',
     '''["minValB","Min avg traded value 20D (billion IDR)",0.5],["minPrice","Min price (IDR)",1],["minFloat","Min free float (%)",0.5],["minListingDays","Min history (trading days)",10],["exclude","Exclude: FCA board / suspended (codes, comma-separated)","text"],["uma","UMA / special notation (codes, size reduced)","text"]]],''')
u = R(u, '''["capDrop","Capitulation drawdown (%)",1],["capVolMult","Capitulation volume (×)",0.1],''', '''["capDrop","Capitulation drawdown in 5 days (%)",0.5],["capVolMult","Capitulation volume (×)",0.1],["rangeBand","Range: max distance from 50 EMA (%)",0.5],''')
u = R(u, '''  ["Relative strength",[["rsW30","30-day weight",0.05],["rsW7","7-day weight",0.05],["rsW90","90-day weight",0.05],["rsTopPct","RS cut-off (top %)",5]]],''',
     '''  ["Relative strength vs IHSG",[["rsD1","Short window (trading days)",1],["rsD2","Mid window (trading days)",1],["rsD3","Long window (trading days)",1],["rsW7","Short weight",0.05],["rsW30","Mid weight",0.05],["rsW90","Long weight",0.05],["rsTopPct","RS cut-off (top %)",5]]],
  ["IDX modules",[["sectorOn","Sector rotation (1 = on)",1],["flowOn","Flow proxy / accumulation (1 = on)",1],["fundFilter","Fundamental gate: drop negative equity (1 = on)",1],["araWarnPct","Near ARA/ARB warning (%)",0.5],["umaSizeMult","Size multiplier for UMA codes",0.1]]],
  ["BEI market rules",[["lot","Shares per lot",1],["feeBuy","Broker fee buy (%)",0.01],["feeSell","Broker fee sell incl. 0.1% final tax (%)",0.01],["slip","Slippage per side (%)",0.01],["liqCap","Max position (% of 20D avg value)",0.5],["holidays","Exchange holidays (YYYY-MM-DD, comma-separated)","text"]]],''')
u = R(u, '["validBars","Signal validity (4H candles)",1]', '["validBars","Signal validity (trading days)",1]')
u = R(u, '["smcStopAtr","SMC stop below zone (× ATR)",0.05]', '["smcStopAtr","SMC stop below zone (× Daily ATR)",0.05]')
u = R(u, '["smcHtfBull","SMC requires bullish Daily bias (1 = yes)",1]', '["smcHtfBull","SMC requires bullish Weekly bias (1 = yes)",1]')
u = R(u, '["Event risk (US macro)",', '["Event risk (US macro → foreign flow)",')

# format helpers (IDR)
u = R(u, '''const fvol=x=>x==null||!isFinite(x)?"–":"$"+E.fvol(x);''', '''const fvol=x=>x==null||!isFinite(x)?"–":"Rp"+E.fvol(x);''')
u = R(u, '''const fusd=x=>x==null||!isFinite(x)?"–":x>=1e9?(x/1e9).toFixed(2)+"B":x>=1e6?(x/1e6).toFixed(1)+"M":Math.round(x).toLocaleString("en-US");''',
     '''const fusd=x=>x==null||!isFinite(x)?"–":Math.abs(x)>=1e12?(x/1e12).toFixed(2)+"T":Math.abs(x)>=1e9?(x/1e9).toFixed(2)+"B":Math.abs(x)>=1e6?(x/1e6).toFixed(1)+"M":Math.round(x).toLocaleString("en-US");
const lotsOf=s=>s&&s.lots?`${s.lots} lot${s.lots>1?"s":""}`:(s&&s.size&&s.entry?`${Math.floor(s.size/s.entry/(CFG.lot||100))} lots`:"–");''')

# live prices: static data refreshes after each GitHub Actions run, there is no tick stream
u = R(u, 'const last4hClose=()=>Math.floor(Date.now()/144e5)*144e5;', 'const last4hClose=()=>{ const m=window.TEI_META, t=m&&m.tickers&&m.tickers.find(x=>x.s==="IHSG"); return t&&t.td?t.td*1000+7.25*36e5:Date.now(); };')
u = R(u, '''el.innerHTML=LIVEAT?`<span>Live ${hm(LIVEAT)} WIB</span><span>Signals: 4H close ${hm(last4hClose()).slice(0,5)}</span>`:""; }''',
     '''const m=window.TEI_META; el.innerHTML=m&&m.gen?`<span>Data ${new Date(m.gen).toLocaleString("en-GB",{timeZone:"Asia/Jakarta",day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"})} WIB</span><span>Daily close ${new Date(last4hClose()).toLocaleDateString("en-GB",{timeZone:"Asia/Jakarta",day:"2-digit",month:"short"})}</span>`:""; }''')
u = R(u, 'const p=await call(BIN,TOOLS.ticker,{type:"MINI",symbolStatus:"TRADING"},{cache:{staleTime:4000,gcTime:60000}});', 'const p=await call(BIN,TOOLS.ticker,{},{cache:{staleTime:60000,gcTime:60000}});')
u = R(u, '''  tickers: async()=>{ const p=await call(BIN,TOOLS.ticker,{type:"MINI",symbolStatus:"TRADING"}); if(!Array.isArray(p)) throw {code:"tool_error",message:"Unrecognized ticker format"}; return p; }
};''', '''  tickers: async()=>{ const p=await call(BIN,TOOLS.ticker,{}); if(!Array.isArray(p)) throw {code:"tool_error",message:"Unrecognized ticker format"}; return p; },
  fundamentals: async()=>{ try{ const f=await call(BIN,"fundamentals",{}); FUND=f||{}; return FUND; }catch(e){ return {}; } }
};
let FUND={};''')
# CoinGecko float lookup does not exist for BEI (free float comes from data/fundamentals.json)
u = RX(u, r'async function resolveFloat\(bases\)\{.*?\n  return out;\n\}', 'async function resolveFloat(){ return {}; }', 1, re.S)
u = R(u, '''    case "needs_reauth": return `The ${server} connection expired. Reconnect ${server} in claude.ai Settings → Connectors, then scan again.`;''',
     '''    case "network_error": case "not_found": return e.message||"BEI data files are not available yet.";
    case "needs_reauth": return `The ${server} connection expired. Reconnect ${server} in claude.ai Settings → Connectors, then scan again.`;''')

# watchlist lookups use plain codes
u = RX(u, r'(\b\w+)\+"USDT"', r'\1')
u = RX(u, r'\$\{esc\(b\)\}USDT', '${esc(b)}')
u = R(u, 'if(!/USDT$/.test(sym)) sym+="USDT";', 'sym=sym.replace(/\\.JK$/,"");')
u = RX(u, r'<span class="muted"[^>]*>/USDT</span>', '')
u = R(u, 'const STABLE=/^(USDC|FDUSD|TUSD|USDP|DAI|EUR|AEUR|USD1|BFUSD|XUSD|RLUSD|USDE|PAXG|XAUT|WBTC|WBETH|BNSOL)USDT$/;', 'const STABLE=/^IHSG$/;')
u = R(u, '/USDT$/.test(k)&&', '', 2)
u = R(u, '&&!E.isStockToken(k.slice(0,-4))', '')
u = R(u, 'if(!b||b==="BTC") return "";', 'if(!b||b==="IHSG") return "";')
u = R(u, '/^[A-Z0-9]{2,20}USDT$/.test(o.sym)', '/^[A-Z0-9]{2,12}$/.test(o.sym)')
u = R(u, '||"UNKNOWNUSDT";', '||"UNKNOWN";')

# timeframes: 15m (not in the BEI feed) · Weekly bias ("1w") · Daily execution ("1d") · 1H trigger
u = R(u, '  const raw=await call(BIN,TOOLS.klines,{symbol:sym,interval:"15m",limit:200}); if(!Array.isArray(raw)) return null;', '  return null; // no 15m data in the BEI feed\n  const raw=null; if(!Array.isArray(raw)) return null;')
u = R(u, 'await provider.klines("BTCUSDT","1d",1000)', 'await provider.klines("IHSG","1d",1300)')
u = R(u, '''const b=await btcForBt(), pages=[await provider.klines(sym,"4h",1000)], t0=k=>+(k[0]!=null?k[0]:(k.openTime||k.t));''', '''const b=await btcForBt(), pages=[await provider.klines(sym,"1d",1300)], t0=k=>+(k[0]!=null?k[0]:(k.openTime||k.t));''')
u = RX(u, r'\n    while\(pages\.reduce\(\(n,p\)=>n\+p\.length,0\)<4500.*?\n', '\n', 1)
u = R(u, 'const d=E.prepare(E.series(await provider.klines(sym,"1d",1000)),CFG), reg=', 'const d=E.prepare(E.series(await provider.klines(sym,"1w",400)),CFG), reg=')
u = R(u, 'const [r4,r1]=await Promise.all([provider.klines(sym,"4h",1000),provider.klines(sym,"1d",400)]);', 'const [r4,r1]=await Promise.all([provider.klines(sym,"1d",1300),provider.klines(sym,"1w",400)]);')
u = R(u, 'const [r4,r1,rh]=await Promise.all([provider.klines(sym,"4h",300),provider.klines(sym,"1d",300),provider.klines(sym,"1h",200).catch(()=>null)]);', 'const [r4,r1,rh]=await Promise.all([provider.klines(sym,"1d",700),provider.klines(sym,"1w",400),provider.klines(sym,"1h",400).catch(()=>null)]);')
u = R(u, '    const raw=await provider.klines(s.sym,"4h",1000);', '    const raw=await provider.klines(s.sym,"1d",1300);')
u = R(u, 'let cd=LAST.dailyPreps[s.sym]; if(!cd){ cd=E.prepare(E.series(await provider.klines(s.sym,"1d",300)),Object.assign({},E.DEFAULTS,CFG)); }', 'let cd=LAST.weeklyPreps&&LAST.weeklyPreps[s.sym]; if(!cd){ cd=E.prepare(E.series(await provider.klines(s.sym,"1w",400)),Object.assign({},E.DEFAULTS,CFG)); }')
u = R(u, '''const CHART_TFS=[["1d","1D"],["4h","4H"],["1h","1H"],["15m","15m"]], TF_MS={"1d":864e5,"4h":144e5,"1h":36e5,"15m":9e5};''', '''const CHART_TFS=[["1w","1W"],["1d","1D"],["1h","1H"]], TF_MS={"1w":7*864e5,"1d":864e5,"1h":36e5};''')
u = R(u, '''TFLAB=tf=>({"1d":"1D","4h":"4H","1h":"1H","15m":"15m"})[tf]||tf;''', '''TFLAB=tf=>({"1w":"1W","1d":"1D","1h":"1H"})[tf]||tf;''')
u = R(u, '"4h"', '"1d"', None); u = R(u, '|4h"', '|1d"', None)   # chart default timeframe = execution timeframe (Daily)
u = R(u, 'tfMs=TF_MS[tf]||144e5', 'tfMs=TF_MS[tf]||864e5')

# scan wrapper: no CoinGecko context; breadth replaces ETH/BTC
u = R(u, '''      call(CG,"get-global-market",{},{cache:{staleTime:10*60e3,gcTime:3600e3}}),''', '''      Promise.resolve(null),''')
u = R(u, '''      call(CG,"get-trending",{},{cache:{staleTime:30*60e3,gcTime:2*3600e3}})]);''', '''      Promise.resolve(null)]);''')
u = R(u, 'if(!res.regime.ethbtc.up&&res.regime.reg!=="Kapitulasi") banner("info","<b>ETH/BTC is falling.</b> Altcoins tend to underperform BTC; favor BTC and large caps, and use the RS screener for exceptions.","ethBanner");',
     'if(res.regime.breadth&&res.regime.breadth.pct<40&&res.regime.reg!=="Kapitulasi") banner("info",`<b>Market breadth is weak:</b> only ${Math.round(res.regime.breadth.pct)}% of scanned stocks close above their 50 EMA. Favor RS leaders in leading sectors and keep size small.`,"ethBanner");')
u = R(u, '''banner("crit",`<b>Circuit breaker triggered.</b> BTC daily close ${fp(res.brake.close)} below the 20-day low (${fp(res.brake.low20)}) on ${res.brake.volX.toFixed(1)}× average volume. Tighten stops or exit all altcoin positions.`,"brakeBanner");''',
     '''banner("crit",`<b>Circuit breaker triggered.</b> IHSG daily close ${fp(res.brake.close)} below the 20-day low (${fp(res.brake.low20)})${res.brake.volX?` on ${res.brake.volX.toFixed(1)}× average volume`:""}. Tighten stops or exit weak positions; no new entries.`,"brakeBanner");''')
u = R(u, '''    ["ETH/BTC",(r.ethbtc.up?"Up":"Down")+" · "+r.ethbtc.last.toFixed(5)],["BTC dominance",r.dominance==null?"n/a":r.dominance.toFixed(1)+"%"]];''',
     '''    ["Breadth (> EMA50)",r.breadth?Math.round(r.breadth.pct)+"% of "+r.breadth.n:"n/a"],["Advancers / decliners",r.breadth?r.breadth.adv+" / "+r.breadth.dec:"n/a"]];''')
u = R(u, 'setProg(1,"Scanned "+wib(res.at)+` · ${res.rs.length} pairs`);', 'setProg(1,"Scanned "+wib(res.at)+` · ${res.rs.length} stocks`); try{ renderSectors(res); }catch(e){ console.error(e); }')
u = R(u, '''renderRegime(res); renderSMC(res);''', '''renderRegime(res); try{ renderSectors(res); }catch(e){} renderSMC(res);''')

# no websocket ticker for BEI
u = R(u, '\nwsStart();\n', '\n')
# auto-scan: when new data is published (checked every 5 minutes) instead of the 4H clock
u = R(u, 'function nextAutoScan(){ return Math.ceil((Date.now()+1000)/144e5)*144e5+180e3; }', 'function nextAutoScan(){ return Math.ceil((Date.now()+1000)/3e5)*3e5+20e3; }')
u = R(u, '''  setTimeout(async()=>{ if(scanning){ setTimeout(armAutoScan,60e3); return; } await scan(); armAutoScan(); },Math.max(5000,at-Date.now())); }''',
     '''  setTimeout(async()=>{ if(scanning){ setTimeout(armAutoScan,60e3); return; } try{ const g0=window.TEI_META&&window.TEI_META.gen, m=await TEI_DATA.metaFresh(1); if(m&&m.gen!==g0){ await scan(); } }catch(e){} armAutoScan(); },Math.max(5000,at-Date.now())); }''')
u = R(u, '  setInterval(()=>{ if(!document.hidden) scan(); },15*60*1000);', '  setInterval(()=>{ if(!document.hidden&&!scanning) scan(); },60*60*1000);')
u = R(u, '''  try{ const lt=await mcp.listTools(BIN); const srv=lt.servers.find(s=>s.server===BIN); if(srv&&srv.tools.length){ const names=srv.tools.map(t=>t.name), pick=re=>names.find(n=>re.test(n)); TOOLS.klines=pick(/^spot[._]klines$/)||TOOLS.klines; TOOLS.ticker=pick(/^spot[._]ticker24hr$/)||TOOLS.ticker; } }catch(e){}''',
     '''  try{ await TEI_DATA.metaFresh(); liveChip(); }catch(e){ banner("crit",esc(errText(e,BIN)),"scanErr"); }''')
u = R(u, '{app:"tradesys-edge-crypto",version:1', '{app:"tradesys-edge-idx",version:1')
u = R(u, 'o.app!=="tradesys-edge-crypto"', 'o.app!=="tradesys-edge-idx"')
u = R(u, 'filename:`tradesys-edge-backup-', 'filename:`tradesys-edge-idx-backup-')
u = R(u, 'try{ await tgSend(t,c,"✅ Tradesys Edge Crypto · Telegram connected from the web app."); save();', 'try{ await tgSend(t,c,"✅ Tradesys Edge IDX · Telegram connected from the web app."); save();')

# universe panel: minimum average traded value in IDR
u = R(u, '''const parseVol=s=>{ const m=String(s||"").trim().toUpperCase().replace(/[\\s,_]/g,"").match(/^(\\d+(?:\\.\\d+)?)([KMB])?$/); if(!m) return null; return +m[1]*({K:1e3,M:1e6,B:1e9}[m[2]]||1); };
const volUsd=()=>Math.round((+CFG.minVolM||0)*1e6);''', '''const parseVol=s=>{ const m=String(s||"").trim().toUpperCase().replace(/[\\s,_]/g,"").match(/^(\\d+(?:\\.\\d+)?)([KMBT])?$/); if(!m) return null; return +m[1]*({K:1e3,M:1e6,B:1e9,T:1e12}[m[2]]||1); };
const volUsd=()=>Math.round((+CFG.minValB||0)*1e9);''')
u = R(u, 'if(VOLDRAFT!=null) patch.minVolM=+(VOLDRAFT/1e6).toFixed(6);', 'if(VOLDRAFT!=null) patch.minValB=+(VOLDRAFT/1e9).toFixed(3);')
u = R(u, '''$("minVolHint").textContent=bad?"Enter a number in USDT, e.g. 2000000, 2M or 500K.":(Object.keys(LIVEQV).length?`${n} USDT pairs trade at least ${fusd(cur)} USDT in 24h right now`:"")+(WLMODE==="list"?" · not applied in Selected coins mode":"");''',
     '''$("minVolHint").textContent=bad?"Enter a value in IDR, e.g. 5000000000, 5B or 500M.":(Object.keys(LIVEQV).length?`${n} stocks in the data trade at least Rp${fusd(cur)} a day on average (20 sessions)`:"")+(WLMODE==="list"?" · not applied in Selected stocks mode":"");''')

# IDR money strings
u = RX(u, r'\$\{fusd\(([^{}]*?)\)\} USDT', r'Rp${fusd(\1)}')
u = R(u, 'fusd(CFG.modal)+" USDT"', '"Rp"+fusd(CFG.modal)')
u = RX(u, r'\$\{fvol\(([^{}]*?)\)\} USDT', r'${fvol(\1)}')
u = R(u, '${tot>=0?"+":""}${tot.toFixed(2)} USDT', '${tot>=0?"+":""}Rp${fusd(tot)}')
u = R(u, '(USDT)', '(IDR)', None)

# ------------------------------------------------------------------ IDX-specific UI additions ------------------------------------------------------------------
# sector rotation renderer + BEI / fundamentals / flow details in the analysis card
u = R(u, 'function moreBox(a){', r'''function renderSectors(res){
  const el=$("sectorBody"); if(!el) return; const s=(res&&res.sectors)||[];
  $("sectorMeta").textContent=s.length?`${s.length} sectors · RS vs IHSG and its 5-session change · ${wib(res.at)}`:"Needs sector data (data/fundamentals.json)";
  const cls={Leading:"good",Improving:"acc",Weakening:"warn",Lagging:"crit"};
  el.innerHTML=s.length?`<div class="tbl-wrap"><table class="wide"><thead><tr><th class="l">Sector</th><th class="l">Quadrant</th><th>RS score</th><th>5-session Δ</th><th>Mid vs IHSG</th><th>Breadth</th><th>Stocks</th><th class="l">Top RS</th></tr></thead><tbody>${s.map(x=>`<tr class="${x.leading?"pass":""}"><td class="l"><b>${esc(x.name)}</b></td><td class="l"><span class="chip ${cls[x.status]||""}">${esc(x.status)}</span></td><td class="num ${x.score>=0?"pos":"neg"}">${fpct(x.score)}</td><td class="num ${x.delta>=0?"pos":"neg"}">${fpct(x.delta)}</td><td class="num ${x.d30>=0?"pos":"neg"}">${fpct(x.d30)}</td><td class="num">${Math.round(x.breadth)}%</td><td class="num">${x.n}</td><td class="l">${x.top.map(t=>`<button type="button" class="linkish" data-oda="${esc(t)}">${esc(t)}</button>`).join(" · ")}</td></tr>`).join("")}</tbody></table></div>`:`<div class="empty">Sector rotation needs the sector of each stock (data/fundamentals.json, refreshed weekly by GitHub Actions).</div>`;
}
function beiBox(a){
  const b=a.bei, f=a.fund, fl=a.flow, sc=a.sector; if(!b&&!f&&!fl) return "";
  const n=v=>v==null||!isFinite(v)?"–":v.toFixed(1), pc=v=>v==null||!isFinite(v)?"–":(v*100).toFixed(1)+"%";
  const lotVal=a.entry?a.entry*(CFG.lot||100):null, risk=CFG.modal*(CFG.risk/100), lots=a.entry&&a.stop&&a.entry>a.stop?Math.floor(risk/((a.entry-a.stop)*(CFG.lot||100))):null;
  const liq=a.qv&&a.entry?Math.floor(a.qv*(CFG.liqCap||5)/100/(a.entry*(CFG.lot||100))):null;
  return `<details class="more" data-more="bei:${esc(a.sym)}" open><summary>BEI rules · sector · flow · fundamentals</summary><div class="more-body">
    ${a.beiWarn?`<div class="chip warn" style="white-space:normal">${esc(a.beiWarn)}</div>`:""}
    <dl class="facts">
      ${b?`<dt>Price fraction (tick)</dt><dd>Rp${b.tick} · last close ${fp(b.prev?a.price:a.price)} (${fpct(b.chg,2)})</dd>
      <dt>Today's limits</dt><dd>ARA ${fp(b.ara)} (${b.araPct!=null?"+"+b.araPct+"%":"abs"}) · ARB ${fp(b.arb)} (${b.arbPct!=null?"−"+b.arbPct+"%":"abs"})${b.lockedUp?' · <b class="neg">closed at ARA</b>':b.lockedDown?' · <b class="neg">closed at ARB</b>':b.nearAra?' · <span class="warn-t">near ARA</span>':b.nearArb?' · <span class="warn-t">near ARB</span>':""}</dd>
      <dt>Next session limits</dt><dd>ARA ${fp(b.nextAra)} · ARB ${fp(b.nextArb)} <span class="muted small">${esc(b.rule||"")}</span></dd>`:""}
      ${lots!=null?`<dt>Size at ${CFG.risk}% risk</dt><dd>${lots} lot${lots===1?"":"s"} ≈ Rp${fusd(lots*lotVal)} · 1 lot = Rp${fusd(lotVal)}${liq!=null?` · liquidity cap ${liq} lots (${CFG.liqCap}% of 20D value)`:""}</dd>`:""}
      <dt>Sector</dt><dd>${sc&&sc.name?`${esc(sc.name)}${sc.status?` · <span class="chip ${sc.status==="Leading"?"good":sc.status==="Improving"?"acc":sc.status==="Weakening"?"warn":"crit"}">${esc(sc.status)}</span> rank ${sc.rank||"–"}`:""}`:"–"}</dd>
      <dt>Flow proxy</dt><dd>${fl?`<b class="${fl.label==="Accumulation"?"pos":fl.label==="Distribution"?"neg":""}">${esc(fl.label)}</b> ${fl.score}/100 · ${esc(fl.why.join(" · "))}`:"–"}</dd>
      <dt>Fundamentals</dt><dd>${f?`PER ${n(f.pe)} · PBV ${n(f.pb)} · ROE ${pc(f.roe)} · DER ${f.der!=null?Math.round(f.der)+"%":"–"} · free float ${f.floatPct!=null?f.floatPct.toFixed(1)+"%":"–"}${f.mcap?` · mkt cap Rp${fusd(f.mcap)}`:""}`:"not in data/fundamentals.json"}</dd>
    </dl>
    <p class="foot" style="margin:0">Flow proxy reads accumulation from price and traded value only (CMF, up/down value, OBV); it is not broker summary or foreign flow. Fundamentals come from Yahoo Finance and can lag a quarter. ARA/ARB from the rule table in Settings → BEI market rules (verify against the latest IDX decree).</p>
  </div></details>`;
}
function moreBox(a){''')
u = R(u, '''      ${newsBox(a.sym)}
    </div></details>''', '''    </div></details>
    ${beiBox(a)}''')
# decision card: BEI warning chip
u = R(u, '''    ${a.supplyWarn?`<div class="chip warn" style="white-space:normal">${esc(a.supplyWarn)}</div>`:""}
    ${a.early?''', '''    ${a.supplyWarn?`<div class="chip warn" style="white-space:normal">${esc(a.supplyWarn)}</div>`:""}
    ${a.beiWarn?`<div class="chip warn" style="white-space:normal">${esc(a.beiWarn)}</div>`:""}
    ${a.early?''')
# on-demand analysis gets sector / flow / fundamentals context too
u = R(u, '''const [r4,r1,rh]=await Promise.all(''', '''const fu=await provider.fundamentals().catch(()=>({})); const [r4,r1,rh]=await Promise.all(''')
u = R(u, '''const trendTag=sym=>TRENDING.has(String(sym).replace(/USDT$/,"").toUpperCase())?`<span class="chip warn tag-trend" title="Trending on CoinGecko in the last 24h">Trending</span>`:"";''',
     '''const trendTag=sym=>{ const r=((LAST&&LAST.rs)||(AUTORES&&AUTORES.rs)||[]).find(x=>x.sym===sym); if(!r) return ""; return (r.sectorLeading?`<span class="chip good" title="Sector in the Leading quadrant">${esc(r.sector||"sector")} leading</span>`:"")+(r.flow&&r.flow.label==="Accumulation"?`<span class="chip acc" title="Flow proxy (price-volume), not broker summary">Accumulation</span>`:""); };''')
# signals: show lots
u = R(u, '''<div><div class="label">Position size</div><div class="v">Rp${fusd(s.size)}</div><div class="muted small">risk Rp${fusd(s.riskUsd)}</div></div>''',
     '''<div><div class="label">Position size</div><div class="v">${esc(lotsOf(s))}</div><div class="muted small">Rp${fusd(s.size)} · risk Rp${fusd(s.riskUsd)}</div></div>''')
u = R(u, '''t:`Buy ${s.sym.replace("USDT","")} at ${fp(s.entry)}`,d:`SL ${fp(s.stop)} · TP1 ${fp(s.tp1)} · TP2 ${fp(s.tp2)} · Rp${fusd(s.size)}`''', '''t:`Buy ${s.sym} at ${fp(s.entry)} · ${lotsOf(s)}`,d:`SL ${fp(s.stop)} · TP1 ${fp(s.tp1)} · TP2 ${fp(s.tp2)} · Rp${fusd(s.size)}`''')

# results snapshot keeps the IDX fields
u = R(u, "qv: Math.round(x.qv || 0), float: x.float == null ? null : r2(x.float), floatOk: x.floatOk, top: x.top, pass: x.pass })),",
     "qv: Math.round(x.qv || 0), float: x.float == null ? null : r2(x.float), floatOk: x.floatOk, top: x.top, pass: x.pass, sector: x.sector || null, sectorStatus: x.sectorStatus || null, sectorLeading: !!x.sectorLeading, flow: x.flow ? { score: x.flow.score, label: x.flow.label } : null, chg: x.chg == null ? null : r2(x.chg), nearAra: !!(x.bei && x.bei.nearAra), lockedUp: !!(x.bei && x.bei.lockedUp), uma: !!x.uma })),\n    sectors: res.sectors || [],")

# RS table: free float, sector, flow and ARA proximity columns
u = R(u, '<th class="l">OBV</th><th>Float</th><th>24h %</th><th>24h vol</th><th class="l">Status</th></tr></thead><tbody>${rows.map(x=>',
     '<th class="l">OBV</th><th>Free float</th><th class="l">Sector</th><th class="l">Flow</th><th>24h %</th><th>24h vol</th><th class="l">Status</th></tr></thead><tbody>${rows.map(x=>')
u = R(u, '<td class="num">${x.float==null?"–":Math.round(x.float*100)+"%"}</td><td class="num">${chgHtml(x.sym)}</td>',
     '<td class="num">${x.float==null?"–":Math.round(x.float*100)+"%"}</td><td class="l small">${esc(x.sector||"–")}${x.sectorLeading?\' <span class="pos">▲</span>\':""}</td><td class="l small ${x.flow?x.flow.label==="Accumulation"?"pos":x.flow.label==="Distribution"?"neg":"":""}">${x.flow?esc(x.flow.label)+" "+x.flow.score:"–"}</td><td class="num">${chgHtml(x.sym)}${x.lockedUp?\' <span class="chip crit">ARA</span>\':x.nearAra?\' <span class="chip warn">near ARA</span>\':""}</td>')

# ------------------------------------------------------------------ HTML edits ------------------------------------------------------------------
h = head
h = R(h, '<meta name="theme-color" content="#0a0e15">', '<meta name="theme-color" content="#0a0e15">\n<link rel="manifest" href="manifest.webmanifest">')
h = R(h, '<meta name="description" content="Tradesys Edge Crypto: Binance spot long-only signals from BTC regime, relative strength and SMC zones. Runs in your browser, free.">',
     '<meta name="description" content="Tradesys Edge IDX: long-only BEI swing signals from the IHSG regime, relative strength vs IHSG, sector rotation and SMC zones, with lots, price fractions and ARA/ARB. Runs in your browser, free.">')
h = R(h, '<small>Spot Long · Regime · RS · SMC</small>', '<small>BEI Long · Regime · RS · Sector · SMC</small>')
h = R(h, '<span class="label">BTC</span><span class="px" id="topPx">', '<span class="label">IHSG</span><span class="px" id="topPx">')
h = R(h, 'title="Scan only the coins in your watchlist">Selected crypto</button><button type="button" data-uni="all" aria-pressed="true" title="Scan every eligible crypto USDT pair">All crypto</button>',
     'title="Scan only the stocks in your watchlist">Selected stocks</button><button type="button" data-uni="all" aria-pressed="true" title="Scan every liquid stock in the data">All liquid stocks</button>')
h = R(h, '<div id="regimeWhy" class="muted">Loading BTCUSDT Daily and 4H candles from Binance.</div>', '<div id="regimeWhy" class="muted">Loading IHSG Daily candles.</div>')
# sector rotation panel after the regime panel
h = R(h, '''  <div class="vhead view" data-view="watch">''', '''  <section class="panel view" data-view="pasar" aria-labelledby="h-sector">
    <div class="panel-head"><h2 id="h-sector">Sector rotation</h2><span class="muted small" id="sectorMeta">Appears after a scan</span></div>
    <div id="sectorBody"><div class="empty">Appears after a scan.</div></div>
    <p class="foot" style="margin:8px 0 0">Quadrants (RRG-style): <b>Leading</b> = outperforming IHSG and improving · <b>Weakening</b> = outperforming but fading · <b>Improving</b> = underperforming but turning up · <b>Lagging</b> = underperforming and fading. A stock in a leading sector gets a confluence point; sector never issues a signal by itself.</p>
  </section>

  <div class="vhead view" data-view="watch">''')
# 15m candidates do not exist for BEI
h = R(h, '<section class="panel view" data-view="sinyal" aria-labelledby="h-cand" id="candPanel">', '<section class="panel view" data-view="sinyal" aria-labelledby="h-cand" id="candPanel" hidden data-off="1">')
# universe panel
h = R(h, '<label class="uni-opt"><input type="radio" name="uniMode" value="all"><div><b>All crypto USDT pairs</b><div class="muted small">Every Binance spot USDT pair that passes the volume, listing-age and exclusion filters.',
     '<label class="uni-opt"><input type="radio" name="uniMode" value="all"><div><b>All liquid stocks</b><div class="muted small">Every stock in the published data (config/universe.txt) that passes the traded-value, price, history, status and fundamental filters.')
h = R(h, '<label for="minVolIn"><b>Min 24h volume (USDT)</b><span class="muted small">Pairs below this 24h trading volume are skipped. Applies to All crypto mode; selected coins are always scanned.</span></label>',
     '<label for="minVolIn"><b>Min average traded value, 20 sessions (IDR)</b><span class="muted small">Stocks below this average daily value are skipped. Applies to All liquid stocks mode; selected stocks are always scanned.</span></label>')
h = R(h, 'placeholder="e.g. 1000000 or 1M">', 'placeholder="e.g. 5000000000 or 5B">')
h = R(h, '<button type="button" class="sm" data-vol="500000">500K</button><button type="button" class="sm" data-vol="1000000">1M</button><button type="button" class="sm" data-vol="5000000">5M</button><button type="button" class="sm" data-vol="10000000">10M</button><button type="button" class="sm" data-vol="50000000">50M</button>',
     '<button type="button" class="sm" data-vol="1000000000">1B</button><button type="button" class="sm" data-vol="5000000000">5B</button><button type="button" class="sm" data-vol="10000000000">10B</button><button type="button" class="sm" data-vol="25000000000">25B</button><button type="button" class="sm" data-vol="50000000000">50B</button>')

# ------------------------------------------------------------------ text: timeframes, benchmark, asset class ------------------------------------------------------------------
def text_pass(s, engine=False):
    keep = []
    def _k(m): keep.append(m.group(0)); return f"@@KEEP{len(keep)-1}@@"
    s = re.sub(r"""\bd=(?:"[^"]*"|'[^']*')""", _k, s)          # SVG path data is not text
    s = _text_pass(s)
    return re.sub(r"@@KEEP(\d+)@@", lambda m: keep[int(m.group(1))], s)

def _text_pass(s):
    s = s.replace("Tradesys Edge Crypto", "Tradesys Edge IDX").replace("TRADESYS EDGE CRYPTO", "TRADESYS EDGE IDX")
    # timeframe chain: Weekly→Monthly, Daily(bias)→Weekly, 4H→Daily
    for a in ["Weekly trend", "weekly trend", "Weekly resistance", "weekly resistance", "Weekly highs", "weekly EMA10", "weekly swing high", "Weekly swing high", "WEEKLY RES", "Weekly ${esc(s.weeklyTrend", "Weekly ${s.weeklyTrend", "Weekly ${esc(a.weekly"]:
        # only the label word changes; field names such as s.weeklyTrend stay as the engine emits them
        s = s.replace(a, a.replace("Weekly", "@@MON@@", 1) if a.startswith("Weekly ${") else a.replace("Weekly", "@@MON@@").replace("weekly", "@@mon@@").replace("WEEKLY", "@@MONU@@"))
    s = s.replace('["Weekly",W', '["@@MON@@",W').replace('<b>W</b> ${esc(a.weekly.trend)}', '<b>M</b> ${esc(a.weekly.trend)}')
    for a in ["Daily bias", "Daily support", "Daily resistance", "Daily swing", "on Daily</summary>", '"Daily")}', '["Daily",a.htf', "bullish Daily", "Daily bias", "a recent Daily swing"]:
        s = s.replace(a, a.replace("Daily", "@@WK@@"))
    s = re.sub(r"(?<![0-9A-Za-z.\-])4H(?![A-Za-z0-9.])", "Daily", s); s = re.sub(r"(?<![0-9A-Za-z.\-])4h(?![A-Za-z0-9.])", "Daily", s)
    s = s.replace("@@MON@@", "Monthly").replace("@@mon@@", "monthly").replace("@@MONU@@", "MONTHLY").replace("@@WK@@", "Weekly")
    # benchmark & asset class
    for a, b in [("BTCUSDT", "IHSG"), ("ETHUSDT", "BBCA"), ("ARBUSDT", "ANTM"), ("ETH/BTC", "Breadth"), ("COIN/BTC", "STOCK/IHSG"),
                 ("relative strength vs BTC", "relative strength vs IHSG"), ("Relative strength vs BTC", "Relative strength vs IHSG"),
                 ("7D vs BTC", "1W vs IHSG"), ("30D vs BTC", "1M vs IHSG"), ("90D vs BTC", "3M vs IHSG"),
                 ("Binance spot", "BEI"), ("Binance", "BEI data"), ("altcoins", "stocks"), ("altcoin", "stock"), ("Altcoins", "Stocks"),
                 ("USDT pairs", "stocks"), ("USDT pair", "stock"), ("crypto USDT", "BEI"), ("Spot Long", "BEI Long"), ("SPOT LONG", "BEI LONG"),
                 ("24h volume", "Avg value 20D"), ("24h vol", "Value 20D"), ("24h %", "1D %"), ("Price · 24h", "Price · 1D"), ("<b>24h</b>", "<b>1D</b>"),
                 ("Early movers", "Early watch"), ("Early mover", "Early watch"), ("early movers", "early watch"), ("early mover", "early watch"), ("EARLY MOVER", "EARLY WATCH")]:
        s = s.replace(a, b)
    s = re.sub(r"\bBTC\b", "IHSG", s)
    s = re.sub(r"\bcoins\b", "stocks", s); s = re.sub(r"\bCoins\b", "Stocks", s); s = re.sub(r"\bcoin\b", "stock", s); s = re.sub(r"\bCoin\b", "Stock", s)
    s = re.sub(r"\bpairs\b", "stocks", s); s = re.sub(r"\bPairs\b", "Stocks", s); s = re.sub(r"\bpair\b", "stock", s); s = re.sub(r"\bPair\b", "Stock", s)
    s = re.sub(r"\bcrypto\b", "stocks", s)
    # Indonesian dictionary values
    s = s.replace("koin", "saham").replace("Koin", "Saham").replace("pasangan", "saham")
    return s

h = text_pass(h); u = text_pass(u)
Path(HERE / "_ui_dump.js").write_text(u)
html = h + "\n<script src=\"dataio.js\"></script>\n<script src=\"engine.js\"></script>\n" + (HERE / "runtime.js").read_text() + "\n" + u

# ------------------------------------------------------------------ final text fixes (after the text pass) ------------------------------------------------------------------
F = [
 ('top-down: Weekly → Daily → Daily → 1H</span>', 'top-down: Monthly → Weekly → Daily → 1H</span>'),
 ('<tr><td class="l"><b>Weekly</b> (stock)</td><td class="l">Big-picture trend (monthly EMA10 + structure)', '<tr><td class="l"><b>Monthly</b> (stock)</td><td class="l">Big-picture trend (monthly EMA10 + structure)'),
 ('<tr><td class="l"><b>Daily</b> (IHSG + stock)</td><td class="l">IHSG regime, relative strength vs IHSG, and the stock\'s Weekly bias.</td>', '<tr><td class="l"><b>Weekly</b> (stock) · <b>Daily</b> (IHSG)</td><td class="l">IHSG regime (Daily), relative strength vs IHSG, sector rotation, and the stock\'s Weekly bias.</td>'),
 ('The page scans when it opens, every 15 minutes while it is open and 3 minutes after every Daily close, reading the last 12 1H candles each time.', 'GitHub Actions refreshes the BEI data every hour during the session (about 09:25–15:25 UTC+7) and after the close (about 16:45 and 18:35). The page scans when it opens and whenever a new data file is published (checked every 5 minutes), reading the last 14 1H candles (about two sessions) each time.'),
 ('<p><b>Daily</b>: when a Daily candle closes, <span class="num">03:00 · 07:00 · 11:00 · 15:00 · 19:00 · 23:00</span> UTC+7; with the page open, the auto-scan runs 3 minutes later (around xx:03). <b>1H</b>: the trigger is read at every scan (the last 12 1H candles), and every 15 minutes while the dashboard is open.</p>', '<p><b>Daily</b>: after the closing auction (16:15 UTC+7, data about 16:40). <b>1H</b>: during the session, after each hourly data refresh (about 15 minutes after the hour; Yahoo data is delayed ±15 minutes). <b>Weekly</b> bias: Friday close. Do not trade the first 15 minutes of session I, and never buy a stock locked at ARA.</p>'),
 ('A signal is valid for <b>3 × Daily candles (12 hours)</b>.', 'A signal is valid for <b>3 trading days</b> (weekends and exchange holidays are skipped).'),
 ('3. No bad headline in the news box.', '3. No negative disclosure on IDX (keterbukaan informasi), no cum date or earnings release in the next 2 sessions.'),
 ('Prices stream live from BEI data while this page is open, and open positions and entry zones are checked on every price tick. The page scans when it opens, every 15 minutes while it is open, and 3 minutes after every Daily close. Telegram alerts come from your GitHub Actions workflow, which runs every 4 hours even when this page is closed.', 'Prices come from the data files published by GitHub Actions (hourly during the session, delayed ±15 minutes), and open positions and entry zones are checked whenever new data arrives. Telegram alerts from GitHub Actions (secrets TG_TOKEN and TG_CHAT) are sent even when this page is closed; the settings below send alerts from this browser while it is open.'),
 ('Token unlocks are not covered; check them on the pre-trade checklist.', 'US data moves foreign flow and the rupiah. IDX corporate events (earnings, cum dates, RUPS, MSCI/FTSE rebalancing) are not covered; check them on the pre-trade checklist.'),
 ('Market data from BEI: Weekly (built from Daily) for context, Daily for regime, RS and bias, Daily for structure and the plan, 1H for the entry trigger. IHSG dominance and float ratio from CoinGecko; stocks without float data are not blocked and show "–".', 'Market data: Yahoo Finance via GitHub Actions (split-adjusted, not dividend-adjusted, delayed ±15 minutes). Monthly and Weekly candles are built from Daily for context and bias, Daily for the IHSG regime, RS, structure and the plan, 1H for the entry trigger. Sector, free float and fundamentals from data/fundamentals.json (weekly); stocks without float data are not blocked and show "–".'),
 ('/* chart timeframe per stock: Daily comes with the analysis; 1D, 1H and 15m are loaded on demand', '/* chart timeframe per stock: Daily comes with the analysis; 1W and 1H are loaded on demand'),
 ('function tfStale(v,tf){ if(!v) return true; if(Date.now()-v.at>=Math.min(TF_MS[tf],6e5)) return true; const t=v.candles&&v.candles.t; return !!(t&&t.length&&t[t.length-1]+TF_MS[tf]<=Date.now()); }',
  'function tfStale(v,tf){ if(!v) return true; return Date.now()-v.at>=10*60e3; } // BEI data is static between GitHub Actions runs (weekends and holidays have no candle)'),
 ('Download config.json and upload it to the root of your regime-radar-alerts repository (Add file → Upload files, replacing the old file)', 'Download config.json and upload it to the <b>config</b> folder of this app\'s GitHub repository (open config → Add file → Upload files, replacing config/config.json)'),
 ('"Downloaded, including the current trading halt. Upload it to the regime-radar-alerts repository.":"Downloaded. Upload it to the regime-radar-alerts repository."', '"Downloaded, including the current trading halt. Upload it as config/config.json in this app\'s repository.":"Downloaded. Upload it as config/config.json in this app\'s repository."'),
 ('your GitHub workflow keeps sending every 4 hours, so turn on only one', 'your GitHub workflow keeps sending after every data refresh, so turn on only one'),
 ('including by the 4-hour scan', 'including by the GitHub Actions scan'),
 ('<th class="l">Bias D / Daily</th>', '<th class="l">Bias W / D</th>'),
 ('placeholder="Add stocks, e.g. BBCA, SOLUSDT, LINKUSDT"', 'placeholder="Add stocks, e.g. BBCA, BBRI, TLKM"'),
 ('<th>Value 20D (USDT)</th>', '<th>Value 20D</th>'),
 ('<summary>SMC details · structure, liquidity, news</summary>', '<summary>SMC details · structure, liquidity</summary>'),
 ('const newsBox=sym=>`<div class="newsbox" data-news="${esc(sym)}"><div class="label">Latest news</div><div class="muted small">Loading headlines…</div></div>`;', 'const newsBox=sym=>"";'),
 ('<label><input type="checkbox" data-ntk="candidate"> Early entry candidates (15m, not official signals)</label>', ''),
 ('document.querySelectorAll(".view").forEach(el=>{ el.hidden=el.dataset.view!==v; });', 'document.querySelectorAll(".view").forEach(el=>{ el.hidden=el.dataset.view!==v||el.dataset.off==="1"; });'),
 ('const now=Date.now(); // Daily candles close at 03,07,11,15,19,23 UTC+7 = 20,00,04,08,12,16 UTC\n  const H=3600e3, nc=Math.ceil((now+1)/(4*H))*4*H; // UTC multiples of Daily are 00,04,08,12,16,20 UTC',
  'const now=Date.now(); // BEI Daily candle closes 16:15 UTC+7 (09:15 UTC) on trading days\n  const H=3600e3; let nc=Math.floor((now+7*H)/864e5)*864e5-7*H+16.25*H; while(nc<=now||!E.isTradingDay(nc,CFG)) nc+=864e5;'),
 ('· scan ~3 min later`;', '· data ~16:40`;'),
 ('  refreshLive(); setInterval(refreshLive,15000); armCands();', '  refreshLive(); setInterval(refreshLive,60000);'),
]
for a, b in F:
    if a not in html: raise SystemExit("fix not found: " + a[:100])
    html = html.replace(a, b)
# early-watch explainer: replace the crypto backtest claims (EN + ID)
html = RX(html, r'<p style="margin:0">Each stock outside the RS top 20% is scored.*?</p>\n      <p style="margin:0">Backtest on ~1,000 days.*?</p>',
  '<p style="margin:0">Each stock outside the RS top 20% is scored 0–100 from six daily signals: <b>RS acceleration</b> (RS rank up 30+ percentile points in 5 sessions, +30), <b>value without price</b> (3-session traded value ≥ 2× the 30-session average while price moved &lt; 8%, +20), <b>base breakout</b> (close above a tight 30-session range on ≥ 1.5× value, +20), <b>volatility squeeze</b> above EMA50 (+10), <b>OBV divergence</b> (+10) and <b>flow proxy accumulation</b> (+10). Score 35+ is listed; 45+ sends an alert (once per stock per week). A stock that closed near ARA is flagged: do not chase it.</p>\n      <p style="margin:0">Not yet backtested on BEI data: the weights come from the crypto version and are hypotheses. Run the pooled backtest and keep a journal before relying on it. Watchlist only, never a buy signal.</p>', 1, re.S)
html = RX(html, r'<p style="margin:0">Setiap saham di luar top 20% RS diberi skor.*?</p>\n      <p style="margin:0">Backtest dengan ~1\.000 hari.*?</p>',
  '<p style="margin:0">Setiap saham di luar top 20% RS diberi skor 0–100 dari enam sinyal harian: <b>RS acceleration</b> (peringkat RS naik 30+ poin persentil dalam 5 sesi, +30), <b>nilai transaksi tanpa pergerakan harga</b> (nilai 3 sesi ≥ 2× rata-rata 30 sesi sementara harga bergerak &lt; 8%, +20), <b>base breakout</b> (close di atas range 30 sesi yang sempit dengan nilai ≥ 1,5×, +20), <b>volatility squeeze</b> di atas EMA50 (+10), <b>OBV divergence</b> (+10), dan <b>flow proxy akumulasi</b> (+10). Skor 35+ masuk daftar; 45+ mengirim alert (sekali per saham per minggu). Saham yang ditutup dekat ARA diberi tanda: jangan dikejar.</p>\n      <p style="margin:0">Belum di-backtest pada data BEI: bobot berasal dari versi crypto dan masih hipotesis. Jalankan backtest gabungan dan catat jurnal sebelum mengandalkannya. Hanya watchlist, bukan sinyal beli.</p>', 1, re.S)
# Indonesian dictionary: drop entries whose translation no longer matches the ported English (timeframes, crypto terms)
import json
m = re.search(r"const I18N_ID=(\{.*?\});\n", html)
d = json.loads(m.group(1))
TF = lambda t, idw: sorted(re.findall(r"(?i)\b(daily|weekly|monthly)\b", t) and [x.lower() for x in re.findall(r"(?i)\b(daily|weekly|monthly)\b", t)] or [])
IDMAP = {"harian": "daily", "mingguan": "weekly", "bulanan": "monthly"}
def tfs(t, idv=False):
    out = [x.lower() for x in re.findall(r"(?i)\b(daily|weekly|monthly)\b", t)]
    if idv: out += [IDMAP[x.lower()] for x in re.findall(r"(?i)\b(harian|mingguan|bulanan)\b", t)]
    return sorted(out)
BAD = re.compile(r"USDT|[Cc]rypto|koin|Koin|4 jam|Binance|CoinGecko|\bBTC\b|token|15 menit|12 jam|xx:03")
drop = 0
for k in list(d["ex"]):
    v = d["ex"][k]
    if not isinstance(v, str): continue
    if BAD.search(v) or tfs(k) != tfs(v, True): del d["ex"][k]; drop += 1
d["pat"] = [p for p in d["pat"] if not BAD.search(p[1]) and tfs(p[0]) == tfs(p[1], True)]
sah = lambda t: re.sub(r"\bstocks?\b", "saham", re.sub(r"\bStocks?\b", "Saham", t))
d["ex"] = {k: (sah(v) if isinstance(v, str) else v) for k, v in d["ex"].items()}
d["pat"] = [[p[0], sah(p[1])] + p[2:] for p in d["pat"]]
d["ex"].update(json.loads((HERE / "i18n_idx.json").read_text()))
html = html[:m.start(1)] + json.dumps(d, ensure_ascii=False, separators=(",", ":")) + html[m.end(1):]
print("i18n dropped", drop)
# guard: the text pass must never rename engine field names
for bad in ["monthlyTrend", "a.monthly", "s.monthly", "monthlyWarn", "stockDaily("]:
    if bad in html: raise SystemExit(f"text pass renamed a code identifier: {bad}")
OUT.write_text(html)
print("ok", len(html))
