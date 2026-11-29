// v0.5: ground stations (SIM_109 to SIM_113): geometry against ERFA, pass finding against 1 s reference rows, grazing and open passes,
// statistics and network merging. Passes are found on output rows the way eclipse events are.
import { S, fixture } from './setup.mjs';
import { earthRotation } from '../../src/core/earth-orientation.js';
import { geodetic } from '../../src/core/environment.js';
import { interpState } from '../../src/core/interp.js';
let fails = 0; const check = (id, what, ok, d) => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + id + '  ' + what + (d !== undefined ? '  [' + d + ']' : '')); };
const D = Math.PI / 180, RE = S.EARTH.a;
const stn = (name, lat, lon, alt, mask) => ({ name, lat: lat * D, lon: lon * D, alt, mask: mask * D });
const BLR = stn('BLR', 12.97, 77.59, 920, 10);

// 1. geometry against ERFA
{ const T = fixture('station_truth.json'); let de = 0, dl = 0, rt = 0, rh = 0;
  for (const c of T) {
    const fr = S.stationFrame({ lat: c.lat_deg * D, lon: c.lon_deg * D, alt: c.alt_m });
    de = Math.max(de, Math.hypot(fr.ecef[0] - c.ecef[0], fr.ecef[1] - c.ecef[1], fr.ecef[2] - c.ecef[2]));
    dl = Math.max(dl, Math.abs(S.elevation(c.sat_itrf, fr) / D - c.elevation_deg));
    const g = geodetic(fr.ecef[0], fr.ecef[1], fr.ecef[2], RE, S.EARTH.f); rt = Math.max(rt, Math.abs(g.h - c.alt_m)); rh = Math.max(rh, Math.abs(Math.cos(c.lat_deg * D)) * Math.abs(g.lon - c.lon_deg * D) * RE);
  }
  check('SIM_109', 'station ITRF position matches ERFA gd2gc within 1 mm (40 stations, poles and below sea level included)', de < 1e-3, de.toExponential(2) + ' m');
  check('SIM_109', 'geodetic to ITRF to geodetic round trip within 1 mm in height and along the surface', rt < 1e-3 && rh < 1e-3, rt.toExponential(1) + ' m, ' + rh.toExponential(1) + ' m');
  check('SIM_110', 'elevation matches the ERFA-based reference within 1e-6 deg (zenith to below the horizon, 600 km to 43,000 km)', dl < 1e-6, dl.toExponential(2) + ' deg'); }

// 2. coverage circle: a satellite at the circle's edge is at the mask elevation (spherical Earth, independent geometry)
{ let w = 0; for (const [h, eps] of [[500e3, 10], [800e3, 0], [550e3, 30], [35786e3, 5], [1200e3, 60]]) {
    const R = 6371008.8, lam = S.coverageAngle(h, eps * D, R), el = Math.atan2((R + h) * Math.cos(lam) - R, (R + h) * Math.sin(lam)) / D; w = Math.max(w, Math.abs(el - eps)); }
  check('SIM_087', 'visibility circle: a satellite at the circle edge is at the mask elevation (5 heights and masks)', w < 1e-9, w.toExponential(1) + ' deg'); }

// reference tracks: LEO 500 km, 51.6 deg, one day
const cfg = (out, integ, dur = 'P1D', orbit = { type: 'keplerian', a_m: RE + 500e3, e: 0.001, i_deg: 51.6, raan_deg: 10, argp_deg: 0, ta_deg: 0 }) => ({ parent: { shape: 'earth_default' }, start_epoch: '2026-11-10T06:30:00.000 UTC', duration: dur,
  integrator: integ, output_step_s: out, satellites: { count: 1, mass_kg: 100, names: ['A'], orbits: [orbit] } });
const track = c => { const R = S.run(c).csv.split('\n').filter(l => l && l[0] !== '#').slice(1).map(l => l.split(',')); return { t: Float64Array.from(R.map(q => +q[2])), y: Float64Array.from(R.flatMap(q => q.slice(3, 9).map(Number))) }; };
const tt0 = S.parseEpoch('2026-11-10T06:30:00.000 UTC').tt, DOP = { type: 'dop853', rtol: 1e-10, atol: 1e-6 };
const ref = track(cfg(1, { type: 'dop853', rtol: 1e-12, atol: 1e-8 })), t1 = track(cfg(60, DOP)), t5 = track(cfg(300, DOP));
const P = (tr, sts, dut1 = 0, o) => S.findPasses(tr, tt0, dut1, sts, null, o);
const maxDt = (a, b) => a.length !== b.length ? Infinity : Math.max(0, ...a.map((p, k) => Math.max(Math.abs(p.aos - b[k].aos), Math.abs(p.los - b[k].los))));

// 3. passes from coarse rows against 1 s rows
{ const r = P(ref, [BLR])[0], a = P(t1, [BLR])[0], b = P(t5, [BLR])[0];
  check('SIM_111', 'passes from 60 s and 300 s rows agree with 1 s rows within 0.1 s, none missed (BLR, mask 10 deg, 1 day)', r.length >= 3 && maxDt(r, a) < 0.1 && maxDt(r, b) < 0.1, r.length + ' passes; ' + maxDt(r, a).toExponential(1) + ' s at 60 s rows, ' + maxDt(r, b).toExponential(1) + ' s at 300 s rows');
  // elevation at AOS and LOS is the mask; max elevation is the highest elevation over the pass
  const fr = S.stationFrame(BLR), buf = new Float64Array(6), el = (tr, t) => { interpState(tr, t, buf); const M = earthRotation(tt0 + t, 0).M; return S.elevation([M[0] * buf[0] + M[1] * buf[1] + M[2] * buf[2], M[3] * buf[0] + M[4] * buf[1] + M[5] * buf[2], M[6] * buf[0] + M[7] * buf[1] + M[8] * buf[2]], fr); };
  let em = true, mx = 0, tm = true;
  const straddle = (t, rising) => rising ? el(ref, t - 1e-3) < BLR.mask && el(ref, t + 1e-3) >= BLR.mask : el(ref, t - 1e-3) >= BLR.mask && el(ref, t + 1e-3) < BLR.mask;
  for (const p of r) { if (!p.openStart) em = em && straddle(p.aos, true); if (!p.openEnd) em = em && straddle(p.los, false);
    let best = -9; for (let t = Math.ceil(p.aos); t <= p.los; t++) best = Math.max(best, el(ref, t) / D); mx = Math.max(mx, Math.abs(best - p.maxEl)); tm = tm && p.tMax >= p.aos && p.tMax <= p.los; if (p.maxEl < best - 1e-9) tm = false; }
  check('SIM_111', 'the mask lies between the elevations 1 ms before and 1 ms after every AOS and LOS; max elevation is never below any 1 s sample and within 5e-3 deg of the best of them', em && mx < 5e-3 && tm, 'peak vs 1 s samples ' + mx.toExponential(1) + ' deg'); }

// 4. grazing passes: a mask just under a pass's true peak still finds it; just over, it does not
{ const r = P(ref, [BLR])[0].filter(p => !p.openStart && !p.openEnd)[0], low = (m) => P(t1, [{ ...BLR, mask: m * D }], 0, { dt: 20 })[0].filter(p => Math.abs(p.tMax - r.tMax) < 120);
  const under = low(r.maxEl - 0.002), over = low(r.maxEl + 0.002);
  check('SIM_111', 'grazing pass: found with the mask 0.002 deg under its peak (a few seconds long), not found 0.002 deg over', under.length === 1 && under[0].los - under[0].aos < 20 && !over.length, r.maxEl.toFixed(3) + ' deg peak; ' + (under[0] ? (under[0].los - under[0].aos).toFixed(2) + ' s long' : 'missed')); }

// 5. open passes: a station under the satellite at the start of the run
{ const s0 = [ref.y[0], ref.y[1], ref.y[2]], M = earthRotation(tt0, 0).M, r = [M[0] * s0[0] + M[1] * s0[1] + M[2] * s0[2], M[3] * s0[0] + M[4] * s0[1] + M[5] * s0[2], M[6] * s0[0] + M[7] * s0[1] + M[8] * s0[2]];
  const g = geodetic(r[0], r[1], r[2], RE, S.EARTH.f), here = stn('HERE', g.lat / D, g.lon / D, 0, 10), p = P(ref, [here])[0], st = S.passStats(p, 0, 86400);
  check('SIM_111', 'a pass in progress at the start is open: it starts at 0, is not counted, and its contact time is', p[0].openStart && p[0].aos === 0 && !p[0].openEnd && st.passes === p.length - 1 && Math.abs(st.contactS - p.reduce((a, q) => a + q.los - q.aos, 0)) < 1e-9, p.length + ' passes, first open'); }

// 6. statistics
{ const p = P(ref, [BLR])[0], st = S.passStats(p, 0, 86400), dur = p.map(q => q.los - q.aos), gaps = p.slice(1).map((q, k) => q.aos - p[k].los), complete = p.filter(q => !q.openStart && !q.openEnd);
  const sum = a => a.reduce((x, y) => x + y, 0);
  check('SIM_112', 'statistics equal the sums over the listed passes: count, per day, contact, mean pass, mean and longest gap', st.passes === p.filter(q => !q.openStart).length && Math.abs(st.perDay - st.passes) < 1e-12 && Math.abs(st.contactS - sum(dur)) < 1e-9 &&
    Math.abs(st.meanPassS - sum(complete.map(q => q.los - q.aos)) / complete.length) < 1e-9 && Math.abs(st.meanGapS - sum(gaps) / gaps.length) < 1e-9 && Math.abs(st.maxGapS - Math.max(...gaps)) < 1e-9 && Math.abs(st.maxElDeg - Math.max(...p.map(q => q.maxEl))) < 1e-12,
    st.passes + ' passes, ' + (st.contactS / 60).toFixed(1) + ' min, longest gap ' + (st.maxGapS / 3600).toFixed(2) + ' h');
  const half = S.passStats(p, 0, 43200); check('SIM_112', 'per-day figures scale with the window: a half-day window doubles the per-day rate of the same contact', Math.abs(half.contactPerDayS - 2 * half.contactS) < 1e-9);
  check('SIM_112', 'no passes gives zero counts and no gaps or means (a station at the pole of a 51.6 deg orbit with a 60 deg mask)', (() => { const z = S.passStats(P(ref, [stn('N', 89, 0, 0, 60)])[0], 0, 86400); return z.passes === 0 && z.contactS === 0 && z.meanGapS === null && z.meanPassS === null && z.maxGapS === null && z.maxElDeg === null; })()); }

// 7. network (any station): overlapping passes merge
{ const near = stn('BLR2', 13.5, 78.0, 700, 10), far = stn('DEL', 28.6, 77.2, 220, 10), lists = P(ref, [BLR, near, far]), merged = S.mergePasses(lists), stM = S.passStats(merged, 0, 86400);
  const sumContact = lists.reduce((a, L) => a + S.passStats(L, 0, 86400).contactS, 0), single = S.passStats(lists[0], 0, 86400).contactS;
  const twin = S.mergePasses([lists[0], lists[0]]);
  check('SIM_113', 'network contact is at most the sum of the stations and at least the longest; identical stations merge into one', stM.contactS <= sumContact + 1e-9 && stM.contactS >= single - 1e-9 && twin.length === lists[0].length && Math.abs(S.passStats(twin, 0, 86400).contactS - single) < 1e-9, (stM.contactS / 60).toFixed(1) + ' min vs sum ' + (sumContact / 60).toFixed(1) + ' min');
  let ok = true; for (let k = 1; k < merged.length; k++) if (merged[k].aos <= merged[k - 1].los) ok = false;
  check('SIM_113', 'merged windows do not overlap and cover every station pass', ok && lists.every(L => L.every(p => merged.some(m => m.aos <= p.aos + 1e-9 && m.los >= p.los - 1e-9)))); }

// 8. dut1: 0.5 s of UT1 moves the station by 0.5 s of Earth rotation, i.e. east by 0.5 s * omega in longitude
{ const a = P(ref, [BLR], 0.5)[0], b = P(ref, [{ ...BLR, lon: BLR.lon + 0.5 * S.EARTH.omega }], 0)[0], c = P(ref, [BLR], 0)[0];
  check('SIM_109', 'dut1_s = 0.5 gives the same passes as moving the station 0.5 s of Earth rotation east, within 5 ms, and differs from dut1_s = 0 by more than 20 ms', maxDt(a, b) < 5e-3 && maxDt(a, c) > 0.02, maxDt(a, b).toExponential(1) + ' s; shift ' + maxDt(a, c).toFixed(3) + ' s'); }

// 9. allPasses: per-station and network results together, same numbers as the pieces
{ const res = S.allPasses([ref], tt0, 0, [BLR, stn('DEL', 28.6, 77.2, 220, 10)], { dt: 20 })[0], one = P(ref, [BLR])[0];
  check('SIM_112', 'allPasses returns per-station passes with statistics and a network entry', res.byStation.length === 2 && res.byStation[0].station === 'BLR' && maxDt(res.byStation[0].passes, one) < 1e-9 && res.network.passes.length >= one.length && res.network.stats.contactS >= res.byStation[0].stats.contactS - 1e-9); }

if (fails) { console.log('\n' + fails + ' check(s) failed'); process.exit(1); }
console.log('\nall passed');
