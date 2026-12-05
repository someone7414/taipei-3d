/* Lookout live radar: one time engine for live view and replay.
   Positions arrive as ten-minute snapshots. The map plays the world back a few
   minutes behind real time, interpolating between real snapshots, so planes keep
   moving smoothly and every position shown sits between two observed ones. */
(() => {
  const LK = window.LK, $ = (s) => document.querySelector(s);
  const lang = () => document.documentElement.dataset.lang || "zh";
  const COLORS = { plane: "#ffc24b", low: "#ff9466", ground: "#737e9a", ship: "#4dd3c3", sel: "#ffffff" };
  const EXTRAP = 240;       // seconds we may extrapolate past the newest snapshot
  const REPLAY_SPEED = 480; // replay: 8 minutes of sky per second
  let names = { al: {}, ap: {}, rt: [], als: [] }, icao2iata = {}, routeSet = new Set(), airlineSet = new Set();
  let live = null, frames = [], frameMaps = new Map();
  let D = null, wall0 = 0, D0 = 0, mode = "live", playing = false;
  let selected = null, tab = "planes", query = "", flightIdx = null, map = null, ready = false;
  const params = new URLSearchParams(location.search);
  if (params.get("sel")) selected = "p:" + params.get("sel").toLowerCase();

  /* ---------------------------------------------------------------- data */
  const bust = () => "?v=" + Math.floor(Date.now() / 60000);
  const getJSON = (u) => fetch(u, { cache: "no-store" }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });

  async function loadLive() {
    try {
      const j = await getJSON(LK.raw + "/live.json" + bust());
      const isNew = !live || j.t > live.t;
      live = j;
      if (isNew) {
        liveIndex = new Map(j.planes.map((p) => [p[0], p]));
        shipIndex = new Map((j.ships || []).map((s) => [s[0], s]));
        const last = frames[frames.length - 1];
        if (!last || last.t < j.t) {
          frames.push({ t: j.t, p: j.planes.map((p) => [p[0], p[1], p[2], p[3], p[4], p[6], p[5]]), s: (j.ships || []).map((s) => [s[0], s[2], s[3], s[5]]) });
          syncScrub();
        }
        if (D === null) startLiveClock();
      }
    } catch (e) { setStamp(null, true); }
  }
  let liveIndex = new Map(), shipIndex = new Map();

  async function loadHistory() {
    try {
      const j = await getJSON(LK.raw + "/history.json" + bust());
      const extra = frames.filter((f) => !j.frames.length || f.t > j.frames[j.frames.length - 1].t);
      frames = j.frames.concat(extra);
      frameMaps.clear();
      if (mode === "live") startLiveClock();
      syncScrub();
    } catch (e) { /* replay just stays empty */ }
  }

  async function loadNames() {
    try {
      names = await getJSON(LK.base + "/assets/names.json");
      for (const [iata, v] of Object.entries(names.al)) if (v[2]) icao2iata[v[2]] = iata;
      routeSet = new Set(names.rt || []); airlineSet = new Set(names.als || []);
    } catch (e) {}
  }

  async function loadFlights() {
    if (flightIdx) return;
    flightIdx = new Map();
    const now = new Date(Date.now() + 8 * 3600e3);
    const days = [0, -1].map((d) => new Date(now.getTime() + d * 864e5).toISOString().slice(0, 10));
    for (const day of days) {
      try {
        const j = await getJSON(LK.raw + "/fids/" + day + ".json" + bust());
        for (const r of Object.values(j.f)) {
          const fl = r[2] + r[3].replace(/^0+/, "");
          const from = r[1] === "D" ? r[0] : r[4], to = r[1] === "D" ? r[4] : r[0];
          const prev = flightIdx.get(fl) || [];
          prev.push({ from, to, s: r[5], x: r[7], ac: r[9] });
          flightIdx.set(fl, prev);
        }
      } catch (e) {}
    }
    renderList(); renderDetail();
  }

  function flightFor(cs) {
    const m = /^([A-Z]{3})0*(\d+[A-Z]?)$/.exec((cs || "").trim());
    if (!m) return null;
    const iata = icao2iata[m[1]];
    if (!iata) return { iata: null, icao: m[1] };
    const fl = iata + m[2];
    let legs = flightIdx && flightIdx.get(fl);
    let leg = null;
    if (legs && legs.length) {
      const nowTW = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 16);
      leg = legs.slice().sort((a, b) => Math.abs(tdiff(a.s, nowTW)) - Math.abs(tdiff(b.s, nowTW)))[0];
    }
    return { iata, fl, leg };
  }
  const tdiff = (a, b) => (Date.parse(a + ":00Z") - Date.parse(b + ":00Z")) / 60000;

  /* ---------------------------------------------------------------- time engine */
  function startLiveClock() {
    if (!frames.length) return;
    const latest = frames[frames.length - 1].t;
    const prev = frames.length > 1 ? frames[frames.length - 2].t : latest;
    D0 = Math.max(prev, latest - 900);
    wall0 = performance.now();
    D = D0;
  }
  function liveD() {
    const latest = frames[frames.length - 1].t;
    let d = D0 + (performance.now() - wall0) / 1000;
    if (d < latest - 1500) { D0 = latest - 600; wall0 = performance.now(); d = D0; }
    return Math.min(d, latest + EXTRAP);
  }
  function mapOf(f) {
    let m = frameMaps.get(f.t);
    if (!m) {
      m = { p: new Map(f.p.map((r) => [r[0], r])), s: new Map((f.s || []).map((r) => [r[0], r])) };
      frameMaps.set(f.t, m);
      if (frameMaps.size > 8) frameMaps.delete(frameMaps.keys().next().value);
    }
    return m;
  }
  function bracket(t) {
    let lo = 0, hi = frames.length - 1;
    if (t >= frames[hi].t) return [hi, hi];
    if (t <= frames[0].t) return [0, 0];
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (frames[mid].t <= t) lo = mid; else hi = mid; }
    return [lo, hi];
  }
  const lerp = (a, b, f) => a + (b - a) * f;
  function bearing(la1, lo1, la2, lo2) {
    const r = Math.PI / 180, y = Math.sin((lo2 - lo1) * r) * Math.cos(la2 * r);
    const x = Math.cos(la1 * r) * Math.sin(la2 * r) - Math.sin(la1 * r) * Math.cos(la2 * r) * Math.cos((lo2 - lo1) * r);
    return (Math.atan2(y, x) / r + 360) % 360;
  }
  function project(lat, lon, trk, kt, sec) {
    if (trk == null || !kt) return [lat, lon];
    const dist = kt * 0.514444 * sec / 6371000, br = trk * Math.PI / 180, la = lat * Math.PI / 180, lo = lon * Math.PI / 180;
    const la2 = Math.asin(Math.sin(la) * Math.cos(dist) + Math.cos(la) * Math.sin(dist) * Math.cos(br));
    const lo2 = lo + Math.atan2(Math.sin(br) * Math.sin(dist) * Math.cos(la), Math.cos(dist) - Math.sin(la) * Math.sin(la2));
    return [la2 * 180 / Math.PI, lo2 * 180 / Math.PI];
  }
  // plane rows in frames: [hex, cs, lat, lon, alt, trk, gs]; ship rows: [mmsi, lat, lon, cog]
  function stateAt(t) {
    if (!frames.length) return { planes: [], ships: [] };
    const [i, j] = bracket(t);
    const A = frames[i], Bf = frames[j], ma = mapOf(A), mb = mapOf(Bf);
    const out = [], ships = [];
    if (i === j) {
      const dt = Math.max(0, Math.min(EXTRAP, t - A.t));
      for (const r of A.p) {
        const [la, lo] = r[4] === -1 ? [r[2], r[3]] : project(r[2], r[3], r[5], r[6], dt);
        out.push([r[0], r[1], la, lo, r[4], r[5], r[6]]);
      }
      for (const s of A.s || []) ships.push(s);
      return { planes: out, ships };
    }
    const f = (t - A.t) / (Bf.t - A.t);
    for (const rb of Bf.p) {
      const ra = ma.p.get(rb[0]);
      if (ra) {
        if (Math.abs(ra[2] - rb[2]) + Math.abs(ra[3] - rb[3]) > 4) { out.push(f < .5 ? ra : rb); continue; }
        const moved = Math.abs(ra[2] - rb[2]) + Math.abs(ra[3] - rb[3]) > 0.02;
        const trk = moved ? bearing(ra[2], ra[3], rb[2], rb[3]) : rb[5];
        const alt = ra[4] == null || rb[4] == null || ra[4] === -1 || rb[4] === -1 ? (f < .5 ? ra[4] : rb[4]) : Math.round(lerp(ra[4], rb[4], f));
        out.push([rb[0], rb[1] || ra[1], lerp(ra[2], rb[2], f), lerp(ra[3], rb[3], f), alt, trk, rb[6] ?? ra[6]]);
      } else if (f >= .5) out.push(rb);
    }
    if (f < .5) for (const ra of A.p) if (!mb.p.has(ra[0])) out.push(ra);
    for (const sb of Bf.s || []) {
      const sa = ma.s.get(sb[0]);
      ships.push(sa ? [sb[0], lerp(sa[1], sb[1], f), lerp(sa[2], sb[2], f), sb[3]] : sb);
    }
    return { planes: out, ships };
  }

  /* ---------------------------------------------------------------- map */
  const nameExpr = () => lang() === "en"
    ? ["coalesce", ["get", "name:en"], ["get", "name_en"], ["get", "name"]]
    : ["coalesce", ["get", "name:zh-Hant"], ["get", "name:zh"], ["get", "name"]];

  function style() {
    const label = { "text-color": "#76819f", "text-halo-color": "#0b1020", "text-halo-width": 1.2 };
    return {
      version: 8,
      glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
      sources: { omt: { type: "vector", url: "https://tiles.openfreemap.org/planet", attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' } },
      layers: [
        { id: "land", type: "background", paint: { "background-color": "#161d33" } },
        { id: "landcover", type: "fill", source: "omt", "source-layer": "landcover", filter: ["in", "class", "wood", "forest"], paint: { "fill-color": "#18213a", "fill-opacity": .7 } },
        { id: "urban", type: "fill", source: "omt", "source-layer": "landuse", filter: ["in", "class", "residential", "commercial", "industrial"], minzoom: 7, paint: { "fill-color": "#1c2541" } },
        { id: "water", type: "fill", source: "omt", "source-layer": "water", paint: { "fill-color": "#0a1123" } },
        { id: "coast", type: "line", source: "omt", "source-layer": "water", paint: { "line-color": "#27325190", "line-width": .8 } },
        { id: "roads", type: "line", source: "omt", "source-layer": "transportation", minzoom: 8, filter: ["in", "class", "motorway", "trunk"], paint: { "line-color": "#232d4c", "line-width": ["interpolate", ["linear"], ["zoom"], 8, .6, 13, 2] } },
        { id: "apron", type: "fill", source: "omt", "source-layer": "aeroway", filter: ["==", "$type", "Polygon"], paint: { "fill-color": "#1f2947" } },
        { id: "runway", type: "line", source: "omt", "source-layer": "aeroway", filter: ["in", "class", "runway"], paint: { "line-color": "#3b4772", "line-width": ["interpolate", ["exponential", 2], ["zoom"], 7, .8, 14, 30] } },
        { id: "borders", type: "line", source: "omt", "source-layer": "boundary", filter: ["all", ["==", "admin_level", 2], ["!=", "maritime", 1]], paint: { "line-color": "#3a4670", "line-width": 1 } },
        { id: "places", type: "symbol", source: "omt", "source-layer": "place", filter: ["in", "class", "city", "town"], minzoom: 5,
          layout: { "text-field": nameExpr(), "text-font": ["Noto Sans Regular"], "text-size": ["interpolate", ["linear"], ["zoom"], 5, 10, 10, 13], "text-max-width": 8 }, paint: label },
        { id: "countries", type: "symbol", source: "omt", "source-layer": "place", filter: ["==", "class", "country"], maxzoom: 6,
          layout: { "text-field": nameExpr(), "text-font": ["Noto Sans Regular"], "text-size": 12 }, paint: { ...label, "text-color": "#5d6886" } },
      ],
    };
  }

  function iconImage(kind) {
    const s = 64, c = document.createElement("canvas"); c.width = c.height = s;
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.translate(s / 2, s / 2); g.beginPath();
    if (kind === "plane") {
      // nose up silhouette
      const P = [[0, -27], [3.2, -22], [3.6, -7], [26, 5], [26, 9.5], [3.6, 4], [2.6, 18], [10, 23.5], [10, 26.5], [0, 24], [-10, 26.5], [-10, 23.5], [-2.6, 18], [-3.6, 4], [-26, 9.5], [-26, 5], [-3.6, -7], [-3.2, -22]];
      P.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    } else {
      const P = [[0, -20], [8, -4], [8, 18], [-8, 18], [-8, -4]];
      P.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    }
    g.closePath(); g.fill();
    return g.getImageData(0, 0, s, s);
  }

  function initMap() {
    const mobile = matchMedia("(max-width: 820px)").matches;
    map = new maplibregl.Map({
      container: "map", style: style(), center: [120.6, 23.7], zoom: mobile ? 5.4 : 6.4, minZoom: 4, maxZoom: 13,
      attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, fadeDuration: 0,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    applyPadding();
    map.on("load", () => {
      map.addImage("plane", iconImage("plane"), { sdf: true, pixelRatio: 2 });
      map.addImage("ship", iconImage("ship"), { sdf: true, pixelRatio: 2 });
      const empty = { type: "FeatureCollection", features: [] };
      ["trail", "ships", "planes"].forEach((id) => map.addSource(id, { type: "geojson", data: empty }));
      map.addLayer({ id: "trail", type: "line", source: "trail", paint: { "line-color": COLORS.plane, "line-width": 2, "line-opacity": .55 }, layout: { "line-cap": "round", "line-join": "round" } });
      map.addLayer({ id: "ships", type: "symbol", source: "ships",
        layout: { "icon-image": "ship", "icon-rotate": ["get", "cog"], "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true,
          "icon-size": ["interpolate", ["linear"], ["zoom"], 5, .32, 11, .7] },
        paint: { "icon-color": ["case", ["==", ["get", "sel"], 1], COLORS.sel, COLORS.ship], "icon-opacity": .9 } });
      map.addLayer({ id: "planes", type: "symbol", source: "planes",
        layout: { "icon-image": "plane", "icon-rotate": ["get", "trk"], "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true,
          "icon-size": ["interpolate", ["linear"], ["zoom"], 5, ["case", ["==", ["get", "sel"], 1], .62, .44], 11, ["case", ["==", ["get", "sel"], 1], 1.05, .85]],
          "symbol-sort-key": ["get", "sel"] },
        paint: { "icon-color": ["case", ["==", ["get", "sel"], 1], COLORS.sel, ["<", ["get", "alt"], 0], COLORS.ground, ["<", ["get", "alt"], 10000], COLORS.low, COLORS.plane] } });
      map.addLayer({ id: "plane-labels", type: "symbol", source: "planes", minzoom: 7.5,
        layout: { "text-field": ["get", "cs"], "text-font": ["Noto Sans Regular"], "text-size": 11, "text-offset": [0, 1.5], "text-anchor": "top", "text-optional": true },
        paint: { "text-color": "#a7b0c6", "text-halo-color": "#0b1020", "text-halo-width": 1.2 } });
      ["planes", "ships"].forEach((l) => {
        map.on("mouseenter", l, () => (map.getCanvas().style.cursor = "pointer"));
        map.on("mouseleave", l, () => (map.getCanvas().style.cursor = ""));
      });
      map.on("click", (e) => {
        const hits = map.queryRenderedFeatures([[e.point.x - 10, e.point.y - 10], [e.point.x + 10, e.point.y + 10]], { layers: ["planes", "ships"] });
        if (!hits.length && selected) select(null);
        else if (hits.length) { const f = hits[0]; select((f.layer.id === "ships" ? "s:" : "p:") + f.properties.id, false); }
      });
      ready = true;
      tick(true);
    });
  }

  function applyPadding() {
    if (!map) return;
    const mobile = matchMedia("(max-width: 820px)").matches;
    map.setPadding(mobile ? { top: 60, bottom: sheetVisible(), left: 0, right: 0 } : { top: 70, bottom: 0, left: 404, right: 0 });
  }

  /* ---------------------------------------------------------------- render loop */
  let cur = { planes: [], ships: [] }, lastDraw = 0, lastList = 0;
  function tick(force) {
    if (frames.length && D !== null) {
      if (mode === "live") D = liveD();
      else if (playing) {
        const now = performance.now();
        D = Math.min(frames[frames.length - 1].t, D + (now - (tick.prev || now)) / 1000 * REPLAY_SPEED);
        tick.prev = now;
        if (D >= frames[frames.length - 1].t) { setPlaying(false); goLive(); }
      }
      const now = performance.now();
      const every = playing ? 60 : 400;
      if (force || now - lastDraw > every) {
        lastDraw = now;
        cur = stateAt(D);
        draw();
        setStamp(D);
        if (!scrubbing) $("#scrub").value = Math.round(D);
        if (force || now - lastList > 2500) { lastList = now; renderList(); renderDetail(); }
      }
    }
    requestAnimationFrame(() => tick(false));
  }

  function draw() {
    if (!ready) return;
    const selId = selected && selected.slice(2);
    map.getSource("planes").setData({ type: "FeatureCollection", features: cur.planes.map((p) => ({
      type: "Feature", geometry: { type: "Point", coordinates: [p[3], p[2]] },
      properties: { id: p[0], cs: p[1] || p[0].toUpperCase(), trk: p[5] || 0, alt: p[4] == null ? 99999 : p[4], sel: selected === "p:" + p[0] ? 1 : 0 } })) });
    map.getSource("ships").setData({ type: "FeatureCollection", features: cur.ships.map((s) => ({
      type: "Feature", geometry: { type: "Point", coordinates: [s[2], s[1]] },
      properties: { id: s[0], cog: s[3] || 0, sel: selected === "s:" + s[0] ? 1 : 0 } })) });
    // trail for the selected aircraft or ship, from the snapshots up to D
    let coords = [];
    if (selected) {
      const isP = selected[0] === "p";
      for (const f of frames) {
        if (f.t > D) break;
        if (D - f.t > 3 * 3600) continue;
        const r = (isP ? mapOf(f).p : mapOf(f).s).get(selId);
        if (r) coords.push(isP ? [r[3], r[2]] : [r[2], r[1]]);
      }
      const now = (isP ? cur.planes : cur.ships).find((r) => r[0] === selId);
      if (now) coords.push(isP ? [now[3], now[2]] : [now[2], now[1]]);
    }
    map.setPaintProperty("trail", "line-color", selected && selected[0] === "s" ? COLORS.ship : COLORS.plane);
    map.getSource("trail").setData({ type: "FeatureCollection", features: coords.length > 1 ? [{ type: "Feature", geometry: { type: "LineString", coordinates: coords }, properties: {} }] : [] });
  }

  /* ---------------------------------------------------------------- UI text */
  const L = (zh, en) => (lang() === "en" ? en : zh);
  const hhmm = (t) => new Date(t * 1000).toLocaleTimeString(lang() === "en" ? "en-GB" : "zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Taipei" });
  function setStamp(t, err) {
    const el = $("#stamp");
    if (err && !frames.length) { el.textContent = L("資料暫時無法載入", "Data unavailable right now"); return; }
    if (t == null) return;
    const ago = Math.max(0, Math.round((Date.now() / 1000 - t) / 60));
    const when = hhmm(t);
    el.innerHTML = mode === "live"
      ? L(`顯示 ${when} 的位置<br>約 ${ago} 分鐘前`, `Positions at ${when}<br>about ${ago} min ago`)
      : L(`回放 ${when}`, `Replay ${when}`) + "<br>" + new Date(t * 1000).toLocaleDateString(lang() === "en" ? "en-GB" : "zh-TW", { month: "short", day: "numeric", timeZone: "Asia/Taipei" });
    $("#n-planes").textContent = cur.planes.length;
    $("#n-ships").textContent = cur.ships.length;
  }
  const altTxt = (a) => {
    if (a == null) return "–";
    if (a === -1) return L("地面", "Ground");
    return lang() === "en" ? `${Math.round(a / 100) * 100 >= 18000 ? "FL" + Math.round(a / 100) : a.toLocaleString() + " ft"}` : `${Math.round(a * 0.3048).toLocaleString()} m`;
  };
  const spdTxt = (kt) => (kt == null ? "–" : lang() === "en" ? `${kt} kt` : `${Math.round(kt * 1.852)} km/h`);
  const alName = (iata) => { const v = names.al[iata]; return v ? (lang() === "en" ? v[1] : v[0]) : iata; };
  const apName = (c) => { const v = names.ap[c]; return v ? (lang() === "en" ? v[1] : v[0]) : c; };
  const SHIP_TYPES = (t) => {
    if (t >= 70 && t <= 79) return L("貨輪", "Cargo");
    if (t >= 80 && t <= 89) return L("油輪", "Tanker");
    if (t >= 60 && t <= 69) return L("客輪", "Passenger");
    if (t === 30) return L("漁船", "Fishing");
    if (t >= 31 && t <= 32 || t === 52) return L("拖船", "Tug");
    if (t === 35) return L("軍艦", "Military");
    if (t === 36 || t === 37) return L("遊艇", "Pleasure craft");
    if (t >= 40 && t <= 49) return L("高速船", "High-speed craft");
    return L("船舶", "Vessel");
  };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function planeInfo(p) {
    const lv = liveIndex.get(p[0]);
    const f = flightFor(p[1]);
    return { lv, f, type: lv ? lv[7] : "", reg: lv ? lv[8] : "", al: f && f.iata ? alName(f.iata) : "" };
  }

  function renderList() {
    const ul = $("#list"); if (!ul) return;
    const q = query.trim().toLowerCase();
    $("#ships-empty").hidden = !(tab === "ships" && !cur.ships.length);
    let rows = [];
    if (tab === "planes") {
      for (const p of cur.planes) {
        const info = planeInfo(p);
        const leg = info.f && info.f.leg;
        const sub = [info.al, leg ? `${leg.from} → ${leg.to}` : "", info.type].filter(Boolean).join(" · ");
        const hay = `${p[1]} ${p[0]} ${sub} ${info.reg} ${info.f && info.f.fl || ""}`.toLowerCase();
        if (q && !hay.includes(q)) continue;
        rows.push({ id: "p:" + p[0], k: p[4] === -1 ? -2 : (p[4] ?? -1), html: `<span class="cs">${esc(p[1] || p[0].toUpperCase())}</span><span class="alt">${altTxt(p[4])}</span><span class="sub">${esc(sub || L("未知航班", "Unknown flight"))}</span>` });
      }
      rows.sort((a, b) => b.k - a.k);
    } else {
      for (const s of cur.ships) {
        const lv = shipIndex.get(s[0]) || [];
        const nm = lv[1] || "MMSI " + s[0];
        const sub = [SHIP_TYPES(lv[7] || 0), lv[8]].filter(Boolean).join(" · ");
        if (q && !`${nm} ${s[0]} ${sub}`.toLowerCase().includes(q)) continue;
        rows.push({ id: "s:" + s[0], k: lv[4] || 0, html: `<span class="cs">${esc(nm)}</span><span class="alt">${lv[4] != null ? lv[4].toFixed(1) + " kn" : ""}</span><span class="sub">${esc(sub)}</span>` });
      }
      rows.sort((a, b) => b.k - a.k);
    }
    const shown = rows.slice(0, 150);
    ul.innerHTML = shown.map((r) => `<li data-id="${r.id}"${r.id === selected ? ' class="sel"' : ""}>${r.html}</li>`).join("") +
      (rows.length > shown.length ? `<li class="more">${L(`還有 ${rows.length - shown.length} 筆，請用搜尋縮小範圍`, `${rows.length - shown.length} more, search to narrow down`)}</li>` : "");
  }

  function renderDetail(animate) {
    const box = $("#detail");
    if (!selected) { box.hidden = true; return; }
    const id = selected.slice(2);
    let html = "";
    if (selected[0] === "p") {
      const p = cur.planes.find((r) => r[0] === id);
      if (!p) { box.hidden = false; box.innerHTML = closeBtn() + `<p class="who">${L("這架飛機目前不在雷達範圍內。", "This aircraft is not in range right now.")}</p>`; return; }
      const info = planeInfo(p), f = info.f, leg = f && f.leg;
      const rid = leg ? routeId(leg.from, leg.to) : null;
      const routeHtml = leg ? `<div class="route">${esc(apName(leg.from))} <b>${leg.from}</b> → ${esc(apName(leg.to))} <b>${leg.to}</b>${rid && routeSet.has(rid) ? ` · <a href="${LK.base}/route/${rid}/">${L("航線統計", "Route stats")}</a>` : ""}</div>` : "";
      const alLink = f && f.iata && airlineSet.has(f.iata) ? `<a href="${LK.base}/airline/${f.iata.toLowerCase()}/">${esc(info.al)}</a>` : esc(info.al || "");
      html = `<div class="detail-top"><div><h3>${esc(p[1] || id.toUpperCase())}${f && f.fl ? ` <small style="font-weight:400;color:var(--text-3)">${f.fl}</small>` : ""}</h3><div class="who">${alLink || L("航空公司未知", "Airline unknown")}</div></div>${closeBtn()}</div>${routeHtml}
        <dl><div><dt>${L("高度", "Altitude")}</dt><dd>${altTxt(p[4])}</dd></div><div><dt>${L("地速", "Ground speed")}</dt><dd>${spdTxt(p[6])}</dd></div><div><dt>${L("航向", "Track")}</dt><dd>${p[5] != null ? Math.round(p[5]) + "°" : "–"}</dd></div>
        <div><dt>${L("機型", "Aircraft")}</dt><dd>${esc(info.type || (leg && leg.ac) || "–")}</dd></div><div><dt>${L("註冊號", "Registration")}</dt><dd>${esc(info.reg || "–")}</dd></div><div><dt>ICAO 24-bit</dt><dd style="font-family:var(--mono)">${id}</dd></div></dl>`;
    } else {
      const s = cur.ships.find((r) => r[0] === id), lv = shipIndex.get(id) || [];
      html = `<div class="detail-top"><div><h3>${esc(lv[1] || "MMSI " + id)}</h3><div class="who">${SHIP_TYPES(lv[7] || 0)}</div></div>${closeBtn()}</div>
        ${lv[8] ? `<div class="route">${L("目的地", "Destination")} <b>${esc(lv[8])}</b></div>` : ""}
        <dl><div><dt>${L("航速", "Speed")}</dt><dd>${lv[4] != null ? lv[4].toFixed(1) + " kn" : "–"}</dd></div><div><dt>${L("航向", "Course")}</dt><dd>${s && s[3] != null ? Math.round(s[3]) + "°" : "–"}</dd></div><div><dt>MMSI</dt><dd style="font-family:var(--mono)">${id}</dd></div></dl>`;
    }
    box.hidden = false;
    box.innerHTML = html;
    if (animate) { box.classList.remove("in"); void box.offsetWidth; box.classList.add("in"); }
    box.querySelector(".x").onclick = () => select(null);
  }
  const closeBtn = () => `<button type="button" class="x" aria-label="Close"><svg viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8" stroke-width="1.6" stroke-linecap="round"/></svg></button>`;
  const TW_AP = new Set(names.tw || ["TPE", "TSA", "KHH", "RMQ", "TNN", "CYI", "HUN", "TTT", "MZG", "KNH", "LZN", "MFK", "GNI", "KYD", "CMJ", "WOT"]);
  function routeId(a, b) {
    let tw = TW_AP.has(a) ? a : b, other = tw === a ? b : a;
    if (TW_AP.has(a) && TW_AP.has(b)) [tw, other] = [a, b].sort();
    return `${tw}-${other}`.toLowerCase();
  }

  function select(id, fly = true) {
    selected = id;
    if (id && id[0] === "p") loadFlights();
    if (id) { tab = id[0] === "p" ? "planes" : "ships"; syncTabs(); }
    draw(); renderList(); renderDetail(true);
    if (id && fly && map) {
      const list = id[0] === "p" ? cur.planes : cur.ships;
      const r = list.find((x) => x[0] === id.slice(2));
      if (r) map.easeTo({ center: id[0] === "p" ? [r[3], r[2]] : [r[2], r[1]], zoom: Math.max(map.getZoom(), 7.5), duration: 700 });
    }
    if (id && sheet.isMobile() && sheet.detent() === 0) sheet.snap(1);
    const u = new URL(location.href);
    if (id && id[0] === "p") u.searchParams.set("sel", id.slice(2)); else u.searchParams.delete("sel");
    history.replaceState(null, "", u);
  }

  /* ---------------------------------------------------------------- replay controls */
  let scrubbing = false;
  function syncScrub() {
    const s = $("#scrub");
    if (!frames.length) return;
    s.min = frames[0].t; s.max = frames[frames.length - 1].t + EXTRAP;
  }
  function setPlaying(on) {
    playing = on; tick.prev = performance.now();
    $("#play").classList.toggle("on", on);
    $("#play").setAttribute("aria-label", on ? "Pause" : "Play replay");
  }
  function goLive() {
    mode = "live"; setPlaying(false); startLiveClock();
    $("#golive").classList.add("is-live");
    tick(true);
  }
  function enterReplay() {
    mode = "replay"; $("#golive").classList.remove("is-live");
  }

  /* ---------------------------------------------------------------- bottom sheet (mobile) */
  const sheet = (() => {
    const el = $("#sheet");
    let y = 0, v = 0, target = 0, raf = 0, idx = 0, dragging = false;
    const isMobile = () => matchMedia("(max-width: 820px)").matches;
    const H = () => el.getBoundingClientRect().height;
    const peek = () => $(".sheet-head").offsetHeight + $("#replay").offsetHeight + 22;
    const detents = () => { const h = H(); return [h - peek(), h - Math.round(innerHeight * .5), 0]; };
    const set = (val) => { y = val; el.style.transform = `translate3d(0,${y}px,0)`; };
    function spring(to, vel = 0, damping = 1, response = .35) {
      target = to; v = vel; cancelAnimationFrame(raf);
      const k = Math.pow(2 * Math.PI / response, 2), c = 4 * Math.PI * damping / response;
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) { set(to); applyPadding(); return; }
      let last = performance.now();
      const step = (now) => {
        const dt = Math.min(.032, (now - last) / 1000); last = now;
        const a = -k * (y - target) - c * v;
        v += a * dt; set(y + v * dt);
        if (Math.abs(v) < 5 && Math.abs(y - target) < .5) { set(target); applyPadding(); return; }
        raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }
    function snap(i, vel = 0, bounce) { idx = i; spring(detents()[i], vel, bounce ? .8 : 1, .32); }
    const projectPx = (vel, d = .998) => (vel / 1000) * d / (1 - d);
    function rubber(over, dim, c = .55) { return (over * dim * c) / (dim + c * Math.abs(over)); }
    let startY = 0, startT = 0, hist = [];
    function down(e) {
      if (!isMobile() || e.target.closest("input,button,a")) return;
      dragging = true; cancelAnimationFrame(raf); startY = e.clientY; startT = y; hist = [[e.clientY, e.timeStamp]];
      el.setPointerCapture(e.pointerId);
    }
    function move(e) {
      if (!dragging) return;
      const d = detents(); let ny = startT + (e.clientY - startY);
      if (ny < 0) ny = rubber(ny, H());
      if (ny > d[0]) ny = d[0] + rubber(ny - d[0], H());
      set(ny); hist.push([e.clientY, e.timeStamp]); if (hist.length > 6) hist.shift();
    }
    function up() {
      if (!dragging) return; dragging = false;
      const a = hist[0], b = hist[hist.length - 1];
      const vel = b && a && b[1] > a[1] ? (b[0] - a[0]) / (b[1] - a[1]) * 1000 : 0;
      const proj = y + projectPx(vel), d = detents();
      let best = 0; d.forEach((p, i) => { if (Math.abs(p - proj) < Math.abs(d[best] - proj)) best = i; });
      snap(best, vel, Math.abs(vel) > 300);
    }
    ["#grab", ".sheet-head", "#replay"].forEach((s) => { const n = $(s); n.addEventListener("pointerdown", down); });
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    $(".sheet-head").addEventListener("click", (e) => { if (isMobile() && Math.abs(y - startT) < 4 && !e.target.closest("button,input,a")) snap(idx === 0 ? 1 : 0); });
    function layout() { if (isMobile()) { set(detents()[idx]); } else { el.style.transform = ""; } applyPadding(); }
    addEventListener("resize", layout);
    return { isMobile, snap, detent: () => idx, layout, visible: () => (isMobile() ? H() - y : 0) };
  })();
  function sheetVisible() { return sheet ? Math.min(innerHeight * .6, sheet.visible()) : 0; }

  /* ---------------------------------------------------------------- wiring */
  function syncTabs() {
    document.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === tab ? "true" : "false"));
  }
  document.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { tab = b.dataset.tab; syncTabs(); renderList(); }));
  $("#q").addEventListener("input", (e) => { query = e.target.value; renderList(); });
  $("#list").addEventListener("click", (e) => { const li = e.target.closest("li[data-id]"); if (li) select(li.dataset.id); });
  $("#play").addEventListener("click", () => {
    if (!frames.length) return;
    if (playing) { setPlaying(false); return; }
    if (mode === "live" || D >= frames[frames.length - 1].t - 60) D = frames[0].t;
    enterReplay(); setPlaying(true);
  });
  const scrub = $("#scrub");
  scrub.addEventListener("input", () => {
    scrubbing = true; enterReplay(); setPlaying(false);
    D = Math.min(+scrub.value, frames[frames.length - 1].t); tick(true);
  });
  scrub.addEventListener("change", () => { scrubbing = false; });
  $("#golive").addEventListener("click", goLive);
  document.addEventListener("lk:lang", () => {
    if (ready) { map.setLayoutProperty("places", "text-field", nameExpr()); map.setLayoutProperty("countries", "text-field", nameExpr()); }
    renderList(); renderDetail(); setStamp(D);
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) loadLive(); });

  function boot() {
    if (!window.maplibregl) { setTimeout(boot, 50); return; }
    sheet.layout();
    initMap();
  }
  loadNames().then(() => { renderList(); });
  loadLive().then(() => { loadHistory(); if (selected) loadFlights(); });
  setInterval(loadLive, 60000);
  boot();
})();
