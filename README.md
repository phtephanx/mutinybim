<p align="left">
  <img src="packages/bim-ui/assets/mutiny-logo.png" alt="MUTINY" width="96" height="96" />
</p>

# MUTINY

Open-source BIM software

## Download and run MUTINY locally

You need [Node.js](https://nodejs.org/) 22.13 or newer.

**Download** — [clone](https://github.com/permitzip/mutinybim), grab a
[ZIP of `main`](https://github.com/permitzip/mutinybim/archive/refs/heads/main.zip),
or pick a tagged build from
[Releases](https://github.com/permitzip/mutinybim/releases):

```bash
git clone https://github.com/permitzip/mutinybim.git
cd mutinybim
```

**Install and run** the in-memory editor demo (no database, Docker, accounts,
or keys):

```bash
npm ci
npm run demo
```

Open <http://127.0.0.1:3095>.

**Or run the full stack in Docker** (Postgres, model server, local sign-in,
editor):

```bash
docker compose up --build
```

Open <http://localhost:3095/m/demo?view=plan>.

**Hosted (no install):** [https://app.mutinybim.com](https://app.mutinybim.com)

---

# MutinyBIM

MutinyBIM is a browser-based building information modeling (BIM) engine. It is
built for many people and many AI agents editing the same model at the same
time. It is meant for every trade on a building project: architecture,
structural, civil, mechanical, electrical, plumbing, fire protection, the
general contractor, and the owner or developer who tracks cost.

The core idea is one shared kernel with trade add-ons on top. The kernel knows
elements, types, parameters, typed units, connected networks, spaces, phases,
sheets and commits. It does not know what a duct, a panel or a beam is. Each
trade is an add-on that plugs into versioned extension points. The add-ons in
this repository are built only through that contract, and tests hold them to
it.

MutinyBIM is open source under the Apache License 2.0. PermitZIP maintains it
and runs it in production in its own engineering work.

**Start here:** [`packages/bim-script/examples`](packages/bim-script/examples)
has over 30 runnable scripts covering full buildings, MEP routing, calculations,
drawing sets, deliverables, wall-alternative comparisons, and governance checks.
Run one with `npm run example -- rooftop-unit`, or paste it to an assistant
connected to the tool server.

## Current status

MutinyBIM is under active development and already runs end to end — from a
zero-config local browser editor (`npm run demo`) to a durable multi-user
Postgres model server (`services/bim-authority`), the hosted app
([app.mutinybim.com](https://app.mutinybim.com)), a standalone CLI
(`packages/bim-cli`), and an MCP tool server (`packages/bim-mcp`).

**In this repository now**

- **Shared kernel and core services:** discipline-agnostic model engine
  (`packages/bim-kernel`), typed units (`bim-units`), unit-aware formulas
  (`bim-formula`), solid geometry (`bim-geometry`), CAD/DXF/DWG helpers
  (`bim-cad`), real-time sync & branching (`bim-sync`), vector PDF sheets &
  plot verification (`bim-sheets`), IFC 4.3 export (`bim-ifc`), deterministic
  calculation plugins (`bim-calc`), read-only coordination lint (`bim-lint`),
  firm libraries (`bim-library`), and the versioned add-on contract (`bim-pack`).
- **Trade add-ons:** architecture, structural, civil (grading TINs, storm &
  site utilities, parking/photometrics), site constraints, development
  (quantity-only pro forma), electrical (panels, circuits, feeders, fault
  current, one-line), mechanical (air networks, ducts, ventilation), plumbing
  and gas (water, sanitary, vent, fuel gas, risers/isometrics), thermal &
  EnergyPlus modeling (`bim-pack-thermal`), plus fire protection inside the
  first-party bundle.
- **Multi-firm collaboration, branches & visual review:** working copies &
  independent forks, copy-rights governance, fail-closed audience privacy
  (`projectModelForAudience` strips firm-scoped private notes outside their
  authorized party), visual 3D branch comparison (`Compare` in the editor),
  and an in-editor **Agent Review Queue** for inspecting proposed agent edits
  as before/after 3D overlays and property diffs before approving, returning
  with pinned feedback, or declining.
- **Project Hub & governance:** determinations & provenance Storybook,
  questions/RFIs with custody, submittals & divergence checks, responsibilities,
  deliverable matrices, exact-audience date schedules, budget/quantity reviews,
  change orders, and issued drawing-set receipts.
- **Viewers, schedules & Building Model editor (`packages/bim-editor`):** plan,
  3D, section/elevation and Arch D sheet views, placing, routing and sizing,
  live schedules (`bim-grid`, `bim-schedules-ui`), callouts, redlines, and
  drawing control. Runs in any host implementing `packages/bim-editor-host`,
  including the zero-setup in-memory demo (`npm run demo`).
- **Agent-first scripting & core MCP (`bim-script`, `bim-script-runner`, `bim-mcp`,
  `bim-plugin`):** a small core MCP server (at most 10 tools) backed by the
  TypeScript scripting kit (`@permitzip/bim-script`), sealed per-script
  execution, pinned editor selections, and exact action review receipts. All
  other single-purpose MCP servers and tool packs (`packages/bim-mcp-packs`,
  `--packs`) are **deprecated** in favor of the core MCP server + scripting kit.
- **CLI, model server & hosted web app:** `packages/bim-cli` (`mutiny`),
  `services/bim-authority` (durable Postgres commits, WebSocket live sync,
  native OIDC sign-in and per-model RBAC), `apps/mutinybim-web`
  ([app.mutinybim.com](https://app.mutinybim.com)), and a one-command Docker
  stack (`docker compose up`).
- **Performance gate:** measured budgets for 250,000-element models enforced in
  CI ([docs/PERFORMANCE.md](docs/PERFORMANCE.md)).

**Host-provided features**

- Optional enterprise integrations (external file storage, linked Revit/ACC
  models, hosted auth and persistent firm libraries) plug into
  `packages/bim-editor-host`. The local demo runs standalone in memory (with
  optional SQLite persistence for firm parts).

See [ROADMAP.md](ROADMAP.md).

## Quick start

You need Node 22.13 or newer.

```bash
npm ci
npm run demo
```

Open <http://127.0.0.1:3095>. The editor opens the **Showcase Campus** model —
a full multi-discipline creative studio and data hall campus (architecture,
structural steel frame & footings, mechanical RTU/CRAH & flex ductwork,
480V/208V electrical distribution & photometrics, plumbing/gas risers & site
utilities, civil grading TINs, thermal envelope, Project Hub determinations &
deliverables, 50+ Arch D drawing sheets, working copies with revision history,
and a seeded Agent Review Queue) against an in-memory model
on the dev server. The first start
builds the editor (about a minute); later starts reuse that build. Open the
same address in a second window with `&name=Priya` added to edit together.
Nothing is saved when you stop the server.

[Open revision history](http://127.0.0.1:3095/m/showcase-demo?view=history)
to explore the local showcase. Choose **All** and search for `Cooling` to
compare closed, conflicting and merged alternatives. Search for `Rack power`
to expand a long run of edits, or `Rack layout` to compare a moved row in 3D.
The `MEP · Phase 2` branch has landed its electrical changes while mechanical
work remains open. Use `BIM_DEV_SHOWCASE_HISTORY=0 npm run demo` to start
with only the three original working copies.

Other focused showcase demos:

```bash
npm run demo:arch        # two-story architectural pavilion (walls, roofs, stair, RCP, sections)
npm run demo:electrical  # commercial electrical power, lighting, controls, schedules & one-line
npm run demo:enlarged    # enlarged plans, sections & elevations with live callout bubbles
npm run demo:mechanical  # legacy mechanical-only rooftop unit & duct fixture (f-a-demo)
```

### The full stack, with Docker

You need Docker with Compose v2.

```bash
docker compose up --build
```

Open <http://localhost:3095/m/demo?view=plan>. This time the editor talks to
the real model server, which keeps every edit in Postgres: stop the stack,
start it again, and the model is still there. Open a second window with
`&name=Avery` to edit together. The people who can sign in are You, Avery,
Priya and Sam (a local sign-in for one computer; never expose it).
`docker compose down -v` deletes the model. What each service does:
[docker-compose.yml](docker-compose.yml).

### Standalone model server with browser sign-in

Use Docker with the Compose plugin. The standalone stack has its own project and
database volume. An existing project-backed installation can continue using
the command above with its original volume and project permissions. Both
stacks use the same loopback ports, so stop the running stack before switching.

```bash
docker compose -f compose.native.yml up --build -d
```

1. Open `http://127.0.0.1:3095/m/east-plant?view=plan`. Use the exact host in
   this address. The local development accounts are `mara` and `jules`, with
   the demo password `east-plant-local-demo`. An operator may set
   `MUTINYBIM_DEMO_PASSWORD` to a replacement of at least 16 characters.
2. Sign in as Mara. Open **Manage → Manage members** and copy **Your person ID**.
   A first sign-in creates a person. The operator then designates the first
   owner. Substitute Mara’s copied ID for `PERSON_UUID` in this command.

   ```bash
   docker compose -f compose.native.yml exec authority node --import tsx src/create-native-model.ts east-plant --owner PERSON_UUID
   ```

3. Reload the model and sign in again. In a second browser profile sign in as
   Jules and copy Jules’s person ID. From Mara’s **Manage members**, look up
   that ID, choose a role and confirm. Jules can now reopen East plant with
   those permissions. **Manage → Sign out** ends the current tab’s session.
4. To stop and resume with the saved model and roles, run
   `docker compose -f compose.native.yml down`, then
   `docker compose -f compose.native.yml up -d`. Keep the named volume.

For another provider, register `http://127.0.0.1:3095/auth/native/callback`
for local testing, set `MUTINYBIM_OIDC_ISSUER` and `MUTINYBIM_OIDC_CLIENT_ID`
and, for a confidential client, `MUTINYBIM_OIDC_CLIENT_SECRET`. Recreate
the authority with the new configuration. The bundled development provider still
listens on `127.0.0.1:9999`. The authority accepts sign-in from its configured
issuer. An identity at a different issuer
is a separate person. [Native session and role guide](services/bim-authority/NATIVE-SESSIONS.md)

Other root commands:

```bash
npm test           # unit tests (Jest)
npm run typecheck  # TypeScript for everything (first run: npm ci --prefix services/bim-authority)
npm run lint       # ESLint, including the boundary and license rules
npm run example -- rooftop-unit   # run an example script against a fresh model (packages/bim-script/examples)
npm run mutinybim-script -- run script.json --slice slice.json   # run a script against a model slice
npm run mcp        # the tool server on stdio, for an assistant to start (see below)
npm run mcp:http   # the tool server at http://127.0.0.1:3333/mcp
npm run perf:bim:ci    # the perf gate at 250k (MUTINYBIM_PERF_BUDGETS=relative on a busy machine)
npm run perf:suites    # the perf tests that build a full-size model, one at a time
npm run proof-packs -- origin/main HEAD   # the proof-pack commit rule over a range
```

`BIM_DEV_PORT=3096 npm run demo` starts the demo on another port.

To keep a reusable parts catalog on this computer, run the in-process demo with
`BIM_DEV_FIRM_PARTS_DB="$HOME/mutinybim-parts.sqlite" npm run demo`.
This starts the editor on loopback. Publish a drawn part and its sizes in one
project, then open **Place part** in another. Restart with the same database
file to keep revisions and publish receipts. If a save reply was lost, opening
the editor at the same address with the same browser profile and demo name
recovers the original publish. Demo project models still live in memory.
The [RTU-10 walkthrough](packages/bim-editor/demo/firm-parts.md) includes two
sample projects for trying publish, placement and update review.

### Measure the sync hub

Run `npm run soak -- --peers 16 --minutes 5 --seed 1 --out tmp/soak-16` on a quiet machine.
A separate loopback WebSocket hub uses an in-memory store. Every 500 ms one seeded peer
edits the model and each active peer sends presence. Half reconnect together and one later
reads slowly. Latencies start at the scheduled tick and end at receipt of a changeset,
author outcome or another peer's presence. Workers handle up to eight peers each.
Inspect `soak.json` for generator lag flags, revision and idempotency checks, snapshot
catch-up, the stream hash and hub heap and RSS every 10 seconds. Post `soak.md` on
[#1522](https://github.com/permitzip/mutinybim/issues/1522) with hardware, OS, Node,
commit, arguments, concurrent work and any lag flag. Compare runs with matching inputs.

## Repository map

Package names use the `@permitzip/bim-*` prefix. Tagged releases publish
them to GitHub Packages (see [docs/RELEASING.md](docs/RELEASING.md)). To
change the code, work in this workspace.

**Foundations**

| Package | What it does |
| --- | --- |
| `packages/bim-units` | Typed quantities: dimensions, quantity kinds, a unit registry for every trade, explicit conversion, display profiles. No dependencies. |
| `packages/bim-formula` | A small, pure formula language over fields with units, for schedule columns, tags and library calculations. |
| `packages/bim-geometry` | Solid programs (profiles, extrude, revolve, join, cut, intersect) turned into triangle meshes with manifold-3d, with a mesh cache. |
| `packages/bim-cad` | CAD/DXF geometry, layers, blocks, and 2D drawing import/export helpers. |

**Kernel**

| Package | What it does |
| --- | --- |
| `packages/bim-kernel` | The model engine: element kinds and types, intent commands, connected routing, propagation, validation, derived values, the commit policy, the sheet scene graph and the add-on extension points. Runs the same in the browser, on a server and in workers. |

**Services on the kernel**

| Package | What it does |
| --- | --- |
| `packages/bim-sync` | Backend-neutral sync: the wire protocol, the sequencer, the commit store contract (leases, idempotency), group commit, the client with catch-up, and the authorization contract. |
| `packages/bim-sheets` | Vector PDF output for sheets, and IFC plan backgrounds cut on Node. |
| `packages/bim-ifc` | IFC 4.3 export: kernel model to STEP Part 21, reading the add-on registries so anything an add-on defines exports with no exporter change. |
| `packages/bim-calc` | Calculation plugins: one deterministic, unit-typed interface for every trade, with versioned code and design-criteria packs. Every result names the clause or method it rests on. |
| `packages/bim-lint` | Coordination checks over a model revision: clashes, equipment placement, nearby elements, document checks. Read-only. |
| `packages/bim-library` | The firm library format (classes, fields, calculations, schedule and tag templates, scripts), layering and pinning, the add-on package format, and a file-backed library provider. |

**Add-on contract**

| Package | What it does |
| --- | --- |
| `packages/bim-pack` | The one import an add-on uses: the versioned pack contract, every extension point, a test harness and the conformance suite. |
| `packages/bim-plugin` | MutinyBIM's Agent Plugins 1.0 package: the core MCP server (`/mcp`) + `@permitzip/bim-script` skill, plus the legacy tool-pack catalogue (non-core per-pack MCP servers and tool families are **deprecated** in favor of scripting). |
| `packages/bim-first-party` | Installs the add-ons every host loads: electrical, plumbing and gas, mechanical, fire protection, architecture and structural. One call: `installFirstPartyAddOns()`. |

**Trade add-ons**

| Package | What it does |
| --- | --- |
| `packages/bim-pack-architecture` | Grids, walls, doors, windows, openings, floors, ceilings, roofs, columns and stairs, with joins, host voids and room bounding. |
| `packages/bim-pack-structural` | Steel beams, columns and pad footings, a small wide-flange catalogue, live loads by use, tributary areas and the gravity load path. |
| `packages/bim-pack-civil` | Storm catchments, inlets, manholes, outfalls and alignments, with rational-method runoff down a gravity network. |
| `packages/bim-pack-site` | Site constraints (setbacks, easements, flood zones, utility capacity) and parcels as records, so site rules hold before a building is drawn. |
| `packages/bim-pack-development` | Program areas and deal assumptions, and a pro forma priced with the reader's own cost source. The model never stores money. |
| `packages/bim-pack-electrical` | Panels, circuits, feeders and loads, load flow, the one-line diagram, panel schedules, symbols and electrical calcs and checks. |
| `packages/bim-pack-mechanical` | Air networks, duct design and sizing, insulation, ventilation, pressurization and make-up air. |
| `packages/bim-pack-plumbing` | Water, drainage, vent and fuel gas networks, fixture units, hydraulics, gas pressure zones, risers and isometrics. |
| `packages/bim-pack-thermal` | Thermal envelopes, design-day analytical solver, and EnergyPlus (`epJSON`) export/simulation bridge. |
| `packages/bim-pack-tutorial` | Minimal reference add-on demonstrating the pack extension points end to end. |

**Viewers and UI**

| Package | What it does |
| --- | --- |
| `packages/bim-viewer` | The browser plan editor used by the demo: plan editing, live presence and a live sheet. |
| `packages/bim-viewer-3d` | The 3D view: three.js geometry from the kernel, linked IFC references, plan cut, section box and picking. |
| `packages/bim-ui` | Brand, theme contract and provider (scoped `--mutiny-*` CSS variables), and vendored shadcn/ui primitives. |
| `packages/bim-grid` | A virtualized data grid: windowing, keyboard, ranges, clipboard, editors, frozen columns, ARIA grid. Knows nothing about BIM. |
| `packages/bim-schedules-ui` | Schedule screens: the schedule grid, the schedule builder and the library browser. |

**AI**

| Package | What it does |
| --- | --- |
| `packages/bim-ai` | The LLM layer: vendor-neutral messages, OpenAI and Anthropic adapters, retries, routing with budgets and a data policy, and receipts. No dependencies; imports no other MutinyBIM package. |
| `packages/bim-agent` | The bounded agent loop behind `mutiny agent`: the model writes kit scripts, and the loop checks, previews and applies them through the core tools, with an approval the host owns, budgets and receipts. Adds no MCP tool. |

**Tools and servers**

| Package | What it does |
| --- | --- |
| `packages/bim-script` | The scripting kit: `defineScript`, typed parameters, a recorder over kernel commands, checks, the runner contract and the `mutinybim-script` command. |
| `packages/bim-script-runner` | Runs one script per fresh Node process with the kit's caps and an empty environment. Bundles to two files a sealed host bakes into its image; `LocalScriptRunner` runs them on your own computer, and `ContainerScriptRunner` runs them in a fresh sealed container per script for hosting other people's scripts. |
| `packages/bim-mcp-packs` | **Deprecated.** Legacy single-purpose MCP tool packs (`--packs`), being retired in favor of the core MCP server (`@permitzip/bim-mcp`) + `@permitzip/bim-script`. |
| `packages/bim-mcp` | The core MCP tool server (at most 10 tools: run/check/apply scripts and core reads), a host interface (identity, permissions, approvals, script runner, model server), and the `mutinybim-mcp` command (stdio or HTTP). |
| `packages/bim-editor` | The Building Model editor: its screens, vendored shadcn/ui primitives, the host provider and a standalone host for this computer. |
| `packages/bim-editor-host` | The host contract the editor runs on (model server address, identity, storage, optional services) and its conformance check. |
| `packages/bim-object-store` | Where a host keeps stored files (sets, exports, pictures): one small `ObjectStore` interface, an in-memory store and a disk store (`/disk`). Bucket backends plug in behind it. No dependencies. |
| `packages/bim-site-context` | The server half of the editor's site context: one `POST /api/site-context` handler for every host (buildings, terrain and aerial imagery around a site, simulated offline or fetched live) and the `DemSource` interface for choosing where elevations come from. |
| `packages/bim-devserver` | The dev server and demo editor: an in-memory sequencer behind the real sync protocol, seeded working copies, and local Agent Review Queue. Not a production service. |
| `packages/bim-cli` | The `mutiny` command: work with a model file without the editor (new, info, query, run, check, export IFC, render a sheet, `mcp` and `agent`), each a thin wrapper over the kit, the kernel and the local tool server. Adds no MCP tool. |
| `apps/mutinybim-web` | The free hosted web application ([app.mutinybim.com](https://app.mutinybim.com)): accounts, saved models, sharing, editor, bring-your-own AI, and hosted `/mcp` endpoint. |
| `services/bim-authority` | The model server: sign-in first, one lease-holding owner per model, durable commits in Postgres, live sync and live schedules over WebSocket. |

## Architecture in one page

Layers, lowest first. A lower layer never imports a higher one. A test walks
every import and fails on a new violation or a new import cycle.

1. Units, formula and geometry.
2. The kernel.
3. Sync, sheets, IFC, calculations, lint and the library.
4. Add-ons, through the contract only.
5. Viewers and UI.
6. The dev server and the model server.

Every change to a model is an **intent command** (`route_run`, `move_elements`,
`create_level`, …). A client runs the command locally to preview it. The server
runs the same command again on the current model with its own code, checks for
conflicts with edits made since the client's base revision, and commits a
**changeset**. Everyone else receives the changeset. People and agents use the
same commands and the same checks.

More: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md),
[docs/ADD-ON-CONTRACT.md](docs/ADD-ON-CONTRACT.md),
[docs/SCRIPTING.md](docs/SCRIPTING.md),
[docs/PERFORMANCE.md](docs/PERFORMANCE.md).

## Working with AI assistants

MutinyBIM is agent-first. Connect Claude, ChatGPT, Cursor or any other MCP
client to the tool server and ask it to change the model:

```bash
npm run mcp:http    # or let your assistant start `npm run mcp` itself (stdio)
```

The core tool server has a deliberately small tool list (at most 10 tools). Its
main job is running scripts: the assistant reads the kit's reference, writes a
script, checks it, runs it for a preview that changes nothing, and lands it
after you approve in your assistant. Walls, routes, equipment, circuits, sheets
and schedules are kit functions inside `@permitzip/bim-script`, not separate MCP
servers or tools, so the assistant's context stays small however much the kit
grows. All non-core MCP servers and legacy `--packs` tool families in
`packages/bim-mcp-packs` are **deprecated** in favor of the core MCP server +
scripting kit. Setup for each assistant and a worked example:
[docs/CONNECT-AN-AGENT.md](docs/CONNECT-AN-AGENT.md).

Assistants can also work without the tool server:

- **Scripts on the command line.** `mutinybim-script` runs a script against a
  slice of a model and checks the output.
- **The sync protocol.** A program connects to the dev server (or the model
  server) over WebSocket and sends the same commands a person's editor sends.
- **The plugin standard.** `packages/bim-plugin` describes MutinyBIM as an
  [Agent Plugins 1.0](https://agent-plugins.org) package: `plugin.json`,
  `mcp.json` (shipping the single core `/mcp` server), and skills. Legacy
  per-pack MCP servers (`/packs/<slug>/mcp`) are **deprecated** in favor of
  the core MCP server + `@permitzip/bim-script`.

Agents never get more access than the person they act for. An agent edits
under its own name, tied to that person, and nothing lands until a person
approves it.

## Contributing

We welcome contributions from engineers, architects, contractors, developers
and software people. You do not need to be added to the repository. Fork it,
open an issue, or send a pull request. Start with
[CONTRIBUTING.md](CONTRIBUTING.md).

- A starting task: [good first issue](https://github.com/permitzip/mutinybim/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22).
- Questions, ideas and show-and-tell go in [Discussions](https://github.com/permitzip/mutinybim/discussions). Bug reports and feature requests use the issue forms.
- Every commit needs a DCO sign-off (`git commit -s`). No other paperwork.
- Build on the shared kernel, never beside it. Trade logic goes in add-ons.
- Engineering calculations get the `needs licensed review` label: an
  invitation to a courtesy review by a licensed professional in that
  discipline, not a seal or a sign-off. A maintainer decides when the pull
  request proceeds.

Please read [Governance](GOVERNANCE.md). Report security problems privately: see
[SECURITY.md](SECURITY.md).

## Engineering disclaimer

MutinyBIM is software, not engineering judgment. Built-in values and formulas
are labelled where they need checking for permit work, and licensed tables
(such as fitting loss databases) are not bundled. A licensed professional is
responsible for any design that relies on it.

## License and trademarks

Code is licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE)
for third-party notices.

"MUTINY" is a trademark of Archingen, PLC (d/b/a PermitZIP). "Mutiny" and
"MutinyBIM" as used for this software, and the MUTINY logo, icon and
illustration, are also trademarks of Archingen, PLC, which controls their
use. The Apache-2.0 license does not grant trademark rights. See
[TRADEMARKS.md](TRADEMARKS.md).

Copyright 2026 PermitZIP.
