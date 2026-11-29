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
const ref = track(cfg(1, { type: 'dop853', rtol: 1e-12, atol: 1e-8 })), t1 = track(cfg(60, DOP)), t2 = track(cfg(120, DOP)), t5 = track(cfg(300, DOP));
const P = (tr, sts, dut1 = 0, o) => S.findPasses(tr, tt0, dut1, sts, null, o);
const maxDt = (a, b) => a.length !== b.length ? Infinity : Math.max(0, ...a.map((p, k) => Math.max(Math.abs(p.aos - b[k].aos), Math.abs(p.los - b[k].los))));

// 3. passes from coarse rows against 1 s rows
{ const r = P(ref, [BLR])[0], a = P(t1, [BLR])[0], a2 = P(t2, [BLR])[0], b = P(t5, [BLR])[0];
  check('SIM_111', 'passes from 60 s and 120 s rows agree with 1 s rows within 0.01 s, from 300 s rows within 1 s, none missed (BLR, mask 10 deg, 1 day)', r.length >= 3 && maxDt(r, a) < 0.01 && maxDt(r, a2) < 0.01 && maxDt(r, b) < 1,
    r.length + ' passes; ' + [a, a2, b].map((x, k) => maxDt(r, x).toExponential(1) + ' s at ' + [60, 120, 300][k] + ' s rows').join(', '));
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

// 10. config: ground_stations validation (SIM_108)
const errOf = c => { try { S.normalizeConfig(c); return ''; } catch (e) { return e.message; } };
const gcfg = (gs, over = {}) => ({ ...cfg(60, DOP, 'P2D'), ground_stations: gs, ...over });
{ const ok = { name: 'BLR', lat_deg: 12.97, lon_deg: 77.59 }, c = S.normalizeConfig(gcfg([ok, { name: 'X', lat_deg: -90, lon_deg: 359.9, alt_m: -300, min_elevation_deg: 0 }]));
  check('SIM_108', 'a station takes alt_m 0 and a 10 deg mask by default; names are kept, angles become radians', c.stations.length === 2 && c.stations[0].alt === 0 && Math.abs(c.stations[0].mask - 10 * D) < 1e-15 && c.stations[0].name === 'BLR' && Math.abs(c.stations[0].lat - 12.97 * D) < 1e-15 && c.stations[1].mask === 0);
  const e1 = errOf(gcfg([ok, { ...ok, name: 'B', lat_deg: 91 }])), e2 = errOf(gcfg([{ ...ok, bogus: 1 }])), e3 = errOf(gcfg([ok, { ...ok }])), e4 = errOf(gcfg([{ name: 'a,b', lat_deg: 0, lon_deg: 0 }])), e5 = errOf(gcfg([{ name: 'N', lon_deg: 0 }])),
    e6 = errOf(gcfg([{ ...ok, min_elevation_deg: 90 }])), e7 = errOf(gcfg([{ ...ok, min_elevation_deg: -1 }])), e8 = errOf(gcfg([{ ...ok, alt_m: 'high' }])), e9 = errOf(gcfg('BLR')), e10 = errOf(gcfg(Array.from({ length: 51 }, (_, k) => ({ name: 'S' + k, lat_deg: 0, lon_deg: k }))));
  check('SIM_108', 'every bad field is reported by its path', /ground_stations\[1\]\.lat_deg: must be at most 90/.test(e1) && /ground_stations\[0\]\.bogus: unknown field/.test(e2) && /ground_stations\[1\]\.name: duplicate name "BLR"/.test(e3) && /ground_stations\[0\]\.name: must be non-empty text/.test(e4) &&
    /ground_stations\[0\]\.lat_deg: must be a number/.test(e5) && /ground_stations\[0\]\.min_elevation_deg: must be less than 90/.test(e6) && /ground_stations\[0\]\.min_elevation_deg: must be at least 0/.test(e7) && /ground_stations\[0\]\.alt_m: must be a number/.test(e8) && /ground_stations: must be a list/.test(e9) && /at most 50 stations/.test(e10),
    [e1, e2, e5].map(e => e.split('\n')[0]).join(' | '));
  const sph = gcfg([ok]); sph.parent = { shape: 'sphere_uniform', radius_m: 6371000, density_kg_m3: 5514, rotation: { spin_period_s: 86164, pole_ra_deg: 0, pole_dec_deg: 90, prime_meridian_deg: 0 } };
  check('SIM_108', 'a sphere_uniform parent is rejected', /ground_stations: only available for parent\.shape "earth_default"/.test(errOf(sph)));
  const w1 = S.normalizeConfig(gcfg([ok], { output_step_s: 600 })).warnings, w2 = S.normalizeConfig({ ...gcfg([ok]), duration: 'PT6H' }).warnings, w3 = S.normalizeConfig(gcfg([ok])).warnings;
  check('SIM_110', 'warns when output_step_s is above 300 s, and when the run is under a day; neither for 60 s rows over 2 days', w1.some(w => /pass times.*300 s/.test(w)) && w2.some(w => /per day and are noisy/.test(w)) && !w3.length, w1.concat(w2).map(w => w.slice(0, 50)).join(' | ')); }

// 11. the run: report keys, plan.csv round trip, both integrators
{ const gs = [{ name: 'BLR', lat_deg: 12.97, lon_deg: 77.59, alt_m: 920 }, { name: 'DEL', lat_deg: 28.6, lon_deg: 77.2, alt_m: 220, min_elevation_deg: 5 }];
  const c = { ...cfg(60, DOP, 'P2D'), ground_stations: gs }, r = S.run(c), plan = S.parsePlanCsv(r.csv), viewer = S.allPasses(plan.sats, plan.tt0, plan.dut1, plan.stations)[0];
  const rep = r.csv.split('\n').find(l => l.startsWith('# report:')), g = r.csv.split('\n').filter(l => l.startsWith('# gs_report:')), n = r.passes[0].network.stats;
  const val = (line, k) => { const m = new RegExp('; ' + k + '=([^;]+)').exec(line); return m ? m[1] : null; };
  check('SIM_114', 'plan.csv carries network keys on the report line and one gs_report line per station', ['gs_passes', 'gs_passes_per_day', 'gs_contact_s_per_day', 'gs_mean_gap_s', 'gs_max_gap_s'].every(k => val(rep, k) !== null) && g.length === 2 && /station=BLR/.test(g[0]) && /station=DEL/.test(g[1]) && plan.meta.gsReports.length === 2,
    rep.slice(rep.indexOf('gs_passes')).slice(0, 110));
  check('SIM_114', 'the header values equal what the viewer finds from the saved rows (to the header\'s rounding)', +val(rep, 'gs_passes') === viewer.network.stats.passes && Math.abs(+val(rep, 'gs_contact_s_per_day') - viewer.network.stats.contactPerDayS) < 0.01 &&
    Math.abs(+val(g[0], 'passes_per_day') - viewer.byStation[0].stats.perDay) < 1e-4 && Math.abs(+val(g[0], 'max_elev_deg') - viewer.byStation[0].stats.maxElDeg) < 1e-3 && maxDt(r.passes[0].byStation[0].passes, viewer.byStation[0].passes) < 1e-3,
    'network ' + n.passes + ' passes, ' + n.contactPerDayS.toFixed(0) + ' s/day');
  const rk = S.run({ ...cfg(60, { type: 'rk4', time_step_s: 10 }, 'P2D'), ground_stations: gs }).passes[0].byStation[0].passes;
  check('SIM_111', 'RK4 and DOP853 runs give the same passes within 0.05 s (the rows are collected on both paths)', maxDt(rk, r.passes[0].byStation[0].passes) < 0.05, maxDt(rk, r.passes[0].byStation[0].passes).toExponential(1) + ' s');
  const none = S.run(cfg(60, DOP, 'PT3H')); check('SIM_114', 'a run without ground_stations has no gs keys and no pass data', !/gs_/.test(none.csv) && none.passes === null);
  const re = S.run({ ...cfg(60, DOP, 'P1D'), ground_stations: gs, force_model: { drag: true }, satellites: { count: 1, mass_kg: 5, cd: 2.2, area_m2: 4, names: ['A'], orbits: [{ type: 'keplerian', a_m: RE + 190e3, e: 0, i_deg: 51.6, raan_deg: 10, argp_deg: 0, ta_deg: 0 }] } });
  check('SIM_111', 'a satellite that re-enters mid-run is handled: its window ends at re-entry and passes up to then are found', !!re.report[0].impact && re.passes[0].byStation[0].stats.windowS < 86400 && re.passes[0].byStation[0].stats.windowS > 0, 'window ' + (re.passes[0].byStation[0].stats.windowS / 3600).toFixed(2) + ' h'); }

if (fails) { console.log('\n' + fails + ' check(s) failed'); process.exit(1); }
console.log('\nall passed');
