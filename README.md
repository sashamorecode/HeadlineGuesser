# The Daily Headliner

A daily news game. Five real headlines, 30 seconds each: guess the day each one ran with a slider or a calendar. Each headline scores up to 200 points (1,000 a day). Points halve every few years off, and older headlines get more slack: a few years off matters less for an 1860 story than a 2020 one, but being decades off still scores low. Same five headlines for everyone, a new edition every day at local midnight (players may get a different version of the game: see Experiments). Share your result as an emoji grid.

The page is styled as a newspaper front page, and Scoop, a pixel-art frog reporter, hops around the page and reacts to your guesses. Tap Scoop for tips.

Headlines come from the [News Category Dataset](https://www.kaggle.com/datasets/rmisra/news-category-dataset) (HuffPost, 2012 to 2022).

## How it works

Headliner is a static site plus one small serverless function for the score curve. The game lives in `site/`:

| File | What it does |
| --- | --- |
| `index.html`, `style.css` | Page and styles |
| `app.js` | Game logic: daily edition, timer, date picker, sharing, stats, and Scoop the frog |
| `data/headlines.json` | About 3,600 graded, playable headlines with hidden answers, plus the daily puzzles |

- **Daily puzzle**: puzzle #1 is 30 Nov 2026. The puzzle number is the days since then, in the player's local time. Each puzzle has five headlines from five different years: three easy, well-known ones and two medium ones, easiest first (see **Difficulty grades** below).
- **Stats and streaks** are kept in the player's browser (localStorage). Daily progress and each headline's start time are saved, so reloading neither resets the 30-second clock nor gives a second try.
- **Answers are hidden**: dates and article links are encoded in the data file and only decoded to check an answer or to reveal it after the round. Links are hidden too, because HuffPost link ids contain a timestamp. Records are shuffled so their position gives nothing away. A determined player can still decode the file in dev tools, as with any game that runs fully in the browser, but that only affects their own stats.

## Everyone's scores (the bell curve)

After the last headline, the results page shows a histogram and smooth curve of everyone's scores for that edition, marks yours, and says what share of players you beat. The share text gets a `beat N%` too.

- `api/scores.js` is a Vercel serverless function. `POST /api/scores` records `{ n, score, device }` and returns the distribution; `GET /api/scores?n=7` just reads it.
- Data lives in a free **Upstash Redis** database: one hash per edition, `hl:dist:<n>`, mapping each exact score to a count. Nothing personal is stored.
- Spam guard: each browser gets a random device id, and each device counts once per edition. Each IP (stored only as a salted hash) counts at most 25 times per edition. The server also rejects scores outside 0 to 1000 and editions other than today (give or take a day for time zones).
- If the database is not connected, or the site runs somewhere without the function (Render, `python3 -m http.server`), the chart quietly hides and the game works as before.

### One-time setup on Vercel

1. In the Vercel project, open **Storage**, choose **Create Database**, pick **Upstash for Redis** (free plan), and connect it to this project. Leave the environment variable prefix blank. That adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` to the project's environment variables. (`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` also work if you create the database on upstash.com yourself. Vercel's plain **Redis** database works too: it adds `REDIS_URL`, which `api/_redis.js` talks to over TCP without any npm package.)
2. Optional: add a `SCORE_SALT` environment variable with any random string, used when hashing IPs.
3. Redeploy.

## Where players come from (growth stats)

Every link we post gets a tag, like `https://headline-guesser.vercel.app/?ref=reddit-trivia`. Shared results use `?r=share`. `utm_source` works too.

- The page remembers a player's first tag as their source (first-touch), then removes the tag from the address bar. Untagged visitors are credited to the referring site (e.g. `reddit`), else `direct`.
- `api/track.js` records anonymous events (visit, start, each of the 5 guesses, finish, share, article opened, stats opened), deduped per device. Same Redis as the score curve; each event costs two Redis commands.
- What you get: unique players (daily, 7-day, 30-day), new vs returning, D1/D3/D7/D14/D30 retention per channel, drop-off at each question, per-headline accuracy, typical miss and time to answer, timeouts, average score, streak lengths, device / OS / browser (including TikTok's in-app browser) / country / language, local hour of play, and new players per share.
- Privacy: device ids are random and made in the browser; no cookies, no third-party trackers. IPs are only used as a salted daily hash to cap spam. Country comes from Vercel's geo header and the user agent is cut down to coarse buckets before anything is stored. Bots and headless browsers are not counted.
- A GitHub Action (`.github/workflows/growth-stats.yml`) saves a daily snapshot to the `growth-stats` branch (`latest.json` and `daily/<date>.json`), so trends can be compared over weeks. If you set `STATS_KEY`, add the same value as a repository secret.
- See the numbers at **`/stats.html`** (not linked from the game, `noindex`). Pick a range and a channel (tags are grouped by the part before the first dash, so `tiktok-v3` counts as tiktok). To make it private, add a `STATS_KEY` environment variable and open `/stats.html?key=<STATS_KEY>`.

## Experiments (which version of the game works best)

Every player is randomly given one version of the game and keeps it, so versions can be compared on finish rate, score, sharing and, above all, whether people come back. The versions live in `site/js/experiments.js`:

Live now: `classic` against `zoom`, half the new players each. The other three are built but switched off (`weight: 0`).

| Version | What changes |
| --- | --- |
| `classic` | Today's game: 5 date guesses on the full 1840 to today timeline |
| `zoom` | Narrow then wide: the slider shows only 12, then 25, 50 and 100 years around the answer, then everything |
| `stars` | Headlines that name well-known people (Trump, Lincoln, Einstein…) come first |
| `sort` | One round: put all five headlines in order, earliest first, in 60 seconds |
| `mix` | Mixed questions: pick the decade, date guess, before or after the previous headline, date, before or after |

- **Same headlines for everyone.** A daily game works because everyone talks about the same puzzle, so every version plays the same five stories; only the order and the kind of question change. Each version has its own score curve ("you beat N%" compares you with people who played the same version), and the share text names the mode (`Headliner No. 7 · Sort · 640/1000`).
- **Fair challenges.** A share link carries the sender's version (`?c=7-640-sort`). A brand-new player who opens it plays that version, so the head-to-head is fair. These players did not get their version at random, so the stats page leaves them out of the comparison unless you tick the box.
- **Change the experiment** by editing `VARIANTS`: `weight` sets how often new players get a version (0 stops handing it out), `retired: true` moves its players to a random live version. Never reuse a name for a new design: add `zoom2` rather than editing `zoom`. Round types are `date` (with an optional `win` in years), `decade` and `before`; `sort: true` makes a sort game. Try any version with `?v=zoom` (counted only in the raw log, as a test).
- **What gets recorded** (`api/track.js`): per version and day, visits, new and returning players, starts, finishes, score (with spread, for error bars), shares, and per round the points, time, timeouts and controls used; D1 to D30 retention per version. A raw event log (`hl:log:<day>`, kept 60 days) holds every event with all its details: version, headline, round type, true date, guess, error, points, time to answer, time to first touch, slider drags, calendar and nudge use, whether the headline names someone famous, device, country and source.
- **Read it** at the top of `/stats.html`: one row per version with 95% ranges, a verdict line that says when a difference is bigger than chance, points by round, and a CSV download of the raw log.

## Run locally

```bash
cd site && python3 -m http.server 8000
```

Then open http://localhost:8000.

## Rebuild the data

`site/data/headlines.json` holds about 15,800 headlines from 1840 to 2026, all from sources that need no API key:

| Source | Years | Licence |
|---|---|---|
| [American Stories](https://huggingface.co/datasets/dell-research-harvard/AmericanStories) (Library of Congress newspaper scans) | 1840 to 1963 | Public domain |
| [Wikipedia](https://en.wikipedia.org/wiki/1975) year articles (dated events) | 1964 to 2003, 2023 to now | CC BY-SA 4.0 |
| [Wikinews](https://en.wikinews.org) | 2004 to 2011 | CC BY 2.5 |
| HuffPost (Kaggle News Category Dataset) | 2012 to 2022 | Dataset licence |

`pipeline/fetch_headlines.py` builds it, and the **Refresh headlines** GitHub Action runs it monthly (or on demand). It needs only the Python standard library:

```bash
python3 pipeline/fetch_headlines.py          # writes site/data/headlines.json
python3 -m unittest discover -s tests        # offline tests
```

Each run keeps every existing headline and every puzzle up to tomorrow, adds new headlines, and reschedules later days. Each day mixes five eras (pre-1900, 1900 to 1945, 1946 to 1999, 2000 to 2014, 2015 on) from five different years. Dates and links are hidden in each item's `x` field until the player has guessed. GDELT (often rate-limits GitHub's runners) and Guardian/NYT (need keys) fetchers are included but off by default.

## Difficulty grades

Players should recognise what they are guessing, so every headline is graded and the daily puzzles prefer easy, well-known stories.

- `pipeline/grades.json` is the database: one line per headline (about 16,000, sorted easiest first) with `fame` (1-5, how many ordinary adults know the story), `clue` (1-5, how close the headline alone gets you to the year), `topic`, `ok` (0 = garbled, a fragment, a listing or a non-news piece) and `ease = (2*fame + clue)/3`. `note` marks a hand veto and `fix` a cleaned-up headline. The grading rubric is stored in the file. There are no dates in it, since this repo is public.
- The grades came from 54 Claude Haiku agents working in parallel, 300 headlines each, then a hand review of the easy tier and of every headline scheduled for the next four months.
- `pipeline/curated/famous_events.tsv` holds 169 hand-picked famous events from 1840 to 1963 (Lincoln, the Titanic, Pearl Harbor, the moon race...), because the scraped papers from those years are almost all local news nobody can place. They link to Wikipedia.
- The build drops headlines with `ok = 0`, `ease` under 3, or a printed year within 2 of the answer, which took the game file from 5.5 MB to 1.3 MB. Each kept headline gets `lvl` (1 easy, 2 medium) for future experiments.
- Each day gets 3 easy (`ease` 4 or more) and 2 medium (3.34 to 4) headlines from years at least 3 apart, spread across eras, with no two about the same person or story and no story repeated within three weeks.
- New headlines from a refresh have no grade. They stay in the file but are only scheduled if the graded pool runs dry. `--ungraded new.tsv` lists them for the next grading round. To re-apply grades without fetching anything: `python3 pipeline/fetch_headlines.py --reschedule` (puzzles up to tomorrow never change; `--keep-until YYYY-MM-DD` protects more days).

## Deploy

The site is static: no build step, just serve the `site/` folder. Both hosts are configured:

- **Vercel** (`vercel.json`): publishes `site/`. Every push to `main` deploys, and pull requests get preview links.
- **Render** (`render.yaml`): a Blueprint for a static site that publishes `site/`. Render static sites cannot run `api/`, so the score curve is Vercel only.
