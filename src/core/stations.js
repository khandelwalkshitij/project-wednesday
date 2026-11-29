// Ground stations: position, elevation, passes (AOS to LOS above a minimum elevation) and pass statistics.
// Passes are found on a satellite's output rows the way eclipse events are: Hermite interpolation between rows, then bisection.
// The same code runs in the viewer (from a saved plan.csv) and in the run (for the plan.csv report keys).
import { EARTH, R2D } from './constants.js';
import { earthRotation } from './earth-orientation.js';
import { interpState } from './interp.js';

// ---------------------------------------------------------------- station geometry (SIM_109, SIM_110)
// st: { lat, lon [rad], alt [m above WGS84] }. Returns the station's ITRF position and its local up, east and north unit vectors.
export function stationFrame(st) {
  var a = EARTH.a, e2 = EARTH.f * (2 - EARTH.f), sp = Math.sin(st.lat), cp = Math.cos(st.lat), sl = Math.sin(st.lon), cl = Math.cos(st.lon), N = a / Math.sqrt(1 - e2 * sp * sp);
  return { ecef: [(N + st.alt) * cp * cl, (N + st.alt) * cp * sl, (N * (1 - e2) + st.alt) * sp], up: [cp * cl, cp * sl, sp], east: [-sl, cl, 0], north: [-sp * cl, -sp * sl, cp] };
}

// geometric elevation [rad] of an ITRF position r above the horizontal plane of the station frame fr (no refraction)
export function elevation(r, fr) {
  var dx = r[0] - fr.ecef[0], dy = r[1] - fr.ecef[1], dz = r[2] - fr.ecef[2], d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  return Math.asin(Math.max(-1, Math.min(1, (dx * fr.up[0] + dy * fr.up[1] + dz * fr.up[2]) / d)));
}

// Earth central angle [rad] from a station to the edge of the area where a satellite at height h is at least at elevation eps (spherical Earth, display only)
export function coverageAngle(h, eps, R) {
  R = R || 6371008.8; return Math.acos(Math.min(1, R * Math.cos(eps) / (R + h))) - eps;
}

// GCRF -> ITRF rotation on a regular time grid, shared by every satellite and station of a run
export function makeRotGrid(tt0, dut1, T, ds) {
  var n = Math.ceil(T / ds) + 2, M = new Float64Array(9 * n), k, m, q;
  for (k = 0; k < n; k++) { m = earthRotation(tt0 + k * ds, dut1).M; for (q = 0; q < 9; q++) M[9 * k + q] = m[q]; }
  return { ds: ds, n: n, M: M };
}

// ---------------------------------------------------------------- passes (SIM_111)
var BIS_TOL = 1e-4;       // s: bisection stops when the bracket is this narrow
var GRAZE_MARGIN = 5 * Math.PI / 180;      // a sampled peak this close under the mask is refined: the true peak between samples may reach it

function rotate(M, o, v) { return [M[o] * v[0] + M[o + 1] * v[1] + M[o + 2] * v[2], M[o + 3] * v[0] + M[o + 4] * v[1] + M[o + 5] * v[2], M[o + 6] * v[0] + M[o + 7] * v[1] + M[o + 8] * v[2]]; }

// Passes of one satellite track {t, y} (plan.csv rows, inertial) over every station.
// stations: [{ lat, lon, alt, mask [rad] }]. grid: from makeRotGrid (optional). opts.dt: sampling step, default 20 s.
// Returns one list per station: { aos, los, tMax [s since start], maxEl [deg], openStart, openEnd }.
export function findPasses(track, tt0, dut1, stations, grid, opts) {
  var n = track.t.length, S = stations.length, out = [], fr = stations.map(stationFrame), buf = new Float64Array(6), j;
  for (j = 0; j < S; j++) out.push([]);
  if (n < 2 || !S) return out;
  var ds = (opts && opts.dt) || (grid && grid.ds) || 20, tEnd = track.t[n - 1], t0 = track.t[0], useGrid = !!grid && grid.ds === ds && t0 === 0;
  function elAt(t, j) {            // elevation at any time: interpolated state, exact Earth rotation
    interpState(track, t, buf); var M = earthRotation(tt0 + t, dut1).M; return elevation(rotate(M, 0, buf), fr[j]);
  }
  function bisect(a, b, j, rising) {             // time in [a, b] where elevation crosses the mask; rising: below at a, above at b
    var mask = stations[j].mask;
    while (b - a > BIS_TOL) { var m = (a + b) / 2; if ((elAt(m, j) >= mask) === rising) b = m; else a = m; }
    return (a + b) / 2;
  }
  function peak(a, b, j) {                         // golden-section search for the highest elevation in [a, b]
    var g = 0.6180339887498949, c = b - g * (b - a), d = a + g * (b - a), fc = elAt(c, j), fd = elAt(d, j);
    for (var i = 0; i < 40; i++) { if (fc < fd) { a = c; c = d; fc = fd; d = a + g * (b - a); fd = elAt(d, j); } else { b = d; d = c; fd = fc; c = b - g * (b - a); fc = elAt(c, j); } }
    var t = (a + b) / 2; return { t: t, el: elAt(t, j) };
  }
  // state per station
  var above = new Array(S), e1 = new Float64Array(S), e2 = new Float64Array(S), cur = new Array(S), k, t, tPrev = t0, tPrev2 = t0, rI, e;
  function finish(j, p, los, openEnd) {
    var lo = Math.max(p.aos, p.bt - ds), hi = Math.min(los, p.bt + ds), pk = hi > lo ? peak(lo, hi, j) : { t: p.bt, el: p.be };
    if (p.be > pk.el) pk = { t: p.bt, el: p.be };       // the sampled value can only be lower than the refined one, but keep the larger
    out[j].push({ aos: p.aos, los: los, tMax: pk.t, maxEl: pk.el * R2D, openStart: p.openStart, openEnd: openEnd });
  }
  var K = Math.ceil((tEnd - t0) / ds);
  for (k = 0; k <= K; k++) {
    t = Math.min(t0 + k * ds, tEnd);
    interpState(track, t, buf);
    rI = useGrid && t === k * ds && k < grid.n ? rotate(grid.M, 9 * k, buf) : rotate(earthRotation(tt0 + t, dut1).M, 0, buf);
    for (j = 0; j < S; j++) {
      e = elevation(rI, fr[j]);
      var mask = stations[j].mask, ab = e >= mask;
      if (k === 0) { above[j] = ab; if (ab) cur[j] = { aos: t, openStart: true, bt: t, be: e }; e1[j] = e; e2[j] = e; continue; }
      if (ab && !above[j]) cur[j] = { aos: bisect(tPrev, t, j, true), openStart: false, bt: t, be: e };
      else if (!ab && above[j]) { finish(j, cur[j], bisect(tPrev, t, j, false), false); cur[j] = null; }
      else if (ab && e > cur[j].be) { cur[j].bt = t; cur[j].be = e; }
      else if (!ab && !above[j] && k >= 2 && e1[j] >= e2[j] && e1[j] >= e && e1[j] > mask - GRAZE_MARGIN) {
        var pk = peak(tPrev2, t, j);           // sampled peak just under the mask: the true peak between samples may be above it
        if (pk.el >= mask) { finish(j, { aos: bisect(tPrev2, pk.t, j, true), openStart: false, bt: pk.t, be: pk.el }, bisect(pk.t, t, j, false), false); }
      }
      above[j] = ab; e2[j] = e1[j]; e1[j] = e;
    }
    tPrev2 = tPrev; tPrev = t;
  }
  for (j = 0; j < S; j++) if (cur[j]) finish(j, cur[j], tEnd, true);
  return out;
}

// ---------------------------------------------------------------- statistics (SIM_112, SIM_113)
// Merge pass lists from several stations: overlapping passes become one window.
export function mergePasses(lists) {
  var all = [], out = [], cur = null, i;
  lists.forEach(function (L) { L.forEach(function (p) { all.push(p); }); });
  all.sort(function (a, b) { return a.aos - b.aos; });
  for (i = 0; i < all.length; i++) {
    var p = all[i];
    if (cur && p.aos <= cur.los) {
      if (p.los > cur.los) { cur.los = p.los; cur.openEnd = p.openEnd; }
      if (p.maxEl > cur.maxEl) { cur.maxEl = p.maxEl; cur.tMax = p.tMax; }
    } else { cur = { aos: p.aos, los: p.los, tMax: p.tMax, maxEl: p.maxEl, openStart: p.openStart, openEnd: p.openEnd }; out.push(cur); }
  }
  return out;
}

// Statistics of a pass list over the window [t0, t1] (the satellite's track).
// A pass counts if its AOS is inside the window; contact time is clipped to it; gaps are between consecutive passes only.
export function passStats(passes, t0, t1) {
  var win = t1 - t0, days = win / 86400, counted = 0, contact = 0, complete = 0, completeDur = 0, gaps = 0, gapSum = 0, gapMax = 0, best = null, i;
  for (i = 0; i < passes.length; i++) {
    var p = passes[i], d = p.los - p.aos;
    if (!p.openStart) counted++;
    contact += d;
    if (!p.openStart && !p.openEnd) { complete++; completeDur += d; }
    if (best === null || p.maxEl > best) best = p.maxEl;
    if (i > 0) { var g = p.aos - passes[i - 1].los; gaps++; gapSum += g; if (g > gapMax) gapMax = g; }
  }
  return { passes: counted, perDay: days > 0 ? counted / days : null, contactS: contact, contactPerDayS: days > 0 ? contact / days : null,
    meanPassS: complete ? completeDur / complete : null, meanGapS: gaps ? gapSum / gaps : null, maxGapS: gaps ? gapMax : null, maxElDeg: best, windowS: win };
}

// Everything for a run: tracks [{t, y}] (inertial rows), stations [{name, lat, lon, alt, mask}]. Returns per track:
// { byStation: [{ station, passes, stats }], network: { passes, stats } }
export function allPasses(tracks, tt0, dut1, stations, opts) {
  var T = 0; tracks.forEach(function (s) { if (s.t.length && s.t[s.t.length - 1] > T) T = s.t[s.t.length - 1]; });
  var ds = (opts && opts.dt) || 20, grid = stations.length && T > 0 ? makeRotGrid(tt0, dut1, T, ds) : null;
  return tracks.map(function (s) {
    var n = s.t.length, t0 = n ? s.t[0] : 0, t1 = n ? s.t[n - 1] : 0, per = findPasses(s, tt0, dut1, stations, grid, opts);
    var merged = mergePasses(per);
    return { byStation: stations.map(function (st, j) { return { station: st.name, passes: per[j], stats: passStats(per[j], t0, t1) }; }), network: { passes: merged, stats: passStats(merged, t0, t1) } };
  });
}
