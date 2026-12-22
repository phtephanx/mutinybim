# Mutiny command-line model files

For a published release, [configure GitHub Packages](https://github.com/permitzip/mutinybim/blob/main/docs/RELEASING.md#installing-the-packages)
and install the CLI with its required peers. Use Node 22.

```sh
npm install @permitzip/bim-cli
npx mutiny help
npx mutiny new office.json --example small-office
npx mutiny info office.json
```

In a source checkout, run `node packages/bim-cli/bin/mutiny.mjs help`.
Only run scripts you trust. Local scripts run with your user permissions.

## Remote models

Use `npx mutiny` for the installed command or the checkout command above. Login opens
your browser and saves a read-only grant in your OS keychain. Limit it with
`--model` or select another host with `--server` or `MUTINYBIM_SERVER`.
Use a model ID or a link from the same host. The CLI saves one hosted login
per server. Run `mutiny auth status` to check its scope and `mutiny auth logout`
before switching to a different model or copy with a new login.

```sh
mutiny auth login
mutiny model list
mutiny info --model "$MODEL"
mutiny query --model "$MODEL" --kind wall
mutiny check --model "$MODEL" --json
mutiny export ifc --model "$MODEL" --out building.ifc
mutiny render sheet A-103 --server https://app.mutinybim.com --model "$MODEL" --out schedule.pdf
mutiny auth logout
```

Remote checks exit 1 on model issues. Exports download the snapshot and
write locally. Specify `--server` for remote sheets to distinguish IDs from files.

### Edit a proposal or private option

```sh
mutiny auth login --model "$MODEL" --branch "$BRANCH"
mutiny run change.ts --model "$MODEL" --branch "$BRANCH" --apply
```

Use the copy ID after the tilde. Omit `--apply` to preview. Approve each edit
in the browser and retry if pending. A changed revision or output needs fresh
approval. To edit Main, sign out, log in with `--model "$MODEL" --member` and
run with `--main` instead of `--branch`. Your model permissions still apply.

### Delegate a hosted task

Pipe `mutiny auth token --model "$MODEL"` directly to a trusted secret store.
Add `--branch "$BRANCH"` for proposal access. Give an isolated worker the
one-hour token as `MUTINYBIM_TOKEN` and set `MUTINYBIM_SERVER` for other hosts.
The worker cannot refresh this token. Revoke access under Connect an assistant.

### Standalone server

Register a public PKCE client for `http://127.0.0.1:43189/callback` with
the authority's OIDC provider. Set `MUTINYBIM_OIDC_CLI_CLIENT_ID` on the
authority and restart it. Set `MUTINYBIM_SERVER` locally, run
`mutiny auth login --native --member` and include `--native` on every call.
Your session uses your account's permissions. Scripts run locally and saves
require terminal confirmation. Only run scripts you trust.

## Ask an agent to work on a running model

Start a disposable Showcase with `npm run demo`. For a local OpenAI-compatible
server, save this example as `endpoint.json` and substitute the address and
model name your server uses.

```json
{
  "id": "local",
  "stack": "openai-compatible",
  "dialects": ["openai-chat"],
  "baseUrl": "http://127.0.0.1:8000/v1",
  "auth": { "scheme": "none" },
  "models": { "main": { "upstreamId": "my-local-model" } }
}
```

```sh
node packages/bim-cli/bin/mutiny.mjs agent "Use the grouped lengths example to add a sample window. Report its width." --model-server ws://127.0.0.1:3095/sync --model showcase-demo --endpoint endpoint.json --max-steps 12
```

Use a trusted endpoint. It receives the task and tool results, which may
contain model data. The local script runner executes generated scripts during
preview with your user permissions. Approval controls saving an edit.
For a bearer token, set the environment variable and use
`"auth": { "scheme": "bearer", "secretRef": "env:MUTINYBIM_AI_KEY" }`.

To limit what a run can spend, put the endpoint in a list and add a budget
and prices (USD per million tokens). The run stops before a call it
estimates would pass the limit, counting the usage the AI service reports at
the prices you give. A name it doesn't know is refused, so a misspelled limit
is never ignored. If a successful reply leaves out usage needed to check a
limit, you still get that reply. The router stops before the next request.
Check the provider’s usage before continuing.

```json
{
  "endpoints": [{
    "id": "vendor",
    "stack": "openai-compatible",
    "dialects": ["openai-chat"],
    "baseUrl": "https://ai.example.com/v1",
    "auth": { "scheme": "bearer", "secretRef": "env:MUTINYBIM_AI_KEY" },
    "models": { "main": { "upstreamId": "my-model" } }
  }],
  "budget": { "maxCostUsd": 5, "maxTotalTokens": 2000000 },
  "prices": { "vendor/my-model": { "input": 3, "output": 15, "asOf": "2026-12-01" } }
}
```

Without an endpoint file, `MUTINYBIM_AI_BASE_URL` and `MUTINYBIM_AI_MODEL`
name one OpenAI-compatible address (a firm proxy or a local server), with
the key in `MUTINYBIM_AI_KEY` if it needs one. Every call goes there and
nothing falls back to another address.

The default `--approve ask` requires a terminal and a yes for each edit.
With `--approve checks`, an unattended save requires a verified rehearsal
of the same output on a copy. Builds without verification refuse the save.
Use ask mode for exports and external analysis.

For a read-only comparison on Showcase G-025, ask the agent to run the
`ai-summary-check` example and report level names and the wall count.
Provider text streams to stderr. Press Ctrl+C to cancel the current reply
or pending approval. A cancellation or provider refusal exits 1 and leaves
earlier saved changes in place. A refusal during planning stops the run.

Read the Edits line or the `applies` array in `--json` to see what landed.
Exit code 0 means the conversation finished, including a declined proposal.
See [bim-agent](../bim-agent/README.md) for routing and receipts.

## Export a quantity handoff from a saved revision

```sh
node packages/bim-cli/bin/mutiny.mjs export quantities saved.model.json --sheet Q-101 --schedule lower-wall-quantities --revision 1 --out handoff.zip
```

Name the saved sheet and a native class-list takeoff view placed on it. The
command requires the revision you expect. Use `--snapshot-sha256` when you
also have the canonical saved model digest. It refuses to overwrite an existing
package or to print a takeoff that extends past the drawing area.

- `quantities.xlsx` has the schedule as printed, numeric native quantities
  with their units and measured basis, and the contributing element IDs.
- `drawing.pdf` is the complete selected sheet. Scoping the takeoff doesn't
  remove geometry, notes, or other views from that sheet.
- `report.json` records the same rows, the actual contributors, exclusions
  and the snapshot identity. `receipt.json` records the exact size and
  SHA-256 of each artifact.

This is a local estimating handoff, not an issued drawing. Procurement-only
items and PDF measurements are not model quantities. The scope is the selected
schedule's native items and visible quantity columns, not all quantities on the
sheet. Schedules that include linked model rows and sheets requiring
host-supplied image bytes aren't supported by this command.

To pair drawing PDFs and workbooks for several explicitly selected sheets
from the same saved revision, use `--selection pairs.json` instead of
`--sheet` and `--schedule`. The selection file is ordered and names one
schedule per sheet by exact sheet ID or unique number.
Give each pair exactly one `sheet` and one `schedule` field. Repeating either
field refuses the whole selection.

```json
[
  { "sheet": "Q-101", "schedule": "lower-wall-quantities" },
  { "sheet": "Q-102", "schedule": "upper-wall-quantities" }
]
```

```sh
node packages/bim-cli/bin/mutiny.mjs export quantities saved.model.json --selection pairs.json --revision 1 --out selected-handoff.zip
```

Each selected pair keeps its own workbook, full drawing PDF and report in
`sheets/01/`, `sheets/02/`, and so on. The top-level receipt records the
common model digest, each sheet and schedule identity, and each artifact's
exact byte count and hash. One invalid pair refuses the archive. There is no
combined quantity total or issue publication.

To try it with synthetic data:

```sh
node packages/bim-cli/bin/mutiny.mjs new test.model.json
node packages/bim-cli/bin/mutiny.mjs run packages/bim-cli/__tests__/fixtures/quantity-package.ts --model test.model.json --apply
node packages/bim-cli/bin/mutiny.mjs export quantities test.model.json --sheet Q-101 --schedule lower-wall-quantities --revision 1 --out test-handoff.zip
python packages/bim-cli/__tests__/fixtures/verify-quantity-package.py test-handoff.zip 5.432
```

The last step is an optional independent verification with OpenPyXL and
PyMuPDF. It reads the workbook and the PDF back and checks them against the
fixture's known dimensions and the recorded hashes.

## Score how an IFC file comes in

```sh
node packages/bim-cli/bin/mutiny.mjs score import building.ifc --out before.json
# change the importer, then:
node packages/bim-cli/bin/mutiny.mjs score import building.ifc --against before.json --out after.json
node packages/bim-cli/bin/mutiny.mjs score compare before.json after.json
```

The import score is the export score's sibling. It imports the file into a
new model (one level, Level 1 at 0) with the installed add-ons and lands it the way the app does
(`landImport`). It then reports on every object in the file. An object is
anything with a GlobalId and a placement, except spatial structure, zones,
openings, ports, grids and analysis members.

- **Shape.** Whether the file gives the object a shape, and whether web-ifc
  can draw it.
- **Native.** The object became one of our records. Its 3D body is compared
  with web-ifc's mesh of the original. It is *within* when its box is no more
  than 10 mm from the original and its volume differs by no more than 2%.
  If either mesh is open, or its faces are turned inconsistently, the volume
  can't be measured, so the object is *not checked*. That never counts as
  right. Objects that make one record together (a stair and its flights) are
  compared as their union.
- **Redrawn.** Doors, windows, stairs and rooms become our own types, so only
  their position, width and height are compared. A door or window is measured
  along its host wall, whichever way the wall runs. Across the wall it is off
  only when the original's centre lies more than 10 mm outside our body,
  because our body fills the wall and a file's is often only the frame. Rooms
  have no 3D body.
- **Doors and windows, against what the file states.** When the file gives a
  door or window an overall width and height, or an opening it fills, the
  score judges what a schedule and the wall's hole use. Nothing counts as
  right unless it was compared with a shape in the file:
  - The hole we cut is compared with the opening as web-ifc draws it: the
    distance between their centres along the wall, the bottom, the height,
    and the width when it can be read along the wall. Across the wall, the
    opening must go through all of our wall's thickness. Files often cut an
    opening deeper than the wall, on one side, so its centre there isn't
    compared.
  - Our stored width and height are compared with the stated ones.
  - Our own 3D body is compared with our own hole.
  - The file's body may reach up to 100 mm past the hole on any side and stay
    inside our wall: that is frame trim or a fitting gap. Those doors and
    windows are counted and listed on their own ("frame trim or gap in the
    file"). That alone doesn't make one off. Further than that is off.
    On a diagonal wall, the score uses the source frame to measure width
    along the wall when its axes line up. If the axes disagree and width
    cannot be measured, the report shows “width not compared”.
  - A stated width or height that no opening confirms is confirmed by the
    file's body when that matches within 10 mm. If nothing confirms it, the
    door or window is not checked and is listed as "size not compared", since
    the importer copied the stated size. A width or height the file doesn't
    state is compared with the body. With no opening, the body gives the place.

  When the file states neither a size nor an opening, the bodies are compared
  as above.
- **Linked.** The object stays on the linked model; the score gives the
  importer's reason. A record the model refused on landing says so.
- **Never mentioned.** The import report says nothing about the object.

Choose a new filename for each `--out`. The command refuses to replace any
existing file, including the original IFC or a prior score.

`--against` and `score compare` exit with 1 when a count gets worse, or when
any one object gets worse even if another gets better. They also exit with 1
when the two runs can't be compared: different files, missing digests,
different sets of objects or limits, only one run measured shapes, or
another web-ifc version drew them. An invalid file or a score whose totals disagree with its rows
gets one line and exit 2. `--no-shapes` skips web-ifc. Run one file per process, because web-ifc keeps memory
between files. The score is `scoreIfcImport` in `@permitzip/bim-ifc` (pure
TypeScript); shapes reach it through the `IfcImportShapes` port.
