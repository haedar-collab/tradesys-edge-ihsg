// Headless check: load the app against a local server, wait for the scan, collect console errors, screenshot each view.
const { chromium } = require("/opt/npm-tools/node_modules/playwright");
(async () => {
  const url = process.argv[2] || "http://localhost:8765/", out = process.argv[3] || "/tmp/shots";
  require("fs").mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const pg = await b.newPage({ viewport: { width: 1360, height: 900 } });
  const errs = [];
  pg.on("console", m => { if (m.type() === "error" || m.type() === "warning") errs.push(m.type() + ": " + m.text()); });
  pg.on("pageerror", e => errs.push("pageerror: " + e.message + "\n" + (e.stack || "").split("\n").slice(0, 3).join("\n")));
  pg.on("requestfailed", r => errs.push("reqfail: " + r.url()));
  await pg.goto(url + "#dashboard");
  await pg.waitForFunction(() => /Scanned|stopped|error/i.test((document.getElementById("statusText") || {}).textContent || ""), null, { timeout: 90000 }).catch(() => errs.push("timeout waiting for scan"));
  await pg.waitForTimeout(2500);
  console.log("status:", await pg.textContent("#statusText"));
  console.log("banners:", (await pg.textContent("#banners")).slice(0, 600));
  for (const v of ["dashboard", "pasar", "smc", "watch", "sinyal", "risiko", "jurnal", "guide", "pengaturan"]) {
    await pg.evaluate(v => { location.hash = v; }, v); await pg.waitForTimeout(900);
    await pg.screenshot({ path: `${out}/${v}.png`, fullPage: true });
  }
  console.log("errors:\n" + errs.join("\n"));
  await b.close();
})();
