#!/usr/bin/env python3
"""Regression test: duplicate article headlines must not block deploys.

2026-12-29: two article slugs carried the identical headline, so the
generated js/seo-news chunks held the same compacted title twice and
test_sitewide_seo_metadata failed, blocking deploy.yml. seo_assets now
dedupes by headline (newest kept) before generating any SEO output.
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import scripts.seo_assets as seo  # noqa: E402

articles = {
    "old1": {"headline": "King Shatters Christmas Box Office Records",
             "published": "2026-12-26T17:44:56+05:30"},
    "new1": {"headline": "King Shatters Christmas Box Office Records",
             "published": "2026-12-29T04:26:30Z"},
    # Same headline modulo case/whitespace is still a duplicate title.
    "case1": {"headline": "  king shatters christmas box office records ",
              "published": "2026-12-27T00:00:00Z"},
    "solo": {"headline": "A Different Story Entirely",
             "published": "2026-12-28T00:00:00Z"},
    # Empty headlines share the "Entertainment Update" fallback title.
    "empty1": {"headline": "", "published": "2026-12-20T00:00:00Z"},
    "empty2": {"headline": None, "published": "2026-12-21T00:00:00Z"},
}

deduped, dropped = seo.dedupe_articles_by_headline(articles)
assert sorted(deduped) == ["empty2", "new1", "solo"], sorted(deduped)
assert dropped == ["case1", "empty1", "old1"], dropped

titles = [seo.news_title(e.get("headline")) for e in deduped.values()]
assert len(titles) == len({t.casefold() for t in titles}), titles

# No duplicates -> nothing dropped, map unchanged.
clean = {"a": {"headline": "One", "published": "2026-01-01"},
         "b": {"headline": "Two", "published": "2026-01-02"}}
deduped, dropped = seo.dedupe_articles_by_headline(clean)
assert deduped == clean and dropped == []

print("test_seo_news_dedupe: ok")
