// Offline smoke test: run the full engine scan on test/data (synthetic or real files in the published layout)
const fs = require("fs"), path = require("path");
const E = require("../engine.js"), D = require("../dataio.js");
const dir = process.argv[2] || path.join(__dirname, "data");
const prov = D.makeProvider(async rel => JSON.parse(fs.readFileSync(path.join(dir, rel), "utf8")));
(async () => {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json")));
  const t0 = Date.now();
  const r = await E.scan(prov, Object.assign({ minValB: 0.5 }, JSON.parse(process.argv[3] || '{}')), { now: meta.gen + 3600e3 * 8, journal: [] }, () => {});
  console.log("scan ms", Date.now() - t0);
  console.log("regime", r.regime.reg, r.regime.why, "breadth", r.regime.breadth);
  console.log("rs", r.rs.length, "pass", r.rs.filter(x => x.pass).length, "excluded", r.excluded.map(x => x.sym + ":" + x.why).join(" | "));
  console.log("sectors", r.sectors.map(s => `${s.name}:${s.status}:${s.score.toFixed(1)}${s.leading ? "*" : ""}`).join(", "));
  console.log("early", r.earlyMovers.map(e => e.sym + " " + e.score).join(", "));
  console.log("smc", r.smc.map(a => `${a.sym}:${a.signal}${a.zone ? ` z${a.zone.lo}-${a.zone.hi} e${a.entry} s${a.stop} t${a.tp1}/${a.tp2}` : ""}`).join("\n  "));
  console.log("signals", r.signals.length, r.signals.map(s => `${s.sym} ${s.playbook} e${s.entry} s${s.stop} lots${s.lots} ${Math.round(s.size)}`).join(" | "));
  console.log("rejected", r.rejected.slice(0, 8));
  console.log("messages", r.messages.map(m => m.kind).join(","));
  if (r.signals[0]) console.log(r.messages.find(m => m.kind === "signal").text);
  console.log("warnings", r.warnings);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
