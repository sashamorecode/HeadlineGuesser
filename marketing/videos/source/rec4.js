const { chromium } = require('playwright');
const fs = require('fs');
const OUT = process.argv[2] || 'run1';
const GUESSES = JSON.parse(process.argv[3]); const IDS = JSON.parse(process.argv[4]); const RESULTS = process.argv[5]==='1'; // [{target:'1941-06-15', think: ms}]
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT + '/f', { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch({ args: ['--force-device-scale-factor=2.25641'] });
  const ctx = await b.newContext({ viewport: { width: 390, height: 594 }, deviceScaleFactor: 2.25641, hasTouch: false });
  const p = await ctx.newPage();
  await p.clock.install({ time: new Date('2026-12-02T15:00:00Z') });
  await p.route('**/api/**', r => r.fulfill({ status: 503, body: '' }));
  await p.route('**/data/headlines.json', async r => { const resp = await r.fetch(); const j = await resp.json(); j.daily['2026-12-02'] = IDS; r.fulfill({ response: resp, body: JSON.stringify(j), headers: { ...resp.headers(), 'content-type': 'application/json' } }); });
  await p.addInitScript(() => {
    addEventListener('DOMContentLoaded', () => {
      const s = document.createElement('style');
      s.textContent = `#finger{position:fixed;left:0;top:0;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;background:rgba(40,40,40,.22);border:3px solid rgba(255,255,255,.9);box-shadow:0 0 0 1px rgba(0,0,0,.25);pointer-events:none;z-index:99999;opacity:0;transition:transform .1s,opacity .2s,background .1s}#finger.on{opacity:1}#finger.down{transform:scale(.78);background:rgba(40,40,40,.42)}`;
      document.head.appendChild(s);
      const f = document.createElement('div'); f.id = 'finger'; document.body.appendChild(f); f.style.display='none';
      addEventListener('mousemove', e => { f.style.left = e.clientX + 'px'; f.style.top = e.clientY + 'px'; f.classList.add('on'); }, true);
      addEventListener('mousedown', () => f.classList.add('down'), true);
      addEventListener('mouseup', () => f.classList.remove('down'), true);
    });
  });
  await p.goto('http://localhost:8765/');
  await sleep(1500);
  const cdp = await ctx.newCDPSession(p);
  const frames = []; const t0 = Date.now(); const events = [];
  const ev = (name) => events.push({ name, t: (Date.now() - t0) / 1000 });
  cdp.on('Page.screencastFrame', async ({ data, metadata, sessionId }) => {
    const i = frames.length; const t = (Date.now() - t0) / 1000;
    fs.writeFileSync(`${OUT}/f/${String(i).padStart(5, '0')}.jpg`, Buffer.from(data, 'base64'));
    frames.push(t);
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 880, maxHeight: 1342, everyNthFrame: 1 });
  let mx = 200, my = 380;
  const moveTo = async (x, y, ms = 450) => { const steps = Math.max(6, Math.round(ms / 16)); for (let k = 1; k <= steps; k++) { const e = k / steps, s = e < .5 ? 2 * e * e : 1 - (-2 * e + 2) ** 2 / 2; await p.mouse.move(mx + (x - mx) * s, my + (y - my) * s); await sleep(ms / steps); } mx = x; my = y; };
  const tap = async (sel, name) => { const bb = await p.locator(sel).first().boundingBox(); await moveTo(bb.x + bb.width / 2 + (Math.random() * 6 - 3), bb.y + bb.height / 2 + (Math.random() * 4 - 2)); await sleep(120); await p.mouse.down(); await sleep(90); if (name) ev(name); await p.mouse.up(); await sleep(150); };
  await sleep(1200);
  ev('home');
  await tap('a.big-btn', 'start');
  for (let k = 0; k < GUESSES.length; k++) {
    const g = GUESSES[k];
    await sleep(400); ev('headline' + (k + 1));
    await sleep(g.think || 2500);
    // drag slider toward target
    const sl = p.locator('#slider'); const bb = await sl.boundingBox();
    const [min, max] = await sl.evaluate(e => [+e.min, +e.max]);
    const valNow = +(await sl.inputValue());
    const target = await p.evaluate(t => Math.round((Date.parse(t) - Date.parse(document.getElementById('d').min)) / 864e5), g.target);
    const th = 28, X = v => bb.x + th / 2 + (v / max) * (bb.width - th), Y = bb.y + bb.height / 2;
    await moveTo(X(valNow), Y); await p.mouse.down(); ev('drag' + (k + 1));
    // overshoot then settle, like a thumb
    const over = target + (target > valNow ? 1 : -1) * max * 0.04;
    await moveTo(X(Math.max(0, Math.min(max, over))), Y + 2, 600);
    await moveTo(X(target), Y + 1, 450);
    await p.mouse.up(); await sleep(350);
    // fine tune with month buttons
    for (let n = 0; n < 6; n++) {
      const cur = await p.locator('#d').inputValue();
      const diff = (Date.parse(g.target) - Date.parse(cur)) / 864e5;
      if (Math.abs(diff) < 40) break;
      await tap(diff > 0 ? '.nudge[data-m="1"]' : '.nudge[data-m="-1"]'); await sleep(120);
    }
    await sleep(500);
    ev('guess' + (k + 1) + ':' + await p.locator('#d').inputValue());
    await tap('button[type=submit]', 'file' + (k + 1));
    await sleep(g.hold || 2600);
    if (k < GUESSES.length - 1 || RESULTS) await tap('#next', 'next' + (k + 1)); else ev('next' + (k + 1));
  }
  if (RESULTS) { await sleep(1500); ev('results'); await sleep(3000); }
  ev('end');
  await cdp.send('Page.stopScreencast');
  const tend = (Date.now() - t0) / 1000;
  fs.writeFileSync(`${OUT}/meta.json`, JSON.stringify({ frames, events, tend }, null, 1));
  // concat list
  let txt = '';
  frames.forEach((t, i) => { const d = (i + 1 < frames.length ? frames[i + 1] : tend) - t; txt += `file 'f/${String(i).padStart(5, '0')}.jpg'\nduration ${Math.max(0.001, d).toFixed(3)}\n`; });
  txt += `file 'f/${String(frames.length - 1).padStart(5, '0')}.jpg'\n`;
  fs.writeFileSync(`${OUT}/list.txt`, txt);
  console.log(frames.length, 'frames', tend.toFixed(1), 's'); console.log(events);
  await b.close();
})();
