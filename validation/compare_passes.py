"""Checks the simulator's ground-station passes against Orekit's TopocentricFrame and ElevationDetector (SIM_116).

For every case in validation/passes/ (written by export-passes.mjs) and every satellite and station, passes are found twice in Orekit:
  1. Same trajectory: an Orekit Ephemeris built from the simulator's 60 s output rows (8-point Hermite on position and velocity),
     so the difference is the pass search alone: station geometry, Earth rotation, the simulator's row interpolation and bisection.
  2. Orekit's own orbit: a NumericalPropagator with the same J2-J4 field from the same initial state (as in compare_orekit.py),
     so the difference also includes the orbit propagation.
Each simulator pass is matched to the Orekit pass with the nearest AOS. Passes cut by the start or end of the run are left out.

Reference set-up:
  - Stations: OneAxisEllipsoid (WGS84) in Orekit's TIRF, GeodeticPoint, TopocentricFrame. Geometric elevation, no refraction.
  - Earth orientation: TIRF with IERS 2010 conventions and an EOP history that holds UT1 - UTC = 0 or 0.5 s (the case's dut1_s)
    with zero polar motion, so the pole and the Earth rotation angle are Orekit's own computation from the same inputs.
  - ElevationDetector (constant mask) and ElevationExtremumDetector, max check 10 s, convergence 1e-6 s.
  - Leap seconds: tai-utc.dat generated from ERFA.

Usage: python3 validation/compare_passes.py   (after node validation/export-passes.mjs)
Needs: pip install orekit-jpype pyerfa numpy, and a Java 11+ runtime.
"""
import glob
import json
import math
import os
import time

import erfa

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, 'orekit-data')


def write_leap_file():
    months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
    lines, prev = [], None
    for y in range(1972, 2028):
        for m in range(1, 13):
            d = erfa.dat(y, m, 1, 0.0)
            if d != prev:
                jd = sum(erfa.cal2jd(y, m, 1))
                lines.append(f" {y} {months[m - 1]:3s}  1 =JD {jd:9.1f}  TAI-UTC= {d:11.7f} S + (MJD - 41317.) X 0.0      S")
                prev = d
    os.makedirs(DATA, exist_ok=True)
    with open(os.path.join(DATA, 'tai-utc.dat'), 'w') as f:
        f.write('\n'.join(lines) + '\n')


CASES = [json.load(open(f)) for f in sorted(glob.glob(os.path.join(HERE, 'passes', '*.json')))]
write_leap_file()
import orekit_jpype as orekit  # noqa: E402

orekit.initVM()
from jpype import JImplements, JOverride, JArray, JDouble  # noqa: E402
from java.io import File  # noqa: E402
from java.util import ArrayList  # noqa: E402
from org.orekit.data import DataContext, DirectoryCrawler  # noqa: E402

DataContext.getDefault().getDataProvidersManager().addProvider(DirectoryCrawler(File(DATA)))
from org.hipparchus.geometry.euclidean.threed import Vector3D  # noqa: E402
from org.hipparchus.ode.nonstiff import DormandPrince853Integrator  # noqa: E402
from org.orekit.bodies import GeodeticPoint, OneAxisEllipsoid  # noqa: E402
from org.orekit.forces.gravity import HolmesFeatherstoneAttractionModel  # noqa: E402
from org.orekit.forces.gravity.potential import GravityFieldFactory, TideSystem  # noqa: E402
from org.orekit.frames import EOPEntry, EopHistoryLoader, FramesFactory, ITRFVersion, TopocentricFrame  # noqa: E402
from org.orekit.orbits import CartesianOrbit, OrbitType  # noqa: E402
from org.orekit.propagation import SpacecraftState, SpacecraftStateInterpolator  # noqa: E402
from org.orekit.propagation.analytical import Ephemeris  # noqa: E402
from org.orekit.propagation.events import ElevationDetector, ElevationExtremumDetector, EventsLogger  # noqa: E402
from org.orekit.propagation.events.handlers import ContinueOnEvent  # noqa: E402
from org.orekit.propagation.numerical import NumericalPropagator  # noqa: E402
from org.orekit.time import AbsoluteDate, TimeScalesFactory  # noqa: E402
from org.orekit.utils import AngularDerivativesFilter, CartesianDerivativesFilter, IERSConventions, PVCoordinates  # noqa: E402

TT, UTC = TimeScalesFactory.getTT(), TimeScalesFactory.getUTC()


def mjd_of_tt(tt):
    return 51544.5 + tt / 86400.0


# UT1 - UTC per day: each case's dut1 from 20 days before its start to 20 days after its end, zero elsewhere. No polar motion.
DUT1 = {}
for case in CASES:
    m0 = int(mjd_of_tt(case['tt0']))
    for m in range(m0 - 20, m0 + int(case['duration_s'] / 86400) + 21):
        DUT1[m] = case['dut1']


@JImplements(EopHistoryLoader)
class ConstantDut1Loader:
    @JOverride
    def fillHistory(self, converter, history):
        lo, hi = min(DUT1) - 60, max(DUT1) + 60
        for m in range(lo, hi + 1):
            date = AbsoluteDate(AbsoluteDate.MODIFIED_JULIAN_EPOCH, float(m * 86400), UTC)
            history.add(EOPEntry(m, float(DUT1.get(m, 0.0)), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, ITRFVersion.ITRF_2020, date))


FramesFactory.clearEOPHistoryLoaders()
FramesFactory.setEOPContinuityThreshold(1e9)            # zero-filled days between cases are fine
FramesFactory.addEOPHistoryLoader(IERSConventions.IERS_2010, ConstantDut1Loader())
GCRF = FramesFactory.getGCRF()
TIRF = FramesFactory.getTIRF(IERSConventions.IERS_2010, True)


def date_of(tt):
    return AbsoluteDate(AbsoluteDate.J2000_EPOCH, float(tt), TT)


def zonal_provider(P):
    c, s = JArray(JArray(JDouble))(5), JArray(JArray(JDouble))(5)
    for n in range(5):
        c[n], s[n] = JArray(JDouble)(n + 1), JArray(JDouble)(n + 1)
    c[0][0] = 1.0
    for n, J in ((2, P['J2']), (3, P['J3']), (4, P['J4'])):
        c[n][0] = -J / math.sqrt(2 * n + 1)
    return GravityFieldFactory.getNormalizedProvider(P['a'], P['mu'], TideSystem.UNKNOWN, c, s)


def state(case, t, y, mass):
    pv = PVCoordinates(Vector3D(*map(float, y[:3])), Vector3D(*map(float, y[3:6])))
    return SpacecraftState(CartesianOrbit(pv, GCRF, date_of(case['tt0'] + t), float(case['parent']['mu']))).withMass(float(mass))


def ephemeris(case, sat):
    states = ArrayList()
    for r in sat['rows']:
        states.add(state(case, r[0], r[1:7], sat['mass']))
    interp = SpacecraftStateInterpolator(8, 1e-3, GCRF, GCRF, CartesianDerivativesFilter.USE_PV, AngularDerivativesFilter.USE_R)
    return Ephemeris(states, interp)


def numerical(case, sat):
    span = max(abs(x) for x in sat['state'][:3])
    atol = JArray(JDouble)([1e-7 * max(1.0, span / 7e6)] * 3 + [1e-10 * max(1.0, span / 7e6)] * 3 + [1e-6])
    integ = DormandPrince853Integrator(1e-6, 120.0, atol, JArray(JDouble)([1e-13] * 7))
    prop = NumericalPropagator(integ)
    prop.setOrbitType(OrbitType.CARTESIAN)
    prop.setInitialState(state(case, 0.0, sat['state'], sat['mass']))
    prop.addForceModel(HolmesFeatherstoneAttractionModel(TIRF, zonal_provider(case['parent'])))
    return prop


def orekit_passes(case, make_prop, sat, body):
    """Passes over every station: (aos, los, tMax, maxEl_deg, open) in seconds since the start."""
    prop, logger, dets = make_prop(case, sat), EventsLogger(), []
    for st in case['stations']:
        topo = TopocentricFrame(body, GeodeticPoint(float(st['lat']), float(st['lon']), float(st['alt'])), st['name'])
        el = ElevationDetector(10.0, 1e-6, topo).withConstantElevation(float(st['mask'])).withHandler(ContinueOnEvent())
        ex = ElevationExtremumDetector(10.0, 1e-6, topo).withHandler(ContinueOnEvent())
        prop.addEventDetector(logger.monitorDetector(el))
        prop.addEventDetector(logger.monitorDetector(ex))
        dets.append((topo, el, ex))
    d0 = date_of(case['tt0'])
    prop.propagate(d0, d0.shiftedBy(float(case['duration_s'])))
    events = list(logger.getLoggedEvents())
    out = []
    for topo, el, ex in dets:
        marks = [(e.getState().getDate().durationFrom(d0), bool(e.isIncreasing())) for e in events if e.getEventDetector().equals(el)]
        peaks = []
        for e in events:
            if e.getEventDetector().equals(ex) and not e.isIncreasing():
                s = e.getState()
                peaks.append((s.getDate().durationFrom(d0), math.degrees(topo.getElevation(s.getPosition(), s.getFrame(), s.getDate()))))
        passes, aos = [], None
        for t, rising in sorted(marks):
            if rising:
                aos = t
            elif aos is not None:
                pk = max((p for p in peaks if aos <= p[0] <= t), key=lambda p: p[1], default=(None, None))
                passes.append((aos, t, pk[0], pk[1]))
                aos = None
        out.append(passes)
    return out


def compare(sim, ref):
    """Match complete simulator passes to the reference pass with the nearest AOS. Returns the differences and the unmatched passes."""
    d, missed, used = [], [], set()
    for p in sim:
        if p['openStart'] or p['openEnd']:
            continue
        k = min(range(len(ref)), key=lambda i: abs(ref[i][0] - p['aos']), default=None)
        if k is None or abs(ref[k][0] - p['aos']) > 120:
            missed.append(('only in simulator', p['los'] - p['aos']))
            continue
        used.add(k)
        r = ref[k]
        d.append({'aos': p['aos'] - r[0], 'los': p['los'] - r[1], 'tmax': p['tMax'] - r[2] if r[2] is not None else None,
                  'maxel': p['maxEl'] - r[3] if r[3] is not None else None, 'dur': p['los'] - p['aos']})
    for i, r in enumerate(ref):
        inside = r[0] > 1 and r[1] < 1e30
        if i not in used and inside and not any(abs(r[0] - p['aos']) < 120 for p in sim):
            missed.append(('only in Orekit', r[1] - r[0]))
    return d, missed


def worst(d, k):
    v = [abs(x[k]) for x in d if x[k] is not None]
    return max(v) if v else None


OWN = "Orekit's own orbit"
results = []
for case in CASES:
    P = case['parent']
    body = OneAxisEllipsoid(float(P['a']), float(P['f']), TIRF)
    for sat in case['sats']:
        for label, make in (('same trajectory', ephemeris), (OWN, numerical)):
            t0 = time.time()
            ref = orekit_passes(case, make, sat, body)
            for j, st in enumerate(case['stations']):
                d, missed = compare(sat['passes'][j]['passes'], ref[j])
                r = {'case': case['name'], 'output_step_s': case['config']['output_step_s'], 'sat': sat['name'], 'station': st['name'], 'mask_deg': round(math.degrees(st['mask']), 3), 'alt_m': st['alt'],
                     'reference': label, 'n': len(d), 'aos_s': worst(d, 'aos'), 'los_s': worst(d, 'los'), 'tmax_s': worst(d, 'tmax'),
                     'maxel_deg': worst(d, 'maxel'), 'missed': missed}
                results.append(r)
            print(f"{case['name'][:30]:30s} {sat['name']:13s} {label:19s} {sum(len(x) for x in ref):4d} Orekit passes  ({time.time() - t0:.1f} s)", flush=True)

json.dump(results, open(os.path.join(HERE, 'passes-results.json'), 'w'), indent=1)


def fs(x, unit='s'):
    if x is None:
        return 'n/a'
    if unit == 'deg':
        return f'{x:.1e}°'
    return f'{x * 1000:.2g} ms' if x < 0.01 else f'{x * 1000:.0f} ms' if x < 1 else f'{x:.2f} s'


lines = ['| Case | Satellite | Reference | Passes compared | Worst AOS | Worst LOS | Worst peak time | Worst peak elevation | Passes found by one side only |',
         '|---|---|---|---|---|---|---|---|---|']
for key in dict.fromkeys((r['case'], r['sat'], r['reference']) for r in results):
    g = [r for r in results if (r['case'], r['sat'], r['reference']) == key]
    mx = lambda k: max((r[k] for r in g if r[k] is not None), default=None)  # noqa: E731
    miss = [m for r in g for m in r['missed']]
    ms = ', '.join(f"{w} ({du:.1f} s long)" for w, du in miss) or 'none'
    lines.append(f"| {key[0]} | {key[1]} | {key[2]} | {sum(r['n'] for r in g)} | {fs(mx('aos_s'))} | {fs(mx('los_s'))} | {fs(mx('tmax_s'))} | {fs(mx('maxel_deg'), 'deg')} | {ms} |")
by_mask = ['| Mask (60 s rows) | Stations | Passes compared | Worst AOS or LOS, same trajectory | Worst AOS or LOS, own orbit |', '|---|---|---|---|---|']
for m in sorted({r['mask_deg'] for r in results}):
    g = [r for r in results if r['mask_deg'] == m and r['output_step_s'] == 60]
    w = lambda lab: max((max(r['aos_s'], r['los_s']) for r in g if r['reference'] == lab and r['aos_s'] is not None), default=None)  # noqa: E731
    by_mask.append(f"| {m:g}° | {', '.join(sorted({r['station'] for r in g}))} | {sum(r['n'] for r in g if r['reference'] == 'same trajectory')} | "
                   f"{fs(w('same trajectory'))} | {fs(w(OWN))} |")
open(os.path.join(HERE, 'passes-table.md'), 'w').write('\n'.join(lines) + '\n\n' + '\n'.join(by_mask) + '\n')
print('\n'.join(lines) + '\n\n' + '\n'.join(by_mask))
