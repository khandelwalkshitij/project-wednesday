// Runs the phasing validation cases through the simulator and writes validation/phasing/*.json for compare_phasing.py:
// each satellite's start state and planned burns, the reference satellite's start state, the simulator's slot errors and
// its rows over the two orbits after each satellite's last burn. Also writes the two-body check of the analytic relation.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { SimCore as S } from '../src/core/index.js';
import { ATMO } from '../src/core/environment.js';
import { kep, RE } from '../src/app/presets-data.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, '../index.html'), 'utf8');
const leapText = /<script type="application\/json" id="leap-seconds">([\s\S]*?)<\/script>/.exec(html)[1];
S.setLeapSeconds(JSON.parse(leapText), leapText);

const DOP = { type: 'dop853', rtol: 1e-10, atol: 1e-6 };
const batch = (n, alt, inc, step, extra) => ({ parent: { shape: 'earth_default' }, start_epoch: '2026-11-10T06:30:00.000 UTC', duration: 'P6D', integrator: { ...DOP }, output_step_s: 60,
  satellites: { count: n, mass_kg: 150, area_m2: 1, cd: 2.2, name_prefix: 'B', orbits: [...Array(n)].map((_, k) => kep(RE + alt, 0.0005, inc, 10, 0, step * k)) }, ...extra });
const CASES = [
  ['J2-J4, 550 km, 53 deg, six satellites, 5 days', () => batch(6, 550e3, 53, 0.1, { phasing: { satellites: 'all', max_days: 5 } })],
  ['J2-J4, 550 km sun-synchronous, eight satellites, raise only, 7 days', () => batch(8, 550e3, 97.6, 0.05, { duration: 'P8D', phasing: { satellites: 'all', strategy: 'raise', max_days: 7 } })],
  ['J2-J4 + drag, 450 km, 53 deg, six satellites, 5 days, 100 m tolerance', () => batch(6, 450e3, 53, 0.1, { force_model: { drag: true }, phasing: { satellites: 'all', max_days: 5, slot_tolerance_m: 100 } })],
  ['J2-J4 + drag, 400 km, 51.6 deg, four satellites at explicit slots, 3 days', () => batch(4, 400e3, 51.6, 0.2, { duration: 'P4D', force_model: { drag: true },
    phasing: { satellites: 'all', slots: { type: 'explicit', offsets_deg: [0, 45, 90, 200] }, max_days: 3 } })],
];

function rowsOf(csv) {
  const L = csv.split('\n').filter(l => l && l[0] !== '#'), head = L[0].split(','), ix = k => head.indexOf(k), out = {};
  for (const l of L.slice(1)) { const c = l.split(','), n = c[ix('sat_name')]; (out[n] = out[n] || []).push([+c[ix('t_s')], ...['x_m', 'y_m', 'z_m', 'vx_m_s', 'vy_m_s', 'vz_m_s'].map(k => +c[ix(k)])]); }
  return out;
}
const dir = path.join(here, 'phasing');
fs.mkdirSync(dir, { recursive: true });
CASES.forEach(([name, fn], k) => {
  const cfg = fn(), c = S.normalizeConfig(cfg), t0 = Date.now(), r = S.run(cfg), ph = r.phasing, rows = rowsOf(r.csv), T = ph.reference.period;
  const out = {
    name, config: cfg, tt0: c.epoch.tt, drag: c.drag, duration_s: c.duration, atmo: ATMO,
    parent: { mu: S.EARTH.mu, J2: S.EARTH.J2, J3: S.EARTH.J3, J4: S.EARTH.J4, a: S.EARTH.a, f: S.EARTH.f },
    reference: ph.reference, tolerance_m: ph.tol, ring_deg: ph.ringDeg,
    sats: ph.sats.map(s => {
      const sc = c.sats.find(q => q.name === s.name), w = rows[s.name].filter(q => q[0] > s.tEval + 1e-6 && q[0] <= s.tEval + T + 1e-6);
      return { name: s.name, state: sc.state, mass: sc.mass, cd: sc.cd, area: sc.area, slot_rad: s.ang, t_eval: s.tEval, burns: s.burns.map(b => ({ t: b.t, dv: b.dvLvlh })),
        dv_total: s.dvTotal, slot_error_m: s.slotError, drift_m_per_day: s.driftPerDay, rows: w };
    }),
  };
  fs.writeFileSync(path.join(dir, String(k).padStart(2, '0') + '.json'), JSON.stringify(out));
  console.log(String(k).padStart(2, '0') + '.json', name, ph.totals().dv.toFixed(2) + ' m/s, worst slot error ' + ph.totals().worst.toFixed(1) + ' m', ((Date.now() - t0) / 1000).toFixed(1) + ' s');
});

// two-body: total delta-v times drift time against (2/3) a dtheta, on a uniform sphere
const R = 6371000, rho = 5513, two = [];
for (const [days, alt] of [[2, 600e3], [5, 600e3], [10, 1200e3]]) {
  const cfg = { parent: { shape: 'sphere_uniform', radius_m: R, density_kg_m3: rho, rotation: { spin_period_s: 86164, pole_ra_deg: 0, pole_dec_deg: 90, prime_meridian_deg: 0 } },
    start_epoch: '2026-11-10T06:30:00.000 UTC', duration: 'P' + (days + 1) + 'D', integrator: { type: 'dop853', rtol: 1e-11, atol: 1e-7 }, output_step_s: 60,
    satellites: { count: 4, mass_kg: 100, orbits: [...Array(4)].map((_, k) => ({ type: 'keplerian', a_m: R + alt, e: 0, i_deg: 40, raan_deg: 0, argp_deg: 0, ta_deg: 0.2 * k })) },
    phasing: { satellites: 'all', max_days: days, slot_tolerance_m: 10 } };
  const ph = S.run(cfg).phasing;
  ph.sats.filter(s => s.burns.length).forEach(s => {
    const td = s.burns[1].t - s.burns[0].t, lhs = s.dvTotal * td, rhs = (2 / 3) * ph.reference.a * Math.abs(s.phaseChangeDeg) * Math.PI / 180;
    two.push({ days, alt_km: alt / 1000, sat: s.name, phase_change_deg: s.phaseChangeDeg, dv_total: s.dvTotal, drift_s: td, rel: lhs / rhs - 1, slot_error_m: s.slotError, iterations: s.iterations });
  });
}
fs.writeFileSync(path.join(dir, 'two-body.json'), JSON.stringify(two, null, 1));
console.log('two-body: worst |dv t / ((2/3) a dtheta) - 1| = ' + Math.max(...two.map(q => Math.abs(q.rel))).toExponential(2) + ' over ' + two.length + ' satellites');
