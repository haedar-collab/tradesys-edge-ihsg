const { chromium } = require("/opt/npm-tools/node_modules/playwright");
(async () => {
  const url = process.argv[2] || "http://localhost:8765/";
  const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const pg = await b.newPage({ viewport: { width: 1360, height: 900 } });
  const errs = []; pg.on("pageerror", e => errs.push("pageerror: " + e.message + " " + (e.stack||"").split("\n")[1]));
  pg.on("console", m => { if (m.type() === "error" && !/TUNNEL|Failed to load/.test(m.text())) errs.push(m.text()); });
  await pg.goto(url + "#smc");
  await pg.waitForFunction(() => /Scanned/.test(document.getElementById("statusText").textContent), null, { timeout: 90000 });
  await pg.click("#modeBtn"); await pg.waitForTimeout(500);
  const rows = await pg.$$("#smcPlan [data-pv]"); console.log("plan rows", rows.length);
  if (rows.length) { await rows[0].click(); await pg.waitForTimeout(2500); }
  await pg.screenshot({ path: "/tmp/shots/smc_full.png", fullPage: true });
  // on-demand analysis of a non-candidate
  await pg.fill("#odaInput", "TLKM"); await pg.click("#odaForm button[type=submit]"); await pg.waitForTimeout(3000);
  console.log("oda msg:", await pg.textContent("#odaMsg"));
  await pg.evaluate(() => { location.hash = "pasar"; }); await pg.waitForTimeout(800);
  await pg.screenshot({ path: "/tmp/shots/pasar_full.png", fullPage: true });
  await pg.evaluate(() => { location.hash = "pengaturan"; }); await pg.waitForTimeout(800);
  await pg.screenshot({ path: "/tmp/shots/set_full.png", fullPage: true });
  console.log(errs.join("\n")); await b.close();
})();
