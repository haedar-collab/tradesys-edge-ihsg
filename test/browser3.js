const { chromium } = require("/opt/npm-tools/node_modules/playwright");
(async () => {
  const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const pg = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const errs = []; pg.on("pageerror", e => errs.push(e.message));
  await pg.addInitScript(() => localStorage.setItem("rr-lang", "id"));
  await pg.goto("http://localhost:8765/#pasar");
  await pg.waitForFunction(() => /Scanned|Dipindai|Selesai/.test(document.getElementById("statusText").textContent), null, { timeout: 90000 }).catch(()=>errs.push("timeout"));
  await pg.waitForTimeout(1500);
  await pg.screenshot({ path: "/tmp/shots/mobile_id.png", fullPage: false });
  console.log(await pg.textContent("#statusText"), errs);
  await b.close();
})();
