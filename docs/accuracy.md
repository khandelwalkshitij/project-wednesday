# Accuracy and limits

How far the results can be trusted, and how to choose an integration step. The numbers come from the test suite (`npm test`) and from two comparisons with Orekit, an independent flight-dynamics library: [each model in isolation](benchmark-orekit.md), and [every example config in the app](../README.md#validation-against-orekit).

Two kinds of error matter. **Numerical error** is how far the integrator is from the exact solution of the simulator's own equations; the step setting controls it, and the table below shows how much. **Model error** is how far those equations are from the real world: an exponential atmosphere instead of the real one, no tesseral gravity and so on. For anything below 1,000 km, model error is usually far larger, especially drag.

## What was checked

| Part | Checked against | Agreement |
|---|---|---|
| J2-J4 gravity and integrators | Orekit, 1 to 3 days in LEO, SSO and Molniya orbits | 0.6 to 2.6 mm with DOP853 at rtol 1e-12 |
| DOP853 integrator | SciPy's DOP853 (same step count), an analytic Kepler orbit | 0.2 mm after 10 orbits |
| SGP4/SDP4 for TLEs | Vallado's verification vectors; Orekit | 0.1 mm (vectors); 0.03 mm in TEME (Orekit) |
| TLE to inertial state | SGP4 with ERFA's TEME to GCRF | under 0.1 m. Orekit's TEME definition differs by up to 10 m in GCRF. |
| NRLMSISE-00 density | NRL's original Fortran; Orekit with the same space weather | 8e-5 relative; 1.3e-5 relative |
| Drag runs (NRLMSISE-00, 400 km, 1 day) | Orekit | 5 mm on a quiet day, 0.2 m on the May 2024 storm day |
| Sun and Moon gravity | Orekit (30 days in GEO); the textbook GEO tilt rate | 1.2 cm; 0.95° a year in 2026 |
| Moon position | ERFA `eraMoon98` | under 1 mm (the model itself is good to about 6 km) |
| Earth orientation | ERFA's full IAU 2006/2000A (`c2t06a`) | 7.5 mm at the surface |
| Ground-station positions and elevation | ERFA `gd2gc` | 1.3 nm in position; 3e-8° in elevation |
| Ground-station passes | Orekit `TopocentricFrame` and `ElevationDetector`, 374 passes | under 1 ms in AOS and LOS with 60 s rows (table below) |
| Phasing plans (burns flown, slots rebuilt) | Orekit `ImpulseManeuver`, 24 satellites in 4 cases (table below) | slot errors within 0.19 m; positions within 0.8 m at rtol 1e-10 |
| Time scales (UTC, TAI, TT, TDB, GPS) | ERFA | 0.12 µs |
| Energy bookkeeping | every run reports it | relative energy drift typically 1e-9 or less |

## Choosing a step

Position error after one day, against DOP853 at rtol 1e-13 (which matches Orekit to millimetres). Produced by `node tools/step-table.mjs`.

| Orbit, 1 day | RK4 1 s | RK4 5 s | RK4 10 s | RK4 30 s | RK4 60 s | RK4 120 s | DOP853 1e-8 | DOP853 1e-10 | DOP853 1e-12 |
|---|---|---|---|---|---|---|---|---|---|
| LEO 400 km | < 1 mm | 2.4 cm | 51 cm | 82 m | 2.3 km | 68 km | 1.9 m (250 steps) | 0.44 cm (447 steps) | < 1 mm (798 steps) |
| LEO 400 km, drag + SRP | 1.1 cm | 4.1 cm | 59 cm | 86 m | 2.4 km | 69 km | 1.7 m (269 steps) | 1.9 cm (487 steps) | 0.15 cm (836 steps) |
| SSO 800 km | < 1 mm | 1.5 cm | 32 cm | 49 m | 1.4 km | 40 km | 1.7 m (230 steps) | 0.44 cm (411 steps) | < 1 mm (734 steps) |
| Molniya (e = 0.72) | < 1 mm | 3.2 cm | 53 cm | 50 m | 950 m | 20 km | 21 m (58 steps) | 49 cm (92 steps) | 0.32 cm (154 steps) |
| GEO | < 1 mm | < 1 mm | < 1 mm | < 1 mm | 0.24 cm | 3.8 cm | 84 cm (21 steps) | 0.83 cm (34 steps) | < 1 mm (56 steps) |

RK4 at 1 day takes 86,400 / step steps, so 8,640 at 10 s. Errors grow roughly in proportion to run length, mostly along the track.

- **For most runs, use DOP853 at rtol 1e-10, atol 1e-6.** Centimetres a day or better in LEO, in a few hundred steps.
- **For reference runs or comparisons, use rtol 1e-12.**
- **With RK4,** 10 s is fine for LEO pictures and charts (tens of centimetres a day). Use 1 to 5 s for precise work. For eccentric orbits the step must suit perigee, not the average: the Molniya row shows this. GEO is forgiving even at 60 s.
- **With drag and SRP, RK4 cannot do better than about 1 cm a day** in LEO however small the step, because the shadow boundary and space-weather changes fall inside its steps. DOP853 lands on them and keeps converging.

## Ground-station passes

Pass times were checked against Orekit's `TopocentricFrame`, `ElevationDetector` and `ElevationExtremumDetector` (`validation/compare_passes.py`). There were four 3-day cases with six stations each:

- **Stations:** Svalbard and McMurdo near the poles, Quito on the equator with a 0° mask, Hanle at 4.5 km with a 30° mask, a 15 km platform, and Bangalore.
- **Earth orientation:** UT1 − UTC of 0 and 0.5 s, given to Orekit through its own Earth-orientation history.
- **Output steps:** 60 s and 300 s rows.

Orekit found the passes twice: once on the simulator's own trajectory, and once on its own J2–J4 propagation from the same start. "Same trajectory" means an Orekit ephemeris built from the simulator's rows. Every simulator pass matched an Orekit pass, and neither side found a pass the other missed. Passes cut by the start or end of the run are left out.

| Case | Satellite | Output step | Passes | Worst AOS | Worst LOS | Worst peak time | Worst peak elevation |
|---|---|---|---|---|---|---|---|
| Low orbits, UT1 = UTC | SSO 550 km | 60 s | 113 | 0.42 ms | 0.58 ms | 2.9 ms | 1.6e-5° |
| Low orbits, UT1 = UTC | 420 km, 51.6° | 60 s | 48 | 0.33 ms | 0.31 ms | 3 ms | 2.5e-5° |
| Low orbits, UT1 = UTC + 0.5 s | SSO 550 km | 60 s | 115 | 0.41 ms | 0.38 ms | 2.8 ms | 1.6e-5° |
| Low orbits, UT1 = UTC + 0.5 s | 420 km, 51.6° | 60 s | 47 | 0.25 ms | 0.24 ms | 2.1 ms | 2.4e-5° |
| Molniya and MEO | Molniya | 60 s | 23 | 0.93 ms | 0.96 ms | 16 ms | 1.6e-5° |
| Molniya and MEO | MEO 20,200 km | 60 s | 28 | 0.048 ms | 0.041 ms | 20 ms | 2.2e-8° |
| Low orbits, 300 s rows | SSO 550 km | 300 s | 113 | 217 ms | 291 ms | 224 ms | 0.010° |
| Low orbits, 300 s rows | 420 km, 51.6° | 300 s | 48 | 264 ms | 152 ms | 249 ms | 0.016° |

The table gives the worse of the two Orekit references. With 60 s rows they differ only for the Molniya orbit, where Orekit's own orbit moves the times by under 1 ms. By mask (60 s rows), the worst AOS or LOS is:

| Mask | 0° | 5° | 10° | 30° |
|---|---|---|---|---|
| Worst AOS or LOS | 0.93 ms | 0.96 ms | 0.94 ms | 0.89 ms |

- **Peak times** differ by milliseconds because elevation is flat at the top of a pass. The peak elevation itself agrees to 1e-5°.
- **UT1 check:** run against Orekit with UT1 − UTC wrongly set to 0, the 0.5 s case is off by up to 220 ms. The sub-millisecond agreement therefore includes the Earth rotation.
- **Choosing an output step:** the error comes almost entirely from interpolating between output rows. Against passes found on 1 s rows, it is 0.2 ms at 60 s, 4 ms at 120 s and up to 0.3 s at 300 s. Above 300 s the run warns.

## Phasing

The phasing plans were checked against Orekit (`validation/export-phasing.mjs`, then `validation/compare_phasing.py`). Orekit flew each planned burn as an `ImpulseManeuver` in the QSW frame, using the same J2–J4 field and the same exponential drag table. Orekit also propagated the reference satellite itself, and the slots and slot errors were rebuilt entirely from Orekit's trajectories: its mean motion and node rate came from Orekit's own osculating elements. The four cases cover 24 satellites:

| Case | Satellites | Total delta-v | Worst slot error, simulator | Worst slot error, Orekit | Largest difference | Largest position difference |
|---|---|---|---|---|---|---|
| J2-J4, 550 km, 53 deg, six satellites, 5 days | 6 | 102.78 m/s | 110.1 m | 110.1 m | 14 mm | 411 mm |
| J2-J4, 550 km sun-synchronous, eight satellites, raise only, 7 days | 8 | 170.80 m/s | 77.4 m | 77.5 m | 34 mm | 787 mm |
| J2-J4 + drag, 450 km, 53 deg, six satellites, 5 days, 100 m tolerance | 6 | 101.10 m/s | 49.9 m | 49.9 m | 50 mm | 467 mm |
| J2-J4 + drag, 400 km, 51.6 deg, four satellites at explicit slots, 3 days | 4 | 76.37 m/s | 71.1 m | 71.1 m | 192 mm | 323 mm |

- **Slot errors agree to 19 cm or better,** against a requirement of 10 m. The slot errors themselves (10 to 110 m) are set by the planner's tolerance, not by the propagation.
- **Positions differ by up to 0.79 m after 3 to 7 days.** This is the simulator's DOP853 at rtol 1e-10. A single satellite with no burns differs from Orekit by the same 0.4 m after 5 days, and by 3 mm at rtol 1e-12, with or without a 30 m/s burn.
- **Two-body check:** on a uniform sphere, total delta-v times drift time matches (2/3) a Δθ to within 2.3e-05 for 9 satellites. They moved 90 and 180° over 2, 5 and 10 days, at 600 and 1,200 km. Every two-body plan is in its slot to within 10 m after at most one refinement step.

## Limits

- **Gravity:** zonal terms J2 to J4 only. Tesseral harmonics are left out; in LEO they cause metres to tens of metres of difference over a day.
- **Atmosphere:** the exponential table has no solar activity, so drag can be off by a factor of several. NRLMSISE-00 follows solar activity, but empirical models typically have 10 to 20% density errors, more in storms. The bundled space-weather table is measured to 20 July 2025; after that it uses CelesTrak's predictions (Ap = 15 where none is predicted), and the run warns.
- **Sun and Moon positions:** analytic, not JPL DE440. The Moon is good to about 6 km and the Sun to about 30 arcseconds (10,000 km). That is plenty for their gravity and for SRP, but not where precise Sun or Moon positions themselves matter.
- **Shadow:** a cylinder with no penumbra, so eclipse entry and exit times are off by up to several seconds.
- **Earth orientation:** no polar motion (about 10 m at the surface), and UT1 is UTC plus a fixed `dut1_s`. UT1 - UTC is always within 0.9 s, which is up to about 400 m of ground position at the equator if left at 0. Inertial positions, and the orbit itself, are hardly affected; ground tracks and longitudes are.
- **TLEs:** SGP4 sets the starting state; the simulator's own forces carry it from there, so the trajectory drifts from what SGP4 would predict. Measured after one day: 0.25 to 12 km for LEO TLEs, about 170 km for a Molniya TLE (SDP4 includes lunisolar and resonance terms that a short run here does not reproduce from a single state). TLEs themselves are typically good to about a kilometre at their epoch.
- **Ground stations:** geometric elevation, no refraction (about 0.5° at the horizon, so about 10 s on each end of a low-orbit pass at a 0° mask), no terrain, no antenna slew limits, no range or Sun-angle constraints. A station is a point on the WGS84 ellipsoid.
- **Re-entry:** a satellite is stopped at 80 km. Below that neither the models nor a point mass are meaningful.
- **Burns** are instantaneous. Long burns lose a little efficiency in reality that is not modelled.
- **Phasing** keeps each satellite in one plane and does not hold slots after the campaign: the drift left after the last burn (tens of metres a day in the cases above) grows until station-keeping, which is not modelled. Mass stays constant, so propellant is reported but does not lighten the satellite.
- **Not modelled:** attitude, solar panels or any shape beyond a single area, gravity between satellites, mesh-shaped bodies, relativity, Earth tides.
- **Size:** up to 100 satellites and 1,500,000 output rows per run.
