// Load the app with one pending signal already in the journal (the state that crashed on 30 Nov)
const { chromium } = require("/opt/npm-tools/node_modules/playwright");
const seed = require("fs").readFileSync("/tmp/seed.json", "utf8");
(async () => {
  const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const pg = await b.newPage({ viewport: { width: 1360, height: 900 } });
  const errs = []; pg.on("pageerror", e => errs.push(e.message));
  await pg.addInitScript(s => { if (!sessionStorage.getItem("seeded")) { localStorage.setItem("tei.db.v1", s); sessionStorage.setItem("seeded", "1"); } }, seed);
  await pg.goto("http://localhost:8765/#sinyal");
  await pg.waitForFunction(() => /Scanned|stopped/.test(document.getElementById("statusText").textContent), null, { timeout: 90000 }).catch(() => errs.push("timeout"));
  await pg.waitForTimeout(2000);
  console.log("status:", await pg.textContent("#statusText"));
  console.log("banner:", (await pg.textContent("#banners")).trim().slice(0, 200) || "(none)");
  console.log("eval:", await pg.evaluate(() => { try { return JSON.stringify({ sig: LAST && LAST.signals.length, smc: LAST && LAST.smc.map(a => a.sym + ":" + a.signal + ":" + (a.weekly && a.weekly.trend)).join(","), cfg: [CFG.smcBuyOnly, CFG.minValB] }); } catch (e) { return "ERR " + e.message; } }));
  await pg.screenshot({ path: "/tmp/shots/seeded.png" });
  console.log("pageerrors:", errs);
  await b.close();
})();
