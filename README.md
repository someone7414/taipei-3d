# Basin: Taipei in 3D, live

https://someone7414.github.io/taipei-3d/

A 3D map of Taipei (MapLibre GL JS + OpenFreeMap tiles) with live buses, YouBike, air quality and timetable-simulated MRT trains.

- `_build/build.py` builds the static pages and the bus stop index (runs in the Pages workflow, daily).
- `_build/snapshot.py` saves a city snapshot every 20 minutes into `replay/` (snapshot workflow) for the day replay.
- MRT geometry: `assets/data/lines.json`, from OpenStreetMap (ODbL).
