#!/usr/bin/env python3
"""Apply the panel publish-export payload to the articles chunks.

Usage: apply-publish.py <export.json> <js/articles-data.js>
- export.json is the panel's POST /api/assistant/publish-export response:
  {ok, count, migrated, ids, content} where content is the full
  window.FA_ARTICLES = {...} file.
- The second argument is the legacy single-file path; only its repo
  root is used. The map is written chunked (js/articles-data-1..8.js)
  via scripts/articles_store.py — the single file grew toward
  Cloudflare's 25 MiB per-asset limit (25,107,538 B on 2026-12-21).
- Writes only when the article map actually changed.
- When count is 0 / content is empty, leaves the existing map untouched.
- Exits 0 in all non-error cases; prints what it did.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import articles_store  # noqa: E402


def main():
    export_path, target_path = sys.argv[1], sys.argv[2]
    with open(export_path, encoding="utf-8") as f:
        payload = json.load(f)
    content = payload.get("content") or ""
    count = payload.get("count") or 0
    if not payload.get("ok") or not content:
        print(f"publish export: nothing to publish (count={count})")
        return 0
    try:
        start = content.index("{")
        end = content.rindex("}")
        data = json.loads(content[start:end + 1])
    except (ValueError, json.JSONDecodeError) as e:
        print(f"publish export: WARNING could not parse content: {e}")
        return 0
    root = os.path.dirname(os.path.dirname(os.path.abspath(target_path)))
    if articles_store.read_articles(root) == data:
        print(f"publish export: no change ({count} approved articles)")
        return 0
    articles_store.write_articles(root, data)
    print(f"publish export: wrote articles chunks "
          f"({count} approved articles, "
          f"migrated={payload.get('migrated', 0)}, "
          f"ids={len(payload.get('ids') or [])})")
    # Homepage subset (js/home-articles-data.js) tracks the articles
    # map: the homepage loads only the slim newest-120 file, never the
    # full one (scripts/home_articles.py). Best-effort — the hourly
    # workflow rebuilds the subset before commit regardless.
    try:
        import home_articles
        home_articles.write_home_articles(root, data)
    except Exception as e:  # noqa: BLE001
        print(f"home-articles: WARNING subset rebuild failed: {e}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
