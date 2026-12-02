'use strict';
// Tiny Redis client shared by the API functions (files starting with _ are not routes on Vercel).
//
// Works with either kind of database Vercel can connect:
//   - Upstash over REST: KV_REST_API_URL + KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_URL + _TOKEN)
//   - Any Redis over TCP: REDIS_URL (or KV_URL), e.g. redis://default:pass@host:port or rediss://...
// redis([[cmd, ...args], ...]) runs the commands in order and returns their results,
// throwing if any command fails. No npm packages needed.

const net = require('net');
const tls = require('tls');

const env = process.env;
const REST_URL = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
const REST_TOKEN = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
const TCP_URL = env.REDIS_URL || env.KV_URL || env.REDIS_TLS_URL;

const configured = Boolean((REST_URL && REST_TOKEN) || TCP_URL);

async function viaRest(commands) {
  const r = await fetch(REST_URL.replace(/\/$/, '') + '/pipeline', {
    method: 'POST',
    headers: { Authorization: `Bearer ${REST_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
  });
  if (!r.ok) throw new Error('redis ' + r.status);
  const out = await r.json();
  return out.map(x => { if (x.error) throw new Error(x.error); return x.result; });
}

// ---- RESP over TCP ----
const encode = args => `*${args.length}\r\n` + args.map(a => {
  const s = String(a);
  return `$${Buffer.byteLength(s)}\r\n${s}\r\n`;
}).join('');

// Parse one reply starting at buf[i]. Returns [value, nextIndex] or null if incomplete.
function parse(buf, i) {
  const eol = buf.indexOf('\r\n', i);
  if (eol < 0) return null;
  const type = String.fromCharCode(buf[i]);
  const line = buf.toString('utf8', i + 1, eol);
  const next = eol + 2;
  if (type === '+') return [line, next];
  if (type === '-') return [new Error(line), next];
  if (type === ':') return [parseInt(line, 10), next];
  if (type === '$') {
    const n = parseInt(line, 10);
    if (n < 0) return [null, next];
    if (buf.length < next + n + 2) return null;
    return [buf.toString('utf8', next, next + n), next + n + 2];
  }
  if (type === '*') {
    const n = parseInt(line, 10);
    if (n < 0) return [null, next];
    const arr = [];
    let j = next;
    for (let k = 0; k < n; k++) {
      const r = parse(buf, j);
      if (!r) return null;
      arr.push(r[0]); j = r[1];
    }
    return [arr, j];
  }
  throw new Error('Bad Redis reply');
}

function viaTcp(commands) {
  const u = new URL(TCP_URL);
  const secure = u.protocol === 'rediss:';
  const pre = [];
  if (u.password) pre.push(u.username ? ['AUTH', decodeURIComponent(u.username), decodeURIComponent(u.password)] : ['AUTH', decodeURIComponent(u.password)]);
  const db = parseInt(u.pathname.slice(1), 10);
  if (db > 0) pre.push(['SELECT', db]);
  const all = pre.concat(commands);

  return new Promise((resolve, reject) => {
    const opts = { host: u.hostname, port: parseInt(u.port, 10) || 6379 };
    const sock = secure ? tls.connect({ ...opts, servername: u.hostname }) : net.connect(opts);
    let buf = Buffer.alloc(0), i = 0;
    const replies = [];
    const fail = e => { sock.destroy(); reject(e); };
    sock.setTimeout(5000, () => fail(new Error('redis timeout')));
    sock.on('error', fail);
    sock.on(secure ? 'secureConnect' : 'connect', () => sock.write(all.map(encode).join('')));
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      try {
        let r;
        while (replies.length < all.length && (r = parse(buf, i))) { replies.push(r[0]); i = r[1]; }
      } catch (e) { return fail(e); }
      if (replies.length === all.length) {
        sock.end();
        const bad = replies.find(x => x instanceof Error);
        if (bad) return reject(bad);
        resolve(replies.slice(pre.length));
      }
    });
  });
}

const redis = commands => (REST_URL && REST_TOKEN ? viaRest(commands) : viaTcp(commands));

module.exports = { redis, configured };
