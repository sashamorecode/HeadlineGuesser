'use strict';
// Anonymous daily score distribution for The Daily Headliner.
//
//   POST /api/scores  { n, score, device }  records one score per device per edition, returns the distribution
//   GET  /api/scores?n=7                    returns the distribution for edition 7
//
// Storage is Upstash Redis over its REST API (free tier; add it in Vercel under Storage).
// Per edition there is one hash, hl:dist:<n>, mapping each exact score (0 to 1000) to a player count.
// Spam guard: a device id may submit once per edition (hl:seen:<n>:<device>), and one IP address
// (stored only as a salted hash) may submit at most IP_CAP scores per edition.

const crypto = require('crypto');

const LAUNCH = Date.UTC(2026, 10, 30); // edition No. 1, same as site/app.js
const MAX_SCORE = 1000;
const IP_CAP = 25;            // generous, so a household or office on one IP still counts
const TTL = 3 * 86400;        // dedupe keys only need to outlive the edition

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const SALT = process.env.SCORE_SALT || 'headliner';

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

// The edition number in UTC. Players in other time zones can be a day either side.
const todayEdition = () => Math.floor((Date.now() - LAUNCH) / 864e5) + 1;
const validEdition = n => Number.isInteger(n) && n >= 1 && Math.abs(n - todayEdition()) <= 1;

// HGETALL comes back flat: [score, count, score, count, ...]. Send { counts: { score: count }, total }.
function distribution(flat) {
  const counts = {};
  let total = 0;
  for (let k = 0; k + 1 < (flat || []).length; k += 2) {
    const c = parseInt(flat[k + 1], 10);
    if (c > 0) { counts[flat[k]] = c; total += c; }
  }
  return { counts, total };
}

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
  if (!REDIS_URL || !REDIS_TOKEN) return res.status(503).json({ error: 'Score storage is not set up' });

  try {
    if (req.method === 'GET') {
      const n = parseInt(req.query?.n, 10);
      if (!validEdition(n)) return res.status(400).json({ error: 'Unknown edition' });
      const [flat] = await redis([['HGETALL', `hl:dist:${n}`]]);
      res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
      return res.status(200).json({ n, ...distribution(flat) });
    }

    if (req.method === 'POST') {
      const { n, score, device } = parseBody(req);
      if (!validEdition(n)) return res.status(400).json({ error: 'Unknown edition' });
      if (!Number.isInteger(score) || score < 0 || score > MAX_SCORE) return res.status(400).json({ error: 'Bad score' });
      if (typeof device !== 'string' || !/^[A-Za-z0-9-]{16,64}$/.test(device)) return res.status(400).json({ error: 'Bad device' });

      const ip = crypto.createHash('sha256').update(`${SALT}:${n}:${clientIp(req)}`).digest('hex').slice(0, 24);
      const ipKey = `hl:ip:${n}:${ip}`, seenKey = `hl:seen:${n}:${device}`, distKey = `hl:dist:${n}`;
      const [ipCount, , fresh] = await redis([
        ['INCR', ipKey],
        ['EXPIRE', ipKey, TTL],
        ['SET', seenKey, String(score), 'NX', 'EX', TTL],
      ]);
      const counted = fresh === 'OK' && ipCount <= IP_CAP;
      const out = await redis(counted ? [['HINCRBY', distKey, String(score), 1], ['HGETALL', distKey]] : [['HGETALL', distKey]]);
      return res.status(200).json({ n, counted, ...distribution(out[out.length - 1]) });
    }

    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: 'Score storage is unavailable' });
  }
};
