/* FlickAtlas — homepage (PUBLISHED-ONLY, 2026-10-25): every movie/TV
   section reads window.FA_PUBLISHED (the pipeline-written catalogue of
   titles sohaib chose to publish) and NEVER fetches a live TMDB
   catalogue for its items. Hero = FA_DAYWISE box office + the published
   title's baked-in art. News = /api/news (the same feed /news renders).
   Celebrity Today =
   FA_CELEBRITY_TODAY. Sections with zero published items render nothing
   — no empty shell, no TMDB fallback. K-Drama is gone from this page. */
(async function () {
  UI.mountChrome("");
  const main = document.getElementById("app");
  UI.setSEO({
    title: "Bollywood, World Cinema & Box Office | FlickAtlas",
    desc: "Explore Bollywood and Indian cinema, World Cinema, Pakistani dramas, reported box office, OTT availability, release dates and entertainment news.",
    path: "/",
    /* SEO audit 2026-10-28 (claude-seo): no jsonld here — the home shell
       already carries the WebSite block WITH SearchAction; the JS copy
       added a second WebSite block without it. */
  });

  main.innerHTML = `<div class="wrap">
    <div class="sk" style="height:340px;border-radius:22px;margin:26px 0 8px"></div>
    <section class="section"><div class="section-head"><h2>Spotlight</h2></div>
      <div class="scroller">${UI.skelCards(6)}</div></section>
  </div>`;

  /* Category transitions follow the user's Pakistan-local date. Box-office
     reports keep their separately defined India (IST) reporting day. */
  const today = UI.todayPKT();
  const todayIST = UI.todayIST();
  const cutoff = UI.freshCutoff();
  /* Article data for the homepage rails (news thumbnails, the Drama
     Episodes rail, trending-topic vetting): index.html loads the slim
     subset js/home-articles-data.js (window.FA_HOME_ARTICLES — newest
     120 articles + newest 40 episode posts, no body/facts;
     scripts/home_articles.py) instead of the full
     2.8 MB js/articles-data.js, which used to block every rail on a
     slow connection. Fall back to the full map when the subset file
     is absent, and to {} when neither loaded: the article-dependent
     rails then degrade (thumbnail-less news cards, no episode rail)
     without breaking the other rails. */
  let HOME_ARTICLES = window.FA_HOME_ARTICLES || window.FA_ARTICLES || {};
  /* Audit fix: the outer catch used to wipe the whole rendered homepage
     whenever a post-render step threw. `rendered` tracks whether the page
     is already on screen — once it is, a wiring failure is non-fatal. */
  let rendered = false;
  const homeBoxOfficeSnapshotPromise = window.FAHomeBoxOffice
    ? window.FAHomeBoxOffice.loadSnapshot()
    : Promise.resolve({ schema_version: 1, selections: { bollywood: [], world: [] }, reports: {} });
  try {
    /* ---------- published data (single source of truth) ----------
       FA_PUBLISHED is written by the pipeline (js/published-titles.js),
       keyed by TMDB id. Guarded: an absent file means "nothing published
       yet", never a crash and never a live TMDB fetch. Sort: newest
       first by RELEASE/AIR DATE desc (user order 2026-10-26 — the latest
       release leads, then going back); published_at only breaks ties.
       Each section shows the first HOME_LIMITS items of its See All
       page's ordered list (no distinct-title skipping, no one-item
       rails). */
    const pubAll = () => Object.values(window.FA_PUBLISHED || {});
    const typeOf = (x) => (x && (x.type || x.media_type)) || "movie";
    const dateOf = (x) => typeOf(x) === "tv" ? (x.first_air_date || "") : ((UI.industryOf(x) === "pakistani" && x.pakistan_theatrical_release_date && x.pakistan_release_source) ? x.pakistan_theatrical_release_date : (x.release_date || ""));
    const byNewest = (a, b) => dateOf(b).localeCompare(dateOf(a)) || (b.published_at || "").localeCompare(a.published_at || "");
    const byOldest = (a, b) => dateOf(a).localeCompare(dateOf(b)) || (a.published_at || "").localeCompare(b.published_at || "");
    /* A future festival premiere can appear in Coming Soon while its date
       is still ahead; once that date passes it is no longer upcoming and
       does not masquerade as a theatrical release in Spotlight. */
    const isFestivalOnly = (x) => x && x.date_kind === "festival";
    const isReleased = (x) => { const d = dateOf(x); return !!d && d <= today && !isFestivalOnly(x); };
    const isUpcoming = (x) => { const d = dateOf(x); return !!d && d > today; };
    const freshReleased = (x) => isReleased(x) && UI.isFresh(x);
    /* Spotlight recency (2026-10-28, user report: 2023/2025 titles on the
       rail): "Movies running now" is a 60-day window — a theatrical run
       is ~8 weeks, and the section's own sub-text promises "running now".
       Live counts 2026-10-28 (released on/before today): Bollywood 12 of
       14 in window (drops The Last Ride 2025-07-05, Sumo Didi 2023-10-27),
       World 28 of 33. After the standing streaming-only exclusion the
       Bollywood rail shows 8 (Gajab Raat, Reporting Live, Lust Stories 3
       and Gandhari are streaming-only) and the World rail stays full at
       12 — 8 is the true count of theatrically-running Bollywood movies
       today; no window can make it 12 without breaking the streaming-only
       exclusion or re-adding old titles. A 90-day window keeps the same
       titles (nothing sits between 2026-07-30 and 2026-08-29); 60 days is
       the tighter "running now" reading. The retained pool is ordered by
       release date newest-first; festival and streaming-only exclusions
       remain in effect. */
    const SPOTLIGHT_WINDOW_DAYS = 60;
    const spotlightCutoff = (() => {
      const d = new Date(today + "T00:00:00Z");
      d.setUTCDate(d.getUTCDate() - SPOTLIGHT_WINDOW_DAYS);
      return d.toISOString().slice(0, 10);
    })();
    const inSpotlightWindow = (x) => { const d = dateOf(x); return !!d && d >= spotlightCutoff; };
    /* Industry rule (owner order 2026-10-28): Bollywood = ALL Indian
       titles, World Cinema = only international — via the canonical
       UI.industryOf(), never the baked `industry` (the seeder filed
       non-Hindi Indian titles as "world"). */
    const inIndustry = (x, industry) => UI.industryOf(x) === industry;

    /* Published titles for a homepage rail, by kind + industry. Returns
       the FULL ordered pool (no slice, no distinct filtering) — the caller
       slices HOME_LIMITS items off the front.
       kind "spotlight": movies released in the last 60 days, newest
         release date first.
       kind "soon": future-dated movies only, nearest release date first.
       kind "calendar": future-dated movies + TV, oldest date first. */
    /* Homepage limits (2026-10-26, homepage/See-All match): every section
       shows the FIRST N items of the exact ordered list its See All page
       shows — no distinct-title skipping, no one-item rails. The See All
       page lists the full pool in the same order. */
    /* Spotlight shows its recent-release pool in chronological order;
       it is not artificially capped, so newly released titles retain
       their correct date position at the end of the ordered rail. */
    /* OTT limit (2026-10-28, owner order): the homepage OTT rails show
       AT LEAST as many titles as the homepage movies rail (Spotlight,
       12 cards) — the old ott:7 cap bound the rails before the data did. */
    const HOME_LIMITS = { soon: 20, calendar: 10, trending: 15, boxoffice: 8, news: 15, dramas: 14, ott: 20, topRated: 20 };
    /* Trending News desktop count (owner order 2026-11-02): the
       .editorial-grid is 3 columns at min-width:1000px (css/style.css),
       where HOME_LIMITS.news = 7 leaves the last row with two empty
       slots — on desktop show 9 (3 full rows) so no space sits empty.
       Below 1000px the limit stays HOME_LIMITS.news (7); mobile is
       unchanged. The query mirrors the grid's own widest breakpoint;
       homeNewsLimit() is read at every grid render, and fillHomeNews
       re-renders when the viewport crosses the breakpoint (the same
       matchMedia change pattern as the footer in js/ui.js). */
    const HOME_NEWS_DESKTOP_LIMIT = 15;
    const HOME_NEWS_DESKTOP_MQ = "(min-width: 1000px)";
    const homeNewsLimit = () => (typeof window !== "undefined" && window.matchMedia && window.matchMedia(HOME_NEWS_DESKTOP_MQ).matches)
      ? HOME_NEWS_DESKTOP_LIMIT : HOME_LIMITS.news;
    /* Coming Soon order (shared with /most-awaited): only future-dated
       movies enter; sort by nearest release date, then use stable ratings
       and title tie-breaks for entries sharing the same date. */
    const byComingSoon = (a, b) => dateOf(a).localeCompare(dateOf(b))
        || (b.popularity || 0) - (a.popularity || 0)
        || (b.vote_count || 0) - (a.vote_count || 0)
        || (b.vote_average || 0) - (a.vote_average || 0)
        || String(UI.titleOf(a) || "").localeCompare(String(UI.titleOf(b) || ""));
    /* Industry tag for cards: UI.industryTag now returns "World Cinema" for
       world-industry titles (fixed in ui.js) — the explicit label is kept
       as a harmless guard. */
    const tagFor = (x) => UI.industryTag(x);
    /* ---------- Episode tracker (drama sections) ----------
       The Pakistani Dramas carousel and the Drama Episodes rail both
       need the live episode tracker (/out/episodes.json): the carousel
       shows the same "N episodes · Still airing" line as /dramas/
       (same extraMeta logic as js/page-dramas.js) and BOTH sections
       show only on-airing dramas (user order 2026-10-27). The fetch
       starts HERE so it runs while the other sections compute; it is
       awaited (with a 2s cap) just before the drama sections are
       built. If the tracker is unavailable, both sections fall back
       to their old behaviour (all dramas, no episode lines) — the
       tracker is a live extra, never a gate that empties the
       homepage. Keys are normalised drama names (aliases Dar =
       Dar-E-Nijaat, Zehar = Zehar-e-Mohabbat), exactly as in
       js/page-dramas.js. */
    const normDramaName = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const DRAMA_ALIASES = { "dar": "dar e nijaat", "zehar": "zehar e mohabbat" };
    const canonDramaKey = (d) => DRAMA_ALIASES[normDramaName(d)] || normDramaName(d);
    const loadTracker = async () => {
      const map = {};
      try {
        const res = await fetch("/out/episodes.json", { cache: "no-store" });
        if (!res.ok) return map;
        const data = await res.json();
        for (const r of Object.values((data && data.episodes) || {})) {
          if (!r || !r.drama) continue;
          const key = canonDramaKey(r.drama);
          const n = r.episode;
          if (!Number.isInteger(n) || n <= 0) continue;
          const cur = map[key];
          const pub = r.published || "";
          if (!cur || n > cur.count || (n === cur.count && pub > cur.latestPublished)) {
            map[key] = { count: n, latestPublished: pub, drama: r.drama };
          }
        }
      } catch (_) { /* fall through with whatever loaded */ }
      return map;
    };
    const trackerPromise = loadTracker();
    /* TV order 2026-10-27, revised 2026-10-27 (owner order): the
       Movie/TV Type filter lives ONLY in OTT now — Spotlight and
       Coming Soon are movies-only, so no homepage UI passes "tv" or
       "all" to them any more. `type` is "movie" | "tv" | "all"
       (default "all" so the Release Calendar, which does not pass a
       type, keeps its old mixed pool). TV series ARE split by the
       Bollywood/World industry tabs here (fix 2026-10-27): the old
       rule let TV bypass the industry gate, so Bollywood + TV showed
       the 13 Pakistani dramas — the bug the owner reported. There is
       no Bollywood TV series in the catalogue, so an industry-gated
       TV view is honestly empty instead of showing the wrong
       industry's dramas. Streaming-first MOVIES stay out of
       Spotlight (the earlier exclusion order stands). */
    const publishedFor = (kind, industry, type = "all") => {
      const ind = industry === "international" ? "world" : "bollywood";
      const items = pubAll().filter(x => x && x.poster_path && UI.industryOf(x) === ind);
      const byType = (list) => type === "movie" ? list.filter(x => typeOf(x) === "movie")
        : type === "tv" ? list.filter(x => typeOf(x) === "tv") : list;
      const releasedTv = () => items
        .filter(x => x && x.poster_path && typeOf(x) === "tv" && isReleased(x)).sort(byNewest);
      if (kind === "spotlight") {
        /* Owner order 2026-10-26: show 10-15 on the homepage (was 4-5:
           the old 'fresh this week' rule capped Bollywood at the 4 movies
           released in the last 7 days). Now the 12 NEWEST released movies
           in the 60-day "running now" window (inSpotlightWindow, above).
           Cap raised 12 -> 20 on 2026-11-02 (owner order: manually-slid
           homepage rails show 20).
           Live 2026-10-28: Bollywood 12 in-window, World 28 — the
           Bollywood rail shows 8 after the streaming-only exclusion,
           the World rail stays full at 12. New titles join daily via
           the nightly seeder. */
        const rel = items.filter(x => typeOf(x) === "movie" && isReleased(x) && inSpotlightWindow(x) && !UI.isStreamingOnly(x)).sort(byNewest);
        if (type === "tv") return releasedTv().slice(0, 20);
        if (type === "all") {
          /* "All" must visibly show BOTH types: a plain newest-first
             merge squeezes TV out — the 12 newest released items are
             all movies (every Oct 2026 movie is newer than the newest
             drama, Bano 13 Oct). So interleave newest movie / newest
             TV, alternating until the 12-card cap; each type stays
             newest-first within itself. When a type is empty the other
             fills the rail. */
          const tv = releasedTv();
          const merged = [];
          let mi = 0, ti = 0;
          while (merged.length < 20 && (mi < rel.length || ti < tv.length)) {
            if (mi < rel.length) merged.push(rel[mi++]);
            if (merged.length >= 20) break;
            if (ti < tv.length) merged.push(tv[ti++]);
          }
          return merged;
        }
        return rel.slice(0, 20);
      }
      if (kind === "soon") return byType(items.filter(x => isUpcoming(x))).sort(byComingSoon);
      return byType(items.filter(x => isUpcoming(x))).sort((a, b) => dateOf(a).localeCompare(dateOf(b)) || byNewest(a, b));
    };
    const hasKind = (kind) => publishedFor(kind, "bollywood").length > 0 || publishedFor(kind, "international").length > 0;

    /* Rail build isolation (2026-11-04): every homepage section's
       HTML is built through safeRail, so one section's bad datum (a
       malformed published entry, a half-loaded data global) can no
       longer throw the whole homepage into the outer catch — the
       failing section renders nothing and every later section still
       builds. Mirrors the per-step guards already used in the wiring
       phase below. */
    const safeRail = (name, build) => {
      try { return build() || ""; } catch (e) {
        try { console.warn("FlickAtlas homepage rail failed:", name, e); } catch (_) {}
        return "";
      }
    };
    /* One-shot data-script reload (the dcc4cc4a OTT pattern): appends
       the script again with a retry parameter — which bypasses the
       immutable cache entry of a failed/empty first response — and
       runs the callback when the attempt settles (load OR error;
       the callback itself checks whether the global actually
       arrived). One attempt only; any failure leaves the current
       rendering untouched. */
    const reloadDataScript = (file, param, onSettle) => {
      try {
        const srcEl = document.querySelector(`script[src*="${file}"]`);
        const base = srcEl ? srcEl.src : `/js/${file}`;
        const s = document.createElement("script");
        s.src = base + (base.includes("?") ? "&" : "?") + param + "=1";
        const settle = () => { try { onSettle(); } catch (_) {} };
        s.onload = settle;
        s.onerror = settle;
        document.head.appendChild(s);
      } catch (_) { /* current rendering stays as-is */ }
    };

    /* ---------- HERO = five latest currently-running Indian films only.
       UI.industryOf(x)==="bollywood" is the site's all-Indian-cinema
       classification (Hindi, Tamil, Telugu and other Indian languages),
       not a Hindi-only filter. Keep the existing release freshness and
       streaming-only exclusions; never fill a slot with a non-Indian
       title. ---------- */
    let dwData = window.FA_DAYWISE || {};
    const heroHtml = safeRail("hero", () => {
    const heroPool = pubAll()
      .filter(x => x && typeOf(x) === "movie" && x.poster_path && isReleased(x)
        && UI.industryOf(x) === "bollywood" && UI.isFresh(x) && !UI.isStreamingOnly(x))
      .sort(byNewest);
    /* Strict newest-first among eligible Indian releases; never backfill
       a missing slot with a non-Indian film. */
    const heroPicked = heroPool.slice(0, 5);
    const heroSlides = heroPicked.map(entry => {
      const rows = dwData[String(entry.id)];
      if (Array.isArray(rows) && rows.length) {
        const total = rows.reduce((s, r) => s + (r.collection || 0), 0);
        const last = rows[rows.length - 1];
        return { d: entry, live: true, total, last, dayN: UI.dayNumOf(last) };
      }
      return { d: entry, live: false };
    });

    const heroSlideHtml = (s, idx) => {
      const hd = s.d;
      // SEO: one H1 per page — only the first hero slide carries the H1;
      // slides 2-5 use H2 (same visual styling, see css/style.css
      // .hero-in h1/.hero-in h2). Previously all 5 slides were H1s.
      const titleTag = idx === 0 ? "h1" : "h2";
      const indLabel = UI.industryTag(hd);
      /* One single meta line (hero cleanup + mobile organisation): rating ·
         year, inline on one line. Sits directly under the title. */
      const year = (hd.release_date || hd.first_air_date || "").slice(0, 4);
      const metaHtml = (hd.vote_average || year) ? `<div class="hero-meta">
          ${hd.vote_average ? `<span class="chip">${UI.star}${UI.ratingText(hd)}</span>` : ""}
          ${year ? `<span class="hero-year">${year}</span>` : ""}
        </div>` : "";
      const stats = [];
      if (s.live) {
        stats.push([`Day ${s.dayN} Collection`, UI.fmtMoney(s.last.collection)]);
        stats.push(["Total So Far", UI.fmtMoney(s.total)]);
      } else {
        if (hd.release_date) stats.push(["Release Date", UI.fmtDate(hd.release_date)]);
        stats.push(["Status", hd.release_date && hd.release_date <= today && hd.date_kind !== "festival" ? "Now in Cinemas" : "Coming Soon"]);
      }
      const synText = (hd.overview || "").slice(0, 200) + ((hd.overview || "").length > 200 ? "…" : "");
      /* Inline display styles (fix round 2, Bug A): slide visibility must
         NOT depend on the stylesheet alone — a stale cached CSS file left
         every slide visible at once on the user's phone. The inline style
         is authoritative; the .active class stays as backup + animation. */
      return `<div class="hero-card hero-slide${idx === 0 ? " active" : ""}" style="display:${idx === 0 ? "block" : "none"}">
        ${hd.backdrop_path ? `<div class="hero-bg"><img src="${UI.img(hd.backdrop_path, "w1280")}" alt="" ${idx === 0 ? 'fetchpriority="high"' : 'loading="lazy"'}></div>` : ""}
        <div class="hero-shade"></div>
        <div class="hero-in">
          <div class="hero-title-row"><div class="hero-title-copy">
          <span class="hero-kicker">${s.live ? `<span class="live-dot"></span>Live Box Office · ${indLabel}` : `Featured · ${indLabel}`}</span>
          <${titleTag}>${UI.esc(UI.titleOf(hd))}</${titleTag}>
          ${metaHtml}
          </div>${hd.poster_path ? `<img class="hero-mini-poster" data-movie-id="${hd.id}" src="${UI.img(hd.poster_path, "w342")}" alt="${UI.esc(UI.titleOf(hd))} poster" width="228" height="342" loading="${idx === 0 ? "eager" : "lazy"}" decoding="async" onerror="this.remove()">` : ""}</div>
          <p class="hero-syn" data-full="${UI.esc(synText)}">${UI.esc(synText)}</p>
          ${stats.length ? `<div class="hero-stats">${stats.slice(0, 2).map(([k, v]) =>
            `<div><span>${k}</span><b>${UI.escRich(v)}</b></div>`).join("")}</div>` : ""}
          ${s.live && s.last.date ? `<span class="hero-updated">Collections updated through ${UI.fmtDate(s.last.date)}</span>` : ""}
          <div class="hero-actions">
            <a class="btn btn-teal" href="/movie?id=${hd.id}">Full Details</a>
          </div>
        </div>
      </div>`;
    };
    return heroSlides.length ? `<section class="hero" data-sec="hero"><div class="hero-carousel" id="heroCarousel">
      ${heroSlides.map(heroSlideHtml).join("")}
      ${heroSlides.length > 1 ? `<div class="hero-dots">${heroSlides.map((_, i) =>
        `<button type="button" data-slide="${i}" class="${i === 0 ? " on" : ""}" aria-label="Show slide ${i + 1}"></button>`).join("")}</div>` : ""}
    </div></section>` : "";
    });

    /* ---------- Bollywood block (leads the page; fix round 2, Bug F:
       Bollywood is FIRST and more than half the homepage — two full
       Bollywood rails + the Bollywood-led news and box office blocks
       below, before any international section appears) ---------- */
    const rowSection = (title, href, inner, sec) => inner ? `
      <section class="section" data-sec="${sec || ""}"><div class="section-head"><h2>${title}</h2>
      <a class="see-all" href="${href}">See All →</a></div>
      ${inner}</section>` : "";
    const switchButtons = (id) => `<div class="home-industry-switchers" role="group" aria-label="Choose industry" data-switcher="${id}">${[["bollywood","Bollywood"],["international","World Cinema"]].map(([v,l],i)=>`<button type="button" class="chip home-industry-switch${i===0?" active":""}" data-industry="${v}" aria-pressed="${i===0}">${l}</button>`).join("")}</div>`;
    /* Homepage filter row (TV order 2026-10-27, corrected 2026-10-27,
       revised 2026-10-27 owner order): Industry + Type as .fa-select
       in-page dropdowns side by side in ONE horizontal line
       (.home-filter-row) — never chips, never a native <select>.
       OTT keeps BOTH dropdowns; Spotlight and Coming Soon are
       movies-only, so they get the Industry dropdown alone
       (withType=false) and no Type dropdown. Box Office and the
       Release Calendar keep the chip switcher. Default type is
       Movies (the sections' current view is unchanged on load). */
    const TYPE_OPTIONS = [{ value: "movie", label: "Movies" }, { value: "tv", label: "TV Series" }, { value: "all", label: "All" }];
    const INDUSTRY_OPTIONS = [{ value: "bollywood", label: "Bollywood" }, { value: "international", label: "World Cinema" }];
    const homeFilterRow = (kind, withType = true) => `<div class="home-filter-row" data-filter-row="${kind}">
      <div class="filter-select" role="group" aria-labelledby="${kind}IndLabel"><span id="${kind}IndLabel">Industry</span><div class="fa-select"><button type="button" class="fa-select-trigger" id="${kind}IndTrigger" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="${kind}IndOptions" aria-labelledby="${kind}IndLabel ${kind}IndValue"><span class="fa-select-value" id="${kind}IndValue"></span><span class="fa-select-chevron" aria-hidden="true"></span></button><div class="fa-select-menu" id="${kind}IndOptions" role="listbox" aria-labelledby="${kind}IndLabel" hidden></div></div></div>
      ${withType ? `<div class="filter-select" role="group" aria-labelledby="${kind}TypeLabel"><span id="${kind}TypeLabel">Type</span><div class="fa-select"><button type="button" class="fa-select-trigger" id="${kind}TypeTrigger" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="${kind}TypeOptions" aria-labelledby="${kind}TypeLabel ${kind}TypeValue"><span class="fa-select-value" id="${kind}TypeValue"></span><span class="fa-select-chevron" aria-hidden="true"></span></button><div class="fa-select-menu" id="${kind}TypeOptions" role="listbox" aria-labelledby="${kind}TypeLabel" hidden></div></div></div>` : ""}
    </div>`;
    const bollyHtml = safeRail("spotlight", () => {
    const bollyReleased = publishedFor("spotlight", "bollywood", "movie");
    return hasKind("spotlight") ? `<section class="section" data-sec="bollywood-spotlight" id="homeSpotlight"><div class="section-head"><h2>Spotlight</h2><a class="see-all" href="/movies?f=bollywood&seeall=1">See All →</a></div>${homeFilterRow("spotlight", false)}<div class="scroller" data-results>${bollyReleased.map(x => UI.posterCard(x, typeOf(x), "", undefined, undefined, true)).join("")}</div></section>` : "";
    });
    const bollySoonHtml = safeRail("coming-soon", () => {
    const bollySoon = publishedFor("soon", "bollywood", "movie").slice(0, HOME_LIMITS.soon);
    return hasKind("soon") ? `<section class="section" data-sec="bollywood-soon" id="homeSoon"><div class="section-head"><h2>Coming Soon &amp; Most Awaited</h2><a class="see-all" href="/most-awaited?f=bollywood&s=oldest">See All →</a></div>${homeFilterRow("soon", false)}<div class="scroller" data-results>${bollySoon.map((x, i) => UI.posterCard(x, typeOf(x), "", i + 1, undefined, true)).join("")}</div></section>` : "";
    });

    /* ---------- Lollywood: every published Pakistani movie released in
       the current calendar year, newest first. No freshness fallback or
       rail cap: older parts of the year must not disappear just because
       the catalogue has few recent entries. Pakistani TV dramas remain
       in their separate episodes section. ---------- */
    const currentYear = today.slice(0, 4);
    const lollyLatest = pubAll()
      .filter(x => x && typeOf(x) === "movie"
        && UI.industryOf(x) === "pakistani" && x.pakistan_theatrical_release_date
        && /^\d{4}-\d{2}-\d{2}$/.test(x.pakistan_theatrical_release_date)
        && x.pakistan_release_source && /^https:\/\//.test(x.pakistan_release_source)
        && dateOf(x) <= today && dateOf(x).slice(0, 4) === currentYear)
      .sort(byNewest);

    /* ---------- Trending Worldwide: world spine + EARNED Indian
       inserts (owner corrections 2026-11-02: first "sirf World Cinema
       nahi", then "jo trending deserve bhi nahi karti wo bhi daal di").
       WORLD spine — window.FA_TRENDING (TMDB /trending/movie/week,
       js/trending-data.js) in TMDB rank order, published only; it
       fills the rail by default.
       INDIA inserts (at most 3) must EARN the slot with a current
       market-heat signal — never catalogue popularity (the first mix
       filled half the rail with 40-90-day-old titles at popularity
       8-15 against world titles at 100-200):
         A) a verified advance-booking total of $50K+ in
            window.FA_ADVANCE (real presale money), biggest first;
         B) tracked at the box office right now (FA_DAYWISE rows) and
            released within the last 21 days, popularity order.
       One insert lands after every 2 world titles; when no Indian
       title qualifies, the rail is honestly all-world.
       The See All pool (js/page-movies.js trendingPool) mirrors this
       exact construction with a cap of 6 — keep the two in sync. --- */
    const trendingHtml = safeRail("trending", () => {
    const trendingIds = Array.isArray(window.FA_TRENDING) ? window.FA_TRENDING : [];
    const trendingTop20 = [...new Set(trendingIds.slice(0, 20).map(String))];
    const trendingWorld = trendingTop20
      .map(id => (window.FA_PUBLISHED || {})[id])
      .filter(x => x && typeOf(x) === "movie" && x.poster_path);
    const advDataT = window.FA_ADVANCE || {};
    const advTotalOf = (id) => (Array.isArray(advDataT[String(id)]) ? advDataT[String(id)] : [])
      .reduce((sum, r) => sum + (Number(r && r.collection) || 0), 0);
    const trendCutoff = new Date(Date.parse(today) - 21 * 864e5).toISOString().slice(0, 10);
    const worldIdSet = new Set(trendingWorld.map(x => String(x.id)));
    const indiaPoolT = pubAll()
      .filter(x => x && typeOf(x) === "movie" && x.poster_path
        && UI.industryOf(x) === "bollywood" && !worldIdSet.has(String(x.id)));
    const indiaHeatA = indiaPoolT
      .filter(x => advTotalOf(x.id) >= 50000)
      .sort((a, b) => advTotalOf(b.id) - advTotalOf(a.id));
    const indiaHeatB = indiaPoolT
      .filter(x => advTotalOf(x.id) < 50000
        && Array.isArray(dwData[String(x.id)]) && dwData[String(x.id)].length > 0
        && String(x.release_date || "") >= trendCutoff && String(x.release_date || "") <= today)
      .sort((a, b) => (Number(b.popularity) || 0) - (Number(a.popularity) || 0)
        || String(b.release_date || "").localeCompare(String(a.release_date || "")));
    const trendingIndia = [...indiaHeatA, ...indiaHeatB].slice(0, 3);
    const trendingEntries = [];
    {
      const seenT = new Set();
      let wi = 0, ii = 0, placedW = 0;
      while (trendingEntries.length < HOME_LIMITS.trending && wi < trendingWorld.length) {
        const w = trendingWorld[wi++];
        if (w && !seenT.has(String(w.id))) { seenT.add(String(w.id)); trendingEntries.push(w); placedW++; }
        if (placedW && placedW % 2 === 0 && ii < trendingIndia.length
            && trendingEntries.length < HOME_LIMITS.trending) {
          const n = trendingIndia[ii++];
          if (n && !seenT.has(String(n.id))) { seenT.add(String(n.id)); trendingEntries.push(n); }
        }
      }
      while (trendingEntries.length < HOME_LIMITS.trending && ii < trendingIndia.length) {
        const n = trendingIndia[ii++];
        if (n && !seenT.has(String(n.id))) { seenT.add(String(n.id)); trendingEntries.push(n); }
      }
    }
    return rowSection("Trending Worldwide", "/movies?f=trending&seeall=1",
      trendingEntries.length ? `<div class="scroller">${trendingEntries.map((x, i) => UI.posterCard(x, "movie", tagFor(x), i + 1)).join("")}</div>` : "",
      "mixed-trending");
    });
    /* Trending Searches: the feed itself is a published file
       (/api/trends); the context pools are published titles only, and
       no TMDB lookup runs — enrichment is skipped. */
    const searchesHtml = `<section class="section" data-sec="trending-searches" id="homeTrendingSearches"><h2>Trending Searches</h2><p role="status">Loading trend feed…</p></section>`;

    /* ---------- Top Rated (2026-11-14): published movies by TMDB
       audience rating, vote_average desc then vote_count desc.
       Credibility floor: vote_count >= 10 — without it the top of
       the list is 10.0/1-vote entries. Measured 2026-11-14: the
       literal TMDB /movie/top_rated top 20 intersects the published
       catalogue in only 7 titles, all World Cinema (0 Indian), so a
       TMDB-list rail would render empty in the default Bollywood
       view; the published-catalogue ordering gives a full honest rail
       in both views and matches the /movies?f=top See All exactly.
       The TMDB-list version becomes viable once the staged catalogue
       expansion lands (every TMDB title gets a page). ---------- */
    const TOP_RATED_MIN_VOTES = 10;
    const topRatedFor = (industry) => {
      const ind = industry === "international" ? "world" : "bollywood";
      return pubAll()
        .filter(x => x && typeOf(x) === "movie" && x.poster_path
          && UI.industryOf(x) === ind
          && Number(x.vote_average) > 0 && Number(x.vote_count) >= TOP_RATED_MIN_VOTES)
        .sort((a, b) => (Number(b.vote_average) || 0) - (Number(a.vote_average) || 0)
          || (Number(b.vote_count) || 0) - (Number(a.vote_count) || 0)
          || String(b.release_date || "").localeCompare(String(a.release_date || "")))
        .slice(0, HOME_LIMITS.topRated);
    };
    const topRatedHtml = safeRail("top-rated", () => {
      const items = topRatedFor("bollywood");
      return items.length ? `<section class="section" data-sec="top-rated" id="homeTopRated"><div class="section-head"><h2>Top Rated</h2><a class="see-all" href="/movies?f=top">See All →</a></div>${homeFilterRow("toprated", false)}<div class="scroller" data-results>${items.map((x, i) => UI.posterCard(x, "movie", "", i + 1, undefined, true)).join("")}</div></section>` : "";
    });

    /* ---------- Box Office homepage: verified worldwide reports first.
       India Net and Overseas stay separate on inner movie daywise pages;
       the homepage adds them only as verified worldwide figures (explicit
       reports or strict provenance pairs from the Tavily → Gemini job).
       Owner rule 2026-10-30: a Bollywood window with no verified
       worldwide figure falls back to the tracked daywise collection
       summed by the shared helper and labelled "Tracked" — the card
       never claims a worldwide figure it does not have.
       Owner rule 2026-11-02: on the homepage "Total" means the total —
       for World Cinema cards the tracked rows are the title's India
       collections, so they are never shown as a Total/2-day/7-day
       figure; a world card shows a verified worldwide figure or
       "Not reported". ---------- */
    const HomeBoxOffice = window.FAHomeBoxOffice;
    let boxOfficeSnapshot = HomeBoxOffice
      ? HomeBoxOffice.safeSnapshot(await homeBoxOfficeSnapshotPromise)
      : { schema_version: 1, selections: { bollywood: [], world: [] }, reports: {} };
    const boxOfficeWorldwide = window.FA_WORLDWIDE || {};
    const boxOfficeRates = typeof FA_RATES !== "undefined" ? FA_RATES : { USD: 1 };
    /* Box Office rail builder — a named function (not inline code)
       so the slow-connection recovery in the wiring phase can rebuild
       the rail after a late data-script load, exactly like the
       initial build. boPoolFor / boCardHtml are reassigned on every
       build, so the industry switcher always reads the latest pool. */
    let boPoolFor = () => [];
    let boCardHtml = () => "";
    const buildBoxOffice = () => {
    if (window.FA_DAYWISE) dwData = window.FA_DAYWISE;
    const boSelection = HomeBoxOffice
      ? HomeBoxOffice.selectionForDisplay(pubAll(), dwData, boxOfficeWorldwide, boxOfficeSnapshot,
        today, todayIST, UI, boxOfficeRates, HOME_LIMITS.boxoffice)
      : { bollywood: [], world: [] };
    const shortDate = (s) => {
      const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) return "";
      const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const mo = +m[2];
      if (mo < 1 || mo > 12) return "";
      return `${+m[3]} ${MO[mo - 1]}`;
    };
    /* Owner order 2026-10-30 (19:14 PKT): the homepage Box Office rail keeps
       the popular last-14-days selection, but DISPLAYS it oldest release
       first (release_date ascending; ties keep the popularity order; a
       title without a date goes last). The See All page (/box-office) is a
       separate renderer and stays newest first with all titles. Sorting
       here covers both the initial render and the industry switcher, which
       both draw from this pool. */
    boPoolFor = (industry) => [...(boSelection[industry === "international" ? "world" : "bollywood"] || [])]
      .sort((a, b) => String(a.release_date || "9999-12-31").localeCompare(String(b.release_date || "9999-12-31")));
    boCardHtml = (entry, bucket) => {
      const id = String(entry.id);
      const rows = dwData[id] || [];
      const explicitTotal = boxOfficeWorldwide[id];
      const report = boxOfficeSnapshot.reports[id] || {};
      const metricFor = (windowKey) => HomeBoxOffice
        ? HomeBoxOffice.resolveMetric(entry, rows, explicitTotal, report, windowKey, todayIST, bucket) : null;
      const missing = '<span class="fa-box-unavailable">Not reported</span>';
      /* Currency switcher (owner report 2026-11-01): homepage figures
         must be .fa-money spans like every other page (UI.fmtMoney), or
         the header USD/INR/PKR switcher cannot re-convert them. Metrics
         arrive in their source currency; boxOfficeRates are per-USD, so
         USD value = amount / rate. Unknown currency = keep the plain
         source-currency text as a fallback. */
      const usdOf = (amount, currency) => {
        const rates = (typeof boxOfficeRates !== "undefined" && boxOfficeRates)
          || (typeof FA_RATES !== "undefined" && FA_RATES) || { USD: 1 };
        const r = Number(rates[currency]) || (currency === "USD" ? 1 : 0);
        return r > 0 ? amount / r : null;
      };
      const amountHtml = (metric) => {
        const lo = typeof UI.fmtMoney === "function" ? usdOf(metric.amount, metric.currency) : null;
        if (lo === null) return UI.esc(
          metric.amount_high > metric.amount
            ? `${HomeBoxOffice.formatCurrency(metric.amount, metric.currency)}–${HomeBoxOffice.formatCurrency(metric.amount_high, metric.currency)}`
            : HomeBoxOffice.formatCurrency(metric.amount, metric.currency));
        if (metric.amount_high > metric.amount) {
          const hi = usdOf(metric.amount_high, metric.currency);
          if (hi !== null) return `${UI.fmtMoney(lo)}–${UI.fmtMoney(hi)}`;
        }
        return UI.fmtMoney(lo);
      };
      /* Owner order 2026-10-30: no provenance/guidance notes on the card —
         the figure only. A missing figure keeps a plain dash in the
         evidence slot so the cell is never blank. */
      const evidence = (metric) => {
        if (!metric) return `<small class="fa-box-evidence">—</small>`;
        return "";
      };
      /* Owner order 2026-11-14: a 7-day (or 2-day) window that is still
         accumulating must say so, not read "Not reported". Days tracked
         = World: verified-total history points in the snapshot; Bollywood:
         distinct daywise dates. A flat World total (latest point equals
         the 2-days-ago point) is a genuine ₹0 — no collections in 2 days —
         not a missing figure. Titles with no tracking data at all keep the
         honest "Not reported". The 7-day cell also carries the revenue for
         the days so far (World: total change since tracking started) next
         to the "Day N of 7" tag. */
      const historyFor = (tid) => {
        const h = boxOfficeSnapshot && boxOfficeSnapshot.total_history && boxOfficeSnapshot.total_history[tid];
        return Array.isArray(h) ? h : [];
      };
      const daysTracked = () => {
        if (bucket === "world") return historyFor(id).length;
        const seen = new Set();
        for (const r of rows) if (r && r.date) seen.add(r.date);
        return seen.size;
      };
      const progressTag = (windowKey) => {
        const n = daysTracked();
        if (windowKey === "last_7_days" && n >= 1 && n <= 7) return `<span class="fa-box-progress">Day ${n} of 7</span>`;
        if (windowKey === "last_2_days" && n === 1) return `<span class="fa-box-progress">Day 1 of 2</span>`;
        return null;
      };
      const partialSevenDay = () => {
        // Revenue for the days so far (World only): total change over the
        // tracked window. The seed point (first observation) is the least
        // reliable — a new title's first Mojo total is often incomplete
        // (Wild Horse Nine jumped $2.5M -> $12.6M on day 2) — so for 3+
        // points the change is measured from the SECOND point; for exactly
        // 2 points, from the first. One point cannot measure a change.
        if (bucket !== "world") return null;
        const h = historyFor(id);
        if (h.length < 2) return null;
        const base = h.length >= 3 ? h[1] : h[0];
        const diff = Number(h[h.length - 1].amount) - Number(base.amount);
        return Number.isFinite(diff) && diff >= 0 ? diff : null;
      };
      const flatTwoDay = () => {
        if (bucket !== "world") return false;
        const h = historyFor(id);
        if (h.length < 2) return false;
        const target = HomeBoxOffice.shiftDate(todayIST, -2);
        let base = null;
        for (const p of h) if (p && p.date <= target) base = p;
        const latest = h[h.length - 1];
        if (!base || !latest || latest.date !== todayIST) return false;
        const gap = (Date.parse(target) - Date.parse(base.date)) / 86400000;
        return Number.isFinite(gap) && gap <= 2 && Number(latest.amount) === Number(base.amount);
      };
      const metricCell = (windowKey, label, description) => {
        const metric = metricFor(windowKey);
        if (metric) {
          // Bollywood partial 7-day sum: the figure is the revenue for the
          // days so far, so the "Day N of 7" tag rides as evidence below it.
          if (windowKey === "last_7_days" && bucket === "bollywood") {
            const n = daysTracked();
            if (n >= 1 && n < 7) return `<div data-bo-window="${windowKey}" title="${UI.esc(description)}"><dt>${UI.esc(label)}</dt><dd>${amountHtml(metric)}</dd><small class="fa-box-evidence"><span class="fa-box-progress">Day ${n} of 7</span></small></div>`;
          }
          return `<div data-bo-window="${windowKey}" title="${UI.esc(description)}"><dt>${UI.esc(label)}</dt><dd>${amountHtml(metric)}</dd>${evidence(metric)}</div>`;
        }
        if (windowKey === "last_7_days") {
          const tag = progressTag(windowKey);
          const partial = partialSevenDay();
          if (partial !== null && tag) return `<div data-bo-window="${windowKey}" title="${UI.esc(description)}"><dt>${UI.esc(label)}</dt><dd>${UI.fmtMoney(partial)} ${tag}</dd><small class="fa-box-evidence">Revenue so far</small></div>`;
          if (tag) return `<div data-bo-window="${windowKey}" title="${UI.esc(description)}"><dt>${UI.esc(label)}</dt><dd>${tag}</dd><small class="fa-box-evidence">7-day window still running</small></div>`;
        }
        if (windowKey === "last_2_days") {
          const tag = progressTag(windowKey);
          if (tag) return `<div data-bo-window="${windowKey}" title="${UI.esc(description)}"><dt>${UI.esc(label)}</dt><dd>${tag}</dd><small class="fa-box-evidence">2-day window still running</small></div>`;
          if (flatTwoDay()) return `<div data-bo-window="${windowKey}" title="${UI.esc(description)}"><dt>${UI.esc(label)}</dt><dd>${UI.fmtMoney(0)}</dd><small class="fa-box-evidence">No change in 2 days</small></div>`;
        }
        return `<div data-bo-window="${windowKey}" title="${UI.esc(description)}"><dt>${UI.esc(label)}</dt><dd>${missing}</dd>${evidence(null)}</div>`;
      };
      const title = UI.esc(UI.titleOf(entry));
      const date = entry.release_date || "";
      const poster = `<span class="fa-box-poster${entry.poster_path ? "" : " is-missing"}" role="img" aria-label="${entry.poster_path ? title + " poster" : "Poster unavailable"}">${entry.poster_path ? `<img src="${UI.img(entry.poster_path, "w92")}" alt="" loading="lazy" onerror="this.parentElement.classList.add('is-missing');this.parentElement.setAttribute('aria-label','Poster unavailable');this.remove()">` : ""}<span aria-hidden="true">No poster</span></span>`;
      const twoStart = HomeBoxOffice.shiftDate(todayIST, -1);
      const weekStart = HomeBoxOffice.shiftDate(todayIST, -6);
      return `<article class="fa-box-latest-card fa-box-latest--home" data-movie-id="${UI.esc(id)}" data-release="${UI.esc(date)}"><a class="fa-box-card-head" href="/movie?id=${encodeURIComponent(id)}" aria-label="${title} — box office details">${poster}<div class="fa-box-card-labels"><span class="fa-box-latest-title" title="${title}">${title}</span><p class="fa-box-latest-meta">Released ${UI.esc(UI.fmtDate(date))}</p></div><span class="fa-box-card-arrow" aria-hidden="true">›</span></a><dl aria-label="Box office figures; missing values are not estimated">${metricCell("last_2_days", "2 Days", `Figure for ${twoStart} to ${todayIST} IST`)}${metricCell("last_7_days", "7 Days", `Figure for ${weekStart} to ${todayIST} IST`)}${metricCell("cumulative_total", "Total", "Cumulative theatrical gross; source date shown below")}</dl></article>`;
    };
    /* Only releases from the last 14 calendar dates are eligible, and the
       pool is the most popular of those; boPoolFor displays them oldest
       release first on the homepage. A tab with fewer than eight eligible
       releases simply shows fewer cards — older titles never backfill it. */
    const boHasKind = boPoolFor("bollywood").length > 0 || boPoolFor("international").length > 0;
    const boPicks = boPoolFor("bollywood").slice(0, HOME_LIMITS.boxoffice);
    /* Advance booking: high-demand movies whose collection starts
       BEFORE release (window.FA_ADVANCE; USD per-day rows keyed by
       TMDB id). Owner order 2026-11-02: the block is the TOP SIX
       high-trending upcoming films, Bollywood + World Cinema
       mixed, selected by TRENDING — never by figure size. A title
       still needs a verified figure > 0 and a future release
       date to appear. Sits inside the Box Office section, outside
       the industry switcher's [data-results] container so it
       survives tab switches. Renders only when advance data
       exists.
       TRENDING RANK (SHARED DEFINITION — keep in sync with
       trend_key in scripts/advance_booking.py, which hunts
       figures in this same order):
         1. membership in the TMDB trending set
            (window.FA_TRENDING, js/trending-data.js): members
            first, in trending-list order;
         2. popularity desc (missing/None counts as 0) —
            popularity alone mis-ranks: tentpoles like Avengers:
            Doomsday carry popularity null, which is exactly why
            membership comes first;
         3. release_date asc (soonest first), final tiebreak. */
    const advEntries = (() => {
      const adv = window.FA_ADVANCE || {};
      const trendRank = new Map();
      (Array.isArray(window.FA_TRENDING) ? window.FA_TRENDING : []).forEach((id, i) => {
        const k = String(id);
        if (!trendRank.has(k)) trendRank.set(k, i);
      });
      const popOf = (e) => { const p = Number(e && e.popularity); return Number.isFinite(p) ? p : 0; };
      const out = [];
      for (const entry of pubAll()) {
        const rows = adv[String(entry.id)];
        if (!Array.isArray(rows) || !rows.length) continue;
        const rel = entry.release_date || "";
        if (!/^\d{4}-\d{2}-\d{2}$/.test(rel) || rel <= today) continue;
        const total = rows.reduce((sum, r) => sum + (r && typeof r.collection === "number" && Number.isFinite(r.collection) ? r.collection : 0), 0);
        if (!(total > 0)) continue;
        const scopeRow = rows.reduce((best, r) => (r && typeof r.collection === "number" && Number.isFinite(r.collection) && (!best || r.collection > best.collection)) ? r : best, null);
        const scope = scopeRow && scopeRow.scope ? String(scopeRow.scope) : "";
        out.push({ entry, total, rel, scope });
      }
      return out.sort((a, b) => {
        const ra = trendRank.get(String(a.entry.id));
        const rb = trendRank.get(String(b.entry.id));
        if (ra !== undefined || rb !== undefined) {
          if (ra === undefined) return 1;
          if (rb === undefined) return -1;
          if (ra !== rb) return ra - rb;
        }
        const dp = popOf(b.entry) - popOf(a.entry);
        if (dp) return dp;
        return a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0;
      }).slice(0, 6);
    })();
    const ADV_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const advHtml = advEntries.length ? `<div class="ott-group"><h3>Advance Booking</h3>
      ${advEntries.map(({ entry, total, rel, scope }) => `<a class="tl-row" href="/movie?id=${encodeURIComponent(entry.id)}"><span class="tl-date"><b>${parseInt(rel.slice(8, 10), 10)}</b><span>${ADV_MONTHS[parseInt(rel.slice(5, 7), 10) - 1]}</span></span><img src="${UI.img(entry.poster_path, "w92")}" alt="" loading="lazy" onerror="this.remove()"><span class="tl-info"><b>${UI.esc(UI.titleOf(entry))}</b><span>Advance so far · ${UI.fmtMoney(total)}${scope ? ` · ${UI.esc(scope)}` : ""}</span></span><span class="tag-chip">Releases ${UI.esc(UI.fmtDate(rel))}</span></a>`).join("")}
    </div>` : "";
    return (boHasKind || advEntries.length) ? `<section class="section" data-sec="box-office" id="homeBoxOffice">
      <div class="section-head"><h2>Box Office</h2>
      <a class="see-all" href="/box-office?f=bollywood">See All →</a></div>
      ${boHasKind ? `${switchButtons("boxoffice")}
      <div data-results>${boPicks.length ? boPicks.map(entry => boCardHtml(entry, "bollywood")).join("") : '<p role="status">No eligible theatrical releases found.</p>'}</div>` : ""}
      ${advHtml}
    </section>` : "";
    };
    let boHtml = safeRail("box-office", buildBoxOffice);

    /* ---------- OTT (owner order 2026-10-27): the separate OTT
       section — Now on OTT + Coming to OTT, from window.FA_OTT
       (generated by scripts/build_ott.py). Falls back to deriving the
       groups from FA_PUBLISHED when ott-data.js has not loaded.
       Industry rules match /box-office (Bollywood = industry
       "bollywood" OR origin IN; World Cinema = world AND NOT Indian).
       Default view = Bollywood; the switcher re-renders both rails. */
    let ottGroups = (() => {
      const o = window.FA_OTT;
      if (o && Array.isArray(o.now) && Array.isArray(o.coming)) return o;
      const now = [], coming = [];
      for (const x of pubAll()) {
        /* Owner correction 2026-10-28 21:10 PKT: Pakistani dramas are a
           SEPARATE category (YouTube-sourced), NOT TV series — they NEVER
           appear on OTT, which carries only movies + TV series. */
        if (UI.industryOf(x) === "pakistani") continue;
        if (!x || !x.id || !x.poster_path || !(x.providers || []).length) continue;
        const isTv = typeOf(x) === "tv";
        const d = isTv ? String(x.first_air_date || "") : dateOf(x);
        if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
        /* Provider-listed, already-premiered series count as streaming now,
           regardless of how long ago their first episode aired. A future TV
           premiere alone is not evidence of a confirmed OTT date. */
        if (isTv) {
          if (d <= today) now.push({ id: x.id, type: "tv", providers: x.providers, date: d, date_kind: "release" });
          const plannedDate = String(x.ott_release_date || "");
          const planned = String(x.ott_release_provider || "").trim().toLowerCase();
          const sources = Array.isArray(x.ott_release_source) ? x.ott_release_source : [x.ott_release_source];
          const hasSource = sources.some(u => typeof u === "string" && u.trim().startsWith("https://"));
          const matching = x.providers.filter(pr => pr && planned && String(pr.name || "").trim().toLowerCase() === planned);
          if (/^\d{4}-\d{2}-\d{2}$/.test(plannedDate) && plannedDate > today && hasSource && matching.length) {
            coming.push({ id: x.id, type: "tv", providers: matching.slice(0, 1), date: plannedDate, date_kind: "digital" });
          }
          continue;
        }
        /* A future theatrical date is never a confirmed digital date.
           Movie Coming entries require the generated digital-date data. */
        if (d <= today) now.push({ id: x.id, type: typeOf(x), providers: x.providers, date: d, date_kind: "release" });
      }
      now.sort((a, b) => b.date.localeCompare(a.date));
      coming.sort((a, b) => a.date.localeCompare(b.date));
      return { now, coming };
    })();
    /* True when the generated FA_OTT data was NOT present at build
       time (its script failed to load) and ottGroups is the
       from-published fallback. The fallback structurally cannot
       contain movie Coming entries — confirmed digital dates live
       only in the generated file — so the recovery step after the
       filter wiring re-loads ott-data.js once and swaps the real
       groups in (ottFor reads this binding at call time). */
    const ottFromFallback = ottGroups !== window.FA_OTT;
    const pubMap = {};
    pubAll().forEach(x => { if (x && x.id != null) pubMap[String(x.id)] = x; });
    /* OTT industry rules match /box-office and /ott (canonical
       UI.industryOf): Bollywood = all Indian, World = only international. */
    const ottInIndustry = (x, industry) => industry === "international"
      ? UI.industryOf(x) === "world"
      : UI.industryOf(x) === "bollywood";
    const ottFor = (group, industry, type = "all") => (ottGroups[group] || [])
      .map(g => ({ g, x: pubMap[String(g.id)] }))
      .filter(({ g, x }) => {
        if (!x || !x.poster_path || !Array.isArray(g.providers)) return false;
        /* Now cards must name a platform; a Coming entry whose
           streaming date TMDB confirms without naming a platform
           (build_ott date-only entries) still shows — date only. */
        if (group === "now" && !g.providers.length) return false;
        const d = String(g.date || "");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
        if (typeOf(x) === "tv") {
          const air = String(x.first_air_date || "");
          if (!/^\d{4}-\d{2}-\d{2}$/.test(air)) return false;
          if (group === "now" && (air > today || d !== air)) return false;
          /* TV upcoming requires explicit digital/streaming date evidence;
             a provider + future first-air date is not OTT confirmation. */
          if (group === "coming") {
            const planned = String(x.ott_release_provider || "").trim().toLowerCase();
            const sources = Array.isArray(x.ott_release_source) ? x.ott_release_source : [x.ott_release_source];
            const hasSource = sources.some(u => typeof u === "string" && u.trim().startsWith("https://"));
            const providerMatches = Array.isArray(g.providers) && g.providers.some(pr => pr && planned && String(pr.name || "").trim().toLowerCase() === planned);
            if (d <= today || g.date !== x.ott_release_date || !hasSource || !providerMatches || !["digital", "streaming", "ott"].includes(String(g.date_kind || "").toLowerCase())) return false;
          }
        }
        if (group === "coming" && typeOf(x) === "movie" && String(g.date_kind || "").toLowerCase() !== "digital") return false;
        if (group === "now" && d > today) return false;
        if (group === "coming" && d <= today) return false;
        /* Owner correction 2026-10-28 21:10 PKT: Pakistani dramas are a
           SEPARATE category (YouTube-sourced), NOT TV series — they NEVER
           appear on OTT, which carries only movies + TV series. Excluded
           CATEGORICALLY here, not via providers or the industry gate:
           all 15 catalogue "TV" entries today are Pakistani dramas, so
           without this the "All" OTT TV rail would leak them. TV series
           follow the SAME industry gate as movies (supersedes the
           2026-10-27 "TV ignores the industry tabs" rule). */
        if (UI.industryOf(x) === "pakistani") return false;
        if (type === "movie" && typeOf(x) !== "movie") return false;
        if (type === "tv" && typeOf(x) !== "tv") return false;
        return ottInIndustry(x, industry);
      })
      .sort((a, b) => group === "now" ? String(b.g.date).localeCompare(String(a.g.date)) || (Number(b.x.popularity) || 0) - (Number(a.x.popularity) || 0) : String(a.g.date).localeCompare(String(b.g.date)) || (Number(b.x.popularity) || 0) - (Number(a.x.popularity) || 0))
      .slice(0, HOME_LIMITS.ott);
    /* OTT Coming fallback (owner order 2026-11-14): when the Bollywood
       Coming set is empty, the rail shows World Cinema Coming titles
       instead of standing empty. DISPLAY fill only — World titles are
       NOT reclassified as Bollywood (their data and industry tags are
       untouched); the rail carries an honest note saying so. Applies
       to Coming only; the Now rail is untouched. When World has no
       Coming titles either, fallback stays false and the honest empty
       message shows instead of a misleading note. */
    const OTT_COMING_FALLBACK_NOTE = "No Bollywood titles are coming to OTT yet — showing World Cinema titles.";
    const ottComingFor = (industry, type = "all") => {
      const items = ottFor("coming", industry, type);
      if (items.length || industry !== "bollywood") return { items, fallback: false };
      const worldItems = ottFor("coming", "international", type);
      return { items: worldItems, fallback: worldItems.length > 0 };
    };
    /* Keep the honest fallback note in sync with the Coming rail. The
       note sits between the group's <h3> and its scroller (styled by
       the existing .ott-group-note rule). */
    const syncOttComingNote = (comingHost, fallback) => {
      if (!comingHost) return;
      const group = comingHost.closest(".ott-group");
      if (!group) return;
      let note = group.querySelector(".ott-group-note");
      if (fallback) {
        if (!note) {
          note = document.createElement("p");
          note.className = "ott-group-note";
          const h = group.querySelector("h3");
          if (h) h.after(note); else group.prepend(note);
        }
        note.textContent = OTT_COMING_FALLBACK_NOTE;
      } else if (note) note.remove();
    };
    const ottCardHtml = ({ g, x }, coming) => UI.ottCard(x, { coming, providers: g.providers, tag: tagFor(x), date: g.date, dateKind: g.date_kind });
    const ottRailHtml = (items, coming) => items.length
      ? items.map(p => ottCardHtml(p, coming)).join("")
      : `<p role="status">${coming ? "No confirmed upcoming OTT dates" : "No titles currently streaming"} reported for this industry yet.</p>`;
    /* Set by the OTT filter-row wiring below so the data-recovery
       step can re-render the OTT section in its current filter
       state after a late ott-data.js load. */
    let ottRerender = null;
    const ottHasKind = ["bollywood", "international"].some(ind =>
      ottFor("now", ind).length > 0 || ottFor("coming", ind).length > 0);
    /* Default Bollywood view: the Coming rail falls back to World
       titles (with the honest note) when Bollywood has none. */
    const ottComingDefault = ottComingFor("bollywood", "movie");
    const ottHtml = safeRail("ott", () => ottHasKind ? `<section class="section" data-sec="ott" id="homeOtt">
      <div class="section-head"><h2>OTT</h2>
      <a class="see-all" href="/ott?f=bollywood">See All →</a></div>
      ${homeFilterRow("ott")}
      <div class="ott-group"><h3>Now on OTT</h3><div class="scroller" data-results="now">${ottRailHtml(ottFor("now", "bollywood", "movie"), false)}</div></div>
      <div class="ott-group"><h3>Coming to OTT</h3>${ottComingDefault.fallback ? `<p class="ott-group-note">${OTT_COMING_FALLBACK_NOTE}</p>` : ""}<div class="scroller" data-results="coming">${ottRailHtml(ottComingDefault.items, true)}</div></div>
    </section>` : "");

    /* ---------- coming soon: a DAILY release calendar over the
       published upcoming titles — nearest date first, first 6 rows. ----- */
    const MONTHS_S = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    const calendarRow = (x, type, date) => { const [, mm, dd] = date.split("-"); return `<a class="tl-row" href="/${type === "tv" ? "show" : "movie"}?id=${x.id}"><span class="tl-date"><b>${parseInt(dd, 10)}</b><span>${MONTHS_S[parseInt(mm, 10) - 1]}</span></span><img src="${UI.img(x.poster_path, "w92")}" alt="" loading="lazy" onerror="this.remove()"><span class="tl-info"><b>${UI.esc(UI.titleOf(x))}</b><span>${type === "tv" ? "Premieres " : ""}${UI.fmtDate(date)}${UI.rating(x) ? ` · ${UI.rating(x)}/10` : ""}</span></span><span class="tag-chip">${UI.esc(tagFor(x))}</span></a>`; };
    const upHtml = safeRail("release-calendar", () => {
    const upList = publishedFor("calendar", "bollywood").slice(0, HOME_LIMITS.calendar);
    return hasKind("calendar") ? `<section class="section" data-sec="coming-soon" id="homeCalendar">
      <div class="section-head"><h2>Coming Soon — Release Calendar</h2>
      <a class="see-all" href="/upcoming?f=bollywood&s=oldest&seeall=1">See All →</a></div>
      ${switchButtons("calendar")}
      <div class="tl-list" data-results>
        ${upList.length ? upList.map(x => calendarRow(x, typeOf(x), dateOf(x))).join("") : '<p role="status">No confirmed releases found in this window.</p>'}
      </div></section>` : "";
    });

    /* ---------- Trending News (§2.7): the SAME feed /news renders
       (/api/news), first 7 headlines (9 on desktop — homeNewsLimit),
       same editorial-card markup (title
       + meta). NEWS EXPIRY (owner order 2026-10-28): only headlines from
       the last 24 hours are listed (UI.isNewsFresh) — older items stay
       in the data and on their article pages, they just leave the
       listings. When the feed is unreachable or empty, the section
       removes itself; when the feed has only stale items, the section
       stays and says so honestly. ---------- */
    const newsHtml = `<section class="section" id="homeNews" data-sec="news">
      <div class="section-head"><h2>Trending News</h2>
      <a class="see-all" href="/news">See All →</a></div>
      <div class="sk" style="height:120px;border-radius:14px"></div></section>`;
    /* News slider (user order 2026-10-26): directly below the hero, the
       SAME articles as Trending News (newest first) as image slides.
       Placeholder only — filled by fillHomeNews from the same single
       /api/news fetch (no second fetch). Removes itself when the feed
       fails or is empty, exactly like Trending News. */
    const newsSliderHtml = `<section class="section" id="homeNewsSlider" data-sec="news-slider">
      <div class="section-head"><h2>Latest News</h2>
      <a class="see-all" href="/news">See All →</a></div>
      <div class="sk" style="height:230px;border-radius:14px"></div></section>`;
    /* Use the same industry/category tagging as /news. */
    const SLIDERTAGLABEL = { bollywood: "Bollywood", kollywood: "Kollywood" };
    const deriveTags = UI.deriveNewsTags;
    /* News slider renderer (owner spec 2026-10-26, corrected 21:18 PKT,
       tags + Indian-only 2026-10-26 ~21:35 PKT):
       INDIAN-ONLY, newest 8, YouTube/Sacnilk style — a 16:9 image frame
       on top, title + date below, with a TAG CHIP (Bollywood / Kollywood)
       overlaid on the image top-left. LIGHT card, visually separate
       from the dark hero above. Items from the shared /api/news fetch;
       image from window.FA_ARTICLES (already loaded; every /api/news id
       has a matching FA_ARTICLES entry with an images array). Carousel
       mirrors the hero: show/hide slides, dots jump, prev/next arrows,
       auto-advance every 6s, pause on hover, touch swipe. Items without
       an image are skipped; with < 2 slides the controls and timer are
       omitted. */
    const renderNewsSlider = (arts) => {
      const host = document.getElementById("homeNewsSlider");
      if (!host) return;
      const fa = HOME_ARTICLES;
      /* INDIAN-ONLY (owner order 2026-10-26): a slide qualifies only
         when its derived tags include "bollywood" OR "kollywood"
         (Tamil/Telugu/South Indian). No Hollywood, no World Cinema, no
         Pakistani, no other country. The chip shows the primary Indian
         tag — Bollywood first, else Kollywood. */
      const slides = arts.map(it => ({ it, tags: deriveTags(it) }))
        .filter(x => x.tags.includes("bollywood") || x.tags.includes("kollywood"))
        .map(({ it, tags }) => {
          const art = fa[it.id] || {};
          const imgs = Array.isArray(art.images) ? art.images : [];
          const img = imgs.length && imgs[0] && imgs[0].url ? String(imgs[0].url) : "";
          const primary = tags.includes("bollywood") ? "bollywood" : "kollywood";
          return { it, img, primary };
        }).filter(x => x.img).slice(0, 8);
      if (!slides.length) { host.remove(); return; }
      host.innerHTML = `<div class="section-head"><h2>Latest News</h2>
        <a class="see-all" href="/news">See All →</a></div>
        <div class="news-slider" id="newsSlider">
          <div class="news-slider-viewport">${slides.map(({ it, img, primary }, i) => {
            const meta = Number.isFinite(it.ts) && it.ts > 0 ? UI.relTime(it.ts) : "";
            return `<a class="news-slide${i === 0 ? " active" : ""}" href="${UI.newsItemPath(it)}" style="display:${i === 0 ? "block" : "none"}">
              <span class="news-slide-img">${UI.newsThumbImg(img, 800, { srcset: true, loading: i === 0 ? "eager" : "lazy", fetchpriority: i === 0 ? "high" : "" })}<span class="news-slide-tag">${UI.esc(SLIDERTAGLABEL[primary] || primary)}</span></span>
              <span class="news-slide-body"><span class="news-slide-title">${UI.esc(it.title || "")}</span>
              ${meta ? `<span class="news-slide-meta">${UI.esc(meta)}</span>` : ""}</span>
            </a>`;
          }).join("")}</div>
          ${slides.length > 1 ? `<button type="button" class="news-slider-arrow news-slider-prev" aria-label="Previous story">‹</button>
          <button type="button" class="news-slider-arrow news-slider-next" aria-label="Next story">›</button>
          <div class="news-slider-dots">${slides.map((_, i) => `<button type="button" data-slide="${i}" class="${i === 0 ? "on" : ""}" aria-label="Show story ${i + 1}"></button>`).join("")}</div>` : ""}
        </div>`;
      /* Carousel wiring (hero pattern): show/hide + dots + arrows +
         6s auto-advance, pause on hover, horizontal touch swipe. */
      const car = host.querySelector("#newsSlider");
      const els = [...car.querySelectorAll(".news-slide")];
      const dots = [...car.querySelectorAll(".news-slider-dots button")];
      if (els.length < 2) return;
      let cur = 0, timer = null;
      const go = (n) => {
        els[cur].classList.remove("active"); els[cur].style.display = "none";
        if (dots[cur]) dots[cur].classList.remove("on");
        cur = (n + els.length) % els.length;
        els[cur].classList.add("active"); els[cur].style.display = "block";
        if (dots[cur]) dots[cur].classList.add("on");
      };
      const start = () => { timer = setInterval(() => go(cur + 1), 6000); };
      const stop = () => { if (timer) clearInterval(timer); timer = null; };
      dots.forEach((d, i) => d.addEventListener("click", () => { stop(); go(i); start(); }));
      const prev = car.querySelector(".news-slider-prev"), next = car.querySelector(".news-slider-next");
      if (prev) prev.addEventListener("click", () => { stop(); go(cur - 1); start(); });
      if (next) next.addEventListener("click", () => { stop(); go(cur + 1); start(); });
      let tX = null, tY = null, swiped = false;
      car.addEventListener("touchstart", (e) => {
        if (e.touches.length !== 1) { tX = null; return; }
        tX = e.touches[0].clientX; tY = e.touches[0].clientY;
      }, { passive: true });
      car.addEventListener("touchend", (e) => {
        if (tX === null || !e.changedTouches.length) return;
        const dx = e.changedTouches[0].clientX - tX;
        const dy = e.changedTouches[0].clientY - tY;
        tX = null;
        if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        e.preventDefault();
        swiped = true;
        setTimeout(() => { swiped = false; }, 800);
        stop(); go(cur + (dx < 0 ? 1 : -1)); start();
      }, { passive: false });
      car.addEventListener("click", (e) => {
        if (swiped) { e.preventDefault(); e.stopPropagation(); swiped = false; }
      }, true);
      car.addEventListener("pointerenter", stop);
      car.addEventListener("pointerleave", start);
      start();
    };
    /* NEWS PURITY (owner order 2026-10-27): episode posts are NOT
       news — drop them from the feed here so neither Trending News
       nor the slider ever shows one. Same test as page-news.js. */
    const isEpisodeItem = (it) => {
      const t = String((it && it.title) || "");
      const l = String((it && it.link) || "");
      return /(?:Episode\s+\d+|Last Episode)\s*[—–-]\s*Watch (?:Online )?on\b/i.test(t)
        || /youtube\.com\/watch|youtu\.be\//i.test(l);
    };
    /* Trending News filter options (same 12 categories as /news,
       js/page-news.js FILTERS). The dropdown itself is the page's
       existing mountFaSelect (Drama Episodes filter, same component). */
    const NEWS_FILTERS = [["bollywood", "Bollywood"], ["lollywood", "Lollywood"], ["kollywood", "Kollywood"], ["world", "World Cinema"], ["celebrity", "Celebrity"], ["viral", "Viral"], ["award", "Award"], ["ott", "OTT"], ["music", "Music"], ["tech", "Tech"]];
    const NEWS_FILTER_LABEL = Object.fromEntries(NEWS_FILTERS);
    const fillHomeNews = async () => {
      const host = document.getElementById("homeNews");
      if (!host) return;
      try {
        /* Same source and markup as /news (page-news.js): /api/news feed,
           categories normalised the same way, first homeNewsLimit()
           items (7; 9 on desktop). */
        const ctl = new AbortController();
        const to = setTimeout(() => ctl.abort(), 9000);
        const r = await fetch("/api/news", { signal: ctl.signal });
        clearTimeout(to);
        if (!r.ok) throw new Error("news http " + r.status);
        const j = await r.json();
        if (!j.items || !j.items.length) throw new Error("news empty");
        /* NEWS EXPIRY (owner order 2026-10-28): the feed carries 48 h
           of items (convert-news.py), but the listings show only the
           last 24 h. One filter here covers BOTH the slider and the
           Trending News grid below — both derive from feedItems. */
        const feedItems = j.items.filter(it => !isEpisodeItem(it) && UI.isNewsFresh(it))
          .sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0) || String(a.id || "").localeCompare(String(b.id || "")));
        const CATLABEL = { bollywood: "Bollywood", world: "World Cinema", pakistan: "Pakistan", celebrity: "Celebrity", viral: "Viral" };
        /* The slider gets the FULL feed (not the 7-item Trending News cap):
           it needs the whole feed to find 8 Indian (bollywood/kollywood)
           items with images. No second fetch — same j.items, normalised
           the same way. */
        const sliderArts = feedItems.map(it => ({
          ...it,
          cats: (Array.isArray(it.cats) ? it.cats : []).map(c => c === "international" ? "world" : c).filter(c => c !== "korea")
        }));
        try { renderNewsSlider(sliderArts); } catch (_) { document.getElementById("homeNewsSlider")?.remove(); }
        /* Trending News filter (user order 2026-10-27, clarified 02:16
           PKT): homepage filters are DROPDOWNS in one single line — one
           .fa-select in-page dropdown (same component as /news and the
           Drama Episodes filter), never a native <select> popup and
           never wrapping chips. Filters the same feed the /news
           dropdown filters (deriveTags, same as /news), newest 7 of
           the filtered list. Thumbnails (user order 2026-10-27): each
           row with an article image renders thumb-left / title-right
           like the episode .ep-row rows; rows without an image keep
           today's text card. */
        const fa = HOME_ARTICLES;
        const filterPool = feedItems.map(it => ({
          ...it,
          cats: (Array.isArray(it.cats) ? it.cats : []).map(c => c === "international" ? "world" : c).filter(c => c !== "korea")
        }));
        let homeFilter = "all";
        host.innerHTML = `<div class="section-head"><h2>Trending News</h2>
          <a class="see-all" href="/news">See All →</a></div>
          <div id="chipHost"><div class="listing-select-row listing-select-row--single"><div class="filter-select" role="group" aria-labelledby="homeNewsFilterLabel"><span id="homeNewsFilterLabel">Category</span><div class="fa-select"><button type="button" class="fa-select-trigger" id="homeNewsFilterTrigger" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="homeNewsFilterOptions" aria-labelledby="homeNewsFilterLabel homeNewsFilterValue"><span class="fa-select-value" id="homeNewsFilterValue"></span><span class="fa-select-chevron" aria-hidden="true"></span></button><div class="fa-select-menu" id="homeNewsFilterOptions" role="listbox" aria-labelledby="homeNewsFilterLabel" hidden></div></div></div></div></div>
          <div class="editorial-grid" id="homeNewsGrid"></div>`;
        const grid = host.querySelector("#homeNewsGrid");
        const renderHomeNewsGrid = () => {
          const list = (homeFilter === "all" ? filterPool : filterPool.filter(it => deriveTags(it).includes(homeFilter))).slice(0, homeNewsLimit());
          /* Empty state (owner order 2026-10-28): when nothing fresh
             arrived in the last 24 h, say so honestly — never fill the
             grid with old items. */
          if (!list.length) {
            grid.innerHTML = UI.stateMsg(filterPool.length
              ? "Is category me pichle 24 ghante me koi khabar nahi aayi."
              : "Pichle 24 ghante me koi nayi khabar nahi aayi.", false);
            return;
          }
          grid.innerHTML = list.map((it, idx) => {
            const art = fa[it.id] || {};
            const imgs = Array.isArray(art.images) ? art.images : [];
            const img = imgs.length && imgs[0] && imgs[0].url ? String(imgs[0].url) : "";
            const categories = (Array.isArray(it.cats) ? it.cats : []).map(c => CATLABEL[c] || c);
            const meta = [categories.length ? categories.join(" · ") : "", Number.isFinite(it.ts) && it.ts > 0 ? UI.relTime(it.ts) : ""].filter(Boolean);
            if (img) {
              return `<a class="editorial-card editorial-card--thumb" href="${UI.newsItemPath(it)}">
              <span class="editorial-card__thumb">${UI.newsThumbImg(img, 200, { loading: idx < 3 ? "eager" : "lazy" })}</span>
              <span class="editorial-card__body"><span class="editorial-card__title">${UI.esc(it.title)}</span>
              ${meta.length ? `<span class="editorial-card__meta">${meta.map(UI.esc).join(" · ")}</span>` : ""}</span>
            </a>`;
            }
            return `<a class="editorial-card" href="${UI.newsItemPath(it)}">
              <span class="editorial-card__title">${UI.esc(it.title)}</span>
              ${meta.length ? `<span class="editorial-card__meta">${meta.map(UI.esc).join(" · ")}</span>` : ""}
            </a>`;
          }).join("");
        };
        mountFaSelect(host.querySelector("#chipHost .filter-select"),
          [{ value: "all", label: "All" }, ...NEWS_FILTERS.map(([k, label]) => ({ value: k, label }))],
          "all", (value) => { homeFilter = value; renderHomeNewsGrid(); });
        renderHomeNewsGrid();
        /* Keep the card count right when the viewport crosses the
           desktop breakpoint after load (owner order 2026-11-02) —
           same matchMedia change pattern as js/ui.js's footer. */
        if (window.matchMedia) {
          const newsMq = window.matchMedia(HOME_NEWS_DESKTOP_MQ);
          if (newsMq.addEventListener) newsMq.addEventListener("change", renderHomeNewsGrid);
          else if (newsMq.addListener) newsMq.addListener(renderHomeNewsGrid);
        }
      } catch (_) {
        host.remove();
        document.getElementById("homeNewsSlider")?.remove();
      }
    };

    /* ---------- Lollywood: all Pakistani movies released this year. ---------- */
    const lollyHtml = safeRail("lollywood", () => lollyLatest.length ? `<section class="section" data-sec="lollywood">
      <div class="section-head"><h2>Lollywood — Pakistani movies released in ${currentYear}</h2>
      <a class="see-all" href="/movies?f=lollywood&amp;y=${currentYear}&amp;s=recent">See All →</a></div>
      <div class="scroller">${lollyLatest.map(x => UI.posterCard({ ...x, release_date: dateOf(x) }, typeOf(x), typeOf(x) === "tv" ? "Pakistani Drama" : "Pakistani Film")).join("")}</div></section>` : "");

    /* Drama episodes (user order 2026-10-26, LIST format 21:37 PKT):
       a VERTICAL LIST — NOT poster cards and NOT a slider. One row per
       episode, thumbnail LEFT + title/date RIGHT, side by side.
       Episode articles come from FA_ARTICLES (loaded before this script);
       identified by the episode headline pattern "— Watch on <channel>"
       (the same pattern the episode-guides hub uses — every episode post
       carries it and no news article does). Each row links to its episode
       detail page (/news-item?id=<article_id>). This is NOT a duplicate of
       Lollywood: Lollywood lists Pakistani TITLES (poster cards); this
       lists EPISODES. First 6. */
    const episodeRow = (a) => {
      const img = (a.images && a.images[0] && a.images[0].url) || "";
      const channel = (a.images && a.images[0] && a.images[0].source) || "";
      const date = (a.published || "").slice(0, 10);
      return `<a class="ep-row" href="${UI.newsItemPath(a)}">
        <span class="ep-thumb">${img ? UI.epThumbImg(img, a.headline || "") : `<span class="noimg"><span>EP</span></span>`}</span>
        <span class="ep-info"><b>${UI.esc(a.headline || "")}</b>
        <span>${date ? UI.esc(UI.fmtDate(date)) : ""}${channel ? ` · ${UI.esc(channel)}` : ""}</span></span>
      </a>`;
    };
    /* Custom in-page dropdown (user order 2026-10-27): a button showing
       the current choice + a list panel that expands DOWNWARD directly
       below the button, inside the page — never a native <select>, which
       Chrome on Android phones renders as a modal popup dialog.
       Same component and behaviour as js/page-guides.js (the Drama
       Episodes filter there) and js/page-dramas.js. Reuses the site's
       .fa-select styles. No <select> exists in this control. */
    function mountFaSelect(host, options, initialValue, onPick) {
      const trigger = host.querySelector(".fa-select-trigger");
      const label = host.querySelector(".fa-select-value");
      const listbox = host.querySelector('[role="listbox"]');
      let value = initialValue;
      let activeIndex = Math.max(0, options.findIndex(o => o.value === value));
      let opened = false, typeAhead = "", typeAheadTimer;
      function renderMenu() {
        listbox.innerHTML = options.map((option, index) =>
          `<div class="fa-select-option" id="${listbox.id}-option-${index}" role="option" aria-selected="${index === activeIndex}" data-index="${index}"><span>${UI.esc(option.label)}</span><span class="fa-select-check" aria-hidden="true">✓</span></div>`).join("");
      }
      function sync() {
        activeIndex = Math.max(0, options.findIndex(o => o.value === value));
        label.textContent = options[activeIndex] ? options[activeIndex].label : "Choose an option";
        renderMenu();
        if (opened) activate(activeIndex);
      }
      function activate(index) {
        const opts = [...listbox.querySelectorAll('[role="option"]')];
        if (!opts.length) return;
        activeIndex = (index + opts.length) % opts.length;
        const active = opts[activeIndex];
        trigger.setAttribute("aria-activedescendant", active.id);
        opts.forEach((option, i) => option.classList.toggle("is-active", i === activeIndex));
        active.scrollIntoView?.({ block: "nearest" });
      }
      function close(restoreFocus) {
        if (!opened) return;
        opened = false; listbox.hidden = true; trigger.setAttribute("aria-expanded", "false");
        trigger.removeAttribute("aria-activedescendant");
        if (restoreFocus) trigger.focus();
      }
      function open() {
        sync(); if (!options.length) return;
        opened = true; listbox.hidden = false; trigger.setAttribute("aria-expanded", "true");
        activate(activeIndex);
      }
      function choose() {
        const option = options[activeIndex]; if (!option) return;
        value = option.value;
        sync();
        close(true);
        onPick(value);
      }
      trigger.addEventListener("click", () => opened ? close() : open());
      trigger.addEventListener("keydown", event => {
        if (event.key === "Escape" && opened) { event.preventDefault(); close(); return; }
        if (event.key === "Tab" && opened) { close(); return; }
        if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
          event.preventDefault();
          if (!opened) open();
          else if (event.key === "ArrowDown") activate(activeIndex + 1);
          else if (event.key === "ArrowUp") activate(activeIndex - 1);
          else if (event.key === "Home") activate(0);
          else activate(options.length - 1);
          return;
        }
        if ((event.key === "Enter" || event.key === " ") && opened) { event.preventDefault(); choose(); return; }
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          typeAhead += event.key.toLocaleLowerCase();
          const match = options.findIndex(option => option.label.trim().toLocaleLowerCase().startsWith(typeAhead));
          if (match >= 0) { if (!opened) open(); activate(match); event.preventDefault(); }
          clearTimeout(typeAheadTimer); typeAheadTimer = setTimeout(() => { typeAhead = ""; }, 700);
        }
      });
      listbox.addEventListener("click", event => {
        const option = event.target.closest('[role="option"]'); if (!option) return;
        activeIndex = Number(option.dataset.index); choose();
      });
      document.addEventListener("pointerdown", event => { if (opened && !host.contains(event.target)) close(); });
      sync();
      return { get value() { return value; }, setValue(v) { value = v; sync(); } };
    }

    /* ---------- Pakistani Dramas (user order 2026-10-26): POSTER cards
       of the published Pakistani TV dramas, newest first (by first_air_date).
       Sits ABOVE the Drama Episodes rail: the user picks a drama poster,
       opens its show page, and that page lists the drama's episodes (each
       linking to its own episode page). Movies are NOT here — they live in
       Lollywood above.
       Episode line + on-airing filter (user orders 2026-10-27): each card
       carries the same "N episodes · Still airing" line as /dramas/
       (UI.posterCard extraMeta — same markup, same text), and the
       carousel shows ONLY on-airing dramas: latest tracked episode
       within 7 days AND TMDB status "Returning Series" (the show
       page's "Still airing" rule). A drama with no tracker data
       (Rutba, Circle Story, Mitti De Baway) therefore does NOT appear
       here — it stays on /dramas/, which keeps the full list. If the
       tracker failed to load, the filter is skipped and all dramas
       show without episode lines (fail-open). ---------- */
    const trackerByDrama = await Promise.race([
      trackerPromise,
      new Promise((resolve) => setTimeout(() => resolve(null), 2000)),
    ]).catch(() => null) || {};
    const trackerLoaded = Object.keys(trackerByDrama).length > 0;
    const pkByKey = {};
    for (const x of pubAll()) {
      if (x && typeOf(x) === "tv" && UI.industryOf(x) === "pakistani") {
        pkByKey[canonDramaKey(UI.titleOf(x))] = x;
      }
    }
    const isAiringKey = (key) => {
      if (!trackerLoaded || !key) return false;
      const t = trackerByDrama[key];
      if (!t || !t.latestPublished) return false;
      const last = Date.parse(t.latestPublished);
      if (!Number.isFinite(last) || (Date.now() - last) / 86400000 > 7) return false;
      const pub = pkByKey[key];
      return !pub || String(pub.status || "").toLowerCase().indexOf("returning") !== -1;
    };
    const epMetaFor = (x) => {
      const t = trackerByDrama[canonDramaKey(UI.titleOf(x))];
      if (!t) return "";
      let airing = false;
      if (t.latestPublished) {
        const last = Date.parse(t.latestPublished);
        airing = Number.isFinite(last) && (Date.now() - last) / 86400000 <= 7
          && String(x.status || "").toLowerCase().indexOf("returning") !== -1;
      }
      return `${t.count} episode${t.count === 1 ? "" : "s"}${airing ? " · Still airing" : ""}`;
    };
    const pkDramasHtml = safeRail("pakistani-dramas", () => {
    const pkDramas = pubAll()
      .filter(x => x && x.poster_path && typeOf(x) === "tv" && UI.industryOf(x) === "pakistani")
      .filter(x => !trackerLoaded || isAiringKey(canonDramaKey(UI.titleOf(x))))
      .sort(byNewest);
    return pkDramas.length ? `<section class="section" id="homeDramas" data-sec="pk-drama-list">
      <div class="section-head"><h2>Pakistani Dramas</h2>
      <a class="see-all" href="/dramas">See All →</a></div>
      <div class="scroller">${pkDramas.slice(0, HOME_LIMITS.dramas).map(x => UI.posterCard(x, "tv", "Pakistani Drama", null, epMetaFor(x))).join("")}</div></section>` : "";
    });

    /* Drama identity of an episode article (same headline parsing as
       js/page-guides.js: "<Drama> Episode <N> — Watch on <channel>"
       and the "<Drama> — Last Episode" finale form; entities.titles[0]
       preferred when present). Returns { key, name } — key for the
       airing check + filter, name (published title when the drama is
       listed, else the raw headline name) for the filter options.
       Returns null when the headline is not an episode headline. */
    const dramaOfArticle = (a) => {
      const h = String((a && a.headline) || "");
      const wm = h.match(/^(.*?)\s+[—–-]\s+Watch (?:Online )?on\s+(.+)$/i);
      if (!wm) return null;
      const left = wm[1].trim();
      const em = left.match(/^(.+?)\s+Episode\s+(\d+)$/i);
      const fm = !em && left.match(/^(.+?)\s+[—–-]?\s*Last Episode$/i);
      if (!em && !fm) return null;
      const raw = ((a.entities && a.entities.titles && a.entities.titles[0])
        || (em ? em[1].trim() : fm[1].trim()) || "").trim();
      if (!raw) return null;
      const key = canonDramaKey(raw);
      const pub = pkByKey[key];
      return { key, name: pub ? UI.titleOf(pub) : raw };
    };
    /* Drama Episodes rail builder — a named function so the
       slow-connection recovery in the wiring phase can rebuild the
       rail when home-articles-data.js arrives late (the initial
       build then saw an empty HOME_ARTICLES and rendered no rail).
       epAiring / epDramaOptions are reassigned on every build; the
       drama filter wiring reads them at call time. */
    let epAiring = [];
    let epDramaOptions = [];
    const buildEpRail = () => {
    if (window.FA_HOME_ARTICLES || window.FA_ARTICLES) HOME_ARTICLES = window.FA_HOME_ARTICLES || window.FA_ARTICLES || {};
    /* Episode-number gate (2026-12-08): episode posts are "<Drama> Episode N — Watch Online on <channel>". The watch-on test alone also matches news roundups ("What to Watch on Netflix…"), which then fail-open into the rail. */
    const epArticles = Object.values(HOME_ARTICLES)
      .filter(a => a && a.id && /watch (?:online )?on\b/i.test(a.headline || "") && /(?:episode\s+\d+|last\s+episode)/i.test(a.headline || "") && a.published)
      .sort((a, b) => (Date.parse(b.published || "") || 0) - (Date.parse(a.published || "") || 0) || String(a.id || "").localeCompare(String(b.id || "")));
    /* On-airing filter (user order 2026-10-27): an episode stays only
       when its drama is airing (latest tracked episode within 7 days
       + Returning Series where the drama is listed). Rows whose drama
       cannot be parsed stay — the tracker writes every episode
       headline in the standard format, so this is a fail-open guard
       only. When the tracker failed to load, nothing is filtered. */
    /* Pakistani-Dramas gate (user order 2026-10-26): the rail holds
       ONLY episodes of dramas listed in FA_PUBLISHED (type tv,
       industry pakistani) — Bulbulay Season 2 (sitcom) and Exclusive
       Chat (interview) are tracker entries, not listed dramas, so
       their rows never appear here, newest or not. Applies whether
       or not the tracker loaded (identity, not airing); headlines
       that cannot be parsed stay (fail-open guard). */
    const epListed = epArticles.filter(a => { const d = dramaOfArticle(a); return !d || pkByKey[d.key]; });
    epAiring = trackerLoaded
      ? epListed.filter(a => { const d = dramaOfArticle(a); return !d || isAiringKey(d.key); })
      : epListed;
    const epLatest = epAiring.slice(0, HOME_LIMITS.dramas);
    /* Drama filter options: the dramas that have (airing) episodes in
       this rail, A–Z like /episode-guides. "All Dramas" is added at
       mount time. */
    epDramaOptions = (() => {
      const seen = new Map();
      for (const a of epAiring) {
        const d = dramaOfArticle(a);
        /* Pakistani-Dramas gate (same rule as /episode-guides):
           only dramas listed in FA_PUBLISHED (type tv, industry
           pakistani, aliases Dar/Zehar resolved by canonDramaKey)
           become filter options. Bulbulay Season 2 (sitcom) and
           Exclusive Chat (interview) are tracker entries, not listed
           dramas, so they never appear here. */
        if (d && pkByKey[d.key] && !seen.has(d.key)) seen.set(d.key, d.name);
      }
      return [...seen.entries()].map(([value, label]) => ({ value, label }))
        .sort((x, y) => x.label.localeCompare(y.label));
    })();
    return epLatest.length ? `<section class="section" id="homePk" data-sec="pk-dramas">
      <div class="section-head"><h2><a href="/episode-guides" style="color:inherit">Drama Episodes</a></h2>
      <a class="see-all" href="/episode-guides">See All →</a></div>
      <div id="homePkFilter"></div>
      <div class="tl-list" id="homePkList">${epLatest.map(a => episodeRow(a)).join("")}</div></section>` : "";
    };
    let pkRailHtml = safeRail("drama-episodes", buildEpRail);

    /* ---------- Awards strip REMOVED (owner order 2026-10-27):
       the homepage awards strip is gone entirely. The Awards
       hub (/awards) still carries the verified ceremony dates. ---------- */

    /* Homepage order (MASTER-STRUCTURE §2 as amended by fix round 2,
       Bug F — Bollywood FIRST and more than half the page):
       hero → Bollywood Spotlight → Bollywood Coming Soon →
       Box Office → mixed trending → Coming Soon calendar →
       Trending Searches → Trending News → Lollywood →
       Pakistani Dramas (posters) → Drama Episodes. K-Drama, birthdays, OTT and episode strips are
       gone: they had no published data source. ("Star Spotlight" stays
       removed by user order.) */
    main.innerHTML = `<div class="wrap">
      ${heroHtml}
      ${newsSliderHtml}
      ${bollyHtml}
      ${bollySoonHtml}
      ${boHtml}
      ${ottHtml}
      ${trendingHtml}
      ${topRatedHtml}
      ${upHtml}
      ${searchesHtml}
      ${newsHtml}
      ${lollyHtml}
      ${pkDramasHtml}
      ${pkRailHtml}
    </div>`;
    rendered = true;
    if (window.FARailScroll) window.FARailScroll.enhance(document.querySelectorAll("#homeSpotlight .scroller, #homeSoon .scroller"));

    // Shared, lazy industry switcher — filters the published catalogue
    // only (no live TMDB discover). Query only after a non-default tab
    // is chosen; the default Bollywood view is pre-rendered above.
    const industryLabel = i => i === "international" ? "World Cinema" : i === "pakistan" ? "Pakistan" : "Bollywood";
    const homeStateKey = kind => ({ spotlight: "hs", soon: "hn", calendar: "hc", boxoffice: "hb", ott: "ho", toprated: "ht" }[kind]);
    document.querySelectorAll("[data-switcher]").forEach(group => {
      const section = group.closest("section"), kind = group.dataset.switcher, result = section.querySelector("[data-results]"), link = section.querySelector(".see-all"), stateKey = homeStateKey(kind);
      const activate = (industry, persist) => {
        group.querySelectorAll("button").forEach(btn => { const on = btn.dataset.industry === industry; btn.setAttribute("aria-pressed", String(on)); btn.classList.toggle("active", on); });
        if (persist) { const u = new URL(location.href); if (industry === "bollywood") u.searchParams.delete(stateKey); else u.searchParams.set(stateKey, industry); history.pushState(null, "", u); }
        /* OTT renders TWO rails (Now + Coming) instead of the single
           [data-results] the other sections use — handle it here and
           return before the generic single-list rendering below. */
        if (kind === "ott") {
          section.querySelector("h2").textContent = "OTT";
          link.href = `/ott?f=${industry}`;
          const nowHost = section.querySelector('[data-results="now"]');
          const comingHost = section.querySelector('[data-results="coming"]');
          const nowItems = ottFor("now", industry);
          const coming = ottComingFor(industry);
          const comingItems = coming.items;
          if (nowHost) nowHost.innerHTML = nowItems.length ? nowItems.map(p => ottCardHtml(p, false)).join("") : `<p role="status">No titles streaming on OTT for ${industryLabel(industry)} yet.</p>`;
          if (comingHost) comingHost.innerHTML = comingItems.length ? comingItems.map(p => ottCardHtml(p, true)).join("") : `<p role="status">No upcoming OTT releases reported for ${industryLabel(industry)} yet.</p>`;
          syncOttComingNote(comingHost, coming.fallback);
          return;
        }
        section.querySelector("h2").textContent = kind === "spotlight" ? "Spotlight" : kind === "soon" ? "Coming Soon & Most Awaited" : kind === "boxoffice" ? "Box Office" : "Release Calendar";
        link.href = kind === "spotlight" ? `/movies?f=${industry}&seeall=1` : kind === "soon" ? `/most-awaited?f=${industry}&s=oldest` : kind === "boxoffice" ? `/box-office?f=${industry}` : `/upcoming?f=${industry}&s=oldest&seeall=1`;
        const limitKey = kind === "spotlight" ? "spotlight" : kind === "soon" ? "soon" : kind === "boxoffice" ? "boxoffice" : "calendar";
        /* Spotlight: full pool, no cap (user order 2026-10-26). */
        const items = kind === "spotlight" ? publishedFor(kind, industry) : kind === "boxoffice" ? boPoolFor(industry).slice(0, HOME_LIMITS.boxoffice) : publishedFor(kind, industry).slice(0, HOME_LIMITS[limitKey]);
        if (kind === "calendar") result.innerHTML = items.length ? items.map(x => calendarRow(x, typeOf(x), dateOf(x))).join("") : '<p role="status">No confirmed releases found in this window.</p>';
        else if (kind === "boxoffice") result.innerHTML = items.length ? items.map(entry => boCardHtml(entry, industry === "international" ? "world" : "bollywood")).join("") : '<p role="status">No eligible theatrical releases found.</p>';
        else result.innerHTML = items.length ? items.map((x, i) => UI.posterCard(x, typeOf(x), "", kind === "soon" ? i + 1 : undefined)).join("") : '<p role="status">No matching titles found.</p>';
      };
      group.addEventListener("click", ev => { const btn = ev.target.closest("button[data-industry]"); if (btn) activate(btn.dataset.industry, true); });
      const key = stateKey, initial = new URL(location.href).searchParams.get(key) === "international" ? "international" : "bollywood";
      /* The default Bollywood view is already pre-rendered above from the
         same pool + limit, so only activate when a non-default tab was
         requested via the URL. */
      if (initial !== "bollywood") activate(initial, false);
      window.addEventListener("popstate", () => activate(new URL(location.href).searchParams.get(key) === "international" ? "international" : "bollywood", false));
    });
    /* Homepage dropdown filters (TV order 2026-10-27, corrected
       2026-10-27, revised 2026-10-27 owner order): OTT filters by
       Industry + Type with the .home-filter-row dropdowns above —
       one row, never chips. Spotlight and Coming Soon are
       movies-only (Industry dropdown alone — no Type dropdown, so
       state.type stays "movie" and their See All links carry no ?t=
       param). Box Office and the Release Calendar keep the chip
       switcher wired just above. The OTT See All link carries the
       type (?t=tv / ?t=all) so the /ott page opens on the same view;
       Movies is the See All default, so no param is needed for it. */
    const typeLabel = (t) => t === "tv" ? "TV Series" : t === "all" ? "All" : "Movies";
    const typeParam = (t) => t === "movie" ? "" : `&t=${t}`;
    document.querySelectorAll("[data-filter-row]").forEach(row => {
      const kind = row.dataset.filterRow;
      const section = row.closest("section");
      const link = section.querySelector(".see-all");
      const stateKey = homeStateKey(kind);
      const state = {
        industry: new URL(location.href).searchParams.get(stateKey) === "international" ? "international" : "bollywood",
        type: "movie",
      };
      const render = () => {
        const industry = state.industry, type = state.type;
        if (kind === "toprated") {
          section.querySelector("h2").textContent = "Top Rated";
          link.href = "/movies?f=top";
          const result = section.querySelector("[data-results]");
          const items = topRatedFor(industry);
          if (result) result.innerHTML = items.length
            ? items.map((x, i) => UI.posterCard(x, "movie", "", i + 1, undefined, true)).join("")
            : '<p role="status">No matching titles found.</p>';
          return;
        }
        if (kind === "ott") {
          section.querySelector("h2").textContent = "OTT";
          link.href = `/ott?f=${industry}${typeParam(type)}`;
          const nowHost = section.querySelector('[data-results="now"]');
          const comingHost = section.querySelector('[data-results="coming"]');
          const nowItems = ottFor("now", industry, type);
          const coming = ottComingFor(industry, type);
          const comingItems = coming.items;
          /* Empty states name the selected Type too (2026-10-28: with
             Industry=Bollywood + Type=TV Series the old "for Bollywood
             yet" line hid which filter was empty). */
          const ottTypeNoun = type === "tv" ? "TV series" : type === "all" ? "titles" : "movies";
          const nowEmpty = type === "tv"
            ? `No currently streaming TV series are listed for ${industryLabel(industry)} yet.`
            : `No ${ottTypeNoun} streaming on OTT for ${industryLabel(industry)} yet.`;
          const comingEmpty = type === "tv"
            ? `No published ${industryLabel(industry)} TV series has a confirmed upcoming OTT date.`
            : `No upcoming OTT releases reported for ${industryLabel(industry)} ${ottTypeNoun} yet.`;
          if (nowHost) nowHost.innerHTML = nowItems.length ? nowItems.map(p => ottCardHtml(p, false)).join("") : `<p class="ott-empty" role="status">${nowEmpty}</p>`;
          if (comingHost) comingHost.innerHTML = comingItems.length ? comingItems.map(p => ottCardHtml(p, true)).join("") : `<p class="ott-empty" role="status">${comingEmpty}</p>`;
          syncOttComingNote(comingHost, coming.fallback);
          return;
        }
        section.querySelector("h2").textContent = kind === "spotlight" ? "Spotlight" : "Coming Soon & Most Awaited";
        link.href = kind === "spotlight"
          ? `/movies?f=${industry}&seeall=1${typeParam(type)}`
          : `/most-awaited?f=${industry}${typeParam(type)}`;
        const result = section.querySelector("[data-results]");
        const items = kind === "spotlight" ? publishedFor(kind, industry, type) : publishedFor(kind, industry, type).slice(0, HOME_LIMITS.soon);
        result.innerHTML = items.length
          ? items.map((x, i) => UI.posterCard(x, typeOf(x), "", kind === "soon" ? i + 1 : undefined, undefined, true)).join("")
          : '<p role="status">No matching titles found.</p>';
      };
      if (kind === "ott") ottRerender = render;
      const selects = row.querySelectorAll(".filter-select");
      UI.mountFaSelect(selects[0], INDUSTRY_OPTIONS, state.industry, (v) => {
        state.industry = v;
        const u = new URL(location.href);
        if (v === "bollywood") u.searchParams.delete(stateKey); else u.searchParams.set(stateKey, v);
        history.pushState(null, "", u);
        render();
      });
      /* Spotlight / Coming Soon have no Type dropdown (movies-only) —
         selects[1] is undefined there; mounting it would throw. */
      if (selects[1]) UI.mountFaSelect(selects[1], TYPE_OPTIONS, state.type, (v) => { state.type = v; render(); });
      if (state.industry !== "bollywood") render();
    });
    /* OTT data recovery (2026-11-02): when ott-data.js failed to
       load, the section above was rendered from the from-published
       fallback, whose Coming rail is empty for movies in EVERY
       industry tab (their confirmed digital dates exist only in
       the generated file) while Now still fills — the exact
       "Coming shows nothing, everything else fine" failure seen on
       a slow connection. Re-load the file once (a retry parameter
       bypasses the immutable cache entry of the failed/empty
       first response); on success swap the real groups in and
       re-render the section in its current filter state. Any
       failure leaves the fallback rendering untouched. */
    if (ottFromFallback) {
      try {
        const srcEl = document.querySelector('script[src*="ott-data.js"]');
        const base = srcEl ? srcEl.src : "/js/ott-data.js";
        const s = document.createElement("script");
        s.src = base + (base.includes("?") ? "&" : "?") + "ottRetry=1";
        s.onload = () => {
          const o = window.FA_OTT;
          if (o && Array.isArray(o.now) && Array.isArray(o.coming)) {
            ottGroups = o;
            if (ottRerender) ottRerender();
          }
        };
        document.head.appendChild(s);
      } catch (_) { /* fallback rendering stays as-is */ }
    }
    /* Wiring steps are guarded individually: a failure here must never
       wipe the rendered page (see the `rendered` flag above). A failed
       news fill removes the section instead of leaving a skeleton;
       a failed trends mount leaves one honest line instead of a stuck
       "Loading trend feed…" status. */
    try { fillHomeNews(); } catch (_) { document.getElementById("homeNews")?.remove(); }
    /* Drama Episodes filter (user order 2026-10-27): the same custom
       in-page .fa-select dropdown as /episode-guides — never a native
       <select>. Filters the homepage episode rows by drama. */
    const wirePkFilter = () => {
      const pkFilterHost = document.getElementById("homePkFilter");
      const pkListHost = document.getElementById("homePkList");
      if (pkFilterHost && pkListHost && epDramaOptions.length) {
        pkFilterHost.innerHTML = `<div class="listing-select-row listing-select-row--single"><div class="filter-select" role="group" aria-labelledby="homePkFilterLabel"><span id="homePkFilterLabel">Drama</span><div class="fa-select"><button type="button" class="fa-select-trigger" id="homePkDramaTrigger" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="homePkDramaOptions" aria-labelledby="homePkFilterLabel homePkDramaValue"><span class="fa-select-value" id="homePkDramaValue"></span><span class="fa-select-chevron" aria-hidden="true"></span></button><div class="fa-select-menu" id="homePkDramaOptions" role="listbox" aria-labelledby="homePkFilterLabel" hidden></div></div></div></div>`;
        mountFaSelect(pkFilterHost.querySelector(".filter-select"),
          [{ value: "", label: "All Dramas" }, ...epDramaOptions],
          "", (value) => {
            const list = value ? epAiring.filter(a => { const d = dramaOfArticle(a); return d && d.key === value; }) : epAiring;
            pkListHost.innerHTML = list.slice(0, HOME_LIMITS.dramas).map(a => episodeRow(a)).join("");
          });
      }
    };
    try { wirePkFilter(); } catch (_) { /* filter unavailable — rows stay unfiltered */ }
    /* Box Office + Drama Episodes data recovery (2026-11-04): both
       rails died silently on the owner's slow connection while the
       data on the server was complete — a stalled data script left
       the global empty (daywise-data.js / home-boxoffice.js for Box
       Office, home-articles-data.js for Drama Episodes) and the
       build above honestly rendered nothing. Same one-shot pattern
       as the OTT recovery (dcc4cc4a): reload each missing script
       once with a retry parameter; when the reloads settle, rebuild
       the rail from the real data and swap the section in. Any
       failure leaves the initial rendering untouched. */
    const wireHealedBoxOffice = (section) => {
      const group = section && section.querySelector("[data-switcher]");
      if (!group) return;
      const result = section.querySelector("[data-results]");
      const link = section.querySelector(".see-all");
      group.addEventListener("click", (ev) => {
        const btn = ev.target.closest("button[data-industry]");
        if (!btn) return;
        const industry = btn.dataset.industry;
        group.querySelectorAll("button").forEach(b => { const on = b.dataset.industry === industry; b.setAttribute("aria-pressed", String(on)); b.classList.toggle("active", on); });
        if (link) link.href = `/box-office?f=${industry}`;
        const items = boPoolFor(industry).slice(0, HOME_LIMITS.boxoffice);
        if (result) result.innerHTML = items.length ? items.map(entry => boCardHtml(entry, industry === "international" ? "world" : "bollywood")).join("") : '<p role="status">No eligible theatrical releases found.</p>';
      });
    };
    const boMissingDaywise = !window.FA_DAYWISE;
    const boMissingHelper = !window.FAHomeBoxOffice;
    if (boMissingDaywise || boMissingHelper) {
      let boHealPending = (boMissingDaywise ? 1 : 0) + (boMissingHelper ? 1 : 0);
      const boHealSettle = async () => {
        if (--boHealPending > 0) return;
        try {
          const HB = window.FAHomeBoxOffice;
          if (!HB && !window.FA_DAYWISE) return;
          if (HB && boMissingHelper && typeof HB.loadSnapshot === "function") {
            try { boxOfficeSnapshot = HB.safeSnapshot(await HB.loadSnapshot()); } catch (_) { /* keep the build-time snapshot */ }
          }
          const html = safeRail("box-office", buildBoxOffice);
          if (!html) return;
          boHtml = html;
          const old = document.getElementById("homeBoxOffice");
          if (old) { old.outerHTML = html; }
          else {
            const anchor = document.getElementById("homeOtt") || document.getElementById("homeSoon");
            const wrap = main.querySelector(".wrap");
            if (anchor) anchor.insertAdjacentHTML(anchor.id === "homeOtt" ? "beforebegin" : "afterend", html);
            else if (wrap) wrap.insertAdjacentHTML("beforeend", html);
          }
          /* The generic [data-switcher] wiring ran before this
             section existed (or held its old node) — wire the new
             section's tab switcher directly. */
          wireHealedBoxOffice(document.getElementById("homeBoxOffice"));
        } catch (_) { /* initial rendering stays as-is */ }
      };
      if (boMissingDaywise) reloadDataScript("daywise-data.js", "daywiseRetry", boHealSettle);
      if (boMissingHelper) reloadDataScript("home-boxoffice.js", "homeBoxOfficeRetry", boHealSettle);
    }
    if (!Object.keys(HOME_ARTICLES).length) {
      reloadDataScript("home-articles-data.js", "homeArticlesRetry", () => {
        const fresh = window.FA_HOME_ARTICLES || window.FA_ARTICLES;
        if (!fresh || !Object.keys(fresh).length) return;
        if (document.getElementById("homePk")) return;
        const html = safeRail("drama-episodes", buildEpRail);
        if (!html) return;
        /* The rail is the last section of the homepage splice, so
           appending to the wrap restores its usual position. */
        const wrap = main.querySelector(".wrap");
        if (wrap) wrap.insertAdjacentHTML("beforeend", html);
        try { wirePkFilter(); } catch (_) { /* rows stay unfiltered */ }
      });
    }


    try {
      /* trending-searches.js reads window.FA_ARTICLES directly; the
         homepage loads the slim subset instead of the full file now,
         so alias it — topic vetting then runs on the same newest-120
         pool (its article window is 7 days; the subset reaches as far
         back as its 120 newest entries do). */
      if (!window.FA_ARTICLES && window.FA_HOME_ARTICLES) window.FA_ARTICLES = window.FA_HOME_ARTICLES;
      if (window.FATrendingSearches) window.FATrendingSearches.mount(document.getElementById("homeTrendingSearches"), {
        limit: 1,
        context: {
          bollywood: pubAll().filter(x => UI.industryOf(x) === "bollywood"),
          international: pubAll().filter(x => UI.industryOf(x) === "world"),
          pakistan: pubAll().filter(x => UI.industryOf(x) === "pakistani"),
        },
      });
      else {
        /* Audit fix: when the trends script itself failed to load,
           FATrendingSearches is undefined — the old code did nothing and
           the section stayed on "Loading trend feed…" forever. Show the
           honest line instead of a stuck status. */
        const ts = document.getElementById("homeTrendingSearches");
        if (ts) ts.innerHTML = `<h2>Trending Searches</h2><p role="status">Trending searches are unavailable right now.</p>`;
      }
    } catch (_) {
      const ts = document.getElementById("homeTrendingSearches");
      if (ts) ts.innerHTML = `<h2>Trending Searches</h2><p role="status">Trending searches are unavailable right now.</p>`;
    }

    /* Hero synopsis trim (fix 2026-11-02): the CSS line-clamp box kept
       slicing the synopsis's second line mid-glyph where it meets the
       stats panel (owner phone screenshot; also seen at desktop width),
       so the two-line limit is now MEASURED: the visible slide's
       synopsis is shortened word by word until its rendered height is
       exactly two lines at the actual width and font size. Nothing can
       be clipped mid-line, because the box no longer clips at all. */
    const trimHeroSyn = (slide) => {
      const el = slide && slide.querySelector(".hero-syn");
      if (!el) return;
      const full = el.getAttribute("data-full") || el.textContent;
      el.textContent = full;
      const cs = getComputedStyle(el);
      const lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 16) * 1.55;
      const maxH = lh * 2 + 2;
      if (el.scrollHeight <= maxH) return;
      const words = full.replace(/…$/, "").trim().split(/\s+/);
      while (words.length > 1) {
        words.pop();
        el.textContent = words.join(" ") + "…";
        if (el.scrollHeight <= maxH) break;
      }
    };
    const trimVisibleHeroSyn = () => {
      const car = document.getElementById("heroCarousel");
      if (!car) return;
      trimHeroSyn(car.querySelector(".hero-slide.active") || car.querySelector(".hero-slide"));
    };
    trimVisibleHeroSyn();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(trimVisibleHeroSyn);
    let heroSynResizeT = null;
    window.addEventListener("resize", () => {
      clearTimeout(heroSynResizeT);
      heroSynResizeT = setTimeout(trimVisibleHeroSyn, 200);
    });

    /* Hero carousel: auto-slide every 5.5s, dots jump, pause on hover */
    (function heroCarousel() {
      const car = document.getElementById("heroCarousel");
      if (!car) return;
      const slides = [...car.querySelectorAll(".hero-slide")];
      const dots = [...car.querySelectorAll(".hero-dots button")];
      if (slides.length < 2) return;
      let cur = 0, timer = null;
      const go = (n) => {
        slides[cur].classList.remove("active");
        slides[cur].style.display = "none";
        if (dots[cur]) dots[cur].classList.remove("on");
        cur = (n + slides.length) % slides.length;
        slides[cur].classList.add("active");
        slides[cur].style.display = "block";
        trimHeroSyn(slides[cur]);
        if (dots[cur]) dots[cur].classList.add("on");
      };
      const start = () => { timer = setInterval(() => go(cur + 1), 5500); };
      const stop = () => { if (timer) clearInterval(timer); timer = null; };
      dots.forEach((d, i) => d.addEventListener("click", () => { stop(); go(i); start(); }));
      /* Touch swipe (audit round): left = next slide, right = previous.
         Only a clearly-horizontal gesture counts (>40px with the
         horizontal movement dominating the vertical by 1.5x), so
         vertical page scrolling is never hijacked; taps on the dots and
         the slide's links keep working, and a real swipe swallows the
         synthetic click it would otherwise trigger on a link. After a
         manual swipe the auto-slide timer resets exactly like a dot
         click (stop → go → start). */
      let tX = null, tY = null, swiped = false;
      car.addEventListener("touchstart", (e) => {
        if (e.touches.length !== 1) { tX = null; return; }
        tX = e.touches[0].clientX; tY = e.touches[0].clientY;
      }, { passive: true });
      car.addEventListener("touchend", (e) => {
        if (tX === null || !e.changedTouches.length) return;
        const dx = e.changedTouches[0].clientX - tX;
        const dy = e.changedTouches[0].clientY - tY;
        tX = null;
        if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        /* preventDefault on a confirmed swipe kills the browser's
           synthetic click at the source (the capture-click guard below
           is the backstop — a delayed synthetic click outlived a short
           guard window in testing and navigated via a slide link). */
        e.preventDefault();
        swiped = true;
        setTimeout(() => { swiped = false; }, 800);
        stop(); go(cur + (dx < 0 ? 1 : -1)); start();
      }, { passive: false });
      car.addEventListener("click", (e) => {
        if (swiped) { e.preventDefault(); e.stopPropagation(); swiped = false; }
      }, true);
      car.addEventListener("pointerenter", stop);
      car.addEventListener("pointerleave", start);
      start();
    })();
  } catch (e) {
    /* Only wipe the page when nothing rendered yet. After `rendered`,
       a failure is a wiring problem, not a reason to blank the homepage. */
    if (!rendered) main.innerHTML = `<div class="wrap">${UI.stateMsg("Could not load the homepage right now. Please check your connection and try again.")}</div>`;
  }
})();

