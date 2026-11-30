// Tradesys Edge IDX · server-side scan (GitHub Actions) after the BEI data refresh.
// Runs the same engine as the web app on the freshly written files and sends NEW alerts to Telegram
// (secrets TG_TOKEN, TG_CHAT). It cannot read the browser journal; settings come from config/config.json
// (download it from the web app: Settings → Telegram alerts (GitHub)). Dedupe across runs via state/*.json.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const E = require(path.join(ROOT, 'engine.js'));
const D = require(path.join(ROOT, 'dataio.js'));
const OUT = process.env.OUT_DIR || path.join(ROOT, '_site', 'data');
const STATE = process.env.STATE_DIR || path.join(ROOT, 'state');
const SITE = (process.env.SITE_URL || '').replace(/\/$/, '');
const readJ = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const writeJ = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(o)); };

const cfg = readJ(path.join(ROOT, 'config', 'config.json'), {});
const meta = readJ(path.join(OUT, 'meta.json'), null);
if (!meta) { console.log('::error::meta.json missing'); process.exit(1); }
const now = Date.now();
const prov = D.makeProvider(async rel => readJ(path.join(OUT, rel), null));

async function macro() {
  const out = [];
  for (const u of ['https://nfs.faireconomy.media/ff_calendar_thisweek.json', 'https://nfs.faireconomy.media/ff_calendar_nextweek.json']) {
    try { const r = await fetch(u); if (r.ok) { const j = await r.json(); if (Array.isArray(j)) out.push(...j); } } catch {}
  }
  return out;
}
async function tg(text) {
  const tok = process.env.TG_TOKEN, chat = process.env.TG_CHAT; if (!tok || !chat) return false;
  for (let t = String(text); t.length; t = t.slice(4000)) {
    const r = await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text: t.slice(0, 4000), disable_web_page_preview: true }) });
    const j = await r.json().catch(() => ({})); if (!j.ok) { console.log('::warning::Telegram: ' + (j.description || r.status)); return false; }
  }
  return true;
}

const st = {
  sent: readJ(path.join(STATE, 'sent.json'), {}),
  plans: readJ(path.join(STATE, 'plans.json'), {}),
  run: readJ(path.join(STATE, 'run.json'), {}),
  rsHistory: readJ(path.join(STATE, 'rs_history.json'), [])
};
const res = await E.scan(prov, cfg, { now, journal: [], prevRegime: st.run.regime || null, rsHistory: st.rsHistory, lastSummaryDay: st.run.lastSummaryDay || null,
  frozen: st.plans, macro: await macro(), concurrency: 8 }, () => {});

const halt = cfg.planHalt && cfg.planHalt.until > now ? cfg.planHalt : null;
const keyOf = m => m.id || (m.kind === 'signal' ? 'sig-' + (/ID: (\S+)/.exec(m.text) || [])[1] : m.kind === 'regime' ? `regime-${E.dayKey(res.regime.since)}-${res.regime.reg}` : m.kind === 'brake' ? 'brake-' + E.dayKey(now) : m.kind === 'summary' ? 'summary-' + (res.summary && res.summary.day) : null);
let sent = 0;
for (const m of res.messages) {
  const k = keyOf(m); if (!k || st.sent[k]) continue;
  let text = m.text;
  if (m.kind === 'signal') {
    const s = res.signals.find(x => text.includes(x.id)), ex = s && E.PLAN_DEFAULTS['exec_' + s.playbook];
    text = (halt ? `⛔ INFO ONLY — trading is halted by the trading plan until ${E.fmtWIB(halt.until)}\n` : '') + text + (ex ? `\nExecution: ${ex}` : '');
  }
  if (SITE && (m.kind === 'signal' || m.kind === 'summary')) text += `\n${SITE}/#${m.kind === 'signal' ? 'sinyal' : 'dashboard'}`;
  text += '\nNot financial advice. Data delayed ±15 min; check the price in your broker app.';
  const ok = await tg(text);
  if (ok || !process.env.TG_TOKEN) st.sent[k] = now;
  if (ok) sent++;
}
// prune dedupe keys older than 60 days
for (const [k, t] of Object.entries(st.sent)) if (now - t > 60 * 864e5) delete st.sent[k];
for (const p of res.plansOut || []) if (!st.plans[p.key]) st.plans[p.key] = p;
for (const [k, p] of Object.entries(st.plans)) if (now - (p.createdAt || 0) > 120 * 864e5) delete st.plans[k];
st.rsHistory = [res.todaySnap, ...st.rsHistory.filter(h => h.day !== res.todaySnap.day)].slice(0, 30);
st.run = { regime: res.regime.reg, at: now, lastSummaryDay: res.summary ? res.summary.day : st.run.lastSummaryDay || null };
for (const [k, v] of Object.entries(st)) writeJ(path.join(STATE, (k === 'rsHistory' ? 'rs_history' : k) + '.json'), v);

const r2 = x => x == null ? null : +(+x).toPrecision(6);
writeJ(path.join(OUT, 'signals.json'), { at: now, regime: res.regime.reg, signals: res.signals.map(s => ({ id: s.id, sym: s.sym, playbook: s.playbook, entry: s.entry, stop: s.stop, tp1: s.tp1, tp2: s.tp2, lots: s.lots, rr: r2(s.rr), validUntil: s.validUntil })),
  smc: res.smc.map(a => ({ sym: a.sym, signal: a.signal, zone: a.zone ? [a.zone.lo, a.zone.hi] : null, why: a.why })), sectors: res.sectors.map(s => ({ name: s.name, status: s.status, score: r2(s.score) })), early: res.earlyMovers.map(e => ({ sym: e.sym, score: e.score })) });
console.log(`regime ${res.regime.reg} · ${res.rs.length} stocks · ${res.signals.length} signals · ${res.messages.length} messages · ${sent} sent to Telegram`);
console.log(`IHSG ${E.fp(res.btcSeries.c.at(-1))} · regime ${res.regime.reg}${res.regime.confirmed ? '' : ' (unconfirmed)'} · breadth ${res.regime.breadth ? res.regime.breadth.pct.toFixed(0) + '%' : 'n/a'}`);
console.log('RS top 10: ' + res.rs.slice(0, 10).map(r => `${r.sym} ${r.score.toFixed(1)}${r.pass ? '✓' : ''}`).join(', '));
console.log('sectors: ' + res.sectors.map(s => `${s.name}=${s.status}`).join(', '));
console.log('early watch: ' + res.earlyMovers.map(e => `${e.sym} ${e.score}`).join(', '));
console.log('SMC: ' + res.smc.map(a => `${a.sym}:${a.signal}`).join(', '));
for (const s of res.signals) console.log(`SIGNAL ${s.sym} ${s.playbook} entry ${s.entry} stop ${s.stop} tp1 ${s.tp1} tp2 ${s.tp2} · ${s.lots} lot · R:R ${s.rr.toFixed(2)}`);
for (const r of res.rejected.slice(0, 10)) console.log(`rejected ${r.sym} ${r.playbook}: ${r.why}`);
console.log('excluded: ' + res.excluded.map(x => `${x.sym} (${x.why})`).join('; '));
if (res.warnings.length) console.log('warnings: ' + res.warnings.join(' | '));
