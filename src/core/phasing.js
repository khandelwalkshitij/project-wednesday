// Phasing a launch batch into slots (SIM_117 to SIM_128).
//
// A batch of satellites shares one orbit plane. Each one changes its altitude briefly with a tangential burn, drifts along the
// orbit relative to the others (lower is faster), and burns back. The planner:
//   1. builds a virtual reference satellite on the batch's mean orbit and propagates it with the run's own force model;
//   2. places the slots relative to it, rotates the ring and assigns satellites to slots at the lowest total delta-v;
//   3. makes an analytic first guess per satellite: drift rate = -(3/2) n delta-a / a, total delta-v = v delta-a / a,
//      so delta-v times drift time = (2/3) a delta-theta, over a whole number of drift orbits;
//   4. refines each satellite's burns in the full force model by shooting: an entry burn, an exit burn and a small trim burn
//      half an orbit later, so that phase, drift and the once-per-orbit swing against the slot are zero (see step 4 for why).
// A slot is a virtual copy of the reference on the same mean orbit: the reference shifted in time by the slot offset and turned
// about the pole to share its node. Slot error is the satellite's in-plane angle from that copy times the copy's radius, the worst
// over the orbit after the last burn. (A rigidly rotated reference position cannot be used: with J2 two satellites on one slightly
// eccentric orbit swing by kilometres a revolution relative to each other.)
// Steps 3 and 4 are the drift-orbit method. RAAN spreading, electric burns or differential drag (SIM_129 to SIM_131) would be
// other methods in their place, reusing the reference, the slots and the budget.
import { ConfigError, R2D, TWO_PI } from './constants.js';
import { kepToState, stateToKep } from './elements.js';
import { interpState } from './interp.js';
import { fitLine } from './ltan.js';
import { makeParent } from './parent.js';

export var G0 = 9.80665;          // standard gravity [m/s^2], for the rocket equation

// propellant [kg] for a delta-v [m/s] from wet mass m [kg] and specific impulse isp [s] (SIM_120)
export function propellantMass(m, dv, isp) { return -m * Math.expm1(-dv / (G0 * isp)); }

// ---------------------------------------------------------------- geometry
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function unit(a) { var n = Math.hypot(a[0], a[1], a[2]); return [a[0] / n, a[1] / n, a[2] / n]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function wrapPi(x) { return Math.atan2(Math.sin(x), Math.cos(x)); }
// in-plane angle [rad] of position p ahead of the position of state s, in the orbit plane of s
export function inPlaneAngle(s, p) {
  var r = [s[0], s[1], s[2]], ru = unit(r), hu = unit(cross(r, [s[3], s[4], s[5]])), tu = cross(hu, ru);
  return Math.atan2(dot(p, tu), dot(p, ru));
}
// phase change [rad] a satellite must make, by strategy: lower (moves ahead, [0, 2pi)), raise (falls back, (-2pi, 0]), either ((-pi, pi])
export function phaseChange(x, strategy) {
  x = wrapPi(x); if (Math.abs(x) < 1e-12) return 0;      // a satellite at its slot needs no change, not a full turn
  if (strategy === 'lower') return x < 0 ? x + TWO_PI : x;
  if (strategy === 'raise') return x > 0 ? x - TWO_PI : x;
  return x;
}

// ---------------------------------------------------------------- slots and assignment (SIM_118)
// theta: each satellite's angle ahead of the reference [rad]; offs: slot offsets [rad]; first: fixed ring rotation [rad] or null.
// Returns { phi, slotOf, dth } with phi the angle of slot 0 ahead of the reference. The total is piecewise linear in the ring
// rotation with its minimum where some satellite needs no phase change, so only those rotations are tried. Assignments tried:
// the listed order; for min_total_dv with "either", every cyclic shift of the satellites sorted along the orbit (with the circular
// distance as cost, an optimal matching on a circle never crosses); with "lower" or "raise", for each rotation, the matching that
// leaves the fewest satellites going more than a full turn the long way, which fixes the total (greedy on the sorted angles).
function mod2pi(x) { x = x % TWO_PI; return x < 0 ? x + TWO_PI : x; }
function oneWayMap(theta, offs, phi, strategy) {
  var N = theta.length, sat = [], slot = [], m = new Array(N), used = new Array(N), i, j = 0;
  for (i = 0; i < N; i++) { sat.push(i); slot.push(i); }
  var a = theta.map(function (t) { return mod2pi(t); }), b = offs.map(function (o) { return mod2pi(phi + o); });
  if (strategy === 'raise') { a = a.map(function (v) { return -v; }); b = b.map(function (v) { return -v; }); }      // mirror: falling back becomes moving ahead
  sat.sort(function (p, q) { return a[p] - a[q]; }); slot.sort(function (p, q) { return b[p] - b[q]; });
  var k = 0;      // each slot, in order, takes the lowest waiting satellite at or behind it
  for (j = 0; j < N; j++) if (k < N && a[sat[k]] <= b[slot[j]] + 1e-12) { m[sat[k]] = slot[j]; used[j] = true; k++; }
  for (j = 0; j < N; j++) if (!used[j]) { m[sat[k]] = slot[j]; k++; }
  return m;
}
export function arrangeSlots(theta, offs, strategy, assignment, first) {
  var N = theta.length, cands = [], j, s, q;
  var fixed = first !== null && first !== undefined;
  var phisFor = function (m) { return fixed ? [first] : theta.map(function (th, i) { return th - offs[m[i]]; }); };
  var ident = theta.map(function (_, i) { return i; });
  phisFor(ident).forEach(function (phi) { cands.push([ident, phi]); });
  if (assignment !== 'in_order' && N > 1) {
    if (strategy === 'either') {
      var bySat = ident.slice().sort(function (a, b) { return mod2pi(theta[a]) - mod2pi(theta[b]); });
      var bySlot = offs.map(function (_, i) { return i; }).sort(function (a, b) { return offs[a] - offs[b]; });
      for (s = 0; s < N; s++) { var m = new Array(N); for (j = 0; j < N; j++) m[bySat[j]] = bySlot[(j + s) % N]; phisFor(m).forEach(function (phi) { cands.push([m, phi]); }); }
    } else {
      var phis = fixed ? [first] : []; if (!fixed) for (q = 0; q < N; q++) for (j = 0; j < N; j++) phis.push(theta[q] - offs[j]);
      phis.forEach(function (phi) { cands.push([oneWayMap(theta, offs, phi, strategy), phi]); });
    }
  }
  var best = null;
  cands.forEach(function (cd) {
    var m = cd[0], phi = cd[1], tot = 0, mx = 0, d = [], i;
    for (i = 0; i < N; i++) { var x = phaseChange(phi + offs[m[i]] - theta[i], strategy); d.push(x); tot += Math.abs(x); mx = Math.max(mx, Math.abs(x)); }
    var ph = mod2pi(phi);
    if (!best || tot < best.tot - 1e-12 || (Math.abs(tot - best.tot) <= 1e-12 && (mx < best.mx - 1e-12 || (Math.abs(mx - best.mx) <= 1e-12 && ph < best.phi - 1e-12))))
      best = { tot: tot, mx: mx, phi: ph, slotOf: m.slice(), dth: d };
  });
  return best;
}

// ---------------------------------------------------------------- analytic first guess (SIM_121)
// dth: phase change [rad]; a: orbit radius [m]; n: mean motion [rad/s]; t1: entry burn time; tMax: latest exit time [s].
// The drift lasts a whole number k of the satellite's revolutions, so the exit burn is where the entry burn was: n t = 2 pi k - dth.
export function driftGuess(dth, a, n, t1, tMax) {
  var k = Math.floor((n * (tMax - t1) + dth) / TWO_PI), td = (TWO_PI * k - dth) / n;
  if (k < 1 || td <= 0) return null;
  var da = -(2 / 3) * a * dth / (n * td), dv1 = n * da / 2;        // dn = dth / td = -(3/2) n da / a; dv = (v / 2a) da with v = n a
  return { k: k, td: td, t1: t1, t2: t1 + td, da: da, dv1: dv1, dv2: -dv1, dvTotal: 2 * Math.abs(dv1) };
}

// ---------------------------------------------------------------- small linear algebra
function solve(A, b) {           // Gaussian elimination with partial pivoting; A is n x n (array of rows)
  var n = b.length, M = A.map(function (r, i) { return r.concat([b[i]]); }), i, j, k;
  for (i = 0; i < n; i++) {
    var p = i; for (j = i + 1; j < n; j++) if (Math.abs(M[j][i]) > Math.abs(M[p][i])) p = j;
    var t = M[i]; M[i] = M[p]; M[p] = t; if (!M[i][i]) return null;
    for (j = i + 1; j < n; j++) { var f = M[j][i] / M[i][i]; for (k = i; k <= n; k++) M[j][k] -= f * M[i][k]; }
  }
  var x = new Array(n); for (i = n - 1; i >= 0; i--) { var s = M[i][n]; for (k = i + 1; k < n; k++) s -= M[i][k] * x[k]; x[i] = s / M[i][i]; }
  return x;
}
// least-squares fit of y(t) = c0 + c1 (t - t0) / T + A cos(w (t - t0)) + B sin(w (t - t0)); returns [c0, c1, A, B]
export function fitPhase(ts, ys, t0, T, w) {
  var N = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], r = [0, 0, 0, 0], i, j, k;
  for (i = 0; i < ts.length; i++) {
    var u = ts[i] - t0, f = [1, u / T, Math.cos(w * u), Math.sin(w * u)];
    for (j = 0; j < 4; j++) { r[j] += f[j] * ys[i]; for (k = 0; k < 4; k++) N[j][k] += f[j] * f[k]; }
  }
  return solve(N, r);
}

// ---------------------------------------------------------------- the planner
// c: normalized config (c.phasing set); simulateFn: the propagator's simulate (passed in, to avoid an import cycle).
// Generator: yields progress in [0, 1). Sets c.burns for the phased satellites and returns the plan object.
export function* planPhasing(c, simulateFn) {
  var cfg = c.phasing, P = makeParent(c.parent), mu = P.mu, idx = cfg.sats, N = idx.length, warnings = [], E = [];
  var lean = function (sats, burns, tEnd, step) {
    var cc = Object.assign({}, c, { sats: sats, burns: burns, duration: tEnd, outStep: step, stations: [], phasing: null });
    cc.nOut = Math.floor(tEnd / step + 1e-9) + 1; cc.nSteps = c.integrator === 'rk4' ? Math.ceil(tEnd / c.dt - 1e-9) : 0;
    var g = simulateFn(null, { cfg: cc }), q; do { q = g.next(); } while (!q.done); return q.value;
  };

  // 1. the reference: mean osculating elements of the batch at the start (vector means for the angles)
  var els = idx.map(function (i) { return stateToKep(mu, c.sats[i].state); }), sa = 0, si = 0, sO = [0, 0], sE = [0, 0], sU = [0, 0], sm = 0, scd = 0, sar = 0, nar = 0;
  els.forEach(function (el, q) {
    var s = c.sats[idx[q]], u = el.argp + el.ta; sa += el.a; si += el.i; sO[0] += Math.cos(el.raan); sO[1] += Math.sin(el.raan);
    sE[0] += el.e * Math.cos(el.argp); sE[1] += el.e * Math.sin(el.argp); sU[0] += Math.cos(u); sU[1] += Math.sin(u);
    sm += s.mass; scd += s.cd; if (s.area !== null && s.area !== undefined) { sar += s.area; nar++; }
  });
  var aR = sa / N, eR = Math.hypot(sE[0], sE[1]) / N, wR = Math.atan2(sE[1], sE[0]), uR = Math.atan2(sU[1], sU[0]);
  if (!(aR > 0 && eR < 1)) throw new ConfigError(['phasing.satellites: the batch is not on a closed orbit']);
  var ref = { name: 'reference', mass: sm / N, cd: scd / N, area: nar ? sar / nar : null, cr: c.sats[idx[0]].cr,
    state: kepToState(mu, aR, eR, si / N, Math.atan2(sO[1], sO[0]), wR, uR - wR) };
  var nK = Math.sqrt(mu / (aR * aR * aR)), TK = TWO_PI / nK;
  var hRef = Math.min(60, TK / 200);
  els.forEach(function (el, q) {
    var hs = unit(cross(c.sats[idx[q]].state.slice(0, 3), c.sats[idx[q]].state.slice(3, 6))), hr = unit(cross(ref.state.slice(0, 3), ref.state.slice(3, 6)));
    var off = Math.acos(Math.max(-1, Math.min(1, dot(hs, hr)))) * R2D;
    if (off > 0.5) warnings.push('"' + c.sats[idx[q]].name + '" is ' + off.toFixed(2) + ' deg out of the batch\'s mean orbit plane. Phasing moves satellites within the plane; its slot error includes the offset.');
  });

  // 2. horizon: the campaign length (max_days, or the shortest one inside the delta-v cap), then the reference over it
  var t1 = TK / 4, theta = idx.map(function (i) { return inPlaneAngle(ref.state, c.sats[i].state); });
  var offs = cfg.slots.type === 'even' ? idx.map(function (_, k) { return TWO_PI * k / N; }) : cfg.slots.offsets.slice();
  var ar = arrangeSlots(theta, offs, cfg.strategy, cfg.assignment, cfg.slots.first), dthMax = Math.max.apply(null, ar.dth.map(Math.abs));
  var tCamp;
  if (cfg.maxDays !== null) tCamp = cfg.maxDays * 86400;
  else { tCamp = t1 + (2 / 3) * aR * dthMax / cfg.dvCap + 2 * TK; }     // cap alone: the drift time that keeps the largest change inside the cap, plus room
  var tRef = Math.max(c.duration, tCamp, cfg.trade ? cfg.trade[cfg.trade.length - 1] * 86400 : 0) + 4 * TK;     // the trade lengths may run past the end of the run
  yield 0.01;
  var refRun = lean([ref], [[]], tRef, hRef), refTr = refRun.tracks[0];
  if (refRun.impacts.length) throw new ConfigError(['phasing: the batch\'s mean orbit re-enters or hits the surface before the end of the campaign']);
  var uu = [], oo = [], tt = [], k, buf = new Float64Array(6), prevU = null, prevO = null;
  for (k = 0; k < refTr.t.length; k++) {
    var el = stateToKep(mu, refTr.y.subarray(6 * k, 6 * k + 6)), u = el.argp + el.ta, o = el.raan;
    if (prevU !== null) { u = prevU + wrapPi(u - prevU); o = prevO + wrapPi(o - prevO); }
    uu.push(u); oo.push(o); tt.push(refTr.t[k]); prevU = u; prevO = o;
  }
  var nBar = fitLine(tt, uu)[0], dOmega = fitLine(tt, oo)[0], T = TWO_PI / nBar;
  // a satellite in slot k sits on the reference's orbit, offset ahead by ang (rad): the reference tau = ang / nBar later, turned back to the same node
  function slotState(ang, t, out) {
    var tau = wrapPi(ang) / nBar, cz = Math.cos(-dOmega * tau), sz = Math.sin(-dOmega * tau);
    interpState(refTr, t + tau, buf);
    out[0] = cz * buf[0] - sz * buf[1]; out[1] = sz * buf[0] + cz * buf[1]; out[2] = buf[2];
    out[3] = cz * buf[3] - sz * buf[4]; out[4] = sz * buf[3] + cz * buf[4]; out[5] = buf[5];
    return out;
  }
  var cs = new Float64Array(6);
  function slotErr(ang, t, p) { slotState(ang, t, cs); return inPlaneAngle(cs, p) * Math.hypot(cs[0], cs[1], cs[2]); }

  // with a cap alone, recompute the campaign with the measured mean motion
  if (cfg.maxDays === null) tCamp = t1 + (2 / 3) * aR * dthMax / cfg.dvCap + 2 * T;

  // 3. feasibility and first guesses (SIM_121, SIM_127)
  var floorAlt = P.shape === 'earth_default' ? 150e3 : 0.02 * P.radius;
  function guessAll(tEnd) {
    return idx.map(function (i, q) {
      var dth = ar.dth[q], g = Math.abs(dth) < 1e-12 ? { k: 1, td: T, t1: t1, t2: t1 + T, da: 0, dv1: 0, dv2: 0, dvTotal: 0 } : driftGuess(dth, aR, nBar, t1, tEnd - 3 * T / 4);
      return g;
    });
  }
  var guesses = guessAll(tCamp);
  guesses.forEach(function (g, q) {
    var nm = c.sats[idx[q]].name, dth = ar.dth[q];
    if (!g) {
      var need = (t1 + 3 * T / 4 + (TWO_PI - dth) / nBar) / 86400;
      E.push((cfg.maxDays !== null ? 'phasing.max_days' : 'phasing.dv_cap_m_s') + ': "' + nm + '" needs at least one drift orbit: give max_days of at least ' + need.toFixed(2)); return;
    }
    if (cfg.dvCap !== null && cfg.maxDays !== null && g.dvTotal > cfg.dvCap) {
      var tNeed = (t1 + 3 * T / 4 + (2 / 3) * aR * Math.abs(dth) / cfg.dvCap + T) / 86400;
      E.push('phasing.dv_cap_m_s: "' + nm + '" needs about ' + g.dvTotal.toFixed(2) + ' m/s to reach its slot within max_days = ' + cfg.maxDays + '. Raise dv_cap_m_s to at least ' + (Math.ceil(g.dvTotal * 100) / 100).toFixed(2) + ', or max_days to at least ' + tNeed.toFixed(2));
    }
    var rp = aR * (1 - eR) + Math.min(0, 2 * g.da);          // a tangential burn moves the opposite side of the orbit by 2 delta-a
    if (rp - P.radius < floorAlt) {
      var daMax = Math.max(1, (aR * (1 - eR) - P.radius - floorAlt) / 2), tMin = (t1 + 3 * T / 4 + (2 / 3) * aR * Math.abs(dth) / (nBar * daMax)) / 86400;
      E.push('phasing.max_days: the drift orbit of "' + nm + '" would dip to ' + ((rp - P.radius) / 1000).toFixed(0) + ' km, below the ' + (floorAlt / 1000).toFixed(0) + ' km floor. Give max_days of at least ' + tMin.toFixed(2) + (cfg.strategy !== 'raise' ? ', or use strategy "raise"' : ''));
    }
  });
  if (!E.length) {
    var tEndAll = Math.max.apply(null, guesses.map(function (g) { return g.t2; })) + T / 2 + T;
    if (c.duration < tEndAll - 1) E.push('duration: the phasing campaign ends after ' + ((tEndAll - T) / 86400).toFixed(2) + ' days; give a duration of at least ' + Math.ceil(tEndAll / 3600) + ' hours (the campaign plus one orbit) so the slot errors can be measured');
  }
  if (E.length) throw new ConfigError(E);

  // 4. refinement in the full force model (SIM_122)
  // Burns: entry at t1 (fixed), exit at t2, trim half an orbit after the exit. Unknowns: entry delta-v, exit time, exit delta-v
  // (along-track and radial) and trim delta-v; residuals: phase, drift, and the 1/rev swing (cos, sin) against the slot.
  // Why a trim: a tangential burn changes the semi-major axis and the eccentricity vector together, so with two burns any drift left
  // by drag or J2 (the exit burn differs from the entry burn by s) leaves a 1/rev swing of 4 s / n. Two tangential burns half an orbit
  // apart change the semi-major axis with no net eccentricity. Moving the exit turns its eccentricity change; when the entry burn is
  // small that does little, and the radial part (no change in semi-major axis) takes over. Five unknowns for four residuals: each
  // Newton step is the weighted minimum-norm one, so time is spent before delta-v and along-track before radial.
  var hOut = Math.min(60, T / 120), tol = cfg.tol, work = 0, totalWork = N * (cfg.trade ? 1 + cfg.trade.length : 1);
  function burnsOf(x) {         // x = [t1, dv1, t2, dv2, dr2, dv3]
    if (!x[1] && !x[3] && !x[4] && !x[5]) return [];
    return [{ t: x[0], dv: [0, x[1], 0], frame: 'lvlh' }, { t: x[2], dv: [x[4], x[3], 0], frame: 'lvlh' }, { t: x[2] + T / 2, dv: [0, x[5], 0], frame: 'lvlh' }];
  }
  function lastBurn(x) { return x[2] + T / 2; }
  function dvSum(x) { return Math.abs(x[1]) + Math.hypot(x[3], x[4]) + Math.abs(x[5]); }
  // fit of the slot error over the two orbits after the last burn: [phase, drift per orbit, cos, sin] about a fixed basis time tb
  function evaluate(q, x, tb) {
    var sat = c.sats[idx[q]], ang = ar.phi + offs[ar.slotOf[q]], tL = lastBurn(x), r = lean([sat], [burnsOf(x)], tL + 2 * T + 3 * hOut, hOut);
    var tr = r.tracks[0], ts = [], ys = [], worst = 0, p = [0, 0, 0];
    if (r.impacts.length) return { F: [Infinity, Infinity, Infinity, Infinity], worst: Infinity, impact: true };
    for (var j = 0; j < tr.t.length; j++) {
      var t = tr.t[j]; if (t <= tL + 1e-6) continue;
      p[0] = tr.y[6 * j]; p[1] = tr.y[6 * j + 1]; p[2] = tr.y[6 * j + 2];
      var d = slotErr(ang, t, p); ts.push(t); ys.push(d); if (t <= tL + T + 1e-6) worst = Math.max(worst, Math.abs(d));
    }
    return { F: fitPhase(ts, ys, tb, T, nBar), worst: worst };
  }
  function norm(F) { return Math.hypot(F[0], F[1], F[2], F[3]); }
  // unknowns (indices into x), finite-difference steps, and step weights (one unit of each costs the same: 1 mm/s along-track,
  // 300 s of exit time, 0.25 mm/s radial)
  var U = [1, 2, 3, 4, 5], H = [1e-3, 30, 1e-3, 1e-3, 1e-3], W = [1, 10, 1, 0.25, 1];
  function refine(q, g) {
    var x = [g.t1, g.dv1, g.t2, g.dv2, 0, 0], tb = lastBurn(x), ev = evaluate(q, x, tb), best = { x: x.slice(), ev: ev }, it, j, i2, k2;
    if (ev.impact) return { x: x, worst: Infinity, F: ev.F, iterations: 0, converged: false, impact: true };
    var J = U.map(function () { return [0, 0, 0, 0, 0]; }).slice(0, 4);     // 4 x 5 Jacobian in scaled unknowns z = x[U] / H
    function jac() { for (j = 0; j < 5; j++) { var xp = x.slice(); xp[U[j]] += H[j]; var Fp = evaluate(q, xp, tb).F; for (i2 = 0; i2 < 4; i2++) J[i2][j] = Fp[i2] - ev.F[i2]; } }
    function step(F) {          // weighted minimum-norm solution of J dz = -F: dz = W2 J' (J W2 J')^-1 (-F)
      var M = [0, 1, 2, 3].map(function (a) { return [0, 1, 2, 3].map(function (b) { var v = 0; for (k2 = 0; k2 < 5; k2++) v += J[a][k2] * W[k2] * W[k2] * J[b][k2]; return v; }); });
      var y = solve(M, F.map(function (f) { return -f; })); if (!y) return null;
      return [0, 1, 2, 3, 4].map(function (k3) { var v = 0; for (var a = 0; a < 4; a++) v += J[a][k3] * y[a]; return W[k3] * W[k3] * v; });
    }
    function done(e) { return Math.abs(e.F[0]) < 0.05 * tol && Math.abs(e.F[1]) < 0.01 * tol && Math.hypot(e.F[2], e.F[3]) < 0.1 * tol && e.worst < 0.5 * tol; }
    var needJ = true;
    for (it = 1; it <= 12 && !done(ev); it++) {
      var justJ = needJ; if (needJ) { jac(); needJ = false; }
      var dz = step(ev.F); if (!dz) break;
      var lim = [Math.max(0.5 * Math.abs(x[1]), 0.5), T / 4, Math.max(0.5 * Math.abs(x[3]), 0.5), 0.5, 0.5], sc = 1;
      for (j = 0; j < 5; j++) sc = Math.min(sc, lim[j] / Math.max(1e-30, Math.abs(dz[j] * H[j])));
      var xn, en, tries = 0;
      do {
        xn = x.slice(); for (j = 0; j < 5; j++) xn[U[j]] += sc * dz[j] * H[j]; xn[2] = Math.max(xn[0] + T / 2, xn[2]);
        en = evaluate(q, xn, tb); sc /= 2; tries++;
      } while ((en.impact || norm(en.F) > norm(ev.F)) && tries < 4);
      if (en.impact || norm(en.F) > norm(ev.F)) {          // no descent along the step: rebuild the Jacobian once, else stop
        if (justJ) break;
        needJ = true; continue;
      }
      var dzr = U.map(function (m, k3) { return (xn[m] - x[m]) / H[k3]; }), dd = dzr.reduce(function (a, v) { return a + v * v; }, 0);
      if (dd > 0) for (i2 = 0; i2 < 4; i2++) { var rr = en.F[i2] - ev.F[i2]; for (j = 0; j < 5; j++) rr -= J[i2][j] * dzr[j]; for (j = 0; j < 5; j++) J[i2][j] += rr * dzr[j] / dd; }    // Broyden update
      x = xn; ev = en; if (ev.worst < best.ev.worst) best = { x: x.slice(), ev: ev };
    }
    return { x: best.x, worst: best.ev.worst, F: best.ev.F, iterations: it - 1, converged: best.ev.worst <= tol };
  }
  // refinement yields between satellites (the generator form keeps the page responsive)
  var refined = [];
  for (var q = 0; q < N; q++) { refined.push(refine(q, guesses[q])); work++; yield 0.98 * work / totalWork; }
  // 5. trade curve (SIM_125): analytic always; refined points for the listed campaign lengths
  var K = (2 / 3) * aR * ar.dth.reduce(function (s, d) { return s + Math.abs(d); }, 0), trade = [];
  if (cfg.trade) for (var m = 0; m < cfg.trade.length; m++) {
    var D = cfg.trade[m], gl = guessAll(D * 86400), ok = gl.every(function (g) { return g; }), tot = null;
    if (cfg.maxDays !== null && Math.abs(D - cfg.maxDays) < 1e-9) { tot = 0; for (q = 0; q < N; q++) tot += dvSum(refined[q].x); work += N; }    // the run's own plan
    else if (ok) { tot = 0; for (q = 0; q < N; q++) { var rf = refine(q, gl[q]); tot += dvSum(rf.x); work++; yield 0.98 * work / totalWork; } }
    else work += N;
    trade.push({ days: D, analytic: K / (D * 86400 - t1 - 3 * T / 4), refined: tot });
  }

  // 6. results: burns into the run, budget per satellite
  var isp = cfg.isp, sats = idx.map(function (i, q2) {
    var s = c.sats[i], rf = refined[q2], x = rf.x, b = burnsOf(x), dv = dvSum(x);
    c.burns[i] = b;
    if (!rf.converged) warnings.push('"' + s.name + '": refinement stopped with a slot error of ' + (rf.worst < Infinity ? rf.worst.toFixed(0) + ' m' : 'n/a') + ', above the ' + tol + ' m tolerance.');
    if (cfg.dvCap !== null && dv > cfg.dvCap * 1.0001) warnings.push('"' + s.name + '": the refined plan needs ' + dv.toFixed(3) + ' m/s, above dv_cap_m_s = ' + cfg.dvCap + '.');
    return { name: s.name, slot: ar.slotOf[q2] + 1, slotDeg: ((ar.phi + offs[ar.slotOf[q2]]) * R2D % 360 + 360) % 360, phaseChangeDeg: ar.dth[q2] * R2D,
      da: 2 * x[1] / nBar, burns: b.map(function (bb, k4) { return { kind: ['entry', 'exit', 'trim'][k4], t: bb.t, dvLvlh: bb.dv.slice(), dv: Math.hypot(bb.dv[0], bb.dv[1], bb.dv[2]) }; }), dvTotal: dv, propellant: isp ? propellantMass(s.mass, dv, isp) : null,
      timeToSlot: dv > 0 ? b[b.length - 1].t : 0, tEval: lastBurn(x), plannedError: rf.worst, slotError: null, driftPerDay: null, converged: rf.converged, iterations: rf.iterations, ang: ar.phi + offs[ar.slotOf[q2]] };
  });
  var plan = {
    ringDeg: ar.phi * R2D, reference: { a: aR, e: eR, i: si / N * R2D, meanMotion: nBar, nodeRate: dOmega, period: T, state: ref.state.slice(), mass: ref.mass, cd: ref.cd, area: ref.area, step: hRef, span: tRef }, sats: sats, trade: trade, K: K, t1: t1, tradeT0: t1 + 3 * T / 4, tol: tol, isp: isp, warnings: warnings,
    totals: function () { return { dv: sats.reduce(function (s, r) { return s + r.dvTotal; }, 0), propellant: isp ? sats.reduce(function (s, r) { return s + r.propellant; }, 0) : null,
      campaign: Math.max.apply(null, sats.map(function (r) { return r.timeToSlot; })), worst: Math.max.apply(null, sats.map(function (r) { return r.slotError !== null ? r.slotError : r.plannedError; })) }; },
    // slot errors from the run's own rows (SIM_122): worst over the orbit after the last burn, and the drift over the two orbits after it
    finish: function (tracks) {
      sats.forEach(function (r, q2) {
        var tr = tracks[idx[q2]], t0 = r.tEval, ts = [], ys = [], worst = 0, p = [0, 0, 0];
        for (var j = 0; j < tr.t.length; j++) {
          var t = tr.t[j]; if (t <= t0 + 1e-6 || t > t0 + 2 * T + 1e-6) continue;
          p[0] = tr.y[6 * j]; p[1] = tr.y[6 * j + 1]; p[2] = tr.y[6 * j + 2];
          var d = slotErr(r.ang, t, p); ts.push(t); ys.push(d); if (t <= t0 + T + 1e-6) worst = Math.max(worst, Math.abs(d));
        }
        r.slotError = ts.length ? worst : null;
        var f = ts.length >= 8 ? fitPhase(ts, ys, t0, T, nBar) : null; r.driftPerDay = f ? f[1] * 86400 / T : null;
        if (r.slotError !== null && r.slotError > tol) warnings.push('"' + r.name + '": slot error in the run is ' + r.slotError.toFixed(0) + ' m, above the ' + tol + ' m tolerance.');
      });
    },
  };
  return plan;
}

// Freeze into maneuvers (SIM_123): the config with the planned burns written as maneuvers and the phasing block removed.
// Times and delta-v are copied as numbers, so the frozen config reruns to the same burns and rows.
export function freezePhasing(raw, plan) {
  var out = JSON.parse(JSON.stringify(raw)), m = Array.isArray(out.maneuvers) ? out.maneuvers : [];
  plan.sats.forEach(function (r) { r.burns.forEach(function (b) { m.push({ sat: r.name, t_s: b.t, dv_m_s: b.dvLvlh.slice(), frame: 'lvlh' }); }); });
  delete out.phasing; if (m.length) out.maneuvers = m;
  return out;
}

// ---------------------------------------------------------------- plan.csv lines (SIM_123 to SIM_126)
// Burn times and delta-v are written in full (shortest round-trip form), so Freeze from a loaded plan.csv reproduces the run.
function g(x, d) { return x === null || x === undefined || !isFinite(x) ? 'n/a' : x.toFixed(d); }
export function phasingHeaderLines(plan) {
  var t = plan.totals(), R = plan.reference, H = [];
  H.push('# phasing: ring_deg=' + g(plan.ringDeg, 6) + '; reference_a_m=' + g(R.a, 3) + '; reference_e=' + g(R.e, 7) + '; reference_i_deg=' + g(R.i, 6) + '; period_s=' + g(R.period, 3) +
    '; node_rate_deg_per_day=' + g(R.nodeRate * R2D * 86400, 6) + '; slot_tolerance_m=' + plan.tol + '; isp_s=' + (plan.isp === null ? 'n/a' : plan.isp) + '; total_dv_m_s=' + g(t.dv, 6) +
    '; total_propellant_kg=' + g(t.propellant, 6) + '; campaign_s=' + g(t.campaign, 3) + '; worst_slot_error_m=' + g(t.worst, 3) + '; trade_k_m=' + g(plan.K, 3) + '; trade_t0_s=' + g(plan.tradeT0, 3));
  plan.sats.forEach(function (r) {
    H.push('# phasing_report: sat=' + r.name + '; slot=' + r.slot + '; slot_deg=' + g(r.slotDeg, 6) + '; phase_change_deg=' + g(r.phaseChangeDeg, 6) + '; delta_a_m=' + g(r.da, 3) +
      '; burn_kind=' + r.burns.map(function (b) { return b.kind; }).join(' ') + '; burn_t_s=' + r.burns.map(function (b) { return String(b.t); }).join(' ') +
      '; burn_dv_lvlh_m_s=' + r.burns.map(function (b) { return b.dvLvlh.map(String).join('/'); }).join(' ') + '; dv_total_m_s=' + g(r.dvTotal, 6) + '; propellant_kg=' + g(r.propellant, 6) +
      '; time_to_slot_s=' + g(r.timeToSlot, 3) + '; slot_error_m=' + g(r.slotError, 3) + '; drift_m_per_day=' + g(r.driftPerDay, 3) + '; converged=' + (r.converged ? 'yes' : 'no') + '; iterations=' + r.iterations);
  });
  plan.trade.forEach(function (p) { H.push('# phasing_trade: days=' + p.days + '; analytic_dv_m_s=' + g(p.analytic, 6) + '; refined_dv_m_s=' + g(p.refined, 6)); });
  plan.warnings.forEach(function (w) { H.push('# phasing_warning: ' + w.replace(/[\r\n]+/g, ' ')); });
  return H;
}
function kv(str) { var o = {}; str.split('; ').forEach(function (p) { var j = p.indexOf('='); if (j > 0) o[p.slice(0, j)] = p.slice(j + 1); }); return o; }
function nv(x) { return x === undefined || x === 'n/a' ? null : +x; }
// the plan back from plan.csv header lines (meta from parsePlanCsv); null when the run had no phasing
export function readPhasing(meta) {
  if (!meta.phasing) return null;
  var f = kv(meta.phasing);
  var sats = meta.phasingReports.map(function (line) {
    var r = kv(line), kinds = r.burn_kind ? r.burn_kind.split(' ') : [], ts = r.burn_t_s ? r.burn_t_s.split(' ').map(Number) : [], dvs = r.burn_dv_lvlh_m_s ? r.burn_dv_lvlh_m_s.split(' ') : [];
    var burns = ts.map(function (t, k) { var v = dvs[k].split('/').map(Number); return { kind: kinds[k], t: t, dvLvlh: v, dv: Math.hypot(v[0], v[1], v[2]) }; });
    return { name: r.sat, slot: +r.slot, slotDeg: +r.slot_deg, phaseChangeDeg: +r.phase_change_deg, da: +r.delta_a_m, burns: burns, dvTotal: +r.dv_total_m_s, propellant: nv(r.propellant_kg),
      timeToSlot: +r.time_to_slot_s, slotError: nv(r.slot_error_m), driftPerDay: nv(r.drift_m_per_day), converged: r.converged === 'yes', iterations: +r.iterations };
  });
  return { ringDeg: +f.ring_deg, reference: { a: +f.reference_a_m, e: +f.reference_e, i: +f.reference_i_deg, period: +f.period_s, nodeRateDegPerDay: +f.node_rate_deg_per_day },
    tol: +f.slot_tolerance_m, isp: nv(f.isp_s), totals: { dv: +f.total_dv_m_s, propellant: nv(f.total_propellant_kg), campaign: +f.campaign_s, worst: nv(f.worst_slot_error_m) },
    K: +f.trade_k_m, tradeT0: +f.trade_t0_s, sats: sats,
    trade: meta.phasingTrade.map(function (line) { var r = kv(line); return { days: +r.days, analytic: +r.analytic_dv_m_s, refined: nv(r.refined_dv_m_s) }; }), warnings: meta.phasingWarnings.slice() };
}
