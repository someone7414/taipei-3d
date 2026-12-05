#!/usr/bin/env python3
"""Static site generator for Lookout (瞭望台).

python3 _build/build.py [DATA_DIR] [OUT_DIR]
DATA_DIR is a checkout of the `data` branch written by collect.py.
"""
import json, os, sys, re, glob, shutil, html, math, datetime as dt
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "data")
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, "_site")

CONFIG = {
    "site": "https://someone7414.github.io/taiwan-lookout",
    "base": "/taiwan-lookout",
    "raw": "https://raw.githubusercontent.com/someone7414/taiwan-lookout/data",
    "bmc_id": "oscarkuo",
    "window_days": 30,
    "min_route_flights": 6,
    "min_airline_flights": 4,
}
B = CONFIG["base"]
TW = dt.timezone(dt.timedelta(hours=8))
NOW = dt.datetime.now(TW)
TODAY = NOW.strftime("%Y-%m-%d")
V = NOW.strftime("%Y%m%d%H")
TW_AIRPORTS = ["TPE", "TSA", "KHH", "RMQ", "TNN", "CYI", "HUN", "TTT", "MZG", "KNH", "LZN", "MFK", "GNI", "KYD", "CMJ", "WOT"]

# Short, human names for carriers whose official names are company registrations.
AIRLINE_FIX = {
    "CI": ("中華航空", "China Airlines"), "BR": ("長榮航空", "EVA Air"), "JX": ("星宇航空", "STARLUX Airlines"),
    "IT": ("台灣虎航", "Tigerair Taiwan"), "AE": ("華信航空", "Mandarin Airlines"), "B7": ("立榮航空", "UNI Air"),
    "DA": ("德安航空", "Daily Air"), "CX": ("國泰航空", "Cathay Pacific"), "NH": ("全日空", "ANA"),
    "JL": ("日本航空", "Japan Airlines"), "KE": ("大韓航空", "Korean Air"), "OZ": ("韓亞航空", "Asiana Airlines"),
    "SQ": ("新加坡航空", "Singapore Airlines"), "TG": ("泰國航空", "Thai Airways"), "VN": ("越南航空", "Vietnam Airlines"),
    "MM": ("樂桃航空", "Peach"), "GK": ("捷星日本", "Jetstar Japan"), "TR": ("酷航", "Scoot"), "UA": ("聯合航空", "United Airlines"),
    "AA": ("美國航空", "American Airlines"), "DL": ("達美航空", "Delta Air Lines"), "EK": ("阿聯酋航空", "Emirates"),
    "TK": ("土耳其航空", "Turkish Airlines"), "KL": ("荷蘭皇家航空", "KLM"), "AF": ("法國航空", "Air France"),
    "LH": ("漢莎航空", "Lufthansa"), "QF": ("澳洲航空", "Qantas"), "NZ": ("紐西蘭航空", "Air New Zealand"),
    "PR": ("菲律賓航空", "Philippine Airlines"), "5J": ("宿霧太平洋", "Cebu Pacific"), "VJ": ("越捷航空", "VietJet Air"),
    "FD": ("泰亞洲航空", "Thai AirAsia"), "AK": ("亞洲航空", "AirAsia"), "D7": ("全亞洲航空", "AirAsia X"),
    "MU": ("中國東方航空", "China Eastern"), "CA": ("中國國際航空", "Air China"), "CZ": ("中國南方航空", "China Southern"),
    "MF": ("廈門航空", "Xiamen Airlines"), "HX": ("香港航空", "Hong Kong Airlines"), "UO": ("香港快運", "HK Express"),
    "NX": ("澳門航空", "Air Macau"), "7C": ("濟州航空", "Jeju Air"), "LJ": ("真航空", "Jin Air"), "TW": ("德威航空", "T'way Air"),
    "ZE": ("易斯達航空", "Eastar Jet"), "BX": ("釜山航空", "Air Busan"), "RS": ("首爾航空", "Air Seoul"),
    "5X": ("UPS 航空", "UPS Airlines"), "FX": ("聯邦快遞", "FedEx"), "MH": ("馬來西亞航空", "Malaysia Airlines"),
    "GA": ("印尼航空", "Garuda Indonesia"), "BI": ("汶萊皇家航空", "Royal Brunei"), "OD": ("馬印航空", "Batik Air Malaysia"),
    "QR": ("卡達航空", "Qatar Airways"), "AC": ("加拿大航空", "Air Canada"), "AS": ("阿拉斯加航空", "Alaska Airlines"),
    "HA": ("夏威夷航空", "Hawaiian Airlines"), "QH": ("越竹航空", "Bamboo Airways"), "3U": ("四川航空", "Sichuan Airlines"),
    "FM": ("上海航空", "Shanghai Airlines"), "SC": ("山東航空", "Shandong Airlines"), "ZH": ("深圳航空", "Shenzhen Airlines"),
    "HO": ("吉祥航空", "Juneyao Air"), "9C": ("春秋航空", "Spring Airlines"), "IJ": ("春秋航空日本", "Spring Japan"),
    "8L": ("祥鵬航空", "Lucky Air"), "Y8": ("揚子江快運", "Yangtze River Express"), "CV": ("盧森堡貨運航空", "Cargolux"),
    "PO": ("寶勝航空", "Polar Air Cargo"), "K4": ("卡利塔航空", "Kalitta Air"), "5Y": ("亞特拉斯航空", "Atlas Air"),
}
COUNTRY_ZH = {"TW": "台灣", "JP": "日本", "KR": "韓國", "CN": "中國", "HK": "香港", "MO": "澳門", "US": "美國", "TH": "泰國",
              "VN": "越南", "SG": "新加坡", "PH": "菲律賓", "MY": "馬來西亞", "ID": "印尼", "AU": "澳洲", "NZ": "紐西蘭",
              "CA": "加拿大", "GB": "英國", "FR": "法國", "DE": "德國", "NL": "荷蘭", "TR": "土耳其", "AE": "阿聯酋",
              "QA": "卡達", "IN": "印度", "KH": "柬埔寨", "MM": "緬甸", "BN": "汶萊", "AT": "奧地利", "IT": "義大利", "CZ": "捷克",
              "GU": "關島", "MP": "北馬里亞納", "PW": "帛琉", "LA": "寮國", "MN": "蒙古", "LU": "盧森堡", "CH": "瑞士"}
COUNTRY_EN = {"TW": "Taiwan", "JP": "Japan", "KR": "South Korea", "CN": "China", "HK": "Hong Kong", "MO": "Macau", "US": "United States",
              "TH": "Thailand", "VN": "Vietnam", "SG": "Singapore", "PH": "Philippines", "MY": "Malaysia", "ID": "Indonesia",
              "AU": "Australia", "NZ": "New Zealand", "CA": "Canada", "GB": "United Kingdom", "FR": "France", "DE": "Germany",
              "NL": "Netherlands", "TR": "Türkiye", "AE": "UAE", "QA": "Qatar", "IN": "India", "KH": "Cambodia", "MM": "Myanmar",
              "BN": "Brunei", "AT": "Austria", "IT": "Italy", "CZ": "Czechia", "GU": "Guam", "MP": "N. Mariana Is.", "PW": "Palau",
              "LA": "Laos", "MN": "Mongolia", "LU": "Luxembourg", "CH": "Switzerland"}

esc = html.escape


def T(zh, en):
    return f'<span class="zh">{zh}</span><span class="en" lang="en">{en}</span>'


def load(name, default):
    try:
        with open(os.path.join(DATA, name), encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


REF = load("ref.json", {"airlines": {}, "airports": {}})


def clean_zh(s):
    s = re.sub(r"(股份有限公司|有限公司|台灣分公司|臺灣分公司|分公司|公司)", "", s or "")
    s = re.sub(r"^(新加坡|香港|日|韓|美|英|荷|法|德|泰|越|菲|馬|澳|紐|加|阿聯|卡達|土|印|中|大陸|國)?商", "", s)
    return s.strip().replace("  ", " ")


def airline_name(code):
    if code in AIRLINE_FIX:
        return AIRLINE_FIX[code]
    r = REF["airlines"].get(code)
    if not r:
        return (code, code)
    en = (r[1] or code).strip()
    if en.isupper() and len(en) > 4:
        en = en.title()
    return (clean_zh(r[0]) or en, en)


def airline_icao(code):
    r = REF["airlines"].get(code)
    return (r[2] if r else "") or ""


def airport_name(code):
    r = REF["airports"].get(code)
    if not r:
        return (code, code)
    zh, en, czh, cen = r[0] or code, r[1] or code, r[2], r[3]
    en = en.title() if en.isupper() else en
    return (zh, en)


def airport_country(code):
    r = REF["airports"].get(code)
    return (r[4] if r else "") or ""


def mins(a, b):
    try:
        ta = dt.datetime.fromisoformat(a)
        tb = dt.datetime.fromisoformat(b)
        return round((tb - ta).total_seconds() / 60)
    except Exception:
        return None


# ------------------------------------------------------------------ data
def load_flights():
    start = (NOW - dt.timedelta(days=CONFIG["window_days"])).strftime("%Y-%m-%d")
    rows = []
    days = []
    for fn in sorted(glob.glob(os.path.join(DATA, "fids", "*.json"))):
        date = os.path.basename(fn)[:-5]
        if date < start or date > TODAY:
            continue
        days.append(date)
        d = json.load(open(fn, encoding="utf-8"))
        for key, r in d["f"].items():
            a, di, al, n, o, s, e, x, rem, ac, cargo, cs, tm, g = r
            cancelled = "取消" in rem or "CANCEL" in rem.upper()
            delay = mins(s, x) if x else None
            if delay is not None and (delay < -120 or delay > 24 * 60):
                delay = None
            rows.append({"date": date, "ap": a, "dir": di, "al": al, "no": n, "fl": al + n, "other": o, "s": s, "x": x,
                         "rem": rem, "ac": ac, "cargo": cargo, "cs": cs, "cx": cancelled, "delay": delay})
    return rows, days


def summarize(fl):
    n = len(fl)
    done = [f for f in fl if f["delay"] is not None]
    cx = sum(1 for f in fl if f["cx"])
    ontime = sum(1 for f in done if f["delay"] <= 15)
    late = [f["delay"] for f in done if f["delay"] > 0]
    return {
        "n": n, "done": len(done), "cx": cx,
        "ontime": round(100 * ontime / len(done)) if done else None,
        "avg": round(sum(max(0, f["delay"]) for f in done) / len(done)) if done else None,
        "late": len(late),
    }


def unique_flights(fl):
    """A domestic flight shows up once at each airport; count it at its departure airport only."""
    out = []
    for f in fl:
        if f["dir"] == "A" and f["other"] in TW_AIRPORTS:
            continue
        out.append(f)
    return out


def route_id(f):
    a, o = f["ap"], f["other"]
    if o in TW_AIRPORTS:
        a, o = sorted([a, o])
    return f"{a}-{o}".lower()


# ------------------------------------------------------------------ html shell
NAV = [("", "即時雷達", "Live radar"), ("airports/", "機場", "Airports"), ("airlines/", "航空公司", "Airlines"),
       ("routes/", "航線", "Routes"), ("about/", "關於資料", "About")]

LOGO = ('<svg class="logo" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="1.5"/>'
        '<circle cx="12" cy="12" r="5.5" fill="none" stroke="currentColor" stroke-width="1.5" opacity=".55"/>'
        '<path d="M12 12 L19.2 5.2" stroke="var(--sodium)" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/></svg>')


def head(title, desc, path, extra=""):
    url = CONFIG["site"] + "/" + path
    return f"""<!doctype html>
<html lang="zh-Hant-TW" data-lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc)}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="website"><meta property="og:title" content="{esc(title)}"><meta property="og:description" content="{esc(desc)}"><meta property="og:url" content="{url}">
<meta name="theme-color" content="#0b1020">
<meta name="color-scheme" content="dark">
<link rel="icon" href="{B}/assets/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="{B}/assets/style.css?v={V}">
<script>try{{var l=localStorage.getItem("lk-lang");if(l)document.documentElement.dataset.lang=l}}catch(e){{}}</script>
{extra}
</head>"""


def header(active, floating=False):
    links = "".join(f'<a href="{B}/{p}"{" aria-current=page" if p == active else ""}>{T(zh, en)}</a>' for p, zh, en in NAV)
    return f"""<header class="bar{' bar-float' if floating else ''}">
  <a class="brand" href="{B}/">{LOGO}<span>{T('瞭望台', 'Lookout')}</span></a>
  <nav class="nav" aria-label="主選單">{links}</nav>
  <div class="seg" role="group" aria-label="Language"><button type="button" data-set-lang="zh">中</button><button type="button" data-set-lang="en">EN</button></div>
</header>"""


def footer():
    return f"""<footer class="foot">
  <div class="wrap foot-in">
    <div>
      <a class="brand brand-sm" href="{B}/">{LOGO}<span>{T('瞭望台', 'Lookout')}</span></a>
      <p>{T('台灣上空的飛機與海峽裡的船，每十分鐘更新。航機位置來自 ADSB.lol 與 OpenSky Network 的志願接收站，航班時刻來自交通部 TDX 運輸資料流通服務。',
            'Planes over Taiwan and ships in the strait, updated every ten minutes. Aircraft positions come from volunteer receivers on ADSB.lol and the OpenSky Network; flight times from the MOTC TDX open data service.')}</p>
    </div>
    <nav aria-label="More">
      <a href="{B}/airports/">{T('機場準點率', 'Airport on-time stats')}</a>
      <a href="{B}/about/">{T('資料與方法', 'Data and methods')}</a>
      <a href="{B}/privacy/">{T('隱私權', 'Privacy')}</a>
    </nav>
    <nav aria-label="Other sites">
      <a href="https://someone7414.github.io/taiwan-calculators/">{T('台灣生活計算機', 'Taiwan calculators')}</a>
      <a href="https://someone7414.github.io/japan-trip-planner/">{T('日本旅遊規劃', 'Japan trip planner')}</a>
      <a href="https://someone7414.github.io/elsewhere/">Elsewhere</a>
    </nav>
  </div>
</footer>"""


BMC = (f'<script data-name="BMC-Widget" data-cfasync="false" src="https://cdnjs.buymeacoffee.com/1.0.0/widget.prod.min.js" '
       f'data-id="{CONFIG["bmc_id"]}" data-description="Support me on Buy me a coffee!" data-message="" data-color="#ffc24b" '
       f'data-position="Right" data-x_margin="18" data-y_margin="18"></script>')


def site_js(extra=""):
    return (f'<script>window.LK={{base:"{B}",raw:"{CONFIG["raw"]}"}};</script>'
            f'<script src="{B}/assets/site.js?v={V}" defer></script>{extra}')


PAGES = []


def write(path, doc, prio="0.6"):
    full = os.path.join(OUT, path, "index.html") if not path.endswith(".html") else os.path.join(OUT, path)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "w", encoding="utf-8") as f:
        f.write(doc)
    PAGES.append((path, prio))


def page(path, title, desc, body, active="", extra_head="", scripts="", prio="0.6", cls=""):
    doc = (head(title, desc, path, extra_head) + f'\n<body class="{cls}">\n' + header(active) +
           f'\n<main class="wrap main">{body}</main>\n' + footer() + "\n" + BMC + site_js(scripts) + "\n</body>\n</html>\n")
    write(path, doc, prio)


# ------------------------------------------------------------------ components
def pct(v):
    return "–" if v is None else f"{v}%"


def mn(v):
    return "–" if v is None else f"{v}"


def stat_tiles(s, nd):
    perday = round(s["n"] / nd) if nd else s["n"]
    return f"""<div class="tiles">
  <div class="tile"><div class="k">{T('每日航班', 'Flights a day')}</div><div class="v">{perday:,}</div></div>
  <div class="tile"><div class="k">{T('準點率', 'On time')}</div><div class="v">{pct(s['ontime'])}</div><div class="h">{T('實際時間與表定差 15 分鐘內', 'within 15 min of schedule')}</div></div>
  <div class="tile"><div class="k">{T('平均延誤', 'Average delay')}</div><div class="v">{mn(s['avg'])}<small>{T(' 分', ' min')}</small></div></div>
  <div class="tile"><div class="k">{T('取消', 'Cancelled')}</div><div class="v">{s['cx']:,}</div><div class="h">{T(f'共 {s["n"]:,} 班', f'of {s["n"]:,} flights')}</div></div>
</div>"""


def hour_chart(fl, label_zh, label_en):
    """Average departure delay by scheduled hour (single series bar chart)."""
    by = defaultdict(list)
    for f in fl:
        if f["delay"] is not None:
            try:
                by[int(f["s"][11:13])].append(max(0, f["delay"]))
            except Exception:
                pass
    vals = [(h, round(sum(by[h]) / len(by[h])) if by[h] else None, len(by[h])) for h in range(24)]
    mx = max([v for _, v, _ in vals if v is not None] + [10])
    mx = int(math.ceil(mx / 10.0) * 10)
    W_, H_, pl, pb, pt = 720, 200, 34, 24, 10
    bw = (W_ - pl) / 24
    bars, grid = [], []
    for g in range(0, mx + 1, max(10, mx // 4 // 10 * 10 or 10)):
        y = pt + (H_ - pt - pb) * (1 - g / mx)
        grid.append(f'<line x1="{pl}" x2="{W_}" y1="{y:.1f}" y2="{y:.1f}" class="g"/><text x="{pl-6}" y="{y+4:.1f}" class="ax" text-anchor="end">{g}</text>')
    for h, v, n in vals:
        x = pl + h * bw + 2
        if h % 3 == 0:
            bars.append(f'<text x="{x + (bw-4)/2:.1f}" y="{H_-6}" class="ax" text-anchor="middle">{h:02d}</text>')
        if v is None or n < 5:
            continue
        hh = max(2, (H_ - pt - pb) * v / mx)
        y = H_ - pb - hh
        bars.append(f'<rect class="bar" x="{x:.1f}" y="{y:.1f}" width="{bw-4:.1f}" height="{hh:.1f}" rx="3" data-tip="{h:02d}:00 · {v} min · n={n}"><title>{h:02d}:00–{h:02d}:59 平均延誤 {v} 分（{n} 班）</title></rect>')
    return f"""<figure class="chart">
  <figcaption>{T(label_zh, label_en)}</figcaption>
  <svg viewBox="0 0 {W_} {H_}" role="img" aria-label="{esc(label_en)}">{''.join(grid)}{''.join(bars)}</svg>
  <div class="chart-note">{T('橫軸為表定時刻，縱軸為平均延誤分鐘（提早視為 0）', 'Hour of scheduled time; average delay in minutes, early counts as 0')}</div>
</figure>"""


def bar_list(items, unit_zh="班", unit_en="flights"):
    if not items:
        return ""
    mx = max(v for _, _, v in items) or 1
    rows = "".join(
        f'<li><a href="{href}" class="bl-name">{label}</a><span class="bl-track"><span style="width:{max(2, 100 * v / mx):.1f}%"></span></span><span class="bl-v">{v:,}</span></li>'
        if href else
        f'<li><span class="bl-name">{label}</span><span class="bl-track"><span style="width:{max(2, 100 * v / mx):.1f}%"></span></span><span class="bl-v">{v:,}</span></li>'
        for label, href, v in items)
    return f'<ol class="barlist">{rows}</ol>'


def ap_label(code):
    zh, en = airport_name(code)
    return T(f"{esc(zh)} <b>{code}</b>", f"{esc(en)} <b>{code}</b>")


def al_label(code):
    zh, en = airline_name(code)
    return T(esc(zh), esc(en))


def crumbs(*parts):
    items = [f'<a href="{B}/">{T("瞭望台", "Lookout")}</a>']
    for label, href in parts:
        items.append(f'<a href="{href}">{label}</a>' if href else f'<span>{label}</span>')
    return '<nav class="crumbs" aria-label="breadcrumb">' + '<span class="sep">/</span>'.join(items) + "</nav>"


# ------------------------------------------------------------------ pages
def build_home(live):
    n_p = len(live.get("planes", []))
    title = "瞭望台 Lookout｜台灣上空即時航機與台灣海峽船舶雷達"
    desc = "即時地圖顯示台灣上空每一架飛機與台灣海峽的船舶，可以回放過去 24 小時，並查看各機場準點率、航空公司與航線統計。Live map of planes over Taiwan and ships in the Taiwan Strait with 24-hour replay."
    extra = ('<link rel="preconnect" href="https://tiles.openfreemap.org"><link rel="stylesheet" href="https://unpkg.com/maplibre-gl@5.24.1/dist/maplibre-gl.css">')
    body = f"""
<div id="map" class="map" aria-label="{esc('台灣上空即時航機地圖')}"></div>
<aside class="sheet" id="sheet" aria-label="{esc('航機列表')}">
  <div class="grab" id="grab" aria-hidden="true"><span></span></div>
  <div class="sheet-head">
    <div class="counts">
      <div><b id="n-planes">{n_p}</b> {T('架飛機', 'planes')}</div>
      <div><b id="n-ships">0</b> {T('艘船', 'ships')}</div>
    </div>
    <div class="stamp" id="stamp" aria-live="polite">{T('載入中', 'Loading')}</div>
  </div>
  <div class="replay" id="replay">
    <button type="button" class="play" id="play" aria-label="Play replay"><svg viewBox="0 0 24 24" aria-hidden="true"><path class="i-play" d="M8 5.5v13l10.5-6.5z"/><path class="i-pause" d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg></button>
    <input type="range" id="scrub" min="0" max="0" value="0" step="1" aria-label="{esc('回放時間 Replay time')}">
    <button type="button" class="live-btn is-live" id="golive">{T('即時', 'Live')}</button>
  </div>
  <div class="sheet-body" id="sheet-body">
    <div class="seg seg-wide" role="tablist">
      <button type="button" role="tab" data-tab="planes" aria-selected="true">{T('飛機', 'Planes')}</button>
      <button type="button" role="tab" data-tab="ships" aria-selected="false">{T('船舶', 'Ships')}</button>
    </div>
    <label class="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
      <input id="q" type="search" placeholder="航班、航空公司、機型、船名" data-ph-en="Flight, airline, aircraft, ship" autocomplete="off"></label>
    <div id="detail" class="detail" hidden></div>
    <ul class="list" id="list"></ul>
    <p class="empty" id="ships-empty" hidden>{T('船舶資料尚未開通。海峽的船位來自 AIS 訊號，需要設定 aisstream.io 的免費金鑰後才會出現。', 'Ship positions are not switched on yet. They come from AIS signals and need a free aisstream.io key before they appear.')}</p>
    <nav class="sheet-links" aria-label="More">{''.join(f'<a href="{B}/{p}">{T(zh, en)}</a>' for p, zh, en in NAV[1:])}</nav>
  </div>
</aside>
<div class="legend" aria-hidden="true">
  <span><i class="lg-plane"></i>{T('飛機', 'Plane')}</span><span><i class="lg-low"></i>{T('3,000 公尺以下', 'Under 10,000 ft')}</span><span><i class="lg-ship"></i>{T('船舶', 'Ship')}</span>
</div>
<noscript><p class="wrap">這個地圖需要 JavaScript。This map needs JavaScript.</p></noscript>
"""
    doc = (head(title, desc, "", extra) + '\n<body class="home">\n' + header("", floating=True) + body + BMC +
           site_js(f'<script src="https://unpkg.com/maplibre-gl@5.24.1/dist/maplibre-gl.js" defer></script><script src="{B}/assets/radar.js?v={V}" defer></script>') + "\n</body>\n</html>\n")
    write("", doc, "1.0")


def build_airports(rows, nd):
    by_ap = defaultdict(list)
    for f in rows:
        by_ap[f["ap"]].append(f)
    cards = []
    for ap in TW_AIRPORTS:
        fl = by_ap.get(ap)
        if not fl:
            continue
        dep = [f for f in fl if f["dir"] == "D"]
        arr = [f for f in fl if f["dir"] == "A"]
        sd, sa = summarize(dep), summarize(arr)
        zh, en = airport_name(ap)
        cards.append((len(fl), f"""<a class="card ap-card" href="{B}/airport/{ap.lower()}/">
  <div class="ap-code">{ap}</div><div class="ap-name">{T(esc(zh), esc(en))}</div>
  <dl class="mini"><div><dt>{T('出發準點', 'Departures on time')}</dt><dd>{pct(sd['ontime'])}</dd></div>
  <div><dt>{T('抵達準點', 'Arrivals on time')}</dt><dd>{pct(sa['ontime'])}</dd></div>
  <div><dt>{T('每日航班', 'Flights a day')}</dt><dd>{round(len(fl)/nd):,}</dd></div></dl>
  <div class="today" data-today-ap="{ap}"></div>
</a>"""))
        build_airport(ap, fl, nd)
    cards.sort(key=lambda c: -c[0])
    body = f"""{crumbs((T('機場', 'Airports'), None))}
<h1>{T('台灣各機場準點率', 'On-time performance at Taiwan airports')}</h1>
<p class="lede">{T(f'過去 {nd} 天的出發與抵達準點率，加上今天到目前為止的即時狀況。準點的定義是實際時間與表定時間相差 15 分鐘以內。',
                    f'Departure and arrival punctuality over the last {nd} days, plus how today is going so far. On time means within 15 minutes of the scheduled time.')}</p>
<div class="grid cards">{''.join(c for _, c in cards)}</div>"""
    page("airports/", "台灣各機場航班準點率與延誤統計｜瞭望台 Lookout",
         "桃園、松山、高雄、台中等台灣機場的航班準點率、平均延誤與取消班次，每天更新。On-time rates and delays at Taiwan airports.",
         body, "airports/", scripts=f'<script src="{B}/assets/board.js?v={V}" defer></script>', prio="0.9")


def build_airport(ap, fl, nd):
    zh, en = airport_name(ap)
    dep = [f for f in fl if f["dir"] == "D"]
    arr = [f for f in fl if f["dir"] == "A"]
    s_all = summarize(fl)
    sd, sa = summarize(dep), summarize(arr)
    dests = Counter(f["other"] for f in fl)
    top_dest = [(ap_label(o), f"{B}/route/{route_id({'ap': ap, 'other': o})}/" if (o, ap) and ROUTE_OK.get(route_id({'ap': ap, 'other': o})) else None, n)
                for o, n in dests.most_common(15)]
    als = Counter(f["al"] for f in fl)
    top_al = [(al_label(a), f"{B}/airline/{a.lower()}/" if AIRLINE_OK.get(a) else None, n) for a, n in als.most_common(12)]
    worst = sorted([f for f in dep if f["delay"] is not None], key=lambda f: -f["delay"])[:8]
    worst_rows = "".join(f"<tr><td>{f['date'][5:]}</td><td><b>{f['fl']}</b></td><td>{ap_label(f['other'])}</td><td class='num'>{f['s'][11:16]}</td><td class='num'>{f['x'][11:16]}</td><td class='num late'>+{f['delay']}</td></tr>" for f in worst)
    body = f"""{crumbs((T('機場', 'Airports'), f'{B}/airports/'), (ap, None))}
<h1>{T(f'{esc(zh)}（{ap}）航班準點率', f'{esc(en)} ({ap}) on-time performance')}</h1>
<p class="lede">{T(f'過去 {nd} 天 {esc(zh)} 共有 {s_all["n"]:,} 個航班紀錄，出發準點率 {pct(sd["ontime"])}，抵達準點率 {pct(sa["ontime"])}。下方「今天」是即時資料，每 30 分鐘更新。',
                    f'{s_all["n"]:,} flights at {esc(en)} over the last {nd} days. Departures on time {pct(sd["ontime"])}, arrivals {pct(sa["ontime"])}. The “Today” board below is live and refreshes every 30 minutes.')}</p>
<h2>{T('出發', 'Departures')}</h2>{stat_tiles(sd, nd)}
<h2>{T('抵達', 'Arrivals')}</h2>{stat_tiles(sa, nd)}
{hour_chart(dep, '出發延誤：一天中哪個時段最容易誤點', 'Departure delay by hour of day')}
<section class="board" data-board-ap="{ap}">
  <div class="board-head"><h2>{T('今天', 'Today')}</h2>
    <div class="seg" role="tablist"><button type="button" data-dir="D" aria-selected="true">{T('出發', 'Departures')}</button><button type="button" data-dir="A" aria-selected="false">{T('抵達', 'Arrivals')}</button></div></div>
  <p class="board-sum" aria-live="polite"></p>
  <div class="table-wrap"><table class="tbl board-tbl"><thead><tr><th>{T('表定', 'Sched')}</th><th>{T('航班', 'Flight')}</th><th>{T('目的地／出發地', 'To / from')}</th><th>{T('實際', 'Actual')}</th><th>{T('狀態', 'Status')}</th></tr></thead><tbody></tbody></table></div>
</section>
<div class="two">
  <section><h2>{T('最多航班的航點', 'Busiest destinations')}</h2>{bar_list(top_dest)}</section>
  <section><h2>{T('最多航班的航空公司', 'Busiest airlines')}</h2>{bar_list(top_al)}</section>
</div>
{f'<section><h2>{T("延誤最久的出發航班", "Longest departure delays")}</h2><div class="table-wrap"><table class="tbl"><thead><tr><th>{T("日期", "Date")}</th><th>{T("航班", "Flight")}</th><th>{T("目的地", "To")}</th><th class="num">{T("表定", "Sched")}</th><th class="num">{T("實際", "Actual")}</th><th class="num">{T("延誤分", "Late, min")}</th></tr></thead><tbody>{worst_rows}</tbody></table></div></section>' if worst else ''}
"""
    page(f"airport/{ap.lower()}/", f"{zh} {ap} 航班準點率、延誤與今日航班｜瞭望台 Lookout",
         f"{zh}（{en}, {ap}）過去 {nd} 天的出發與抵達準點率、平均延誤、取消班次與各時段延誤，以及今天的即時航班狀態。",
         body, "airports/", scripts=f'<script src="{B}/assets/board.js?v={V}" defer></script>', prio="0.8")


AIRLINE_OK, ROUTE_OK = {}, {}


def build_airlines(rows, nd):
    uf = unique_flights(rows)
    by = defaultdict(list)
    for f in uf:
        by[f["al"]].append(f)
    items = []
    for al, fl in by.items():
        if len(fl) < CONFIG["min_airline_flights"] or not al:
            continue
        AIRLINE_OK[al] = True
    for al, fl in by.items():
        if not AIRLINE_OK.get(al):
            continue
        s = summarize(fl)
        zh, en = airline_name(al)
        items.append((len(fl), al, zh, en, s))
        build_airline(al, fl, nd, s)
    items.sort(key=lambda x: -x[0])
    rows_html = "".join(
        f"<tr data-q='{esc((al + ' ' + zh + ' ' + en + ' ' + airline_icao(al)).lower())}'><td><a href='{B}/airline/{al.lower()}/'><b>{al}</b> {T(esc(zh), esc(en))}</a></td>"
        f"<td class='num'>{round(n / nd):,}</td><td class='num'>{pct(s['ontime'])}</td><td class='num'>{mn(s['avg'])}</td></tr>"
        for n, al, zh, en, s in items)
    body = f"""{crumbs((T('航空公司', 'Airlines'), None))}
<h1>{T('飛台灣的航空公司', 'Airlines flying to and from Taiwan')}</h1>
<p class="lede">{T(f'{len(items)} 家航空公司過去 {nd} 天在台灣機場的實際營運紀錄。共掛班號只算實際執飛的那一家。',
                    f'{len(items)} airlines and their actual operations at Taiwan airports over the last {nd} days. Codeshares count only for the operating carrier.')}</p>
<label class="search search-page"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><input type="search" data-filter="#al-tbl" placeholder="搜尋航空公司" data-ph-en="Search airlines"></label>
<div class="table-wrap"><table class="tbl" id="al-tbl"><thead><tr><th>{T('航空公司', 'Airline')}</th><th class="num">{T('每日航班', 'Flights a day')}</th><th class="num">{T('準點率', 'On time')}</th><th class="num">{T('平均延誤分', 'Avg delay, min')}</th></tr></thead><tbody>{rows_html}</tbody></table></div>"""
    page("airlines/", "飛台灣的航空公司準點率排行｜瞭望台 Lookout",
         "所有在台灣機場營運的航空公司：每日航班數、準點率與平均延誤。Airlines at Taiwan airports ranked by on-time performance.",
         body, "airlines/", prio="0.8")


def build_airline(al, fl, nd, s):
    zh, en = airline_name(al)
    icao = airline_icao(al)
    routes = Counter(route_id(f) for f in fl)
    top_routes = []
    for rid, n in routes.most_common(20):
        a, o = rid.upper().split("-")
        label = T(f"{esc(airport_name(a)[0])} → {esc(airport_name(o)[0])}", f"{a} → {o} {esc(airport_name(o)[1])}")
        top_routes.append((label, f"{B}/route/{rid}/" if ROUTE_OK.get(rid) else None, n))
    acs = Counter(f["ac"] for f in fl if f["ac"])
    ac_list = "".join(f"<li><span>{esc(a)}</span><b>{n:,}</b></li>" for a, n in acs.most_common(8))
    aps = Counter(f["ap"] for f in fl)
    fls = Counter(f["fl"] for f in fl)
    cargo = sum(f["cargo"] for f in fl)
    worst = sorted([f for f in fl if f["delay"] is not None], key=lambda f: -f["delay"])[:6]
    worst_rows = "".join(f"<tr><td>{f['date'][5:]}</td><td><b>{f['fl']}</b></td><td>{f['ap'] if f['dir']=='D' else f['other']} → {f['other'] if f['dir']=='D' else f['ap']}</td><td class='num late'>+{f['delay']}</td></tr>" for f in worst)
    body = f"""{crumbs((T('航空公司', 'Airlines'), f'{B}/airlines/'), (al, None))}
<h1>{T(f'{esc(zh)}（{al}）航班準點率與台灣航線', f'{esc(en)} ({al}) in Taiwan: punctuality and routes')}</h1>
<p class="lede">{T(f'過去 {nd} 天 {esc(zh)} 在台灣機場執飛 {s["n"]:,} 個航班，飛 {len(routes)} 條航線，準點率 {pct(s["ontime"])}。' + (f'其中 {cargo:,} 班為貨機。' if cargo else ''),
                    f'{esc(en)} operated {s["n"]:,} flights at Taiwan airports over the last {nd} days on {len(routes)} routes, {pct(s["ontime"])} on time.' + (f' {cargo:,} of them were cargo flights.' if cargo else ''))}</p>
{stat_tiles(s, nd)}
<section class="inair" data-inair="{esc(icao)}" data-iata="{al}" hidden><h2>{T('現在在台灣上空', 'Over Taiwan right now')}</h2><ul class="chips"></ul></section>
{hour_chart(fl, '一天中各時段的平均延誤', 'Average delay by hour of day')}
<div class="two">
  <section><h2>{T('航線', 'Routes')}</h2>{bar_list(top_routes)}</section>
  <section><h2>{T('機型', 'Aircraft')}</h2><ul class="kv">{ac_list or '<li><span>–</span></li>'}</ul>
  <h2>{T('台灣機場', 'Taiwan airports')}</h2><ul class="kv">{''.join(f"<li><a href='{B}/airport/{a.lower()}/'>{ap_label(a)}</a><b>{n:,}</b></li>" for a, n in aps.most_common(6))}</ul></section>
</div>
<section><h2>{T('最常飛的班號', 'Most frequent flight numbers')}</h2><ul class="chips">{''.join(f'<li>{f} <small>×{n}</small></li>' for f, n in fls.most_common(24))}</ul></section>
{f'<section><h2>{T("延誤最久的航班", "Longest delays")}</h2><div class="table-wrap"><table class="tbl"><thead><tr><th>{T("日期", "Date")}</th><th>{T("航班", "Flight")}</th><th>{T("航線", "Route")}</th><th class="num">{T("延誤分", "Late, min")}</th></tr></thead><tbody>{worst_rows}</tbody></table></div></section>' if worst else ''}
"""
    page(f"airline/{al.lower()}/", f"{zh} {al} 準點率、台灣航線與機型｜瞭望台 Lookout",
         f"{zh}（{en}）過去 {nd} 天在台灣機場的準點率、平均延誤、航線與機型統計，以及現在在台灣上空的班機。",
         body, "airlines/", scripts=f'<script src="{B}/assets/board.js?v={V}" defer></script>', prio="0.7")


def build_routes(rows, nd):
    uf = unique_flights(rows)
    by = defaultdict(list)
    for f in uf:
        by[route_id(f)].append(f)
    for rid, fl in by.items():
        if len(fl) >= CONFIG["min_route_flights"]:
            ROUTE_OK[rid] = True
    return by


def build_route_pages(by, nd):
    items = []
    for rid, fl in by.items():
        if not ROUTE_OK.get(rid):
            continue
        a, o = rid.upper().split("-")
        s = summarize(fl)
        items.append((len(fl), rid, a, o, s, Counter(f["al"] for f in fl)))
        build_route(rid, a, o, fl, nd, s)
    items.sort(key=lambda x: -x[0])
    rows_html = "".join(
        f"<tr data-q='{esc((a + ' ' + o + ' ' + ' '.join(airport_name(a)) + ' ' + ' '.join(airport_name(o)) + ' ' + ' '.join(als)).lower())}'>"
        f"<td><a href='{B}/route/{rid}/'><b>{a}</b> → <b>{o}</b> {T(esc(airport_name(o)[0]), esc(airport_name(o)[1]))}</a></td>"
        f"<td>{' '.join(al for al, _ in als.most_common(4))}</td><td class='num'>{n / nd:.1f}</td><td class='num'>{pct(s['ontime'])}</td></tr>"
        for n, rid, a, o, s, als in items)
    body = f"""{crumbs((T('航線', 'Routes'), None))}
<h1>{T('台灣出發的航線', 'Routes from Taiwan')}</h1>
<p class="lede">{T(f'{len(items)} 條航線過去 {nd} 天的班次、執飛航空公司與準點率。數字是兩個方向合計。', f'{len(items)} routes over the last {nd} days: frequency, carriers and punctuality. Counts include both directions.')}</p>
<label class="search search-page"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><input type="search" data-filter="#rt-tbl" placeholder="搜尋城市、機場代碼或航空公司" data-ph-en="Search city, airport code or airline"></label>
<div class="table-wrap"><table class="tbl" id="rt-tbl"><thead><tr><th>{T('航線', 'Route')}</th><th>{T('航空公司', 'Airlines')}</th><th class="num">{T('每日班次', 'Flights a day')}</th><th class="num">{T('準點率', 'On time')}</th></tr></thead><tbody>{rows_html}</tbody></table></div>"""
    page("routes/", "台灣出發航線一覽：班次、航空公司與準點率｜瞭望台 Lookout",
         "從桃園、松山、高雄、台中等機場出發的所有航線，每天幾班、哪些航空公司在飛、準點率多少。All routes from Taiwan with frequency and punctuality.",
         body, "routes/", prio="0.8")


def build_route(rid, a, o, fl, nd, s):
    za, ea = airport_name(a)
    zo, eo = airport_name(o)
    als = Counter(f["al"] for f in fl)
    al_list = [(al_label(x), f"{B}/airline/{x.lower()}/" if AIRLINE_OK.get(x) else None, n) for x, n in als.most_common(10)]
    # timetable: per flight number + direction, most common scheduled time
    tt = defaultdict(list)
    for f in fl:
        out = (f["ap"] == a and f["dir"] == "D") or (f["other"] == a and f["dir"] == "A" and f["ap"] == o)
        tt[(out, f["fl"])].append(f)
    def rows_for(out):
        rs = []
        for (o_, fn), lst in tt.items():
            if o_ != out:
                continue
            times = Counter(x["s"][11:16] for x in lst)
            sm = summarize(lst)
            ac = Counter(x["ac"] for x in lst if x["ac"]).most_common(1)
            rs.append((times.most_common(1)[0][0], fn, len({x["date"] for x in lst}), sm, ac[0][0] if ac else "", lst[0]["cs"]))
        rs.sort()
        return "".join(f"<tr><td class='num'>{t}</td><td><b>{fn}</b>{('<small class=cs> ' + ' '.join(cs[:3]) + '</small>') if cs else ''}</td><td>{esc(ac)}</td><td class='num'>{d}</td><td class='num'>{pct(sm['ontime'])}</td></tr>" for t, fn, d, sm, ac, cs in rs)
    head_row = f"<thead><tr><th class='num'>{T('表定', 'Sched')}</th><th>{T('航班', 'Flight')}</th><th>{T('機型', 'Aircraft')}</th><th class='num'>{T('出現天數', 'Days seen')}</th><th class='num'>{T('準點率', 'On time')}</th></tr></thead>"
    out_rows, back_rows = rows_for(True), rows_for(False)
    country = airport_country(o)
    cz, ce = COUNTRY_ZH.get(country, ""), COUNTRY_EN.get(country, "")
    body = f"""{crumbs((T('航線', 'Routes'), f'{B}/routes/'), (f'{a}–{o}', None))}
<h1>{T(f'{esc(za)} 飛 {esc(zo)}（{a}–{o}）航班與準點率', f'{esc(ea)} to {esc(eo)} ({a}–{o}) flights and punctuality')}</h1>
<p class="lede">{T(f'過去 {nd} 天 {a}–{o} 平均每天 {len(fl)/nd:.1f} 班（兩個方向合計），由 {len(als)} 家航空公司執飛，準點率 {pct(s["ontime"])}，平均延誤 {mn(s["avg"])} 分鐘。' + (f'{esc(zo)}位於{cz}。' if cz and country != 'TW' else ''),
                    f'{len(fl)/nd:.1f} flights a day on average between {a} and {o} over the last {nd} days (both directions), flown by {len(als)} airline{"s" if len(als) != 1 else ""}. {pct(s["ontime"])} on time, average delay {mn(s["avg"])} min.' + (f' {esc(eo)} is in {ce}.' if ce and country != 'TW' else ''))}</p>
{stat_tiles(s, nd)}
<div class="two">
  <section><h2>{T('執飛航空公司', 'Airlines on this route')}</h2>{bar_list(al_list)}</section>
  <section><h2>{T('相關頁面', 'Related')}</h2><ul class="kv">
    <li><a href="{B}/airport/{a.lower()}/">{ap_label(a)}</a><b>{T('機場', 'airport')}</b></li>
    {f'<li><a href="{B}/airport/{o.lower()}/">{ap_label(o)}</a><b>{T("機場", "airport")}</b></li>' if o in TW_AIRPORTS else ''}
  </ul></section>
</div>
<section><h2>{T(f'{esc(za)} → {esc(zo)}', f'{a} → {o}')}</h2><div class="table-wrap"><table class="tbl">{head_row}<tbody>{out_rows or '<tr><td colspan=5>–</td></tr>'}</tbody></table></div></section>
<section><h2>{T(f'{esc(zo)} → {esc(za)}', f'{o} → {a}')}</h2><div class="table-wrap"><table class="tbl">{head_row}<tbody>{back_rows or '<tr><td colspan=5>–</td></tr>'}</tbody></table></div></section>
<p class="note">{T('時刻為台灣時間，取過去出現最多次的表定時間。實際時刻表請以航空公司公告為準。', 'Times are Taiwan time, the most common scheduled time seen. Check with the airline for the current timetable.')}</p>
"""
    page(f"route/{rid}/", f"{za}飛{zo} {a}-{o} 航班、時刻與準點率｜瞭望台 Lookout",
         f"{za}（{a}）與{zo}（{o}）之間每天幾班飛機、哪些航空公司執飛、表定時刻與過去 {nd} 天準點率。",
         body, "routes/", prio="0.6")


def build_about(nd, days):
    body = f"""{crumbs((T('關於資料', 'About'), None))}
<h1>{T('資料從哪裡來', 'Where the data comes from')}</h1>
<div class="prose">
<h2>{T('飛機位置', 'Aircraft positions')}</h2>
<p>{T('飛機會用 ADS-B 廣播自己的位置、高度和速度。世界各地的志願者架設接收站，把訊號分享給 <a href="https://adsb.lol/">ADSB.lol</a> 和 <a href="https://opensky-network.org/">OpenSky Network</a>。瞭望台每十分鐘向兩邊各要一次台灣周邊的資料並合併。沒有被接收站涵蓋的區域、沒有開啟 ADS-B 的軍機，地圖上不會出現。',
      'Aircraft broadcast their position, altitude and speed over ADS-B. Volunteers run receivers and share what they hear with <a href="https://adsb.lol/">ADSB.lol</a> and the <a href="https://opensky-network.org/">OpenSky Network</a>. Lookout asks both for the area around Taiwan every ten minutes and merges the two. Areas without receiver coverage, and military aircraft that do not broadcast, will not show up.')}</p>
<p>{T('因為資料每十分鐘才更新一次，地圖會用最後一次的速度與航向推算飛機現在的位置，最多推算四分鐘，之後停在原地等下一筆資料。', 'Because the data refreshes every ten minutes, the map moves each plane forward along its last known speed and heading for up to four minutes, then holds it until the next update.')}</p>
<h2>{T('船舶位置', 'Ship positions')}</h2>
<p>{T('船舶用 AIS 廣播位置。台灣海峽的船位來自 <a href="https://aisstream.io/">aisstream.io</a> 的免費串流，需要網站設定金鑰後才會出現。', 'Ships broadcast their position over AIS. Strait positions come from the free <a href="https://aisstream.io/">aisstream.io</a> stream and appear once the site has a key configured.')}</p>
<h2>{T('航班與準點率', 'Flights and punctuality')}</h2>
<p>{T(f'航班表定與實際時刻來自交通部 <a href="https://tdx.transportdata.tw/">TDX 運輸資料流通服務</a> 的機場航班動態（FIDS），每 30 分鐘抓一次，保存 70 天。統計頁面使用最近 {nd} 天的資料（目前已累積 {len(days)} 天）。',
      f'Scheduled and actual times come from the airport flight information (FIDS) feed of the MOTC <a href="https://tdx.transportdata.tw/">TDX open data service</a>, fetched every 30 minutes and kept for 70 days. Stats pages use the latest {nd} days (currently {len(days)} days collected).')}</p>
<ul>
<li>{T('準點：實際起飛或抵達時間與表定時間相差 15 分鐘以內。', 'On time: actual departure or arrival within 15 minutes of schedule.')}</li>
<li>{T('平均延誤：提早到達算 0 分鐘。', 'Average delay: early flights count as 0 minutes.')}</li>
<li>{T('共掛班號只算實際執飛的航空公司；國內線只在出發機場計算一次。', 'Codeshares count only for the operating airline; domestic flights count once, at the departure airport.')}</li>
<li>{T('機場公布的「實際時間」通常是離開或抵達登機門的時間，與航空公司的定義可能不同。', 'The airport “actual” time is usually gate departure or arrival, which can differ from an airline’s own definition.')}</li>
</ul>
<h2>{T('地圖', 'Map')}</h2>
<p>{T('底圖由 <a href="https://openfreemap.org/">OpenFreeMap</a> 提供，資料 © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> 貢獻者，使用 <a href="https://maplibre.org/">MapLibre</a> 繪製。', 'Base map by <a href="https://openfreemap.org/">OpenFreeMap</a>, data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, drawn with <a href="https://maplibre.org/">MapLibre</a>.')}</p>
<h2>{T('不要拿來導航', 'Not for navigation')}</h2>
<p>{T('這是給好奇的人看的網站，資料可能延遲、缺漏或錯誤，請勿用於航行、飛航或任何安全相關的判斷。', 'This site is for the curious. Data can be late, missing or wrong. Do not use it for navigation or any safety decision.')}</p>
</div>"""
    page("about/", "資料與方法｜瞭望台 Lookout", "瞭望台的航機位置、船舶 AIS 與航班準點率資料來源與計算方式。How Lookout collects aircraft, ship and flight data.", body, "about/", prio="0.4")
    body = f"""{crumbs((T('隱私權', 'Privacy'), None))}
<h1>{T('隱私權', 'Privacy')}</h1>
<div class="prose">
<p>{T('瞭望台沒有帳號、不收集個人資料，也不使用追蹤 Cookie。語言偏好存在你的瀏覽器裡。', 'Lookout has no accounts, collects no personal data and sets no tracking cookies. Your language choice stays in your browser.')}</p>
<p>{T('為了顯示地圖與資料，你的瀏覽器會連到這些服務：GitHub（網站與資料檔）、OpenFreeMap（地圖圖磚）、unpkg（地圖程式庫）、Buy Me a Coffee（贊助按鈕）。它們可能會看到你的 IP 位址，請參考各自的隱私權政策。',
      'To show the map and data, your browser connects to GitHub (site and data files), OpenFreeMap (map tiles), unpkg (map library) and Buy Me a Coffee (support button). They can see your IP address; see their own privacy policies.')}</p>
</div>"""
    page("privacy/", "隱私權｜瞭望台 Lookout", "瞭望台不收集個人資料。Lookout collects no personal data.", body, "", prio="0.2")


def build_404():
    body = f"""<h1>{T('這裡什麼都沒有', 'Nothing here')}</h1><p class="lede">{T('雷達上找不到這個頁面。', 'This page is off the radar.')}</p><p><a class="btn" href="{B}/">{T('回到即時雷達', 'Back to the live radar')}</a></p>"""
    doc = head("找不到頁面｜瞭望台 Lookout", "找不到頁面", "404.html") + '\n<body>\n' + header("") + f'\n<main class="wrap main">{body}</main>\n' + footer() + site_js() + "</body></html>"
    with open(os.path.join(OUT, "404.html"), "w", encoding="utf-8") as f:
        f.write(doc)


def write_sitemap():
    today = NOW.strftime("%Y-%m-%d")
    urls = "".join(f"<url><loc>{CONFIG['site']}/{p}</loc><lastmod>{today}</lastmod><priority>{pr}</priority></url>" for p, pr in PAGES)
    with open(os.path.join(OUT, "sitemap.xml"), "w") as f:
        f.write(f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}</urlset>\n')
    with open(os.path.join(OUT, "robots.txt"), "w") as f:
        f.write(f"User-agent: *\nAllow: /\nSitemap: {CONFIG['site']}/sitemap.xml\n")


def main():
    if os.path.exists(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    shutil.copytree(os.path.join(ROOT, "assets"), os.path.join(OUT, "assets"))
    shutil.copy(os.path.join(ROOT, "google933cf6cf880a19ad.html"), OUT)
    rows, days = load_flights()
    past = [d for d in days if d < TODAY]
    if past:  # stats use complete days only; today's live board is client-side
        rows = [r for r in rows if r["date"] < TODAY]
        days = past
    nd = max(1, len(days))
    live = load("live.json", {"planes": []})
    # names lookup for the live map (ICAO prefix -> airline, IATA flight -> route)
    names = {"al": {}, "ap": {}}
    for code in set(f["al"] for f in rows) | set(AIRLINE_FIX):
        icao = airline_icao(code)
        zh, en = airline_name(code)
        names["al"][code] = [zh, en, icao]
    for code in set(f["other"] for f in rows) | set(TW_AIRPORTS):
        names["ap"][code] = list(airport_name(code))
    by_route = build_routes(rows, nd)
    names["rt"] = sorted(ROUTE_OK)
    names["tw"] = TW_AIRPORTS
    build_home(live)
    build_airlines(rows, nd)
    names["als"] = sorted(AIRLINE_OK)
    with open(os.path.join(OUT, "assets", "names.json"), "w", encoding="utf-8") as f:
        json.dump(names, f, ensure_ascii=False, separators=(",", ":"))
    build_route_pages(by_route, nd)
    build_airports(rows, nd)
    build_about(nd, days)
    build_404()
    write_sitemap()
    print(f"built {len(PAGES)} pages from {len(rows)} flight rows over {nd} days; airlines {len(AIRLINE_OK)}, routes {len(ROUTE_OK)}")


if __name__ == "__main__":
    main()
