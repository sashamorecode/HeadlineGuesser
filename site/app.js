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
const points = off => Math.round(MAX_POINTS * Math.max(0, 1 - off / 1095)); // zero at 3 years off
const square = off => off <= 30 ? '🟩' : off <= 180 ? '🟨' : off <= 730 ? '🟧' : '🟥';

// ---------- masthead ----------
function masthead() {
  const n = puzzleNumber();
  const today = new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  document.getElementById('edition').innerHTML = `<span>No. ${n}</span><span>${today}</span>`;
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
document.getElementById('statsBtn').onclick = () => showStats();
document.getElementById('stats').addEventListener('click', e => { if (e.target.id === 'stats') e.target.close(); });

// ---------- front page ----------
function home() {
  const n = puzzleNumber();
  const st = store('dash:' + n);
  const score = st?.guesses?.reduce((t, g) => t + g.pts, 0) || 0;
  const cta = st?.done ? 'See results' : st?.guesses?.length ? 'Continue' : 'Start';
  app.innerHTML = `<article class="front">
    <h1 class="banner">When did it run?</h1>
    <p class="deck">5 headlines · 30 seconds each</p>
    ${st?.done ? `<div class="scoreline"><b>${score}</b> / 1000 &nbsp;${st.guesses.map(g => square(g.off)).join('')}</div>` : ''}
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
const pickerHTML = label => `<form id="f" class="picker">
  <div class="readout"><span id="readout" aria-live="polite"></span></div>
  <div class="slider-wrap">
    <input type="range" id="slider" min="0" max="${SPAN}" step="1" aria-label="Your guess, drag to pick a date">
    <div class="ticks" aria-hidden="true">${YEARS.map(y => `<span style="left:${100 * dayOf(y + '-01-01') / SPAN}%">${y1short(y)}</span>`).join('')}</div>
  </div>
  <div class="calrow">
    <input type="date" id="d" min="${MIN_DATE}" max="${MAX_DATE}" required aria-label="Exact date">
  </div>
  <div class="fine">
    <button type="button" class="nudge" data-m="-1" aria-label="One month earlier">−1 mo</button>
    <button type="button" class="nudge" data-d="-1" aria-label="One day earlier">−1 d</button>
    <button type="button" class="nudge" data-d="1" aria-label="One day later">+1 d</button>
    <button type="button" class="nudge" data-m="1" aria-label="One month later">+1 mo</button>
  </div>
  <button type="submit" class="btn">${label}</button>
</form>`;

function wirePicker(start) {
  const slider = document.getElementById('slider'), cal = document.getElementById('d'), out = document.getElementById('readout');
  const set = (iso, from) => {
    const n = clampDay(dayOf(iso));
    iso = dateOf(n);
    if (from !== 'slider') slider.value = n;
    if (from !== 'cal') cal.value = iso;
    slider.style.setProperty('--pct', (100 * n / SPAN) + '%');
    out.textContent = utc(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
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
  if (fresh) { st.startedAt = Date.now(); save(); }
  app.innerHTML = `<article class="desk">
    ${header(k)}
    <div class="deadline" id="timer"><div class="fuse"><div class="fuse-fill" id="timerFill"></div></div><span class="deadline-num" id="timerNum">${SECONDS}</span></div>
    <h1 class="story">${esc(headline(i))}</h1>
    ${pickerHTML('File it')}
  </article>`;
  wirePicker(midDate());
  if (fresh) Frog.say(k === 0 ? 'Go!' : 'Next!', 1200);
  let submitted = false, warned = false;
  const submit = async timedOut => {
    if (submitted) return;
    submitted = true;
    stopTimer();
    const g = document.getElementById('d').value || dateOf(+document.getElementById('slider').value);
    const off = daysOff(g, (await reveal(i)).date);
    st.guesses.push({ g, off, pts: points(off), timedOut });
    st.startedAt = null;
    st.pending = true;
    save();
    Frog.react(off, timedOut);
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
        <div class="verdict-text"><div class="pts">+${g.pts}</div><div class="verdict-line">${square(g.off)} ${plural(g.off, 'day')} off</div></div>
      </div>
      <button id="next" class="btn" type="button">${last ? 'Results' : 'Next'}</button>
    </article>`;
    const btn = document.getElementById('next');
    btn.focus({ preventScroll: true });
    btn.onclick = () => {
      st.pending = false;
      if (last) { st.done = true; save(); recordResult(n, total()); }
      else save();
      play();
    };
  }

  async function results() {
    const score = total();
    const answers = await Promise.all(ids.map(reveal));
    const text = `Headliner No. ${n} · ${score}/1000\n${st.guesses.map(g => square(g.off)).join('')}\n${SITE_URL}`;
    app.innerHTML = `<article class="desk">
      <div class="final-score"><b>${score}</b><span>/ 1000</span></div>
      <ol class="clips">${ids.map((i, k) => {
        const g = st.guesses[k], r = answers[k];
        return `<li><span class="sq">${square(g.off)}</span><div><a href="${esc(r.link)}" target="_blank" rel="noopener noreferrer">${esc(headline(i))}</a>
          <div class="clip-meta">${fmtShort(r.date)} · +${g.pts}</div></div></li>`;
      }).join('')}</ol>
      <div class="share" id="shareText" hidden>${esc(text)}</div>
      <div class="row"><button id="shareBtn" class="btn" type="button">Share</button><button class="btn ghost" id="statsBtn2" type="button">Stats</button></div>
      <p class="fine-print">Next in ${untilMidnight()}</p>
    </article>`;
    document.getElementById('statsBtn2').onclick = () => showStats(bucketOf(score));
    document.getElementById('shareBtn').onclick = async e => {
      const btn = e.currentTarget;
      try {
        if (navigator.share && matchMedia('(pointer:coarse)').matches) await navigator.share({ text });
        else { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; }
        Frog.say('Extra!');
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
    `<g class="sweat"><rect x="18" y="1" width="1" height="1" fill="${PIX.B}"/><rect x="18" y="2" width="1" height="2" fill="${PIX.B}"/></g>`;
}

// ---------- Scoop, the frog reporter ----------
const Frog = (() => {
  const el = document.getElementById('frog');
  const body = el.querySelector('.frog-body');
  body.innerHTML = frogSVG();
  const bubble = el.querySelector('.bubble');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SIZE = 80;
  let x = 0, y = 0, busy = false, timer = null, bubbleTimer = null, facing = 1;
  const TIPS = ['Ribbit!', 'Year first, then day.', 'All real headlines!', 'Croak.', 'Smells like 2016.'];

  const bounds = () => ({ w: innerWidth - SIZE - 8, h: innerHeight - SIZE - 12 });
  const place = () => { el.style.transform = `translate(${x}px, ${y}px)`; };
  function face(dir) { if (dir && dir !== facing) { facing = dir; body.style.transform = `scaleX(${dir})`; } }

  function hop(tx, ty, speed = 1) {
    return new Promise(res => {
      face(Math.sign(tx - x));
      const dist = Math.hypot(tx - x, ty - y);
      const lift = Math.min(70, 24 + dist * 0.35);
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
    const r = Math.random();
    if (r < 0.6) return [Math.random() * w, h];                    // along the bottom edge
    if (r < 0.8) return [Math.random() < 0.5 ? 6 : w, h * (0.35 + Math.random() * 0.6)]; // up a side
    return [Math.random() * w, Math.max(8, h * 0.15)];              // up by the masthead
  }

  function wander() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!still && !busy && !document.hidden) { const [tx, ty] = pickSpot(); await runTo(tx, ty); }
      wander();
    }, 2500 + Math.random() * 4500);
  }

  function say(text, ms = 2600) {
    bubble.textContent = text;
    bubble.classList.toggle('left', x > innerWidth / 2);
    bubble.classList.toggle('below', y < 90);
    el.classList.add('talking');
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => el.classList.remove('talking'), ms);
  }

  async function jump(times = 1, height = 50) {
    if (still || busy) return;
    busy = true;
    for (let k = 0; k < times; k++) {
      await new Promise(res => {
        const a = el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: `translate(${x}px, ${y - height}px)`, offset: 0.45 }, { transform: `translate(${x}px, ${y}px)` }],
          { duration: 420, easing: 'ease-out' });
        a.onfinish = res;
      });
    }
    busy = false;
  }

  function react(off, timedOut) {
    el.dataset.mood = off <= 30 ? 'happy' : off <= 730 ? 'calm' : 'sad';
    if (timedOut) say('Too late!');
    else if (off <= 7) { say('SCOOP!'); jump(3, 60); }
    else if (off <= 30) { say('Nice!'); jump(2); }
    else if (off <= 180) say('Close!');
    else if (off <= 730) say('Hmm.');
    else say('Croak…');
    setTimeout(() => { el.dataset.mood = 'calm'; }, 3500);
  }

  async function panic() {
    el.dataset.mood = 'panic';
    say('10 sec!', 1600);
    if (!still && !busy) {
      const { w, h } = bounds();
      await runTo(Math.random() * w, h, 2.2);
    }
    setTimeout(() => { el.dataset.mood = 'calm'; }, 2500);
  }

  function start() {
    const { w, h } = bounds();
    x = w; y = h; place();
    el.hidden = false;
    const poke = () => { say(TIPS[Math.floor(Math.random() * TIPS.length)]); jump(1, 40); };
    el.addEventListener('click', poke);
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); poke(); } });
    addEventListener('resize', () => { const b = bounds(); x = Math.min(x, b.w); y = Math.min(y, b.h); place(); });
    if (!still) setTimeout(async () => { await runTo(w * 0.6, h); say("Hi, I'm Scoop!"); wander(); }, 600);
    else say("Hi! I'm Scoop.");
  }

  return { start, say, react, panic };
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
fetch('data/headlines.json')
  .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then(d => {
    D = loadData(d);
    setRange(D.range);
    if (D.attribution.length) {
      CREDITS = D.attribution.join(' · ');
    }
    route();
  })
  .catch(() => { app.innerHTML = '<p class="error">The headlines did not load. Reload the page to try again.</p>'; });
