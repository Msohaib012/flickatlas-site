#!/usr/bin/env python3
"""FlickAtlas news scope gate — sirf film/TV/entertainment.

Doctrine (owner): politics kabhi nahi; sports, shopping deals, weather,
business/finance aur entertainment se ghair-mutalliq crime/accident
stories bhi nahi. Ye module wohi ek gate hai jo har ingestion stage
par lagta hai, taake ek jagah ka filter doosri jagah se bypass na ho:

  scripts/fetch.py        queue me daalne se pehle (source headline)
  scripts/gemini_batch.py candidate title + drafted headline (quality gate)
  scripts/apply-auto.py   articles-data.js merge se pehle (last gate)
  scripts/convert-news.py api-news feed likhne se pehle (carry-forward
                          purani off-topic entries bhi yahin girti hain)

Rule ki shakal: sakht blocklist topics + entertainment rescue. Sirf
blocklist lafz kaafi nahi — "AICWA appeals to Prime Minister to block
Netflix series" film-industry khabar hai, "OTT deal" shopping nahi,
"Real Kashmir Football Club misses Emmy" awards khabar hai. Is liye
har topic ke saath dekha jata hai ke headline me entertainment ka
asli signal (film/series/actor/awards/concert/OTT...) hai ya nahi:
signal ho to story entertainment-adjacent hai aur rehti hai; signal
na ho aur topic blocklist par ho to story off-topic hai.

Kuch patterns itne wazeh hain ke rescue bhi nahi chalta (Black Friday
sale, weather forecast, election results, stock-market guide,
sports livestream/how-to-watch) — in ka entertainment se koi lena
dena nahi hota, chahe headline me koi mashhoor naam hi kyun na ho.

Stdlib only. off_topic_reason(headline) -> "off-topic:<topic>" ya None.
"""

import re

# Entertainment ka asli signal. Naam akela signal nahi (Mamata/Chalamet
# dono naam hain) — lafz wohi jo story ko film/TV/music/celebrity
# duniya se jorta hai.
ENT_RE = re.compile(
    r"\b(films?|movies?|series|shows?|episodes?|seasons?|trailers?|teasers?|"
    r"box office|ott|netflix|prime video|disney\+?|hotstar|zee5|sonyliv|"
    r"hbo|bbc iplayer|actors?|actress(?:es)?|directors?|singers?|rappers?|"
    r"concerts?|albums?|songs?|soundtracks?|awards?|oscars?|emmys?|"
    r"grammys?|baftas?|filmfare|dramas?|soaps?|serials?|streaming|"
    r"cinemas?|theatres?|theaters?|bollywood|hollywood|kollywood|"
    r"tollywood|lollywood|celebrity|celebrities|premieres?|shoot(?:ing)?|"
    r"biopic|remake|sequel|franchise|cast(?:ing)?|starrer|starring|"
    r"bigg boss|reality show|wedding|tie the knot|birthday|red carpet|"
    r"poster|first look|music video|k-pop|idol|ost|"
    r"documentary|animation|anime|manga|web series|tv show|music|track|anthem|release|releasing|imax|cbfc|censor board|spotted|photo dump|mourns|mourning|relationship|dating|divorce|breakup|advertisement|ad campaign|viral (?:\w+ )?ad|plays at|meet at|hugs|"
    r"distribution deal|digital rights|theatrical|advance booking|"
    r"collection|crore club|housefull|blockbuster)\b",
    re.I)

# (topic, pattern, rescue_allowed)
# rescue_allowed=False: pattern milte hi off-topic, entertainment
# signal bhi nahi bachata.
_RULES = [
    # --- shopping / deals: film ke "OTT/distribution deal" ENT_RE se
    # bachte hain, lekin sale/discount wali shopping kabhi nahi.
    ("shopping", re.compile(
        r"\b(black friday|cyber monday|prime day|boxing day sale)\b", re.I),
     False),
    ("shopping", re.compile(
        r"\b(discounts?|% off|price drop|sale price|coupon|restocks?|"
        r"shopping (?:deals?|guide|sale)|deals|"
        r"offers? (?:major |big )?discounts?)\b", re.I),
     True),
    # --- weather: forecast/snowfall/heatwave khabar nahi; "Snowfall"
    # naam ki series season/renewed signal se bachti hai.
    ("weather", re.compile(r"\bweather forecast\b", re.I), False),
    ("weather", re.compile(
        r"\b(snowfall|heatwave|rainfall|monsoon|flood warning|"
        r"temperature (?:drops?|soars?|plunges?)|cold wave|"
        r"weather (?:warning|alert|update))\b", re.I),
     True),
    # --- sports: league/match/transfer khabar nahi; film/awards/song/
    # episode wali sports-adjacent entertainment rehti hai.
    ("sports", re.compile(
        r"\bhow to (?:watch|stream)\b[^.]*\b(cricket|football|nfl|nba|"
        r"nhl|tennis|ufc|boxing|premier league|world cup)\b", re.I),
     False),
    ("sports", re.compile(
        r"\b(cricket(?:ers?)?|ipl|psl|nfl|nba|nhl|premier league|"
        r"champions league|world cup|olympics?|tennis|wicket|batsman|"
        r"bowler|football (?:match|club|league|team)|soccer match|"
        r"grand prix|formula 1|f1 race)\b", re.I),
     True),
    # --- politics: election/lawmaker/party/policy khabar nahi;
    # industry ka PM/CM se milna ya film par minister ka bayan
    # entertainment signal ke saath rehta hai.
    ("politics", re.compile(
        r"\b(election (?:results?|coverage|day)|midterm elections?|"
        r"voters? (?:turnout|head)|ballot)\b", re.I),
     False),
    ("politics", re.compile(
        r"\b(lawmakers?|parliament|prime minister|chief minister|"
        r"city council|senators?|governors?|political party|politicians?|"
        r"bjp|mamata|policy overhauls?|"
        r"elections?|ministers?|white house|president trump|"
        r"licence fee|license fee)\b", re.I),
     True),
    # --- business / finance: currency, stock, startup khabar nahi;
    # box-office crore/collection ENT_RE se bachta hai.
    ("business", re.compile(
        r"\b(stock market|share prices?|sensex|nifty|inflation|"
        r"interest rates?|gdp growth|investment strateg(?:y|ies)|"
        r"rupees?\b[^.]{0,25}\b(?:journey|record low|recovery|falls?|rises?)|"
        r"currency (?:falls?|rises?|crisis)|entrepreneurial|"
        r"startup (?:funding|valuation)|venture capital)\b", re.I),
     True),
    # --- crime / accident / disaster jo entertainment se related
    # nahi: actor/director wali story signal se bachti hai, aam
    # accident/disaster nahi.
    ("crime-accident", re.compile(
        r"\b(minibus|tourists? (?:among|injured|killed)|"
        r"road accident|car crash|train (?:disaster|crash|derail)|"
        r"earthquake|landslide|building collapse|"
        r"\d+ (?:people )?(?:killed|injured) in)\b", re.I),
     True),
]


def off_topic_reason(headline):
    """Headline off-topic hai to "off-topic:<topic>", warna None."""
    text = str(headline or "").strip()
    if not text:
        return None
    has_ent = bool(ENT_RE.search(text))
    for topic, pattern, rescue_allowed in _RULES:
        if pattern.search(text):
            if rescue_allowed and has_ent:
                continue
            return f"off-topic:{topic}"
    return None


def is_on_topic(headline):
    return off_topic_reason(headline) is None
