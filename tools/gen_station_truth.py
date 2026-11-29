# Writes tests/fixtures/station_truth.json: station ITRF positions from ERFA gd2gc (WGS84) and the elevation of satellite positions as seen from
# them. The local vertical is taken as the finite difference of gd2gc in height, i.e. the ellipsoid normal found without the closed form used in
# src/core/stations.js. Usage: python3 tools/gen_station_truth.py. Needs numpy and pyerfa.
import json
import numpy as np
import erfa

rng = np.random.default_rng(108)
cases = []
for k in range(40):
    lat = float(rng.uniform(-90, 90)) if k % 5 else float(rng.choice([-90.0, 90.0, 0.0, 89.999]))
    lon = float(rng.uniform(-180, 180)); alt = float(rng.uniform(-100, 9000))
    d = np.radians
    st = np.array(erfa.gd2gc(1, d(lon), d(lat), alt)); up = (np.array(erfa.gd2gc(1, d(lon), d(lat), alt + 1.0)) - st); up /= np.linalg.norm(up)
    east = np.cross([0, 0, 1.0], up); east = east / np.linalg.norm(east) if np.linalg.norm(east) > 1e-9 else np.array([0, 1.0, 0])
    north = np.cross(up, east)
    if k < 20:       # a satellite placed at a chosen elevation and azimuth, at a range of 600 km to 40,000 km
        el, az, rng_m = float(rng.uniform(-5, 90)), float(rng.uniform(0, 360)), float(rng.uniform(6e5, 4e7))
        v = np.cos(d(el)) * (np.sin(d(az)) * east + np.cos(d(az)) * north) + np.sin(d(el)) * up
        sat = st + rng_m * v
    else:            # an arbitrary position at orbit-like radius
        u = rng.normal(size=3); sat = u / np.linalg.norm(u) * float(rng.uniform(6.8e6, 4.3e7))
    dv = sat - st; elev = float(np.degrees(np.arcsin(np.dot(dv, up) / np.linalg.norm(dv))))
    cases.append({'lat_deg': lat, 'lon_deg': lon, 'alt_m': alt, 'ecef': st.tolist(), 'sat_itrf': sat.tolist(), 'elevation_deg': elev})
json.dump(cases, open('tests/fixtures/station_truth.json', 'w'))
print(len(cases), 'cases')
