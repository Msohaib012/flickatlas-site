#!/usr/bin/env python3
"""Apply the auto-pipeline Gemini batch to the live site files.

Reads out/gemini-batch.json (from scripts/gemini_batch.py) and:
  1. Appends each article to js/articles-data.js (window.FA_ARTICLES),
     id = FNV-1a of the source link, base-36 — the same id the site's
     news-item page and feed use. Skips ids already present. Every
     record carries "keywords" (4-5 trending search phrases, written
     by Gemini at write time in scripts/gemini_batch.py); when a draft
     arrives without them, they are derived from the article's own
     entities — the record NEVER has empty keywords (owner order
     2026-10-28).
  2. Merges box-office rows into js/daywise-data.js (window.FA_DAYWISE):
     keyed by TMDB id; a row for the same film+day is UPDATED (a correction
     replaces the old number, it never creates a second post/row), otherwise
     appended — except an update that equals the row's stored overseas
     figure is skipped (overseas-column misread, fix 2026-11-12), and an
     update never moves the stored date of a finalized day. Collection is USD (converted in gemini_batch.py at 94.65).
     Rows come from out/gemini-batch.json ("box_office") and, when present,
     out/boxoffice-backfill.json (one-time backfill over old articles).
     Every row passes boxoffice_extract.validate_box_row() before it is
     merged (advance/pre-sales, invalid date, future date, unreleased
     film) — the merge is the last gate; every rejection is logged.
  3. Writes out/auto-feed.json — feed entries for the new articles, which
     scripts/convert-news.py merges into api-news.json (same shape as the
     panel's publish-export feed).
  4. Fills the article_id back into out/processed.json for the fingerprints
     this batch processed.

Usage: apply-auto.py
Exits 0; prints what it did. Writes files only when something changed.
"""
import json
import os
import re
import sys
import time

# Sibling module: the shared box-office row gate (validate_box_row).
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import boxoffice_extract
from news_scope import off_topic_reason

try:
    # Per-run record for the stats dashboard (out/step-runs.json).
    # A missing/broken helper must never break this script.
    import step_runs
except Exception:  # noqa: BLE001 - record helper is best-effort
    step_runs = None

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "out")


def fnv1a(text):
    h = 0x811C9DC5
    for ch in str(text or ""):
        h ^= ord(ch)
        h = (h * 0x01000193) & 0xFFFFFFFF
    digits = "0123456789abcdefghijklmnopqrstuvwxyz"
    if h == 0:
        return "0"
    out = ""
    while h:
        h, r = divmod(h, 36)
        out = digits[r] + out
    return out


def read_js_map(path, var):
    """Parse `window.VAR = {...};` into a dict. Returns {} if missing."""
    if not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as f:
        raw = f.read()
    start = raw.index("{")
    end = raw.rindex("}")
    return json.loads(raw[start:end + 1])


def write_js_map(path, var, data, header):
    # Compact separators, never indent: js/articles-data.js crossed
    # Cloudflare's 25 MiB per-asset limit pretty-printed (2026-12-16,
    # deploy HTTP 400 code 10304); compact keeps it deployable.
    content = (header + f"\nwindow.{var} = " +
               json.dumps(data, ensure_ascii=False,
                          separators=(",", ":")) + ";\n")
    existing = ""
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            existing = f.read()
    if existing == content:
        return False
    with open(path, "w", encoding="utf-8") as f:
        f.write(content)
    return True


def parse_ts(published):
    from datetime import datetime, timezone
    if not published:
        return int(time.time() * 1000)
    s = str(published).strip()
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return int(time.time() * 1000)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return int(dt.timestamp() * 1000)


# ---------------------------------------------------------------- keywords
# Field contract (owner order 2026-10-28; shared with the frontend and
# scripts/refresh-keywords.py): every article record carries "keywords",
# an array of 4-5 plain strings — trending search phrases for THIS story.
# MIRRORED from scripts/gemini_batch.py — keep the three copies in sync.
KEYWORDS_WANT = 5
KEYWORDS_MIN = 4


def clean_keyword_phrase(value):
    """One keyword phrase: plain text, no URLs, no markup, <= 80 chars."""
    s = re.sub(r"\s+", " ", str(value or "")).strip()
    if not s or len(s) > 80 or "http" in s.lower() or "<" in s:
        return ""
    return s


def derive_keywords_from_entities(entities, headline=""):
    """Keywords derived from an article's own entities (no Gemini call).
    Plain names first (people, then titles), then specific "{person}
    {title}" combos — never generic suffixes. Falls back to the
    headline's capitalised name sequences, then the headline itself,
    so the result is never empty when a headline exists."""
    ents = entities or {}
    people = [clean_keyword_phrase(p)
              for p in (ents.get("people") or [])]
    titles = [clean_keyword_phrase(t)
              for t in (ents.get("titles") or [])]
    out = []
    for name in people[:2] + titles[:2]:
        if name and name.lower() not in {o.lower() for o in out}:
            out.append(name)
    for p in people[:2]:
        for t in titles[:1]:
            combo = clean_keyword_phrase(f"{p} {t}")
            if combo and combo.lower() not in {o.lower() for o in out}:
                out.append(combo)
            if len(out) >= KEYWORDS_WANT:
                break
        if len(out) >= KEYWORDS_WANT:
            break
    if len(out) < KEYWORDS_MIN:
        # Headline's leading entity first ("Jailer 2", "Doosra") —
        # the capitalised-sequence scan below would return a generic
        # phrase such as "Box Office Collection" instead.
        lead = re.match(r"([A-Z][a-z]+(?:\s+\d+)?)", headline or "")
        if lead and lead.group(1).lower() not in {
                "the", "a", "an", "in", "on", "at", "to", "of", "for",
                "new", "latest", "top", "first", "big", "breaking"}:
            s = clean_keyword_phrase(lead.group(1))
            if s and s.lower() not in {o.lower() for o in out}:
                out.append(s)
    if len(out) < KEYWORDS_MIN:
        seqs = re.findall(
            r"\b([A-Z][a-z]+(?:\s+(?:[A-Z][a-z]+|De|Di|Da|Van|Von)){1,2})\b",
            headline or "")
        for s in seqs:
            s = clean_keyword_phrase(s)
            if s and s.lower() not in {o.lower() for o in out}:
                out.append(s)
            if len(out) >= KEYWORDS_MIN:
                break
    if not out and headline:
        h = clean_keyword_phrase(headline)
        if h:
            out.append(h)
    return out[:KEYWORDS_WANT]


def normalize_keywords(article):
    """A batch article's keywords, cleaned and guaranteed non-empty.
    Keeps Gemini's phrases (first 5, deduped), tops up from the
    article's own entities when fewer than 4 survive, and falls back
    to entities-only when the batch carried nothing usable."""
    raw = article.get("keywords") or []
    out = []
    for kw in raw if isinstance(raw, list) else []:
        s = clean_keyword_phrase(kw)
        if s and s.lower() not in {o.lower() for o in out}:
            out.append(s)
        if len(out) >= KEYWORDS_WANT:
            break
    if len(out) < KEYWORDS_MIN:
        for s in derive_keywords_from_entities(
                article.get("entities") or {},
                article.get("headline") or ""):
            if s.lower() not in {o.lower() for o in out}:
                out.append(s)
            if len(out) >= KEYWORDS_WANT:
                break
    return out


def apply_box_row_update(hit, entry, title, day):
    """Apply a re-extracted box-office row to an existing day row.

    Returns True when the stored row changed. Guards (fix 2026-11-12):
    (a) a re-extraction that equals the row's own stored overseas
    figure is rejected — the extractor sometimes reads the overseas
    column as India Net (Ramayana Day 7 went $7,464,342 / Rs 70.65 Cr
    -> $2,641,310, exactly the stored overseas value, on the
    2026-11-12 16:48 PKT run); the update is skipped and logged, and
    a real revision goes through out/boxoffice-corrections.json.
    (b) the date of a finalized day never moves on a re-extraction —
    the same bad read re-dated Day 7 to 2026-11-12; a wrong date is
    likewise fixed via the corrections file.
    """
    if hit.get("collection") == entry["collection"]:
        return False
    if (isinstance(hit.get("overseas"), (int, float))
            and entry["collection"] == hit["overseas"]):
        print(f"box office: update skipped ({title} Day {day}): "
              f"${entry['collection']} equals the stored overseas "
              f"figure — likely the overseas column, not India Net")
        return False
    hit["collection"] = entry["collection"]
    return True


def main():
    batch_path = os.path.join(OUT_DIR, "gemini-batch.json")
    if os.path.exists(batch_path):
        with open(batch_path, encoding="utf-8") as f:
            batch = json.load(f)
    else:
        batch = {}
        print("apply-auto: no gemini-batch.json, batch empty")
    articles = batch.get("articles") or []
    box_rows = batch.get("box_office") or []
    # One-time backfill (scripts/backfill_boxoffice.py): rows extracted
    # from articles already published. Merged by the same section-2 rules
    # below (same film+day updates, never duplicated, never zero).
    bf_path = os.path.join(OUT_DIR, "boxoffice-backfill.json")
    if os.path.exists(bf_path):
        with open(bf_path, encoding="utf-8") as f:
            bf_rows = json.load(f).get("box_office") or []
        if bf_rows:
            print(f"box office: +{len(bf_rows)} backfill rows from {bf_path}")
            box_rows = box_rows + bf_rows
    if not articles and not box_rows:
        print("apply-auto: batch empty, nothing to do")
        return 0

    # ---- 1. articles -> js/articles-data.js
    art_path = os.path.join(ROOT, "js", "articles-data.js")
    existing = read_js_map(art_path, "FA_ARTICLES")
    feed = []
    added, skipped = 0, 0
    for a in articles:
        # Scope gate — merge last gate hai: off-topic headline
        # articles-data.js me kabhi nahi likhi jayegi, chahe upar
        # ke kisi stage se nikal aayi ho. Har rejection log hoti hai.
        scope_reason = off_topic_reason(a.get("headline"))
        if scope_reason:
            print(f"articles: scope gate rejected ({scope_reason}): "
                  f"{(a.get('headline') or '')[:80]}")
            skipped += 1
            continue
        url = (a.get("source_url") or "").strip()
        if not url:
            skipped += 1
            continue
        aid = fnv1a(url)
        if aid in existing:
            skipped += 1
            continue
        body = a.get("body") or []
        # body must be [{h, p:[...]}]; drop malformed sections
        body = [{"h": s.get("h", ""), "p": [str(x) for x in (s.get("p") or [])]}
                for s in body if isinstance(s, dict) and s.get("h")]
        if not body:
            skipped += 1
            continue
        existing[aid] = {
            "id": aid,
            "type": "news",
            "headline": a.get("headline") or "",
            "dek": a.get("dek") or "",
            "body": body,
            "facts": [str(x) for x in (a.get("facts") or [])],
            "entities": a.get("entities") or {"titles": [], "people": []},
            # Keywords at write time: Gemini's phrases from the batch,
            # normalised here (entities fallback) — never empty.
            "keywords": normalize_keywords(a),
            # spec §5: carry the pipeline's images through verbatim
            # (url/caption/source only); articles without one get [].
            "images": [{"url": str(im.get("url") or ""),
                        "caption": str(im.get("caption") or ""),
                        "source": str(im.get("source") or "")}
                       for im in (a.get("images") or [])
                       if isinstance(im, dict) and im.get("url")],
            "published": a.get("published") or time.strftime(
                "%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        feed.append({
            "id": aid,
            "title": a.get("headline") or "",
            "link": url,
            "source": a.get("source") or "",
            "ts": parse_ts(a.get("published")),
        })
        # record the article id against this batch's processed fingerprints
        a["_article_id"] = aid
        added += 1
    art_changed = write_js_map(
        art_path, "FA_ARTICLES", existing,
        "/* FlickAtlas — published articles. GENERATED by the auto-pipeline "
        "(scripts/gemini_batch.py + scripts/apply-auto.py) and the panel "
        "publish-export — do not edit by hand. */")
    print(f"articles: +{added} new, {skipped} skipped (already present/malformed)")
    # Homepage subset (js/home-articles-data.js) tracks articles-data.js:
    # the homepage loads only the slim newest-120 file, never the full
    # one (scripts/home_articles.py). Best-effort — the hourly workflow
    # rebuilds the subset before commit regardless; a failure here must
    # not break the publish.
    try:
        import home_articles
        home_articles.write_home_articles(ROOT, existing)
    except Exception as e:  # noqa: BLE001
        print(f"home-articles: WARNING subset rebuild failed: {e}")

    # ---- 2. box office -> js/daywise-data.js
    # Published titles (for the row guard): tmdb_id -> entry, and
    # source_url -> batch article (for the advance/pre-sales check).
    # The merge is the LAST gate before daywise-data.js: a bogus row
    # must never be written here even if the producer let it through.
    # Two bogus rows went live 2026-10-26 that way (Ramayana Day 1
    # pre-sales for an unreleased film; Drishyam Day 24 with date
    # "2026-00-00"). Every rejection is logged, never silent.
    published = boxoffice_extract.load_published(ROOT)
    by_tmdb = {e["tmdb_id"]: e for e in published.values()}
    by_url = {}
    for a in articles:
        u = (a.get("source_url") or "").strip()
        if u:
            by_url[u] = a
    day_path = os.path.join(ROOT, "js", "daywise-data.js")
    daywise = read_js_map(day_path, "FA_DAYWISE")
    bo_added, bo_updated = 0, 0
    for row in box_rows:
        tid = str(row.get("tmdb_id") or "").strip()
        day = row.get("day")
        if not tid or not day:
            continue
        pub = by_tmdb.get(tid)
        if pub is None:
            print(f"box office: row rejected ({tid} Day {day}): "
                  f"film not published")
            continue
        art = by_url.get((row.get("article_url") or "").strip())
        ok, reason = boxoffice_extract.validate_box_row(row, pub,
                                                        article=art)
        if not ok:
            print(f"box office: row rejected ({pub['title']} "
                  f"Day {day}): {reason}")
            continue
        rows = daywise.setdefault(tid, [])
        entry = {"date": row.get("date") or "",
                 "day": f"Day {int(day)}",
                 "collection": int(row.get("collection_usd") or 0)}
        hit = None
        for r in rows:
            if r.get("day") == entry["day"]:
                hit = r
                break
        if hit is not None:
            if apply_box_row_update(hit, entry, pub["title"], day):
                bo_updated += 1
        else:
            rows.append(entry)
            rows.sort(key=lambda r: int(re.sub(r"\D", "", r.get("day", "0")) or 0))
            bo_added += 1
    day_changed = write_js_map(
        day_path, "FA_DAYWISE", daywise,
        "/* FlickAtlas — day-wise box office data. GENERATED by the "
        "auto-pipeline (scripts/gemini_batch.py + scripts/apply-auto.py) "
        "from reconciled post data — do not edit by hand. Keyed by TMDB "
        "movie id; collection = USD for the day. */")
    print(f"box office: +{bo_added} new rows, {bo_updated} updated rows")

    # ---- 3. feed entries for convert-news.py
    feed_path = os.path.join(OUT_DIR, "auto-feed.json")
    if feed:
        with open(feed_path, "w", encoding="utf-8") as f:
            json.dump({"feed": feed}, f, ensure_ascii=False, indent=1)
        print(f"auto-feed: {len(feed)} entries -> {feed_path}")

    # ---- 4. fill article ids back into processed.json
    proc_path = os.path.join(OUT_DIR, "processed.json")
    if os.path.exists(proc_path) and added:
        with open(proc_path, encoding="utf-8") as f:
            processed = json.load(f)
        changed = False
        for a in articles:
            aid = a.get("_article_id")
            url = (a.get("source_url") or "").strip()
            if not aid or not url:
                continue
            for fp, rec in processed.items():
                if rec.get("url") == url and not rec.get("article_id"):
                    rec["article_id"] = aid
                    changed = True
        if changed:
            with open(proc_path, "w", encoding="utf-8") as f:
                json.dump(processed, f, ensure_ascii=False, indent=1)
            print("processed.json: article ids filled in")

    print(f"articles file changed: {art_changed} | daywise changed: {day_changed}")
    if step_runs is not None:
        reason = None
        if added == 0 and bo_added == 0 and bo_updated == 0:
            reason = "no-new-data"
        step_runs.record(
            "apply_auto", status="success",
            checked={"candidates": len(articles) + len(box_rows),
                     "detail": "draft articles + box-office rows from "
                               "out/gemini-batch.json"},
            changed={"added": [a.get("headline") or ""
                               for a in articles if a.get("_article_id")],
                     "updated": [],
                     "count": added + bo_added + bo_updated,
                     "detail": "+%d articles, +%d box-office rows, "
                               "%d rows updated"
                               % (added, bo_added, bo_updated)},
            reason=reason)
    return 0


if __name__ == "__main__":
    sys.exit(main())



