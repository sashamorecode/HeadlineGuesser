// Decodes a headline's hidden answer from data/headlines.json.
// Call only after the player has locked in their guess.
//
//   const data = await (await fetch("data/headlines.json")).json();
//   const item = data.items[0];          // { id, headline, source, x }
//   const ans = await revealHeadline(item);
//   // ans = { date: "1969-07-21", url, image, credit, section }
//
// Mirrors seal() in pipeline/fetch_headlines.py. This is obfuscation so the
// answer isn't readable in devtools at a glance, not real secrecy.
const REVEAL_KEY = "headliner-v1";

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return new Uint8Array(buf);
}

async function revealHeadline(item) {
  const raw = Uint8Array.from(atob(item.x), (c) => c.charCodeAt(0));
  const out = new Uint8Array(raw.length);
  for (let block = 0; block * 32 < raw.length; block++) {
    const ks = await sha256(`${REVEAL_KEY}:${item.id}:${block}`);
    for (let i = 0; i < 32 && block * 32 + i < raw.length; i++) {
      out[block * 32 + i] = raw[block * 32 + i] ^ ks[i];
    }
  }
  const p = JSON.parse(new TextDecoder().decode(out));
  return { date: p.d, url: p.u, image: p.i, credit: p.c, section: p.s };
}

if (typeof module !== "undefined") module.exports = { revealHeadline };
if (typeof window !== "undefined") window.revealHeadline = revealHeadline;
