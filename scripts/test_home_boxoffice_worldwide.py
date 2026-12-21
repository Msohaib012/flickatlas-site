#!/usr/bin/env python3
"""Offline tests for the isolated worldwide-only homepage Box Office flow."""
from __future__ import annotations

import datetime as dt
import importlib.util
import os
import re
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
spec = importlib.util.spec_from_file_location("home_boxoffice_worldwide", ROOT / "scripts/home_boxoffice_worldwide.py")
bo = importlib.util.module_from_spec(spec)
assert spec and spec.loader
spec.loader.exec_module(bo)


class WorldwideEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.item = {"id": "123", "title": "Fixture Film", "original_title": "Fixture Film",
                     "release_date": "2026-10-20", "industry": "bollywood"}
        self.result = {
            "title": "Fixture Film worldwide box office",
            "content": "Fixture Film's worldwide box-office gross for today, October 31, 2026, was $12 million.",
            "published_date": "2026-10-31", "url": "https://official.example/box-office",
        }

    def test_money_parser_preserves_currency_and_units(self):
        self.assertEqual(bo.parse_amounts("Worldwide gross $12.5 million")[0]["amount"], 12_500_000)
        self.assertEqual(bo.parse_amounts("Worldwide gross ₹25 crore")[0]["amount"], 250_000_000)
        self.assertEqual(bo.parse_amounts("Worldwide total 8.2 million EUR")[0]["currency"], "EUR")
        self.assertEqual(bo.parse_amounts("Worldwide amount 8.2 mysterycoins"), [])

    def test_each_window_gets_its_own_targeted_query(self):
        today = "2026-10-31"
        total = bo.make_query(self.item, "cumulative_total", today)
        self.assertIn("cumulative worldwide total", total)
        self.assertIn("as of 2026-10-31", total)
        self.assertNotIn("last 2 days", total)
        self.assertNotIn("opening week", total)
        week = bo.make_query(self.item, "last_7_days", today)
        self.assertIn("first 7 days / opening week (2026-10-25 through 2026-10-31)", week)
        self.assertNotIn("cumulative", week)
        two = bo.make_query(self.item, "last_2_days", today)
        self.assertIn("last 2 days (2026-10-30 through 2026-10-31)", two)
        self.assertNotIn("cumulative", two)
        for query in (total, week, two):
            self.assertIn('"Fixture Film" 2026', query)
            self.assertNotIn("gross for today", query)
            self.assertNotIn("india net", query.lower())
            self.assertNotIn("overseas-only", query.lower())
        with self.assertRaises(ValueError):
            bo.make_query(self.item, "today", today)

    def test_candidate_requires_title_worldwide_scope_and_exact_window(self):
        candidate = bo.make_candidate(self.item, "today", self.result, "2026-10-31")
        self.assertIsNotNone(candidate)
        self.assertEqual(candidate["amount"], 12_000_000)
        self.assertEqual(candidate["currency"], "USD")
        bad = {**self.result, "content": "Fixture Film India Net box-office gross for today, October 31, 2026, was $12 million."}
        self.assertIsNone(bo.make_candidate(self.item, "today", bad, "2026-10-31"))
        unrelated = {**self.result, "title": "Different Film worldwide box office", "content": "Different Film's worldwide gross for today, October 31, 2026, was $12 million."}
        self.assertIsNone(bo.make_candidate(self.item, "today", unrelated, "2026-10-31"))
        wrong_period = {**self.result, "content": "Fixture Film's worldwide box-office gross on October 30, 2026, was $12 million."}
        self.assertIsNone(bo.make_candidate(self.item, "today", wrong_period, "2026-10-31"))

    def test_last_7_day_evidence_must_match_the_requested_period(self):
        today = "2026-10-31"
        exact = {"title": "Fixture Film worldwide box office",
            "content": "For the 7 days from 2026-10-25 through 2026-10-31, Fixture Film's worldwide theatrical gross was $12 million.",
            "published_date": today, "url": self.result["url"]}
        candidate = bo.make_candidate(self.item, "last_7_days", exact, today)
        self.assertIsNotNone(candidate)
        self.assertEqual(candidate["period_start"], "2026-10-25")
        self.assertEqual(candidate["period_end"], today)
        prompt = bo.build_review_prompt(today, [candidate])
        self.assertIn("2026-10-25", prompt)
        self.assertIn("2026-10-31", prompt)
        quote = exact["content"]
        accepted = bo.accepted_metric(candidate, {"accepted": True, "quote": quote},
                                       today, "2026-10-31T00:00:00Z")
        self.assertIsNotNone(accepted)
        self.assertEqual(accepted["period_start"], "2026-10-25")

        vague = {**exact, "content": "Fixture Film's worldwide 7-day gross was $12 million; the page was updated October 31, 2026."}
        self.assertIsNone(bo.make_candidate(self.item, "last_7_days", vague, today),
            "a current article date alone cannot prove that its 7-day figure covers this exact window")
        anchored = {**exact, "content": "Fixture Film's worldwide gross for the last 7 days ending October 31, 2026 was $12 million."}
        self.assertIsNotNone(bo.make_candidate(self.item, "last_7_days", anchored, today),
            "a relative 7-day claim is valid only when its endpoint is explicit")

    def test_last_2_day_evidence_must_match_the_requested_period(self):
        today = "2026-10-31"
        self.assertEqual(bo.period_for("last_2_days", today), ("2026-10-30", "2026-10-31"))
        exact = {"title": "Fixture Film worldwide box office",
            "content": "For the last 2 days from 2026-10-30 through 2026-10-31, Fixture Film's worldwide theatrical gross was $22 million.",
            "published_date": today, "url": self.result["url"]}
        candidate = bo.make_candidate(self.item, "last_2_days", exact, today)
        self.assertIsNotNone(candidate)
        self.assertEqual(candidate["period_start"], "2026-10-30")
        self.assertEqual(candidate["period_end"], today)
        prompt = bo.build_review_prompt(today, [candidate])
        self.assertIn("last_2_days", prompt)
        self.assertIn("two-day period", prompt)
        self.assertIn("2026-10-30", prompt)
        accepted = bo.accepted_metric(candidate, {"accepted": True, "quote": exact["content"]},
                                      today, "2026-10-31T00:00:00Z")
        self.assertIsNotNone(accepted)
        self.assertEqual(accepted["window"], "last_2_days")
        self.assertEqual(accepted["period_start"], "2026-10-30")
        self.assertEqual(accepted["as_of"], today)

        vague = {**exact, "content": "Fixture Film's worldwide gross for the last 2 days was $22 million; the page was updated October 31, 2026."}
        self.assertIsNone(bo.make_candidate(self.item, "last_2_days", vague, today),
            "a current article date alone cannot prove that its 2-day figure covers this exact window")
        anchored = {**exact, "content": "Fixture Film's worldwide gross for the last 2 days ending October 31, 2026 was $22 million."}
        self.assertIsNotNone(bo.make_candidate(self.item, "last_2_days", anchored, today),
            "a relative 2-day claim is valid only when its endpoint is explicit")
        wrong_period = {**exact, "content": "For the last 2 days from 2026-10-29 through 2026-10-30, Fixture Film's worldwide theatrical gross was $22 million."}
        self.assertIsNone(bo.make_candidate(self.item, "last_2_days", wrong_period, today),
            "a 2-day figure for a different pair of dates is not evidence for this window")

    def test_cumulative_total_asof_bases(self):
        today = "2026-10-31"
        dated = {"title": "Fixture Film worldwide box office",
            "content": "As of October 31, 2026, Fixture Film's cumulative worldwide total was $12 million.",
            "published_date": today, "url": self.result["url"]}
        candidate = bo.make_candidate(self.item, "cumulative_total", dated, today)
        self.assertIsNotNone(candidate)
        self.assertEqual(candidate["asof_basis"], "sentence",
                         "a date spelled inside the figure's own sentence is the strongest basis")
        self.assertEqual(candidate["as_of"], today)
        accepted = bo.accepted_metric(candidate, {"accepted": True, "quote": dated["content"]},
                                       today, "2026-10-31T00:00:00Z")
        self.assertIsNotNone(accepted)
        self.assertEqual(accepted["as_of"], today)
        vague = {**dated, "content": "Fixture Film's worldwide gross was $12 million."}
        self.assertIsNone(bo.make_candidate(self.item, "cumulative_total", vague, today),
            "no cumulative wording: a bare worldwide gross is not a total under any basis")
        # 2026-11-02 policy (owner's Tavily+Gemini-first rule): the
        # article's STRUCTURED publication date establishes the as-of
        # for a figure the sentence states as the current total. The
        # old pin ("publication date alone can never establish as-of")
        # is exactly what starved every world title: trade prose and
        # data pages do not spell the date inside the figure's sentence.
        undated = {**dated, "content": "Fixture Film's worldwide total was $12 million.",
                   "published_date": "2026-10-30"}
        candidate = bo.make_candidate(self.item, "cumulative_total", undated, today)
        self.assertIsNotNone(candidate, "structured publication date + current-total wording must pass")
        self.assertEqual(candidate["asof_basis"], "published_date")
        self.assertEqual(candidate["as_of"], "2026-10-30",
                         "the as-of is the publication date, not the run date")
        no_structured = {"title": dated["title"], "content": undated["content"], "url": dated["url"]}
        self.assertIsNone(bo.make_candidate(self.item, "cumulative_total", no_structured, today),
            "with no structured published_date, a date appearing only in page text never establishes as-of")
        stale = {**undated, "published_date": "2026-09-01"}
        self.assertIsNone(bo.make_candidate(self.item, "cumulative_total", stale, today),
            "a publication date more than 30 days old cannot carry a current total")
        pre_release = {**undated, "published_date": "2026-10-15"}
        self.assertIsNone(bo.make_candidate(self.item, "cumulative_total", pre_release, today),
            "a cumulative total cannot be measured before the film's 2026-10-20 release")
        data_page = {"title": "Fixture Film (2026) - Box Office Mojo",
                     "content": "The worldwide total for Fixture Film stands at $12,000,000.",
                     "url": "https://www.boxofficemojo.com/title/tt0000000/"}
        candidate = bo.make_candidate(self.item, "cumulative_total", data_page, today)
        self.assertIsNotNone(candidate,
            "a living data page needs no published_date: retrieval date is its as-of")
        self.assertEqual(candidate["asof_basis"], "data_page")
        self.assertEqual(candidate["as_of"], today)

    def test_range_parser_accepts_only_explicit_same_currency_ranges(self):
        stated = bo.parse_ranges("₹0.65 crore to ₹0.70 crore")
        self.assertEqual([(r["amount"], r["amount_high"], r["currency"]) for r in stated],
                         [(6_500_000, 7_000_000, "INR")])
        bare = bo.parse_ranges("₹0.65–0.70 crore")
        self.assertEqual([(r["amount"], r["amount_high"]) for r in bare], [(6_500_000, 7_000_000)],
                         "a shared trailing unit applies to both bounds")
        between = bo.parse_ranges("between $12 and $15 million")
        self.assertEqual([(r["amount"], r["amount_high"]) for r in between], [(12_000_000, 15_000_000)])
        self.assertEqual(bo.parse_ranges("grossed $12 million in India and $15 million overseas"), [],
                         "two separate scope figures are not a range")
        self.assertEqual(bo.parse_ranges("₹0.65 crore in India and ₹0.70 crore overseas"), [])
        self.assertEqual(bo.parse_ranges("₹0.70 crore to ₹0.65 crore"), [], "an inverted range is not evidence")
        events = bo.amount_events("worldwide total ₹0.65–0.70 crore")
        self.assertEqual(len(events), 1)
        self.assertTrue(events[0]["is_range"], "a stated range consumes its bounds; the low bound alone is not an event")

    def bh_item_result(self):
        item = {"id": "1806232", "title": "Tum Mere Ho", "original_title": "Tum Mere Ho",
                "release_date": "2026-10-23", "industry": "bollywood"}
        result = {"title": "Tum Mere Ho box office collection",
            "content": ("Tum Mere Ho (2026), starring Gurmeet Choudhary and Ishita Chauhan, collected "
                        "approximately ₹0.54 crore nett in India in its first week. As of October 30, 2026, "
                        "the worldwide total of Tum Mere Ho stands at ₹0.65 crore to ₹0.70 crore so far, "
                        "according to trade estimates."),
            "published_date": "2026-10-30",
            "url": "https://www.bollywoodhungama.com/news/box-office-specials/tum-mere-ho-box-office-collection/"}
        return item, result

    def test_bh_style_worldwide_range_becomes_a_range_candidate(self):
        item, result = self.bh_item_result()
        candidate = bo.make_candidate(item, "cumulative_total", result, "2026-10-30")
        self.assertIsNotNone(candidate, "the BH worldwide range must survive candidate extraction")
        self.assertEqual(candidate["amount"], 6_500_000)
        self.assertEqual(candidate["amount_high"], 7_000_000)
        self.assertEqual(candidate["currency"], "INR")
        prompt = bo.build_review_prompt("2026-10-30", [candidate])
        self.assertIn('"amount_high": 7000000.0', prompt)
        quote = ("As of October 30, 2026, the worldwide total of Tum Mere Ho stands at "
                 "₹0.65 crore to ₹0.70 crore so far")
        accepted = bo.accepted_metric(candidate, {"accepted": True, "quote": quote},
                                      "2026-10-30", "2026-10-30T09:00:00Z")
        self.assertIsNotNone(accepted)
        self.assertEqual(accepted["amount"], 6_500_000)
        self.assertEqual(accepted["amount_high"], 7_000_000,
                         "the accepted metric keeps the range; it is never collapsed or averaged")
        self.assertEqual(accepted["source_name"], "bollywoodhungama.com")
        low_only = bo.accepted_metric(candidate, {"accepted": True, "quote": "Tum Mere Ho worldwide total ₹0.65 crore"},
                                      "2026-10-30", "2026-10-30T09:00:00Z")
        self.assertIsNone(low_only, "quoting only the lower bound cannot verify a range candidate")
        bare = {**result, "content": ("As of October 30, 2026, Tum Mere Ho has reached a worldwide "
                                      "total of ₹0.65–0.70 crore so far at the global box office.")}
        bare_candidate = bo.make_candidate(item, "cumulative_total", bare, "2026-10-30")
        self.assertIsNotNone(bare_candidate)
        self.assertEqual((bare_candidate["amount"], bare_candidate["amount_high"]), (6_500_000, 7_000_000))

    def test_range_without_worldwide_scope_is_rejected(self):
        item, result = self.bh_item_result()
        india_only = {**result, "content": ("As of October 30, 2026, the India nett total of Tum Mere Ho "
                                            "stands at ₹0.65 crore to ₹0.70 crore so far.")}
        self.assertIsNone(bo.make_candidate(item, "cumulative_total", india_only, "2026-10-30"))

    def test_same_title_older_year_film_never_produces_a_candidate(self):
        item, _ = self.bh_item_result()
        classic = {"title": "Tum Mere Ho (1990) box office",
            "content": ("Tum Mere Ho (1990), the Aamir Khan and Juhi Chawla film, earned a worldwide "
                        "total of ₹3.80 crore in its full run."),
            "published_date": "2026-10-30", "url": "https://en.wikipedia.org/wiki/Tum_Mere_Ho"}
        for window in bo.WINDOWS:
            self.assertIsNone(bo.make_candidate(item, window, classic, "2026-10-30"),
                              "the 1990 film's figures must never attach to the 2026 title")
        embedded = {"title": "Tum Mere Ho box office history",
            "content": ("As of October 30, 2026, Tum Mere Ho (1990) holds a worldwide total of "
                        "₹3.80 crore, a figure the 2026 remake could not approach."),
            "published_date": "2026-10-30", "url": "https://example.com/history"}
        self.assertIsNone(bo.make_candidate(item, "cumulative_total", embedded, "2026-10-30"),
                          "a sentence pinning the title to 1990 is rejected even inside a mixed article")
        self.assertTrue(bo.title_year_conflict("Tum Mere Ho", "2026", "Tum Mere Ho (1990)"))
        self.assertFalse(bo.title_year_conflict("Tum Mere Ho", "2026", "Tum Mere Ho (2026)"))
        self.assertFalse(bo.title_year_conflict("Tum Mere Ho", "2026", "Tum Mere Ho box office"))

    def test_search_budget_caps_and_prioritises_cumulative(self):
        now = dt.datetime(2026, 10, 30, 9, 0, tzinfo=dt.timezone.utc)
        candidates = [{"id": str(1000 + n), "title": f"Film {n}", "industry": "bollywood",
                       "windows_to_refresh": ["last_2_days", "last_7_days", "cumulative_total"]}
                      for n in range(16)]
        manifest = {"selections": {"bollywood": [c["id"] for c in candidates], "world": []},
                    "candidates": candidates}
        queries, writes = [], []
        def fake_tavily(query):
            queries.append(query)
            return []
        previous = {"schema_version": 1, "reports": {}, "selections": {"bollywood": [], "world": []}}
        # Pin the budget for this scenario: the production budget now covers
        # the full 48-job demand, so capping/priority can only be exercised
        # against a small pinned budget (the old test read the production
        # constant and broke the day the budget was raised to 48).
        with patch.dict(os.environ, {"TAVILY_API_KEY": "test-key", "CLOUDFLARE_API_TOKEN": "test-token"}), \
             patch.object(bo, "run_selector", return_value=manifest), \
             patch.object(bo, "SEARCH_BUDGET", 5):
            summary = bo.run_refresh(tavily_fn=fake_tavily, gemini_fn=lambda prompt: {"reviews": []},
                kv_read=lambda: previous, kv_write=writes.append, now=now)
        self.assertEqual(len(queries), 5)
        self.assertEqual(summary["query_count"], 5)
        self.assertEqual(summary["skipped_searches"], 48 - 5,
                         "every job over the per-run budget is deferred, none is dropped silently")
        self.assertTrue(all("cumulative worldwide total" in q for q in queries),
                        "the budget is spent on the highest-priority window first")
        self.assertEqual(len(writes), 1, "the snapshot is still written when the budget is exhausted")
        self.assertEqual(len(writes[0]["search_log"]), 5,
                         "every executed search is recorded for the cooldown")

    def test_search_cooldown_missing_figure_retries_after_6h(self):
        # Owner order 2026-11-03: titles with no accepted report use the 6h
        # cooldown; titles holding a report keep 24h.
        now = dt.datetime(2026, 10, 30, 9, 0, tzinfo=dt.timezone.utc)
        candidates = [{"id": "2001", "title": "Film A", "industry": "world",
                       "windows_to_refresh": ["cumulative_total"]},
                      {"id": "2002", "title": "Film B", "industry": "world",
                       "windows_to_refresh": ["cumulative_total"]}]
        manifest = {"selections": {"bollywood": [], "world": ["2001", "2002"]},
                    "candidates": candidates}
        queries, writes = [], []
        def fake_tavily(query):
            queries.append(query)
            return []
        previous = {"schema_version": 1,
                    "reports": {"2002": {"cumulative_total": {"amount": 1000}}},
                    "selections": {"bollywood": [], "world": []},
                    "search_log": {"2001:cumulative_total": "2026-10-30T02:00:00Z",
                                   "2002:cumulative_total": "2026-10-30T02:00:00Z"}}
        with patch.dict(os.environ, {"TAVILY_API_KEY": "test-key", "CLOUDFLARE_API_TOKEN": "test-token"}), \
             patch.object(bo, "run_selector", return_value=manifest):
            summary = bo.run_refresh(tavily_fn=fake_tavily, gemini_fn=lambda prompt: {"reviews": []},
                kv_read=lambda: previous, kv_write=writes.append, now=now)
        self.assertEqual(summary["cooldown_skips"], 1,
                         "only the title WITH an accepted report is still on the 24h cooldown at 7h")
        self.assertEqual(len(queries), 1,
                         "the never-accepted title is re-searched once its 6h cooldown expires")

    def test_search_cooldown_skips_windows_searched_within_24h(self):
        now = dt.datetime(2026, 10, 30, 9, 0, tzinfo=dt.timezone.utc)
        candidates = [{"id": "2001", "title": "Film A", "industry": "bollywood",
                       "windows_to_refresh": ["cumulative_total", "last_7_days"]},
                      {"id": "2002", "title": "Film B", "industry": "bollywood",
                       "windows_to_refresh": ["cumulative_total"]}]
        manifest = {"selections": {"bollywood": ["2001", "2002"], "world": []},
                    "candidates": candidates}
        queries, writes = [], []
        def fake_tavily(query):
            queries.append(query)
            return []
        previous = {"schema_version": 1, "reports": {},
                    "selections": {"bollywood": [], "world": []},
                    "search_log": {"2001:cumulative_total": "2026-10-30T05:00:00Z",
                                   "2002:cumulative_total": "2026-10-29T08:00:00Z"}}
        with patch.dict(os.environ, {"TAVILY_API_KEY": "test-key", "CLOUDFLARE_API_TOKEN": "test-token"}), \
             patch.object(bo, "run_selector", return_value=manifest):
            summary = bo.run_refresh(tavily_fn=fake_tavily, gemini_fn=lambda prompt: {"reviews": []},
                kv_read=lambda: previous, kv_write=writes.append, now=now)
        self.assertEqual(summary["cooldown_skips"], 1,
                         "the window searched 4h ago is skipped; the one searched 25h ago runs")
        self.assertEqual(len(queries), 2)
        log = writes[0]["search_log"]
        self.assertEqual(log["2001:cumulative_total"], "2026-10-30T05:00:00Z",
                         "a skipped window keeps its original search stamp")
        self.assertEqual(log["2001:last_7_days"], "2026-10-30T09:00:00Z")
        self.assertEqual(log["2002:cumulative_total"], "2026-10-30T09:00:00Z")

    def test_gemini_quote_must_prove_amount_worldwide_and_window(self):
        candidate = bo.make_candidate(self.item, "today", self.result, "2026-10-31")
        quote = "Fixture Film's worldwide box-office gross for today, October 31, 2026, was $12 million."
        accepted = bo.accepted_metric(candidate, {"accepted": True, "quote": quote},
                                      "2026-10-31", "2026-10-31T00:00:00Z")
        self.assertEqual(accepted["scope"], "worldwide")
        self.assertEqual(accepted["window"], "today")
        self.assertEqual(accepted["currency"], "USD")
        self.assertEqual(accepted["source_url"], self.result["url"])
        self.assertEqual(accepted["observed_date"], "2026-10-31")
        self.assertEqual(accepted["reviewed_by"], "Gemini")
        self.assertIsNone(bo.accepted_metric(candidate, {"accepted": True, "quote": "India Net $12 million today"},
                                             "2026-10-31", "2026-10-31T00:00:00Z"))
        self.assertIsNone(bo.accepted_metric(candidate, {"accepted": True, "quote": "Fixture Film worldwide gross $15 million today, October 31, 2026."},
                                             "2026-10-31", "2026-10-31T00:00:00Z"))
        self.assertIsNone(bo.accepted_metric(candidate, {"accepted": False, "quote": ""},
                                             "2026-10-31", "2026-10-31T00:00:00Z"))

    def test_per_window_searches_yield_three_independently_reviewed_metrics(self):
        now = dt.datetime(2026, 10, 30, 20, 0, tzinfo=dt.timezone.utc)  # 01:00 PKT next day
        manifest = {"selections": {"bollywood": ["123"], "world": []}, "candidates": [
            {"id": "123", "title": "Fixture Film", "industry": "bollywood",
             "windows_to_refresh": ["last_2_days", "last_7_days", "cumulative_total"]}
        ]}
        quotes = {
            "last_2_days": "For the last 2 days from 2026-10-30 through 2026-10-31, Fixture Film's worldwide theatrical gross was $22 million.",
            "last_7_days": "For the 7 days from 2026-10-25 through 2026-10-31, Fixture Film's worldwide theatrical gross was $52 million.",
            "cumulative_total": "As of October 31, 2026, Fixture Film's cumulative worldwide total was $120 million.",
        }
        multi_metric_result = {"title": "Fixture Film official worldwide box-office report",
            "content": " ".join(quotes.values()), "published_date": "2026-10-31",
            "url": "https://official.example/box-office"}
        queries = []
        writes = []
        prompt_calls = []
        def fake_tavily(query):
            queries.append(query)
            return [multi_metric_result]
        def fake_gemini(prompt):
            prompt_calls.append(prompt)
            candidates = __import__("json").loads(prompt.split("Candidates:\n", 1)[1])
            return {"reviews": [{"candidate_id": c["candidate_id"], "accepted": True,
                                  "quote": quotes[c["window"]]} for c in candidates]}
        previous = {"schema_version": 1, "reports": {}, "selections": {"bollywood": [], "world": []}}
        def fake_write(value):
            writes.append(value)
        with patch.dict(os.environ, {"TAVILY_API_KEY": "test-key", "CLOUDFLARE_API_TOKEN": "test-token"}), \
             patch.object(bo, "run_selector", return_value=manifest):
            summary = bo.run_refresh(tavily_fn=fake_tavily, gemini_fn=fake_gemini,
                kv_read=lambda: previous, kv_write=fake_write, now=now)
        self.assertEqual(len(queries), 3, "one targeted Tavily search per uncovered window")
        self.assertIn("cumulative worldwide total", queries[0],
                      "the cumulative search runs first (highest-value window)")
        self.assertIn("2026-10-25 through 2026-10-31", queries[1])
        self.assertIn("2026-10-30 through 2026-10-31", queries[2])
        self.assertEqual(summary["query_count"], 3)
        self.assertEqual(summary["skipped_searches"], 0)
        self.assertEqual(summary["candidate_count"], 3)
        self.assertEqual(summary["accepted"]["last_2_days"], 1)
        self.assertEqual(summary["accepted"]["last_7_days"], 1)
        self.assertEqual(summary["accepted"]["cumulative_total"], 1)
        self.assertEqual(len(prompt_calls), 1)
        reviewed = __import__("json").loads(prompt_calls[0].split("Candidates:\n", 1)[1])
        self.assertEqual({c["window"] for c in reviewed}, set(bo.WINDOWS))
        self.assertEqual(len(writes), 1)
        report = writes[0]["reports"]["123"]
        self.assertEqual(report["last_2_days"]["amount"], 22_000_000)
        self.assertEqual(report["last_7_days"]["amount"], 52_000_000)
        self.assertEqual(report["cumulative_total"]["amount"], 120_000_000)
        self.assertEqual(report["last_2_days"]["scope"], "worldwide")
        self.assertNotIsInstance(report["last_2_days"], list, "the per-window upsert cannot append duplicates")
        self.assertEqual(writes[0]["selection_date_pkt"], "2026-10-31")
        self.assertEqual(writes[0]["selection_date_ist"], "2026-10-31")
        queries.clear()
        second_writes = []
        with patch.dict(os.environ, {"TAVILY_API_KEY": "test-key", "CLOUDFLARE_API_TOKEN": "test-token"}), \
             patch.object(bo, "run_selector", return_value=manifest):
            second_summary = bo.run_refresh(tavily_fn=fake_tavily, gemini_fn=fake_gemini,
                kv_read=lambda: writes[0], kv_write=second_writes.append, now=now)
        self.assertEqual(len(queries), 0,
                         "an immediate same-slot rerun searches nothing: all three windows are on cooldown")
        self.assertEqual(second_summary["cooldown_skips"], 3)
        self.assertEqual(len(second_writes), 1)
        second_report = second_writes[0]["reports"]["123"]
        self.assertEqual(set(second_report).intersection(bo.WINDOWS), set(bo.WINDOWS),
                         "the rerun carries each window's metric forward instead of appending duplicates")
        self.assertEqual(second_report["last_2_days"]["amount"], 22_000_000)
        self.assertEqual(second_report["last_7_days"]["amount"], 52_000_000)
        self.assertEqual(second_report["cumulative_total"]["amount"], 120_000_000)

    def test_pair_metrics_are_primary_and_only_uncovered_window_uses_direct_fallback(self):
        now = dt.datetime(2026, 10, 30, 20, 0, tzinfo=dt.timezone.utc)
        today = "2026-10-31"
        pair_2day = {"scope": "worldwide", "method": "paired_components", "window": "last_2_days",
                      "amount": 16, "currency": "USD", "period_start": "2026-10-30",
                      "period_end": today, "as_of": today, "observed_date": today,
                      "observed_at": "2026-10-30T20:00:00Z"}
        pair_week = {**pair_2day, "window": "last_7_days", "amount": 112,
                     "period_start": "2026-10-25"}
        manifest = {"selections": {"bollywood": ["123"], "world": []}, "candidates": [
            {"id": "123", "title": "Fixture Film", "industry": "bollywood",
             "windows_to_refresh": ["cumulative_total"],
             "paired": {"last_2_days": pair_2day, "last_7_days": pair_week}}
        ]}
        total_result = {"title": "Fixture Film worldwide box office",
            "content": "As of October 31, 2026, Fixture Film's cumulative worldwide total was $120 million.",
            "published_date": today, "url": self.result["url"]}
        quote = total_result["content"]
        queries, writes = [], []

        def fake_tavily(query):
            queries.append(query)
            return [total_result]

        def fake_gemini(prompt):
            candidates = __import__("json").loads(prompt.split("Candidates:\n", 1)[1])
            self.assertEqual({candidate["window"] for candidate in candidates}, {"cumulative_total"})
            return {"reviews": [{"candidate_id": candidate["candidate_id"],
                                  "accepted": True, "quote": quote} for candidate in candidates]}

        previous = {"schema_version": 1, "reports": {}, "selections": {"bollywood": [], "world": []}}
        with patch.dict(os.environ, {"TAVILY_API_KEY": "test-key", "CLOUDFLARE_API_TOKEN": "test-token"}), \
             patch.object(bo, "run_selector", return_value=manifest):
            summary = bo.run_refresh(tavily_fn=fake_tavily, gemini_fn=fake_gemini,
                kv_read=lambda: previous, kv_write=writes.append, now=now)

        self.assertEqual(len(queries), 1)
        self.assertEqual(summary["query_count"], 1)
        self.assertEqual(summary["paired"]["last_2_days"], 1)
        self.assertEqual(summary["paired"]["last_7_days"], 1)
        self.assertEqual(summary["paired"]["cumulative_total"], 0)
        report = writes[0]["reports"]["123"]
        self.assertEqual(report["last_2_days"]["method"], "paired_components")
        self.assertEqual(report["last_2_days"]["amount"], 16)
        self.assertEqual(report["last_7_days"]["amount"], 112)
        self.assertEqual(report["cumulative_total"]["method"], "tavily_gemini")
        self.assertEqual(report["cumulative_total"]["amount"], 120_000_000)

    def test_missing_credentials_fail_before_kv_or_tavily(self):
        writes = []
        with patch.dict(os.environ, {"TAVILY_API_KEY": "", "CLOUDFLARE_API_TOKEN": ""}):
            with self.assertRaises(RuntimeError):
                bo.run_refresh(kv_read=lambda: self.fail("must not read KV"), kv_write=writes.append,
                               tavily_fn=lambda query: self.fail("must not search"), gemini_fn=lambda prompt: {})
        self.assertEqual(writes, [])

    def test_collector_runs_in_hourly_pipeline_and_standalone_is_manual_only(self):
        workflow = (ROOT / ".github/workflows/home-boxoffice-worldwide.yml").read_text()
        workflow_code = "\n".join(line for line in workflow.splitlines() if not line.lstrip().startswith("#"))
        # 2026-11-02: the standalone schedule is RETIRED (GitHub dropped
        # its slots for a full day on 2026-11-01, and two writers racing
        # on the same KV key could drop each other's reports). The cron
        # survives only as a comment; dispatch stays as manual fallback.
        self.assertNotIn("cron:", workflow_code,
                         "the standalone schedule must stay retired — the pipeline owns the cadence")
        self.assertIn("- cron: \"0 9,13,17,20 * * *\"", workflow,
                      "the retired cron stays visible as a comment for the record")
        self.assertIn("workflow_dispatch:", workflow_code,
                      "the refresh must remain manually dispatchable as a fallback")
        self.assertNotIn("permissions:\n  contents: write", workflow)
        self.assertIn("group: flickatlas-home-boxoffice-worldwide", workflow)
        self.assertIn("python3 scripts/home_boxoffice_worldwide.py --run", workflow)
        self.assertIn("HOME_BOXOFFICE_KV_NAMESPACE_ID: 57e209918e1b4fcfbf108c6b6a7cebdd", workflow)
        for forbidden in ("scripts/hourly-pipeline", "scripts/gemini_batch.py --", "git push", "cloudflare_deploy.py"):
            self.assertNotIn(forbidden, workflow_code)
        hourly = (ROOT / ".github/workflows/hourly-pipeline.yml").read_text()
        self.assertIn("cron: '35 * * * *'", hourly, "existing hourly automation schedule must remain unchanged")
        self.assertIn("group: flickatlas-site-writes", hourly)
        self.assertIn("steps.decide.outputs.run_home_worldwide == 'true'", hourly,
                      "the collector step is gated by the pipeline schedule decide step")
        self.assertIn("python3 scripts/home_boxoffice_worldwide.py --run", hourly)
        self.assertIn("HOME_BOXOFFICE_KV_NAMESPACE_ID: 57e209918e1b4fcfbf108c6b6a7cebdd", hourly)
        # 2026-12-03: KV namespace 57e20991... lives in account fb9d10aa...
        # (the deploy binding). The collector step must target that account:
        # the script default (5bccc30e...) made every KV PUT 404 and the
        # snapshot stayed stale from 2026-11-27.
        for label, text, marker in (
            ("standalone", workflow, "Search and review all selected worldwide windows"),
            ("hourly", hourly, "Homepage worldwide box office (KV snapshot)"),
        ):
            block = text.split(marker, 1)[1].split("python3 scripts/home_boxoffice_worldwide.py --run", 1)[0]
            self.assertIn("CLOUDFLARE_ACCOUNT_ID: fb9d10aa80966f2d08ec47f160e45231", block,
                          "the %s collector step must target the account holding the KV namespace" % label)

        self.assertIn("CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}", hourly,
                      "the KV write reuses the token the deploy step already receives")
        schedule = (ROOT / "scripts/pipeline_schedule.py").read_text()
        self.assertIn("'home_boxoffice_worldwide': policy((0, 3, 6, 9, 12, 15, 18, 21), 3", schedule,
                      "figures refresh every 3h; selections re-derive on every gated run")
        self.assertIn("'run_home_worldwide': 'home_boxoffice_worldwide'", schedule)

    def test_namespace_id_matches_cloudflare_worker_deploy_binding(self):
        deploy = (ROOT / "scripts/cloudflare_deploy.py").read_text()
        self.assertIn(f'HOME_BOXOFFICE_NAMESPACE_ID = os.environ.get("FA_KV_HOME_BOXOFFICE_NAMESPACE_ID", "{bo.DEFAULT_NAMESPACE_ID}")', deploy,
                      "deploy default binding must match the collector default; account-5 override comes from FA_KV_* env")
        self.assertEqual(bo.KV_KEY, "current")
        runner = (ROOT / "scripts/home_boxoffice_worldwide.py").read_text()
        self.assertIn("HOME_BOXOFFICE_KV_NAMESPACE_ID", runner)


class WorldCumulativeAcceptanceTests(unittest.TestCase):
    """The 2026-11-02 world fix: cumulative worldwide totals for WORLD
    titles must be acceptable in the shapes world reporting actually
    uses (data pages, trade prose), while domestic-only figures,
    projections and social-media posts stay rejected. Before the fix,
    every fixture below that is now accepted returned None — the
    Tavily lane had never produced a single world report."""

    def setUp(self):
        self.today = "2026-11-01"
        self.item = {"id": "1483525", "title": "Possible Love",
                     "original_title": "Possible Love",
                     "release_date": "2026-10-30", "industry": "world"}
        self.bom = {
            "title": "Possible Love (2026) - Box Office Mojo",
            "content": ("Possible Love \u2014 Domestic (55.1%) $10,145,000 | International "
                        "(44.9%) $8,255,000 | Worldwide $18,400,000. The worldwide total "
                        "for Possible Love stands at $18,400,000."),
            "published_date": "2026-11-01",
            "url": "https://www.boxofficemojo.com/release/rl0000000001/",
        }

    def test_bom_style_worldwide_total_is_accepted_with_correct_amount_and_date(self):
        candidate = bo.make_candidate(self.item, "cumulative_total", self.bom, self.today)
        self.assertIsNotNone(candidate,
            "a Box Office Mojo title page's worldwide total must be acceptable evidence")
        self.assertEqual(candidate["amount"], 18_400_000,
                         "the WORLDWIDE figure is taken — not the domestic $10,145,000 "
                         "and not the international $8,255,000 from the same summary row")
        self.assertEqual(candidate["currency"], "USD")
        self.assertEqual(candidate["asof_basis"], "data_page")
        self.assertEqual(candidate["as_of"], self.today)
        accepted = bo.accepted_metric(
            candidate,
            {"accepted": True, "quote": "The worldwide total for Possible Love stands at $18,400,000"},
            self.today, "2026-11-01T09:00:00Z")
        self.assertIsNotNone(accepted)
        self.assertEqual(accepted["amount"], 18_400_000)
        self.assertEqual(accepted["currency"], "USD")
        self.assertEqual(accepted["scope"], "worldwide")
        self.assertEqual(accepted["window"], "cumulative_total")
        self.assertEqual(accepted["as_of"], self.today)
        self.assertEqual(accepted["method"], "tavily_gemini")
        self.assertEqual(accepted["source_name"], "boxofficemojo.com")

    def test_deadline_style_prose_is_accepted_via_publication_date(self):
        prose = {"title": "Possible Love Box Office: Strong Global Start",
            "content": ("Possible Love has grossed $18.4 million worldwide in its opening "
                        "days, an impressive start for the romantic drama."),
            "published_date": "2026-11-01",
            "url": "https://deadline.com/2026/11/possible-love-box-office-123456/"}
        candidate = bo.make_candidate(self.item, "cumulative_total", prose, self.today)
        self.assertIsNotNone(candidate,
            "'grossed $X worldwide' trade prose must pass with the publication date as as-of")
        self.assertEqual(candidate["amount"], 18_400_000)
        self.assertEqual(candidate["asof_basis"], "published_date")
        self.assertEqual(candidate["as_of"], "2026-11-01")
        accepted = bo.accepted_metric(candidate, {"accepted": True, "quote": prose["content"]},
                                      self.today, "2026-11-01T09:00:00Z")
        self.assertIsNotNone(accepted)
        self.assertEqual(accepted["amount"], 18_400_000)

    def test_domestic_only_figure_is_rejected(self):
        domestic = {"title": "Possible Love box office",
            "content": "As of November 1, 2026, Possible Love's domestic total was $10.1 million.",
            "published_date": "2026-11-01",
            "url": "https://deadline.com/2026/11/possible-love-domestic-123456/"}
        self.assertIsNone(bo.make_candidate(self.item, "cumulative_total", domestic, self.today))
        cumulative_domestic = {**domestic,
            "content": "As of November 1, 2026, Possible Love's cumulative domestic total was $10.1 million."}
        self.assertIsNone(bo.make_candidate(self.item, "cumulative_total", cumulative_domestic, self.today),
            "the words 'cumulative total' do not rescue a domestic figure: scope governance decides")

    def test_projection_or_forecast_is_rejected(self):
        forecast = {"title": "Possible Love box office forecast",
            "content": ("As of November 1, 2026, Possible Love is projected to reach a "
                        "cumulative worldwide total of $25 million by the end of its run."),
            "published_date": "2026-11-01",
            "url": "https://example-trade.com/possible-love-forecast"}
        self.assertIsNone(bo.make_candidate(self.item, "cumulative_total", forecast, self.today),
            "a dated, worldwide-scoped PROJECTION is still not a measured gross")
        expected = {**forecast,
            "content": "Possible Love is expected to gross $25 million worldwide.",
            "url": "https://example-trade.com/possible-love-preview"}
        self.assertIsNone(bo.make_candidate(self.item, "cumulative_total", expected, self.today))

    def test_social_media_figure_is_rejected(self):
        social = {"title": "Possible Love box office update",
            "content": ("As of November 1, 2026, Possible Love's cumulative worldwide "
                        "total was $18.4 million."),
            "published_date": "2026-11-01",
            "url": "https://www.facebook.com/somepage/posts/123456"}
        self.assertIsNone(bo.make_candidate(self.item, "cumulative_total", social, self.today),
            "a social post never originates a figure, however perfect its sentence")
        instagram = {**social, "url": "https://www.instagram.com/p/ABC123/"}
        self.assertIsNone(bo.make_candidate(self.item, "cumulative_total", instagram, self.today))

    def test_absurd_values_are_rejected(self):
        absurd = {"title": "Possible Love box office",
            "content": ("As of November 1, 2026, the worldwide total of Possible Love "
                        "stands at $95 billion."),
            "published_date": "2026-11-01",
            "url": "https://example-trade.com/possible-love"}
        self.assertIsNone(bo.make_candidate(self.item, "cumulative_total", absurd, self.today),
            "a $95B 'total' for a two-day-old release is a unit misparse, not a gross")
        dust = {**absurd, "content": ("As of November 1, 2026, the worldwide total of "
                                      "Possible Love stands at $18.40.")}
        self.assertIsNone(bo.make_candidate(self.item, "cumulative_total", dust, self.today))

    def test_world_report_lands_in_the_kv_snapshot(self):
        now = dt.datetime(2026, 11, 1, 15, 0, tzinfo=dt.timezone.utc)  # 20:00 PKT
        manifest = {"selections": {"bollywood": [], "world": ["1483525"]}, "candidates": [
            {"id": "1483525", "title": "Possible Love", "industry": "world",
             "windows_to_refresh": ["cumulative_total"], "paired": {}}
        ]}
        writes = []

        def fake_gemini(prompt):
            candidates = __import__("json").loads(prompt.split("Candidates:\n", 1)[1])
            return {"reviews": [{"candidate_id": c["candidate_id"], "accepted": True,
                                  "quote": "The worldwide total for Possible Love stands at $18,400,000"}
                                 for c in candidates]}

        previous = {"schema_version": 1, "reports": {}, "selections": {"bollywood": [], "world": []}}
        with patch.dict(os.environ, {"TAVILY_API_KEY": "test-key", "CLOUDFLARE_API_TOKEN": "test-token"}), \
             patch.object(bo, "run_selector", return_value=manifest):
            summary = bo.run_refresh(tavily_fn=lambda query: [self.bom], gemini_fn=fake_gemini,
                kv_read=lambda: previous, kv_write=writes.append, now=now)
        self.assertEqual(summary["accepted"]["cumulative_total"], 1,
                         "the world lane must finally produce a report end to end")
        self.assertEqual(writes[0]["selections"]["world"], ["1483525"])
        report = writes[0]["reports"]["1483525"]["cumulative_total"]
        self.assertEqual(report["amount"], 18_400_000)
        self.assertEqual(report["currency"], "USD")
        self.assertEqual(report["scope"], "worldwide")
        self.assertEqual(report["as_of"], "2026-11-01")
        self.assertEqual(report["method"], "tavily_gemini")
        self.assertEqual(report["source_name"], "boxofficemojo.com")
        self.assertEqual(writes[0]["schema_version"], 1,
                         "the snapshot keeps the exact schema the worker route consumes")


class MojoDirectLaneTests(unittest.TestCase):
    """Mojo summary-block parser + stale candidate refresh (2026-12-21).

    Mojo reordered its summary block in late November 2026 (Worldwide
    first, Domestic/International below). The parser only looked above
    the Worldwide row, so every Mojo read returned None and the
    homepage World totals froze at their 2026-11-27 values while the
    snapshot timestamp kept updating."""

    def test_parser_reads_components_below_worldwide(self):
        # Current Mojo layout, as served 2026-12-21 (Heart of the Beast).
        html = ("<div>Worldwide</div><div>$195,790,758</div>"
                "<div>Domestic (</div><div>35.1%</div><div>)</div>"
                "<div>$68,681,218</div>"
                "<div>International (</div><div>64.9%</div><div>)</div>"
                "<div>$127,109,540</div>")
        self.assertEqual(bo.mojo_worldwide(html),
                         (68_681_218, 127_109_540, 195_790_758))

    def test_parser_still_reads_components_above_worldwide(self):
        html = ("<div>Domestic (55.1%)</div><div>$10,145,000</div>"
                "<div>International (44.9%)</div><div>$8,255,000</div>"
                "<div>Worldwide</div><div>$18,400,000</div>")
        self.assertEqual(bo.mojo_worldwide(html),
                         (10_145_000, 8_255_000, 18_400_000))

    def test_parser_rejects_components_that_do_not_sum(self):
        html = ("<div>Worldwide</div><div>$99,000,000</div>"
                "<div>Domestic</div><div>$10,000,000</div>"
                "<div>International</div><div>$8,000,000</div>")
        self.assertIsNone(bo.mojo_worldwide(html))

    def test_stale_mojo_candidate_refreshes_even_when_search_lane_alive(self):
        # Search succeeds but accepts nothing; the candidate's stored
        # Mojo total is weeks old. It must still be re-read — before
        # the fix this lane skipped whenever searches merely succeeded.
        now = dt.datetime(2026, 12, 21, 12, 0, tzinfo=dt.timezone.utc)
        manifest = {"selections": {"bollywood": [], "world": ["42"]},
                    "candidates": [{"id": "42", "title": "Fixture World Film",
                                    "industry": "world",
                                    "windows_to_refresh": ["cumulative_total"],
                                    "paired": {}}]}
        previous = {"schema_version": 1, "selections": {"bollywood": [], "world": []},
                    "reports": {"42": {"title": "Fixture World Film",
                                       "industry": "world",
                                       "cumulative_total": {
                                           "scope": "worldwide",
                                           "window": "cumulative_total",
                                           "method": "mojo_direct",
                                           "amount": 100_000_000,
                                           "currency": "USD",
                                           "as_of": "2026-11-27",
                                           "observed_date": "2026-11-27"}}}}
        fresh = {"scope": "worldwide", "window": "cumulative_total",
                 "method": "mojo_direct", "amount": 110_000_000,
                 "currency": "USD", "as_of": "2026-12-21",
                 "observed_date": "2026-12-21",
                 "observed_at": "2026-12-21T12:00:00Z"}
        writes = []
        with patch.dict(os.environ, {"TAVILY_API_KEY": "test-key",
                                     "CLOUDFLARE_API_TOKEN": "test-token"}), \
             patch.object(bo, "run_selector", return_value=manifest), \
             patch.object(bo, "mojo_direct_metric", return_value=fresh) as mojo:
            summary = bo.run_refresh(tavily_fn=lambda query: [],
                                     gemini_fn=lambda prompt: {"reviews": []},
                                     kv_read=lambda: previous,
                                     kv_write=writes.append, now=now)
        self.assertTrue(mojo.called,
                        "a stale Mojo total on a selected title is re-read")
        self.assertEqual(summary["search_health"]["mojo_fills"], 1)
        self.assertEqual(
            writes[0]["reports"]["42"]["cumulative_total"]["amount"],
            110_000_000)


class TotalDeltaTests(unittest.TestCase):
    """Differencing of verified cumulative totals (2026-11-09): the only
    honest worldwide 2-day/7-day source, since no free daily worldwide
    series exists anywhere."""

    def _report(self, amount, observed_at, industry="world"):
        return {"title": "Fixture World Film", "industry": industry,
                "cumulative_total": {
                    "scope": "worldwide", "window": "cumulative_total",
                    "method": "mojo_direct", "amount": amount, "currency": "USD",
                    "observed_at": observed_at, "observed_date": "2026-11-09",
                    "source_name": "boxofficemojo.com",
                    "source_url": "https://www.boxofficemojo.com/title/tt0000001/",
                    "source_title": "Fixture World Film - Box Office Mojo"}}

    def test_deltas_derived_from_verified_total_history(self):
        reports = {"42": self._report(188_676_594, "2026-11-09T11:12:50Z")}
        history_in = {"42": [{"date": "2026-11-02", "amount": 100_000_000},
                             {"date": "2026-11-07", "amount": 150_000_000}]}
        history, counts = bo.update_total_history(
            reports, history_in, "2026-11-09", "2026-11-09", "2026-11-09T11:12:50Z")
        week = reports["42"]["last_7_days"]
        self.assertEqual(week["amount"], 88_676_594)
        self.assertEqual(week["method"], "mojo_total_delta")
        self.assertEqual(week["period_start"], "2026-11-03")
        self.assertEqual(week["period_end"], "2026-11-09")
        self.assertEqual(week["as_of"], "2026-11-09")
        two = reports["42"]["last_2_days"]
        self.assertEqual(two["amount"], 38_676_594)
        self.assertEqual(two["period_start"], "2026-11-08")
        self.assertEqual(counts, {"last_2_days": 1, "last_7_days": 1})
        self.assertEqual(history["42"][-1], {"date": "2026-11-09", "amount": 188_676_594})

    def test_delta_never_overrides_directly_evidenced_window(self):
        report = self._report(188_676_594, "2026-11-09T11:12:50Z")
        direct = {"scope": "worldwide", "window": "last_7_days", "method": "tavily_gemini",
                  "amount": 123}
        report["last_7_days"] = direct
        reports = {"42": report}
        _, counts = bo.update_total_history(
            reports, {"42": [{"date": "2026-11-02", "amount": 100_000_000}]},
            "2026-11-09", "2026-11-09", "2026-11-09T11:12:50Z")
        self.assertIs(reports["42"]["last_7_days"], direct)
        self.assertEqual(counts["last_7_days"], 0)

    def test_stale_endpoint_and_flat_total_emit_nothing(self):
        reports = {"42": self._report(150_000_000, "2026-11-05T10:00:00Z")}
        history, counts = bo.update_total_history(
            reports, {"42": [{"date": "2026-11-02", "amount": 100_000_000}]},
            "2026-11-09", "2026-11-09", "2026-11-09T11:12:50Z")
        self.assertNotIn("last_7_days", reports["42"])
        self.assertEqual(history["42"][-1]["date"], "2026-11-05")
        flat = {"43": self._report(150_000_000, "2026-11-09T11:12:50Z")}
        bo.update_total_history(
            flat, {"43": [{"date": "2026-11-07", "amount": 150_000_000}]},
            "2026-11-09", "2026-11-09", "2026-11-09T11:12:50Z")
        self.assertNotIn("last_2_days", flat["43"])

    def test_ancient_baseline_and_bollywood_are_ignored(self):
        reports = {"42": self._report(188_676_594, "2026-11-09T11:12:50Z"),
                   "77": self._report(50_000_000, "2026-11-09T11:12:50Z",
                                      industry="bollywood")}
        bo.update_total_history(
            reports, {"42": [{"date": "2026-10-20", "amount": 90_000_000}],
                      "77": [{"date": "2026-11-02", "amount": 10_000_000}]},
            "2026-11-09", "2026-11-09", "2026-11-09T11:12:50Z")
        self.assertNotIn("last_7_days", reports["42"])
        self.assertNotIn("last_7_days", reports["77"])

    def test_stale_world_reports_runner_case(self):
        # Runner 2026-11-17: dropped out of the selection, report carried
        # forward with a 2026-11-14 Mojo total, history frozen at one point.
        def stale_report(observed_date, method="mojo_direct", industry="world"):
            report = self._report(18_892_904, "2026-11-14T04:55:00Z", industry)
            report["cumulative_total"]["method"] = method
            report["cumulative_total"]["observed_date"] = observed_date
            return report
        reports = {
            "1377237": stale_report("2026-11-14"),          # Runner: stale
            "1283515": stale_report("2026-11-17"),          # Verity: fresh
            "1562642": stale_report("2026-11-15"),          # Ghost: stale
            "656908": stale_report("2026-11-14", industry="bollywood"),
            "999": stale_report("2026-11-14", method="paired_components"),
        }
        picked = bo.stale_world_reports(reports, {"1283515"}, "2026-11-17", 4)
        self.assertEqual(picked, [("2026-11-14", "1377237"),
                                  ("2026-11-15", "1562642")])
        # Cap: oldest first.
        self.assertEqual(
            bo.stale_world_reports(reports, set(), "2026-11-17", 1),
            [("2026-11-14", "1377237")])
        # A candidate is never picked, even when stale.
        self.assertNotIn(
            ("2026-11-14", "1377237"),
            bo.stale_world_reports(reports, {"1377237"}, "2026-11-17", 4))


if __name__ == "__main__":
    unittest.main(verbosity=2)
