#!/usr/bin/env python3
"""Saves one snapshot of the city into replay/YYYY-MM-DD.json (Taipei date).

Each day file: {"ids": [...], "names": [...], "ll": [[lon, lat]...], "tot": [...],
"snaps": [{"t": "HH:MM", "yb": "<one char per station: 0-9 share of docks with bikes, '-' closed>",
"rent": bikes docked, "bus": buses reporting, "aqi": basin mean US AQI}]}
Files older than 35 days are removed.
"""
import datetime, gzip, json, os, sys, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = {"User-Agent": "Mozilla/5.0 (basin-snapshot)"}


def get(url, gz=False):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        b = r.read()
    return json.loads(gzip.decompress(b) if gz else b)


def main():
    now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8)))
    day, hm = now.strftime("%Y-%m-%d"), now.strftime("%H:%M")
    path = os.path.join(ROOT, "replay", day + ".json")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    doc = json.load(open(path)) if os.path.exists(path) else {"ids": [], "names": [], "ll": [], "tot": [], "snaps": []}
    snap = {"t": hm}
    try:
        yb = get("https://tcgbusfs.blob.core.windows.net/dotapp/youbike/v2/youbike_immediate.json")
        idx = {s: i for i, s in enumerate(doc["ids"])}
        chars = ["-"] * len(doc["ids"])
        rent = 0
        for s in yb:
            if s.get("act") != "1" or not s.get("Quantity"):
                continue
            sno = s["sno"]
            if sno not in idx:
                idx[sno] = len(doc["ids"])
                doc["ids"].append(sno)
                doc["names"].append(s["sna"].replace("YouBike2.0_", ""))
                doc["ll"].append([round(s["longitude"], 5), round(s["latitude"], 5)])
                doc["tot"].append(s["Quantity"])
                chars.append("-")
            r = s["available_rent_bikes"]
            rent += r
            chars[idx[sno]] = str(min(9, round(9 * r / s["Quantity"])))
        snap["yb"] = "".join(chars)
        snap["rent"] = rent
    except Exception as e:
        print("youbike failed:", e, file=sys.stderr)
    try:
        bus = get("https://tcgbusfs.blob.core.windows.net/blobbus/GetBusData.gz", gz=True)
        snap["bus"] = sum(1 for b in bus.get("BusInfo", []) if float(b.get("Longitude") or 0) > 121)
    except Exception as e:
        print("bus failed:", e, file=sys.stderr)
    try:
        la = ",".join(f"{24.95 + i * 0.042:.3f}" for i in range(6) for j in range(6))
        lo = ",".join(f"{121.41 + j * 0.05:.3f}" for i in range(6) for j in range(6))
        a = get(f"https://air-quality-api.open-meteo.com/v1/air-quality?latitude={la}&longitude={lo}&current=us_aqi")
        vals = [p["current"]["us_aqi"] for p in (a if isinstance(a, list) else [a]) if p.get("current", {}).get("us_aqi") is not None]
        if vals:
            snap["aqi"] = round(sum(vals) / len(vals))
    except Exception as e:
        print("air failed:", e, file=sys.stderr)
    if len(snap) == 1:
        sys.exit("every source failed")
    doc["snaps"] = [s for s in doc["snaps"] if s["t"] != hm] + [snap]
    with open(path, "w") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    cutoff = (now - datetime.timedelta(days=35)).strftime("%Y-%m-%d")
    for name in os.listdir(os.path.dirname(path)):
        if name.endswith(".json") and name[:10] < cutoff:
            os.remove(os.path.join(os.path.dirname(path), name))
    print(day, hm, {k: v for k, v in snap.items() if k != "yb"})


if __name__ == "__main__":
    main()
