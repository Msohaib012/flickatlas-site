/* fa-live layer contract: script wired into homepage + box-office shells,
   honest labelling, own-data only, follow via localStorage. */
const fs = require("fs");
const assert = require("assert");
const index = fs.readFileSync("index.html", "utf8");
const bo = fs.readFileSync("box-office/index.html", "utf8");
const live = fs.readFileSync("js/fa-live.js", "utf8");
assert(index.includes("/js/fa-live.js?v=fa-live-"), "homepage loads fa-live");
assert(bo.includes("/js/fa-live.js?v=fa-live-"), "box-office page loads fa-live");
assert(index.indexOf("fa-live.js") > index.indexOf("page-index.js"), "fa-live after page-index");
assert(live.includes("FA_DAYWISE") && live.includes("FA_PUBLISHED"), "own pipeline data only");
assert(!/verticalbox/i.test(live + index + bo), "no other site name/link");
assert(live.includes("localStorage") && live.includes("fa-following-v1"), "follow stored locally");
assert(live.includes("updates hourly"), "honest update cadence, no fake real-time");
assert(live.includes("prefers-reduced-motion"), "reduced motion respected");
console.log("test_fa_live OK");
