# The Daily Headliner

A daily news game. Five real headlines, 30 seconds each: guess the day each one ran with a slider or a calendar. Each headline scores up to 200 points (1,000 a day), falling to zero at three years off. Same puzzle for everyone, a new one every day at local midnight. Share your result as an emoji grid.

The page is styled as a newspaper front page, and Scoop, a pixel-art frog reporter, hops around the page and reacts to your guesses. Tap Scoop for tips.

Headlines come from the [News Category Dataset](https://www.kaggle.com/datasets/rmisra/news-category-dataset) (HuffPost, 2012 to 2022).

## How it works

Headliner is a static site with no server. Everything lives in `site/`:

| File | What it does |
| --- | --- |
| `index.html`, `style.css` | Page and styles |
| `app.js` | Game logic: daily edition, timer, date picker, sharing, stats, and Scoop the frog |
| `data/headlines.json` | 7,888 headlines with hidden answers, plus 1,500 precomputed daily puzzles |

- **Daily puzzle**: puzzle #1 is 30 Nov 2026. The puzzle number is the days since then, in the player's local time. Each puzzle has one headline from each of five different years.
- **Stats and streaks** are kept in the player's browser (localStorage). Daily progress and each headline's start time are saved, so reloading neither resets the 30-second clock nor gives a second try.
- **Answers are hidden**: dates and article links are encoded in the data file and only decoded to check an answer or to reveal it after the round. Links are hidden too, because HuffPost link ids contain a timestamp. Records are shuffled so their position gives nothing away. A determined player can still decode the file in dev tools, as with any game that runs fully in the browser, but that only affects their own stats.

## Run locally

```bash
cd site && python3 -m http.server 8000
```

Then open http://localhost:8000.

## Rebuild the data

Download `News_Category_Dataset_v3.json` from Kaggle, then:

```bash
python3 scripts/build_data.py path/to/News_Category_Dataset_v3.json
```

The output is deterministic. Changing the filter or the seed changes every daily puzzle, so do it before launch or bump the launch date in `site/app.js`.

## Deploy

The site is static: no build step, just serve the `site/` folder. Both hosts are configured:

- **Vercel** (`vercel.json`): publishes `site/`. Every push to `main` deploys, and pull requests get preview links.
- **Render** (`render.yaml`): a Blueprint for a static site that publishes `site/`.
