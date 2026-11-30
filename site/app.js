'use strict';
// Headliner: a static daily headline game. See scripts/build_data.py for the data format.

const LINK_PREFIX = 'https://www.huffpost.com/entry/';
const LAUNCH = [2026, 10, 30]; // puzzle #1 is 30 Nov 2026 (month is 0-based)
const MAX_TRIES = 4;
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

// ---------- stats ----------
const blankStats = () => ({ played: 0, wins: 0, streak: 0, best: 0, lastWon: 0, dist: [0, 0, 0, 0, 0] });

function recordResult(n, won, tries) {
  const s = store('stats') || blankStats();
  s.played++;
  if (won) {
    s.wins++;
    s.streak = s.lastWon === n - 1 ? s.streak + 1 : 1;
    s.lastWon = n;
    s.best = Math.max(s.best, s.streak);
    s.dist[tries - 1]++;
  } else {
    s.streak = 0;
    s.dist[MAX_TRIES]++;
  }
  store('stats', s);
}

function showStats(highlight) {
  const s = store('stats') || blankStats();
  const n = puzzleNumber();
  const streak = s.lastWon >= n - 1 ? s.streak : 0;
  const max = Math.max(1, ...s.dist);
  const labels = ['1', '2', '3', '4', 'X'];
  const dlg = document.getElementById('stats');
  dlg.innerHTML = `<div style="display:flex;flex-direction:column;gap:16px">
    <div class="toprow"><h2 id="statsTitle" style="margin:0;font-family:var(--display)">Your stats</h2><button class="ghost" id="closeStats" type="button">Close</button></div>
    <div class="stats4"><div><b>${s.played}</b><span>Played</span></div><div><b>${s.played ? Math.round(100 * s.wins / s.played) : 0}</b><span>Win %</span></div>
    <div><b>${streak}</b><span>Streak</span></div><div><b>${s.best}</b><span>Best streak</span></div></div>
    <div><div class="section-label" style="margin-bottom:8px">TRIES TO SOLVE</div><div class="dist">${labels.map((l, k) =>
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
  const st = store('daily:' + n);
  const status = st?.done ? (st.won ? `Solved in ${st.tries.length}/${MAX_TRIES}` : 'Missed today') : 'Not played yet';
  app.innerHTML = `<div class="wrap" style="gap:16px">
    <h1>Put today's headlines in the order they ran.</h1>
    <p class="lede">Five real headlines from 2012 to 2022. ${MAX_TRIES} tries. Same puzzle for everyone, new one at midnight.</p>
    <nav class="modes">
      <a class="mode daily" href="#daily"><div><b>Daily #${n}</b><small>${status}</small></div><span class="tag">Play →</span></a>
      <div class="section-label">PRACTICE · UNLIMITED</div>
      <a class="mode" href="#guess"><div><b>Date Guesser</b><small>Guess the day one headline ran</small></div><span class="tag">1 headline</span></a>
      ${Object.entries(PRACTICE).map(([k, [c, l]]) => `<a class="mode" href="#${k}"><div><b>Order ${l}</b><small>Drag headlines into the order they ran</small></div><span class="tag">${c} headlines</span></a>`).join('')}
    </nav></div>`;
}

// ---------- daily ----------
function daily() {
  const n = puzzleNumber();
  const key = 'daily:' + n;
  const st = store(key) || { order: [...puzzleFor(n)], tries: [], done: false, won: false };
  if (!Array.isArray(st.order) || st.order.length !== puzzleFor(n).length) Object.assign(st, { order: [...puzzleFor(n)], tries: [], done: false, won: false });

  app.innerHTML = `<div class="card" id="card">
    <div class="toprow"><div class="dateline">DAILY #${n} · OLDEST AT TOP</div><div class="dateline" id="left"></div></div>
    <ol class="sort" id="list"></ol>
    <div class="tries" id="tries"></div>
    <p class="msg" id="msg"></p>
    <div id="after"></div>
    <div class="row" id="controls"><button id="sub" type="button">Submit order</button><a class="btn ghost" href="#home">All games</a></div></div>`;
  const list = document.getElementById('list');
  const card = document.getElementById('card');
  const msg = document.getElementById('msg');
  let sortable = null;

  const squares = t => t.map(ok => ok ? '🟩' : '🟥').join('');
  function paint() {
    const last = st.tries[st.tries.length - 1];
    list.innerHTML = st.order.map((i, k) => itemHTML(i, k, st.done)).join('');
    if (last) [...list.children].forEach((li, k) => li.classList.add(last[k] ? 'right' : 'wrong'));
    document.getElementById('tries').innerHTML = st.tries.map(squares).map(s => `<span>${s}</span>`).join('');
    document.getElementById('left').textContent = st.done ? '' : `${MAX_TRIES - st.tries.length} ${MAX_TRIES - st.tries.length === 1 ? 'TRY' : 'TRIES'} LEFT`;
    if (st.done) finish();
  }

  function finish() {
    if (sortable) sortable.option('disabled', true);
    list.classList.add('revealed');
    document.getElementById('sub').hidden = true;
    msg.className = 'msg ' + (st.won ? 'ok' : 'no');
    msg.textContent = st.won ? `Solved in ${st.tries.length} ${st.tries.length === 1 ? 'try' : 'tries'}.` : 'Out of tries. Here is the real order.';
    const text = `Headliner #${n} ${st.won ? st.tries.length : 'X'}/${MAX_TRIES}\n${st.tries.map(squares).join('\n')}\n${SITE_URL}`;
    document.getElementById('after').innerHTML = `<div style="display:flex;flex-direction:column;gap:12px">
      <div class="share" id="shareText">${esc(text)}</div>
      <div class="row"><button id="shareBtn" type="button">Share result</button><button class="ghost" id="statsBtn2" type="button">Stats</button></div>
      <p class="lede" style="font-size:14px">Next puzzle in ${untilMidnight()}.</p></div>`;
    document.getElementById('statsBtn2').onclick = () => showStats(st.won ? st.tries.length - 1 : MAX_TRIES);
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

  paint();
  if (!st.done) {
    sortable = Sortable.create(list, {
      animation: 150, ghostClass: 'ghostitem',
      onEnd: () => { renumber(list); [...list.children].forEach(li => li.classList.remove('right', 'wrong')); }
    });
    document.getElementById('sub').onclick = () => {
      st.order = [...list.children].map(li => +li.dataset.i);
      const result = grade(st.order);
      st.tries.push(result);
      st.won = result.every(Boolean);
      st.done = st.won || st.tries.length >= MAX_TRIES;
      if (!st.won && st.done) {
        st.order = [...st.order].sort((a, b) => reveal(a).date < reveal(b).date ? -1 : 1);
      }
      store(key, st);
      if (st.done) recordResult(n, st.won, st.tries.length);
      card.classList.remove('ok', 'no'); void card.offsetWidth;
      card.classList.add(st.won ? 'ok' : 'no');
      if (!st.done) {
        const right = result.filter(Boolean).length;
        msg.className = 'msg no';
        msg.textContent = `${right} of ${result.length} in the right spot. Green ones are placed correctly.`;
        setTimeout(() => card.classList.remove('no'), 600);
      }
      paint();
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
    <form id="f" class="picker">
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
      <button type="submit" class="submit-guess">Submit guess</button>
    </form></div>`;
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
