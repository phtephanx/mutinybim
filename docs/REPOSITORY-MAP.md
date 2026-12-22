# Repository map

What is in this repository, package by package. [Architecture](ARCHITECTURE.md)
explains how the packages fit together.

## What works today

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
  (project costs and income with user-supplied assumptions), electrical (panels, circuits, feeders, fault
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
  CI ([docs/PERFORMANCE.md](PERFORMANCE.md)).

**Host-provided features**

- Optional enterprise integrations (external file storage, linked Revit/ACC
  models, hosted auth and persistent firm libraries) plug into
  `packages/bim-editor-host`. The local demo runs standalone in memory (with
  optional SQLite persistence for firm parts).

## Packages

Package names use the `@permitzip/bim-*` prefix. Releases publish to GitHub
Packages when maintainers enable `MUTINYBIM_PUBLISH`. See [Releasing](RELEASING.md)
for details. To change the code, work in this workspace.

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
| `packages/bim-moves` | Opt-in, read-only motion checks for straight slides and contact with linked geometry. |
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
| `packages/bim-pack-openings` | Unofficial, opt-in: door hardware sets, a door hardware schedule and checks on doors, using made-up openings. |
| `packages/bim-pack-door-detailer` | Unofficial, opt-in: wires a hardware set into an electrified opening and checks every state it can reach. |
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
