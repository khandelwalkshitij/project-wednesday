// Runs the ground-station validation cases through the simulator and writes validation/passes/*.json for compare_passes.py:
// the output rows of each satellite, the stations, and the passes the simulator found (AOS, LOS, peak) over each station.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { SimCore as S } from '../src/core/index.js';
import { kep, RE } from '../src/app/presets-data.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, '../index.html'), 'utf8');
const leapText = /<script type="application\/json" id="leap-seconds">([\s\S]*?)<\/script>/.exec(html)[1];
S.setLeapSeconds(JSON.parse(leapText), leapText);

// stations: polar (Svalbard, McMurdo), equatorial with a 0 deg mask, high (Hanle 4.5 km, a 15 km platform), a 30 deg mask
const STATIONS = [
  { name: 'BLR', lat_deg: 13.03, lon_deg: 77.51, alt_m: 900, min_elevation_deg: 10 },
  { name: 'SVALBARD', lat_deg: 78.23, lon_deg: 15.39, alt_m: 450, min_elevation_deg: 5 },
  { name: 'MCMURDO', lat_deg: -77.85, lon_deg: 166.67, alt_m: 10, min_elevation_deg: 10 },
  { name: 'QUITO', lat_deg: -0.2, lon_deg: -78.5, alt_m: 2800, min_elevation_deg: 0 },
  { name: 'HANLE', lat_deg: 32.78, lon_deg: 78.96, alt_m: 4500, min_elevation_deg: 30 },
  { name: 'PLATFORM', lat_deg: 35.0, lon_deg: 243.0, alt_m: 15000, min_elevation_deg: 0 },
];
const DOP = { type: 'dop853', rtol: 1e-10, atol: 1e-6 };
const earth = (epoch, dur, dut1, sats, out = 60) => ({ parent: { shape: 'earth_default' }, earth_orientation: { dut1_s: dut1 }, start_epoch: epoch, duration: dur,
  integrator: { ...DOP }, output_step_s: out, satellites: sats, ground_stations: STATIONS });
const MOLNIYA = kep(26554e3, 0.72, 63.4, 40, 270, 0);
const CASES = [
  ['Low orbits, UT1 = UTC', () => earth('2026-11-10T06:30:00.000 UTC', 'P3D', 0,
    { count: 2, mass_kg: 100, names: ['SSO 550', 'ISS-like 420'], orbits: [kep(RE + 550e3, 0.001, 97.6, 40, 0, 0), kep(RE + 420e3, 0.0005, 51.6, 120, 30, 0)] })],
  ['Low orbits, UT1 = UTC + 0.5 s', () => earth('2026-03-15T00:00:00.000 UTC', 'P3D', 0.5,
    { count: 2, mass_kg: 100, names: ['SSO 550', 'ISS-like 420'], orbits: [kep(RE + 550e3, 0.001, 97.6, 40, 0, 0), kep(RE + 420e3, 0.0005, 51.6, 120, 30, 0)] })],
  ['Low orbits, 300 s rows', () => earth('2026-11-10T06:30:00.000 UTC', 'P3D', 0,
    { count: 2, mass_kg: 100, names: ['SSO 550', 'ISS-like 420'], orbits: [kep(RE + 550e3, 0.001, 97.6, 40, 0, 0), kep(RE + 420e3, 0.0005, 51.6, 120, 30, 0)] }, 300)],
  ['Molniya and MEO', () => earth('2026-11-10T06:30:00.000 UTC', 'P3D', 0,
    { count: 2, mass_kg: 1000, names: ['Molniya', 'MEO 20200'], orbits: [MOLNIYA, kep(RE + 20200e3, 0.002, 55, 80, 0, 0)] })],
];

function rowsOf(csv) {
  const L = csv.split('\n').filter(l => l && l[0] !== '#'), head = L[0].split(','), ix = k => head.indexOf(k), out = {};
  for (const l of L.slice(1)) {
    const c = l.split(','), n = c[ix('sat_name')];
    (out[n] = out[n] || []).push([+c[ix('t_s')], ...['x_m', 'y_m', 'z_m', 'vx_m_s', 'vy_m_s', 'vz_m_s'].map(k => +c[ix(k)])]);
  }
  return out;
}
const dir = path.join(here, 'passes');
fs.mkdirSync(dir, { recursive: true });
CASES.forEach(([name, fn], k) => {
  const cfg = fn(), c = S.normalizeConfig(cfg), t0 = Date.now(), r = S.run(cfg), rows = rowsOf(r.csv);
  const out = {
    name, config: cfg, tt0: c.epoch.tt, dut1: c.parent.dut1 || 0, duration_s: c.duration,
    parent: { mu: S.EARTH.mu, J2: S.EARTH.J2, J3: S.EARTH.J3, J4: S.EARTH.J4, a: S.EARTH.a, f: S.EARTH.f },
    stations: c.stations.map(s => ({ name: s.name, lat: s.lat, lon: s.lon, alt: s.alt, mask: s.mask })),
    sats: c.sats.map((s, i) => ({ name: s.name, state: s.state, mass: s.mass, rows: rows[s.name],
      passes: r.passes[i].byStation.map(b => ({ station: b.station, passes: b.passes })) })),
  };
  fs.writeFileSync(path.join(dir, String(k).padStart(2, '0') + '.json'), JSON.stringify(out));
  const n = out.sats.reduce((a, s) => a + s.passes.reduce((b, p) => b + p.passes.length, 0), 0);
  console.log(String(k).padStart(2, '0') + '.json', name, n + ' passes', ((Date.now() - t0) / 1000).toFixed(1) + ' s');
});
