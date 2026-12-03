'use strict';
// Anonymous player analytics for The Daily Headliner.
//
//   POST /api/track  { ev, src, device, ...extra }   records one event (deduped per device)
//   GET  /api/track?days=14                          everything the stats page needs (add &key=... if STATS_KEY is set)
//   GET  /api/track?log=2026-12-04                   that day's raw event log (one JSON object per event), same key
//
// Events (extra fields in brackets):
//   visit  [hr: local hour]           opened the page. Also counts new/return, retention cohorts, device/OS/browser/country.
//   start  [n]                        began the first headline of edition n
//   guess  [n, k, id, off, pts, ms, to]  answered headline k (0-4): days off, points, milliseconds taken, timed out
//   finish [n, score, streak]         scored all five
//   share  [n, how]                   pressed Share (how: native | copy)
//   link                              opened a headline's article after the reveal
//   stats                             opened the personal Stats dialog
// src is the player's first-touch source: the ?ref= / ?r= / utm_source tag of the first link they arrived on
// (e.g. tiktok-v3), else the referring site, else "direct".
//
// Privacy: nothing personal is stored. Devices are random ids made in the browser. The IP address is only
// used as a salted daily hash to cap spam. Country comes from Vercel's geo header and the user agent is
// reduced to coarse buckets (mobile/desktop, OS family, browser family) before anything is written.
//
// Storage (Redis), all counts:
//   hl:src:<day>    "<src>|<ev>" -> devices; also "<src>|new", "<src>|return", "<src>|score" (sum of finish scores)
//   hl:u:<day>      HyperLogLog of every device seen that day (unique players; unions give weekly/monthly)
//   hl:dim:<day>    "dev|mobile", "os|ios", "br|tiktok", "cc|US", "lang|en", "hr|21", "how|native" -> visits
//   hl:coh:<day>    retention: devices first seen on <day>, "<src>|d<N>" = how many came back N days later (d0 = cohort size)
//   hl:streak:<day> "<streak>" -> finishes with that streak
//   hl:q:<n>        edition n: "start|n", "fin|n", "fin|pts", "share|n", and per headline k: "<k>|n", "<k>|pts",
//                   "<k>|off", "<k>|ms", "<k>|to" (timeouts), "<k>|b0".."<k>|b5" (error buckets), "<k>|id"
//
// Experiments (site/js/experiments.js): every event also carries v (the player's version of the game) and via
// (random | invite | force). The "arm" is v, or v+"~inv" for players who joined on a friend's challenge link
// (they did not get their version at random, so the stats page can leave them out). Forced test players
// (?v=...) are only in the raw log.
//   hl:x:<day>      "<arm>|visit", "|new", "|return", "|start", "|finish", "|score", "|score2" (sum of squares),
//                   "|share", "|link", and per round position p: "<arm>|p<p>|n", "|pts", "|ms", "|to", "|right"
//                   (scored 170+), "|touched" (answers where the controls were used), "|first" (ms to first touch, summed
//                   over touched answers), "|moves" (slider drags + calendar edits + nudges, or sort moves)
//   hl:xc:<day>     retention per arm for devices first seen on <day>: "<arm>|d<N>"
//   hl:log:<day>    raw list of every counted event with all its details (kept LOG_DAYS days, LOG_CAP per day)
// Per-headline difficulty (hl:q "<k>|...") only counts plain full-timeline date guesses, so other versions
// don't skew it. The start/finish/share counts in hl:q include everyone.
// Each POST is two Redis commands (two small Lua scripts), so the free tier goes a long way.

const crypto = require('crypto');
const { redis, configured } = require('./_redis');

const EVENTS = new Set(['visit', 'start', 'guess', 'finish', 'share', 'link', 'stats']);
const DAY_TTL = 2 * 86400;     // per-device dedupe keys
const FIRST_TTL = 400 * 86400; // remembers a device's first day, for return and retention counts
const IP_CAP = 400;            // events per IP per day
const MAX_DAYS = 90;
const COHORT_DAYS = 30;        // retention is tracked up to D30
const LAUNCH = Date.UTC(2026, 10, 30); // edition No. 1, same as site/app.js
const OFF_BUCKETS = [7, 30, 365, 1095, 3650]; // days: <=1w, <=1m, <=1y, <=3y, <=10y, more
const LOG_DAYS = 60;           // raw event log; about 300 bytes an event
const LOG_CAP = 30000;         // events per day kept in the raw log
const KINDS = new Set(['date', 'decade', 'before', 'sort']);
const VIA = new Set(['random', 'invite', 'force']);

const SALT = process.env.SCORE_SALT || 'headliner';
const STATS_KEY = process.env.STATS_KEY || '';

const dayOf = t => new Date(t).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const cleanSrc = s => String(s || '').toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 40) || 'direct';
const todayEdition = () => Math.floor((Date.now() - LAUNCH) / 864e5) + 1;
const validEdition = n => Number.isInteger(n) && n >= 1 && Math.abs(n - todayEdition()) <= 1;
const int = (v, lo, hi) => (v !== null && v !== '' && Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : null);
const cleanVariant = v => (typeof v === 'string' && /^[a-z][a-z0-9]{0,15}$/.test(v) ? v : null);
const isoDate = v => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
}

function parseBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch (e) { return {}; }
}

const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit|embedly|whatsapp\/|curl|wget|python|axios|node-fetch/i;

// Coarse buckets only; the raw user agent is never stored.
function deviceInfo(ua) {
  const dev = /iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua)) ? 'tablet'
    : /Mobi|iPhone|iPod|Android/i.test(ua) ? 'mobile' : 'desktop';
  const os = /iPhone|iPad|iPod/i.test(ua) ? 'ios' : /Android/i.test(ua) ? 'android' : /CrOS/i.test(ua) ? 'chromeos'
    : /Windows/i.test(ua) ? 'windows' : /Mac OS X|Macintosh/i.test(ua) ? 'macos' : /Linux/i.test(ua) ? 'linux' : 'other';
  // In-app browsers first: they show which app a link was opened from, even when the ?ref tag is missing.
  const br = /musical_ly|Bytedance|TikTok|trill_/i.test(ua) ? 'tiktok-app' : /Instagram/i.test(ua) ? 'instagram-app'
    : /FBAN|FBAV|FB_IAB/i.test(ua) ? 'facebook-app' : /Reddit/i.test(ua) ? 'reddit-app' : /Snapchat/i.test(ua) ? 'snapchat-app'
    : /Discord/i.test(ua) ? 'discord-app' : /Twitter/i.test(ua) ? 'x-app'
    : /Edg\//i.test(ua) ? 'edge' : /OPR\/|Opera/i.test(ua) ? 'opera' : /SamsungBrowser/i.test(ua) ? 'samsung'
    : /Firefox|FxiOS/i.test(ua) ? 'firefox' : /CriOS|Chrome/i.test(ua) ? 'chrome' : /Safari/i.test(ua) ? 'safari' : 'other';
  return { dev, os, br };
}

// Counts the IP, claims the per-device dedupe key and, for visits, reads (and sets if new) the device's first day.
// Returns [ipCount, fresh (1/0), firstDay or null].
const GATE = `
local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[2]) end
local fresh = redis.call('SET', KEYS[2], '1', 'NX', 'EX', ARGV[2])
local first = false
if ARGV[3] ~= '' then
  first = redis.call('GET', KEYS[3])
  if fresh and c <= tonumber(ARGV[1]) and not first then redis.call('SET', KEYS[3], ARGV[3], 'EX', ARGV[4]) end
end
return {c, fresh and 1 or 0, first}`;

// Applies writes given as ARGV triples [keyIndex, field, value]: HINCRBY, or PFADD when field is '',
// or HSETNX when field starts with '=', or RPUSH to a capped, expiring list when field is '>cap:ttl'.
const WRITE = `
local i = 1
while i <= #ARGV do
  local k = KEYS[tonumber(ARGV[i])]
  local f = ARGV[i + 1]
  if f == '' then redis.call('PFADD', k, ARGV[i + 2])
  elseif string.sub(f, 1, 1) == '=' then redis.call('HSETNX', k, string.sub(f, 2), ARGV[i + 2])
  elseif string.sub(f, 1, 1) == '>' then
    local cap, ttl = string.match(f, '>(%d+):(%d+)')
    if redis.call('LLEN', k) < tonumber(cap) then redis.call('RPUSH', k, ARGV[i + 2]) end
    redis.call('EXPIRE', k, tonumber(ttl))
  else redis.call('HINCRBY', k, f, tonumber(ARGV[i + 2])) end
  i = i + 3
end
return 1`;

function writer() {
  const keys = [], argv = [];
  const idx = k => { let j = keys.indexOf(k); if (j < 0) { keys.push(k); j = keys.length - 1; } return j + 1; };
  return {
    inc: (k, f, v = 1) => argv.push(idx(k), f, v),
    pf: (k, v) => argv.push(idx(k), '', v),
    setnx: (k, f, v) => argv.push(idx(k), '=' + f, v),
    push: (k, v, cap, ttl) => argv.push(idx(k), `>${cap}:${ttl}`, v),
    cmd: () => ['EVAL', WRITE, keys.length, ...keys, ...argv],
    empty: () => !argv.length,
  };
}

// HGETALL comes back flat: [field, value, ...].
const hash = flat => {
  const o = {};
  for (let j = 0; j + 1 < (flat || []).length; j += 2) o[flat[j]] = parseInt(flat[j + 1], 10);
  return o;
};
// "a|b" -> value becomes { a: { b: value } }
const nest = h => {
  const o = {};
  for (const [f, v] of Object.entries(h)) { const p = f.indexOf('|'); (o[f.slice(0, p)] = o[f.slice(0, p)] || {})[f.slice(p + 1)] = v; }
  return o;
};

async function stats(days) {
  const dates = Array.from({ length: days }, (_, k) => dayOf(Date.now() - k * 864e5));
  const first = todayEdition() + 1, eds = [];
  for (let n = first; n >= Math.max(1, first - days); n--) eds.push(n);
  const per = ['src', 'dim', 'coh', 'streak', 'x', 'xc'];
  const cmds = [];
  for (const d of dates) for (const p of per) cmds.push(['HGETALL', `hl:${p}:${d}`]);
  for (const d of dates) cmds.push(['PFCOUNT', `hl:u:${d}`]);
  for (const n of eds) cmds.push(['HGETALL', `hl:q:${n}`]);
  const uKeys = dates.map(d => `hl:u:${d}`);
  cmds.push(['PFCOUNT', ...uKeys.slice(0, 7)], ['PFCOUNT', ...uKeys.slice(0, 30)], ['PFCOUNT', ...uKeys]);
  const raw = await redis(cmds);

  const out = { days: {}, dims: {}, cohorts: {}, streaks: {}, dau: {}, editions: {}, exp: {}, expCohorts: {} };
  let r = 0;
  for (const d of dates) {
    const src = hash(raw[r++]), dim = hash(raw[r++]), coh = hash(raw[r++]), st = hash(raw[r++]);
    const x = hash(raw[r++]), xc = hash(raw[r++]);
    if (Object.keys(x).length) out.exp[d] = nest(x);
    if (Object.keys(xc).length) out.expCohorts[d] = nest(xc);
    // days keeps its original shape { src: { ev: count } } so older snapshots stay comparable.
    out.days[d] = nest(src);
    out.dims[d] = nest(dim);
    if (Object.keys(coh).length) out.cohorts[d] = nest(coh);
    if (Object.keys(st).length) out.streaks[d] = st;
  }
  for (const d of dates) out.dau[d] = raw[r++] || 0;
  for (const n of eds) {
    const h = hash(raw[r]), ids = {};
    // ids are strings, not counts: re-read them from the flat reply.
    const flat = raw[r++] || [];
    for (let j = 0; j + 1 < flat.length; j += 2) if (/^\d\|id$/.test(flat[j])) ids[flat[j][0]] = flat[j + 1];
    if (!Object.keys(h).length) continue;
    const e = nest(h);
    out.editions[n] = {
      start: e.start?.n || 0, finish: e.fin?.n || 0, finishPts: e.fin?.pts || 0, share: e.share?.n || 0,
      q: [0, 1, 2, 3, 4].map(k => ({ ...(e[k] || {}), id: ids[k] || null })),
    };
  }
  out.uniques = { last7: raw[r++] || 0, last30: raw[r++] || 0, range: raw[r++] || 0 };
  out.offBuckets = OFF_BUCKETS;
  return out;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!configured) return res.status(503).json({ error: 'Storage is not set up' });

  try {
    if (req.method === 'GET') {
      if (STATS_KEY && req.query?.key !== STATS_KEY) return res.status(403).json({ error: 'Wrong key' });
      if (req.query?.log) {
        const d = isoDate(req.query.log);
        if (!d) return res.status(400).json({ error: 'Bad day' });
        const [rows] = await redis([['LRANGE', `hl:log:${d}`, 0, -1]]);
        return res.status(200).json({ day: d, rows: (rows || []).map(x => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean) });
      }
      const days = Math.min(MAX_DAYS, Math.max(1, parseInt(req.query?.days, 10) || 14));
      return res.status(200).json(await stats(days));
    }

    if (req.method === 'POST') {
      const b = parseBody(req);
      const { ev, src, device } = b;
      if (!EVENTS.has(ev)) return res.status(400).json({ error: 'Bad event' });
      if (typeof device !== 'string' || !/^[A-Za-z0-9-]{16,64}$/.test(device)) return res.status(400).json({ error: 'Bad device' });
      const ua = String(req.headers['user-agent'] || '');
      if (!ua || BOT.test(ua)) return res.status(200).json({ counted: false });

      const n = int(b.n, 0, 1e5), k = int(b.k, 0, 4);
      const needsEdition = ev === 'start' || ev === 'guess' || ev === 'finish';
      if (needsEdition && !validEdition(n)) return res.status(400).json({ error: 'Unknown edition' });
      if (ev === 'guess' && k === null) return res.status(400).json({ error: 'Bad question' });

      const s = cleanSrc(src), day = dayOf(Date.now());
      const ip = crypto.createHash('sha256').update(`${SALT}:${day}:${clientIp(req)}`).digest('hex').slice(0, 24);
      const dedupe = ev === 'guess' ? `hl:g:${n}:${k}:${device}` : `hl:t:${day}:${ev}:${device}`;
      const isVisit = ev === 'visit';
      const [[ipCount, fresh, firstDay]] = await redis([
        ['EVAL', GATE, 3, `hl:tip:${day}:${ip}`, dedupe, `hl:first:${device}`, IP_CAP, DAY_TTL, isVisit ? day : '', FIRST_TTL],
      ]);
      if (!fresh || ipCount > IP_CAP) return res.status(200).json({ counted: false });

      const w = writer(), H = `hl:src:${day}`, Q = `hl:q:${n}`, DIM = `hl:dim:${day}`, X = `hl:x:${day}`;
      const v = cleanVariant(b.v) || 'classic', via = VIA.has(b.via) ? b.via : 'random';
      const arm = via === 'force' ? null : via === 'invite' ? `${v}~inv` : v;
      const kind = KINDS.has(b.kind) ? b.kind : 'date';
      const pos = int(b.pos, 0, 4) ?? k;
      const xinc = (f, val = 1) => { if (arm) w.inc(X, `${arm}|${f}`, val); };
      if (ev !== 'guess' && ev !== 'stats') xinc(ev === 'finish' ? 'finish' : ev);
      w.pf(`hl:u:${day}`, device);
      if (ev !== 'guess') w.inc(H, `${s}|${ev}`);

      if (isVisit) {
        if (!firstDay) {
          w.inc(H, `${s}|new`);
          w.inc(`hl:coh:${day}`, `${s}|d0`);
          xinc('new');
          if (arm) w.inc(`hl:xc:${day}`, `${arm}|d0`);
        } else if (firstDay < day) {
          w.inc(H, `${s}|return`);
          xinc('return');
          const gap = daysBetween(firstDay, day);
          if (gap >= 1 && gap <= COHORT_DAYS) {
            w.inc(`hl:coh:${firstDay}`, `${s}|d${gap}`);
            if (arm) w.inc(`hl:xc:${firstDay}`, `${arm}|d${gap}`);
          }
        }
        const { dev, os, br } = deviceInfo(ua);
        const cc = String(req.headers['x-vercel-ip-country'] || '').toUpperCase();
        const lang = String(req.headers['accept-language'] || '').slice(0, 2).toLowerCase();
        w.inc(DIM, `dev|${dev}`); w.inc(DIM, `os|${os}`); w.inc(DIM, `br|${br}`);
        w.inc(DIM, `cc|${/^[A-Z]{2}$/.test(cc) ? cc : '??'}`);
        w.inc(DIM, `lang|${/^[a-z]{2}$/.test(lang) ? lang : '??'}`);
        const hr = int(b.hr, 0, 23);
        if (hr !== null) w.inc(DIM, `hr|${hr}`);
      }
      if (ev === 'start') w.inc(Q, 'start|n');
      if (ev === 'guess') {
        const off = int(b.off, 0, 1e5) ?? 0, pts = int(b.pts, 0, 200) ?? 0;
        xinc(`p${pos}|n`); xinc(`p${pos}|pts`, pts); xinc(`p${pos}|ms`, int(b.ms, 0, 120000) ?? 0);
        if (b.to) xinc(`p${pos}|to`);
        if (pts >= 170) xinc(`p${pos}|right`);
        const first = int(b.first, 0, 120000), moves = (int(b.drags, 0, 999) || 0) + (int(b.cal, 0, 999) || 0) + (int(b.nudges, 0, 999) || 0);
        if (first !== null) { xinc(`p${pos}|touched`); xinc(`p${pos}|first`, first); }
        xinc(`p${pos}|moves`, moves);
      }
      // Per-headline difficulty only from plain full-timeline date guesses.
      if (ev === 'guess' && kind === 'date' && !int(b.win, 0, 1000)) {
        const off = int(b.off, 0, 1e5) ?? 0;
        w.inc(Q, `${k}|n`);
        w.inc(Q, `${k}|pts`, int(b.pts, 0, 200) ?? 0);
        w.inc(Q, `${k}|off`, off);
        w.inc(Q, `${k}|ms`, int(b.ms, 0, 60000) ?? 0);
        if (b.to) w.inc(Q, `${k}|to`);
        let bucket = OFF_BUCKETS.findIndex(x => off <= x);
        if (bucket < 0) bucket = OFF_BUCKETS.length;
        w.inc(Q, `${k}|b${bucket}`);
        if (typeof b.id === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(b.id)) w.setnx(Q, `${k}|id`, b.id);
      }
      if (ev === 'finish') {
        const score = int(b.score, 0, 1000) ?? 0;
        xinc('score', score); xinc('score2', score * score);
        w.inc(H, `${s}|score`, score);
        w.inc(Q, 'fin|n'); w.inc(Q, 'fin|pts', score);
        const streak = int(b.streak, 1, 365);
        if (streak) w.inc(`hl:streak:${day}`, String(streak));
      }
      if (ev === 'share') {
        if (validEdition(n)) w.inc(Q, 'share|n');
        if (b.how === 'native' || b.how === 'copy') w.inc(DIM, `how|${b.how}`);
      }
      // Raw log: everything about the event, for analysis beyond the counters above.
      const row = { t: Date.now(), ev, d: device.slice(0, 12), src: s, v, via };
      if (isVisit) {
        Object.assign(row, deviceInfo(ua), { cc: String(req.headers['x-vercel-ip-country'] || '').slice(0, 2), hr: int(b.hr, 0, 23),
          seen: firstDay ? (firstDay < day ? daysBetween(firstDay, day) : 0) : -1 });
      }
      if (needsEdition || ev === 'share') row.n = n;
      if (ev === 'guess') {
        Object.assign(row, { k, pos, kind, win: int(b.win, 0, 1000) || 0, id: typeof b.id === 'string' ? b.id.slice(0, 32) : null,
          a: isoDate(b.a), g: b.g == null ? null : String(b.g).slice(0, 10), off: int(b.off, 0, 1e5), pts: int(b.pts, 0, 200),
          ms: int(b.ms, 0, 120000), to: Boolean(b.to), fame: int(b.fame, 0, 9), drags: int(b.drags, 0, 999), cal: int(b.cal, 0, 999),
          nudges: int(b.nudges, 0, 999), first: int(b.first, 0, 120000) });
      }
      if (ev === 'finish') Object.assign(row, { score: int(b.score, 0, 1000), streak: int(b.streak, 1, 365) });
      if (ev === 'share') row.how = b.how === 'native' || b.how === 'copy' ? b.how : null;
      w.push(`hl:log:${day}`, JSON.stringify(row), LOG_CAP, LOG_DAYS * 86400);
      await redis([w.cmd()]);
      return res.status(200).json({ counted: true });
    }

    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: 'Storage is unavailable' });
  }
};

module.exports.deviceInfo = deviceInfo;
