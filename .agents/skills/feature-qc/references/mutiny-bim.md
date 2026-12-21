# MutinyBIM local verification

## Start a clean demo

Follow [setup and tests](../../../../CONTRIBUTING.md) in an isolated checkout.
Use dependencies for the current OS and architecture. Check `git status -sb`,
`git rev-parse HEAD`, `git log HEAD..origin/main` and the diff against the
current target. Run relevant regressions and the repository checks. For kit
changes regenerate docs, check reference declarations, examples, search and
the [tool budget](../../../../packages/bim-mcp/__tests__/core-tool-budget.test.ts).
For a new or renamed Showcase sheet or level, run `npm run showcase:outline -- --check`.

Use two terminals in the repo root. Pick free ports and update both commands
together. Start with a clean environment without external authority, sign-in
or persistent store overrides. The demo model lives in memory. Drawing sets,
local library files and issued files can survive a restart. In the first
terminal, give each session a fresh directory for these files and the build
cache. Keep the directory path with your notes for cleanup.

```sh
qc_dir=$(mktemp -d "${TMPDIR:-/tmp}/mutiny-qc.XXXXXXXX") &&
printf 'Demo files in %s\n' "$qc_dir" &&
TMPDIR="$qc_dir" BIM_DEV_DRAWING_SETS_DIR="$qc_dir/drawing-sets" \
BIM_DEV_LIBRARY_DIR="$qc_dir/library" BIM_ISSUE_DIR="$qc_dir/issued" \
BIM_DEV_BIND_HOST=127.0.0.1 BIM_DEV_PORT=3197 node scripts/devserver.mjs showcase
```

Wait for the editor build. Open `http://127.0.0.1:3197/m/showcase-demo?view=plan`.
Restart after source edits. Check changed symbols or test IDs in the served
`/dist/app.js` **and** lazy chunks under `/dist/chunks/`. Record the source
revision and a served bundle identifier. A successful HTTP response alone
does not prove freshness.

```sh
node packages/bim-mcp/bin/mutinybim-mcp.mjs --http --host 127.0.0.1 --port 3397 \
  --model-server ws://127.0.0.1:3197/sync --model showcase-demo --approve ask
```

Connect a [Streamable HTTP client](../../../../docs/CONNECT-AN-AGENT.md)
to `http://127.0.0.1:3397/mcp`. Use a client supporting elicitation for
human approval. If the client cannot prompt, report the blocked step.
Only for an authorized, isolated, throwaway local demo may you select
`--approve auto` for non-export edits. Record the mode. Never count this
as human approval or use it to bypass required consent. The standalone
demo has no multi-user sign-in. Use the product's authenticated test stack
for access checks.

## Trace one operation

1. List tools before enabling any pack. Run `bim_script_reference` without
   arguments. Check script availability. Search using `{ search }`, then
   open the relevant `{ topic }` and `{ example }`. Count every advertised
   tool, including `bim_enable_pack`. Keep guidance on demand.
2. Record `bim_model_summary` and the branch. Send `{ script: { source } }`
   to `bim_check_output`. Resolve findings. Call `bim_run_script` with the
   same script, `model_id: "showcase-demo"` and any declared values.
   Check the preview, base revision, reports, affected IDs and quantities.
   A report-only run should have no edits or apply step.
3. On approval call `bim_apply_output` with the returned `apply_with.args`
   unchanged. If the decision or model is stale, inspect the response and
   obtain a new preview and decision as needed. Never silently reapprove.
4. Reconnect. Use `bim_model_summary`, `bim_query_elements` and a fresh read
   script. Compare saved IDs and values to the independent expectation.
   Confirm the editor agrees after reload. Record the persistence boundary.

For a smoke check, search for “grouped lengths” and inspect the
[example](../../../../packages/bim-script/examples/grouped-lengths.ts).
With defaults on fresh Showcase, the new window marked `GROUP-1` should
measure 1,524 mm, or 5 feet. Read the mark and width from the Window
Schedule using `documents.scheduleRows` in a fresh script. Compare its
element ID with the saved window. Substitute the actual feature for review.

## Inspect the product

- **Editor.** Wait for “Connected. All changes saved” and a fully rendered
  model. Track page and console errors from launch. Check light and dark,
  shared `bim-ui` components, duplicate controls and both toolbar bounds.
  Click each changed control. Confirm the intended model or visual delta,
  including cancel, undo, redo and reopening where relevant.
- **Panels and grids.** Open menus near screen edges. Use the mouse wheel
  over actual content. Check that overflowing content scrolls and the last
  control is reachable. For schedules, confirm a populated grid and a
  `.mutiny-grid-scroller` at least 200 px high at the review viewport.
  Recheck after resizing and switching tabs.
- **3D and selection.** Inspect close-ups, saved views, phases, crops and
  picking. Test transformed instances in world coordinates. Check both
  interior and exterior lighting where applicable. Look for placeholder
  previews, overlaps and duplicate decorative geometry. For site edits,
  compare placements with the graded surface and parcel limits.
- **Sheets and print.** Use the same real objects in the Showcase model,
  schedules and sheets. Verify tags, dimensions, spacing, attribution and
  scale. Inspect actual exported PDF pages at readable zoom, including
  margins and rotated labels. Paper stays black on white in both themes.
- **Artifacts.** Save close-ups, affected sheets, panels and interaction
  states outside the tracked source tree. Reopen every image. Record the
  defect, fix and new capture when a check fails. Keep only safe, shareable
  evidence. Stop your own client and servers by their recorded sessions.
