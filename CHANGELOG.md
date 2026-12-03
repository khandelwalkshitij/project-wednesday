# Changelog

## 0.5.0

- Ground stations (SIM_086, SIM_087, SIM_108 to SIM_116):
  - **Config:** `ground_stations` lists up to 50 Earth stations by name, geodetic latitude, longitude, height above WGS84 and minimum elevation (default 10°). Stations are fixed in the ITRF and use the run's Earth orientation, including `dut1_s`.
  - **Passes:** found from AOS to LOS on the output rows, the way eclipse events are, by bisection to 0.1 ms, with the peak elevation and its time. Grazing passes a few seconds long are found too, and passes cut off by the start or end of the run are marked.
  - **Statistics,** per satellite per station and for any station: passes per day, contact time per day, mean pass length, and mean and longest gap. In `plan.csv` the network keys (`gs_*`) go on each `# report:` line, and new `# gs_report:` lines hold the per-station figures.
  - **Viewer:**
    - stations and the selected satellite's visibility circles on the map, with passes highlighted on the ground track;
    - stations as points on the globe;
    - a pass table under the report, where clicking a row plays from that pass's peak;
    - a Passes chart tab with a contact timeline per station and for any station, and a CSV of every pass.
  - **Setup form and preset:** a Ground stations group in the setup form, and a three-day ground-station preset.
  - **Validated against Orekit's `ElevationDetector`:** with 60 s rows, every AOS and LOS agrees to under 1 ms over 374 passes. The cases cover LEO, sun-synchronous, Molniya and MEO orbits, masks of 0 to 30°, polar, equatorial and high stations, and UT1 − UTC of 0 and 0.5 s. With 300 s rows the worst disagreement is 0.29 s. Scripts are `validation/export-passes.mjs` and `validation/compare_passes.py`; results are in `docs/accuracy.md`.
  - **New warnings:** `output_step_s` above 300 s with stations, and runs shorter than a day, whose per-day statistics are noisy.

- Phasing a launch batch into slots (SIM_117 to SIM_128, SIM_050):
  - **Config:** a `phasing` block lists the satellites to spread along their shared orbit, the slots (evenly spaced or explicit offsets), the assignment (minimum total delta-v or in order), the strategy (lower, raise or either), a campaign length `max_days` and/or a per-satellite `dv_cap_m_s`, a slot tolerance (default 1,000 m), an optional `propulsion.isp_s`, and optional `trade` campaign lengths. A phased satellite can't also have entries in `maneuvers`. `normalizeConfig` names the field path in every error.
  - **Slots** are defined relative to a virtual reference satellite: a copy of the batch's mean orbit, advanced by the slot angle with its node turned back by J2's node rate over that time. The ring rotation and the assignment are chosen to minimise total delta-v. For lower-only and raise-only plans the assignment is an exact matching, checked by brute force.
  - **Planner:** it runs at Run time and is deterministic. An analytic first guess (a drift orbit and a whole number of drift orbits) is refined in the run's full force model, including J2–J4 and drag. Each satellite has three burns in LVLH:
    - an entry burn;
    - an exit burn with along-track and radial parts;
    - a small along-track trim half an orbit later.

    The trim is needed because two tangential burns leave a once-per-orbit swing of a few hundred metres. The burns are flown as ordinary burns.
  - **Outputs:** `plan.csv` gets `# phasing:`, `# phasing_report:`, `# phasing_trade:` and `# phasing_warning:` lines, which `parsePlanCsv` reads back. Each satellite's report has its slot, phase change, Δa, each burn, total delta-v, propellant (rocket equation, constant mass), time to slot, slot error and drift after the last burn.
  - **Viewer:**
    - a budget table under the report, with batch totals and a CSV export;
    - a Phasing chart tab with the analytic delta-v against campaign length curve, refined points for the `trade` lengths, and its own CSV;
    - a **Freeze into maneuvers** button that writes the planned burns into `maneuvers` and removes the `phasing` block;
    - a Phasing group in the setup form;
    - a six-satellite preset.
  - **Feasibility:** when a plan can't be made (delta-v cap too low, campaign too short, perigee too low, run too short), the message names the field and the nearest value that works.
  - **Validated:**
    - In a two-body run, total delta-v times drift time matches (2/3) a Δθ to 2.3e-5.
    - Against Orekit, which flew the planned burns as `ImpulseManeuver`s with J2–J4 and drag, slot errors agree to within 0.19 m over 24 satellites in four cases.
    - Scripts are `validation/export-phasing.mjs` and `validation/compare_phasing.py`; results are in `docs/accuracy.md`.
  - **SIM_050:** propellant is now reported, for phasing burns.
  - **Not included:** spreading satellites across planes (SIM_129) and holding slots after the campaign.

## 0.4.0

- Validated against Orekit on every example config plus two SRP cases. Table in the README, scripts in `validation/`.
- The Orekit validation table in the README is rerun for v0.4.0 and extended with six cases for the new features: DOP853 on two example configs, NRLMSISE-00 drag on a quiet and a storm day, and Sun and Moon gravity in LEO and GEO (`validation/`).
- The Documentation tab is a simple page that keeps the earlier look's character: the app's font, navy headings with rules, grey table headers and lightly shaded examples, without boxes or bevels.
- Fixed: a burn landing exactly on an integration step boundary showed the pre-burn state in that row, while off-grid burns showed post-burn. Both now show post-burn. Found by the Orekit comparison.
- Documentation: `docs/config-reference.md` (every config field, with complete examples, and the plan.csv format), `docs/models.md`, `docs/accuracy.md` (validation numbers and a step-size table from `tools/step-table.mjs`) and `docs/glossary.md`. The app's Documentation tab and the field list under the JSON box are generated from them (`npm run docs`, `tools/build-docs.mjs`). A test runs every JSON example in the docs and README and checks that the generated files are current, that links resolve and that every config field is documented. The form links to Accuracy and limits from the integrator settings.
- Requirement sheets: every row now has a status. plan.csv now starts `# plan.csv written by Project Wednesday`.
- Benchmark against Orekit (`tools/bench_orekit.py`, results in `docs/benchmark-orekit.md`).
- NRLMSISE-00 atmosphere (SIM_061): `force_model.atmosphere: "nrlmsise00"` with drag. Ported from Dominik Brodowski's public-domain C version; matches NRL's Fortran (via pymsis) to 8e-5 in total density over 120 cases. Space weather from a bundled CelesTrak SW-All table (`tools/gen_space_weather.py`): measured F10.7 and 3-hour ap to 2025-07-20, then CelesTrak predictions, then defaults, with warnings; `force_model.space_weather` fixes any of F10.7, F10.7A, Ap. No network access. Adaptive steps stop at 3-hour space-weather boundaries. plan.csv lists the model, table version and checksums (SIM_062). Form: atmosphere selector and fixed-value fields; telemetry shows MSIS density. The page grows to about 700 KB for the table.
- Sun and Moon gravity (SIM_026): `force_model.third_body: true`, as point masses with the indirect term. Moon from the Meeus series as tabulated in ERFA `moon98.c` (`tools/gen_moon98.py`), matching `erfa.moon98` to 1 mm. GM values from DE440. Checked against a short-arc analytic result and the classic GEO inclination drift (0.95°/yr in 2026). With it on, plan.csv reports `perturbation_work_j_per_kg` in place of the drag or SRP work. Not JPL-grade, so SIM_059 is not met. Setup form has a checkbox.
- Adaptive integrator (SIM_017): `{"type": "dop853", "rtol": 1e-10, "atol": 1e-6}`, with optional `max_step_s` and `initial_step_s`. Dormand-Prince 8(5,3) with SciPy's step control and 7th-order dense output for the rows. Coefficients generated from SciPy by `tools/gen_dop853.py`. Steps land exactly on burns, and with SRP on, on every shadow entry and exit, with the lit/shadow state held fixed within a step, so runs keep converging as rtol is tightened. A day in LEO at rtol 1e-10 takes about 450 steps (RK4 at 10 s: 8,640), and its 1e-10 and 1e-12 runs agree to 4 mm. plan.csv now has an `# integrator:` header line for both integrators. The setup form has an integrator selector.
- TLE orbits use real SGP4/SDP4 for the state at start_epoch, ported from satellite.js 6.0.2 (MIT) into `src/vendor/sgp4.js`, with no runtime dependency. Matches SGP4 with ERFA to under 1 m, where the old J2 approximation was 8 to 56 km out. Tests include Vallado's verification vectors.

## 0.3.0

- Solar radiation pressure (cannonball model) with Earth shadow. Cr as a constant or a schedule. `force_model.srp`, with `solar_drag` accepted as another name.
- SRP pressure now scales with the Earth-Sun distance (1/r²). Before, it was fixed at the 1 AU value, about 3% off at perihelion and aphelion.
- With SRP on, plan.csv reports `nongrav_work_j_per_kg` (drag plus SRP). `drag_work_j_per_kg` only appears when drag is the only extra force, so the label matches what was summed.
- Mass per satellite: `satellites.mass_kg` is optional if every satellite gives its own.
- Warnings: coarse time step (above 5% of the period, error above 25%), high eccentricity, near-equatorial orbits where LTAN is undefined.
- Documentation tab, ? tooltips on every group, Reset button, project renamed to Project Wednesday.
- Group-box legends no longer have the border line running through them.
- Docs fixes: IAU 2000B has 77 terms, not 106. Only `cr` takes a schedule, not `cd`. The Walker example had 648 satellites, over the 100 limit. The Cr schedule example had comments, which are not valid JSON. Subscripts render properly.
- Code split from one HTML file into ES modules, with a build that still produces a single standalone file.

## 0.2.0

Drag, burns, Walker and train patterns, TLE import, beta angle and eclipses, orbit summary, LTAN, altitude, beta, eclipse and range charts with CSV export, trail control, setup form.
