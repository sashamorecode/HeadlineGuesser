#!/usr/bin/env python3
"""Build site/data/headlines.json from the Kaggle News Category Dataset.

Download News_Category_Dataset_v3.json from
https://www.kaggle.com/datasets/rmisra/news-category-dataset and run:

    python3 scripts/build_data.py path/to/News_Category_Dataset_v3.json

Anti-cheat: the publish date and the article link are never stored in plain
text. HuffPost link ids embed a Unix timestamp, so the link is hidden too.
Records are shuffled so that their position in the file says nothing about
when they ran. The game decodes a record only to check an answer or to reveal
it after the round.

Daily puzzles are precomputed here so that everyone gets the same puzzle on
the same day. Rebuilding with the same input and SEED gives the same file.
"""
import base64
import json
import random
import sys

CATEGORIES = {"POLITICS", "QUEER VOICES", "BLACK VOICES", "TECH", "BUSINESS"}
MIN_LENGTH = 80
SEED = 20261130
DAILY_SIZE = 5
DAILY_COUNT = 1500  # about four years of puzzles
LINK_PREFIX = "https://www.huffpost.com/entry/"


def fnv1a(data: bytes) -> int:
    h = 2166136261
    for b in data:
        h ^= b
        h = (h * 16777619) & 0xFFFFFFFF
    return h


def encode(headline: str, secret: str) -> str:
    """XOR secret with a keystream seeded by the headline. Mirrored in site/app.js."""
    state = fnv1a(headline.encode("utf-8"))
    out = bytearray()
    for b in secret.encode("utf-8"):
        state = (state * 1664525 + 1013904223) & 0xFFFFFFFF
        out.append(b ^ (state >> 24))
    return base64.b64encode(bytes(out)).decode("ascii")


def main(path: str, out_path: str = "site/data/headlines.json") -> None:
    rows, seen = [], set()
    with open(path, encoding="utf-8") as f:
        for line in f:
            try:
                d = json.loads(line)
            except ValueError:
                continue
            h = d["headline"].strip()
            if d["category"] not in CATEGORIES or len(h) <= MIN_LENGTH or h in seen:
                continue
            seen.add(h)
            link = d["link"]
            if link.startswith(LINK_PREFIX):
                link = link[len(LINK_PREFIX):]
            rows.append((h, d["date"], link))

    rng = random.Random(SEED)
    rng.shuffle(rows)

    by_year = {}
    for i, (_, date, _) in enumerate(rows):
        by_year.setdefault(date[:4], []).append(i)
    years = sorted(by_year)

    daily, used = [], set()
    for _ in range(DAILY_COUNT):
        picked = []
        for y in rng.sample(years, DAILY_SIZE):  # one headline per year keeps it fair
            pool = [i for i in by_year[y] if i not in used] or by_year[y]
            i = rng.choice(pool)
            used.add(i)
            picked.append(i)
        rng.shuffle(picked)  # display order, never chronological
        daily.append(picked)

    data = {
        "v": 1,
        "h": [[h, encode(h, f"{date}|{link}")] for h, date, link in rows],
        "daily": daily,
    }
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(rows)} headlines, {len(daily)} daily puzzles -> {out_path}")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(*sys.argv[1:])
