# Review native EnergyPlus design-day evidence

Use `mechanical.thermalDesignDayBasis(ctx)` to read the compiled epJSON digest,
solver method, source of effective space inputs, and design days for the
script's model slice. Include levels and the relevant spaces, envelope and
load records in the reads. The script does not invoke a solver. A read
inside an authoring preview describes the staged model and labels its
starting revision. For review of a saved version, run a separate read
after applying the authoring edits.

Run `npm run example -- thermal-design-day-receipt` for one synthetic native
zone. It demonstrates 95 °F and 14 °F authored design-day temperatures
normalizing to 35 °C and −10 °C. Native records store those temperatures in
Celsius, not the original entry unit. The same receipt names design-day and
load defaults where the model did not supply the facts.

To run the same synthetic snapshot through the local native worker:

```bash
npm run example -- thermal-design-day-receipt --out ./thermal-example
# In another terminal, with an installed EnergyPlus 26.1 binary on PATH:
HOST=127.0.0.1 node --import tsx services/thermal-worker/src/server.ts
node --import tsx services/thermal-worker/examples/design-day-receipt.mts \
  ./thermal-example/thermal-design-day-receipt.model.json
```

The example runner sends the saved snapshot only to a loopback worker (port
8090 by default). It exits nonzero when evidence is unavailable or unresolved.

The existing `POST /api/thermal/run` path to a configured native thermal
worker returns additional `result.nativeDesignDayReceipt` evidence for a
design-day run without an EPW weather file:

- A `read_back` receipt names the model and revision, the exact epJSON bytes
  supplied to the worker, the EnergyPlus build observed in the run log, and
  the native tabular CSV digest. It contains one heating and one cooling row
  for every compiled zone, with separate calculated and user-sized sensible
  loads in watts and air volume flow in m³/s.
- `unresolved` means the input bytes, run mode, exact build, completed native
  run without severe errors, or required sizing tables could not be tied to the
  compiled zones. An older worker may not provide the required input digest.
  Missing rows and columns are not reported as zero.
- The normalized digest is stable across repeated sizing runs with the same
  source snapshot and result. The raw CSV digest can also change when
  report metadata, such as a run timestamp, changes.

The readback does not infer a latent component from a sensible value. It is
separate from existing thermal writeback and never applies commands. A
reference solver, annual EPW run, or draft input review is not a native
design-day receipt. The evidence records what the solver received and
reported, not whether the assumptions or loads are approved for design.

## What a native run's loads cover

The receipt above stays on the room's sensible sizing rows. The per-space
loads of the same run (`result.spaces`, and the summary a script gets from
`thermal.runEnergyPlus`) say what they cover in `loadBasis`:

- `"coil_with_ventilation"`: the coil load, the room plus its design outdoor
  air, sensible and latent. A design-day run on ideal-loads systems asks
  EnergyPlus for each system's `Zone Ideal Loads Supply Air` sensible and
  latent cooling rates, its outdoor-air rates and flow, and its supply-air
  heating rate at every timestep. The cooling values are read together at the
  timestep with the largest coil total, the heating value at its own peak.
  Each system dehumidifies to the indoor design limit (50 % unless the
  run sets `indoorRelativeHumidity`). It never adds moisture. This is
  the same kind of load the design-day calculation and a space's saved load
  record hold.
- `"zone"`: the room's own sensible load from the sizing tables. A run with
  real HVAC systems (`hvacMode` `"auto"` or `"detailed"`), a weather-file
  period, or a worker that returns no `eplusout.eso` gives this. The latent
  load and the total are `null`, with the reason in `unavailable`.

No value is estimated from another. A sum with an unknown part is `null`.
Writeback takes coil-side spaces only: `planThermalLoadWriteback` lists every
space it left alone with the reason, and the script summary repeats it as
`writebackSkipped`.

Each zone's `DesignSpecification:OutdoorAir` is the governing ventilation
result (Voz) when the ventilation calculation has one, else the space-use
people and area rates. `thermal.compileEpJson` reports the flow and its source
per zone in `summary.designOutdoorAir`; the design-day calculation reads the
same figure. Run `npm run example -- energyplus-coil-loads` to see both.

On a cooling design day and in a weather-file run, a room's people, lights and
equipment follow the schedule the room states, else the operating schedule of
the unit its thermal or ventilation zone names. The load calculation, the
built-in calculation and the export with real units read the same rule
(`roomGainSchedules`). A room stays at full all day when it says `always_on`,
its unit has no schedule, no zone names a unit, or its units keep different
hours. Heating design days take no credit for these gains.

In a weather-file run, weekdays, Saturdays, Sundays and holidays each follow
the schedule's own rule for that day. Earlier exports kept these gains at full
for all 8,760 hours, so yearly results for rooms with off hours had too much
people, lighting and equipment heat. Run those years again.

A room that runs all night, such as a server room on an office unit, must say
so: set `Hours of people, lights and equipment` to `always_on` on the room, or
call `thermal.roomGainSchedule`. Run `npm run example -- room-gain-hours`.

The load assumptions table (Showcase sheet M-303) shows each room's hours on a
cooling design day. The room can set its own hours, inherit them from a suite or
follow its serving unit. An unassigned or unusable schedule and a missing
cooling day rule each mean full gains all day. The table distinguishes these
defaults from an explicit all-day schedule. Scripts read
the same from `mechanical.envelopeSchedule` (`npm run example -- load-assumptions --showcase`).

The native coil result gives the local timestep ends in `peakCoolingAt` and
`peakHeatingAt`. Cooling and heating can peak on different design days.
Totals add the individual space peaks, which may occur at different times.
Supply airflow comes from the zone sizing tables and may peak separately.
The ideal coil rates exclude the sizing factors applied to user design loads.

Use the same humidity fraction for `thermal.compileEpJson`,
`thermal.exportEpJson` and `thermal.runEnergyPlus`. For example, 0.45 gives a
45 % dehumidification setpoint. A missing timestep value, an unexpected
reporting unit or a design day the model does not recognize prevents the
affected coil result from replacing a saved load.
