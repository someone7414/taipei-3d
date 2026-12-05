#!/usr/bin/env python3
"""Builds Basin (Taipei in 3D, live): bus stop index, static pages, sitemap.

Run from the repo root: python3 _build/build.py
Live data (YouBike, bus GPS, arrivals, air) is fetched by the browser; this
script only prepares the slow-changing files.
"""
import gzip, json, os, sys, urllib.request, html, datetime

CONFIG = {
    "site_url": "https://someone7414.github.io/taipei-3d/",
    "repo": "someone7414/taipei-3d",
    "bmc_id": "oscarkuo",
    "bmc_color": "#46d6a7",
    "maplibre": "5.24.1",
    "sisters": [
        ("https://someone7414.github.io/taiwan-calculators/", "台灣生活計算機", "Taiwan calculators"),
        ("https://someone7414.github.io/japan-trip-planner/", "日本旅遊規劃", "Japan trip planner"),
        ("https://someone7414.github.io/elsewhere/", "Elsewhere 世界數據", "Elsewhere world data"),
    ],
}
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def ver(rel):
    import hashlib
    with open(os.path.join(ROOT, rel), "rb") as f:
        return hashlib.sha1(f.read()).hexdigest()[:8]
BLOB = "https://tcgbusfs.blob.core.windows.net/blobbus/"


def write(rel, text):
    p = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(p) or ".", exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        f.write(text)


def fetch_gz(name):
    req = urllib.request.Request(BLOB + name, headers={"User-Agent": "Mozilla/5.0 (basin-build)"})
    with urllib.request.urlopen(req, timeout=60) as r:
        data = json.loads(gzip.decompress(r.read()))
    return data.get("BusInfo", data) if isinstance(data, dict) else data


def build_bus_index():
    """stops.json: one entry per stop location -> [zh, en, [lon, lat], [[stopId, routeId, goBack], ...]]
    routes.json: {"r": {routeId: [zh, en, depZh, destZh, depEn, destEn]}, "p": {pathAttributeId: routeId}}"""
    try:
        routes = fetch_gz("GetRoute.gz")
        stops = fetch_gz("GetStop.gz")
    except Exception as e:  # keep the committed copies
        print("bus index fetch failed, keeping previous files:", e, file=sys.stderr)
        return
    r, p = {}, {}
    for x in routes:
        r[str(x["Id"])] = [x.get("nameZh", ""), x.get("nameEn", ""), x.get("departureZh", ""), x.get("destinationZh", ""), x.get("departureEn", ""), x.get("destinationEn", "")]
        if x.get("pathAttributeId"):
            p[str(x["pathAttributeId"])] = str(x["Id"])
    locs = {}
    for s in stops:
        try:
            lon, lat = round(float(s["showLon"] or s["longitude"]), 5), round(float(s["showLat"] or s["latitude"]), 5)
        except (TypeError, ValueError):
            continue
        key = s.get("stopLocationId") or f"{lon},{lat}"
        loc = locs.setdefault(key, [s.get("nameZh", ""), s.get("nameEn", ""), [lon, lat], []])
        loc[3].append([s["Id"], str(s["routeId"]), int(s.get("goBack") or 0)])
    out = sorted(locs.values(), key=lambda v: (v[2][1], v[2][0]))
    if len(out) < 1000:
        print("bus index looks too small, keeping previous files", file=sys.stderr)
        return
    write("assets/data/stops.json", json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    write("assets/data/routes.json", json.dumps({"r": r, "p": p}, ensure_ascii=False, separators=(",", ":")))
    print(f"bus index: {len(out)} stop locations, {len(r)} routes")


TDX = "https://tdx.transportdata.tw/api/basic/v2/Road/Traffic/CCTV/"
BBOX = (121.30, 24.85, 121.80, 25.30)


def build_cams():
    """cams.json: official public traffic cameras from the national TDX open data platform.
    Row: [id, kind, lon, lat, name, url]; kind t=Taipei City (embeddable live page), f=freeway (MJPEG),
    h=provincial highway (JPEG snapshot), n=New Taipei (link to the official viewer)."""
    rows = []
    try:
        for kind, path in (("t", "City/Taipei"), ("n", "City/NewTaipei"), ("f", "Freeway"), ("h", "Highway")):
            req = urllib.request.Request(TDX + path + "?%24format=JSON", headers={"User-Agent": "Mozilla/5.0 (basin-build)"})
            with urllib.request.urlopen(req, timeout=90) as r:
                cams = json.loads(r.read())["CCTVs"]
            for c in cams:
                lon, lat = c.get("PositionLon"), c.get("PositionLat")
                if not lon or not (BBOX[0] < lon < BBOX[2] and BBOX[1] < lat < BBOX[3]):
                    continue
                url = c.get("VideoImageURL") if kind == "h" else c.get("VideoStreamURL")
                if not url or not url.startswith("https://"):
                    continue
                if kind == "f":
                    sec = c.get("RoadSection") or {}
                    name = f'{c.get("RoadName", "")} {c.get("LocationMile", "")} {sec.get("Start", "")}–{sec.get("End", "")}'.strip()
                elif kind == "t":
                    name = c.get("RoadName", "")
                else:
                    name = c.get("SurveillanceDescription") or c.get("RoadName", "")
                rows.append([c["CCTVID"], kind, round(lon, 5), round(lat, 5), name, url])
    except Exception as e:
        print("camera list fetch failed, keeping previous file:", e, file=sys.stderr)
        return
    if len(rows) < 300:
        print("camera list looks too small, keeping previous file", file=sys.stderr)
        return
    write("assets/data/cams.json", json.dumps(rows, ensure_ascii=False, separators=(",", ":")))
    print(f"cameras: {len(rows)}")


E = html.escape
BMC = ('<script data-name="BMC-Widget" data-cfasync="false" src="https://cdnjs.buymeacoffee.com/1.0.0/widget.prod.min.js" '
       f'data-id="{CONFIG["bmc_id"]}" data-description="Support me on Buy me a coffee!" data-message="" data-color="{CONFIG["bmc_color"]}" '
       'data-position="Right" data-x_margin="18" data-y_margin="18"></script>')
LANG_INIT = ("<script>(function(){var l=localStorage.getItem('basin-lang');if(!l)l=(navigator.language||'').toLowerCase().indexOf('zh')===0?'zh':'en';"
             "if(l==='en')document.documentElement.lang='en';})();</script>")
ICONS = {
    "train": '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14M9 21l2-4M15 21l-2-4"/><circle cx="9" cy="14" r=".6"/><circle cx="15" cy="14" r=".6"/></svg>',
    "bike": '<svg viewBox="0 0 24 24"><circle cx="6" cy="16" r="4"/><circle cx="18" cy="16" r="4"/><path d="M6 16l4-8h5l3 8M10 8l2 8h-6M14 5h2"/></svg>',
    "bus": '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="15" rx="3"/><path d="M4 11h16M8 21v-3M16 21v-3"/><circle cx="8" cy="14.5" r=".6"/><circle cx="16" cy="14.5" r=".6"/></svg>',
    "air": '<svg viewBox="0 0 24 24"><path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8"/></svg>',
    "cam": '<svg viewBox="0 0 24 24"><path d="M3 7l12-3 2 6-12 3z"/><path d="M9 12l1 4H5M17 8l4-1"/></svg>',
    "stop": '<svg viewBox="0 0 24 24"><path d="M12 21V9"/><rect x="7" y="3" width="10" height="7" rx="2"/></svg>',
    "tour": '<svg viewBox="0 0 24 24"><path d="M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z"/></svg>',
}


def head(title, desc, path, extra=""):
    url = CONFIG["site_url"] + path
    return f"""<!doctype html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>{E(title)}</title>
<meta name="description" content="{E(desc)}">
<link rel="canonical" href="{url}">
<meta property="og:title" content="{E(title)}">
<meta property="og:description" content="{E(desc)}">
<meta property="og:url" content="{url}">
<meta property="og:type" content="website">
<meta name="theme-color" content="#13102a">
<link rel="icon" href="{'../' * path.count('/')}assets/icon.svg" type="image/svg+xml">
{LANG_INIT}
{extra}<link rel="stylesheet" href="{'../' * path.count('/')}assets/style.css?v={ver('assets/style.css')}">
</head>"""


def lang_seg():
    return ('<div class="seg" role="group" aria-label="Language"><button data-lang="zh" aria-pressed="true">中</button>'
            '<button data-lang="en" aria-pressed="false">EN</button></div>')


PAGE_LANG_JS = """<script>document.querySelectorAll('[data-lang]').forEach(function(b){var cur=document.documentElement.lang==='en'?'en':'zh';b.setAttribute('aria-pressed',b.dataset.lang===cur);b.addEventListener('click',function(){var l=b.dataset.lang;document.documentElement.lang=l==='en'?'en':'zh-Hant-TW';localStorage.setItem('basin-lang',l);document.querySelectorAll('[data-lang]').forEach(function(x){x.setAttribute('aria-pressed',x.dataset.lang===l)});});});</script>"""


def zh_en(zh, en):
    return f'<span class="zh">{zh}</span><span class="en">{en}</span>'


def page(path, title, desc, body):
    up = "../" * path.count("/")
    sis = "".join(f'<a href="{u}">{zh_en(E(z), E(e))}</a>' for u, z, e in CONFIG["sisters"])
    return f"""{head(title, desc, path)}
<body>
<main class="page">
<header class="page-head"><a class="home" href="{up}"><img src="{up}assets/icon.svg" width="28" height="28" alt="">Basin</a>{lang_seg()}</header>
{body}
<footer class="foot">
<p><a href="{up}">{zh_en('3D 地圖', '3D map')}</a><a href="{up}lines/">{zh_en('捷運路線', 'MRT lines')}</a><a href="{up}about/">{zh_en('關於與資料來源', 'About and data')}</a><a href="{up}privacy/">{zh_en('隱私', 'Privacy')}</a></p>
<p>{zh_en('姊妹網站', 'Sister sites')}：{sis}</p>
</footer>
</main>
{PAGE_LANG_JS}
{BMC}
</body>
</html>
"""


def index_html():
    ml = CONFIG["maplibre"]
    extra = (f'<link rel="preconnect" href="https://tiles.openfreemap.org" crossorigin>\n'
             f'<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/maplibre-gl@{ml}/dist/maplibre-gl.css">\n')
    desc = "台北即時 3D 城市地圖：捷運列車、YouBike 站點、公車位置與空氣品質疊在真實 3D 建築上，可飛行導覽、回放一天的城市節奏。Live 3D map of Taipei with MRT trains, YouBike, buses and air quality."
    tog = lambda k, icon, zh, en, on: (f'<button class="tog" data-layer="{k}" aria-pressed="{str(on).lower()}">{ICONS[icon]}'
                                       f'<span class="lbl">{zh_en(zh, en)}</span><span class="sw" aria-hidden="true"></span></button>')
    stat = lambda cls, color, zh, en, vid, sub="": (f'<div class="stat {cls}"><span class="dot" style="background:{color}"></span>'
                                                  f'<span class="lbl">{zh_en(zh, en)}</span><span class="val"><span id="{vid}">–</span>{sub}</span></div>')
    return f"""{head("Basin｜台北即時 3D 城市地圖 Taipei in 3D, live", desc, "", extra)}
<body>
<div class="app">
<div id="map" role="region" aria-label="3D map of Taipei"></div>

<section class="overlay glass brand" aria-label="Basin">
  <div class="brand-row"><img class="brand-mark" src="assets/icon.svg" alt="">
  <h1>Basin<small>{zh_en('台北，即時 3D', 'Taipei in 3D, live')}</small></h1></div>
  <div class="clock-row"><span id="clock">--:--</span><span id="mode-chip" data-live="true">{zh_en('即時', 'Live')}</span></div>
  <nav class="brand-links"><a href="lines/">{zh_en('路線', 'Lines')}</a><a href="about/">{zh_en('關於', 'About')}</a><a href="privacy/">{zh_en('隱私', 'Privacy')}</a>{lang_seg()}</nav>
</section>

<section class="overlay glass stats" aria-label="Now">
  {stat('t-train', 'var(--ink-3)', '行駛中列車', 'Trains running', 'st-train')}
  {stat('t-bus', 'var(--bus)', '路上公車', 'Buses on road', 'st-bus')}
  {stat('t-bike', 'var(--bike)', '可借 YouBike', 'YouBikes docked', 'st-bike')}
  {stat('t-aqi', 'var(--accent)', '空氣品質 AQI', 'Air quality', 'st-aqi', '<small id="st-aqi-w"></small>')}
  {stat('t-temp', '#ff9f7a', '氣溫', 'Temperature', 'st-temp')}
  <p id="status-note" hidden></p>
</section>

<section class="overlay glass layers" aria-label="Layers">
  <h2>{zh_en('圖層', 'Layers')}</h2>
  {tog('mrt', 'train', '捷運列車', 'MRT trains', True)}
  {tog('yb', 'bike', 'YouBike', 'YouBike', True)}
  {tog('bus', 'bus', '公車', 'Buses', True)}
  {tog('air', 'air', '空氣品質', 'Air quality', False)}
  {tog('stops', 'stop', '公車站牌', 'Bus stops', False)}
  {tog('cams', 'cam', '交通攝影機', 'Traffic cameras', False)}
</section>

<aside id="sheet" class="glass" hidden aria-live="polite">
  <div id="sheet-grip" aria-hidden="true"></div>
  <button id="sheet-close" aria-label="Close"><svg viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8"/></svg></button>
  <div id="sheet-body"></div>
</aside>

<div class="overlay dock">
  <div class="places" id="places"><button class="chip" id="btn-tour" aria-pressed="false">{ICONS['tour']}{zh_en('自動導覽', 'Fly-through')}</button></div>
  <div class="glass timeline">
    <button class="live-btn" id="btn-live" aria-pressed="true">{zh_en('即時', 'Live')}</button>
    <button class="ibtn" id="btn-play" aria-pressed="false" aria-label="Play the day">
      <svg id="ico-play" viewBox="0 0 16 16"><path d="M4 2.5v11l9-5.5z"/></svg>
      <svg id="ico-pause" viewBox="0 0 16 16" hidden><path d="M4 2.5h3v11H4zM9 2.5h3v11H9z"/></svg></button>
    <div class="track-wrap">
      <div class="track-head">
        <div class="seg" role="group" aria-label="Day"><button data-day="0" aria-pressed="true">{zh_en('今天', 'Today')}</button><button data-day="1" aria-pressed="false">{zh_en('昨天', 'Yesterday')}</button></div>
        <div class="legend"><span><i style="background:var(--ink-3)"></i>{zh_en('列車', 'Trains')}</span><span><i style="background:var(--bus)"></i>{zh_en('公車', 'Buses')}</span><span><i style="background:var(--bike)"></i>{zh_en('可借單車', 'Docked bikes')}</span></div>
        <span id="scrub-time">--:--</span>
      </div>
      <div id="scrub" role="slider" tabindex="0" aria-label="Time of day" aria-valuemin="0" aria-valuemax="1440" aria-valuenow="0">
        <canvas id="spark"></canvas><div id="scrub-fill"></div><div id="scrub-thumb"></div>
      </div>
      <div class="ticks"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
    </div>
  </div>
</div>
</div>
<script>window.BASIN={{repo:"{CONFIG['repo']}"}};</script>
<script src="https://cdn.jsdelivr.net/npm/maplibre-gl@{ml}/dist/maplibre-gl.js"></script>
<script src="assets/app.js?v={ver('assets/app.js')}" defer></script>
{BMC}
</body>
</html>
"""


def lines_pages(lines):
    groups = {}
    for ln in lines:
        groups.setdefault(ln["id"], []).append(ln)
    urls = []
    cards = []
    for lid, lns in groups.items():
        main = max(lns, key=lambda l: len(l["st"]))
        slug = lid.lower()
        names = []
        for l in lns:
            for s in l["st"]:
                if s["zh"] not in [n["zh"] for n in names]:
                    names.append(s)
        km = max(l["len"] for l in lns) / 1000
        cards.append(f'<li><a href="{slug}/"><span class="ln-tag" style="--c:{main["color"]}">{E(lid)}</span><span>{zh_en(E(main["zh"]), E(main["en"]))}'
                     f'<small>{len(names)} {zh_en("站", "stations")} · {km:.1f} km</small></span></a></li>')
        rows = "".join(f'<tr><td class="ref">{E(s.get("ref") or "")}</td><td>{E(s["zh"])}</td><td>{E(s.get("en") or "")}</td></tr>' for s in names)
        first, last = main["st"][0], main["st"][-1]
        title = f'{main["zh"]} {lid} 3D 路線與車站｜{main["en"]} line in 3D'
        desc = f'{main["zh"]}（{main["en"]}）全線 {len(names)} 站，從{first["zh"]}到{last["zh"]}，約 {km:.1f} 公里。在 Basin 3D 地圖上看列車依時刻表即時移動。'
        body = f"""<p class="kicker"><span class="ln-tag" style="--c:{main['color']}">{E(lid)}</span></p>
<h1>{zh_en(E(main['zh']), E(main['en']) + ' line')}</h1>
<p class="lede">{zh_en(f'{E(first["zh"])} 到 {E(last["zh"])}，{len(names)} 站，全長約 {km:.1f} 公里。', f'{E(first.get("en") or first["zh"])} to {E(last.get("en") or last["zh"])}: {len(names)} stations over about {km:.1f} km.')}</p>
<p>{zh_en('在 3D 地圖上，這條線的列車會依時刻表與尖離峰班距移動，點車站可看下一班的推算時間。', 'On the 3D map, trains on this line move to the timetable pattern for the time of day. Tap a station for the next estimated departures.')}</p>
<a class="btn" href="../../?line={slug}">{zh_en('在 3D 地圖上看這條線', 'See this line in 3D')}</a>
<h2>{zh_en('車站', 'Stations')}</h2>
<table class="st-table"><thead><tr><th>{zh_en('代號', 'Code')}</th><th>中文</th><th>English</th></tr></thead><tbody>{rows}</tbody></table>"""
        write(f"lines/{slug}/index.html", page(f"lines/{slug}/", title, desc, body))
        urls.append(f"lines/{slug}/")
    body = f"""<h1>{zh_en('台北捷運與輕軌路線', 'Taipei MRT and light rail lines')}</h1>
<p class="lede">{zh_en('Basin 地圖上模擬的每一條路線，包含 2026 年通車的三鶯線與信義線東延段。', 'Every line simulated on the Basin map, including the Sanying line and Xinyi extension that opened in 2026.')}</p>
<ul class="line-grid">{''.join(cards)}</ul>
<p class="note">{zh_en('路線與車站位置來自 OpenStreetMap。', 'Line and station geometry from OpenStreetMap.')}</p>"""
    write("lines/index.html", page("lines/", "台北捷運路線 3D 一覽｜Taipei MRT lines in 3D", "台北捷運、機場捷運、淡海與安坑輕軌、三鶯線的車站列表與 3D 路線圖。", body))
    return ["lines/"] + urls


def about_page():
    body = f"""<h1>{zh_en('關於 Basin', 'About Basin')}</h1>
<p class="lede">{zh_en('Basin 把台北盆地做成一座可以飛進去的 3D 城市，並把正在發生的交通與空氣資料疊在上面。', 'Basin turns the Taipei basin into a 3D city you can fly through, with what is happening right now laid over it.')}</p>
<h2>{zh_en('你在地圖上看到的', 'What you are looking at')}</h2>
<ul>
<li>{zh_en('<b>公車</b>：臺北市公車即時 GPS 位置，每 30 秒更新，兩次更新之間平滑移動。', '<b>Buses</b>: live GPS positions of Taipei city buses, refreshed every 30 seconds and smoothed between updates.')}</li>
<li>{zh_en('<b>YouBike 2.0</b>：每個站點目前可借車輛與空位，每 3 分鐘更新。空心紅圈代表沒車可借。', '<b>YouBike 2.0</b>: bikes and free docks at every station, refreshed every 3 minutes. A hollow red ring means no bikes left.')}</li>
<li>{zh_en('<b>捷運列車</b>：台北捷運沒有公開即時列車位置，所以列車是依營運時間、尖離峰班距與站間距離推算出來的，會像真的列車一樣進站、停靠、出站。', '<b>MRT trains</b>: Taipei Metro does not publish live train positions, so trains are placed from service hours, peak and off-peak headways and distances between stations. They arrive, dwell and depart like the real thing, but they are estimates.')}</li>
<li>{zh_en('<b>空氣品質</b>：盆地內 36 個格點的美國 AQI 與 PM2.5 模式估計值。', '<b>Air quality</b>: modelled US AQI and PM2.5 at 36 grid points across the basin.')}</li>
<li>{zh_en('<b>交通攝影機</b>：臺北市、新北市、國道與省道的官方公開路況攝影機，清單來自交通部 TDX 運輸資料流通服務。點一下可看即時影像或快照；新北市的攝影機只能在新北市官方網站開啟。', '<b>Traffic cameras</b>: official public road cameras from Taipei City, New Taipei, the freeways and provincial highways, listed by the national TDX transport data platform. Tap one for its live view or snapshot. New Taipei cameras open on the city&#39;s own site.')}</li>
<li>{zh_en('<b>光線</b>：太陽位置依時間計算，所以黃昏時建築會轉暖，入夜後城市變暗。', '<b>Light</b>: the sun is placed for the time on the clock, so buildings warm at dusk and the city goes dark at night.')}</li>
</ul>
<h2>{zh_en('回放一天', 'Replaying a day')}</h2>
<p>{zh_en('每 20 分鐘，網站會自動存一份 YouBike、公車數量與空氣品質的快照。拖動下方時間軸就能回到今天或昨天的任何時刻，按播放可以看完整一天的尖峰與離峰。', 'Every 20 minutes the site saves a snapshot of YouBike stations, the number of buses on the road and air quality. Drag the timeline to go back to any moment today or yesterday, or press play to watch a whole day of rush hours.')}</p>
<h2>{zh_en('資料來源', 'Data sources')}</h2>
<ul>
<li>{zh_en('臺北市政府交通局公車動態資訊與 YouBike 2.0 即時資料（臺北市資料大平臺，政府資料開放授權）', 'Taipei City bus dynamic information and YouBike 2.0 real-time data (data.taipei, Open Government Data License)')}</li>
<li>{zh_en('空氣品質與天氣：Open-Meteo（CAMS 模式資料）', 'Air quality and weather: Open-Meteo (CAMS model data)')}</li>
<li>{zh_en('3D 建築、道路與捷運路線：OpenStreetMap 貢獻者，圖磚由 OpenFreeMap 提供', '3D buildings, roads and MRT lines: OpenStreetMap contributors, tiles by OpenFreeMap')}</li>
<li>{zh_en('交通攝影機：交通部 TDX 運輸資料流通服務，影像由臺北市交通管制工程處、新北市政府交通局、交通部高速公路局與公路局提供', 'Traffic cameras: MOTC TDX platform; video from Taipei City Traffic Engineering Office, New Taipei City Transportation Department, Freeway Bureau and Highway Bureau')}</li>
<li>{zh_en('地圖引擎：MapLibre GL JS', 'Map engine: MapLibre GL JS')}</li>
</ul>
<p>{zh_en('本站與台北市政府、台北捷運公司無關。請勿以推算的列車時間作為搭車依據。', 'Basin is not affiliated with Taipei City Government or Taipei Metro. Do not rely on the estimated train times to catch a train.')}</p>"""
    write("about/index.html", page("about/", "關於 Basin 與資料來源｜About Basin", "Basin 台北即時 3D 地圖如何運作：公車 GPS、YouBike、捷運列車推算、空氣品質與一天的回放。", body))


def privacy_page():
    body = f"""<h1>{zh_en('隱私', 'Privacy')}</h1>
<p class="lede">{zh_en('Basin 沒有帳號、沒有追蹤碼，也不收集個人資料。', 'Basin has no accounts, no analytics and collects no personal data.')}</p>
<p>{zh_en('你的瀏覽器會直接向以下服務取得資料，它們會看到你的 IP 位址：OpenFreeMap（地圖圖磚與字型）、jsDelivr（地圖程式）、臺北市資料大平臺的 Azure 儲存空間（公車與 YouBike）、Open-Meteo（空氣與天氣）、GitHub（回放資料）、你點開的交通攝影機所屬機關網站，以及 Buy Me a Coffee 小工具。', 'Your browser fetches data directly from these services, which see your IP address: OpenFreeMap (map tiles and fonts), jsDelivr (map library), the Taipei open data Azure storage (buses and YouBike), Open-Meteo (air and weather), GitHub (replay data), the agency site of any traffic camera you open and the Buy Me a Coffee widget.')}</p>
<p>{zh_en('語言選擇只存在你自己的瀏覽器（localStorage）。', 'Your language choice is stored only in your own browser (localStorage).')}</p>"""
    write("privacy/index.html", page("privacy/", "隱私｜Basin", "Basin 不收集個人資料。", body))


def main():
    build_bus_index()
    build_cams()
    lines = json.load(open(os.path.join(ROOT, "assets/data/lines.json"), encoding="utf-8"))
    write("index.html", index_html())
    urls = [""] + lines_pages(lines) + ["about/", "privacy/"]
    about_page()
    privacy_page()
    write("404.html", page("", "找不到頁面｜Basin", "", f'<h1>{zh_en("找不到這一頁", "Page not found")}</h1><a class="btn" href="/taipei-3d/">{zh_en("回到 3D 地圖", "Back to the 3D map")}</a>').replace('href="assets/', 'href="/taipei-3d/assets/').replace('src="assets/', 'src="/taipei-3d/assets/'))
    today = datetime.date.today().isoformat()
    items = "".join(f"<url><loc>{CONFIG['site_url']}{u}</loc><lastmod>{today}</lastmod></url>" for u in urls)
    write("sitemap.xml", f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{items}</urlset>\n')
    write("robots.txt", f"User-agent: *\nAllow: /\nSitemap: {CONFIG['site_url']}sitemap.xml\n")
    print(f"built {len(urls)} pages")


if __name__ == "__main__":
    main()
