#!/usr/bin/env python3
"""Offline checks for the chunked articles store (2026-12-21 split).

Run: python3 scripts/test_articles_store.py
"""
import json
import os
import shutil
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import articles_store  # noqa: E402

LIMIT = 25 * 1024 * 1024  # Cloudflare per-asset limit


def main():
    root = tempfile.mkdtemp(prefix="fa-articles-store-")
    try:
        os.makedirs(os.path.join(root, "js"))
        data = {f"id{i:05d}": {"id": f"id{i:05d}", "type": "news",
                               "headline": f"Story {i}",
                               "body": [{"h": "H", "p": ["x" * 500]}]}
                for i in range(2000)}
        # Legacy single file is read back (migration path).
        with open(os.path.join(root, "js", "articles-data.js"),
                  "w", encoding="utf-8") as f:
            f.write("window.FA_ARTICLES = "
                    + json.dumps(data, separators=(",", ":")) + ";\n")
        assert articles_store.read_articles(root) == data
        # Write chunks: legacy removed, round-trip identical, each
        # chunk well under the asset limit, buckets balanced.
        assert articles_store.write_articles(root, data) is True
        assert not os.path.exists(
            os.path.join(root, "js", "articles-data.js"))
        assert articles_store.read_articles(root) == data
        sizes = []
        for rel in articles_store.CHUNK_RELPATHS:
            size = os.path.getsize(os.path.join(root, rel))
            assert 0 < size < LIMIT // 4, (rel, size)
            sizes.append(size)
        assert max(sizes) < 2 * min(sizes), sizes
        # Rewriting the same map is a no-op (no hourly churn).
        assert articles_store.write_articles(root, data) is False
        # One new article rewrites only its own chunk.
        before = {rel: open(os.path.join(root, rel), "rb").read()
                  for rel in articles_store.CHUNK_RELPATHS}
        data["newone"] = {"id": "newone", "type": "news",
                          "headline": "Fresh"}
        assert articles_store.write_articles(root, data) is True
        changed = [rel for rel in articles_store.CHUNK_RELPATHS
                   if open(os.path.join(root, rel), "rb").read()
                   != before[rel]]
        assert len(changed) == 1, changed
        assert articles_store.read_articles(root) == data
        # Empty/missing store reads as {} and exists-check is honest.
        empty = tempfile.mkdtemp(prefix="fa-articles-empty-")
        try:
            assert articles_store.read_articles(empty) == {}
            assert articles_store.articles_exist(empty) is False
            assert articles_store.articles_exist(root) is True
        finally:
            shutil.rmtree(empty, ignore_errors=True)
        print("articles_store: legacy read, chunked round-trip, "
              "balanced sizes, no-op rewrite, single-chunk update "
              "all passed")
        return 0
    finally:
        shutil.rmtree(root, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
