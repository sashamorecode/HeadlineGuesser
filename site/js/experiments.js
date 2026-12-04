'use strict';
// Game experiments: every player is randomly given one version of the game and keeps it (stored in
// localStorage), so we can compare versions on finish rate, score, shares and above all whether people
// come back. See README "Experiments".
//
// Everyone still gets the same five headlines each day. A version only changes HOW they are played:
// the order, how much of the timeline the slider shows, or the kind of question. So "No. 7" still means
// the same stories for everybody, and friends can talk about them. Score curves are kept per version,
// and a friend who opens a challenge link for the first time plays the sender's version, so
// head-to-head scores stay fair.
//
// To change the experiment:
//   - weight sets how often new players get a version (0 stops handing it out; players keep it).
//   - retired: true moves its players to a fresh random version on their next visit.
//   - Never reuse a name for a different design: the stats are keyed by it. Add zoom2 instead of editing zoom.
//   - Try one in the browser with ?v=<name> (counted as a test, left out of the comparison).
//
// Round types:
//   date    pick the day on a slider. win: the slider only shows this many years, placed at random around
//           the answer (a clue that narrows the search). Without win it spans the whole archive.
//   decade  four decade buttons.
//   before  did this run before or after the previous headline (whose date was just revealed)?
// sort: true replaces the five rounds with one: put all five in order (SORT_SECONDS).

// Live now: classic vs zoom, 50/50. stars, sort and mix are built but switched off (weight 0); give one a
// weight to start testing it. Players already on a version keep it.
const VARIANTS = {
  classic: { weight: 1, about: 'Today\'s game: 5 date guesses on the full timeline',
    rounds: ['date', 'date', 'date', 'date', 'date'] },
  zoom: { weight: 1, about: 'Narrow then wide: the slider shows 12, 25, 50, then 100 years around the answer, then everything',
    rounds: [{ t: 'date', win: 12 }, { t: 'date', win: 25 }, { t: 'date', win: 50 }, { t: 'date', win: 100 }, 'date'] },
  stars: { weight: 0, about: 'Famous names first: headlines naming well-known people come first',
    order: 'famous', rounds: ['date', 'date', 'date', 'date', 'date'] },
  sort: { weight: 0, about: 'Sort: put all five headlines in order, one minute', mode: 'Sort', sort: true },
  mix: { weight: 0, about: 'Mixed questions: decade pick, date, before/after, date, before/after', mode: 'Mix',
    rounds: ['decade', 'date', 'before', 'date', 'before'] },
};
const SORT_SECONDS = 60;

const roundsOf = v => (v.rounds || []).map(r => (typeof r === 'string' ? { t: r } : r));

// Well-known people, matched as whole words. Surnames only where they are unambiguous in headlines
// ("Lincoln" or "Ford" alone are too often a place or a car).
const FAMOUS = [
  'Trump', 'Obama', 'Biden', 'Hillary', 'Clinton', 'Kamala', 'Pelosi', 'Bernie Sanders', 'Putin', 'Zelensky', 'Xi Jinping',
  'Kim Jong', 'Netanyahu', 'Merkel', 'Macron', 'Boris Johnson', 'Thatcher', 'Churchill', 'Hitler', 'Stalin', 'Mussolini',
  'Lenin', 'Mao', 'Castro', 'Gandhi', 'Mandela', 'Gorbachev', 'Yeltsin', 'Khrushchev', 'Saddam', 'Gaddafi', 'Qaddafi',
  'Bin Laden', 'Napoleon', 'Queen Victoria', 'Queen Elizabeth', 'Princess Diana', 'Prince Harry', 'Meghan Markle',
  'Prince William', 'Prince Charles', 'King Charles', 'Pope Francis', 'Pope John Paul',
  'George Washington', 'Abraham Lincoln', 'President Lincoln', 'Roosevelt', 'Truman', 'Eisenhower', 'Kennedy', 'JFK',
  'Nixon', 'Reagan', 'Carter', 'George W. Bush', 'George Bush', 'President Bush', 'Gerald Ford', 'President Ford',
  'Lyndon Johnson', 'President Johnson', 'Woodrow Wilson', 'President Wilson', 'President Grant', 'McKinley', 'Coolidge',
  'Taft', 'Martin Luther King', 'Malcolm X', 'Rosa Parks', 'Frederick Douglass', 'Susan B. Anthony',
  'Einstein', 'Edison', 'Darwin', 'Hawking', 'Wright Brothers', 'Lindbergh', 'Amelia Earhart',
  'Neil Armstrong', 'Elon Musk', 'Musk', 'Zuckerberg', 'Bezos', 'Bill Gates', 'Steve Jobs', 'Warren Buffett',
  'Rockefeller', 'Carnegie', 'Vanderbilt', 'J.P. Morgan', 'Henry Ford', 'Oprah', 'Beyonce', 'Beyoncé',
  'Taylor Swift', 'Kanye', 'Kardashian', 'Rihanna', 'Madonna', 'Lady Gaga', 'Justin Bieber', 'Britney', 'Michael Jackson',
  'Elvis', 'Beatles', 'John Lennon', 'Bob Dylan', 'Frank Sinatra', 'Marilyn Monroe', 'Charlie Chaplin', 'Babe Ruth',
  'Muhammad Ali', 'Michael Jordan', 'LeBron', 'Tiger Woods', 'Serena Williams', 'Tom Brady', 'Messi', 'Ronaldo',
  'Pele', 'Pelé', 'Shakespeare', 'Mark Twain', 'Dickens', 'Tolstoy', 'Hemingway', 'Houdini', 'Buffalo Bill',
  'Jesse James', 'Al Capone', 'Bonnie and Clyde', 'Billy the Kid', 'Tom Hanks', 'Brad Pitt', 'Angelina Jolie',
  'Leonardo DiCaprio', 'Meryl Streep', 'Harvey Weinstein', 'Bill Cosby', 'O.J. Simpson', 'Arnold Schwarzenegger',
  'Schwarzenegger', 'Mike Pence', 'Pence', 'Giuliani', 'Ted Cruz', 'Mitt Romney', 'Romney', 'McCain', 'Sarah Palin',
  'Al Gore', 'John Kerry', 'Dick Cheney', 'Cheney', 'Ivanka', 'Melania', 'Michelle Obama', 'Jackie Kennedy',
  'Eleanor Roosevelt', 'Florence Nightingale', 'Marie Curie', 'Jack the Ripper', 'Charles Lindbergh', 'Sitting Bull',
  'Custer', 'Robert E. Lee', 'Stonewall Jackson', 'Jefferson Davis', 'John Brown', 'Garibaldi', 'Bismarck', 'Dreyfus',
  'Elizabeth II', 'Diana', 'Snowden', 'Assange', 'Greta Thunberg', 'Dalai Lama', 'Mother Teresa', 'Fidel',
];
const FAMOUS_RE = new RegExp('(^|[^A-Za-z])(' + FAMOUS.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')(?![A-Za-z])', 'g');
const famousCount = text => (String(text).match(FAMOUS_RE) || []).length;

// Small seeded random numbers, so everyone on a version sees the same windows and choices.
function seeded(seed) {
  let h = 2166136261;
  for (const c of String(seed)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return () => { h = (h + 0x6D2B79F5) >>> 0; let r = Math.imul(h ^ (h >>> 15), 1 | h); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
}

const Experiment = {
  VARIANTS, SORT_SECONDS, roundsOf, famousCount, seeded,

  // Returns { v, via } where via is random | invite | force. Kept in localStorage under hl:exp.
  assign(store, invite) {
    const live = name => VARIANTS[name] && !VARIANTS[name].retired;
    let forced = null;
    try {
      const q = new URLSearchParams(location.search);
      forced = q.get('v');
      if (q.has('v')) {
        q.delete('v');
        history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
      }
    } catch (e) { /* old browser */ }
    if (forced && VARIANTS[forced]) { const a = { v: forced, via: 'force' }; store('exp', a); return a; }
    const had = store('exp');
    if (had && live(had.v)) return had;
    let a;
    if (!had && invite && live(invite)) a = { v: invite, via: 'invite' };
    else {
      const pool = Object.entries(VARIANTS).filter(([n, v]) => live(n) && v.weight > 0);
      let r = Math.random() * pool.reduce((t, [, v]) => t + v.weight, 0);
      const pick = pool.find(([, v]) => (r -= v.weight) < 0) || pool[0] || ['classic'];
      a = { v: pick[0], via: 'random' };
    }
    store('exp', a);
    return a;
  },

  // The order this version plays the edition's headlines in. Stable: ties keep the scheduled order.
  order(v, ids, headline) {
    if (v.order !== 'famous') return ids.slice();
    return ids.map((i, k) => [i, k, famousCount(headline(i))]).sort((a, b) => (b[2] > 0) - (a[2] > 0) || a[1] - b[1]).map(x => x[0]);
  },

  // A win-year window around the answer, the same for everyone on this version and edition.
  // Returns { min, max } ISO dates inside the archive range.
  window(win, n, id, actual, range) {
    const r = seeded(`win:${n}:${id}`), span = win * 365.25 * 864e5;
    const lo = Date.parse(range.min), hi = Date.parse(range.max), t = Date.parse(actual);
    let a = t - (0.15 + 0.7 * r()) * span;
    a = Math.max(lo, Math.min(a, hi - span));
    const iso = x => new Date(x).toISOString().slice(0, 10);
    // Start the window on 1 January so the tick labels read cleanly. The answer stays inside because the
    // offset above leaves at least 15% of the window (1.8 years or more) on either side.
    const start = Math.max(lo, Date.UTC(new Date(a).getUTCFullYear(), 0, 1));
    return { min: iso(start), max: iso(Math.min(hi, start + span)) };
  },

  // Four decades to choose from, one of them right, in order.
  decades(n, id, actual, range) {
    const r = seeded(`dec:${n}:${id}`);
    const d = Math.floor(+actual.slice(0, 4) / 10) * 10;
    const first = Math.floor(+range.min.slice(0, 4) / 10) * 10, last = Math.floor(+range.max.slice(0, 4) / 10) * 10;
    const near = [];
    for (let x = d - 40; x <= d + 40; x += 10) if (x !== d && x >= first && x <= last) near.push(x);
    const picks = [d];
    while (picks.length < 4 && near.length) picks.push(near.splice(Math.floor(r() * near.length), 1)[0]);
    return picks.sort((a, b) => a - b);
  },
};

if (typeof module !== 'undefined') module.exports = Experiment;
