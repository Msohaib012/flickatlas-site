/* FlickAtlas — live box office layer (2026-12-29, owner order).
   Adds, inside the EXISTING Box Office section and its existing design:
   a live strip (latest reported day, count-up), movie Follow buttons
   (localStorage, no account), an overall tracked graph (language split
   bars) and a top tracked totals list. Data is FlickAtlas's own
   pipeline data only (window.FA_DAYWISE + window.FA_PUBLISHED).
   Honest labelling: figures are "reported / tracked", never claimed
   real-time; the pipeline refreshes hourly. */
(function () {
  "use strict";
  var LS_KEY = "fa-following-v1";
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(usd) {
    if (window.UI && typeof UI.fmtMoney === "function") return UI.fmtMoney(usd);
    return "$" + Math.round(usd).toLocaleString("en-US");
  }
  function following() {
    try { return JSON.parse(localStorage.getItem(LS_KEY) || "{}") || {}; } catch (e) { return {}; }
  }
  function saveFollowing(map) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(map)); } catch (e) {}
  }
  function titleOf(id) {
    var pub = window.FA_PUBLISHED || {};
    var t = pub[id] || pub[String(id)];
    return t ? (t.title || t.name || "") : "";
  }

  /* ---- aggregate FlickAtlas's own tracked daywise data ---- */
  function aggregate() {
    var dw = window.FA_DAYWISE || {};
    var pub = window.FA_PUBLISHED || {};
    var latest = "", latestSum = 0, latestTitles = 0, grand = 0;
    var perTitle = [], perLang = {};
    Object.keys(dw).forEach(function (id) {
      var rows = dw[id] || [], total = 0;
      rows.forEach(function (r) {
        var v = (Number(r.collection) || 0) + (Number(r.overseas) || 0);
        total += v;
        if (r.date && r.date > latest) latest = r.date;
      });
      grand += total;
      if (total > 0) perTitle.push({ id: id, total: total, days: rows.length });
      var lang = (pub[id] && pub[id].original_language) || "other";
      perLang[lang] = (perLang[lang] || 0) + total;
    });
    Object.keys(dw).forEach(function (id) {
      (dw[id] || []).forEach(function (r) {
        if (r.date === latest) {
          latestSum += (Number(r.collection) || 0) + (Number(r.overseas) || 0);
          latestTitles++;
        }
      });
    });
    perTitle.sort(function (a, b) { return b.total - a.total; });
    var langs = Object.keys(perLang).map(function (k) { return { lang: k, total: perLang[k] }; })
      .filter(function (x) { return x.total > 0; })
      .sort(function (a, b) { return b.total - a.total; }).slice(0, 5);
    return { latest: latest, latestSum: latestSum, latestTitles: latestTitles,
             grand: grand, tracked: perTitle.length, top: perTitle.slice(0, 5), langs: langs };
  }
  var LANG = { hi: "Hindi", ta: "Tamil", te: "Telugu", ml: "Malayalam", kn: "Kannada",
               pa: "Punjabi", bn: "Bengali", mr: "Marathi", en: "English", other: "Other" };
  function fmtDay(iso) {
    var m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return "";
    var MO = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    return (+m[3]) + " " + MO[+m[2] - 1] + " " + m[1];
  }

  function injectStyles() {
    if (document.getElementById("fa-live-css")) return;
    var st = document.createElement("style");
    st.id = "fa-live-css";
    st.textContent =
      ".fa-live-strip{display:flex;flex-wrap:wrap;align-items:center;gap:8px 18px;border:1px solid #d5e7e2;background:linear-gradient(140deg,#fff 50%,#f0f8f5);border-radius:12px;padding:12px 15px;margin:0 0 14px}" +
      ".fa-live-strip .fa-live-tag{font-weight:800;font-size:.78rem;letter-spacing:.04em;text-transform:uppercase;color:#0b6e5d}" +
      ".fa-live-strip .fa-live-fig{font-weight:800;font-size:1.05rem;color:#123d34}" +
      ".fa-live-strip .fa-live-note{font-size:.78rem;color:#536a65}" +
      ".fa-follow-btn{margin-top:10px;border:1px solid #75bfb1;background:#fff;color:#0b6e5d;font-weight:700;font-size:.78rem;border-radius:999px;padding:5px 14px;cursor:pointer;transition:background .16s ease,color .16s ease,transform .16s ease}" +
      ".fa-follow-btn:hover{background:#f0f8f5;transform:translateY(-1px)}" +
      ".fa-follow-btn.is-on{background:#0D9488;border-color:#0D9488;color:#fff}" +
      ".fa-following{margin:0 0 14px}.fa-following h3{margin:0 0 8px;font-size:.95rem}" +
      ".fa-following-list{display:flex;flex-wrap:wrap;gap:8px}" +
      ".fa-following-chip{display:inline-flex;align-items:center;gap:8px;border:1px solid #d5e7e2;background:#fff;border-radius:999px;padding:5px 6px 5px 14px;font-size:.82rem;font-weight:650;color:#123d34;text-decoration:none}" +
      ".fa-following-chip button{border:0;background:#f0f8f5;color:#0b6e5d;border-radius:999px;width:22px;height:22px;cursor:pointer;font-weight:800;line-height:1}" +
      ".fa-overall{border:1px solid #d5e7e2;background:linear-gradient(140deg,#fff 50%,#f0f8f5);border-radius:12px;padding:15px;margin-top:14px}" +
      ".fa-overall h3{margin:0 0 4px;font-size:.95rem}.fa-overall .fa-live-note{font-size:.78rem;color:#536a65;margin:0 0 12px}" +
      ".fa-bar-row{display:grid;grid-template-columns:82px 1fr auto;align-items:center;gap:10px;margin:7px 0;font-size:.8rem}" +
      ".fa-bar-track{height:10px;border-radius:999px;background:#e1ece9;overflow:hidden}" +
      ".fa-bar-fill{height:100%;width:0;border-radius:999px;background:linear-gradient(90deg,#0D9488,#34d399);transition:width .9s ease}" +
      ".fa-records{margin-top:14px}.fa-records h3{margin:0 0 8px;font-size:.95rem}" +
      ".fa-record-row{display:flex;align-items:center;gap:10px;padding:7px 0;border-top:1px solid #e1ece9;font-size:.85rem;color:#123d34;text-decoration:none}" +
      ".fa-record-row .fa-record-rank{font-weight:800;color:#0b6e5d;min-width:20px}" +
      ".fa-record-row .fa-record-title{flex:1;min-width:0;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
      ".fa-record-row .fa-record-fig{font-weight:800;white-space:nowrap}" +
      "@media(prefers-reduced-motion:reduce){.fa-bar-fill,.fa-follow-btn{transition:none}}";
    document.head.appendChild(st);
  }

  function countUp(el, target) {
    if (reduced || !(target > 0)) { el.innerHTML = money(target); return; }
    var t0 = null, dur = 1100;
    function step(ts) {
      if (!t0) t0 = ts;
      var p = Math.min(1, (ts - t0) / dur);
      var v = target * (1 - Math.pow(1 - p, 3));
      el.textContent = "$" + Math.round(v).toLocaleString("en-US");
      if (p < 1) requestAnimationFrame(step); else el.innerHTML = money(target);
    }
    requestAnimationFrame(step);
  }

  function followingHtml() {
    var map = following(), ids = Object.keys(map);
    if (!ids.length) return "";
    var chips = ids.map(function (id) {
      return '<span class="fa-following-chip"><a href="/movie?id=' + encodeURIComponent(id) +
        '" style="color:inherit;text-decoration:none">' + esc(map[id].title || titleOf(id) || "Movie") +
        '</a><button type="button" data-fa-unfollow="' + esc(id) + '" aria-label="Unfollow ' +
        esc(map[id].title || "") + '">×</button></span>';
    }).join("");
    return '<div class="fa-following" data-fa-following><h3>Your Following (' + ids.length +
      ')</h3><div class="fa-following-list">' + chips + "</div></div>";
  }

  function overallHtml(a) {
    if (!(a.grand > 0)) return "";
    var maxLang = a.langs.length ? a.langs[0].total : 1;
    var bars = a.langs.map(function (x) {
      var pct = Math.max(2, Math.round(x.total / maxLang * 100));
      var share = Math.round(x.total / a.grand * 100);
      return '<div class="fa-bar-row"><span>' + esc(LANG[x.lang] || x.lang) +
        '</span><span class="fa-bar-track"><span class="fa-bar-fill" data-fa-bar="' + pct +
        '" style="display:block"></span></span><span>' + share + "%</span></div>";
    }).join("");
    var records = a.top.map(function (t, i) {
      var name = titleOf(t.id);
      if (!name) return "";
      return '<a class="fa-record-row" href="/movie?id=' + encodeURIComponent(t.id) +
        '"><span class="fa-record-rank">' + (i + 1) + '</span><span class="fa-record-title">' +
        esc(name) + '</span><span class="fa-record-fig">' + money(t.total) + "</span></a>";
    }).join("");
    return '<div class="fa-overall" data-fa-overall><h3>Overall on FlickAtlas</h3>' +
      '<p class="fa-live-note">Tracked day-wise total across ' + a.tracked +
      ' titles (India Net + Overseas, as reported): <b>' + money(a.grand) + "</b></p>" + bars +
      (records ? '<div class="fa-records"><h3>Top Tracked Totals</h3>' + records + "</div>" : "") +
      "</div>";
  }

  function decorateFollowButtons(section) {
    var map = following();
    section.querySelectorAll(".fa-box-latest-card[data-movie-id]").forEach(function (card) {
      if (card.querySelector(".fa-follow-btn")) return;
      var id = card.getAttribute("data-movie-id");
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "fa-follow-btn" + (map[id] ? " is-on" : "");
      btn.setAttribute("data-fa-follow", id);
      btn.textContent = map[id] ? "Following ✓" : "+ Follow";
      card.appendChild(btn);
    });
  }

  function refreshFollowing(section) {
    var old = section.querySelector("[data-fa-following]");
    var html = followingHtml();
    if (old) { if (html) old.outerHTML = html; else old.remove(); }
    else if (html) {
      var strip = section.querySelector("[data-fa-live-strip]");
      if (strip) strip.insertAdjacentHTML("afterend", html);
    }
    var map = following();
    section.querySelectorAll("[data-fa-follow]").forEach(function (btn) {
      var on = !!map[btn.getAttribute("data-fa-follow")];
      btn.classList.toggle("is-on", on);
      btn.textContent = on ? "Following ✓" : "+ Follow";
    });
  }

  function mount(section) {
    if (!section || section.querySelector("[data-fa-live-strip]")) {
      if (section) decorateFollowButtons(section);
      return;
    }
    injectStyles();
    var a = aggregate();
    var strip = document.createElement("div");
    strip.className = "fa-live-strip";
    strip.setAttribute("data-fa-live-strip", "");
    strip.innerHTML = '<span class="fa-live-tag"><span class="live-dot"></span>Live</span>' +
      '<span class="fa-live-fig" data-fa-live-fig></span>' +
      '<span class="fa-live-note">reported on the latest tracked day' +
      (a.latest ? " (" + esc(fmtDay(a.latest)) + ")" : "") + " across " + a.latestTitles +
      " title" + (a.latestTitles === 1 ? "" : "s") + " · updates hourly</span>";
    var head = section.querySelector(".section-head");
    if (head) head.insertAdjacentElement("afterend", strip);
    else section.insertAdjacentElement("afterbegin", strip);
    countUp(strip.querySelector("[data-fa-live-fig]"), a.latestSum);
    var html = followingHtml();
    if (html) strip.insertAdjacentHTML("afterend", html);
    section.insertAdjacentHTML("beforeend", overallHtml(a));
    decorateFollowButtons(section);
    /* animate bars when visible */
    var fills = section.querySelectorAll("[data-fa-bar]");
    function showBars() { fills.forEach(function (f) { f.style.width = f.getAttribute("data-fa-bar") + "%"; }); }
    if (reduced || !("IntersectionObserver" in window)) showBars();
    else {
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (e) { if (e.isIntersecting) { showBars(); io.disconnect(); } });
      }, { threshold: 0.2 });
      var overall = section.querySelector("[data-fa-overall]");
      if (overall) io.observe(overall); else showBars();
    }
  }

  document.addEventListener("click", function (ev) {
    var followBtn = ev.target.closest ? ev.target.closest("[data-fa-follow]") : null;
    var unfollowBtn = ev.target.closest ? ev.target.closest("[data-fa-unfollow]") : null;
    if (!followBtn && !unfollowBtn) return;
    var section = document.querySelector("#homeBoxOffice") ||
                  document.querySelector('[data-sec="box-office"]');
    var map = following();
    if (followBtn) {
      var id = followBtn.getAttribute("data-fa-follow");
      if (map[id]) delete map[id];
      else map[id] = { title: titleOf(id), added: Date.now() };
    } else {
      delete map[unfollowBtn.getAttribute("data-fa-unfollow")];
    }
    saveFollowing(map);
    if (section) refreshFollowing(section);
  });

  function findSection() {
    return document.querySelector("#homeBoxOffice") ||
           document.querySelector('[data-sec="box-office"]');
  }
  function boot() {
    var s = findSection();
    if (s) mount(s);
    /* homepage renders async + industry switcher re-renders cards:
       keep follow buttons decorated without touching the section */
    var mo = new MutationObserver(function () {
      var sec = findSection();
      if (sec) mount(sec);
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
