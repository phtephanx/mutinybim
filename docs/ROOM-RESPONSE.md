# Same stock, different sound

Open **Reflection paths • Conference 201** in Showcase. Choose **Disciplines → Architecture → Reflection paths → Room response**. Start with S1 speaking to S4. The tagged plan and panel schedule are on A-107.

1. Choose **Play current** to hear short test bursts, or select a dry mono speech WAV. Keep this clip and the device volume fixed.
2. **Pin A** with fabric at W03. Exchange W03 and W04 below the player. **Play A** recalls the pinned simulation, and **Play current** uses the oak face. Check the cut list, the path and the delay. One Undo restores both panels.
3. Change the listener. Only compare a pin with the same two positions. A missing coefficient, conflicted report, impossible direct path or unsupported delay withholds the affected preview.

## What the model is doing

The first *panel* return travels 6.566 m via W03 against 2.677 m direct. Its extra 3.889 m at an assumed 343 m/s gives **11.34 ms**. For each of six octave bands, the pressure ratio is approximated by `(direct distance / reflected distance) × sqrt(1 − α)`. We assume an omnidirectional source, spherical spreading and that all unabsorbed energy reflects specularly in phase. Apparent absorption from a report cannot establish the specular coefficient. A value above one remains in the schedule and cannot drive this calculation.

Both Showcase products have **synthetic** coefficients for the 25 mm gap on board. At 1 kHz, fabric uses α = 0.81 and oak uses α = 0.07. Their single-return ratios are 0.178 and 0.393. These are neither loudness ratios for the complete room nor a prediction of intelligibility. The cloud and the 75 mm gap have no matching evidence.

Playback uses a half-scale direct impulse and complementary windowed-sinc filters with crossovers between octave centres. It extends the outer bands, rounds arrival to the closest sample and includes only selected panel returns inside 100 ms. A finite filter spreads a pulse around that arrival. A preview with no selected hit is direct only. Only selected panels reflect or obstruct paths. The floor, ceiling, table and untreated walls are not modeled, and in a real room their reflections can arrive before any panel return. There is no simulated diffuse tail, source directivity, diffraction, room mode, ventilation sound or isolation calculation.

## Bring a reading

The [dodecahedron](https://www.nti-audio.com/en/applications/room-building-acoustics/reverberation-time) supplies excitation. Use the analyzer or measurement software for the files. In **Import a room reading**, select the actual source and air state. Identify the run, mic, gain, air setting and any export processing in setup notes. These answers describe the next file. Choose **Synthetic** for practice files.

- **Impulse** · In [Room EQ Wizard](https://www.roomeqwizard.com/help/help_en-GB/html/file.html), use **File → Export → Export impulse response as WAV**. Choose the measured, deconvolved impulse, mono and native sample rate. For comparisons keep gain and processing fixed. Leave normalization, EQ, windowing and minimum-phase conversion off. Enter the direct arrival in the *exported* file, counting samples from zero. Neither its start nor its peak necessarily marks direct sound. A raw sweep, ordinary speech or interrupted noise is unsuitable. The WAV reader cannot tell which signal you chose.
- **Decay** · For interrupted-noise results copy one position into the CSV format below. Enter the instrument's EDT, T20 and T30 results in seconds, with decimal points. Leave missing cells blank. Supply one row per available octave, 63–8000 Hz. The editor displays the table without generating a waveform. A proprietary analyzer project or arbitrary RT60 text export needs conversion first.

```csv
band_hz,edt_s,t20_s,t30_s
500,0.36,0.39,
1000,0.31,0.34,0.36
```

The table above is synthetic. WAV accepts signed PCM 16/24/32 or float32 RIFF, 8–192 kHz, up to 16 MiB and 30 seconds. Rendering is limited to four million frames at the IR rate and browser-supported rates. The convolver does not normalize. Both input and rendering share fixed playback settings. Clipping prevents playback. Recheck acquisition scale before any level comparison.

The trace shows quarter-millisecond absolute peaks for up to 50 ms after the marked sample. Display height is scaled to the trace peak. Playback begins at the marked sample and includes the rest of the impulse. A timing overlap does not identify a reflecting surface. The file carries no verified association with a particular seat, calibration or ventilation condition.

**Save original summary** before replacing the reading, switching study groups or closing the tool. Switching groups clears local pins, audio, notes and readings after confirmation. Audio stays in this browser session. The JSON carries the original model revision, seat positions, setup digest, file digest, operator notes, simulation and trace or decay rows. It excludes audio. Keep the original files privately. The digest covers the selected positions and mounted panel scope, including missed panels. Changing the layout or either endpoint makes the old association **Not proven**. Exact restoration can recover it. Review other changes to walls, furniture, operating conditions or instruments separately.

## At full size

Fix mic and source positions and heights, seating, table, occupancy, ventilation setting, playback level and recorder gain. Record calibration and the test order. Repeat A and B in a counterbalanced order. Capture a response per position, an air-on background reading with the source silent and a separate matched speech clip. Ask each listener whether they hear the far seat without leaning in or asking for more volume. Retain failures and missing runs. Report room decay, mechanical background and any separately tested isolation independently. This demonstration provides no field measurements or acceptance decision.

For scripts, see [acoustics.response, acoustics.decay and acoustics.trace](reference/script-kit/acoustics.md) and the runnable `reflection-paths` example. Never embed private audio in a shared script.

## Listen across the table

Pin A before exchanging panel types. **Seat map** compares the current layout with the pin, once per physical pair for two to eight seats. Rows speak and columns listen. The reciprocal model shares results between directions. Choose a cell to move the overlay and player together. Larger groups can still compare a single fixed pair.

**Loop A/B** starts two clips on one audio clock. Switch while the same phrase plays. **Blind X/Y** conceals a randomized assignment until you try both and choose a preference or no difference. Voting waits for non-silent playback of each take outside the crossfade. The audio clock cannot tell whether you heard a difference. Stop clears the trial. The operator can still see the underlying model. This is an informal listening aid with no score, file upload or retained vote.

A changed setup can produce the same impulse. For the W03/W04 exchange, S1 to S4 changes, S1 to S2 stays the same and S1 to S5 lacks a cloud report. Identical means equal synthetic samples at 24 kHz. It says nothing about perceptual thresholds. In scripts, capture `acoustics.listeningMap` before and after the edit and report `acoustics.compareMaps`.

## Bring the reading back

A summary records an operator association. **Reopen summary** takes the earlier unversioned JSON or version 1. Choose **Check original** and supply the same source file. Mutiny checks its SHA-256 digest and recomputes the trace or table. The original file never needs to enter the shared model. The summary includes coordinates, operator notes and identifiers, so treat that file as project data too. Rechecking bytes cannot authenticate calibration or operator statements.

For an impulse, record the analyzer's direct arrival sample. Optionally choose a predicted return and mark a second nonzero sample in the first 50 ms after direct. Count both samples from zero in the original WAV. The editor reports the marked delay minus the predicted delay and the sampling interval. Positive means later. It does not pick the largest peak, identify the cause, infer a new material coefficient or update a source report. Check time reference, geometry, equipment and other possible reflectors independently. A model edit invalidates the association whenever the modeled setup or prediction differs. Restore exactly or start a new record.

For paired decay runs, enter a control ID tied to your acquisition log. Pin the first loaded table as **decay A**, edit the layout, and import B. Mutiny reports B minus A in seconds only for matching frequencies and metrics. Repeated bytes, different source or seat positions, absent or mismatched control IDs and unknown or different air states withhold the comparison. A common ID is the operator's declaration of matching conditions. A dash means missing data. Record calibrated ventilation noise with the source silent separately.

Use `acoustics.reviewReading(ctx, study, json)` for model agreement and `acoustics.compareDecay(aJson, bJson)` for a table difference. Both accept exported JSON strings. Scripts only see summaries and cannot check the raw file. Keep private data out of shared scripts.
