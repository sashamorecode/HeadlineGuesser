#!/usr/bin/env python3
"""Build data/headlines.json for Headliner from the Guardian and NYT APIs.

The game is a static site, so this script runs offline (locally or in the
GitHub Action) and writes one JSON file the page loads.

Anti-cheat: the client only sees each headline's text, source and an opaque
payload "x". The publication date, article URL and image URL live inside "x",
which the page decodes only after the player has locked in a guess
(see site/js/reveal.js). This is obfuscation, not encryption: it stops
"view source" and devtools peeking, not a determined reverse-engineer.

Usage:
    GUARDIAN_API_KEY=... NYT_API_KEY=... python3 pipeline/fetch_headlines.py

Only the Python standard library is used.
"""
from __future__ import annotations

import argparse
import base64
import calendar
import datetime as dt
import hashlib
import html
import json
import os
import random
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

# Must match REVEAL_KEY in site/js/reveal.js.
REVEAL_KEY = "headliner-v1"

GUARDIAN_URL = "https://content.guardianapis.com/search"
NYT_ARCHIVE_URL = "https://api.nytimes.com/svc/archive/v1/{year}/{month}.json"
NYT_IMAGE_BASE = "https://static01.nyt.com/"

GUARDIAN_SECTIONS = [
    "world", "uk-news", "us-news", "politics", "business", "technology",
    "science", "environment", "sport", "football", "culture", "film", "music",
    "media", "society", "education", "money", "travel",
]
NYT_SKIP_MATERIAL = {
    "paid death notice", "obituary (obit)", "letter", "correction",
    "editorial", "op-ed", "list", "schedule", "summary", "quote",
    "recipe", "question", "brief", "paid notice",
}

# Headlines that are boilerplate, or that give the date away.
SKIP_PATTERNS = re.compile(
    r"""(\b(1[89]\d\d|20\d\d)s?\b        # explicit years like 1999 or 2010s
        |^no\ title|^article\ \d|^front\ page|^index|^paid\ notice
        |corrections?\b|^letters?\b|quotation\ of\ the\ day|crossword
        |\bbriefing\b|\blive\b|as\ it\ happened|minute[- ]by[- ]minute
        |what'?s\ on\ tv|^today\ in|^\W*$|\bpodcast\b|\bquiz\b
        |^the\ week\ in|^news\ summary|^inside\b)""",
    re.IGNORECASE | re.VERBOSE,
)


# --------------------------------------------------------------------------
# Small helpers

def log(*args):
    print(*args, file=sys.stderr, flush=True)


class Fetcher:
    """GET JSON with an on-disk cache, a minimum gap between calls and retries."""

    def __init__(self, cache_dir: Path | None, min_gap: float = 1.0):
        self.cache_dir = cache_dir
        self.min_gap = min_gap
        self._last = 0.0
        self.calls = 0

    def _cache_path(self, url: str) -> Path | None:
        if not self.cache_dir:
            return None
        # Strip the api key so the cache is keyless and shareable.
        parts = urllib.parse.urlsplit(url)
        query = [(k, v) for k, v in urllib.parse.parse_qsl(parts.query)
                 if k not in ("api-key",)]
        stable = parts._replace(query=urllib.parse.urlencode(sorted(query))).geturl()
        name = hashlib.sha256(stable.encode()).hexdigest()[:24] + ".json"
        return self.cache_dir / name

    def get(self, url: str, min_gap: float | None = None) -> dict | None:
        path = self._cache_path(url)
        if path and path.exists():
            return json.loads(path.read_text())
        gap = self.min_gap if min_gap is None else min_gap
        for attempt in range(5):
            wait = self._last + gap - time.monotonic()
            if wait > 0:
                time.sleep(wait)
            self._last = time.monotonic()
            self.calls += 1
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "headliner-pipeline"})
                with urllib.request.urlopen(req, timeout=120) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                break
            except urllib.error.HTTPError as e:
                if e.code == 429 or e.code >= 500:
                    ra = e.headers.get("Retry-After") if e.headers else None
                    backoff = int(ra) if ra and ra.isdigit() else 15 * (2 ** attempt)
                    log(f"  HTTP {e.code}, retrying in {backoff}s")
                    time.sleep(backoff)
                    continue
                log(f"  HTTP {e.code} for {redact(url)}")
                return None
            except (urllib.error.URLError, TimeoutError) as e:
                log(f"  network error {e}, retrying")
                time.sleep(10 * (attempt + 1))
        else:
            return None
        if path:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(data))
        return data


def redact(url: str) -> str:
    return re.sub(r"(api-key=)[^&]+", r"\1***", url)


def clean_headline(text: str) -> str:
    text = html.unescape(re.sub(r"<[^>]+>", "", text or ""))
    text = re.sub(r"\s+", " ", text).strip()
    # Guardian titles sometimes end with " | Firstname Lastname" (opinion bylines).
    text = re.sub(r"\s+\|\s+[^|]+$", "", text)
    letters = [c for c in text if c.isalpha()]
    if letters and sum(c.isupper() for c in letters) / len(letters) > 0.45:
        # Old NYT headlines are ALL CAPS; make them readable.
        text = re.sub(r"[A-Za-z]+('[A-Za-z]+)?",
                      lambda m: m.group(0).capitalize(), text.lower())
    return text.rstrip(";,. ").strip()


def headline_ok(text: str) -> bool:
    return 20 <= len(text) <= 140 and not SKIP_PATTERNS.search(text)


def random_day(rng: random.Random, year: int, month: int) -> dt.date:
    return dt.date(year, month, rng.randint(1, calendar.monthrange(year, month)[1]))


def months_until(today: dt.date, year: int) -> list[int]:
    if year < today.year:
        return list(range(1, 13))
    # Skip the current month: the NYT archive is incomplete until it ends.
    return list(range(1, today.month))


# --------------------------------------------------------------------------
# Sources. Each returns a list of raw records:
#   {headline, date (YYYY-MM-DD), url, image, credit, source, section}

def fetch_guardian(fetcher: Fetcher, key: str, rng: random.Random, start: int,
                   end: int, days_per_year: int, per_day: int, today: dt.date) -> list[dict]:
    out = []
    for year in range(start, end + 1):
        months = months_until(today, year) or [today.month]
        days = sorted({random_day(rng, year, rng.choice(months)) for _ in range(days_per_year)})
        days = [d for d in days if d < today]
        log(f"guardian {year}: {len(days)} days")
        for day in days:
            params = {
                "api-key": key,
                "from-date": day.isoformat(),
                "to-date": day.isoformat(),
                "section": "|".join(GUARDIAN_SECTIONS),
                "type": "article",
                "page-size": 50,
                "order-by": "relevance",
                "show-fields": "headline,thumbnail",
                "use-date": "published",
            }
            data = fetcher.get(GUARDIAN_URL + "?" + urllib.parse.urlencode(params))
            results = ((data or {}).get("response") or {}).get("results") or []
            picked = []
            for r in results:
                fields = r.get("fields") or {}
                text = clean_headline(fields.get("headline") or r.get("webTitle", ""))
                if not headline_ok(text):
                    continue
                picked.append({
                    "headline": text,
                    "date": (r.get("webPublicationDate") or day.isoformat())[:10],
                    "url": r.get("webUrl", ""),
                    "image": fields.get("thumbnail", ""),
                    "credit": "The Guardian",
                    "source": "guardian",
                    "section": r.get("sectionName", ""),
                })
            rng.shuffle(picked)
            out.extend(picked[:per_day])
    return out


def nyt_image(doc: dict) -> str:
    mm = doc.get("multimedia")
    # Newer archive responses: {"default": {"url": ...}, "thumbnail": {...}}
    if isinstance(mm, dict):
        for k in ("default", "thumbnail"):
            u = (mm.get(k) or {}).get("url")
            if u:
                return u if u.startswith("http") else NYT_IMAGE_BASE + u.lstrip("/")
        return ""
    # Older responses: a list of crops with relative urls.
    best = None
    for m in mm or []:
        if m.get("type") != "image" or not m.get("url"):
            continue
        w = m.get("width") or 0
        if 300 <= w <= 1100 and (best is None or abs(w - 600) < abs((best.get("width") or 0) - 600)):
            best = m
        elif best is None:
            best = m
    if not best:
        return ""
    u = best["url"]
    return u if u.startswith("http") else NYT_IMAGE_BASE + u.lstrip("/")


def fetch_nyt(fetcher: Fetcher, key: str, rng: random.Random, start: int, end: int,
              months_per_year: int, per_month: int, today: dt.date) -> list[dict]:
    out = []
    for year in range(start, end + 1):
        months = months_until(today, year)
        if not months:
            continue
        chosen = sorted(rng.sample(months, min(months_per_year, len(months))))
        log(f"nyt {year}: months {chosen}")
        for month in chosen:
            url = NYT_ARCHIVE_URL.format(year=year, month=month) + "?" + urllib.parse.urlencode({"api-key": key})
            # Free key: 5 calls/minute, 500/day.
            data = fetcher.get(url, min_gap=12.5)
            docs = ((data or {}).get("response") or {}).get("docs") or []
            by_day: dict[str, list[dict]] = {}
            for d in docs:
                if (d.get("document_type") or "article") != "article":
                    continue
                if (d.get("type_of_material") or "").lower() in NYT_SKIP_MATERIAL:
                    continue
                h = d.get("headline") or {}
                text = clean_headline(h.get("main") or h.get("print_headline") or "")
                if not headline_ok(text):
                    continue
                date = (d.get("pub_date") or "")[:10]
                if not re.match(r"\d{4}-\d\d-\d\d$", date):
                    continue
                by_day.setdefault(date, []).append({
                    "headline": text,
                    "date": date,
                    "url": d.get("web_url", ""),
                    "image": nyt_image(d),
                    "credit": "The New York Times",
                    "source": "nyt",
                    "section": d.get("section_name") or "",
                    # Front-page stories make the best puzzles.
                    "_rank": 0 if str(d.get("print_page") or "") == "1" else 1,
                })
            # Spread picks over different days, preferring front-page stories.
            days = list(by_day)
            rng.shuffle(days)
            picked = []
            for day in days:
                cands = sorted(by_day[day], key=lambda r: (r["_rank"], rng.random()))
                picked.append(cands[0])
                if len(picked) >= per_month:
                    break
            for p in picked:
                p.pop("_rank", None)
            out.extend(picked)
    return out


def load_huffpost(path: Path, rng: random.Random, per_year: int) -> list[dict]:
    keep = {"POLITICS", "WORLD NEWS", "U.S. NEWS", "TECH", "BUSINESS", "SCIENCE",
            "ENTERTAINMENT", "SPORTS", "ENVIRONMENT", "MEDIA"}
    by_year: dict[str, list[dict]] = {}
    with open(path) as f:
        for line in f:
            try:
                d = json.loads(line)
            except ValueError:
                continue
            if d.get("category") not in keep:
                continue
            text = clean_headline(d.get("headline", ""))
            if not headline_ok(text):
                continue
            by_year.setdefault(d["date"][:4], []).append({
                "headline": text, "date": d["date"], "url": d.get("link", ""),
                "image": "", "credit": "HuffPost", "source": "huffpost",
                "section": d.get("category", "").title(),
            })
    out = []
    for year, rows in sorted(by_year.items()):
        rng.shuffle(rows)
        out.extend(rows[:per_year])
    return out


# --------------------------------------------------------------------------
# Keyless sources that widen the year range.

WIKINEWS_API = "https://en.wikinews.org/w/api.php"
AMSTORIES_URL = "https://huggingface.co/datasets/dell-research-harvard/AmericanStories/resolve/main/faro_{year}.tar.gz"
UA = "HeadlinerDataBot/1.0 (headline quiz data pipeline)"


def fetch_wikinews(fetcher: Fetcher, rng: random.Random, start: int, end: int,
                   days_per_year: int, per_day: int, today: dt.date) -> list[dict]:
    """Wikinews (CC BY 2.5), 2004 onward. Articles sit in date categories
    such as "Category:March 3, 2010", which gives a reliable publish date."""
    out = []
    for year in range(start, end + 1):
        months = months_until(today, year) or [today.month]
        days = sorted({random_day(rng, year, rng.choice(months)) for _ in range(days_per_year)})
        days = [d for d in days if d < today]
        got = 0
        for day in days:
            cat = f"Category:{calendar.month_name[day.month]} {day.day}, {day.year}"
            params = {"action": "query", "list": "categorymembers", "cmtitle": cat,
                      "cmnamespace": 0, "cmlimit": 100, "format": "json"}
            data = fetcher.get(WIKINEWS_API + "?" + urllib.parse.urlencode(params), min_gap=2.0)
            members = ((data or {}).get("query") or {}).get("categorymembers") or []
            picked = []
            for m in members:
                text = clean_headline(m.get("title", ""))
                if not headline_ok(text):
                    continue
                picked.append({
                    "headline": text, "date": day.isoformat(),
                    "url": "https://en.wikinews.org/wiki/" + urllib.parse.quote(m["title"].replace(" ", "_")),
                    "image": "", "credit": "Wikinews", "source": "wikinews", "section": "",
                })
            rng.shuffle(picked)
            out.extend(picked[:per_day])
            got += len(picked[:per_day])
        log(f"wikinews {year}: {len(days)} days, {got} headlines")
    return out


# Words that mark adverts, notices and page furniture in old newspapers.
OLD_PAPER_JUNK = re.compile(
    r"\b(wanted|sale|sales|for rent|to let|notices?|legal|advertisement|auction|goods|"
    r"groceries|cards?|boarding|estray|lost|found|proposals|dissolution|administrator|"
    r"executor|summons|cures?|cured|pills?|bitters|remedy|tonic|continued|page|column|"
    r"local|personal|brevities|briefs?|items|mention|markets?|prices?|weather|school|"
    r"church|society|wedding|married|died|deaths?|obituary|birth|poems?|poetry|story|"
    r"chapter|serial|hotel|saloon|store|terms|company|co|insurance|tickets?|office|"
    r"prospectus|agents?|cash|dollars|directory|received|offer|bargains?|stock|"
    r"cents|subscribe|subscription|edition|puzzle|recipes?|fashions?|patterns?|"
    r"meeting|club|lodge|festival|supper|party|dinner|banquet|program|editor|"
    r"correspondent|letter|from our|special to|by the|mrs|miss|mr)\b", re.I)

# Words that suggest an actual news event; used to rank candidates.
NEWS_CUES = set("""
war wars army navy troops battle fight fighting attack attacked invade invasion peace treaty
killed kill kills slain murder murdered shot shoots dead dies death toll wreck wrecked crash
fire fires burned burns blaze flood floods storm tornado hurricane earthquake explosion blast
president congress senate house governor mayor king queen emperor czar kaiser pope prince
election elected vote votes voters campaign candidate nominated nominee party republican
democrat democrats republicans bill law laws act court judge jury trial verdict convicted
strike strikers riot riots mob arrested arrest police jail prison escape lynched
gold silver bank banks panic tariff tax taxes railroad railway steamer ship ships sinks sunk
mine miners collapse plague epidemic disease cholera fever outbreak
germany german germans france french britain british england english russia russian japan
japanese china chinese spain spanish mexico mexican cuba italy italian turkey canada
nation national federal state union confederate rebels rebel slavery freedom rights
wins won lose loses lost defeat defeated victory record new first plan plans bans approves
rejects demands warns urges seeks signs ends opens closes rises falls soars drops
""".split())


FRAGMENT_ENDS = set("a an the of to for and or but in on at by with from be is are was were as that his her its their our new".split())
BLOCKLIST = set("penis negro negroes negress nigger darkey darky coon squaw chink jap japs".split())
# Frequent OCR slips in the scans.
OCR_FIXES = [(re.compile(r"\bTie\b(?= [A-Z])"), "The"), (re.compile(r"\bU\. 5\."), "U. S."),
             (re.compile(r"\bTIE\b"), "THE")]


def fix_ocr(text: str) -> str:
    for pat, rep in OCR_FIXES:
        text = pat.sub(rep, text)
    return text


def _segment(text: str) -> str:
    """Old headlines stack a banner and decks: keep the first deck that reads
    like a headline."""
    parts = re.split(r"(?<=[a-z]{3})[.!;:]\s+|(?<=[A-Z]{3})[.!;:]\s+", text)
    for p in parts:
        if len(p.split()) >= 4:
            return p.strip()
    return text


def plausible_ocr_headline(text: str, vocab: set[str]) -> bool:
    return ocr_score(text, vocab) is not None


def ocr_score(text: str, vocab: set[str]) -> float | None:
    """None if the text looks like OCR noise, an advert or page furniture;
    otherwise a score where higher means more like a news headline."""
    tokens = text.split()
    if not 4 <= len(tokens) <= 14:
        return None
    if re.search(r"[^A-Za-z0-9 ,'\-?!$%.]", text):
        return None
    if OLD_PAPER_JUNK.search(text):
        return None
    unknown = 0
    words = []
    for t in tokens:
        w = t.strip(",.?!'\"")
        if not w:
            return None
        if re.fullmatch(r"\$?\d[\d,]*%?", w):  # plain numbers are fine
            continue
        if not re.fullmatch(r"[A-Za-z]+(['\-][A-Za-z]+)*", w):
            return None  # letters mixed with digits or stray symbols
        if len(w) == 1 and w.lower() not in ("a", "i"):
            return None
        if re.search(r"[a-z][A-Z]", w):
            return None  # "CompaI", "UndGrlings"
        lw = w.lower()
        words.append(lw)
        parts = re.split(r"['\-]", lw)
        if lw not in vocab and not all(p in vocab for p in parts):
            unknown += 1
    if not words or unknown > 1 or unknown / len(words) > 0.2:
        return None
    if words[-1] in FRAGMENT_ENDS or tokens[0][:1].islower() or re.search(r"\d\W*$", text):
        return None  # cut off mid-phrase, or a dateline/address
    half = len(words) // 2
    if len(words) % 2 == 0 and words[:half] == words[half:]:
        return None
    if any(w in BLOCKLIST for w in words):
        return None
    return sum(w in NEWS_CUES for w in words) - 0.5 * unknown


def build_vocab(records: list[dict]) -> set[str]:
    vocab = set()
    for r in records:
        vocab.update(w.lower().strip("'") for w in re.findall(r"[A-Za-z']+", r["headline"]))
    extra = Path("/usr/share/dict/words")
    if extra.exists():
        vocab.update(w.strip().lower() for w in extra.read_text(errors="ignore").split())
    return vocab


def fetch_american_stories(rng: random.Random, years: list[int], per_year: int,
                           vocab: set[str], max_bytes: int, report: list[str],
                           report_path: str = "") -> list[dict]:
    """American Stories (public domain), 1774-1963: articles OCR'd from the
    Library of Congress's Chronicling America scans, with headlines split out.
    Each year is one large tar.gz on Hugging Face; we stream only the first
    max_bytes of it and sample from the pages found there."""
    import tarfile

    class Capped:
        def __init__(self, raw, cap):
            self.raw, self.left = raw, cap

        def read(self, n=-1):
            if self.left <= 0:
                return b""
            n = self.left if n is None or n < 0 else min(n, self.left)
            chunk = self.raw.read(n)
            self.left -= len(chunk)
            return chunk

    out = []
    for year in years:
        url = AMSTORIES_URL.format(year=year)
        cands: dict[str, list[dict]] = {}
        pages = 0
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=120) as resp:
                with tarfile.open(fileobj=Capped(resp, max_bytes), mode="r|gz") as tar:
                    for member in tar:
                        if not member.isfile() or not member.name.endswith(".json"):
                            continue
                        f = tar.extractfile(member)
                        if f is None:
                            continue
                        try:
                            page = json.loads(f.read())
                        except ValueError:
                            continue
                        pages += 1
                        if pages == 1 and not report_has(report, "amstories-shape"):
                            report.append("amstories-shape: " + member.name + " keys=" + ",".join(sorted(page))[:300])
                        date = amstories_date(page, member.name)
                        if not date or not date.startswith(str(year)):
                            continue
                        arts = page.get("full articles") or page.get("full_articles") or page.get("articles") or []
                        for a in arts:
                            text = clean_headline(_segment(fix_ocr(re.sub(r"\s+", " ", a.get("headline") or ""))))
                            if not headline_ok(text):
                                continue
                            score = ocr_score(text, vocab)
                            if score is None or score < 1:
                                continue
                            lccn = page.get("lccn") or {}
                            title = lccn.get("title") if isinstance(lccn, dict) else ""
                            cands.setdefault(date, []).append({
                                "headline": text, "date": date,
                                "url": amstories_link(page, date),
                                "image": "", "credit": "American Stories / Library of Congress" + (f" ({title.strip()})" if title else ""),
                                "source": "amstories", "section": "", "_score": score,
                            })
        except (OSError, tarfile.TarError, EOFError) as e:
            # A truncated stream ends with an error; keep what we read.
            if not cands:
                log(f"amstories {year}: {type(e).__name__} {e}")
        # Best-scoring headline from each day, then the best of those,
        # so picks are newsy and spread over different days.
        best = []
        for d, rows in cands.items():
            seen_txt = set()
            rows = [r for r in rows if not (r["headline"].lower() in seen_txt or seen_txt.add(r["headline"].lower()))]
            best.append(max(rows, key=lambda r: (r["_score"], rng.random())))
        best.sort(key=lambda r: (-r["_score"], rng.random()))
        picked = best[:per_year]
        for p in picked:
            p.pop("_score", None)
        line = f"amstories {year}: {pages} pages, {len(cands)} days, picked {len(picked)}"
        log(line)
        report.append(line + (" | " + " | ".join(p["headline"] for p in picked[:6]) if picked else ""))
        if report_path:
            Path(report_path).write_text("\n".join(report) + "\n")
        out.extend(picked)
    return out


def report_has(report: list[str], prefix: str) -> bool:
    return any(r.startswith(prefix) for r in report)


def amstories_date(page: dict, name: str) -> str:
    for k in ("date",):
        v = page.get(k)
        if isinstance(v, str) and re.match(r"\d{4}-\d\d-\d\d", v):
            return v[:10]
    ed = page.get("edition") or {}
    if isinstance(ed, dict):
        v = ed.get("date") or ""
        if re.match(r"\d{4}-\d\d-\d\d", v):
            return v[:10]
    m = re.search(r"(1[6-9]\d\d)-?(\d\d)-?(\d\d)", name)
    if m:
        try:
            return dt.date(int(m[1]), int(m[2]), int(m[3])).isoformat()
        except ValueError:
            return ""
    return ""


def amstories_link(page: dict, date: str) -> str:
    lccn = page.get("lccn") or {}
    code = lccn.get("lccn") if isinstance(lccn, dict) else ""
    ed = page.get("edition") or {}
    num = ed.get("edition") if isinstance(ed, dict) else None
    seq = page.get("page_number")
    if code:
        u = f"https://chroniclingamerica.loc.gov/lccn/{code}/{date}/ed-{num or 1}/"
        return u + (f"seq-{seq}/" if seq else "")
    return "https://chroniclingamerica.loc.gov/"


# --------------------------------------------------------------------------
# Wikipedia year pages ("1975", "2024"): dated lists of notable events.
# CC BY-SA 4.0. Good for years no headline dataset covers.

WIKIPEDIA_API = "https://en.wikipedia.org/w/api.php"
MONTHS = {m: i for i, m in enumerate(calendar.month_name) if m}


def wikitext_to_text(t: str) -> str:
    t = re.sub(r"<ref[^>]*/>|<ref[^>]*>.*?</ref>", "", t, flags=re.S)
    t = re.sub(r"<!--.*?-->", "", t, flags=re.S)
    for _ in range(3):
        t = re.sub(r"\{\{[^{}]*\}\}", "", t)
    t = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", t)
    t = re.sub(r"\[https?://\S+ ([^\]]*)\]", r"\1", t)
    t = re.sub(r"'{2,}", "", t)
    t = re.sub(r"<[^>]+>", "", t)
    return re.sub(r"\s+", " ", html.unescape(t)).strip()


def event_to_headline(text: str) -> str:
    """Turn "Topic: Something happens, killing 12; more detail." into a
    headline-length line."""
    text = re.sub(r"^\d{1,2}\s*[–-]\s+", "", text.strip(" ."))  # "15 – ..." left over from date ranges
    m = re.match(r"^([^:]{3,60}):\s+(.{25,})$", text)
    if m:
        text = m.group(2)
    for _ in range(2):
        text = re.sub(r"\s*\([^()]*\)", "", text)  # drop parentheticals
    text = re.split(r";\s|(?<=[a-z]{3})\.\s(?=[A-Z])", text)[0].strip(" .")
    if len(text) > 140:
        cut = text[:140].rsplit(", ", 1)[0] if ", " in text[:140] else ""
        text = cut if len(cut) >= 40 else ""
    # Anything left unbalanced means the cut landed mid-quote or mid-aside.
    if text.count("(") != text.count(")") or text.count('"') % 2 or text.count("“") != text.count("”"):
        return ""
    text = text.strip(" ,:")
    return text[:1].upper() + text[1:]


def parse_year_page(wikitext: str, year: int) -> list[tuple[str, str]]:
    """Returns (YYYY-MM-DD, event text) pairs from a year article's Events section."""
    m = re.search(r"==\s*Events\s*==(.*?)(\n==[^=]|\Z)", wikitext, re.S)
    body = m.group(1) if m else wikitext
    out, month, current_day = [], None, None
    date_re = re.compile(r"^\*+\s*\[?\[?(%s) (\d{1,2})\]?\]?\s*(?:[–—-]|&ndash;)\s*(.*)$" % "|".join(MONTHS))
    bare_day = re.compile(r"^\*\s*\[?\[?(%s) (\d{1,2})\]?\]?\s*$" % "|".join(MONTHS))
    for line in body.splitlines():
        line = line.strip()
        h = re.match(r"^=+\s*(%s)\s*=+$" % "|".join(MONTHS), line)
        if h:
            month = MONTHS[h.group(1)]
            continue
        d = date_re.match(line)
        if d:
            current_day = (MONTHS[d.group(1)], int(d.group(2)))
            if d.group(3).strip():
                out.append((current_day, d.group(3)))
            continue
        b = bare_day.match(line)
        if b:
            current_day = (MONTHS[b.group(1)], int(b.group(2)))
            continue
        if line.startswith("**") and current_day:
            out.append((current_day, line.lstrip("* ")))
        elif line.startswith("*") and not line.startswith("**"):
            current_day = None
    res = []
    for (mo, dy), raw in out:
        try:
            date = dt.date(year, mo, dy).isoformat()
        except ValueError:
            continue
        res.append((date, wikitext_to_text(raw)))
    return res


def fetch_wikipedia_years(fetcher: Fetcher, rng: random.Random, years: list[int],
                          per_year: int, today: dt.date, report: list[str]) -> list[dict]:
    out = []
    for year in years:
        params = {"action": "parse", "page": str(year), "prop": "wikitext",
                  "format": "json", "formatversion": 2, "redirects": 1}
        data = fetcher.get(WIKIPEDIA_API + "?" + urllib.parse.urlencode(params), min_gap=1.5)
        wt = ((data or {}).get("parse") or {}).get("wikitext") or ""
        events = parse_year_page(wt, year)
        cands = []
        for date, text in events:
            if date >= today.isoformat():
                continue
            hl = clean_headline(event_to_headline(text))
            if not hl or not headline_ok(hl):
                continue
            cands.append({"headline": hl, "date": date,
                          "url": f"https://en.wikipedia.org/wiki/{year}#Events",
                          "image": "", "credit": "Wikipedia", "source": "wikipedia", "section": ""})
        rng.shuffle(cands)
        out.extend(cands[:per_year])
        line = f"wikipedia {year}: {len(events)} events, {len(cands)} usable, picked {min(per_year, len(cands))}"
        log(line)
        report.append(line + (" | " + " | ".join(c["headline"] for c in cands[:4]) if cands else ""))
    return out


# --------------------------------------------------------------------------
# GDELT DOC 2.0 API: titles of news articles worldwide, 2017 onward. Free,
# no key; cite "GDELT Project". We restrict it to a few wire and public
# broadcasters for clean, factual headlines.

GDELT_API = "https://api.gdeltproject.org/api/v2/doc/doc"
GDELT_DOMAINS = ["apnews.com", "npr.org", "bbc.co.uk", "bbc.com", "theguardian.com", "reuters.com", "cbsnews.com", "abcnews.go.com"]
TITLE_TAILS = re.compile(r"\s+[-|–]\s+(AP News|NPR|BBC News|BBC|The Guardian|Reuters|CBS News|ABC News)\s*$", re.I)


def fetch_gdelt(fetcher: Fetcher, rng: random.Random, start: int, end: int, days_per_year: int,
                per_day: int, today: dt.date, report: list[str]) -> list[dict]:
    out = []
    q = "(" + " OR ".join(f"domainis:{d}" for d in GDELT_DOMAINS) + ") sourcelang:english"
    for year in range(start, end + 1):
        months = months_until(today, year) or [today.month]
        days = sorted({random_day(rng, year, rng.choice(months)) for _ in range(days_per_year)})
        days = [d for d in days if d < today - dt.timedelta(days=2)]
        got = 0
        for day in days:
            ymd = day.strftime("%Y%m%d")
            params = {"query": q, "mode": "artlist", "format": "json", "maxrecords": 75,
                      "sort": "hybridrel", "startdatetime": ymd + "000000", "enddatetime": ymd + "235959"}
            data = fetcher.get(GDELT_API + "?" + urllib.parse.urlencode(params), min_gap=6.0)
            arts = (data or {}).get("articles") or []
            picked = []
            for a in arts:
                title = TITLE_TAILS.sub("", html.unescape(a.get("title") or ""))
                text = clean_headline(title)
                seen = a.get("seendate") or ""
                if not headline_ok(text) or not re.match(r"\d{8}T", seen):
                    continue
                if (a.get("language") or "English") != "English":
                    continue
                picked.append({"headline": text, "date": f"{seen[:4]}-{seen[4:6]}-{seen[6:8]}",
                               "url": a.get("url", ""), "image": a.get("socialimage", ""),
                               "credit": a.get("domain") or "GDELT", "source": "gdelt", "section": ""})
            rng.shuffle(picked)
            out.extend(picked[:per_day])
            got += len(picked[:per_day])
        line = f"gdelt {year}: {len(days)} days, {got} headlines"
        log(line)
        report.append(line + (" | " + " | ".join(p["headline"] for p in out[-3:]) if got else ""))
    return out


# --------------------------------------------------------------------------
# The current site file (v1 format from scripts/build_data.py). Its headlines
# are kept, and puzzles already published are kept exactly as they were.

V1_LAUNCH = dt.date(2026, 11, 30)
V1_LINK_PREFIX = "https://www.huffpost.com/entry/"


def _fnv1a(data: bytes) -> int:
    h = 2166136261
    for b in data:
        h ^= b
        h = (h * 16777619) & 0xFFFFFFFF
    return h


def v1_decode(headline: str, secret: str) -> str:
    state = _fnv1a(headline.encode("utf-8"))
    out = bytearray()
    for b in base64.b64decode(secret):
        state = (state * 1664525 + 1013904223) & 0xFFFFFFFF
        out.append(b ^ (state >> 24))
    return out.decode("utf-8")


def convert_v1(raw: dict, keep_until: dt.date) -> tuple[list[dict], dict]:
    """Returns (records, previous) where previous holds the v1 puzzles for
    every day up to keep_until, re-keyed by v2 ids."""
    records = []
    for headline, secret in raw["h"]:
        date, link = v1_decode(headline, secret).split("|", 1)
        records.append({
            "headline": headline, "date": date,
            "url": link if link.startswith("http") else V1_LINK_PREFIX + link,
            "image": "", "credit": "HuffPost", "source": "huffpost", "section": "",
        })
    items, daily = {}, {}
    n_days = (keep_until - V1_LAUNCH).days + 1
    for n in range(max(0, n_days)):
        picks = raw["daily"][n % len(raw["daily"])]
        ids = []
        for i in picks:
            rec = records[i]
            iid = item_id(rec)
            items[iid] = {"id": iid, "headline": rec["headline"], "source": rec["source"],
                          "x": seal(iid, {"d": rec["date"], "u": rec["url"], "i": "",
                                          "c": rec["credit"], "s": ""})}
            ids.append(iid)
        daily[(V1_LAUNCH + dt.timedelta(days=n)).isoformat()] = ids
    return records, {"items": list(items.values()), "daily": daily}



# --------------------------------------------------------------------------
# Hand-picked famous events (pipeline/curated/famous_events.tsv). The scraped
# sources before 1964 are mostly OCR'd local news nobody can place, so these
# give old eras headlines people have actually heard of.

CURATED_FILE = Path(__file__).parent / "curated" / "famous_events.tsv"


def load_curated(path: Path, today: dt.date) -> list[dict]:
    out = []
    if not path.exists():
        return out
    for line in path.read_text().splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        date, headline, article = line.split("\t")
        if date >= today.isoformat():
            continue
        out.append({"headline": headline, "date": date,
                    "url": "https://en.wikipedia.org/wiki/" + urllib.parse.quote(article.replace(" ", "_")),
                    "image": "", "credit": "Wikipedia", "source": "editors", "section": ""})
    return out


# --------------------------------------------------------------------------
# Difficulty grades (pipeline/grades.json).
#
# Every headline was graded by a model against the rubric stored in that file:
#   fame 1-5  how many ordinary adults would recognise the story
#   clue 1-5  how close the headline alone lets you get to the year
#   topic     politics, war, disaster, ...
#   ok 0/1    0 = garbled, a fragment, a listing, an opinion piece, ...
# ease = (2 * fame + clue) / 3, so 5 is the easiest. Items are keyed by id,
# with no dates (the repo is public). The daily schedule prefers easy items.

GRADES_FILE = Path(__file__).with_name("grades.json")
MIN_EASE = 3.0      # below this an item is dropped from the game file
EASY, MEDIUM = 4.0, 3.34
YEAR_RE = re.compile(r"\b(1[89]\d\d|20[0-4]\d)\b")


def ease_of(g: dict) -> float:
    return round((2 * g["fame"] + g["clue"]) / 3, 2)


def level_of(ease: float) -> int:
    """1 = easy, 2 = medium, 3 = hard (shown to no one, handy for experiments)."""
    return 1 if ease >= EASY else 2 if ease >= MEDIUM else 3


def load_grades(path: Path) -> dict:
    if not path.exists():
        return {}
    return json.loads(path.read_text()).get("items", {})


def gives_year_away(headline: str, date: str) -> bool:
    """True when the headline prints a year within 2 of the answer."""
    y = int(date[:4])
    return any(abs(int(m) - y) <= 2 for m in YEAR_RE.findall(headline))


def playable(g: dict | None, headline: str, date: str) -> bool:
    return bool(g) and g.get("ok") == 1 and ease_of(g) >= MIN_EASE and not gives_year_away(headline, date)


# Words that say nothing about which story a headline is about. Everything
# else (names, places, events) counts when checking two headlines for overlap.
GENERIC = set("""
with after says from that about first house over will court people have against what more could this
should calls would into during time world won't their still just call vote they claims years before
back like million americans announces than know release year want most week plan take speech city
don't support think even stop it's takes held because other video make been following makes last
here's right under being when didn't while released show said can't need help news warns lawmakers
political comments wants doesn't he's report former president united states national state new says
morning email tuesday's monday's wednesday's thursday's friday's huffpollster government general
secretary minister prime leader party elected becomes begins killing killed launches wins second
officials office department chief deal response between some union military security american
women family country administration rally fire death order history rights office times
""".split())


def story_tokens(headline: str) -> frozenset[str]:
    words = {w.lower().strip("'’").removesuffix("'s").removesuffix("’s")
             for w in re.findall(r"[A-Za-z][A-Za-z'’.]{2,}", headline)}
    return frozenset(w for w in words if len(w) >= 4 and w not in GENERIC)


# --------------------------------------------------------------------------
# Output

def item_id(rec: dict) -> str:
    return hashlib.sha256((rec["source"] + "|" + rec["url"] + "|" + rec["headline"]).encode()).hexdigest()[:12]


def keystream(item: str, n: int) -> bytes:
    out = b""
    counter = 0
    while len(out) < n:
        out += hashlib.sha256(f"{REVEAL_KEY}:{item}:{counter}".encode()).digest()
        counter += 1
    return out[:n]


def seal(item: str, payload: dict) -> str:
    raw = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode()
    return base64.b64encode(bytes(a ^ b for a, b in zip(raw, keystream(item, len(raw))))).decode()


def unseal(item: str, blob: str) -> dict:
    raw = base64.b64decode(blob)
    return json.loads(bytes(a ^ b for a, b in zip(raw, keystream(item, len(raw)))))


def build_output(records: list[dict], rng: random.Random, today: dt.date,
                 previous: dict | None = None, days_ahead: int = 120,
                 grades: dict | None = None, keep_until: dt.date | None = None) -> dict:
    """Assemble the client JSON.

    previous: the last headlines.json. All its headlines are carried over (the
    pool only grows), and its puzzles up to tomorrow are kept exactly, so a
    refresh never changes a day anyone, in any time zone, may have played.
    Later days are rescheduled so new headlines show up straight away.

    grades: pipeline/grades.json items. When given, headlines graded
    unplayable are left out of the file (unless a kept day uses them), each
    graded item gets "lvl" (1 easy, 2 medium, 3 hard), and the schedule
    prefers easy, well-known headlines.
    """
    previous = previous or {}
    seen_ids, seen_text = set(), set()
    items = []
    keep_until = (keep_until or today + dt.timedelta(days=1)).isoformat()
    old_daily = {d: ids for d, ids in (previous.get("daily") or {}).items() if d <= keep_until}
    for it in previous.get("items") or []:
        if it["id"] not in seen_ids:
            items.append(it)
            seen_ids.add(it["id"])
            seen_text.add(re.sub(r"\W+", "", it["headline"].lower()))
    for rec in records:
        norm = re.sub(r"\W+", "", rec["headline"].lower())
        iid = item_id(rec)
        if iid in seen_ids or norm in seen_text:
            continue
        seen_ids.add(iid)
        seen_text.add(norm)
        items.append({
            "id": iid,
            "headline": rec["headline"],
            "source": rec["source"],
            "x": seal(iid, {
                "d": rec["date"], "u": rec["url"], "i": rec["image"],
                "c": rec["credit"], "s": rec["section"],
            }),
        })
    if grades:
        kept = {i for ids in old_daily.values() for i in ids}
        curated = []
        for it in items:
            g = grades.get(it["id"])
            if g and g.get("fix"):
                it["headline"] = g["fix"]
            date = unseal(it["id"], it["x"])["d"]
            if g is None or playable(g, it["headline"], date) or it["id"] in kept:
                if g:
                    it["lvl"] = level_of(ease_of(g))
                curated.append(it)
        items = curated
    # Shuffle so the file's order says nothing about dates.
    rng.shuffle(items)
    dates = [unseal(it["id"], it["x"])["d"] for it in items]
    if grades:
        daily = extend_daily_graded(items, dates, old_daily, today, days_ahead, grades)
    else:
        daily = extend_daily(items, dates, old_daily, today, days_ahead)
    return {
        "version": 1,
        "generated": today.isoformat(),
        "range": {"min": min(dates), "max": max(dates)} if dates else None,
        "attribution": {k: v for k, v in {
            "guardian": "Headlines from the Guardian Open Platform, powered by theguardian.com",
            "nyt": "Data provided by The New York Times",
            "huffpost": "HuffPost News Category Dataset (R. Misra, 2022)",
            "wikinews": "Wikinews, CC BY 2.5",
            "amstories": "American Stories dataset (Dell et al., 2023), from Library of Congress Chronicling America scans",
            "wikipedia": "Wikipedia year articles, CC BY-SA 4.0",
            "gdelt": "Headlines via the GDELT Project",
            "editors": "Famous events picked by the Headliner editors, details from Wikipedia (CC BY-SA 4.0)",
        }.items() if any(it["source"] == k for it in items)},
        "count": len(items),
        "items": items,
        "daily": daily,
    }


ERAS = [(0, 1899), (1900, 1945), (1946, 1999), (2000, 2014), (2015, 9999)]


def extend_daily(items: list[dict], dates: list[str], old_daily: dict, today: dt.date,
                 days_ahead: int, per_day: int = 5) -> dict:
    """Append puzzle days up to today + days_ahead. Existing days never change.

    Each day takes one headline from each era in ERAS where possible (so a
    round always spans old and recent news), all from different years.
    """
    daily = dict(sorted(old_daily.items()))
    used = {i for ids in daily.values() for i in ids}
    by_era: list[dict[str, list[str]]] = [{} for _ in ERAS]
    for it, d in zip(items, dates):
        if it["id"] in used:
            continue
        y = int(d[:4])
        for k, (lo, hi) in enumerate(ERAS):
            if lo <= y <= hi:
                by_era[k].setdefault(d[:4], []).append(it["id"])
    start = today
    if daily:
        start = max(start, dt.date.fromisoformat(max(daily)) + dt.timedelta(days=1))
    day = start
    while day <= today + dt.timedelta(days=days_ahead):
        rng = random.Random(f"daily:{day.isoformat()}")
        picks, years = [], set()

        def take(era: dict[str, list[str]]) -> bool:
            ys = [y for y, ids in era.items() if ids and y not in years]
            if not ys:
                return False
            y = rng.choice(sorted(ys))
            picks.append(era[y].pop(rng.randrange(len(era[y]))))
            years.add(y)
            return True

        for era in by_era:
            take(era)
        # Fill gaps (an era with nothing left) from the biggest remaining eras.
        while len(picks) < per_day:
            sizes = sorted(range(len(by_era)), key=lambda k: -sum(map(len, by_era[k].values())))
            if not any(take(by_era[k]) for k in sizes):
                break
        if len(picks) < per_day:
            log(f"Ran out of unused headlines at {day}")
            break
        picks = picks[:per_day]
        rng.shuffle(picks)
        daily[day.isoformat()] = picks
        day += dt.timedelta(days=1)
    return daily


def extend_daily_graded(items: list[dict], dates: list[str], old_daily: dict, today: dt.date,
                        days_ahead: int, grades: dict, per_day: int = 5) -> dict:
    """Like extend_daily, but picks by difficulty grade.

    Each day gets 3 easy headlines and 2 medium ones (falling back to easy,
    then hard, then ungraded when a tier runs dry), from 5 different years at
    least 3 years apart, spread across eras, with no two about the same
    story or person, no topic more than twice, and no story repeated within
    3 weeks. The easiest headline goes first so every round opens with a win.
    """
    daily = dict(sorted(old_daily.items()))
    used = {i for ids in daily.values() for i in ids}
    pool = []
    for it, d in zip(items, dates):
        if it["id"] in used:
            continue
        g = grades.get(it["id"])
        y = int(d[:4])
        era = next(k for k, (lo, hi) in enumerate(ERAS) if lo <= y <= hi)
        if g is None:
            tier, ease, topic = 3, 2.5, "other"
        elif playable(g, it["headline"], d):
            ease, topic = ease_of(g), g.get("topic", "other")
            tier = 0 if ease >= EASY else 1 if ease >= MEDIUM else 2
        else:
            continue
        pool.append({"id": it["id"], "year": y, "era": era, "tier": tier, "ease": ease,
                     "topic": topic, "tok": story_tokens(it["headline"])})
    pool.sort(key=lambda p: p["id"])  # deterministic, independent of file order
    # Eras with few easy headlines (the 1800s) shouldn't run dry in a month,
    # and the huge 2015+ pool shouldn't fill every day: weight by sqrt(size).
    size = [sum(1 for p in pool if p["era"] == k and p["tier"] <= 1) or 1 for k in range(len(ERAS))]
    era_w = [s ** 0.5 / s for s in size]
    recent: list[tuple[dt.date, frozenset[str]]] = []

    start = today
    if daily:
        start = max(start, dt.date.fromisoformat(max(daily)) + dt.timedelta(days=1))
    day = start
    while day <= today + dt.timedelta(days=days_ahead):
        rng = random.Random(f"daily:{day.isoformat()}")
        recent = [(d, t) for d, t in recent if (day - d).days <= 21]
        picks: list[dict] = []

        def fits(p: dict, strict: int) -> bool:
            if any(abs(p["year"] - q["year"]) < (3 if strict >= 1 else 1) for q in picks):
                return False
            if any(p["tok"] & q["tok"] for q in picks):
                return False
            if strict >= 2 and sum(q["topic"] == p["topic"] for q in picks) >= 2:
                return False
            if strict >= 2 and any(len(p["tok"] & t) >= 2 for _, t in recent):
                return False
            return True

        for want in (0, 0, 0, 1, 1):
            choice = None
            for strict in (2, 1, 0):
                for tier in [want] + [t for t in (0, 1, 2, 3) if t != want]:
                    cands = [p for p in pool if p["tier"] == tier and fits(p, strict)]
                    if cands:
                        eras_today = [q["era"] for q in picks]
                        weights = [era_w[p["era"]] * (0.15 ** eras_today.count(p["era"])) * p["ease"] ** 2
                                   for p in cands]
                        choice = rng.choices(cands, weights)[0]
                        break
                if choice:
                    break
            if not choice:
                break
            picks.append(choice)
            pool.remove(choice)
        if len(picks) < per_day:
            log(f"Ran out of unused headlines at {day}")
            break
        picks.sort(key=lambda p: -p["ease"])
        rest = picks[1:]
        rng.shuffle(rest)
        daily[day.isoformat()] = [p["id"] for p in [picks[0]] + rest]
        recent += [(day, p["tok"]) for p in picks]
        day += dt.timedelta(days=1)
    return daily


def main(argv=None) -> int:
    this_year = dt.date.today().year
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default="site/data/headlines.json")
    ap.add_argument("--days-ahead", type=int, default=120,
                    help="schedule daily puzzles this many days past today")
    ap.add_argument("--cache", default=".cache/api", help="raw API response cache (keyless); '' disables")
    ap.add_argument("--sources", default="huffpost,wikinews,amstories,wikipedia,editors",
                    help="also: gdelt (often rate-limited), guardian,nyt (need GUARDIAN_API_KEY / NYT_API_KEY)")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--guardian-from", type=int, default=1999)
    ap.add_argument("--guardian-days-per-year", type=int, default=12)
    ap.add_argument("--guardian-per-day", type=int, default=6)
    ap.add_argument("--nyt-from", type=int, default=1851)
    ap.add_argument("--nyt-months-per-year", type=int, default=2,
                    help="each month is one API call; free key allows 500 calls/day")
    ap.add_argument("--nyt-per-month", type=int, default=20)
    ap.add_argument("--huffpost-file", default="News_Category_Dataset_v3.json")
    ap.add_argument("--huffpost-per-year", type=int, default=700)
    ap.add_argument("--wikinews-from", type=int, default=2004)
    ap.add_argument("--wikinews-to", type=int, default=2011,
                    help="Wikinews thins out after ~2011, and HuffPost covers 2012-2022")
    ap.add_argument("--wikinews-days-per-year", type=int, default=30)
    ap.add_argument("--wikinews-per-day", type=int, default=8)
    ap.add_argument("--amstories-from", type=int, default=1840)
    ap.add_argument("--amstories-to", type=int, default=1963)
    ap.add_argument("--amstories-per-year", type=int, default=30)
    ap.add_argument("--amstories-mb", type=int, default=40,
                    help="MB of each year's archive to stream")
    ap.add_argument("--wikipedia-from", type=int, default=1964)
    ap.add_argument("--wikipedia-gap-to", type=int, default=2003)
    ap.add_argument("--wikipedia-recent-from", type=int, default=2023)
    ap.add_argument("--wikipedia-per-year", type=int, default=80)
    ap.add_argument("--gdelt-from", type=int, default=2023)
    ap.add_argument("--gdelt-days-per-year", type=int, default=30)
    ap.add_argument("--gdelt-per-day", type=int, default=5)
    ap.add_argument("--report", default="", help="write a short build report here")
    ap.add_argument("--grades", default=str(GRADES_FILE),
                    help="difficulty grades; '' turns grading off (every headline playable, era-only schedule)")
    ap.add_argument("--reschedule", action="store_true",
                    help="fetch nothing: re-apply grades and reschedule days after --keep-until")
    ap.add_argument("--keep-until", default="",
                    help="YYYY-MM-DD: puzzles up to this day never change (default: tomorrow)")
    ap.add_argument("--ungraded", default="",
                    help="write headlines that have no grade yet to this TSV (id, headline) for the next grading round")
    ap.add_argument("--to", type=int, default=this_year)
    args = ap.parse_args(argv)

    today = dt.date.today()
    sources = {s.strip() for s in args.sources.split(",") if s.strip()}
    if args.reschedule:
        sources = {"editors"} & sources
    grades = load_grades(Path(args.grades)) if args.grades else {}
    keep_until = dt.date.fromisoformat(args.keep_until) if args.keep_until else None
    fetcher = Fetcher(Path(args.cache) if args.cache else None)
    records: list[dict] = []

    if "guardian" in sources:
        key = os.environ.get("GUARDIAN_API_KEY")
        if not key:
            log("GUARDIAN_API_KEY not set, skipping Guardian")
        else:
            records += fetch_guardian(fetcher, key, random.Random(args.seed), args.guardian_from,
                                      args.to, args.guardian_days_per_year, args.guardian_per_day, today)
    if "nyt" in sources:
        key = os.environ.get("NYT_API_KEY")
        if not key:
            log("NYT_API_KEY not set, skipping NYT")
        else:
            records += fetch_nyt(fetcher, key, random.Random(args.seed + 1), args.nyt_from,
                                 args.to, args.nyt_months_per_year, args.nyt_per_month, today)
    if "editors" in sources:
        records += load_curated(CURATED_FILE, today)
    if "huffpost" in sources and Path(args.huffpost_file).exists():
        records += load_huffpost(Path(args.huffpost_file), random.Random(args.seed + 2), args.huffpost_per_year)

    # The live file: keep its headlines and every puzzle already out.
    previous = None
    if Path(args.out).exists():
        previous = json.loads(Path(args.out).read_text())
        if "h" in previous:  # v1 from scripts/build_data.py
            v1_records, previous = convert_v1(previous, today + dt.timedelta(days=1))
            records += v1_records
            log(f"Converted v1 file: {len(v1_records)} headlines, kept {len(previous['daily'])} published days")

    report: list[str] = []
    if "amstories" in sources:
        vocab = build_vocab(records)
        years = list(range(args.amstories_from, args.amstories_to + 1))
        records += fetch_american_stories(random.Random(args.seed + 5), years, args.amstories_per_year,
                                          vocab, args.amstories_mb * 1024 * 1024, report, args.report)
    if "wikinews" in sources:
        records += fetch_wikinews(fetcher, random.Random(args.seed + 4), args.wikinews_from, args.wikinews_to,
                                  args.wikinews_days_per_year, args.wikinews_per_day, today)
    if "wikipedia" in sources:
        years = list(range(args.wikipedia_from, args.wikipedia_gap_to + 1)) + \
            list(range(args.wikipedia_recent_from, today.year + 1))
        records += fetch_wikipedia_years(fetcher, random.Random(args.seed + 6), years,
                                         args.wikipedia_per_year, today, report)
    if "gdelt" in sources:
        records += fetch_gdelt(fetcher, random.Random(args.seed + 7), args.gdelt_from, today.year,
                               args.gdelt_days_per_year, args.gdelt_per_day, today, report)
    if args.report and report:
        Path(args.report).write_text("\n".join(report) + "\n")

    if not records and not (previous or {}).get("items"):
        log("No headlines collected; not writing output.")
        return 1

    out = build_output(records, random.Random(args.seed + 3), today, previous, args.days_ahead,
                       grades=grades or None, keep_until=keep_until)
    if args.ungraded:
        rows = [f"{it['id']}\t{it['headline']}" for it in out["items"] if it["id"] not in grades]
        Path(args.ungraded).write_text("\n".join(rows) + ("\n" if rows else ""))
        log(f"{len(rows)} headlines have no grade yet; listed in {args.ungraded}")
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    counts: dict[str, int] = {}
    for it in out["items"]:
        counts[it["source"]] = counts.get(it["source"], 0) + 1
    by_decade: dict[str, int] = {}
    for it in out["items"]:
        dec = unseal(it["id"], it["x"])["d"][:3] + "0s"
        by_decade[dec] = by_decade.get(dec, 0) + 1
    summary = f"Wrote {out['count']} headlines to {args.out} {counts} using {fetcher.calls} API calls"
    log(summary)
    if args.report:
        lines = [summary, "range: " + json.dumps(out["range"]), "by decade: " + json.dumps(dict(sorted(by_decade.items())))]
        Path(args.report).write_text("\n".join(lines + report) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
