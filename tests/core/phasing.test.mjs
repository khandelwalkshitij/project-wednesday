// v0.5: phasing a launch batch into slots (SIM_117 to SIM_128): slot layout and assignment, the analytic first guess, propellant,
// refinement in two-body, J2 and drag runs, the delta-v cap, the trade curve, Freeze into maneuvers, and errors by field path.
import { S } from './setup.mjs';
import { arrangeSlots, driftGuess, phaseChange, propellantMass, G0 } from '../../src/core/phasing.js';
let fails = 0; const check = (id, what, ok, d) => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + id + '  ' + what + (d !== undefined ? '  [' + d + ']' : '')); };
const D = Math.PI / 180, RE = S.EARTH.a, TWO_PI = 2 * Math.PI;
const errorsOf = cfg => { try { S.run(cfg); return []; } catch (e) { return e.errors || [String(e)]; } };
const rowsOf = csv => csv.split('\n').filter(l => l && l[0] !== '#');

// a batch released together: same orbit, 0.1 deg apart
const batch = (n, alt, extra = {}) => ({ parent: { shape: 'earth_default' }, start_epoch: '2026-11-10T06:30:00.000 UTC', duration: 'P6D',
  integrator: { type: 'dop853', rtol: 1e-10, atol: 1e-6 }, output_step_s: 60,
  satellites: { count: n, mass_kg: 150, area_m2: 1, cd: 2.2, names: [...Array(n)].map((_, k) => 'B' + (k + 1)),
    orbits: [...Array(n)].map((_, k) => ({ type: 'keplerian', a_m: RE + alt, e: 0.0005, i_deg: 53, raan_deg: 10, argp_deg: 0, ta_deg: 0.1 * k })) },
  phasing: { satellites: 'all', slots: { type: 'even' }, max_days: 5, propulsion: { isp_s: 220 } }, ...extra });

// 1. propellant (SIM_120)
{ let w = 0; for (const [m, dv, isp] of [[150, 30, 220], [4, 0.01, 60], [1000, 500, 320], [150, 1e-6, 220], [12, 2000, 3000]]) {
    const x = dv / (G0 * isp), ref = m * (x < 1e-3 ? x * (1 - x / 2 * (1 - x / 3 * (1 - x / 4 * (1 - x / 5 * (1 - x / 6))))) : 1 - Math.exp(-x)); w = Math.max(w, Math.abs(propellantMass(m, dv, isp) - ref) / ref); }
  check('SIM_120', 'propellant matches m (1 - exp(-dv / (g0 Isp))) to 1e-12 relative (1 um/s to 2 km/s; series below 1e-3 for the reference)', w < 1e-12, w.toExponential(1)); }

// 2. slots and assignment (SIM_118): minimum total against every assignment and ring rotation, and never above in-order
{ let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const perms = a => a.length < 2 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p]));
  let worse = 0, notMin = 0, cases = 0;
  for (let t = 0; t < 60; t++) {
    const N = 2 + (t % 5), theta = [...Array(N)].map(() => rnd() * TWO_PI - Math.PI), strategy = ['either', 'lower', 'raise'][t % 3];
    const offs = t % 2 ? [...Array(N)].map((_, k) => TWO_PI * k / N) : [...Array(N)].map(() => rnd() * TWO_PI).sort((a, b) => a - b);
    const best = arrangeSlots(theta, offs, strategy, 'min_total_dv', null), inOrder = arrangeSlots(theta, offs, strategy, 'in_order', null);
    const tot = r => r.dth.reduce((s, x) => s + Math.abs(x), 0);
    let brute = Infinity;               // every assignment, every ring rotation on a 0.05 deg grid
    for (const p of perms([...Array(N).keys()])) for (let phi = 0; phi < TWO_PI; phi += 0.05 * D) {
      let s = 0; for (let i = 0; i < N; i++) s += Math.abs(phaseChange(phi + offs[p[i]] - theta[i], strategy)); brute = Math.min(brute, s); }
    if (tot(best) > tot(inOrder) + 1e-12) worse++;
    if (tot(best) > brute + 1e-9) notMin++;
    cases++;
  }
  check('SIM_118', 'minimum-delta-v assignment never costs more than in order, and matches a brute-force search over assignments and ring rotations (' + cases + ' cases, N = 2 to 6, all strategies)', worse === 0 && notMin === 0, worse + ' worse, ' + notMin + ' above brute force');
  const r = arrangeSlots([0.3, -2, 1], [0, TWO_PI / 3, 2 * TWO_PI / 3], 'lower', 'min_total_dv', null);
  check('SIM_119', 'strategy "lower" only moves satellites ahead, "raise" only back', r.dth.every(x => x >= 0) && arrangeSlots([0.3, -2, 1], [0, 2, 4], 'raise', 'min_total_dv', null).dth.every(x => x <= 0)); }

// 3. first guess (SIM_121)
{ const a = RE + 550e3, n = Math.sqrt(S.EARTH.mu / a ** 3); let w = 0, whole = true;
  for (const dth of [-3, -1, -0.01, 0.2, 2.5]) for (const days of [1, 3, 10]) {
    const g = driftGuess(dth, a, n, 100, days * 86400);
    w = Math.max(w, Math.abs(g.dvTotal * g.td / ((2 / 3) * a * Math.abs(dth)) - 1), Math.abs(-(3 / 2) * n * g.da / a * g.td - dth) / Math.abs(dth));
    whole = whole && Math.abs((n * g.td + dth) / TWO_PI - g.k) < 1e-9 && g.t2 <= days * 86400;
  }
  check('SIM_121', 'first guess: dv t = (2/3) a dtheta and drift rate = -(3/2) n da / a, over a whole number of revolutions inside the campaign', w < 1e-12 && whole, w.toExponential(1)); }

// 4. two-body (SIM_121, SIM_128): the analytic relation holds and the first guess needs no refinement beyond the first step
{ const R = 6371000, rho = 5513, a = R + 600e3;
  const cfg = { parent: { shape: 'sphere_uniform', radius_m: R, density_kg_m3: rho, rotation: { spin_period_s: 86164, pole_ra_deg: 0, pole_dec_deg: 90, prime_meridian_deg: 0 } },
    start_epoch: '2026-11-10T06:30:00.000 UTC', duration: 'P6D', integrator: { type: 'dop853', rtol: 1e-11, atol: 1e-7 }, output_step_s: 60,
    satellites: { count: 4, mass_kg: 100, orbits: [...Array(4)].map((_, k) => ({ type: 'keplerian', a_m: a, e: 0, i_deg: 40, raan_deg: 0, argp_deg: 0, ta_deg: 0.2 * k })) },
    phasing: { satellites: 'all', slots: { type: 'even' }, max_days: 5, slot_tolerance_m: 10 } };
  const ph = S.run(cfg).phasing, moved = ph.sats.filter(s => s.burns.length);
  const rel = Math.max(...moved.map(s => Math.abs(s.dvTotal * (s.burns[1].t - s.burns[0].t) / ((2 / 3) * ph.reference.a * Math.abs(s.phaseChangeDeg) * D) - 1)));
  check('SIM_128', 'two-body: total delta-v times drift time within 1% of (2/3) a dtheta (' + moved.length + ' satellites, 90 and 180 deg)', moved.length === 3 && rel < 0.01, rel.toExponential(2));
  check('SIM_121', 'two-body: at most one refinement step, slot errors within 10 m', ph.sats.every(s => s.iterations <= 1 && s.slotError <= 10), Math.max(...ph.sats.map(s => s.slotError)).toFixed(3) + ' m'); }

// 5. J2-J4 Earth (SIM_118, SIM_122 to SIM_124): six satellites, even slots, 5 days
const cfgJ2 = batch(6, 550e3);
const runJ2 = S.run(cfgJ2), phJ2 = runJ2.phasing;
{ const deg = phJ2.sats.map(s => s.slotDeg).sort((a, b) => a - b), gaps = deg.map((d, k) => k ? d - deg[k - 1] : null).slice(1);
  check('SIM_118', 'even slots are exactly 360/N deg apart', gaps.every(g => Math.abs(g - 60) < 1e-9), gaps.map(g => g.toFixed(9)).join(', '));
  const worst = Math.max(...phJ2.sats.map(s => s.slotError));
  check('SIM_122', 'J2-J4: every satellite within the 1000 m tolerance in the run, worst over the orbit after its last burn', phJ2.sats.every(s => s.converged && s.slotError <= 1000), worst.toFixed(1) + ' m');
  check('SIM_119', 'every satellite reaches its slot within max_days', phJ2.sats.every(s => s.timeToSlot <= 5 * 86400), (Math.max(...phJ2.sats.map(s => s.timeToSlot)) / 86400).toFixed(3) + ' d');
  const tot = phJ2.totals(), sumDv = phJ2.sats.reduce((s, r) => s + r.dvTotal, 0), sumP = phJ2.sats.reduce((s, r) => s + r.propellant, 0);
  const rep = runJ2.report.reduce((s, r) => s + r.dvTotal, 0), rowsDv = phJ2.sats.every(r => Math.abs(r.dvTotal - r.burns.reduce((s, b) => s + b.dv, 0)) < 1e-12);
  check('SIM_124', 'totals equal the sums of the rows and the burn delta-v in the run report (SIM_107)', tot.dv === sumDv && tot.propellant === sumP && Math.abs(rep - sumDv) < 1e-9 && rowsDv, sumDv.toFixed(4) + ' m/s');
  check('SIM_120', 'propellant per satellite from its delta-v, Isp 220 s and 150 kg wet mass', phJ2.sats.every(r => Math.abs(r.propellant - propellantMass(150, r.dvTotal, 220)) < 1e-12));
  // Freeze into maneuvers (SIM_123): same burns and rows; planning is deterministic
  const frozen = S.freezePhasing(cfgJ2, phJ2), rerun = S.run(frozen), again = S.run(cfgJ2).phasing;
  check('SIM_123', 'a frozen config has no phasing block and reruns to the same rows as the planned run', !frozen.phasing && rowsOf(rerun.csv).join('\n') === rowsOf(runJ2.csv).join('\n'), frozen.maneuvers.length + ' maneuvers');
  // plan.csv (SIM_123, SIM_124, SIM_126): the plan read back has the same burns, to the last bit, and Freeze from it gives the same config
  const back = S.parsePlanCsv(runJ2.csv).phasing, same = back && back.sats.length === 6 && back.sats.every((r, k) => JSON.stringify(r.burns) === JSON.stringify(phJ2.sats[k].burns) && r.slot === phJ2.sats[k].slot);
  check('SIM_123', 'plan.csv carries every burn exactly; Freeze from a loaded plan.csv gives the same config', same && JSON.stringify(S.freezePhasing(cfgJ2, back)) === JSON.stringify(frozen));
  check('SIM_124', 'plan.csv totals and trade points match the plan', back && Math.abs(back.totals.dv - phJ2.totals().dv) < 1e-6 && Math.abs(back.totals.propellant - phJ2.totals().propellant) < 1e-6 && back.trade.length === phJ2.trade.length && Math.abs(back.K - phJ2.K) < 1e-3);
  check('SIM_123', 'planning is deterministic: the same config gives the same burns', JSON.stringify(again.sats.map(s => s.burns)) === JSON.stringify(phJ2.sats.map(s => s.burns))); }

// 6. drag at 450 km, explicit slots, in order, 100 m tolerance (SIM_122)
{ const ph = S.run(batch(3, 450e3, { force_model: { drag: true } , phasing: { satellites: ['B1', 'B2', 'B3'], slots: { type: 'explicit', offsets_deg: [0, 170, 250] }, assignment: 'in_order', max_days: 5, slot_tolerance_m: 100 } })).phasing;
  check('SIM_122', 'drag at 450 km: every satellite within 100 m in the run (explicit slots, in order)', ph.sats.every(s => s.slotError <= 100), ph.sats.map(s => s.slotError.toFixed(1)).join(', ') + ' m');
  check('SIM_118', 'explicit slots keep their spacing: 0, 170, 250 deg from the first', ph.sats.every((s, k) => Math.abs(((s.slotDeg - ph.sats[0].slotDeg + 360) % 360) - [0, 170, 250][k]) < 1e-9)); }

// 7. delta-v cap alone (SIM_119) and the trade curve (SIM_125)
{ const ph = S.run(batch(6, 550e3, { phasing: { satellites: 'all', dv_cap_m_s: 40, trade: { max_days: [2, 3, 5] } } })).phasing, mx = Math.max(...ph.sats.map(s => s.dvTotal));
  check('SIM_119', 'cap alone: every satellite within the cap, and the campaign is the shortest that allows it (largest within 5% of the cap)', mx <= 40 && mx > 38, mx.toFixed(3) + ' m/s in ' + (ph.totals().campaign / 86400).toFixed(2) + ' d');
  const ref = ph.trade.map(p => p.refined), K = ph.K, T = ph.reference.period;
  check('SIM_125', 'refined totals do not increase with campaign length', ref.every((v, k) => k === 0 || v <= ref[k - 1]), ref.map(v => v.toFixed(2)).join(', ') + ' m/s');
  check('SIM_125', 'analytic curve is (2/3) a sum|dtheta| / t and within 3% of the refined totals', ph.trade.every(p => Math.abs(p.analytic - K / (p.days * 86400 - ph.t1 - 0.75 * T)) < 1e-9 && Math.abs(p.refined / p.analytic - 1) < 0.03),
    ph.trade.map(p => (p.refined / p.analytic - 1).toExponential(1)).join(', ')); }

// 8. errors by field path (SIM_117) and plans that cannot be made (SIM_127)
{ const base = batch(3, 550e3), withPh = ph => ({ ...base, phasing: ph }), ok = { satellites: 'all', max_days: 5 };
  const cases = [
    [{ ...ok, slots: { type: 'explicit', offsets_deg: [0, 120, 400] } }, 'phasing.slots.offsets_deg[2]'],
    [{ ...ok, slots: { type: 'explicit', offsets_deg: [0, 120] } }, 'phasing.slots.offsets_deg: must be a list of 3'],
    [{ ...ok, slots: { type: 'explicit', offsets_deg: [0, 120, 120] } }, 'phasing.slots.offsets_deg[2]: same slot'],
    [{ ...ok, satellites: ['B1', 'B9'] }, 'phasing.satellites[1]: no satellite named "B9"'],
    [{ ...ok, satellites: ['B1'] }, 'phasing.satellites: phasing needs at least 2'],
    [{ satellites: 'all' }, 'phasing.max_days, phasing.dv_cap_m_s: give at least one'],
    [{ ...ok, strategy: 'down' }, 'phasing.strategy'],
    [{ ...ok, assignment: 'best' }, 'phasing.assignment'],
    [{ ...ok, propulsion: { isp_s: -1 } }, 'phasing.propulsion.isp_s'],
    [{ ...ok, trade: { max_days: [2, 'x'] } }, 'phasing.trade.max_days[1]'],
    [{ ...ok, max_days: 9 }, 'phasing.max_days: the campaign (9 days) must fit in the run'],
    [{ ...ok, spacing: 1 }, 'phasing.spacing: unknown field'],
  ];
  const bad = cases.filter(([ph, want]) => !errorsOf(withPh(ph)).some(e => e.indexOf(want) === 0));
  check('SIM_117', 'each invalid phasing field is reported by its path (' + cases.length + ' cases)', bad.length === 0, bad.map(b => b[1]).join('; '));
  const man = errorsOf({ ...base, phasing: ok, maneuvers: [{ sat: 'B2', t_s: 100, dv_m_s: [0, 1, 0] }] });
  check('SIM_117', 'a phased satellite listed in maneuvers is rejected', man.some(e => e.indexOf('maneuvers[0].sat: "B2" is phased') === 0), man[0]);
  const inf = [
    [{ satellites: 'all', max_days: 2, dv_cap_m_s: 5 }, 'phasing.dv_cap_m_s: "', 'Raise dv_cap_m_s to at least'],
    [{ satellites: 'all', max_days: 0.06 }, 'phasing.max_days: "', 'needs at least one drift orbit: give max_days of at least'],
    [{ satellites: 'all', max_days: 0.4, strategy: 'lower' }, 'phasing.max_days: the drift orbit of', 'below the 150 km floor. Give max_days of at least'],
    [{ satellites: 'all', dv_cap_m_s: 2 }, 'duration: the phasing campaign ends after', 'give a duration of at least'],
  ];
  const badInf = inf.filter(([ph, head, body]) => !errorsOf(withPh(ph)).some(e => e.indexOf(head) === 0 && e.indexOf(body) > 0));
  check('SIM_127', 'cap too low, campaign too short, perigee too low and run too short each name the field and the nearest feasible value', badInf.length === 0, badInf.map(b => b[1]).join('; ')); }

console.log(fails ? fails + ' phasing check(s) failed' : 'phasing checks passed');
process.exit(fails ? 1 : 0);
