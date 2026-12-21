#!/usr/bin/env python3
"""Offline tests for scripts/gemini_reviews.py (2026-12-21 timeout fix).

Covers: per-run caps can never be "unlimited", eligible selection
(existing entries excluded = never overwritten, unreleased/thin
skipped, newest first), validate(), and a full main() run with the
search/Gemini legs stubbed proving the limit stops the run, existing
entries survive byte-identical, and new entries land on disk.

Run: python3 scripts/test_gemini_reviews.py
"""
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import gemini_reviews as gr  # noqa: E402

FAILURES = []


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        FAILURES.append(name)


def movie(mid, title, rel, pop=1.0, overview=None):
    return {"id": mid, "type": "movie", "title": title,
            "release_date": rel, "popularity": pop, "vote_count": 10,
            "genres": ["Drama"], "runtime": 100,
            "overview": overview or ("A perfectly serviceable synopsis "
                                     "that is comfortably over one "
                                     "hundred characters long, with room to spare for the gate.")}


# --- caps: never unlimited -------------------------------------------
for env in ("REVIEWS_PER_RUN", "REVIEWS_MAX_CANDIDATES",
            "REVIEWS_TIME_BUDGET_SECONDS"):
    os.environ.pop(env, None)
check("defaults", gr.resolve_caps() == (6, 12, 480))
check("limit 0 falls back to default (old unbounded behaviour gone)",
      gr.resolve_caps(limit=0)[0] == 6)
check("negative caps fall back", gr.resolve_caps(-1, -5, -9) == (6, 12, 480))
check("explicit args win", gr.resolve_caps(2, 3, 60) == (2, 3, 60))
os.environ["REVIEWS_PER_RUN"] = "4"
check("env override", gr.resolve_caps()[0] == 4)
check("arg beats env", gr.resolve_caps(limit=1)[0] == 1)
os.environ["REVIEWS_PER_RUN"] = "junk"
check("junk env ignored", gr.resolve_caps()[0] == 6)
os.environ.pop("REVIEWS_PER_RUN", None)

# --- eligible selection ----------------------------------------------
reviews = {"1": {"source": "FlickAtlas Review", "overall": 7.0}}
movies = [movie(1, "Already Reviewed", "2026-12-20"),
          movie(2, "Unreleased", "2027-01-01"),
          movie(3, "Thin", "2026-12-01", overview="too short"),
          movie(4, "Older", "2026-10-01", pop=99.0),
          movie(5, "Newer Low Pop", "2026-12-19", pop=1.0),
          movie(6, "Newer High Pop", "2026-12-19", pop=50.0)]
eligible, skipped = gr.eligible_movies(movies, reviews, "2026-12-21")
check("existing entry excluded (never overwritten/re-searched)",
      all(str(m["id"]) != "1" for m in eligible))
check("unreleased + thin skipped with reasons",
      {t for t, _, _ in skipped} == {"Unreleased", "Thin"})
check("newest first, popularity breaks ties",
      [m["id"] for m in eligible] == [6, 5, 4])

# --- validate ---------------------------------------------------------
good = {"overall": 7.0,
        "categories": {k: 7.0 for k in gr.CAT_LABELS},
        "story_plot": "x" * 60, "comedy": "x" * 60,
        "performances": "x" * 60, "weaknesses": "x" * 60,
        "verdict": "x" * 60, "strengths": ["aa", "bb", "cc"]}
entry = gr.validate(dict(good))
check("validate accepts a well-formed review",
      entry is not None and entry["source"] == "FlickAtlas Review"
      and set(entry["categories"]) == set(gr.CAT_LABELS.values()))
bad = dict(good, overall=99)
check("validate rejects out-of-range overall", gr.validate(bad) is None)
bad = dict(good, verdict="short")
check("validate rejects thin text", gr.validate(bad) is None)

# --- main(): limit stops the run, existing entry untouched ------------
with tempfile.TemporaryDirectory() as td:
    pub_path = os.path.join(td, "published.js")
    rev_path = os.path.join(td, "reviews.js")
    published = {str(m["id"]): m for m in
                 [movie(1, "Already Reviewed", "2026-12-20")] +
                 [movie(10 + i, "Candidate %d" % i, "2026-12-%02d" % (10 + i))
                  for i in range(5)]}
    with open(pub_path, "w", encoding="utf-8") as f:
        f.write("window.FA_PUBLISHED = " + json.dumps(published) + ";\n")
    sentinel = {"source": "Movies Flare", "overall": 9.5,
                "verdict": "do not touch"}
    gr.write_reviews(rev_path, {"1": sentinel})

    searched = []

    def fake_search(title, local):
        searched.append(title)
        return ([{"title": title + " review", "url": "u1",
                  "content": "y" * 200},
                 {"title": title + " verdict", "url": "u2",
                  "content": "z" * 200}], 2)

    gr.search_reviews = fake_search
    gr.call_local = lambda prompt, schema: dict(good)
    gr.PIPELINE_KEYS = lambda: []
    gr.step_runs = None
    gr.time.sleep = lambda *_: None  # keep the test fast
    rc = gr.main(["--published", pub_path, "--reviews-out", rev_path,
                  "--no-credits", "--limit", "2",
                  "--time-budget-seconds", "120"])
    out = gr.load_js_object(rev_path, "FA_REVIEWS")
    check("main exits 0", rc == 0)
    check("limit=2 stops after 2 new reviews (5 candidates waiting)",
          len(out) == 3 and len(searched) == 2)
    check("existing entry byte-identical after run", out["1"] == sentinel)
    check("already-reviewed movie never searched",
          "Already Reviewed" not in searched)
    check("new entries written in FlickAtlas format",
          all(out[k]["source"] == "FlickAtlas Review"
              for k in out if k != "1"))

    # Candidate cap: searches stop even when nothing is generated.
    searched.clear()
    gr.search_reviews = lambda title, local: (searched.append(title)
                                              or ([], 2))
    rc = gr.main(["--published", pub_path, "--reviews-out", rev_path,
                  "--no-credits", "--max-candidates", "2",
                  "--time-budget-seconds", "120"])
    check("max-candidates caps searches when no coverage found",
          rc == 0 and len(searched) == 2)

print("\n%d failure(s)" % len(FAILURES))
raise SystemExit(1 if FAILURES else 0)
