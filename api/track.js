'use strict';
// Anonymous growth counters for The Daily Headliner: which links bring players, and do they come back.
//
//   POST /api/track  { ev, src, device }  counts one event per device per UTC day
//   GET  /api/track?days=14               daily counts per source (add &key=... if STATS_KEY is set)
//
// ev is one of: visit (opened the page), start (began the first headline), finish (scored all five),
// share (pressed Share). src is the player's first-touch source: the ?ref= / ?r= / utm_source tag of
// the first link they arrived on (e.g. reddit-trivia), else the referring site, else "direct".
// When a device that was first seen on an earlier day visits, "return" is also counted for its source,
// so each channel shows retention, not just clicks.
//
// Storage: one hash per UTC day, hl:src:<YYYY-MM-DD>, field "<src>|<ev>" -> count. Nothing personal is kept:
// devices are random ids, IPs are only used as a salted hash to cap spam.

const crypto = require('crypto');

const EVENTS = new Set(['visit', 'start', 'finish', 'share']);
const DAY_TTL = 2 * 86400;     // per-device dedupe keys
const FIRST_TTL = 400 * 86400; // remembers a device's first day, for "return" counts
const IP_CAP = 300;            // events per IP per day
const MAX_DAYS = 90;

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const SALT = process.env.SCORE_SALT || 'headliner';
const STATS_KEY = process.env.STATS_KEY || '';

async function redis(commands) {
  const r = await fetch(REDIS_URL.replace(/\/$/, '') + '/pipeline', {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
  });
  if (!r.ok) throw new Error('redis ' + r.status);
  const out = await r.json();
  return out.map(x => { if (x.error) throw new Error(x.error); return x.result; });
}

const dayOf = t => new Date(t).toISOString().slice(0, 10);
const cleanSrc = s => String(s || '').toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 40) || 'direct';

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
}

function parseBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch (e) { return {}; }
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!REDIS_URL || !REDIS_TOKEN) return res.status(503).json({ error: 'Storage is not set up' });

  try {
    if (req.method === 'GET') {
      if (STATS_KEY && req.query?.key !== STATS_KEY) return res.status(403).json({ error: 'Wrong key' });
      const days = Math.min(MAX_DAYS, Math.max(1, parseInt(req.query?.days, 10) || 14));
      const dates = Array.from({ length: days }, (_, k) => dayOf(Date.now() - k * 864e5));
      const raw = await redis(dates.map(d => ['HGETALL', `hl:src:${d}`]));
      const out = {};
      dates.forEach((d, k) => {
        const flat = raw[k] || [], day = {};
        for (let j = 0; j + 1 < flat.length; j += 2) {
          const [src, ev] = flat[j].split('|');
          (day[src] = day[src] || {})[ev] = parseInt(flat[j + 1], 10);
        }
        out[d] = day;
      });
      return res.status(200).json({ days: out });
    }

    if (req.method === 'POST') {
      const { ev, src, device } = parseBody(req);
      if (!EVENTS.has(ev)) return res.status(400).json({ error: 'Bad event' });
      if (typeof device !== 'string' || !/^[A-Za-z0-9-]{16,64}$/.test(device)) return res.status(400).json({ error: 'Bad device' });
      const s = cleanSrc(src), day = dayOf(Date.now());
      const ip = crypto.createHash('sha256').update(`${SALT}:${day}:${clientIp(req)}`).digest('hex').slice(0, 24);
      const ipKey = `hl:tip:${day}:${ip}`;
      const cmds = [
        ['INCR', ipKey],
        ['EXPIRE', ipKey, DAY_TTL],
        ['SET', `hl:t:${day}:${ev}:${device}`, '1', 'NX', 'EX', DAY_TTL],
      ];
      if (ev === 'visit') cmds.push(['GET', `hl:first:${device}`], ['SET', `hl:first:${device}`, day, 'NX', 'EX', FIRST_TTL]);
      const [ipCount, , fresh, firstDay] = await redis(cmds);
      if (fresh !== 'OK' || ipCount > IP_CAP) return res.status(200).json({ counted: false });
      const hash = `hl:src:${day}`;
      const writes = [['HINCRBY', hash, `${s}|${ev}`, 1]];
      if (ev === 'visit' && firstDay && firstDay < day) writes.push(['HINCRBY', hash, `${s}|return`, 1]);
      await redis(writes);
      return res.status(200).json({ counted: true });
    }

    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: 'Storage is unavailable' });
  }
};
