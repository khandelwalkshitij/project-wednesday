"""Checks the simulator's phasing plans against Orekit (SIM_128).

For every case in validation/phasing/ (written by export-phasing.mjs), Orekit flies the planned burns and the slot errors are
measured again, entirely from Orekit's trajectories:
  1. the reference satellite (the batch's mean orbit) is propagated by Orekit, and its mean motion (node to node) and node rate
     are fitted from Orekit's own osculating elements, the way the planner fits them;
  2. each satellite is propagated by Orekit from its start state with the planned burns as ImpulseManeuver events in the QSW
     frame (radial, along-track, cross-track);
  3. the slot is the Orekit reference shifted in time by the slot angle over the mean motion and turned about the pole by the node
     rate times that time; the slot error is the satellite's in-plane angle from the slot times the slot's radius, the worst over
     the orbit after the satellite's last burn, as in the simulator.
The simulator's own slot errors are then compared with Orekit's, satellite by satellite.

Reference set-up (as compare_orekit.py):
  - Orekit 13 (orekit_jpype), Dormand-Prince 8(5,3), absolute tolerance 1e-7 m / 1e-10 m/s, relative 1e-13.
  - Gravity: Holmes-Featherstone with only C20, C30, C40 from the simulator's J2, J3, J4, in Orekit's TIRF.
  - Drag: Orekit DragForce with the simulator's exponential density table (exported with each case), height from Orekit's
    geodetic conversion on WGS84, air co-rotating with the Earth. UT1 = UTC, no polar motion.
  - No mass change: the simulator holds mass constant (propellant is reported, not removed).
  - Leap seconds: tai-utc.dat generated from ERFA.

Usage: python3 validation/compare_phasing.py   (after node validation/export-phasing.mjs)
Needs: pip install orekit-jpype pyerfa numpy, and a Java 11+ runtime.
"""
import glob
import json
import math
import os
import time

import erfa
import numpy as np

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


CASES = [json.load(open(f)) for f in sorted(glob.glob(os.path.join(HERE, 'phasing', '[0-9]*.json')))]
write_leap_file()
import orekit_jpype as orekit  # noqa: E402

orekit.initVM()
from jpype import JImplements, JOverride, JArray, JDouble  # noqa: E402
from java.io import File  # noqa: E402
from org.orekit.data import DataContext, DirectoryCrawler  # noqa: E402

DataContext.getDefault().getDataProvidersManager().addProvider(DirectoryCrawler(File(DATA)))
from org.hipparchus.geometry.euclidean.threed import Vector3D  # noqa: E402
from org.hipparchus.ode.nonstiff import DormandPrince853Integrator  # noqa: E402
from org.orekit.attitudes import LofOffset  # noqa: E402
from org.orekit.bodies import OneAxisEllipsoid  # noqa: E402
from org.orekit.forces.drag import DragForce, IsotropicDrag  # noqa: E402
from org.orekit.forces.gravity import HolmesFeatherstoneAttractionModel  # noqa: E402
from org.orekit.forces.gravity.potential import GravityFieldFactory, TideSystem  # noqa: E402
from org.orekit.forces.maneuvers import ImpulseManeuver  # noqa: E402
from org.orekit.frames import EOPEntry, EopHistoryLoader, FramesFactory, ITRFVersion, LOFType  # noqa: E402
from org.orekit.models.earth.atmosphere import Atmosphere  # noqa: E402
from org.orekit.orbits import CartesianOrbit, KeplerianOrbit, OrbitType  # noqa: E402
from org.orekit.propagation import SpacecraftState  # noqa: E402
from org.orekit.propagation.events import DateDetector  # noqa: E402
from org.orekit.propagation.numerical import NumericalPropagator  # noqa: E402
from org.orekit.time import AbsoluteDate, TimeScalesFactory  # noqa: E402
from org.orekit.utils import IERSConventions, PVCoordinates  # noqa: E402

TT, UTC = TimeScalesFactory.getTT(), TimeScalesFactory.getUTC()


@JImplements(EopHistoryLoader)
class ZeroEop:                     # UT1 = UTC and no polar motion, as in the simulator's cases (dut1_s = 0)
    @JOverride
    def fillHistory(self, converter, history):
        for m in range(60000, 63000):
            date = AbsoluteDate(AbsoluteDate.MODIFIED_JULIAN_EPOCH, float(m * 86400), UTC)
            history.add(EOPEntry(m, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, ITRFVersion.ITRF_2020, date))


FramesFactory.clearEOPHistoryLoaders()
FramesFactory.addEOPHistoryLoader(IERSConventions.IERS_2010, ZeroEop())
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


def density_fn(table):
    def density(h_m):
        hk, i = max(0.0, h_m / 1000.0), 0
        for k, row in enumerate(table):
            if row[0] <= hk:
                i = k
        return table[i][1] * math.exp(-(hk - table[i][0]) / table[i][2])
    return density


@JImplements(Atmosphere)
class TableAtmosphere:
    def __init__(self, earth, density):
        self.earth, self.density = earth, density

    @JOverride
    def getFrame(self):
        return TIRF

    @JOverride
    def getDensity(self, date, position, frame):
        if isinstance(date, AbsoluteDate):
            h = self.earth.transform(position, frame, date).getAltitude()
            return 0.0 if h > 1.5e6 else self.density(h)
        raise NotImplementedError('field version not needed')

    @JOverride
    def getVelocity(self, date, position, frame):     # air co-rotating with the Earth (fixed in TIRF)
        if not isinstance(date, AbsoluteDate):
            raise NotImplementedError('field version not needed')
        body_pos = frame.getTransformTo(TIRF, date).transformPosition(position)
        return TIRF.getTransformTo(frame, date).transformPVCoordinates(PVCoordinates(body_pos, Vector3D.ZERO)).getVelocity()


def propagator(case, sat, burns):
    P = case['parent']
    atol = JArray(JDouble)([1e-7] * 3 + [1e-10] * 3 + [1e-6])
    prop = NumericalPropagator(DormandPrince853Integrator(1e-6, 120.0, atol, JArray(JDouble)([1e-13] * 7)))
    prop.setOrbitType(OrbitType.CARTESIAN)
    d0 = date_of(case['tt0'])
    y = sat['state']
    pv = PVCoordinates(Vector3D(*map(float, y[:3])), Vector3D(*map(float, y[3:6])))
    prop.setInitialState(SpacecraftState(CartesianOrbit(pv, GCRF, d0, float(P['mu']))).withMass(float(sat['mass'])))
    prop.addForceModel(HolmesFeatherstoneAttractionModel(TIRF, zonal_provider(P)))
    if case['drag']:
        body = OneAxisEllipsoid(P['a'], P['f'], TIRF)
        prop.addForceModel(DragForce(TableAtmosphere(body, density_fn(case['atmo'])), IsotropicDrag(float(sat['area']), float(sat['cd']))))
    for b in burns:
        prop.addEventDetector(ImpulseManeuver(DateDetector(d0.shiftedBy(float(b['t']))), LofOffset(GCRF, LOFType.QSW), Vector3D(*map(float, b['dv'])), 1e30))
    return prop, d0


def pv_of(st):
    pv = st.getPVCoordinates(GCRF)
    p, v = pv.getPosition(), pv.getVelocity()
    return np.array([p.getX(), p.getY(), p.getZ(), v.getX(), v.getY(), v.getZ()])


def wrap_pi(x):
    return math.atan2(math.sin(x), math.cos(x))


def in_plane_angle(s, p):
    r = s[:3] / np.linalg.norm(s[:3])
    h = np.cross(s[:3], s[3:6])
    h /= np.linalg.norm(h)
    t = np.cross(h, r)
    return math.atan2(float(np.dot(p, t)), float(np.dot(p, r)))


def fmt(m):
    return f'{m * 1000:.0f} mm' if m < 1 else f'{m:.2f} m'


results, t_start = [], time.time()
for case in CASES:
    R = case['reference']
    # 1. the reference in Orekit, its mean motion and node rate fitted from osculating elements on the planner's grid
    ref = {'state': R['state'], 'mass': R['mass'], 'cd': R['cd'], 'area': R['area'] if R['area'] is not None else 1.0}
    prop, d0 = propagator(case, ref, [])
    gen = prop.getEphemerisGenerator()
    prop.propagate(d0.shiftedBy(float(R['span'])))
    eph = gen.getGeneratedEphemeris()
    n_rows = int(math.floor(R['span'] / R['step'] + 1e-9)) + 1
    ts, us, os_ = [], [], []
    prev_u = prev_o = None
    for k in range(n_rows):
        t = k * R['step']
        o = KeplerianOrbit(eph.propagate(d0.shiftedBy(t)).getOrbit())
        u, om = o.getPerigeeArgument() + o.getTrueAnomaly(), o.getRightAscensionOfAscendingNode()
        if prev_u is not None:
            u, om = prev_u + wrap_pi(u - prev_u), prev_o + wrap_pi(om - prev_o)
        ts.append(t)
        us.append(u)
        os_.append(om)
        prev_u, prev_o = u, om
    n_bar, d_omega = np.polyfit(ts, us, 1)[0], np.polyfit(ts, os_, 1)[0]
    T = 2 * math.pi / n_bar

    def slot_state(ang, t):
        tau = wrap_pi(ang) / n_bar
        y = pv_of(eph.propagate(d0.shiftedBy(t + tau)))
        c, s = math.cos(-d_omega * tau), math.sin(-d_omega * tau)
        rot = np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])
        return np.concatenate([rot @ y[:3], rot @ y[3:6]])

    # 2. and 3. each satellite with its planned burns, and its slot error over the orbit after its last burn
    for sat in case['sats']:
        rows = np.array(sat['rows'])
        prop, d0 = propagator(case, sat, sat['burns'])
        worst, dpos = 0.0, 0.0
        for r in rows:
            y = pv_of(prop.propagate(d0.shiftedBy(float(r[0]))))
            cs = slot_state(sat['slot_rad'], float(r[0]))
            worst = max(worst, abs(in_plane_angle(cs, y[:3]) * np.linalg.norm(cs[:3])))
            dpos = max(dpos, float(np.linalg.norm(y[:3] - r[1:4])))
        res = {'case': case['name'], 'sat': sat['name'], 'burns': len(sat['burns']), 'dv_total_m_s': sat['dv_total'], 'tolerance_m': case['tolerance_m'],
               'sim_slot_error_m': sat['slot_error_m'], 'orekit_slot_error_m': worst, 'diff_m': abs(worst - sat['slot_error_m']),
               'max_position_diff_m': dpos, 'mean_motion_rel_diff': abs(n_bar - R['meanMotion']) / R['meanMotion'], 'node_rate_diff_deg_per_day': abs(d_omega - R['nodeRate']) * 180 / math.pi * 86400}
        results.append(res)
        print(f"{case['name'][:52]:52s} {sat['name']:5s} dv {sat['dv_total']:7.3f} m/s  slot error sim {sat['slot_error_m']:7.1f} m  Orekit {worst:7.1f} m  diff {fmt(res['diff_m']):>8s}"
              f"  position diff {fmt(dpos):>8s}  ({time.time() - t_start:.0f} s)", flush=True)

two = json.load(open(os.path.join(HERE, 'phasing', 'two-body.json')))
out = {'date': time.strftime('%Y-%m-%d'), 'results': results, 'two_body': two,
       'worst_diff_m': max(r['diff_m'] for r in results), 'worst_position_diff_m': max(r['max_position_diff_m'] for r in results),
       'worst_two_body_rel': max(abs(q['rel']) for q in two)}
json.dump(out, open(os.path.join(HERE, 'phasing-results.json'), 'w'), indent=1)

lines = ['| Case | Satellites | Total delta-v | Worst slot error, simulator | Worst slot error, Orekit | Largest difference | Largest position difference |', '|---|---|---|---|---|---|---|']
for name in dict.fromkeys(r['case'] for r in results):
    g = [r for r in results if r['case'] == name]
    lines.append(f"| {name} | {len(g)} | {sum(r['dv_total_m_s'] for r in g):.2f} m/s | {max(r['sim_slot_error_m'] for r in g):.1f} m | {max(r['orekit_slot_error_m'] for r in g):.1f} m |"
                 f" {fmt(max(r['diff_m'] for r in g))} | {fmt(max(r['max_position_diff_m'] for r in g))} |")
open(os.path.join(HERE, 'phasing-table.md'), 'w').write('\n'.join(lines) + '\n')
print('\n'.join(lines))
print(f"\nworst slot-error difference {fmt(out['worst_diff_m'])}; worst position difference {fmt(out['worst_position_diff_m'])};"
      f" two-body |dv t / ((2/3) a dtheta) - 1| at most {out['worst_two_body_rel']:.1e}")
