'use strict';
// Headliner: a static daily headline game. See scripts/build_data.py for the data format.

const LINK_PREFIX = 'https://www.huffpost.com/entry/';
const LAUNCH = [2026, 10, 30]; // edition No. 1 is 30 Nov 2026 (month is 0-based)
const SITE_URL = location.origin + location.pathname;
const SECONDS = 30;
const MAX_POINTS = 200; // per story, 1,000 per edition

let D = null;
let CREDITS = 'Headlines: HuffPost via the Kaggle News Category Dataset (R. Misra).'; // { h: [[headline, secret]], daily: [[i, ...]] }
const app = document.getElementById('app');

// ---------- helpers ----------
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const utc = d => new Date(d + 'T00:00:00Z');
const fmt = d => utc(d).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
const fmtShort = d => utc(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
const store = (k, v) => {
  try {
    if (v === undefined) return JSON.parse(localStorage.getItem('hl:' + k));
    localStorage.setItem('hl:' + k, JSON.stringify(v));
  } catch (e) { return null; }
};

// ---------- data ----------
// Two file shapes are accepted:
//   v1 (scripts/build_data.py): { h: [[headline, secret]], daily: [[i, ...]] }
//   v2 (pipeline/fetch_headlines.py): { items: [{ id, headline, source, x }], daily?: { "YYYY-MM-DD": [id, ...] },
//        range?: { min, max }, attribution?: { ... } }
// Either way the answer (date and link) stays hidden until reveal() is called after a guess.
const headline = i => D.headline(i);
const reveal = i => D.reveal(i); // Promise<{ date, link }>

function revealV1(headline, secret) {
  let state = 2166136261;
  for (const b of new TextEncoder().encode(headline)) { state ^= b; state = Math.imul(state, 16777619) >>> 0; }
  const raw = atob(secret);
  const out = new Uint8Array(raw.length);
  for (let j = 0; j < raw.length; j++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[j] = raw.charCodeAt(j) ^ (state >>> 24);
  }
  const [date, link] = new TextDecoder().decode(out).split('|');
  return { date, link: link.startsWith('http') ? link : LINK_PREFIX + link };
}

// Mirrors seal() in pipeline/fetch_headlines.py.
async function revealV2(item) {
  const raw = Uint8Array.from(atob(item.x), c => c.charCodeAt(0));
  const out = new Uint8Array(raw.length);
  for (let block = 0; block * 32 < raw.length; block++) {
    const ks = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`headliner-v1:${item.id}:${block}`)));
    for (let k = 0; k < 32 && block * 32 + k < raw.length; k++) out[block * 32 + k] = raw[block * 32 + k] ^ ks[k];
  }
  const p = JSON.parse(new TextDecoder().decode(out));
  return { date: p.d, link: p.u };
}

function seededPick(n, count, size) {
  let t = (n * 2654435761) >>> 0;
  const rand = () => { t = (t + 0x6D2B79F5) >>> 0; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
  const picked = new Set();
  while (picked.size < Math.min(count, size)) picked.add(Math.floor(rand() * size));
  return [...picked];
}

function loadData(raw) {
  const dateKey = n => new Date(Date.UTC(...LAUNCH) + (n - 1) * 864e5).toISOString().slice(0, 10);
  if (Array.isArray(raw.items)) {
    const items = raw.items, byId = new Map(items.map((it, k) => [String(it.id), k]));
    return {
      size: items.length,
      headline: i => items[i].headline,
      id: i => String(items[i].id),
      reveal: i => revealV2(items[i]),
      dailyFor: n => {
        const ids = raw.daily?.[dateKey(n)]?.map(id => byId.get(String(id)));
        return ids && ids.length && ids.every(k => k !== undefined) ? ids : seededPick(n, 5, items.length);
      },
      range: raw.range,
      attribution: Object.values(raw.attribution || {}).filter(Boolean),
    };
  }
  const cache = new Map();
  return {
    size: raw.h.length,
    headline: i => raw.h[i][0],
    id: i => String(i),
    reveal: async i => { if (!cache.has(i)) cache.set(i, revealV1(...raw.h[i])); return cache.get(i); },
    dailyFor: n => raw.daily[((n - 1) % raw.daily.length + raw.daily.length) % raw.daily.length],
    range: null,
    attribution: [],
  };
}

function puzzleNumber(now = new Date()) {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.floor((today - Date.UTC(...LAUNCH)) / 864e5) + 1;
}
const puzzleFor = n => D.dailyFor(n);

function untilMidnight() {
  const now = new Date(), next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const m = Math.ceil((next - now) / 6e4);
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

// ---------- scoring ----------
const daysOff = (g, actual) => Math.round(Math.abs(Date.parse(g) - Date.parse(actual)) / 864e5);
// Scoring rules by edition, so each edition's scores stay comparable on its own bell curve.
//   No. 1-2: zero at 3 years off.
//   No. 3-4: points halve about every 2.8 years off (1 year = 156, 3 years = 94, 10 years = 16).
//   No. 5+ (4 Dec 2026): same curve, but the tolerance widens with the headline's age, since a few
//     years matter less in 1860 than in 2020. Scale = 4 years + 6% of the headline's age.
//     A recent story barely changes; a 1900 story 10 years off gets 84 instead of 16,
//     and being off by decades still scores low (1846 story, 40 years off = 13).
const GENTLE_FROM = 3, AGED_FROM = 5;
const YEAR_MS = 365.25 * 864e5;
const editionTime = n => Date.UTC(...LAUNCH) + (n - 1) * 864e5;
const points = (off, n, actual) => {
  if (n < GENTLE_FROM) return Math.round(MAX_POINTS * Math.max(0, 1 - off / 1095));
  const age = n >= AGED_FROM && actual ? Math.max(0, (editionTime(n) - Date.parse(actual)) / YEAR_MS) : 0;
  return Math.round(MAX_POINTS * Math.exp(-off / 365.25 / (4 + 0.06 * age)));
};
const square = g => g.pts >= 170 ? '🟩' : g.pts >= 110 ? '🟨' : g.pts >= 40 ? '🟧' : '🟥';

// ---------- masthead ----------
function masthead() {
  const n = puzzleNumber();
  const today = new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  document.getElementById('edition').innerHTML = `<span>No. ${n} · ${today}</span><button class="linkbtn" id="statsBtn" type="button">Stats</button>`;
}

// ---------- stats ----------
const BUCKETS = ['800+', '600–799', '400–599', '200–399', '0–199'];
const bucketOf = score => score >= 800 ? 0 : score >= 600 ? 1 : score >= 400 ? 2 : score >= 200 ? 3 : 4;
const blankStats = () => ({ played: 0, total: 0, high: 0, streak: 0, best: 0, last: 0, dist: [0, 0, 0, 0, 0] });

function recordResult(n, score) {
  const s = store('stats2') || blankStats();
  s.played++;
  s.total += score;
  s.high = Math.max(s.high, score);
  s.streak = s.last === n - 1 ? s.streak + 1 : 1;
  s.best = Math.max(s.best, s.streak);
  s.last = n;
  s.dist[bucketOf(score)]++;
  store('stats2', s);
}

function showStats(highlight) {
  const s = store('stats2') || blankStats();
  const streak = s.last >= puzzleNumber() - 1 ? s.streak : 0;
  const max = Math.max(1, ...s.dist);
  const dlg = document.getElementById('stats');
  dlg.innerHTML = `<div class="press-card">
    <div class="toprow"><h2 id="statsTitle" class="card-title">Stats</h2><button class="btn ghost small" id="closeStats" type="button">Close</button></div>
    <div class="stats4"><div><b>${s.played}</b><span>Played</span></div><div><b>${s.played ? Math.round(s.total / s.played) : 0}</b><span>Avg score</span></div>
    <div><b>${streak}</b><span>Streak</span></div><div><b>${s.high}</b><span>Best score</span></div></div>
    <div><div class="dist">${BUCKETS.map((l, k) =>
      `<span>${l}</span><span class="bar ${highlight === k ? 'now' : ''}" style="width:${Math.max(8, 100 * s.dist[k] / max)}%">${s.dist[k]}</span>`).join('')}</div></div>
    <p class="credits">${esc(CREDITS)}</p></div>`;
  dlg.querySelector('#closeStats').onclick = () => dlg.close();
  dlg.showModal ? dlg.showModal() : dlg.setAttribute('open', '');
}
document.addEventListener('click', e => {
  if (e.target.id === 'statsBtn') { showStats(); track('stats'); }
  if (e.target.closest?.('#app a[target="_blank"]')) track('link');
});
document.getElementById('stats').addEventListener('click', e => { if (e.target.id === 'stats') e.target.close(); });

// ---------- friend challenges ----------
// A shared result links back with ?c=<edition>-<score>. The friend who opens it sees the score to beat on the
// front page and how they did against it on the results page. Kept per edition, so an old link just plays today.
const CHALLENGE = (() => {
  try {
    const q = new URLSearchParams(location.search);
    const m = /^(\d{1,5})-(\d{1,4})$/.exec(q.get('c') || '');
    if (q.has('c')) {
      q.delete('c');
      history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
    }
    if (m && +m[2] <= 1000) store('challenge', { n: +m[1], score: +m[2] });
  } catch (e) { /* no challenge */ }
  return store('challenge');
})();
const challengeFor = n => (CHALLENGE && CHALLENGE.n === n ? CHALLENGE.score : null);

// ---------- where players come from (api/track.js) ----------
// Links we post carry a tag (?ref=reddit-trivia, ?r=share, or utm_source). A player's first tag is kept as
// their source, so later visits and shares still credit the link that found them. Untagged arrivals fall
// back to the referring site, else "direct". The tag is then removed from the address bar.
const SOURCE = (() => {
  const clean = v => String(v || '').toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 40);
  let tag = '';
  try {
    const q = new URLSearchParams(location.search);
    tag = clean(q.get('ref') || q.get('r') || q.get('utm_source'));
    if (tag || q.has('utm_medium') || q.has('utm_campaign')) {
      ['ref', 'r', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content'].forEach(k => q.delete(k));
      history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
    }
  } catch (e) { /* old browser: no tag */ }
  const known = store('src');
  if (known) return known;
  let ref = '';
  try { ref = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, '') : ''; } catch (e) { /* ignore */ }
  if (ref === location.hostname) ref = '';
  const src = tag || clean(ref.replace(/^(old|new|m|l|lm|out)\./, '').replace(/\.(com|org|net|co)$/, '')) || 'direct';
  store('src', src);
  return src;
})();
// extra carries anonymous game details (edition, question, days off, time taken); see api/track.js.
function track(ev, extra = {}) {
  try {
    fetch('/api/track', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ev, src: SOURCE, device: deviceId(), ...extra }) }).catch(() => {});
  } catch (e) { /* tracking never breaks the game */ }
}

// ---------- everyone's scores (api/scores.js) ----------
// One anonymous submission per device per edition; the server answers with today's distribution.
function deviceId() {
  let id = store('device');
  if (!id) {
    id = crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
    store('device', id);
  }
  return id;
}

async function fetchCrowd(n, score) {
  const sent = store('sent:' + n);
  const r = sent
    ? await fetch(`/api/scores?n=${n}`)
    : await fetch('/api/scores', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ n, score, device: deviceId() }) });
  if (!r.ok) throw new Error(r.status);
  const d = await r.json();
  if (!sent) store('sent:' + n, true);
  // Make sure the player is in the picture even if a cached GET came back before their score landed.
  if (sent && !d.counts[score]) { d.counts[score] = 1; d.total++; }
  return d;
}

// Share of other players who scored strictly lower.
function beatPct(d, score) {
  if (d.total <= 1) return null;
  let lower = 0;
  for (const [s, c] of Object.entries(d.counts)) if (+s < score) lower += c;
  return Math.round(100 * lower / (d.total - 1));
}

const BIN = 50, NBINS = 1000 / BIN; // 20 bins; 1000 joins the top bin
function crowdChart(d, score) {
  const W = 320, H = 132, top = 22, base = H - 20;
  const bins = new Array(NBINS).fill(0), all = [];
  for (const [s, c] of Object.entries(d.counts)) {
    bins[Math.min(NBINS - 1, Math.floor(+s / BIN))] += c;
    all.push([+s, c]);
  }
  // Smooth curve: a Gaussian kernel density over exact scores, scaled to the bars.
  const mean = all.reduce((t, [s, c]) => t + s * c, 0) / d.total;
  const sd = Math.sqrt(all.reduce((t, [s, c]) => t + c * (s - mean) ** 2, 0) / d.total) || 80;
  const bw = Math.max(25, 1.06 * sd * d.total ** -0.2);
  const dens = x => all.reduce((t, [s, c]) => t + c * Math.exp(-0.5 * ((x - s) / bw) ** 2), 0) / (bw * Math.sqrt(2 * Math.PI));
  const pts = [];
  for (let x = 0; x <= 1000; x += 10) pts.push([x, dens(x) * BIN]);
  const peak = Math.max(1, ...bins, ...pts.map(p => p[1]));
  const X = v => (v / 1000) * W, Y = v => base - (v / peak) * (base - top);
  const bw2 = W / NBINS;
  const mine = Math.min(NBINS - 1, Math.floor(score / BIN));
  const bars = bins.map((c, k) => c ? `<rect class="cb${k === mine ? ' me' : ''}" x="${(k * bw2 + 1).toFixed(1)}" y="${Y(c).toFixed(1)}" width="${(bw2 - 2).toFixed(1)}" height="${(base - Y(c)).toFixed(1)}" rx="2"><title>${k * BIN}–${k === NBINS - 1 ? 1000 : k * BIN + BIN - 1}: ${plural(c, 'player')}</title></rect>` : '').join('');
  const line = pts.map(([x, y], k) => `${k ? 'L' : 'M'}${X(x).toFixed(1)} ${Y(y).toFixed(1)}`).join('');
  const area = `${line}L${W} ${base}L0 ${base}Z`;
  const mx = X(score), anchor = mx < 30 ? 'start' : mx > W - 30 ? 'end' : 'middle';
  const ticks = [0, 250, 500, 750, 1000].map(v => `<text x="${X(v)}" y="${H - 4}" text-anchor="${v === 0 ? 'start' : v === 1000 ? 'end' : 'middle'}">${v}</text>`).join('');
  return `<svg class="crowd-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Distribution of today's scores, with yours marked at ${score}">
    <path class="ck-area" d="${area}"/>${bars}<path class="ck-line" d="${line}"/>
    <line class="ck-base" x1="0" x2="${W}" y1="${base}" y2="${base}"/>
    <line class="ck-you" x1="${mx}" x2="${mx}" y1="${top - 6}" y2="${base}"/>
    <text class="ck-youlabel" x="${mx}" y="${top - 10}" text-anchor="${anchor}">You · ${score}</text>
    <g class="ck-ticks">${ticks}</g></svg>`;
}

function crowdHTML(d, score) {
  const pct = beatPct(d, score);
  const head = pct === null
    ? `You're the first to file today.`
    : `You beat <b>${pct}%</b> of players`;
  return `<div class="crowd-head">${head}</div>${crowdChart(d, score)}
    <div class="crowd-foot">${plural(d.total, 'player')} today</div>`;
}

// ---------- front page ----------
function home() {
  const n = puzzleNumber();
  const st = store('dash:' + n);
  const score = st?.guesses?.reduce((t, g) => t + g.pts, 0) || 0;
  const cta = st?.done ? 'See results' : st?.guesses?.length ? 'Continue' : 'Start';
  app.innerHTML = `<article class="front">
    <h1 class="banner">When did it run?</h1>
    <p class="deck">5 headlines · 30 seconds each</p>
    ${challengeFor(n) != null && !st?.done ? `<p class="challenge">A friend scored <b>${challengeFor(n)}</b> on today's edition. Can you beat it?</p>` : ''}
    ${st?.done ? `<div class="scoreline"><b>${score}</b> / 1000 &nbsp;${st.guesses.map(g => square(g)).join('')}</div>` : ''}
    <a class="btn big-btn" href="#play">${cta}</a>
  </article>`;
}

// ---------- date picker (slider + calendar, kept in sync) ----------
let MIN_DATE = '2012-01-01', MAX_DATE = '2022-12-31', SPAN = 0, YEARS = [];
const dayOf = d => Math.round((Date.parse(d) - Date.parse(MIN_DATE)) / 864e5);
const dateOf = n => new Date(Date.parse(MIN_DATE) + n * 864e5).toISOString().slice(0, 10);
const clampDay = n => Math.max(0, Math.min(SPAN, n));
const midDate = () => dateOf(Math.round(SPAN / 2));
const firstYear = () => +MIN_DATE.slice(0, 4), lastYear = () => +MAX_DATE.slice(0, 4);
function setRange(range) {
  if (range?.min && range?.max) { MIN_DATE = range.min; MAX_DATE = range.max; }
  SPAN = dayOf(MAX_DATE);
  const y0 = firstYear(), y1 = lastYear();
  const step = Math.max(1, Math.ceil((y1 - y0 + 1) / 11)); // at most about 11 labels
  YEARS = [];
  for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) if (`${y}-01-01` >= MIN_DATE) YEARS.push(y);
}

const y1short = y => (lastYear() - firstYear() < 30 ? "'" + String(y).slice(2) : y);
const pickerHTML = (label, extra = '') => `<form id="f" class="picker">
  <div class="dial">
    <button type="button" class="nudge" data-m="-1" aria-label="One month earlier">«</button>
    <button type="button" class="nudge" data-d="-1" aria-label="One day earlier">‹</button>
    <input type="date" id="d" min="${MIN_DATE}" max="${MAX_DATE}" required aria-label="Your guess">
    <button type="button" class="nudge" data-d="1" aria-label="One day later">›</button>
    <button type="button" class="nudge" data-m="1" aria-label="One month later">»</button>
  </div>
  <div class="slider-wrap">
    <input type="range" id="slider" min="0" max="${SPAN}" step="1" aria-label="Drag to pick a date">
    <div class="ticks" aria-hidden="true">${YEARS.map(y => `<span style="left:${100 * dayOf(y + '-01-01') / SPAN}%">${y1short(y)}</span>`).join('')}</div>
  </div>
  <div class="foot"><button type="submit" class="btn">${label}</button>${extra}</div>
</form>`;

function wirePicker(start) {
  const slider = document.getElementById('slider'), cal = document.getElementById('d');
  const set = (iso, from) => {
    const n = clampDay(dayOf(iso));
    iso = dateOf(n);
    if (from !== 'slider') slider.value = n;
    if (from !== 'cal') cal.value = iso;
    slider.style.setProperty('--pct', (100 * n / SPAN) + '%');
  };
  slider.addEventListener('input', () => set(dateOf(+slider.value), 'slider'));
  cal.addEventListener('input', () => { if (cal.value) set(cal.value, 'cal'); });
  cal.addEventListener('change', () => set(cal.value || dateOf(+slider.value)));
  document.querySelectorAll('.nudge').forEach(b => b.addEventListener('click', () => {
    const d = utc(dateOf(+slider.value));
    if (b.dataset.m) d.setUTCMonth(d.getUTCMonth() + +b.dataset.m);
    if (b.dataset.d) d.setUTCDate(d.getUTCDate() + +b.dataset.d);
    set(d.toISOString().slice(0, 10));
  }));
  set(start);
}

// ---------- the daily edition: 5 timed date guesses ----------
let tick = null;
const stopTimer = () => { if (tick) cancelAnimationFrame(tick); tick = null; };

function play() {
  stopTimer();
  const n = puzzleNumber();
  const key = 'dash:' + n;
  const ids = puzzleFor(n);
  const st = store(key) || { guesses: [], startedAt: null, done: false, pending: false };
  const save = () => store(key, st);
  const total = () => st.guesses.reduce((t, g) => t + g.pts, 0);
  const header = k => `<div class="storybar"><span class="kicker">${k + 1} / 5</span><span class="tally">${total()} pts</span></div>`;

  if (st.done) return results();
  if (st.pending) return revealStep();

  // Ask the current story. The start time is saved, so a reload does not reset the clock.
  const k = st.guesses.length, i = ids[k];
  const fresh = !st.startedAt;
  if (fresh) { st.startedAt = Date.now(); save(); if (k === 0) track('start', { n }); }
  app.innerHTML = `<article class="desk">
    ${header(k)}
    <h1 class="story">${esc(headline(i))}</h1>
    ${pickerHTML('File it', `<div class="deadline" id="timer"><div class="fuse"><div class="fuse-fill" id="timerFill"></div></div><span class="deadline-num" id="timerNum">${SECONDS}</span></div>`)}
  </article>`;
  wirePicker(midDate());
  let submitted = false, warned = false;
  const submit = async timedOut => {
    if (submitted) return;
    submitted = true;
    stopTimer();
    const g = document.getElementById('d').value || dateOf(+document.getElementById('slider').value);
    const ms = Math.round(Math.min(SECONDS * 1000, Date.now() - st.startedAt));
    const actual = (await reveal(i)).date;
    const off = daysOff(g, actual), pts = points(off, n, actual);
    st.guesses.push({ g, off, pts, timedOut });
    track('guess', { n, k, id: D.id(i), off, pts, ms, to: timedOut });
    st.startedAt = null;
    st.pending = true;
    save();
    Frog.react(off, pts, timedOut);
    revealStep();
  };
  document.getElementById('f').addEventListener('submit', e => { e.preventDefault(); submit(false); });

  const fill = document.getElementById('timerFill'), num = document.getElementById('timerNum'), timer = document.getElementById('timer');
  const frame = () => {
    const left = Math.max(0, SECONDS - (Date.now() - st.startedAt) / 1000);
    fill.style.transform = `scaleX(${left / SECONDS})`;
    num.textContent = `0:${String(Math.ceil(left)).padStart(2, '0')}`;
    timer.classList.toggle('urgent', left <= 10);
    if (left <= 10 && !warned) { warned = true; Frog.panic(); }
    if (left <= 0) return submit(true);
    tick = requestAnimationFrame(frame);
  };
  frame();

  async function revealStep() {
    const k = st.guesses.length - 1, i = ids[k], g = st.guesses[k], r = await reveal(i);
    const last = st.guesses.length === ids.length;
    app.innerHTML = `<article class="desk">
      ${header(k)}
      <h1 class="story"><a href="${esc(r.link)}" target="_blank" rel="noopener noreferrer">${esc(headline(i))}</a></h1>
      <div class="verdict">
        <div class="stamp ${g.off <= 30 ? 'good' : ''}"><small>${g.timedOut ? 'Too late' : 'Ran on'}</small>${fmtShort(r.date)}</div>
        <div class="verdict-text"><div class="pts">+${g.pts}</div><div class="verdict-line">${square(g)} ${plural(g.off, 'day')} off</div></div>
      </div>
      <button id="next" class="btn" type="button">${last ? 'Results' : 'Next'}</button>
    </article>`;
    const btn = document.getElementById('next');
    btn.focus({ preventScroll: true });
    btn.onclick = () => {
      st.pending = false;
      if (last) { st.done = true; save(); recordResult(n, total()); track('finish', { n, score: total(), streak: (store('stats2') || {}).streak || 1 }); }
      else save();
      play();
    };
  }

  async function results() {
    const score = total();
    const answers = await Promise.all(ids.map(reveal));
    const shareText = beat => `Headliner No. ${n} · ${score}/1000${beat == null ? '' : ` · beat ${beat}%`}\n${st.guesses.map(g => square(g)).join('')}\nCan you beat me? ${SITE_URL}?r=share&c=${n}-${score}`;
    const rival = challengeFor(n);
    const vs = rival == null ? '' : `<p class="challenge">${score > rival ? `You beat your friend's <b>${rival}</b>!` : score === rival ? `Dead heat with your friend's <b>${rival}</b>.` : `Your friend's <b>${rival}</b> holds. Send yours back?`}</p>`;
    let text = shareText(null);
    app.innerHTML = `<article class="desk">
      <div class="final-score"><b>${score}</b><span>/ 1000</span></div>
      ${vs}
      <section class="crowd" id="crowd" aria-live="polite"><div class="crowd-head muted">Checking the other desks…</div></section>
      <ol class="clips">${ids.map((i, k) => {
        const g = st.guesses[k], r = answers[k];
        return `<li><span class="sq">${square(g)}</span><div><a href="${esc(r.link)}" target="_blank" rel="noopener noreferrer">${esc(headline(i))}</a>
          <div class="clip-meta">${fmtShort(r.date)} · +${g.pts}</div></div></li>`;
      }).join('')}</ol>
      <div class="share" id="shareText" hidden>${esc(text)}</div>
      <div class="row"><button id="shareBtn" class="btn" type="button">Share</button><button class="btn ghost" id="statsBtn2" type="button">Stats</button></div>
      <p class="fine-print">Next in ${untilMidnight()}</p>
    </article>`;
    fetchCrowd(n, score).then(d => {
      const box = document.getElementById('crowd');
      if (!box) return;
      box.innerHTML = crowdHTML(d, score);
      const beat = beatPct(d, score);
      text = shareText(beat);
      document.getElementById('shareText').textContent = text;
    }).catch(() => { const box = document.getElementById('crowd'); if (box) box.hidden = true; });
    document.getElementById('statsBtn2').onclick = () => { showStats(bucketOf(score)); track('stats'); };
    document.getElementById('shareBtn').onclick = async e => {
      const btn = e.currentTarget;
      const native = Boolean(navigator.share && matchMedia('(pointer:coarse)').matches);
      track('share', { n, how: native ? 'native' : 'copy' });
      try {
        if (native) await navigator.share({ text });
        else { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; }
      } catch (err) {
        document.getElementById('shareText').hidden = false;
        const range = document.createRange(); range.selectNodeContents(document.getElementById('shareText'));
        const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
        btn.textContent = 'Press Ctrl+C to copy';
      }
    };
  }
}

// ---------- Scoop's pixel art ----------
// Each frame is a fill grid; a 1px ink outline is added around it automatically.
// G green, D dark green, L belly, W eye white, P pupil, S cheek, H hat, R hat band, C press card.
const FROG_BODY = [
  '.......HHHH.......',
  '.......HHCC.......',
  '.......RRRR.......',
  '.GGGG.HHHHHH.GGGG.',
  'GWWPGGGGGGGGGGWWPG',
  'GWWPGGGGGGGGGGWWPG',
  '.GGGGGGGGGGGGGGGG.',
  'GGSGGGGGGGGGGGGSGG',
  'GGGGGGGGGGGGGGGGGG',
  'GGGGLLLLLLLLLLGGGG',
  'DGGLLLLLLLLLLLLGGD',
];
const FROG_SIT = ['DDGGLLLLLLLLLLGGDD', 'DDDGGGGGGGGGGGGDDD', '.DDD..DD..DD..DDD.'];
const FROG_HOP = ['.DGGLLLLLLLLLLGGD.', 'D.DGGGGGGGGGGGGD.D', 'D................D'];
// Mouths sit on rows 7 and 8 of the body. M ink, O open mouth.
const FROG_MOUTHS = {
  calm:  ['.....M......M.....', '......MMMMMM......'],
  happy: ['.....M......M.....', '.....MOOOOOOM.....'],
  sad:   ['......MMMMMM......', '.....M......M.....'],
  panic: ['........MM........', '.......MOOM.......'],
};
const PIX = { G: 'var(--frog)', D: 'var(--frog-dark)', L: 'var(--frog-belly)', W: '#fff', P: '#1b1a17', S: '#e88a8a', H: 'var(--hat)', R: 'var(--red)', C: '#fff', M: '#1b1a17', O: '#7a1f1f', K: '#1b1a17', B: '#6fb7ff' };

function pixelRects(rows, dx = 1, dy = 1) {
  let out = '';
  rows.forEach((row, y) => [...row].forEach((c, x) => {
    if (c !== '.') out += `<rect x="${x + dx}" y="${y + dy}" width="1.02" height="1.02" fill="${PIX[c]}"/>`;
  }));
  return out;
}
function outlined(rows) {
  const h = rows.length, w = rows[0].length, filled = (x, y) => y >= 0 && y < h && x >= 0 && x < w && rows[y][x] !== '.';
  const ink = Array.from({ length: h + 2 }, (_, y) => Array.from({ length: w + 2 }, (_, x) => {
    const fx = x - 1, fy = y - 1;
    if (filled(fx, fy)) return '.';
    return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => filled(fx + a, fy + b)) ? 'K' : '.';
  }).join(''));
  return pixelRects(ink, 0, 0) + pixelRects(rows);
}
function frogSVG() {
  const mouths = Object.entries(FROG_MOUTHS).map(([mood, rows]) => `<g class="mouth m-${mood}">${pixelRects(rows, 1, 8)}</g>`).join('');
  return `<g class="f-sit">${outlined([...FROG_BODY, ...FROG_SIT])}</g><g class="f-hop">${outlined([...FROG_BODY, ...FROG_HOP])}</g>${mouths}` +
    `<g class="blinkeyes">${pixelRects(['.GGG..........GGG.', '.MMM..........MMM.'], 1, 5)}</g><g class="sweat"><rect x="18" y="1" width="1" height="1" fill="${PIX.B}"/><rect x="18" y="2" width="1" height="2" fill="${PIX.B}"/></g>`;
}

// ---------- Scoop, the frog reporter ----------
const Frog = (() => {
  const el = document.getElementById('frog');
  const body = el.querySelector('.frog-body');
  body.innerHTML = frogSVG();
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let x = 0, y = 0, busy = false, timer = null, facing = 1;

  // Scoop lives in his own strip above the masthead, so he never covers any text.
  const lane = el.parentElement;
  // Sizes come from CSS: the frog sits on the strip's floor and hops within its height.
  const bounds = () => ({ w: Math.max(0, lane.clientWidth - el.offsetWidth), h: Math.max(0, lane.clientHeight - el.offsetHeight) });
  let LIFT = 0;
  const measure = () => { LIFT = bounds().h; };
  const place = () => { el.style.transform = `translate(${x}px, ${y}px)`; };
  function face(dir) { if (dir && dir !== facing) { facing = dir; body.style.transform = `scaleX(${dir})`; } }

  function hop(tx, ty, speed = 1) {
    return new Promise(res => {
      face(Math.sign(tx - x));
      const dist = Math.hypot(tx - x, ty - y);
      const lift = Math.min(LIFT, 10 + dist * 0.2);
      const from = `translate(${x}px, ${y}px)`;
      const mid = `translate(${(x + tx) / 2}px, ${Math.min(y, ty) - lift}px)`;
      const to = `translate(${tx}px, ${ty}px)`;
      el.classList.add('airborne');
      const a = el.animate([{ transform: from }, { transform: mid, offset: 0.5 }, { transform: to }],
        { duration: (260 + dist * 1.4) / speed, easing: 'cubic-bezier(.3,.7,.4,1)' });
      a.onfinish = () => { x = tx; y = ty; place(); el.classList.remove('airborne'); res(); };
    });
  }

  async function runTo(tx, ty, speed = 1) {
    busy = true;
    while (Math.hypot(tx - x, ty - y) > 4) {
      const d = Math.hypot(tx - x, ty - y), step = Math.min(1, 120 / d);
      await hop(x + (tx - x) * step, y + (ty - y) * step, speed);
    }
    busy = false;
  }

  function pickSpot() {
    const { w, h } = bounds();
    return [Math.random() * w, h];
  }

  function wander() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!still && !busy && !document.hidden) { const [tx, ty] = pickSpot(); await runTo(tx, ty); }
      wander();
    }, 2500 + Math.random() * 4500);
  }

  // Scoop never talks; he shows how he feels with his face and hops.
  function blink() {
    el.classList.add('blink');
    setTimeout(() => el.classList.remove('blink'), 140);
    setTimeout(blink, 2500 + Math.random() * 4000);
  }

  async function jump(times = 1, height = 50) {
    if (still || busy) return;
    busy = true;
    for (let k = 0; k < times; k++) {
      await new Promise(res => {
        const a = el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: `translate(${x}px, ${y - Math.min(height, LIFT)}px)`, offset: 0.45 }, { transform: `translate(${x}px, ${y}px)` }],
          { duration: 420, easing: 'ease-out' });
        a.onfinish = res;
      });
    }
    busy = false;
  }

  function react(off, pts, timedOut) {
    // Mood follows the points (matching the share squares), so a near miss on an old story still pleases him.
    el.dataset.mood = timedOut ? 'panic' : off <= 30 || pts >= 170 ? 'happy' : pts >= 110 ? 'calm' : 'sad';
    if (!timedOut && off <= 7) jump(3, 60);
    else if (!timedOut && off <= 30) jump(2);
    setTimeout(() => { el.dataset.mood = 'calm'; }, 3500);
  }

  async function panic() {
    el.dataset.mood = 'panic';
    if (!still && !busy) {
      const { w, h } = bounds();
      await runTo(Math.random() * w, h, 2.2);
    }
    setTimeout(() => { el.dataset.mood = 'calm'; }, 2500);
  }

  function start() {
    el.hidden = false;
    measure();
    const { w, h } = bounds();
    x = w; y = h; place();
    el.hidden = false;
    const poke = () => {
      el.dataset.mood = 'happy';
      jump(2, 40);
      setTimeout(() => { el.dataset.mood = 'calm'; }, 1200);
    };
    el.addEventListener('click', poke);
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); poke(); } });
    addEventListener('resize', () => { measure(); const b = bounds(); x = Math.min(x, b.w); y = b.h; place(); });
    setTimeout(blink, 1500);
    if (!still) setTimeout(async () => { await runTo(w * 0.6, h); jump(1, 30); wander(); }, 600);
  }

  return { start, react, panic };
})();

// ---------- routing ----------
function route() {
  stopTimer();
  const dlg = document.getElementById('stats');
  if (dlg.open) dlg.close();
  if (!D) return;
  masthead();
  if (location.hash === '#play') play(); else home();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
Frog.start();
track('visit', { hr: new Date().getHours() });
fetch('data/headlines.json')
  .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then(d => {
    D = loadData(d);
    // Editions before the wider data keep their 2012-2022 slider.
    setRange(puzzleNumber() >= GENTLE_FROM ? D.range : null);
    if (D.attribution.length) {
      CREDITS = D.attribution.join(' · ');
    }
    route();
  })
  .catch(() => { app.innerHTML = '<p class="error">The headlines did not load. Reload the page to try again.</p>'; });
