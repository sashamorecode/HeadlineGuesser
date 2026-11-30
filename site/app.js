'use strict';
// Headliner: a static daily headline game. See scripts/build_data.py for the data format.

const LINK_PREFIX = 'https://www.huffpost.com/entry/';
const LAUNCH = [2026, 10, 30]; // puzzle #1 is 30 Nov 2026 (month is 0-based)
const SITE_URL = location.origin + location.pathname;
const PRACTICE = { 'order-easy': [2, 'Easy'], 'order-medium': [3, 'Medium'], 'order-hard': [5, 'Hard'], 'order-ultra': [7, 'Ultra'] };

let D = null; // { h: [[headline, secret]], daily: [[i, ...]] }
const app = document.getElementById('app');

// ---------- helpers ----------
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = d => new Date(d + 'T00:00:00Z').toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
const store = (k, v) => {
  try {
    if (v === undefined) return JSON.parse(localStorage.getItem('hl:' + k));
    localStorage.setItem('hl:' + k, JSON.stringify(v));
  } catch (e) { return null; }
};

// Mirror of encode() in scripts/build_data.py. Dates and links stay hidden until needed.
function reveal(i) {
  const [headline, secret] = D.h[i];
  const bytes = new TextEncoder().encode(headline);
  let state = 2166136261;
  for (const b of bytes) { state ^= b; state = Math.imul(state, 16777619) >>> 0; }
  const raw = atob(secret);
  const out = new Uint8Array(raw.length);
  for (let j = 0; j < raw.length; j++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[j] = raw.charCodeAt(j) ^ (state >>> 24);
  }
  const [date, link] = new TextDecoder().decode(out).split('|');
  return { date, link: link.startsWith('http') ? link : LINK_PREFIX + link };
}

function puzzleNumber(now = new Date()) {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.floor((today - Date.UTC(...LAUNCH)) / 864e5) + 1;
}
const puzzleFor = n => D.daily[((n - 1) % D.daily.length + D.daily.length) % D.daily.length];

function untilMidnight() {
  const now = new Date(), next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const m = Math.ceil((next - now) / 6e4);
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

// Chronological check: returns true/false per slot for the given order of headline indexes.
function grade(order) {
  const dates = order.map(i => reveal(i).date);
  const sorted = [...dates].sort();
  return dates.map((d, k) => d === sorted[k]);
}

function itemHTML(i, k, show) {
  const r = show ? reveal(i) : null;
  return `<li data-i="${i}"><span class="grip" aria-hidden="true">${k + 1}</span><div class="txt">${esc(D.h[i][0])}${
    r ? `<div class="meta" style="display:block">${fmt(r.date)} · <a class="read" href="${esc(r.link)}" target="_blank" rel="noopener noreferrer">Read</a></div>` : ''}</div></li>`;
}
const renumber = list => [...list.children].forEach((li, k) => { li.querySelector('.grip').textContent = k + 1; });

// ---------- scoring ----------
const SECONDS = 30;
const MAX_POINTS = 200; // per headline, 1,000 per daily round
const daysOff = (g, actual) => Math.round(Math.abs(Date.parse(g) - Date.parse(actual)) / 864e5);
const points = off => Math.round(MAX_POINTS * Math.max(0, 1 - off / 1095)); // zero at 3 years off
const square = off => off <= 30 ? '🟩' : off <= 180 ? '🟨' : off <= 730 ? '🟧' : '🟥';
const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;

// ---------- stats ----------
const BUCKETS = ['800+', '600–799', '400–599', '200–399', '0–199'];
const bucketOf = score => score >= 800 ? 0 : score >= 600 ? 1 : score >= 400 ? 2 : score >= 200 ? 3 : 4;
const blankStats = () => ({ played: 0, total: 0, high: 0, streak: 0, best: 0, last: 0, dist: [0, 0, 0, 0, 0] });

function recordResult(n, score) {
  let s = store('stats2') || blankStats();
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
  dlg.innerHTML = `<div style="display:flex;flex-direction:column;gap:16px">
    <div class="toprow"><h2 id="statsTitle" style="margin:0;font-family:var(--display)">Your stats</h2><button class="ghost" id="closeStats" type="button">Close</button></div>
    <div class="stats4"><div><b>${s.played}</b><span>Played</span></div><div><b>${s.played ? Math.round(s.total / s.played) : 0}</b><span>Avg score</span></div>
    <div><b>${streak}</b><span>Streak</span></div><div><b>${s.high}</b><span>Best score</span></div></div>
    <div><div class="section-label" style="margin-bottom:8px">DAILY SCORES</div><div class="dist">${BUCKETS.map((l, k) =>
      `<span>${l}</span><span class="bar ${highlight === k ? 'now' : ''}" style="width:${Math.max(8, 100 * s.dist[k] / max)}%">${s.dist[k]}</span>`).join('')}</div></div>
    <p class="lede" style="font-size:14px">Stats are saved on this device only.</p></div>`;
  dlg.querySelector('#closeStats').onclick = () => dlg.close();
  dlg.showModal ? dlg.showModal() : dlg.setAttribute('open', '');
}
document.getElementById('statsBtn').onclick = () => showStats();
document.getElementById('stats').addEventListener('click', e => { if (e.target.id === 'stats') e.target.close(); });

// ---------- home ----------
function home() {
  const n = puzzleNumber();
  const st = store('dash:' + n);
  const status = st?.done ? `Scored ${st.guesses.reduce((t, g) => t + g.pts, 0)} / 1,000` : st?.guesses?.length ? `In progress · ${st.guesses.length} of 5 done` : 'Not played yet';
  app.innerHTML = `<div class="wrap" style="gap:16px">
    <h1>Five headlines. Thirty seconds each. When did they run?</h1>
    <p class="lede">Real headlines from 2012 to 2022. Same puzzle for everyone, new one at midnight.</p>
    <nav class="modes">
      <a class="mode daily" href="#daily"><div><b>Daily #${n}</b><small>${status}</small></div><span class="tag">${st?.done ? 'Results →' : 'Play →'}</span></a>
      <div class="section-label">PRACTICE · UNTIMED · UNLIMITED</div>
      <a class="mode" href="#guess"><div><b>Date Guesser</b><small>Guess the day one headline ran</small></div><span class="tag">1 headline</span></a>
      ${Object.entries(PRACTICE).map(([k, [c, l]]) => `<a class="mode" href="#${k}"><div><b>Order ${l}</b><small>Drag headlines into the order they ran</small></div><span class="tag">${c} headlines</span></a>`).join('')}
    </nav></div>`;
}

// ---------- daily: 5 timed date guesses ----------
let tick = null;
const stopTimer = () => { if (tick) cancelAnimationFrame(tick); tick = null; };

function daily() {
  stopTimer();
  const n = puzzleNumber();
  const key = 'dash:' + n;
  const ids = puzzleFor(n);
  const st = store(key) || { guesses: [], startedAt: null, done: false, pending: false };
  const save = () => store(key, st);
  const total = () => st.guesses.reduce((t, g) => t + g.pts, 0);

  if (st.done) return results();
  if (st.pending) return revealStep();

  // Ask the current headline. The start time is saved, so a reload does not reset the clock.
  const k = st.guesses.length, i = ids[k];
  if (!st.startedAt) { st.startedAt = Date.now(); save(); }
  app.innerHTML = `<div class="card" id="card">
    <div class="toprow"><div class="dateline">DAILY #${n} · HEADLINE ${k + 1} OF 5</div><div class="dateline">SCORE ${total()}</div></div>
    <div class="timer" id="timer"><div class="timer-fill" id="timerFill"></div><span class="timer-num" id="timerNum">${SECONDS}</span></div>
    <h2 class="headline">${esc(D.h[i][0])}</h2>
    ${pickerHTML('Lock in guess')}</div>`;
  wirePicker('2017-07-01');
  let submitted = false;
  const submit = timedOut => {
    if (submitted) return;
    submitted = true;
    stopTimer();
    const g = document.getElementById('d').value || dateOf(+document.getElementById('slider').value);
    const r = reveal(i), off = daysOff(g, r.date);
    st.guesses.push({ g, off, pts: points(off), timedOut });
    st.startedAt = null;
    st.pending = true;
    save();
    revealStep();
  };
  document.getElementById('f').addEventListener('submit', e => { e.preventDefault(); submit(false); });

  const fill = document.getElementById('timerFill'), num = document.getElementById('timerNum'), timer = document.getElementById('timer');
  const frame = () => {
    const left = Math.max(0, SECONDS - (Date.now() - st.startedAt) / 1000);
    fill.style.transform = `scaleX(${left / SECONDS})`;
    num.textContent = Math.ceil(left);
    timer.classList.toggle('urgent', left <= 10);
    if (left <= 0) return submit(true);
    tick = requestAnimationFrame(frame);
  };
  frame();

  function revealStep() {
    const k = st.guesses.length - 1, i = ids[k], g = st.guesses[k], r = reveal(i);
    const last = st.guesses.length === ids.length;
    app.innerHTML = `<div class="card ${g.off <= 30 ? 'ok' : ''}">
      <div class="toprow"><div class="dateline">DAILY #${n} · HEADLINE ${k + 1} OF 5</div><div class="dateline">SCORE ${total()}</div></div>
      <h2 class="headline"><a class="read" href="${esc(r.link)}" target="_blank" rel="noopener noreferrer">${esc(D.h[i][0])}</a></h2>
      ${g.timedOut ? '<p class="msg no">Time ran out. Your pick was locked in.</p>' : ''}
      <div class="big"><mark>+${g.pts}</mark> pts</div>
      <dl class="stat"><dt>Ran on</dt><dd>${fmt(r.date)}</dd><dt>You said</dt><dd>${fmt(g.g)}</dd><dt>Off by</dt><dd>${square(g.off)} ${plural(g.off, 'day')}</dd></dl>
      <div class="row"><button id="next" type="button">${last ? 'See results' : `Next headline (${k + 2} of 5)`}</button></div>
      <p class="lede" style="font-size:14px">${last ? '' : 'The 30-second clock starts when the next headline appears.'}</p></div>`;
    const btn = document.getElementById('next');
    btn.focus();
    btn.onclick = () => {
      st.pending = false;
      if (last) { st.done = true; save(); recordResult(n, total()); }
      else save();
      daily();
    };
  }

  function results() {
    const score = total();
    const text = `Headliner #${n} · ${score}/1000\n${st.guesses.map(g => square(g.off)).join('')}\n${SITE_URL}`;
    app.innerHTML = `<div class="card">
      <div class="dateline">DAILY #${n} · RESULTS</div>
      <div class="big"><mark>${score}</mark> / 1,000</div>
      <ol class="sort revealed">${ids.map((i, k) => {
        const g = st.guesses[k], r = reveal(i);
        return `<li><span class="grip">${square(g.off)}</span><div class="txt">${esc(D.h[i][0])}<div class="meta">Ran ${fmt(r.date)} · off by ${plural(g.off, 'day')} · +${g.pts} · <a class="read" href="${esc(r.link)}" target="_blank" rel="noopener noreferrer">Read</a></div></div></li>`;
      }).join('')}</ol>
      <div class="share" id="shareText">${esc(text)}</div>
      <div class="row"><button id="shareBtn" type="button">Share result</button><button class="ghost" id="statsBtn2" type="button">Stats</button><a class="btn ghost" href="#home">All games</a></div>
      <p class="lede" style="font-size:14px">Next puzzle in ${untilMidnight()}. 🟩 within a month · 🟨 6 months · 🟧 2 years · 🟥 further</p></div>`;
    document.getElementById('statsBtn2').onclick = () => showStats(bucketOf(score));
    document.getElementById('shareBtn').onclick = async e => {
      const btn = e.currentTarget;
      try {
        if (navigator.share && matchMedia('(pointer:coarse)').matches) await navigator.share({ text });
        else { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; }
      } catch (err) {
        const r = document.createRange(); r.selectNodeContents(document.getElementById('shareText'));
        const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
        btn.textContent = 'Press Ctrl+C to copy';
      }
    };
  }
}

// ---------- date picker (slider + calendar, kept in sync) ----------
const MIN_DATE = '2012-01-01', MAX_DATE = '2022-12-31';
const dayOf = d => Math.round((Date.parse(d) - Date.parse(MIN_DATE)) / 864e5);
const dateOf = n => new Date(Date.parse(MIN_DATE) + n * 864e5).toISOString().slice(0, 10);
const SPAN = dayOf(MAX_DATE);
const YEARS = Array.from({ length: 11 }, (_, k) => 2012 + k);
const clampDay = n => Math.max(0, Math.min(SPAN, n));

const pickerHTML = label => `<form id="f" class="picker">
      <div class="readout" id="readout" aria-live="polite"></div>
      <div class="slider-wrap">
        <input type="range" id="slider" min="0" max="${SPAN}" step="1" aria-label="Your guess, drag to pick a date">
        <div class="ticks" aria-hidden="true">${YEARS.map(y => `<span style="left:${100 * dayOf(y + '-01-01') / SPAN}%">'${String(y).slice(2)}</span>`).join('')}</div>
      </div>
      <div class="calrow"><label for="d">Or pick exactly</label>
        <input type="date" id="d" min="${MIN_DATE}" max="${MAX_DATE}" required aria-label="Your guess as a calendar date">
      </div>
      <div class="fine">
        <button type="button" class="ghost nudge" data-m="-1" aria-label="One month earlier">−1 mo</button>
        <button type="button" class="ghost nudge" data-d="-1" aria-label="One day earlier">−1 d</button>
        <button type="button" class="ghost nudge" data-d="1" aria-label="One day later">+1 d</button>
        <button type="button" class="ghost nudge" data-m="1" aria-label="One month later">+1 mo</button>
      </div>
      <button type="submit" class="submit-guess">${label}</button>
    </form>`;

function wirePicker(start) {
  const slider = document.getElementById('slider'), cal = document.getElementById('d'), out = document.getElementById('readout');
  const set = (iso, from) => {
    const n = clampDay(dayOf(iso));
    iso = dateOf(n);
    if (from !== 'slider') slider.value = n;
    if (from !== 'cal') cal.value = iso;
    slider.style.setProperty('--pct', (100 * n / SPAN) + '%');
    const dt = new Date(iso + 'T00:00:00Z');
    out.innerHTML = `<span class="wd">${dt.toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' })}</span>${
      dt.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}`;
  };
  slider.addEventListener('input', () => set(dateOf(+slider.value), 'slider'));
  cal.addEventListener('input', () => { if (cal.value) set(cal.value, 'cal'); });
  cal.addEventListener('change', () => set(cal.value || dateOf(+slider.value)));
  document.querySelectorAll('.nudge').forEach(b => b.addEventListener('click', () => {
    const d = new Date(dateOf(+slider.value) + 'T00:00:00Z');
    if (b.dataset.m) d.setUTCMonth(d.getUTCMonth() + +b.dataset.m);
    if (b.dataset.d) d.setUTCDate(d.getUTCDate() + +b.dataset.d);
    set(d.toISOString().slice(0, 10));
  }));
  set(start);
}

// ---------- practice ----------
const randomIndex = () => Math.floor(Math.random() * D.h.length);

function guess() {
  const i = randomIndex();
  app.innerHTML = `<div class="card">
    <div class="dateline">PRACTICE · WHEN DID THIS RUN?</div>
    <h2 class="headline">${esc(D.h[i][0])}</h2>
    ${pickerHTML('Submit guess')}</div>`;
  wirePicker('2017-07-01');
  document.getElementById('f').addEventListener('submit', e => {
    e.preventDefault();
    const g = document.getElementById('d').value;
    if (!g) return;
    const r = reveal(i);
    const off = Math.round(Math.abs(Date.parse(g) - Date.parse(r.date)) / 864e5);
    const all = store('guess-history') || [];
    all.push(off);
    store('guess-history', all.slice(-200));
    const avg = Math.round(all.reduce((a, b) => a + b, 0) / all.length);
    app.innerHTML = `<div class="card">
      <h2 class="headline"><a class="read" href="${esc(r.link)}" target="_blank" rel="noopener noreferrer">${esc(D.h[i][0])}</a></h2>
      <div class="big"><mark>${off.toLocaleString()}</mark> days off</div>
      <dl class="stat"><dt>Ran on</dt><dd>${fmt(r.date)}</dd><dt>You said</dt><dd>${fmt(g)}</dd>
      <dt>Your average</dt><dd>${avg.toLocaleString()} days over ${all.length} game${all.length > 1 ? 's' : ''}</dd></dl>
      <div class="row"><button id="again" type="button">Play again</button><a class="btn ghost" href="#home">All games</a></div></div>`;
    document.getElementById('again').onclick = guess;
  });
}

function order(mode) {
  const [count, label] = PRACTICE[mode];
  const picked = [], dates = new Set();
  while (picked.length < count) {
    const i = randomIndex(), d = reveal(i).date;
    if (!dates.has(d)) { dates.add(d); picked.push(i); }
  }
  app.innerHTML = `<div class="card" id="card">
    <div class="dateline">PRACTICE · ORDER ${label.toUpperCase()} · OLDEST AT TOP</div>
    <ol class="sort" id="list">${picked.map((i, k) => itemHTML(i, k, false)).join('')}</ol>
    <p class="msg" id="msg"></p>
    <div class="row"><button id="sub" type="button">Submit order</button><button class="ghost" id="new" type="button">New round</button><a class="btn ghost" href="#home">All games</a></div></div>`;
  const list = document.getElementById('list'), card = document.getElementById('card'), msg = document.getElementById('msg');
  const s = Sortable.create(list, { animation: 150, ghostClass: 'ghostitem', onEnd: () => renumber(list) });
  let tries = 0;
  document.getElementById('sub').onclick = () => {
    tries++;
    const ids = [...list.children].map(li => +li.dataset.i);
    const ok = grade(ids).every(Boolean);
    card.classList.remove('ok', 'no'); void card.offsetWidth;
    if (ok) {
      card.classList.add('ok');
      s.option('disabled', true);
      list.innerHTML = ids.map((i, k) => itemHTML(i, k, true)).join('');
      list.classList.add('revealed');
      msg.className = 'msg ok';
      msg.textContent = `Correct${tries === 1 ? ' on the first try' : ` after ${tries} tries`}.`;
      document.getElementById('sub').disabled = true;
    } else {
      card.classList.add('no');
      msg.className = 'msg no';
      msg.textContent = 'Not quite. Keep dragging and try again.';
      setTimeout(() => card.classList.remove('no'), 600);
    }
  };
  document.getElementById('new').onclick = () => order(mode);
}

// ---------- routing ----------
function route() {
  stopTimer();
  const dlg = document.getElementById('stats');
  if (dlg.open) dlg.close();
  if (!D) return;
  const r = location.hash.slice(1);
  if (r === 'daily') daily();
  else if (r === 'guess') guess();
  else if (PRACTICE[r]) order(r);
  else home();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
fetch('data/headlines.json')
  .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then(d => { D = d; route(); })
  .catch(() => { app.innerHTML = '<p class="msg no">The headlines did not load. Reload the page to try again.</p>'; });
