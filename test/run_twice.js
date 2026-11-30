// Reproduce a second scan with frozen plans + a journal entry from the first scan (browser path)
const fs = require("fs"), path = require("path");
const E = require("../engine.js"), D = require("../dataio.js");
const dir = path.join(__dirname, "data");
const prov = D.makeProvider(async rel => JSON.parse(fs.readFileSync(path.join(dir, rel), "utf8")));
const cfg = { minValB: 0.5, smcBuyOnly: 0, smcHtfBull: 0, minRR: 1.2 };
(async () => {
  const now = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"))).gen + 8 * 3600e3;
  const r1 = await E.scan(prov, cfg, { now, journal: [] });
  const frozen = {}; for (const p of r1.plansOut) frozen[p.key] = JSON.parse(JSON.stringify(p));
  const journal = r1.signals.map(s => Object.assign(JSON.parse(JSON.stringify(E.signalRecord ? E.signalRecord(s, now) : s)), { status: "baru" }));
  console.log("first", r1.signals.length, "plans", r1.plansOut.length);
  const r2 = await E.scan(prov, cfg, { now: now + 3600e3, journal, frozen });
  console.log("second ok", r2.signals.length, r2.smc.map(a => a.sym + ":" + a.signal).join(","));
})().catch(e => { console.error("FAIL", e.stack || e); process.exit(1); });
