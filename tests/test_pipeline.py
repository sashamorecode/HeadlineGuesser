"""Offline tests for pipeline/fetch_headlines.py using canned API responses.

Run: python3 -m unittest discover -s tests
"""
import datetime as dt
import json
import random
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))
import fetch_headlines as fh  # noqa: E402

TODAY = dt.date(2026, 11, 30)

GUARDIAN_RESPONSE = {"response": {"status": "ok", "results": [
    {"webTitle": "Scientists clone a sheep named Dolly | Jane Doe", "webUrl": "https://www.theguardian.com/science/2003/feb/14/dolly",
     "webPublicationDate": "2003-02-14T10:00:00Z", "sectionName": "Science",
     "fields": {"headline": "Scientists clone a sheep named Dolly", "thumbnail": "https://media.guim.co.uk/abc/0_0_500_300/500.jpg"}},
    {"webTitle": "Corrections and clarifications", "webUrl": "https://www.theguardian.com/x", "webPublicationDate": "2003-02-14T10:00:00Z", "fields": {}},
    {"webTitle": "The best films of 2003 so far", "webUrl": "https://www.theguardian.com/y", "webPublicationDate": "2003-02-14T10:00:00Z", "fields": {}},
]}}

NYT_RESPONSE = {"response": {"docs": [
    {"headline": {"main": "MEN WALK ON MOON; ASTRONAUTS LAND ON PLAIN"}, "pub_date": "1969-07-21T00:00:00+0000",
     "web_url": "https://www.nytimes.com/1969/07/21/archives/moon.html", "document_type": "article",
     "type_of_material": "News", "print_page": "1", "section_name": "Archives",
     "multimedia": [{"type": "image", "url": "images/1969/07/21/moon.jpg", "width": 600}]},
    {"headline": {"main": "Paid Notice: Deaths SMITH, JOHN"}, "pub_date": "1969-07-21T00:00:00+0000",
     "web_url": "https://www.nytimes.com/p", "document_type": "article", "type_of_material": "Paid Death Notice"},
    {"headline": {"main": "A new kind of story with dict multimedia"}, "pub_date": "1969-07-22T00:00:00+0000",
     "web_url": "https://www.nytimes.com/q", "document_type": "article", "type_of_material": "News",
     "multimedia": {"default": {"url": "https://static01.nyt.com/images/q.jpg"}}},
]}}


class FakeFetcher(fh.Fetcher):
    def __init__(self, payload):
        super().__init__(None)
        self.payload = payload
        self.urls = []

    def get(self, url, min_gap=None):
        self.urls.append(url)
        return self.payload


class PipelineTests(unittest.TestCase):
    def test_clean_and_filter(self):
        self.assertEqual(fh.clean_headline("MEN WALK ON MOON;"), "Men Walk On Moon")
        self.assertEqual(fh.clean_headline("Brexit: what next? | Polly Toynbee"), "Brexit: what next?")
        self.assertFalse(fh.headline_ok("The best films of 2003 so far"))
        self.assertFalse(fh.headline_ok("Corrections and clarifications"))
        self.assertTrue(fh.headline_ok("Scientists clone a sheep named Dolly"))

    def test_guardian(self):
        f = FakeFetcher(GUARDIAN_RESPONSE)
        recs = fh.fetch_guardian(f, "KEY", random.Random(1), 2003, 2003, 2, 5, TODAY)
        self.assertTrue(recs)
        self.assertEqual({r["headline"] for r in recs}, {"Scientists clone a sheep named Dolly"})
        self.assertEqual(recs[0]["date"], "2003-02-14")
        self.assertIn("media.guim.co.uk", recs[0]["image"])
        self.assertIn("show-fields=headline%2Cthumbnail", f.urls[0])

    def test_nyt(self):
        f = FakeFetcher(NYT_RESPONSE)
        recs = fh.fetch_nyt(f, "KEY", random.Random(1), 1969, 1969, 1, 5, TODAY)
        heads = {r["headline"]: r for r in recs}
        self.assertIn("Men Walk On Moon; Astronauts Land On Plain", heads)
        self.assertNotIn("Paid Notice: Deaths Smith, John", heads)
        self.assertEqual(heads["Men Walk On Moon; Astronauts Land On Plain"]["image"],
                         "https://static01.nyt.com/images/1969/07/21/moon.jpg")
        self.assertEqual(heads["A new kind of story with dict multimedia"]["image"], "https://static01.nyt.com/images/q.jpg")

    def test_current_month_skipped(self):
        f = FakeFetcher(NYT_RESPONSE)
        fh.fetch_nyt(f, "KEY", random.Random(1), 2026, 2026, 12, 1, TODAY)
        self.assertFalse(any("/2026/11.json" in u for u in f.urls))

    def test_output_hides_answers(self):
        recs = fh.fetch_nyt(FakeFetcher(NYT_RESPONSE), "K", random.Random(1), 1969, 1969, 1, 5, TODAY)
        out = fh.build_output(recs, random.Random(1), TODAY)
        text = json.dumps(out["items"])
        for leak in ("1969", "nytimes.com", "static01", "archives"):
            self.assertNotIn(leak, text)
        for it in out["items"]:
            self.assertEqual(set(it), {"id", "headline", "source", "x"})
            self.assertRegex(fh.unseal(it["id"], it["x"])["d"], r"^1969-07-2[12]$")
        self.assertNotIn("1969", json.dumps(out["daily"]))

    def test_js_decoder_matches(self):
        recs = fh.fetch_guardian(FakeFetcher(GUARDIAN_RESPONSE), "K", random.Random(1), 2003, 2003, 1, 5, TODAY)
        item = fh.build_output(recs, random.Random(1), TODAY)["items"][0]
        js = (f"const {{revealHeadline}} = require({json.dumps(str(ROOT / 'site/js/reveal.js'))});"
              f"revealHeadline({json.dumps(item)}).then(a => console.log(JSON.stringify(a)));")
        res = subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True)
        ans = json.loads(res.stdout)
        self.assertEqual(ans["date"], "2003-02-14")
        self.assertEqual(ans["credit"], "The Guardian")

    def test_main_end_to_end(self):
        with tempfile.TemporaryDirectory() as tmp:
            hp = Path(tmp) / "hp.json"
            hp.write_text(json.dumps({"link": "https://huffpost.com/a", "headline": "Senate passes big infrastructure bill",
                                      "category": "POLITICS", "date": "2021-08-10"}) + "\n")
            out = Path(tmp) / "out.json"
            rc = fh.main(["--sources", "huffpost", "--huffpost-file", str(hp), "--out", str(out), "--cache", ""])
            self.assertEqual(rc, 0)
            data = json.loads(out.read_text())
            self.assertEqual(data["count"], 1)
            self.assertNotIn("2021", out.read_text().split('"items"')[1])

    def test_daily_schedule_is_stable(self):
        recs = [{"headline": f"Headline number {n} about things", "date": f"{1900 + n % 40}-05-0{1 + n % 9}",
                 "url": f"u{n}", "image": "", "credit": "c", "source": "nyt", "section": ""} for n in range(400)]
        first = fh.build_output(recs, random.Random(1), TODAY, days_ahead=10)
        self.assertEqual(first["range"], {"min": "1900-05-01", "max": "1939-05-09"})
        self.assertEqual(len(first["daily"]), 11)
        ids = {it["id"] for it in first["items"]}
        for day, picks in first["daily"].items():
            self.assertEqual(len(picks), 5)
            self.assertTrue(set(picks) <= ids)
            years = {fh.unseal(i, next(it["x"] for it in first["items"] if it["id"] == i))["d"][:4] for i in picks}
            self.assertEqual(len(years), 5)
        # A later refresh with entirely different headlines keeps old days and their items.
        later = TODAY + dt.timedelta(days=30)
        recs2 = [dict(r, url="v" + r["url"], headline=r["headline"] + " again") for r in recs]
        second = fh.build_output(recs2, random.Random(2), later, previous=first, days_ahead=10)
        for day, picks in first["daily"].items():
            self.assertEqual(second["daily"][day], picks)
        ids2 = {it["id"] for it in second["items"]}
        self.assertTrue(all(i in ids2 for p in first["daily"].values() for i in p))
        self.assertIn((later + dt.timedelta(days=10)).isoformat(), second["daily"])
        all_picks = [i for p in second["daily"].values() for i in p]
        self.assertEqual(len(all_picks), len(set(all_picks)))

    def test_v1_conversion_keeps_published_puzzles(self):
        sys.path.insert(0, str(ROOT / "scripts"))
        import build_data
        rows = [(f"Headline {n} about the council vote", f"20{12 + n % 10}-03-0{1 + n % 9}", f"slug_{n}") for n in range(30)]
        v1 = {"v": 1, "h": [[h, build_data.encode(h, f"{d}|{l}")] for h, d, l in rows],
              "daily": [[0, 1, 2, 3, 4], [5, 6, 7, 8, 9], [10, 11, 12, 13, 14]]}
        recs, prev = fh.convert_v1(v1, dt.date(2026, 12, 1))
        self.assertEqual(recs[3]["url"], "https://www.huffpost.com/entry/slug_3")
        self.assertEqual(recs[3]["date"], rows[3][1])
        self.assertEqual(sorted(prev["daily"]), ["2026-11-30", "2026-12-01"])
        out = fh.build_output(recs, random.Random(1), dt.date(2026, 12, 1), previous=prev, days_ahead=2)
        heads = {it["id"]: it["headline"] for it in out["items"]}
        self.assertEqual([heads[i] for i in out["daily"]["2026-12-01"]], [rows[i][0] for i in range(5, 10)])
        self.assertIn("2026-12-03", out["daily"])

    def test_ocr_filter(self):
        vocab = {w.lower() for w in "great fire sweeps the city hundreds left homeless by flames".split()}
        self.assertTrue(fh.plausible_ocr_headline("Great Fire Sweeps The City", vocab))
        self.assertFalse(fh.plausible_ocr_headline("Grcat Fiie Swccps Thc Citv", vocab))
        self.assertFalse(fh.plausible_ocr_headline("Wanted: The Great City", vocab))

    def test_wikipedia_year_page(self):
        wt = """== Events ==
=== January ===
* [[January 1]] – [[Watergate scandal]]: [[John N. Mitchell]], [[H. R. Haldeman]] and others are found guilty of the [[Watergate]] cover-up.<ref>cite</ref>
* January 5 – The [[Tasman Bridge]] in [[Hobart]] collapses after a ship hits it; 12 die.
* [[January 15]]
** [[Portugal]] signs an agreement granting independence to [[Angola]] {{cite|x}}
** Tiny
=== April ===
* April 30 – [[Fall of Saigon]]: The [[Vietnam War]] ends as North Vietnamese troops capture the city of Saigon.
== Births ==
* January 2 – Someone is born
"""
        ev = fh.parse_year_page(wt, 1975)
        self.assertEqual([d for d, _ in ev], ["1975-01-01", "1975-01-05", "1975-01-15", "1975-01-15", "1975-04-30"])
        heads = [fh.event_to_headline(t) for _, t in ev]
        self.assertEqual(heads[0], "John N. Mitchell, H. R. Haldeman and others are found guilty of the Watergate cover-up")
        self.assertEqual(heads[1], "The Tasman Bridge in Hobart collapses after a ship hits it")
        self.assertEqual(heads[2], "Portugal signs an agreement granting independence to Angola")
        self.assertTrue(heads[4].startswith("The Vietnam War ends"))
        f = FakeFetcher({"parse": {"wikitext": wt}})
        recs = fh.fetch_wikipedia_years(f, random.Random(1), [1975], 10, TODAY, [])
        self.assertEqual(len(recs), 4)  # "Tiny" is too short

    def test_refresh_keeps_pool_and_reschedules_future(self):
        recs = [{"headline": f"Headline number {n} about things", "date": f"{1900 + n % 40}-05-0{1 + n % 9}",
                 "url": f"u{n}", "image": "", "credit": "c", "source": "nyt", "section": ""} for n in range(200)]
        first = fh.build_output(recs, random.Random(1), TODAY, days_ahead=20)
        new = [dict(r, url="w" + r["url"], headline=r["headline"] + " later", date="2024-0" + r["date"][6:]) for r in recs[:50]]
        second = fh.build_output(new, random.Random(2), TODAY, previous=first, days_ahead=20)
        self.assertEqual(second["count"], first["count"] + 50)
        for d in ("2026-11-30", "2026-12-01"):
            self.assertEqual(second["daily"][d], first["daily"][d])
        self.assertNotEqual(second["daily"]["2026-12-15"], first["daily"]["2026-12-15"])


if __name__ == "__main__":
    unittest.main()
