# Config reference

A run is described by one JSON config. The JSON box in the app ("Edit config as JSON") is the source of truth, and the setup form edits it. The same config is written into every `plan.csv`, so a run can be repeated exactly. Every example on this page is a complete config: paste it into the JSON box and press Run. The test suite runs each one.

Before a run, the whole config is checked and every problem is listed by field name. Warnings (a coarse step, predicted space weather and so on) are listed too, but do not stop the run.

## Field summary

| Field | Meaning |
|---|---|
| `parent` | Required. `{"shape": "earth_default"}`, or `{"shape": "sphere_uniform", "radius_m", "density_kg_m3", "rotation": {...}}` for a uniform body. [Details](#parent) |
| `earth_orientation.dut1_s` | Optional, Earth only. UT1 minus UTC in seconds, -0.9 to 0.9. Default 0. |
| `start_epoch` | Required. `"YYYY-MM-DDThh:mm:ss.sss SCALE"`, SCALE one of UTC, TAI, TT, TDB, GPS. |
| `duration` or `end_epoch` | One of them. Seconds, or an ISO 8601 duration such as `"P1DT6H"`; or an end epoch in the start_epoch format. |
| `integrator` | Required. `{"type": "rk4", "time_step_s": 10}` (fixed step) or `{"type": "dop853", "rtol": 1e-10, "atol": 1e-6}` (adaptive; optional `max_step_s`, `initial_step_s`). [Details](#integrator) |
| `output_step_s` | Required. Spacing of rows in plan.csv, independent of the integration step. |
| `force_model` | Optional; gravity is always on. `"gravity_only"`, or an object with `drag`, `srp`, `third_body`, `atmosphere`, `space_weather`. [Details](#force_model) |
| `satellites` | Required. `count`, `mass_kg`, `cd`, `cr`, `area_m2`, `names` or `name_prefix`, and `orbits` or `pattern`. [Details](#satellites) |
| `satellites.orbits[ ]` | One per satellite: `"keplerian"`, `"cartesian"` or `"tle"`, each able to override `mass_kg`, `cd`, `cr`, `area_m2`. [Details](#orbits) |
| `satellites.pattern` | Instead of `orbits`: a Walker constellation or a train. [Details](#pattern) |
| `maneuvers[ ]` | Optional impulsive burns: `{"sat", "t_s" or "epoch", "dv_m_s": [a, b, c], "frame": "lvlh" or "inertial"}`. [Details](#maneuvers) |
| `ground_stations[ ]` | Optional, Earth only, up to 50. `{"name", "lat_deg", "lon_deg", "alt_m", "min_elevation_deg"}`. Finds every pass of every satellite and reports pass statistics. [Details](#ground_stations) |
| `phasing` | Optional. Spreads a batch of satellites in one orbit plane into slots with drift-orbit burns, and reports the delta-v budget. `{"satellites", "slots", "assignment", "strategy", "max_days", "dv_cap_m_s", "slot_tolerance_m", "propulsion", "trade"}`. [Details](#phasing) |

## A minimal config

One satellite in a 500 km orbit around Earth for a day, with the fixed-step integrator:

```json
{
  "parent": { "shape": "earth_default" },
  "start_epoch": "2026-11-10T06:30:00.000 UTC",
  "duration": "P1D",
  "integrator": { "type": "rk4", "time_step_s": 10 },
  "output_step_s": 60,
  "satellites": {
    "count": 1,
    "mass_kg": 100,
    "orbits": [
      { "type": "keplerian", "a_m": 6878137, "e": 0.001, "i_deg": 53, "raan_deg": 0, "argp_deg": 0, "ta_deg": 0 }
    ]
  }
}
```

## parent

| Field | Type and limits | Notes |
|---|---|---|
| `shape` | `"earth_default"` or `"sphere_uniform"` | `"custom"` (a mesh body) is not available in this build. |
| `radius_m` | number > 0 | `sphere_uniform` only. |
| `density_kg_m3` | number > 0 | `sphere_uniform` only. μ = G × mass follows from radius and density. |
| `rotation.spin_period_s` | number > 0 | `sphere_uniform` only. |
| `rotation.pole_ra_deg` | number | Right ascension of the spin pole, in ICRF. |
| `rotation.pole_dec_deg` | -90 to 90 | Declination of the spin pole. |
| `rotation.prime_meridian_deg` | number | Rotation angle W of the prime meridian at the start epoch. |

`earth_default` takes no other fields. It is the WGS84 ellipsoid with J2 to J4, Earth rotation, an atmosphere and a dipole magnetic field (shown in the telemetry). `earth_orientation: {"dut1_s": ...}` sets UT1 minus UTC for Earth.

A small asteroid-like body, with a satellite 1 km from its centre:

```json
{
  "parent": {
    "shape": "sphere_uniform", "radius_m": 250, "density_kg_m3": 1900,
    "rotation": { "spin_period_s": 15480, "pole_ra_deg": 0, "pole_dec_deg": 90, "prime_meridian_deg": 0 }
  },
  "start_epoch": "2026-11-10T06:30:00.000 UTC",
  "duration": "P1D",
  "integrator": { "type": "rk4", "time_step_s": 10 },
  "output_step_s": 300,
  "satellites": {
    "count": 1,
    "mass_kg": 10,
    "names": ["PROBE"],
    "orbits": [
      { "type": "keplerian", "a_m": 1000, "e": 0, "i_deg": 30, "raan_deg": 0, "argp_deg": 0, "ta_deg": 0 }
    ]
  }
}
```

## Time

| Field | Type and limits | Notes |
|---|---|---|
| `start_epoch` | `"YYYY-MM-DDThh:mm:ss.sss SCALE"` | SCALE is UTC, TAI, TT, TDB or GPS. Years 1900 to 2200; UTC from 1972 on. A seconds value of 60 is allowed only in UTC during a leap second. |
| `duration` | number of seconds > 0, or ISO 8601 | `"P1D"`, `"PT6H"`, `"P1DT6H30M"`, `"P2W"`; decimals are allowed. |
| `end_epoch` | epoch, same format as `start_epoch` | Must be after the start. Give `duration` or `end_epoch`, not both. The run length is measured in TT, so an end epoch in TDB can fall a few microseconds short of a whole number of output steps. |
| `output_step_s` | number > 0 | Rows are written at the start and every `output_step_s` after it. A run may write at most 1,500,000 rows in total. |

A run given by start and end epochs in TT, with a UT1 correction:

```json
{
  "parent": { "shape": "earth_default" },
  "earth_orientation": { "dut1_s": 0.05 },
  "start_epoch": "2026-11-10T06:30:00.000 TT",
  "end_epoch": "2026-11-10T18:30:00.000 TT",
  "integrator": { "type": "rk4", "time_step_s": 10 },
  "output_step_s": 120,
  "satellites": {
    "count": 1,
    "mass_kg": 100,
    "orbits": [
      { "type": "keplerian", "a_m": 7078137, "e": 0.001, "i_deg": 98.2, "raan_deg": 120, "argp_deg": 0, "ta_deg": 0 }
    ]
  }
}
```

## integrator

| Field | Type and limits | Notes |
|---|---|---|
| `type` | `"rk4"` or `"dop853"` | |
| `time_step_s` | number > 0 | `rk4` only. A step above 25% of an orbit's period is rejected; above 5% gives a warning. |
| `rtol` | 1e-13 to below 1 | `dop853` only. Allowed error per step as a fraction of each value. 1e-10 is a good default; 1e-12 for reference runs. |
| `atol` | number > 0 | `dop853` only. Allowed absolute error per step, in metres for position and m/s for velocity. 1e-6 suits most runs. |
| `max_step_s` | number > 0 | `dop853`, optional. Caps the step. Default: no cap. |
| `initial_step_s` | number > 0 | `dop853`, optional. Default: chosen automatically. |

RK4 runs at most 300 million satellite-steps; DOP853 stops with an error if it would need more, or if its step becomes too small to make progress. [Accuracy and limits](accuracy.md#choosing-a-step) has a table of the error each setting gives.

A Molniya orbit with the adaptive integrator, which takes small steps at perigee and large ones at apogee:

```json
{
  "parent": { "shape": "earth_default" },
  "start_epoch": "2026-11-10T06:30:00.000 UTC",
  "duration": "P2D",
  "integrator": { "type": "dop853", "rtol": 1e-10, "atol": 1e-6, "max_step_s": 600 },
  "output_step_s": 300,
  "satellites": {
    "count": 1,
    "mass_kg": 1500,
    "names": ["MOLNIYA-1"],
    "orbits": [
      { "type": "keplerian", "a_m": 26600000, "e": 0.72, "i_deg": 63.4, "raan_deg": 40, "argp_deg": 270, "ta_deg": 0 }
    ]
  }
}
```

## force_model

Gravity is always on. Leave `force_model` out, or set it to `"gravity_only"`, for gravity alone. Every other force needs `parent.shape` `"earth_default"`.

| Field | Type | Notes |
|---|---|---|
| `drag` | true or false | Atmospheric drag below 1,500 km; re-entry is declared at 80 km. Needs an area (`satellites.area_m2` or per orbit). Cd defaults to 2.2. |
| `atmosphere` | `"exponential"` or `"nrlmsise00"` | Needs `drag: true`. Default `"exponential"`. |
| `space_weather` | `{"f107", "f107a", "ap"}` | Needs `"atmosphere": "nrlmsise00"`. Any subset: F10.7 and its 81-day mean (above 0, at most 1000), daily Ap (0 to 400). What is left out comes from the bundled table. Fixing `ap` uses the daily-Ap form of the model. |
| `srp` | true or false | Solar radiation pressure with a cylindrical shadow. Needs an area. Cr defaults to 1.8. `solar_drag` is accepted as another name. |
| `third_body` | true or false | Sun and Moon gravity. |

Drag with NRLMSISE-00 during the May 2024 storm, using the bundled space-weather table:

```json
{
  "parent": { "shape": "earth_default" },
  "start_epoch": "2024-05-10T12:00:00.000 UTC",
  "duration": "P1D",
  "integrator": { "type": "dop853", "rtol": 1e-10, "atol": 1e-6 },
  "output_step_s": 300,
  "force_model": { "drag": true, "atmosphere": "nrlmsise00" },
  "satellites": {
    "count": 1,
    "mass_kg": 100,
    "cd": 2.2,
    "area_m2": 1,
    "orbits": [
      { "type": "keplerian", "a_m": 6778137, "e": 0.0005, "i_deg": 51.6, "raan_deg": 10, "argp_deg": 0, "ta_deg": 0 }
    ]
  }
}
```

The same model with fixed solar and geomagnetic activity, and SRP with a Cr that ramps from 1.8 to 2.0 over the first day (a sail deploying, say). Cr between schedule entries is interpolated linearly and held flat outside them:

```json
{
  "parent": { "shape": "earth_default" },
  "start_epoch": "2026-11-10T06:30:00.000 UTC",
  "duration": "P2D",
  "integrator": { "type": "rk4", "time_step_s": 10 },
  "output_step_s": 300,
  "force_model": { "drag": true, "srp": true, "atmosphere": "nrlmsise00", "space_weather": { "f107": 120, "f107a": 120, "ap": 12 } },
  "satellites": {
    "count": 1,
    "mass_kg": 50,
    "cd": 2.2,
    "area_m2": 2,
    "cr": [[0, 1.8], { "epoch": "2026-11-11T06:30:00.000 UTC", "cr": 2.0 }],
    "orbits": [
      { "type": "keplerian", "a_m": 6928137, "e": 0.001, "i_deg": 97.6, "raan_deg": 80, "argp_deg": 0, "ta_deg": 0 }
    ]
  }
}
```

A geostationary satellite with Sun and Moon gravity, where they are the main perturbation:

```json
{
  "parent": { "shape": "earth_default" },
  "start_epoch": "2026-11-10T06:30:00.000 UTC",
  "duration": "P30D",
  "integrator": { "type": "dop853", "rtol": 1e-10, "atol": 1e-6 },
  "output_step_s": 3600,
  "force_model": { "third_body": true },
  "satellites": {
    "count": 1,
    "mass_kg": 3000,
    "names": ["GEO-1"],
    "orbits": [
      { "type": "keplerian", "a_m": 42164000, "e": 0.0002, "i_deg": 0.05, "raan_deg": 20, "argp_deg": 0, "ta_deg": 0 }
    ]
  }
}
```

## satellites

| Field | Type and limits | Notes |
|---|---|---|
| `count` | integer 1 to 100 | May be left out when it follows from `orbits` or a Walker pattern. |
| `mass_kg` | above 0, at most 10,000 | Shared mass. Required here or on every orbit. |
| `cd` | number > 0 | Drag coefficient. Default 2.2. |
| `cr` | number above 0, at most 3, or a schedule | Reflectivity coefficient (1 absorbs all light, 2 is a mirror). Default 1.8. A schedule is a list of `[t_s, cr]`, `{"t_s", "cr"}` or `{"epoch", "cr"}` entries. |
| `area_m2` | number > 0 | Cross-section for drag and SRP. Required when either is on. |
| `names` | list of `count` names | Unique, non-empty, without commas, quotes, #, ; or =. |
| `name_prefix` | text | Instead of `names`: satellites are called PREFIX-01, PREFIX-02 and so on. Default `"SAT"`. |
| `orbits` | list of `count` orbits | See below. |
| `pattern` | Walker or train | Instead of `orbits`. See below. |

### orbits

| Type | Fields | Notes |
|---|---|---|
| `"keplerian"` | `a_m` (> 0), `e` (0 to below 1), `i_deg` (0 to 180), `raan_deg`, `argp_deg`, `ta_deg` | Osculating elements in the parent's inertial frame at the start epoch. |
| `"cartesian"` | `r_m: [x, y, z]`, `v_m_s: [vx, vy, vz]` | Inertial position and velocity at the start epoch. |
| `"tle"` | `line1`, `line2` | Earth only. Checksums are checked. SGP4 gives the state at the start epoch; the simulator's own force model takes it from there. |

Every orbit may also give its own `mass_kg`, `cd`, `cr` and `area_m2`, overriding the shared values. A satellite may not start below the surface, or below 80 km when drag is on.

Three satellites from Keplerian elements, a state vector and a TLE, two with their own properties:

```json
{
  "parent": { "shape": "earth_default" },
  "start_epoch": "2026-10-28T00:00:00.000 UTC",
  "duration": "PT12H",
  "integrator": { "type": "rk4", "time_step_s": 10 },
  "output_step_s": 120,
  "force_model": { "drag": true },
  "satellites": {
    "count": 3,
    "mass_kg": 150,
    "area_m2": 1.5,
    "names": ["KEP-1", "STATE-1", "ISS-LIKE"],
    "orbits": [
      { "type": "keplerian", "a_m": 6928137, "e": 0, "i_deg": 53, "raan_deg": 0, "argp_deg": 0, "ta_deg": 0, "cd": 2.4 },
      { "type": "cartesian", "r_m": [6878137, 0, 0], "v_m_s": [0, 4612.5, 6038.2], "mass_kg": 80, "area_m2": 0.5 },
      { "type": "tle",
        "line1": "1 25544U 98067A   26300.50000000  .00016717  00000-0  10270-3 0  9991",
        "line2": "2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.50125391 56316" }
    ]
  }
}
```

### pattern

**Walker delta** (`"type": "walker"`): `t` satellites (1 to 100) in `p` evenly spaced planes (`p` must divide `t`), phasing `f` from 0 to p - 1 (default 0), all at `a_m` and `i_deg`. Optional `e` (default 0), `raan0_deg`, `ta0_deg` and `argp_deg` (default 0). Plane k has RAAN `raan0_deg` + 360k/p; satellite j in it has true anomaly `ta0_deg` + 360j/(t/p) + 360fk/t. `count`, if given, must equal `t`.

```json
{
  "parent": { "shape": "earth_default" },
  "start_epoch": "2026-11-10T06:30:00.000 UTC",
  "duration": "PT6H",
  "integrator": { "type": "rk4", "time_step_s": 10 },
  "output_step_s": 120,
  "satellites": {
    "mass_kg": 260,
    "name_prefix": "WALKER",
    "pattern": { "type": "walker", "a_m": 6928137, "i_deg": 53, "t": 24, "p": 3, "f": 1 }
  }
}
```

**Train** (`"type": "train"`): `count` satellites in one base orbit (Keplerian fields), each offset from the one before by exactly one of `raan_deg`, `ta_deg` or `along_track_m` (an arc length along the orbit, converted to true anomaly at the base orbit's semi-major axis).

```json
{
  "parent": { "shape": "earth_default" },
  "start_epoch": "2026-11-10T06:30:00.000 UTC",
  "duration": "PT6H",
  "integrator": { "type": "rk4", "time_step_s": 10 },
  "output_step_s": 60,
  "satellites": {
    "count": 4,
    "mass_kg": 100,
    "name_prefix": "TRAIN",
    "pattern": {
      "type": "train",
      "base": { "a_m": 6878137, "e": 0.001, "i_deg": 97.4, "raan_deg": 30, "argp_deg": 0, "ta_deg": 0 },
      "offset": { "along_track_m": 50000 }
    }
  }
}
```

## maneuvers

A list of impulsive burns, each applied at its exact time.

| Field | Type and limits | Notes |
|---|---|---|
| `sat` | a satellite name | |
| `t_s` or `epoch` | seconds after the start (0 or more), or an epoch | One of them. The burn must fall inside the run. |
| `dv_m_s` | three numbers, m/s | For `"lvlh"`: radial, along-track, cross-track. For `"inertial"`: x, y, z in the inertial frame. |
| `frame` | `"lvlh"` or `"inertial"` | Default `"lvlh"`. |

Two satellites in a train; one raises its orbit with two along-track burns, then makes a small inertial correction:

```json
{
  "parent": { "shape": "earth_default" },
  "start_epoch": "2026-11-10T06:30:00.000 UTC",
  "duration": "P1D",
  "integrator": { "type": "rk4", "time_step_s": 10 },
  "output_step_s": 60,
  "satellites": {
    "count": 2,
    "mass_kg": 100,
    "names": ["CHASER", "TARGET"],
    "pattern": {
      "type": "train",
      "base": { "a_m": 6778137, "e": 0, "i_deg": 51.6, "raan_deg": 0, "argp_deg": 0, "ta_deg": 0 },
      "offset": { "ta_deg": 2 }
    }
  },
  "maneuvers": [
    { "sat": "CHASER", "t_s": 3600, "dv_m_s": [0, 1.5, 0] },
    { "sat": "CHASER", "epoch": "2026-11-10T08:15:00.000 UTC", "dv_m_s": [0, 1.5, 0], "frame": "lvlh" },
    { "sat": "CHASER", "t_s": 43200, "dv_m_s": [0.1, -0.2, 0.05], "frame": "inertial" }
  ]
}
```

## ground_stations

A list of up to 50 stations on the Earth. For every satellite and station the run finds each pass, from AOS (acquisition of signal: the satellite rises above the station's minimum elevation) to LOS (loss of signal: it sets below it), and reports statistics. Earth only.

| Field | Type and limits | Notes |
|---|---|---|
| `name` | text | Unique, non-empty, without commas, quotes, #, ; or =. |
| `lat_deg` | -90 to 90 | Geodetic latitude on the WGS84 ellipsoid. |
| `lon_deg` | -180 to 360 | East longitude. |
| `alt_m` | -500 to 20,000 | Height above the WGS84 ellipsoid. Default 0. |
| `min_elevation_deg` | 0 up to, not including, 90 | The elevation mask: a pass is when the satellite is at or above this. Default 10. |

**Elevation** is the geometric angle of the satellite above the station's horizontal plane (perpendicular to the ellipsoid normal at the station): 0° on the horizon, 90° overhead. There is no refraction (a real satellite at the horizon appears about 0.5° higher), no terrain mask and no antenna model. The station is placed in the Earth-fixed frame from its geodetic coordinates and turned with the same Earth orientation as the rest of the run, including `earth_orientation.dut1_s`.

**Pass times** are found on the satellite's output rows, as eclipse events are: the trajectory is interpolated between rows, and each crossing of the mask is bisected to 0.1 ms. The interpolation limits the accuracy: passes from 60 s rows agree with Orekit's to under 1 ms, and from 300 s rows to about 0.3 s ([accuracy and limits](accuracy.md#ground-station-passes)). Above `output_step_s` = 300 the run warns. Each pass also records its maximum elevation and when it happens. A pass cut off by the start or end of the run is marked open. A grazing pass, one whose peak is only just above the mask and lasts a few seconds, is found too.

**Statistics** are reported per satellite per station, and for the satellite with any station (overlapping passes merged into one window):

| Statistic | Definition |
|---|---|
| passes | Passes whose AOS is inside the run. A pass already under way at the start is not counted. |
| passes per day | Passes divided by the run length in days. |
| contact per day | Total time above the mask, clipped to the run, divided by the run length in days. |
| mean pass | Mean duration of complete passes (both AOS and LOS inside the run). |
| gaps | The time from the LOS of one pass to the AOS of the next. Only consecutive passes make a gap: the time before the first pass and after the last is not counted. The mean and the longest are reported. |
| max elevation | The highest elevation of any pass. |

The run length for a satellite that re-enters is up to its re-entry. Over less than a day the run warns, because per-day figures are noisy; several days give steadier ones.

A sun-synchronous and a mid-inclination satellite, watched by a mid-latitude and a polar station for three days:

```json
{
  "parent": { "shape": "earth_default" },
  "start_epoch": "2026-11-10T06:30:00.000 UTC",
  "duration": "P3D",
  "integrator": { "type": "dop853", "rtol": 1e-10, "atol": 1e-6 },
  "output_step_s": 60,
  "ground_stations": [
    { "name": "BLR", "lat_deg": 12.97, "lon_deg": 77.59, "alt_m": 920 },
    { "name": "SVALBARD", "lat_deg": 78.23, "lon_deg": 15.39, "min_elevation_deg": 5 }
  ],
  "satellites": {
    "count": 2,
    "mass_kg": 100,
    "names": ["INCLINED", "SSO"],
    "orbits": [
      { "type": "keplerian", "a_m": 6878137, "e": 0.001, "i_deg": 51.6, "raan_deg": 10, "argp_deg": 0, "ta_deg": 0 },
      { "type": "keplerian", "a_m": 7078137, "e": 0.001, "i_deg": 97.6, "raan_deg": 80, "argp_deg": 0, "ta_deg": 0 }
    ]
  }
}
```

## phasing

Plans how a batch of satellites, released together on one orbit, spreads out into slots along that orbit. Each satellite lowers or raises its orbit briefly with a tangential burn, drifts relative to the others (a lower orbit is faster), and burns back when it reaches its slot. The planner runs when you press Run, before the propagation, and the run then flies the planned burns like any other burns. The same config always gives the same plan.

| Field | Type and limits | Notes |
|---|---|---|
| `satellites` | `"all"` or a list of names | The satellites to phase, at least 2. Default `"all"`. A phased satellite cannot also have entries in `maneuvers`: the planner sets its burns. |
| `slots` | object | `{"type": "even"}`: N slots 360/N degrees apart. `{"type": "explicit", "offsets_deg": [...]}`: one offset per phased satellite, 0 up to 360, all different. Either type takes `first_deg` (-360 to 360): where slot 0 sits, in degrees ahead of the reference satellite (below); default `"optimize"`, the ring rotation with the lowest total delta-v. |
| `assignment` | `"min_total_dv"` or `"in_order"` | Which satellite goes to which slot. `"min_total_dv"` (default) picks the lowest total delta-v; `"in_order"` sends the n-th listed satellite to slot n. |
| `strategy` | `"lower"`, `"raise"` or `"either"` | Lowering the orbit moves a satellite ahead; raising it makes it fall behind. `"either"` (default) takes the shorter way round for each satellite. |
| `max_days` | over 0, up to 365 | The campaign length: every satellite is in its slot by then. The plan has the lowest delta-v that finishes in time. Must fit inside the run. |
| `dv_cap_m_s` | over 0 | The delta-v allowed per satellite. Alone, the campaign is the shortest that keeps every satellite within it; with `max_days`, a plan that needs more is an error that says how much to raise either. |
| `slot_tolerance_m` | over 0 | How close each satellite must end to its slot. Default 1000. |
| `propulsion.isp_s` | over 0 | Specific impulse in seconds. With it, the budget reports propellant from the rocket equation, m (1 - exp(-dv / (g0 Isp))), taking the satellite's `mass_kg` as wet mass. The run keeps the mass constant: propellant is reported, not removed. |
| `trade.max_days` | 1 to 20 lengths in days | Campaign lengths for the trade chart of total delta-v against campaign length. The analytic curve is always drawn; these lengths add fully planned points. |

Give `max_days`, `dv_cap_m_s`, or both. Earth or a uniform sphere, with any force model and integrator.

**The reference and the slots.** The planner averages the batch's starting orbits into a virtual reference satellite, which is propagated with the run's force model but not flown. A slot is a copy of the reference on the same mean orbit, a fixed angle ahead of it. Slot error is how far along the orbit a satellite is from its slot (the in-plane angle times the orbit radius), the worst over the orbit after its last burn. A copy on the same mean orbit is needed because, with J2, two satellites on one slightly eccentric orbit swing by kilometres a revolution relative to each other. A satellite more than 0.5° out of the batch's mean plane gets a warning: phasing moves satellites along the plane, not across it.

**The burns.** A first guess comes from the drift-orbit relations: a change in orbit radius da changes the drift rate by -(3/2) n da / a, and costs about v da / a in total, so delta-v times drift time is (2/3) a times the phase change. The drift lasts a whole number of revolutions. The planner then refines each satellite in the run's force model by shooting, with three burns in the LVLH frame:

1. an entry burn a quarter of an orbit after the start, along-track;
2. an exit burn, along-track with a small radial part;
3. a trim burn half an orbit after the exit, along-track and usually a few cm/s.

The exit time and all three delta-v are adjusted until phase, drift and the once-per-orbit swing against the slot are zero, to within the tolerance. The trim is there because one tangential burn changes the orbit size and its eccentricity together: with drag or J2 the exit burn cannot match the entry burn exactly, and the difference would leave a swing. A satellite that is already in its slot may get small trim burns, or none.

**The plan cannot be made** when a satellite needs more than the cap, the campaign is too short for one drift orbit, a drift orbit would dip below 150 km (2% of the radius for a sphere), or the run ends before the campaign plus one orbit. Each error names the field and the nearest value that works.

Four satellites released 0.1° apart at 550 km, spread evenly in three days, with a propellant budget and a trade chart:

```json
{
  "parent": { "shape": "earth_default" },
  "start_epoch": "2026-11-10T06:30:00.000 UTC",
  "duration": "P4D",
  "integrator": { "type": "dop853", "rtol": 1e-10, "atol": 1e-6 },
  "output_step_s": 60,
  "satellites": {
    "count": 4,
    "mass_kg": 150,
    "area_m2": 1,
    "name_prefix": "BATCH",
    "orbits": [
      { "type": "keplerian", "a_m": 6928137, "e": 0.0005, "i_deg": 53, "raan_deg": 10, "argp_deg": 0, "ta_deg": 0 },
      { "type": "keplerian", "a_m": 6928137, "e": 0.0005, "i_deg": 53, "raan_deg": 10, "argp_deg": 0, "ta_deg": 0.1 },
      { "type": "keplerian", "a_m": 6928137, "e": 0.0005, "i_deg": 53, "raan_deg": 10, "argp_deg": 0, "ta_deg": 0.2 },
      { "type": "keplerian", "a_m": 6928137, "e": 0.0005, "i_deg": 53, "raan_deg": 10, "argp_deg": 0, "ta_deg": 0.3 }
    ]
  },
  "phasing": {
    "satellites": "all",
    "slots": { "type": "even", "first_deg": "optimize" },
    "assignment": "min_total_dv",
    "strategy": "either",
    "max_days": 3,
    "slot_tolerance_m": 1000,
    "propulsion": { "isp_s": 220 },
    "trade": { "max_days": [1, 2, 3] }
  }
}
```

## Warnings

These do not stop a run:

- **Coarse step:** an RK4 step above 5% of an orbit's period.
- **High eccentricity:** e above 0.85 with RK4, where a small step is needed at periapsis.
- **Near-equatorial orbit:** inclination within 0.05° of the equator, where the ascending node and LTAN are undefined.
- **Space weather:** with NRLMSISE-00, when any part of the run uses CelesTrak's predictions or the defaults rather than measured values.
- **Pass times:** with ground stations, an `output_step_s` above 300 s, where pass times can be off by more than 0.3 s.
- **Short run:** with ground stations, a run under a day, where per-day pass statistics are noisy.

## plan.csv reference

Every run writes `plan.csv`: comment lines starting with `#`, a column header, then one row per satellite per output time. The app can open a saved `plan.csv` again ("Open plan.csv"), and reruns its config from the `# config:` line.

### Header lines

| Line | Content |
|---|---|
| `# sim_version:` | The simulator version that wrote the file. |
| `# inertial_frame:` | `GCRF (ICRF axes)` for Earth; `ICRF axes` for a sphere. The centre is the parent's centre of mass. |
| `# body_fixed_frame:` | How the body-fixed frame is defined (for Earth: ITRF via IAU 2006/2000B and the Earth rotation angle, no polar motion). |
| `# integrator:` | `rk4; time_step_s=...`, or `dop853; rtol=...; atol=...; accepted_steps; rejected_steps; shadow_events; step_s_min; step_s_max`. |
| `# force_model:` | Every force in use, with its model (atmosphere, space-weather source, shadow, ephemerides). |
| `# parent_pole_ra_deg:`, `# parent_pole_dec_deg:` | The parent's pole at the start epoch. |
| `# data_file:` | One line per data set used: `name; version; crc32; source`. Always the leap-second table and the built-in models; also the NRLMSISE-00 coefficients, the space-weather table and the Moon series when those are used. |
| `# config:` | The full config, as one line of JSON. |
| `# column:` | Name, unit and frame of each column. |
| `# report:` | One line per satellite; keys below. |
| `# gs_report:` | With ground stations: one line per satellite and station; keys below. |
| `# phasing:` | With phasing: the reference orbit, the ring rotation and the batch totals; keys below. |
| `# phasing_report:` | With phasing: one line per phased satellite, with its burns; keys below. |
| `# phasing_trade:` | With `phasing.trade`: one line per campaign length; keys below. |
| `# phasing_warning:` | With phasing: one line per planner warning, such as a satellite out of the mean plane or a slot error above the tolerance. |
| `# impact:` | One line per satellite that hit the surface or re-entered; keys below. |

### Columns

| Column | Unit | Meaning |
|---|---|---|
| `sat_name` | | Satellite name. |
| `epoch_utc` | ISO 8601, UTC | Time of the row. |
| `t_s` | s | Seconds since the start epoch. |
| `x_m`, `y_m`, `z_m` | m | Position in the inertial frame. |
| `vx_m_s`, `vy_m_s`, `vz_m_s` | m/s | Velocity in the inertial frame. |
| `parent_rot_deg` | deg | Prime meridian angle W of the parent: how far it has turned about its pole. |
| `in_shadow` | | 1 in Earth's cylindrical shadow, 0 sunlit, blank when no Sun is modelled (sphere parents). |

A satellite that hits the surface or re-enters has no rows after that time.

### Report keys

| Key | Meaning |
|---|---|
| `energy_rel_drift` | Largest relative change in orbital energy over the run, after removing the work of drag, SRP and Sun and Moon gravity and the energy of burns: numerical error alone. |
| `jacobi_rel_drift` | The same for the Jacobi integral (sphere parents). |
| `period_s`, `perigee_alt_m`, `apogee_alt_m` | Of the osculating orbit at the start epoch; altitudes above the equatorial radius. |
| `drag_work_j_per_kg` | Work done by drag, when drag is the only extra force. |
| `nongrav_work_j_per_kg` | Work done by drag and SRP, when SRP is on (without Sun and Moon gravity). |
| `perturbation_work_j_per_kg` | Work done by all extra forces, when Sun and Moon gravity is on. |
| `burns`, `dv_total_m_s` | Number of burns and their total delta-v. |
| `ltan_start`, `ltan_end`, `ltan_drift_min_per_day` | LTAN at the start and end, and its drift rate (Earth). |

With ground stations, each `# report:` line also has the statistics for the satellite with any station: `gs_passes`, `gs_passes_per_day`, `gs_contact_s_per_day`, `gs_mean_gap_s`, `gs_max_gap_s`. Each `# gs_report:` line has `sat`, `station`, `passes`, `passes_per_day`, `contact_s_per_day`, `mean_pass_s`, `mean_gap_s`, `max_gap_s` and `max_elev_deg`, with `n/a` where there is nothing to report (no passes, or fewer than two). The statistics are defined under [ground_stations](#ground_stations).

The `# phasing:` line has `ring_deg` (where slot 0 sits, degrees ahead of the reference), `reference_a_m`, `reference_e`, `reference_i_deg` (the reference's mean starting orbit), `period_s` (its measured mean period, node to node), `node_rate_deg_per_day`, `slot_tolerance_m`, `isp_s`, `total_dv_m_s`, `total_propellant_kg`, `campaign_s` (when the last satellite reaches its slot), `worst_slot_error_m`, and `trade_k_m` and `trade_t0_s`, which give the analytic trade curve: total delta-v = `trade_k_m` / (t - `trade_t0_s`) for a campaign of t seconds.

Each `# phasing_report:` line has `sat`, `slot` (1 to N), `slot_deg`, `phase_change_deg` (positive is ahead), `delta_a_m` (the drift orbit's change in semi-major axis), `burn_kind` (`entry exit trim`), `burn_t_s` and `burn_dv_lvlh_m_s` (one radial/along-track/cross-track triple per burn, space-separated, written in full so a loaded file can be frozen into the same burns), `dv_total_m_s`, `propellant_kg`, `time_to_slot_s` (the last burn), `slot_error_m` (from the run's own rows, the worst over the orbit after the last burn), `drift_m_per_day` (the drift left over the two orbits after it), `converged` (`yes` or `no`) and `iterations`. Each `# phasing_trade:` line has `days`, `analytic_dv_m_s` and `refined_dv_m_s`, with `n/a` when no plan fits that length.

Impact lines have `sat`, `kind` (`reentry` with drag, `impact` without), `epoch_utc`, `t_s`, `body_fixed_m` (x y z), `lat_deg` and `lon_deg`.
