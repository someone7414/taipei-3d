/* Basin: Taipei in 3D, live. MapLibre GL JS + open data. */
(() => {
'use strict';
const CFG = window.BASIN || {repo:'someone7414/taipei-3d'};
const $ = (s, el=document) => el.querySelector(s);
const $$ = (s, el=document) => [...el.querySelectorAll(s)];
const RAD = Math.PI/180, TZ = 8*3600e3, CENTER = [121.535, 25.045];
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const BLOB = 'https://tcgbusfs.blob.core.windows.net/';
const URLS = {
  yb: BLOB + 'dotapp/youbike/v2/youbike_immediate.json',
  bus: BLOB + 'blobbus/GetBusData.gz',
  est: BLOB + 'blobbus/GetEstimateTime.gz',
  replay: d => `https://raw.githubusercontent.com/${CFG.repo}/main/replay/${d}.json`,
};

/* ---------- language ---------- */
const isEn = () => document.documentElement.lang === 'en';
const L = (zh, en) => isEn() ? en : zh;
function setLang(l) {
  document.documentElement.lang = l === 'en' ? 'en' : 'zh-Hant-TW';
  localStorage.setItem('basin-lang', l);
  $$('[data-lang]').forEach(b => b.setAttribute('aria-pressed', b.dataset.lang === l));
  if (map && map.getLayer('place')) map.setLayoutProperty('place', 'text-field', nameExpr());
  if (map && map.getLayer('mrt-st-label')) map.setLayoutProperty('mrt-st-label', 'text-field', ['get', l === 'en' ? 'en' : 'zh']);
  renderStats(); if (sheetRender) sheetRender();
}
$$('[data-lang]').forEach(b => b.addEventListener('click', () => setLang(b.dataset.lang)));
const nameExpr = () => isEn()
  ? ['coalesce', ['get','name:en'], ['get','name:latin'], ['get','name']]
  : ['coalesce', ['get','name:zh-Hant'], ['get','name:zh'], ['get','name']];

/* ---------- colour ---------- */
const hex2 = h => [1,3,5].map(i => parseInt(h.slice(i,i+2),16));
const mix = (a, b, t) => '#' + hex2(a).map((v,i) => Math.round(v + (hex2(b)[i]-v)*t).toString(16).padStart(2,'0')).join('');
const PAL = {
  night: {land:'#15122a', park:'#142624', water:'#0a1a33', road:'#29244a', major:'#433a72', b0:'#221d3f', b1:'#2f2858', b2:'#4a3f86', label:'#cfc8ea', halo:'#15122a', sky:'#0d0b1f', horizon:'#2a2350', fog:'#1a1636', light:'#9fa8ff', li:.28},
  dusk:  {land:'#3a2c3f', park:'#2f3a33', water:'#27375a', road:'#5a4459', major:'#b4705a', b0:'#5b4258', b1:'#7c5566', b2:'#b97a6c', label:'#f6e7dc', halo:'#3a2c3f', sky:'#4a3b6e', horizon:'#f29b6b', fog:'#8a6278', light:'#ffb07a', li:.42},
  day:   {land:'#e8e4da', park:'#cddcc0', water:'#9fc3d6', road:'#ffffff', major:'#f1d7a4', b0:'#d6cfc1', b1:'#e7e0d2', b2:'#f6f1e7', label:'#3d3a52', halo:'#f4f1ea', sky:'#8fc0e8', horizon:'#dfeaf2', fog:'#e6e9ee', light:'#ffffff', li:.5},
};
function palAt(alt) {
  const m = (A, B, t) => { const o = {}; for (const k in A) o[k] = typeof A[k] === 'number' ? A[k] + (B[k]-A[k])*t : mix(A[k], B[k], t); return o; };
  if (alt >= 8) return PAL.day;
  if (alt >= 0) return m(PAL.dusk, PAL.day, alt/8);
  if (alt >= -9) return m(PAL.night, PAL.dusk, (alt+9)/9);
  return PAL.night;
}
function sunPos(ms) {
  const lat = 25.04*RAD, lon = 121.53, d = ms/864e5 - 10957.5;
  const g = (357.529 + 0.98560028*d)*RAD, q = 280.459 + 0.98564736*d;
  const Lm = (q + 1.915*Math.sin(g) + 0.02*Math.sin(2*g))*RAD, e = (23.439 - 3.6e-7*d)*RAD;
  const ra = Math.atan2(Math.cos(e)*Math.sin(Lm), Math.cos(Lm)), dec = Math.asin(Math.sin(e)*Math.sin(Lm));
  const gmst = ((18.697374558 + 24.06570982441908*d) % 24 + 24) % 24;
  const H = (gmst*15 + lon)*RAD - ra;
  const alt = Math.asin(Math.sin(lat)*Math.sin(dec) + Math.cos(lat)*Math.cos(dec)*Math.cos(H));
  const az = Math.atan2(-Math.sin(H), Math.tan(dec)*Math.cos(lat) - Math.sin(lat)*Math.cos(H));
  return {alt: alt/RAD, az: (az/RAD + 360) % 360};
}

/* ---------- time ---------- */
const S = {mode:'live', day:0, minute:0, playing:false, sim:Date.now(), layers:{mrt:1, yb:1, bus:1, air:0, stops:0, cams:0}};
const tp = ms => { const d = new Date(ms + TZ); return {y:d.getUTCFullYear(), mo:d.getUTCMonth(), da:d.getUTCDate(), dow:d.getUTCDay(), sec:d.getUTCHours()*3600 + d.getUTCMinutes()*60 + d.getUTCSeconds()}; };
const dateKey = ms => { const t = tp(ms); return `${t.y}-${String(t.mo+1).padStart(2,'0')}-${String(t.da).padStart(2,'0')}`; };
const dayStart = ms => { const t = tp(ms); return ms - t.sec*1000 - (ms % 1000); };
const hhmm = sec => `${String(Math.floor(sec/3600)%24).padStart(2,'0')}:${String(Math.floor(sec/60)%60).padStart(2,'0')}`;

/* ---------- map ---------- */
let map;
function baseStyle() {
  const P = PAL.night;
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {omt: {type:'vector', url:'https://tiles.openfreemap.org/planet',
      attribution:'<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">&copy; OpenMapTiles</a> <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">&copy; OpenStreetMap</a>'}},
    layers: [
      {id:'bg', type:'background', paint:{'background-color':P.land}},
      {id:'park', type:'fill', source:'omt', 'source-layer':'park', paint:{'fill-color':P.park}},
      {id:'green', type:'fill', source:'omt', 'source-layer':'landcover', filter:['in',['get','class'],['literal',['grass','wood','forest','farmland']]], paint:{'fill-color':P.park, 'fill-opacity':.75}},
      {id:'water', type:'fill', source:'omt', 'source-layer':'water', paint:{'fill-color':P.water}},
      {id:'river', type:'line', source:'omt', 'source-layer':'waterway', paint:{'line-color':P.water, 'line-width':['interpolate',['linear'],['zoom'],10,.6,16,5]}},
      {id:'road-minor', type:'line', source:'omt', 'source-layer':'transportation', minzoom:12.5, filter:['in',['get','class'],['literal',['minor','service','tertiary','street']]], layout:{'line-cap':'round','line-join':'round'}, paint:{'line-color':P.road, 'line-width':['interpolate',['exponential',1.6],['zoom'],13,.4,18,9]}},
      {id:'road-major', type:'line', source:'omt', 'source-layer':'transportation', filter:['in',['get','class'],['literal',['primary','secondary','trunk','motorway']]], layout:{'line-cap':'round','line-join':'round'}, paint:{'line-color':P.major, 'line-width':['interpolate',['exponential',1.6],['zoom'],10,.6,18,18]}},
      {id:'bldg', type:'fill-extrusion', source:'omt', 'source-layer':'building', minzoom:12, paint:{
        'fill-extrusion-color':['interpolate',['linear'],['coalesce',['get','render_height'],6],0,P.b0,60,P.b1,240,P.b2],
        'fill-extrusion-height':['interpolate',['linear'],['zoom'],12,0,13,['coalesce',['get','render_height'],6]],
        'fill-extrusion-base':['coalesce',['get','render_min_height'],0],
        'fill-extrusion-opacity':.93, 'fill-extrusion-vertical-gradient':true}},
      {id:'place', type:'symbol', source:'omt', 'source-layer':'place', filter:['in',['get','class'],['literal',['city','town','suburb','quarter']]], layout:{'text-field':nameExpr(), 'text-font':['Noto Sans Regular'], 'text-size':['match',['get','class'],'city',15,'town',13.5,12.5], 'text-letter-spacing':.03, 'text-max-width':8}, paint:{'text-color':P.label, 'text-halo-color':P.halo, 'text-halo-width':1.3}},
    ],
  };
}
let lastPal = null, styleReady = false;
function applyLight(ms, force) {
  if (!map || !styleReady) return;
  const s = sunPos(ms);
  const key = Math.round(s.alt*2);
  if (!force && key === lastPal) return;
  lastPal = key;
  const P = palAt(s.alt);
  map.setPaintProperty('bg','background-color',P.land);
  map.setPaintProperty('park','fill-color',P.park);
  map.setPaintProperty('green','fill-color',P.park);
  map.setPaintProperty('water','fill-color',P.water);
  map.setPaintProperty('river','line-color',P.water);
  map.setPaintProperty('road-minor','line-color',P.road);
  map.setPaintProperty('road-major','line-color',P.major);
  map.setPaintProperty('bldg','fill-extrusion-color',['interpolate',['linear'],['coalesce',['get','render_height'],6],0,P.b0,60,P.b1,240,P.b2]);
  map.setPaintProperty('place','text-color',P.label);
  map.setPaintProperty('place','text-halo-color',P.halo);
  try { map.setSky({'sky-color':P.sky, 'horizon-color':P.horizon, 'fog-color':P.fog, 'sky-horizon-blend':.5, 'horizon-fog-blend':.6, 'fog-ground-blend':.85, 'atmosphere-blend':['interpolate',['linear'],['zoom'],0,1,12,0]}); } catch (e) {}
  map.setLight({anchor:'map', color:P.light, intensity:P.li, position:[1.4, s.az, Math.max(25, Math.min(80, 90 - Math.max(s.alt, 5)))]});
  const sky = s.alt >= 8 ? 'day' : s.alt >= -9 ? 'dusk' : 'night';
  if (document.documentElement.dataset.sky !== sky) { document.documentElement.dataset.sky = sky; setTimeout(drawSpark, 50); }
}

/* ---------- MRT simulation ---------- */
let LINES = [];
function prepLines(lines) {
  LINES = lines;
  for (const ln of lines) {
    const v = ln.id === 'A' ? 17 : ln.lrt ? 7 : 11, dwell = ln.lrt ? 20 : 28;
    ln.dirs = [ln.st, [...ln.st].reverse()].map(st => {
      const sch = []; let t = 0;
      st.forEach((s, i) => {
        sch.push({d:s.d, arr:t, dep:t + (i ? dwell : 0)});
        if (i) t += dwell;
        if (i < st.length-1) t += Math.max(45, Math.abs(st[i+1].d - s.d)/v);
      });
      return {st, sch, T:t};
    });
    ln.deps = {};
  }
}
function headway(ln, sec, weekend) {
  const [p, o, n] = ln.hw, h = sec/3600;
  if (h >= 23 || h < 6.5) return n;
  if (!weekend && ((h >= 7 && h < 9) || (h >= 17 && h < 19.5))) return p;
  return o;
}
function departures(ln, weekend) {
  const k = weekend ? 'w' : 'd';
  if (!ln.deps[k]) { const a = []; for (let s = 6*3600; s <= 24*3600; s += headway(ln, s, weekend)*60) a.push(s); ln.deps[k] = a; }
  return ln.deps[k];
}
const ease = x => x < .5 ? 2*x*x : 1 - Math.pow(-2*x + 2, 2)/2;
function posOnDir(dir, e) {
  const sch = dir.sch;
  for (let i = 0; i < sch.length; i++) {
    if (e < sch[i].arr) { const a = sch[i-1], b = sch[i]; return {d: a.d + (b.d - a.d)*ease((e - a.dep)/(b.arr - a.dep)), next:i, moving:true}; }
    if (e < sch[i].dep || i === sch.length-1) return {d: sch[i].d, next:i, moving:false};
  }
}
function pointAt(ln, d) {
  const c = ln.cum, p = ln.path; let lo = 0, hi = c.length-1;
  d = Math.max(0, Math.min(c[hi], d));
  while (hi - lo > 1) { const m = (lo+hi) >> 1; if (c[m] <= d) lo = m; else hi = m; }
  const t = (d - c[lo]) / ((c[hi] - c[lo]) || 1), a = p[lo], b = p[hi];
  const ky = 111320, kx = 111320*Math.cos(a[1]*RAD);
  return {ll:[a[0] + (b[0]-a[0])*t, a[1] + (b[1]-a[1])*t], ang: Math.atan2((b[1]-a[1])*ky, (b[0]-a[0])*kx)};
}
function trainsAt(ms) {
  const t = tp(ms), out = [];
  const checks = [[t.sec, t.dow === 0 || t.dow === 6]];
  if (t.sec < 3*3600) { const y = (t.dow + 6) % 7; checks.push([t.sec + 86400, y === 0 || y === 6]); }
  for (const ln of LINES) for (const [sec, wk] of checks) {
    const deps = departures(ln, wk);
    ln.dirs.forEach((dir, di) => {
      for (const dep of deps) {
        const e = sec - dep; if (e < 0) break; if (e >= dir.T) continue;
        const p = posOnDir(dir, e); out.push({ln, di, dir, ...p});
      }
    });
  }
  return out;
}
function trainFeatures(trains, zoom) {
  const scale = Math.max(1, Math.pow(2, 14 - zoom));
  const hl = Math.min(260, 55*scale), hw = Math.min(70, 13*scale);
  const polys = [], pts = [];
  for (const tr of trains) {
    const {ll, ang} = pointAt(tr.ln, tr.d);
    const kx = 1/(111320*Math.cos(ll[1]*RAD)), ky = 1/111320, ca = Math.cos(ang), sa = Math.sin(ang);
    const c = (x, y) => [ll[0] + (x*ca - y*sa)*kx, ll[1] + (x*sa + y*ca)*ky];
    const props = {c: tr.ln.color, id: tr.ln.id, li: LINES.indexOf(tr.ln), di: tr.di, nx: tr.next};
    polys.push({type:'Feature', properties:props, geometry:{type:'Polygon', coordinates:[[c(-hl,-hw), c(hl,-hw), c(hl,hw), c(-hl,hw), c(-hl,-hw)]]}});
    pts.push({type:'Feature', properties:props, geometry:{type:'Point', coordinates:ll}});
  }
  return {polys:{type:'FeatureCollection', features:polys}, pts:{type:'FeatureCollection', features:pts}};
}
function nextTrainsAt(ln, stName, ms, n=2) {
  const t = tp(ms), wk = t.dow === 0 || t.dow === 6, res = [];
  ln.dirs.forEach(dir => {
    const i = dir.st.findIndex(s => s.zh === stName); if (i < 0 || i === dir.st.length-1) return;
    const arr = dir.sch[i].arr, times = [];
    for (const dep of departures(ln, wk)) { const a = dep + arr; if (a >= t.sec) { times.push(a - t.sec); if (times.length >= n) break; } }
    res.push({to: dir.st[dir.st.length-1], times});
  });
  return res;
}

/* ---------- data fetch ---------- */
async function gz(url) {
  const r = await fetch(url + '?t=' + Date.now());
  if (!r.ok) throw new Error(r.status);
  return JSON.parse(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).text());
}
const D = {cams:null, yb:null, ybTime:null, buses:new Map(), busTime:0, routes:null, stops:null, est:null, estTime:0, air:null, wx:null, replay:{}};

async function loadYB() {
  try {
    const r = await fetch(URLS.yb + '?t=' + Date.now()); const a = await r.json();
    D.yb = a.filter(s => s.act === '1' && s.latitude > 24 && s.longitude > 120);
    D.ybTime = a[0] && a[0].srcUpdateTime;
    if (S.mode === 'live') drawYB();
    renderStats();
  } catch (e) { status('yb', false); }
}
function ybFC(list) {
  return {type:'FeatureCollection', features: list.map(s => ({type:'Feature', properties:{
    sno:s.sno, zh:s.sna.replace('YouBike2.0_',''), en:(s.snaen||'').replace('YouBike2.0_',''), ar:s.sarea, aren:s.sareaen,
    tot:s.Quantity, rent:s.available_rent_bikes, ret:s.available_return_bikes, r: s.Quantity ? s.available_rent_bikes/s.Quantity : 0},
    geometry:{type:'Point', coordinates:[s.longitude, s.latitude]}}))};
}
function drawYB() { if (D.yb && map.getSource('yb')) map.getSource('yb').setData(ybFC(D.yb)); }

const BUS_MS = 30000;
async function loadBus() {
  try {
    const j = await gz(URLS.bus); const now = performance.now(), seen = new Set();
    for (const b of j.BusInfo || []) {
      const lon = +b.Longitude, lat = +b.Latitude; if (!(lon > 121 && lat > 24.6)) continue;
      const id = b.CarID || b.BusID; seen.add(id);
      const o = D.buses.get(id);
      const cur = o ? busPos(o, now) : [lon, lat];
      D.buses.set(id, {from:cur, to:[lon, lat], t0:now, route:b.RouteID, plate:b.BusID, sp:+b.Speed, gb:b.GoBack});
    }
    for (const k of [...D.buses.keys()]) if (!seen.has(k)) D.buses.delete(k);
    D.busTime = Date.now(); renderStats(); status('bus', true);
    if (!D.routes) loadRoutes();
  } catch (e) { status('bus', false); }
}
const busPos = (b, now) => { const t = Math.min(1, (now - b.t0)/BUS_MS); return [b.from[0] + (b.to[0]-b.from[0])*t, b.from[1] + (b.to[1]-b.from[1])*t]; };
function busFC(now) {
  const f = [];
  for (const [id, b] of D.buses) f.push({type:'Feature', id: typeof id === 'number' ? id : undefined, properties:{k:String(id)}, geometry:{type:'Point', coordinates:busPos(b, now)}});
  return {type:'FeatureCollection', features:f};
}
async function loadRoutes() {
  try { const r = await fetch('assets/data/routes.json'); D.routes = await r.json(); } catch (e) { D.routes = {}; }
}
async function loadStops() {
  if (D.stops) return;
  try {
    const r = await fetch('assets/data/stops.json'); D.stops = await r.json();
    map.getSource('stops').setData({type:'FeatureCollection', features: D.stops.map((s, i) => ({type:'Feature', properties:{i}, geometry:{type:'Point', coordinates:s[2]}}))});
    if (!D.routes) await loadRoutes();
  } catch (e) {}
}
async function loadCams() {
  if (D.cams) return;
  try {
    D.cams = await (await fetch('assets/data/cams.json')).json();
    map.getSource('cams').setData({type:'FeatureCollection', features: D.cams.map((c, i) => ({type:'Feature', properties:{i, k:c[1]}, geometry:{type:'Point', coordinates:[c[2], c[3]]}}))});
  } catch (e) { D.cams = null; }
}
async function loadEst() {
  if (D.est && Date.now() - D.estTime < 30000) return D.est;
  const j = await gz(URLS.est); const m = new Map();
  for (const e of j.BusInfo || []) m.set(e.StopID, +e.EstimateTime);
  D.est = m; D.estTime = Date.now(); return m;
}
const GRID = (() => { const la = [], lo = []; for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) { la.push((24.95 + i*0.042).toFixed(3)); lo.push((121.41 + j*0.05).toFixed(3)); } return {la, lo}; })();
async function loadAir() {
  try {
    const r = await fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${GRID.la}&longitude=${GRID.lo}&current=us_aqi,pm2_5`);
    const a = await r.json(); const arr = Array.isArray(a) ? a : [a];
    D.air = arr.map((p, i) => ({ll:[+GRID.lo[i], +GRID.la[i]], aqi:p.current && p.current.us_aqi, pm:p.current && p.current.pm2_5})).filter(p => p.aqi != null);
    map.getSource('air').setData({type:'FeatureCollection', features: D.air.map(p => ({type:'Feature', properties:{aqi:p.aqi}, geometry:{type:'Point', coordinates:p.ll}}))});
    renderStats();
  } catch (e) {}
  try {
    const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=25.04&longitude=121.53&current=temperature_2m,weather_code&timezone=Asia%2FTaipei');
    D.wx = (await r.json()).current; renderStats();
  } catch (e) {}
}
async function loadReplay(key) {
  if (D.replay[key] !== undefined) return D.replay[key];
  D.replay[key] = null;
  try { const r = await fetch(URLS.replay(key) + '?t=' + Math.floor(Date.now()/300000)); if (r.ok) D.replay[key] = await r.json(); } catch (e) {}
  return D.replay[key];
}

/* ---------- stats ---------- */
let trainCount = 0;
const fmt = n => n == null ? '–' : Number(n).toLocaleString(isEn() ? 'en-US' : 'zh-TW');
function aqiWord(a) {
  if (a == null) return '';
  const w = [[50,'良好','Good'],[100,'普通','Moderate'],[150,'敏感族群不健康','Unhealthy for sensitive groups'],[200,'不健康','Unhealthy'],[300,'非常不健康','Very unhealthy'],[1e9,'危害','Hazardous']];
  const x = w.find(v => a <= v[0]); return L(x[1], x[2]);
}
function snapAt() {
  const rp = D.replay[dateKey(S.sim)]; if (!rp || !rp.snaps || !rp.snaps.length) return null;
  const sec = tp(S.sim).sec; let best = null;
  for (const s of rp.snaps) { const [h, m] = s.t.split(':').map(Number); if (h*3600 + m*60 <= sec + 60) best = s; }
  return best;
}
function renderStats() {
  const live = S.mode === 'live';
  let bikes = null, buses = null, aqi = null;
  if (live) {
    if (D.yb) bikes = D.yb.reduce((a, s) => a + s.available_rent_bikes, 0);
    buses = D.buses.size || null;
    if (D.air && D.air.length) aqi = Math.round(D.air.reduce((a, p) => a + p.aqi, 0)/D.air.length);
  } else {
    const s = snapAt(); if (s) { bikes = s.rent; buses = s.bus; aqi = s.aqi; }
  }
  $('#st-train').textContent = fmt(trainCount);
  $('#st-bus').textContent = fmt(buses);
  $('#st-bike').textContent = fmt(bikes);
  $('#st-aqi').textContent = aqi == null ? '–' : aqi;
  $('#st-aqi-w').textContent = aqiWord(aqi);
  $('#st-temp').textContent = live && D.wx ? Math.round(D.wx.temperature_2m) + '°' : '–';
}
const statusState = {};
function status(k, ok) { statusState[k] = ok; const bad = Object.entries(statusState).filter(([, v]) => !v).map(([k]) => k); const el = $('#status-note'); el.hidden = !bad.length; el.textContent = bad.length ? L('部分即時資料暫時無法取得', 'Some live feeds are not responding right now') : ''; }

/* ---------- clock & timeline ---------- */
const scrub = $('#scrub'), thumb = $('#scrub-thumb'), fill = $('#scrub-fill');
function minuteNow() { return Math.floor(tp(Date.now()).sec/60); }
function setScrubUI() {
  const t = tp(S.sim); const m = t.sec/60;
  const pct = (m/1440)*100;
  thumb.style.left = pct + '%'; fill.style.width = pct + '%';
  $('#clock').textContent = hhmm(t.sec);
  $('#scrub-time').textContent = hhmm(t.sec);
  const live = S.mode === 'live';
  $('#mode-chip').textContent = live ? L('即時', 'Live') : L('回放', 'Replay') + ' ' + (t.mo+1) + '/' + t.da;
  $('#mode-chip').dataset.live = live;
  $('#btn-live').setAttribute('aria-pressed', live);
  scrub.setAttribute('aria-valuenow', Math.round(m)); scrub.setAttribute('aria-valuetext', hhmm(t.sec));
}
function goLive() {
  S.mode = 'live'; S.playing = false; S.day = 0; syncPlay(); syncDay();
  setVis('bus', S.layers.bus); lastSnapT = null;
  drawYB(); renderStats(); drawSpark();
}
async function enterReplay(minute) {
  if (S.mode === 'live') { S.mode = 'replay'; setVis('bus', false); }
  const base = dayStart(Date.now()) - S.day*864e5;
  S.minute = Math.max(0, Math.min(1439.99, minute));
  S.sim = base + S.minute*60000;
  setScrubUI();
  const rp = await loadReplay(dateKey(S.sim)); drawReplayYB(rp); renderStats(); drawSpark();
}
let lastSnapT = null;
function drawReplayYB(rp) {
  if (!rp || !map.getSource('yb')) return;
  const s = snapAt(); const sk = s && dateKey(S.sim) + s.t; if (!s || sk === lastSnapT) return; lastSnapT = sk;
  const f = [];
  for (let i = 0; i < rp.ids.length; i++) {
    const ch = s.yb[i]; if (!ch || ch === '-') continue;
    const q = +ch, tot = rp.tot ? rp.tot[i] : 20, r = q/9;
    f.push({type:'Feature', properties:{sno:rp.ids[i], zh:rp.names ? rp.names[i] : '', en:'', tot, rent:Math.round(r*tot), ret:Math.round((1-r)*tot), r, replay:1}, geometry:{type:'Point', coordinates:rp.ll[i]}});
  }
  map.getSource('yb').setData({type:'FeatureCollection', features:f});
}
(function scrubber() {
  let drag = false;
  const toMin = x => { const r = scrub.getBoundingClientRect(); return Math.max(0, Math.min(1, (x - r.left)/r.width))*1440; };
  scrub.addEventListener('pointerdown', e => { drag = true; scrub.setPointerCapture(e.pointerId); scrub.classList.add('active'); S.playing = false; syncPlay(); enterReplay(toMin(e.clientX)); });
  scrub.addEventListener('pointermove', e => { if (drag) enterReplay(toMin(e.clientX)); });
  const end = () => { drag = false; scrub.classList.remove('active'); };
  scrub.addEventListener('pointerup', end); scrub.addEventListener('pointercancel', end);
  scrub.addEventListener('keydown', e => {
    const m = tp(S.sim).sec/60, step = e.shiftKey ? 60 : 10;
    if (e.key === 'ArrowRight') { enterReplay(m + step); e.preventDefault(); }
    if (e.key === 'ArrowLeft') { enterReplay(m - step); e.preventDefault(); }
    if (e.key === 'End') { goLive(); e.preventDefault(); }
  });
})();
$('#btn-live').addEventListener('click', goLive);
function syncPlay() { const b = $('#btn-play'); b.setAttribute('aria-pressed', S.playing); b.setAttribute('aria-label', S.playing ? L('暫停','Pause') : L('播放這一天','Play the day')); $('#ico-play').hidden = S.playing; $('#ico-pause').hidden = !S.playing; }
$('#btn-play').addEventListener('click', () => {
  if (S.playing) { S.playing = false; syncPlay(); return; }
  let m = tp(S.sim).sec/60;
  if (S.mode === 'live' || m > 1430) m = 300;
  S.playing = true; syncPlay(); enterReplay(m);
});
function syncDay() { $$('[data-day]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.day === S.day)); }
$$('[data-day]').forEach(b => b.addEventListener('click', () => {
  S.day = +b.dataset.day; syncDay();
  if (S.day === 0 && S.mode === 'live') return drawSpark();
  enterReplay(S.mode === 'live' ? minuteNow() : tp(S.sim).sec/60);
}));

/* sparkline: bikes docked + buses on the road through the day, trains from schedule */
async function drawSpark() {
  const cv = $('#spark'), r = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1;
  if (!r.width) return;
  cv.width = r.width*dpr; cv.height = r.height*dpr;
  const g = cv.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, r.width, r.height);
  const base = dayStart(Date.now()) - S.day*864e5;
  const rp = await loadReplay(dateKey(base + 3600e3));
  const H = r.height, W = r.width;
  const line = (pts, color) => {
    if (pts.length < 2) return;
    const mx = Math.max(...pts.map(p => p[1])), mn = Math.min(...pts.map(p => p[1]));
    g.beginPath(); pts.forEach(([m, v], i) => { const x = m/1440*W, y = H - 3 - ((v - mn)/((mx - mn) || 1))*(H - 8); i ? g.lineTo(x, y) : g.moveTo(x, y); });
    g.strokeStyle = color; g.lineWidth = 1.5; g.lineJoin = 'round'; g.stroke();
  };
  const tr = []; for (let m = 0; m < 1440; m += 10) tr.push([m, trainsAt(base + m*60000).length]);
  line(tr, getComputedStyle(document.documentElement).getPropertyValue('--ink-3').trim() || '#8c84ad');
  if (rp && rp.snaps) {
    const toM = s => { const [h, m] = s.t.split(':').map(Number); return h*60 + m; };
    line(rp.snaps.map(s => [toM(s), s.bus]), '#7cc8ff');
    line(rp.snaps.map(s => [toM(s), s.rent]), '#ffc94a');
  }
}

/* ---------- layers ---------- */
const LAYER_IDS = {mrt:['mrt-line','mrt-casing','mrt-st','mrt-st-label','train-box','train-dot'], yb:['yb'], bus:['bus'], air:['air'], stops:['stops'], cams:['cams']};
function setVis(k, on) { for (const id of LAYER_IDS[k]) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); }
$$('[data-layer]').forEach(b => {
  const k = b.dataset.layer; b.setAttribute('aria-pressed', !!S.layers[k]);
  b.addEventListener('click', () => {
    S.layers[k] = S.layers[k] ? 0 : 1; b.setAttribute('aria-pressed', !!S.layers[k]);
    if (k === 'bus' && S.mode !== 'live') return;
    setVis(k, S.layers[k]);
    if (k === 'stops' && S.layers[k]) { loadStops(); if (map.getZoom() < 15) map.easeTo({zoom:15.5, duration: reduceMotion ? 0 : 900}); }
    if (k === 'air' && S.layers[k] && !D.air) loadAir();
    if (k === 'cams' && S.layers[k]) loadCams();
  });
});

/* ---------- sheet (details) ---------- */
const sheet = $('#sheet'), sheetBody = $('#sheet-body');
let sheetRender = null;
const spring = {y:0, v:0, target:0, raf:0};
function animateSheet(to, v0=0) {
  spring.target = to; spring.v = v0; cancelAnimationFrame(spring.raf);
  if (reduceMotion) { spring.y = to; sheet.style.transform = `translateY(${to}px)`; if (to > 0) { sheet.hidden = true; sheetRender = null; sheetBody.innerHTML = ''; clearInterval(camTimer); stopCamPlayer(); camSeq++; } return; }
  const k = Math.pow(2*Math.PI/0.32, 2), c = 2*0.86*Math.sqrt(k); let last = performance.now();
  const step = now => {
    const dt = Math.min(0.032, (now - last)/1000); last = now;
    const a = -k*(spring.y - spring.target) - c*spring.v; spring.v += a*dt; spring.y += spring.v*dt;
    sheet.style.transform = `translateY(${spring.y}px)`;
    if (Math.abs(spring.v) > 2 || Math.abs(spring.y - spring.target) > .5) spring.raf = requestAnimationFrame(step);
    else { spring.y = spring.target; sheet.style.transform = `translateY(${spring.y}px)`; if (spring.target > 0) { sheet.hidden = true; sheetRender = null; sheetBody.innerHTML = ''; clearInterval(camTimer); stopCamPlayer(); camSeq++; } }
  };
  spring.raf = requestAnimationFrame(step);
}
let camTimer = 0;
function openSheet(render) {
  clearInterval(camTimer); stopCamPlayer(); camSeq++;
  sheetRender = render; render();
  if (sheet.hidden) { sheet.hidden = false; spring.y = sheet.offsetHeight + 40; sheet.style.transform = `translateY(${spring.y}px)`; }
  animateSheet(0);
}
function closeSheet(v=0) { animateSheet(sheet.offsetHeight + 40, v); }
$('#sheet-close').addEventListener('click', () => closeSheet());
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !sheet.hidden) closeSheet(); });
(function sheetDrag() {
  const grip = $('#sheet-grip'); let y0 = 0, start = 0, hist = [];
  grip.addEventListener('pointerdown', e => { grip.setPointerCapture(e.pointerId); cancelAnimationFrame(spring.raf); y0 = e.clientY; start = spring.y; hist = [[e.clientY, e.timeStamp]]; });
  grip.addEventListener('pointermove', e => {
    if (!grip.hasPointerCapture(e.pointerId)) return;
    let y = start + e.clientY - y0; if (y < 0) y = -(-y*60)/(60 + -y*.55);
    spring.y = y; sheet.style.transform = `translateY(${y}px)`;
    hist.push([e.clientY, e.timeStamp]); if (hist.length > 5) hist.shift();
  });
  grip.addEventListener('pointerup', e => {
    const a = hist[0], b = hist[hist.length-1]; const v = b && a && b[1] > a[1] ? (b[0] - a[0])/((b[1] - a[1])/1000) : 0;
    const proj = spring.y + (v/1000)*0.998/(1 - 0.998);
    if (proj > sheet.offsetHeight*0.45) closeSheet(v); else animateSheet(0, v);
  });
})();
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const mins = s => s < 60 ? L('即將進站', 'Due') : Math.round(s/60) + L(' 分', ' min');
function showStation(name) {
  const lines = LINES.filter(ln => ln.st.some(s => s.zh === name));
  const st = lines[0].st.find(s => s.zh === name);
  openSheet(() => {
    const rows = [];
    const seen = new Set();
    for (const ln of lines) for (const r of nextTrainsAt(ln, name, S.sim)) {
      const k = ln.id + r.to.zh; if (seen.has(k)) continue; seen.add(k);
      rows.push(`<li><span class="ln-tag" style="--c:${ln.color}">${esc(ln.id)}</span><span class="grow">${L('往 ', 'To ')}${esc(L(r.to.zh, r.to.en || r.to.zh))}</span><span class="num">${r.times.length ? r.times.map(mins).join(' · ') : L('末班已過', 'Service ended')}</span></li>`);
    }
    sheetBody.innerHTML = `<p class="kicker">${L('捷運站', 'MRT station')}${st.ref ? ' · ' + esc(st.ref) : ''}</p>
      <h2>${esc(L(st.zh, st.en || st.zh))}</h2><p class="sub">${esc(L(st.en, st.zh))}</p>
      <ul class="rows">${rows.join('') || `<li>${L('目前無班次', 'No service right now')}</li>`}</ul>
      <p class="note">${L('列車時間依時刻與班距推算，不是即時 GPS。', 'Train times come from the timetable pattern, not live GPS.')}</p>`;
  });
}
function showTrain(p) {
  const ln = LINES[p.li], dir = ln.dirs[p.di], to = dir.st[dir.st.length-1], nx = dir.st[Math.min(p.nx, dir.st.length-1)];
  openSheet(() => {
    sheetBody.innerHTML = `<p class="kicker"><span class="ln-tag" style="--c:${ln.color}">${esc(ln.id)}</span> ${esc(L(ln.zh, ln.en))}</p>
      <h2>${L('往 ', 'To ')}${esc(L(to.zh, to.en || to.zh))}</h2>
      <ul class="rows"><li><span class="grow">${L('下一站', 'Next stop')}</span><span class="num">${esc(L(nx.zh, nx.en || nx.zh))}</span></li></ul>
      <p class="note">${L('位置依時刻與班距推算。', 'Position estimated from the timetable pattern.')}</p>`;
  });
}
function routeName(rid) {
  const r = D.routes && (D.routes.r[rid] || D.routes.r[D.routes.p[rid]]);
  return r || null;
}
function showBus(key) {
  const b = D.buses.get(isNaN(+key) ? key : +key) || D.buses.get(key); if (!b) return;
  openSheet(() => {
    const r = routeName(b.route);
    const dest = r ? (b.gb === '1' ? L(r[2], r[4]) : L(r[3], r[5])) : '';
    sheetBody.innerHTML = `<p class="kicker">${L('公車', 'Bus')} · ${esc(b.plate)}</p>
      <h2>${r ? esc(L(r[0], r[1])) : L('路線', 'Route') + ' ' + esc(b.route)}</h2>
      ${dest ? `<p class="sub">${L('往 ', 'To ')}${esc(dest)}</p>` : ''}
      <ul class="rows"><li><span class="grow">${L('車速', 'Speed')}</span><span class="num">${fmt(b.sp)} km/h</span></li>
      <li><span class="grow">${L('更新', 'Updated')}</span><span class="num">${hhmm(tp(D.busTime).sec)}</span></li></ul>`;
  });
}
function showYB(p) {
  openSheet(() => {
    const pct = Math.round(p.r*100);
    sheetBody.innerHTML = `<p class="kicker">YouBike 2.0${p.ar ? ' · ' + esc(L(p.ar, p.aren || p.ar)) : ''}</p>
      <h2>${esc(L(p.zh, p.en || p.zh))}</h2>
      <div class="meter" role="img" aria-label="${pct}%"><span style="width:${pct}%"></span></div>
      <ul class="rows"><li><span class="grow">${L('可借車輛', 'Bikes to rent')}</span><span class="num">${fmt(p.rent)}</span></li>
      <li><span class="grow">${L('可還空位', 'Free docks')}</span><span class="num">${fmt(p.ret)}</span></li>
      <li><span class="grow">${L('總車位', 'Total docks')}</span><span class="num">${fmt(p.tot)}</span></li></ul>
      ${p.replay ? `<p class="note">${L('回放資料為約略比例。', 'Replay values are approximate.')}</p>` : `<p class="note">${L('資料時間 ', 'Data time ')}${esc((D.ybTime || '').slice(11, 16))}</p>`}`;
  });
}
async function showStop(i) {
  const s = D.stops[i];
  const render = (est) => {
    const rows = s[3].map(([sid, rid, gb]) => {
      const r = D.routes && D.routes.r[rid]; const e = est ? est.get(sid) : undefined;
      let txt = L('載入中', 'Loading'), sort = 9e9;
      if (est) { if (e == null) txt = '–'; else if (e >= 0) { txt = mins(e); sort = e; } else txt = ({'-1':L('尚未發車','Not departed'), '-2':L('交管不停靠','Skipped'), '-3':L('末班已過','Last bus gone'), '-4':L('今日未營運','No service today')})[String(e)] || '–'; }
      const dest = r ? (gb === 1 ? L(r[2], r[4]) : L(r[3], r[5])) : '';
      return {sort, html:`<li><span class="rt">${esc(r ? L(r[0], r[1]) : rid)}</span><span class="grow dim">${dest ? L('往 ', 'To ') + esc(dest) : ''}</span><span class="num">${txt}</span></li>`};
    }).sort((a, b) => a.sort - b.sort);
    sheetBody.innerHTML = `<p class="kicker">${L('公車站牌', 'Bus stop')}</p><h2>${esc(L(s[0], s[1] || s[0]))}</h2>
      <ul class="rows">${rows.map(r => r.html).join('')}</ul>
      <p class="note">${L('預估到站時間來自臺北市公車動態資訊。', 'Arrival estimates from Taipei bus open data.')}</p>`;
  };
  openSheet(() => render(D.est && Date.now() - D.estTime < 60000 ? D.est : null));
  try { const est = await loadEst(); sheetRender = () => render(est); render(est); } catch (e) {}
}

const CAM_SRC = {t:['臺北市交通管制工程處','Taipei City Traffic Engineering Office'], n:['新北市政府交通局','New Taipei City Transportation Department'], f:['交通部高速公路局','Freeway Bureau'], h:['交通部公路局','Highway Bureau']};
function showCam(i) {
  const c = D.cams[i]; const [id, k, , , name, url] = c;
  let media;
  if (k === 't') media = `<div class="cam-view"><iframe src="${esc(url)}" title="${esc(name)}" loading="lazy" scrolling="no" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin"></iframe></div>`;
  else if (k === 'f' || k === 'h') media = `<div class="cam-view"><img src="${esc(url)}${k === 'h' ? '?t=' + Date.now() : ''}" alt="${esc(name)}" referrerpolicy="no-referrer" onerror="this.parentNode.classList.add('cam-off')"><p class="cam-off-msg">${L('影像暫時無法載入', 'The camera is not responding right now')}</p></div>`;
  else media = `<div class="cam-view cam-wait"><video muted autoplay playsinline disablepictureinpicture aria-label="${esc(name)}"></video><p class="cam-off-msg">${L('影像暫時無法載入', 'The camera is not responding right now')}</p><p class="cam-load-msg">${L('連線中', 'Connecting')}</p></div><a class="cam-link" href="${esc(url)}" target="_blank" rel="noopener">${L('在新北市網站開啟', 'Open on the New Taipei site')}</a>`;
  openSheet(() => {
    sheetBody.innerHTML = `<p class="kicker">${L('交通攝影機', 'Traffic camera')} · ${esc(id)}</p><h2>${esc(name)}</h2>${media}
      <p class="note">${L('官方公開路況影像，來源：', 'Official public road camera from ')}${esc(L(CAM_SRC[k][0], CAM_SRC[k][1]))}${L('。', '.')}</p>`;
  });
  if (k === 'h') camTimer = setInterval(() => { const im = sheetBody.querySelector('.cam-view img'); if (im) im.src = url + '?t=' + Date.now(); }, 15000);
  if (k === 'n') playNtpc(id, ++camSeq);
}

/* New Taipei cameras: the city API gives an FLV live stream URL, played with mpegts.js */
const MPEGTS = 'https://cdn.jsdelivr.net/npm/mpegts.js@1.8.2/dist/mpegts.js';
let camPlayer = null, camSeq = 0, mpegtsP = null;
function stopCamPlayer() {
  if (!camPlayer) return;
  try { camPlayer.pause(); camPlayer.unload(); camPlayer.detachMediaElement(); camPlayer.destroy(); } catch (e) {}
  camPlayer = null;
}
function loadMpegts() {
  if (window.mpegts) return Promise.resolve(window.mpegts);
  return mpegtsP || (mpegtsP = new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = MPEGTS; s.async = true;
    s.onload = () => ok(window.mpegts); s.onerror = () => { mpegtsP = null; no(); };
    document.head.appendChild(s);
  }));
}
async function playNtpc(id, seq) {
  const box = () => seq === camSeq ? sheetBody.querySelector('.cam-view') : null;
  const fail = () => { const b = box(); if (b) { b.classList.remove('cam-wait'); b.classList.add('cam-off'); } stopCamPlayer(); };
  try {
    const [m, r] = await Promise.all([loadMpegts(), fetch('https://apiatis.ntpc.gov.tw/atis-api/device/queryCCTVURL/' + encodeURIComponent(id)).then(x => x.json())]);
    const src = r && r.data && r.data.url;
    const b = box(); if (!b) return;
    if (!src || !/^https:\/\/[a-z0-9.-]+\.ntpc\.gov\.tw\//.test(src) || !m.getFeatureList().mseLivePlayback) return fail();
    const v = b.querySelector('video');
    stopCamPlayer();
    camPlayer = m.createPlayer({type: 'flv', isLive: true, hasAudio: false, url: src}, {enableStashBuffer: false, liveBufferLatencyChasing: true, lazyLoad: false});
    camPlayer.on(m.Events.ERROR, fail);
    camPlayer.attachMediaElement(v); camPlayer.load();
    v.addEventListener('playing', () => b.classList.remove('cam-wait'), {once: true});
    const p = camPlayer.play(); if (p && p.catch) p.catch(() => {});
    setTimeout(() => { if (box() === b && b.classList.contains('cam-wait')) fail(); }, 15000);
  } catch (e) { fail(); }
}

/* ---------- places & tour ---------- */
const PLACES = [
  {zh:'台北 101', en:'Taipei 101', c:[121.5645, 25.0340], z:15.6, p:66, b:-30},
  {zh:'台北車站', en:'Taipei Main Station', c:[121.5170, 25.0478], z:15.4, p:60, b:20},
  {zh:'西門町', en:'Ximending', c:[121.5070, 25.0422], z:16, p:62, b:-60},
  {zh:'大稻埕', en:'Dadaocheng', c:[121.5090, 25.0565], z:15.2, p:58, b:110},
  {zh:'內湖科學園區', en:'Neihu Science Park', c:[121.5800, 25.0790], z:14.8, p:60, b:-15},
  {zh:'北投', en:'Beitou', c:[121.5010, 25.1320], z:14.6, p:62, b:40},
  {zh:'板橋', en:'Banqiao', c:[121.4630, 25.0140], z:15, p:60, b:-40},
  {zh:'全景', en:'Whole basin', c:CENTER, z:11.8, p:52, b:-18},
];
const placeRow = $('#places');
placeRow.innerHTML = PLACES.map((p, i) => `<button class="chip" data-place="${i}"><span class="zh">${p.zh}</span><span class="en">${p.en}</span></button>`).join('') + placeRow.innerHTML;
const fly = (p, dur=5000) => (reduceMotion ? map.jumpTo : map.flyTo).call(map, {center:p.c, zoom:p.z, pitch:p.p, bearing:p.b, duration:dur, essential:false, curve:1.3});
$$('[data-place]').forEach(b => b.addEventListener('click', () => { stopTour(); fly(PLACES[+b.dataset.place]); }));
let tourOn = false, tourTimer = 0, tourIdx = 0;
function stopTour() { tourOn = false; clearTimeout(tourTimer); $('#btn-tour').setAttribute('aria-pressed', false); }
function tourStep() {
  if (!tourOn) return;
  const p = PLACES[tourIdx++ % (PLACES.length - 1)];
  fly(p, 7000);
  map.once('moveend', () => { if (!tourOn) return; if (!reduceMotion) map.easeTo({bearing:p.b + 40, duration:6000, easing:t => t}); tourTimer = setTimeout(tourStep, reduceMotion ? 4000 : 6200); });
}
$('#btn-tour').addEventListener('click', () => { if (tourOn) return stopTour(); tourOn = true; $('#btn-tour').setAttribute('aria-pressed', true); tourStep(); });

/* ---------- boot ---------- */
async function boot() {
  const saved = localStorage.getItem('basin-lang');
  setLang(saved || (navigator.language || '').toLowerCase().startsWith('zh') ? (saved || 'zh') : 'en');
  map = new maplibregl.Map({
    container:'map', style:baseStyle(), center:CENTER, zoom: innerWidth < 700 ? 11.4 : 12.4, pitch:58, bearing:-18, maxPitch:78,
    minZoom:9.5, maxBounds:[[120.9, 24.55], [122.2, 25.5]], attributionControl:{compact:true},
    localIdeographFontFamily:"'PingFang TC','Noto Sans TC','Microsoft JhengHei',sans-serif", fadeDuration:150,
  });
  map.addControl(new maplibregl.NavigationControl({visualizePitch:true}), 'bottom-right');
  ['mousedown','touchstart','wheel'].forEach(ev => map.getCanvas().addEventListener(ev, () => tourOn && stopTour(), {passive:true}));
  const lines = await (await fetch('assets/data/lines.json')).json();
  prepLines(lines);
  map.on('load', () => {
    map.addSource('air', {type:'geojson', data:{type:'FeatureCollection', features:[]}});
    map.addLayer({id:'air', type:'circle', source:'air', layout:{visibility:'none'}, paint:{
      'circle-radius':['interpolate',['exponential',2],['zoom'],9,30,12,170,14,700],
      'circle-blur':1, 'circle-opacity':.32,
      'circle-color':['interpolate',['linear'],['get','aqi'],0,'#3fcf9a',50,'#b9d65a',100,'#ffb547',150,'#ff7a59',200,'#d9467e',300,'#7f3f98']}}, 'bldg');
    const mrtFC = {type:'FeatureCollection', features: lines.map(ln => ({type:'Feature', properties:{c:ln.color, id:ln.id}, geometry:{type:'LineString', coordinates:ln.path}}))};
    const stMap = new Map(); lines.forEach(ln => ln.st.forEach(s => { if (!stMap.has(s.zh)) stMap.set(s.zh, {type:'Feature', properties:{zh:s.zh, en:s.en || s.zh, c:ln.color}, geometry:{type:'Point', coordinates:s.ll}}); }));
    map.addSource('mrt', {type:'geojson', data:mrtFC});
    map.addSource('mrt-st', {type:'geojson', data:{type:'FeatureCollection', features:[...stMap.values()]}});
    map.addLayer({id:'mrt-casing', type:'line', source:'mrt', layout:{'line-join':'round','line-cap':'round'}, paint:{'line-color':'#0c0a18', 'line-opacity':.55, 'line-width':['interpolate',['linear'],['zoom'],10,3,16,9]}}, 'bldg');
    map.addLayer({id:'mrt-line', type:'line', source:'mrt', layout:{'line-join':'round','line-cap':'round'}, paint:{'line-color':['get','c'], 'line-width':['interpolate',['linear'],['zoom'],10,1.6,16,5]}}, 'bldg');
    map.addSource('trains', {type:'geojson', data:{type:'FeatureCollection', features:[]}});
    map.addSource('trains-pt', {type:'geojson', data:{type:'FeatureCollection', features:[]}});
    map.addLayer({id:'train-box', type:'fill-extrusion', source:'trains', minzoom:12, paint:{'fill-extrusion-color':['get','c'], 'fill-extrusion-base':10, 'fill-extrusion-height':26, 'fill-extrusion-opacity':.95}});
    map.addLayer({id:'train-dot', type:'circle', source:'trains-pt', maxzoom:12.2, paint:{'circle-color':['get','c'], 'circle-radius':['interpolate',['linear'],['zoom'],9,2.2,12,4], 'circle-stroke-color':'#fff', 'circle-stroke-width':1}});
    map.addSource('yb', {type:'geojson', data:{type:'FeatureCollection', features:[]}});
    map.addLayer({id:'yb', type:'circle', source:'yb', minzoom:11.5, paint:{
      'circle-radius':['interpolate',['linear'],['zoom'],11.5,['*',.38,['sqrt',['get','tot']]],14,['*',.9,['sqrt',['get','tot']]],17,['*',2.2,['sqrt',['get','tot']]]],
      'circle-color':['case',['==',['get','rent'],0],'rgba(0,0,0,0)',['interpolate',['linear'],['get','r'],0,'#ff8f5c',.35,'#ffc94a',1,'#ffe9a3']],
      'circle-stroke-color':['case',['==',['get','rent'],0],'#ff6b7f','rgba(20,16,38,.55)'],
      'circle-stroke-width':['case',['==',['get','rent'],0],1.4,.6],
      'circle-opacity':['interpolate',['linear'],['zoom'],11.5,.55,14,.95], 'circle-pitch-alignment':'map'}});
    map.addSource('bus', {type:'geojson', data:{type:'FeatureCollection', features:[]}});
    map.addLayer({id:'bus', type:'circle', source:'bus', paint:{
      'circle-color':'#7cc8ff', 'circle-radius':['interpolate',['linear'],['zoom'],10,1.3,13,2.4,16,6],
      'circle-stroke-color':'#e9f6ff', 'circle-stroke-width':['interpolate',['linear'],['zoom'],10,0,15,1.4]}});
    map.addSource('stops', {type:'geojson', data:{type:'FeatureCollection', features:[]}});
    map.addLayer({id:'stops', type:'circle', source:'stops', minzoom:14.5, layout:{visibility:'none'}, paint:{'circle-color':'#f4f1ff', 'circle-radius':['interpolate',['linear'],['zoom'],14.5,2.5,18,6], 'circle-stroke-color':'#3d3470', 'circle-stroke-width':1.2}});
    map.addSource('cams', {type:'geojson', data:{type:'FeatureCollection', features:[]}});
    map.addLayer({id:'cams', type:'circle', source:'cams', minzoom:10.5, layout:{visibility:'none'}, paint:{
      'circle-color':'#ff9fbf', 'circle-radius':['interpolate',['linear'],['zoom'],10.5,2.4,16,6.5],
      'circle-stroke-color':'#2a1530', 'circle-stroke-width':['interpolate',['linear'],['zoom'],10.5,.6,16,1.6]}});
    map.addLayer({id:'mrt-st', type:'circle', source:'mrt-st', minzoom:11.5, paint:{'circle-color':'#ffffff', 'circle-radius':['interpolate',['linear'],['zoom'],11.5,2,16,6], 'circle-stroke-color':['get','c'], 'circle-stroke-width':['interpolate',['linear'],['zoom'],11.5,1.2,16,3]}});
    map.addLayer({id:'mrt-st-label', type:'symbol', source:'mrt-st', minzoom:13.2, layout:{'text-field':['get', isEn() ? 'en' : 'zh'], 'text-font':['Noto Sans Regular'], 'text-size':12, 'text-offset':[0, 1.1], 'text-anchor':'top', 'text-max-width':7}, paint:{'text-color':'#f4f1ff', 'text-halo-color':'#15122a', 'text-halo-width':1.4}});
    for (const k in S.layers) setVis(k, S.layers[k]);
    styleReady = true; applyLight(Date.now(), true);
    for (const id of ['train-box','train-dot','mrt-st','bus','yb','stops','cams']) {
      map.on('mouseenter', id, () => map.getCanvas().style.cursor = 'pointer');
      map.on('mouseleave', id, () => map.getCanvas().style.cursor = '');
    }
    map.on('click', e => {
      const f = map.queryRenderedFeatures(e.point, {layers:['mrt-st','cams','train-box','train-dot','stops','yb','bus'].filter(id => map.getLayoutProperty(id, 'visibility') !== 'none')})[0];
      if (!f) return;
      const id = f.layer.id, p = f.properties;
      if (id === 'mrt-st') showStation(p.zh);
      else if (id === 'train-box' || id === 'train-dot') showTrain(p);
      else if (id === 'stops') showStop(p.i);
      else if (id === 'cams') showCam(p.i);
      else if (id === 'yb') showYB(p);
      else if (id === 'bus') showBus(p.k);
    });
    loadYB(); loadBus(); loadAir();
    setInterval(() => { if (!document.hidden) loadYB(); }, 180000);
    setInterval(() => { if (!document.hidden && S.mode === 'live') loadBus(); }, BUS_MS);
    setInterval(() => { if (!document.hidden) loadAir(); }, 900000);
    const q = new URLSearchParams(location.search).get('line');
    const ln = q && lines.find(l => l.id.toLowerCase() === q.toLowerCase());
    if (ln) { const xs = ln.path.map(p => p[0]), ys = ln.path.map(p => p[1]); map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], {padding:80, pitch:50, duration: reduceMotion ? 0 : 2500}); }
    const setLH = () => { const st = document.documentElement.style; st.setProperty('--layers-h', ($('.layers').offsetHeight + 12) + 'px'); st.setProperty('--brand-h', $('.brand').offsetHeight + 'px'); }; setLH(); addEventListener('resize', setLH);
    drawSpark(); loop();
    document.body.classList.add('ready');
  });
}

/* ---------- frame loop ---------- */
let lastTrain = 0, lastBus = 0, lastTick = performance.now(), lastClock = 0;
function loop(now = performance.now()) {
  const dt = now - lastTick; lastTick = now;
  if (S.mode === 'live') S.sim = Date.now();
  else if (S.playing) {
    S.sim += dt*600;
    const end = dayStart(Date.now()) - S.day*864e5 + 1440*60000 - 1;
    if (S.day === 0 && S.sim >= Date.now()) { goLive(); }
    else if (S.sim >= end) { S.sim = end; S.playing = false; syncPlay(); }
    if (S.mode !== 'live') drawReplayYB(D.replay[dateKey(S.sim)]);
  }
  if (now - lastTrain > (S.playing ? 50 : 66)) {
    lastTrain = now;
    if (S.layers.mrt) {
      const tr = trainsAt(S.sim); const fc = trainFeatures(tr, map.getZoom());
      map.getSource('trains').setData(fc.polys); map.getSource('trains-pt').setData(fc.pts);
      if (tr.length !== trainCount) { trainCount = tr.length; renderStats(); }
    }
  }
  if (S.mode === 'live' && S.layers.bus && now - lastBus > 100) { lastBus = now; map.getSource('bus').setData(busFC(now)); }
  if (now - lastClock > 250) { lastClock = now; setScrubUI(); applyLight(S.sim); if (S.playing) renderStats(); }
  requestAnimationFrame(loop);
}
addEventListener('resize', () => drawSpark());
if (!window.maplibregl || !('DecompressionStream' in window)) { $('#status-note').hidden = false; $('#status-note').textContent = L('這個瀏覽器不支援 3D 地圖，請改用最新版 Chrome、Safari 或 Firefox。', 'This browser cannot show the 3D map. Please try a current Chrome, Safari or Firefox.'); return; }
boot();
})();
