<script>
/* Tradesys Edge IDX · web runtime.
   Browser-only pieces: a small document store in localStorage, the BEI data files published by GitHub Actions
   (data/meta.json, data/l/*.json, data/fundamentals.json; see dataio.js), the US macro calendar, and file downloads.
   No server, no API key, no broker connection. */
(function(){
"use strict";
const KEY="tei.db.v1", CKEY="tei.cache.v1";
const CAP={scans:60,backtests:10,results:3,events:400,signals:800,reviews:120,regimes:120,rsDaily:90,plans:600,summaries:90};
let S={}; try{ S=JSON.parse(localStorage.getItem(KEY)||"{}")||{}; }catch(e){ S={}; }
const clone=x=>x==null?x:JSON.parse(JSON.stringify(x));
const subs=new Set(); let nT=null, sT=null;
function prune(){ for(const [c,n] of Object.entries(CAP)){ const col=S[c]; if(!col) continue; const ids=Object.keys(col); if(ids.length<=n) continue; ids.sort((a,b)=>(col[a].__ts||0)-(col[b].__ts||0)); for(const id of ids.slice(0,ids.length-n)) delete col[id]; } }
function save(){ clearTimeout(sT); sT=setTimeout(()=>{ prune(); try{ localStorage.setItem(KEY,JSON.stringify(S)); }
  catch(e){ for(const c of ["results","backtests","scans"]) if(S[c]){ const ids=Object.keys(S[c]).sort((a,b)=>(S[c][a].__ts||0)-(S[c][b].__ts||0)); for(const id of ids.slice(0,Math.max(0,ids.length-1))) delete S[c][id]; }
    try{ localStorage.setItem(KEY,JSON.stringify(S)); }catch(e2){ window.dispatchEvent(new CustomEvent("tec-storage-full")); } } },150); }
function notify(){ clearTimeout(nT); nT=setTimeout(()=>{ for(const f of Array.from(subs)) try{ f(); }catch(e){ console.error(e); } },25); }
window.addEventListener("storage",e=>{ if(e.key!==KEY) return; try{ S=JSON.parse(e.newValue||"{}")||{}; }catch(x){ S={}; } notify(); });
const split=p=>{ const a=String(p).split("/"); return [a[0],a.slice(1).join("/")]; };
const strip=d=>{ if(!d) return d; const o=clone(d); delete o.__ts; return o; };
const docSnap=(id,d)=>({id,exists:!!d,data:()=>d?strip(d):undefined});
function write(path,data,merge){ const [c,id]=split(path); S[c]=S[c]||{}; const cur=S[c][id];
  if(merge&&!cur){ const e=new Error("Document does not exist"); e.code="not_found"; throw e; }
  S[c][id]=Object.assign(merge?cur:{},clone(data),{__ts:merge&&cur&&cur.__ts?cur.__ts:Date.now()}); save(); notify(); }
function docRef(path){ const [c,id]=split(path); return {
  id, path,
  get:async()=>docSnap(id,S[c]&&S[c][id]),
  set:async d=>write(path,d,false),
  update:async d=>write(path,d,true),
  delete:async()=>{ if(S[c]){ delete S[c][id]; save(); notify(); } },
  onSnapshot(cb,err){ const f=()=>cb(docSnap(id,S[c]&&S[c][id])); subs.add(f); setTimeout(f,0); return ()=>subs.delete(f); } }; }
function query(c,filters,order,lim){
  const run=()=>{ let rows=Object.entries(S[c]||{}).map(([id,d])=>({id,d}));
    for(const [f,op,v] of filters) rows=rows.filter(r=>{ const x=r.d[f]; return op==="=="?x===v:op==="!="?x!==v:op===">"?x>v:op===">="?x>=v:op==="<"?x<v:op==="<="?x<=v:true; });
    for(const [f,dir] of order.slice().reverse()) rows.sort((a,b)=>{ const x=a.d[f], y=b.d[f]; const k=x==null&&y==null?0:x==null?1:y==null?-1:x<y?-1:x>y?1:0; return dir==="desc"?-k:k; });
    if(lim) rows=rows.slice(0,lim);
    const docs=rows.map(r=>docSnap(r.id,r.d)); return {docs,size:docs.length,empty:!docs.length}; };
  return {
    where:(f,op,v)=>query(c,filters.concat([[f,op,v]]),order,lim),
    orderBy:(f,dir="asc")=>query(c,filters,order.concat([[f,dir]]),lim),
    limit:n=>query(c,filters,order,n),
    doc:id=>docRef(c+"/"+id),
    get:async()=>run(),
    onSnapshot(cb,err){ const f=()=>cb(run()); subs.add(f); setTimeout(f,0); return ()=>subs.delete(f); } };
}
const db={ doc:docRef, collection:c=>query(c,[],[],0),
  exportAll:()=>{ const o={}; for(const [c,col] of Object.entries(S)) o[c]=Object.fromEntries(Object.entries(col).map(([id,d])=>[id,strip(d)])); return o; },
  importAll:(o)=>{ const next={}; for(const [c,col] of Object.entries(o)){ next[c]={}; for(const [id,d] of Object.entries(col)) next[c][id]=Object.assign(clone(d),{__ts:Date.now()}); } S=next; save(); notify(); },
  clearAll:()=>{ S={}; try{ localStorage.removeItem(KEY); }catch(e){} notify(); },
  bytes:()=>{ try{ return (localStorage.getItem(KEY)||"").length; }catch(e){ return 0; } } };

/* ---------- market data: static BEI files from GitHub Actions ---------- */
let CC={}; try{ CC=JSON.parse(localStorage.getItem(CKEY)||"{}")||{}; }catch(e){ CC={}; }
const MEM=new Map();
function cacheGet(k,stale,persist){ const m=MEM.get(k)||(persist?CC[k]:null); if(m&&Date.now()-m.at<stale) return clone(m.v); return undefined; }
function cachePut(k,v,persist){ const e={at:Date.now(),v}; MEM.set(k,e); if(persist){ CC[k]=e; const ks=Object.keys(CC); if(ks.length>100){ ks.sort((a,b)=>CC[a].at-CC[b].at).slice(0,ks.length-100).forEach(x=>delete CC[x]); } try{ localStorage.setItem(CKEY,JSON.stringify(CC)); }catch(x){} } }
async function getJson(url,ms=20000){ const ctl=new AbortController(), t=setTimeout(()=>ctl.abort(),ms);
  try{ const r=await fetch(url,{signal:ctl.signal,cache:"no-cache"}); const txt=await r.text(); let j=null; try{ j=JSON.parse(txt); }catch(e){}
    if(!r.ok){ const e=new Error("HTTP "+r.status+" for "+url.replace(/\?.*$/,"")); e.status=r.status; throw e; } if(j==null){ const e=new Error("Invalid JSON at "+url.replace(/\?.*$/,"")); e.status=0; throw e; } return j; }
  catch(e){ if(e&&e.name==="AbortError"){ const x=new Error("timeout loading "+url.replace(/\?.*$/,"")); x.status=0; throw x; } throw e; }
  finally{ clearTimeout(t); } }
// data location: same site (data/) by default; Settings → Data source can point to another deployment
const dataBase=()=>{ let b="data/"; try{ b=localStorage.getItem("tei.dataBase")||"data/"; }catch(e){} return b.replace(/\/?$/,"/"); };
let META=null, META_AT=0;
async function metaFresh(maxAge){ if(META&&Date.now()-META_AT<(maxAge||60e3)) return META;
  const m=await getJson(dataBase()+"meta.json?t="+Math.floor(Date.now()/30e3));
  if(!m||!Array.isArray(m.tickers)) throw new Error("meta.json has no tickers");
  if(META&&META.gen!==m.gen) PROV.clear(); META=m; META_AT=Date.now(); window.TEI_META=m; return m; }
const PROV=IdxData.makeProvider(async rel=>{ if(rel==="meta.json") return metaFresh(); const m=await metaFresh(); return getJson(dataBase()+rel+"?g="+(m.gen||0)); },{cacheMs:30*60e3});
function tErr(message,retryable){ return {code:"tool_error",message,retryable:!!retryable}; }
const FF=["https://nfs.faireconomy.media/ff_calendar_thisweek.json","https://nfs.faireconomy.media/ff_calendar_nextweek.json"];
const dataErr=e=>{ const x=tErr("BEI data files: "+(e&&e.message||"unavailable")+". Check that the GitHub Actions workflow has run (Actions → Update BEI data & deploy) or the data source in Settings.",true); x.code=e&&e.status===404?"not_found":"network_error"; return x; };
const TOOLS={
  "BEI":{
    "spot.klines":async i=>{ try{ return await PROV.klines(i.symbol,i.interval,i.limit); }catch(e){ throw dataErr(e); } },
    "spot.ticker24hr":async()=>{ try{ const m=await metaFresh(); return m.tickers.map(t=>({symbol:t.s,lastPrice:t.c,prevClose:t.pc,quoteVolume:t.val20||0,priceChangePercent:t.pc?(t.c/t.pc-1)*100:null,lastT:t.td?t.td*1000:null})); }catch(e){ throw dataErr(e); } },
    "fundamentals":async()=>{ try{ return await PROV.fundamentals(); }catch(e){ return {}; } },
    "meta":async()=>{ try{ return await metaFresh(); }catch(e){ throw dataErr(e); } }
  },
  "TradingView":{
    "mcp-tv-get-economic-calendar":async()=>{ let out=[], ok=false;
      for(const u of FF){ try{ const j=await getJson(u,10000); if(Array.isArray(j)){ out=out.concat(j); ok=true; } }catch(e){} }
      if(!ok) throw tErr("Economic calendar unreachable from this browser",true); return {result:out}; }
  }
};
const PERSIST={"TradingView":true};
const mcp={
  async listTools(server){ return {servers:Object.keys(TOOLS).filter(s=>!server||s===server).map(s=>({server:s,tools:Object.keys(TOOLS[s]).map(name=>({name}))}))}; },
  async callTool(server,tool,input,opts){ const fn=TOOLS[server]&&TOOLS[server][tool]; if(!fn) throw {code:"not_in_manifest",message:server+" · "+tool};
    const stale=opts&&opts.cache&&opts.cache.staleTime||0, k=server+"|"+tool+"|"+JSON.stringify(input||{});
    if(stale&&server!=="BEI"){ const hit=cacheGet(k,stale,PERSIST[server]); if(hit!==undefined) return {payload:hit}; }
    const nk="err|"+k, neg=PERSIST[server]?cacheGet(nk,30*60e3,true):undefined; if(neg) throw neg;
    try{ const v=await fn(input||{}); if(stale&&server!=="BEI") cachePut(k,v,PERSIST[server]); return {payload:v}; }
    catch(e){ if(PERSIST[server]) cachePut(nk,{code:e.code||"tool_error",message:e.message||"unavailable",retryable:false},true); throw e; } }
};
const downloads={ async save({filename,data}){ const blob=data instanceof Blob?data:new Blob([typeof data==="string"?data:JSON.stringify(data)],{type:"application/octet-stream"});
  const u=URL.createObjectURL(blob), a=document.createElement("a"); a.href=u; a.download=filename||"download"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(u),4000); return {ok:true}; } };
window.TEC_DB=db; window.TEC_WEB=true; window.TEI_DATA={dataBase,metaFresh,PROV};
window.claude={ use:async name=>({db,mcp,downloads}[name]||null) };
})();
</script>
