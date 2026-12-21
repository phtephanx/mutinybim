# Connect an AI assistant

MutinyBIM is built for AI agents to work beside people. This page says how an
outside assistant (Claude, ChatGPT, Grok, Cursor, Codex or any other) works
with this repository **today**, and what is coming.

The short version:

| Today | Coming |
| --- | --- |
| Connect any MCP client to the core tool server (`packages/bim-mcp`, at most 10 tools) and change a model by running `@permitzip/bim-script` scripts, approving each change. (Legacy single-purpose `--packs` servers in `packages/bim-mcp-packs` are **deprecated** in favor of scripting.) | Hosted services for the remaining host-step integrations (Autodesk Docs linking, persistent firm libraries). |
| Write and check scripts with the scripting kit and its command line. | The full editor in the open packages, so tools and screens share one host. |
| Drive a live model over the sync protocol, as the demo's scripted agents do. | A hosted free app you can point your own assistant at. |

## Rules that hold for every agent

- **An agent never has more access than its person.** An agent acts for one
  signed-in person, under its own actor id tied to that person, with exactly
  that person's capabilities.
- **Same commands, same checks.** An agent sends the same intent commands as
  the editor. The server re-runs every command on the current model and
  refuses conflicts in words. Nothing an agent sends is trusted as written.
- **People approve.** Script output is a set of ordinary edit batches with a
  label and a preview, meant to be approved by a person before it lands. How
  approval looks is up to the host application.
- **Your assistant, your bill.** MutinyBIM does not call an AI model itself.

## 1. The tool server

`packages/bim-mcp` serves MutinyBIM's agent tools over the Model Context
Protocol, on stdio (your assistant starts it) or streamable HTTP (your
assistant connects to a URL).

### The tools

The core pack is small on purpose. Its main job is running the scripts your
assistant writes; everything else a model can do (walls, routes, equipment,
circuits, sheets, schedules) is a function in the scripting kit, so the
assistant learns the kit instead of a hundred tools.

| Tool | What it does |
| --- | --- |
| `bim_script_reference` | Start here, once per conversation. A short index: the workflow, the kit's functions by name, whether scripts can run here. Use `namespace` to browse one part of the kit. If you get `next_offset`, repeat the same lookup with that value as `offset`. Use `search` to narrow the list, `topic` for one function or recipe whole, `command` for one command's fields, `example` for a whole script. |
| `bim_check_output` | Lint and syntax of a script with line numbers, kit functions and commands that don't exist, what its reads would send, or the kernel's checks on an output. Runs nothing. |
| `bim_run_script` | Runs a script and checks its output: a preview. Saves nothing; returns what would change, `apply_with` and the script's `script_id`. |
| `bim_apply_output` | Lands the preview as one undo step after you approve. Re-runs the script, with what the preview ran with, and lands only exactly what was previewed. |
| `bim_save_part_type` | Saves a part script's part types and the script to the library after you approve. |
| `bim_model_summary` | Counts by kind, levels, zones, systems, open issues, questions, and the revision read. |
| `bim_query_elements` | Elements by kind (the kernel's, like `wall`, or an add-on's, like `architecture.sweep`), class, area and discipline, with the facts an edit needs. |
| `bim_inspect_network` | One element's connected system, up to its equipment. |
| `bim_validation_issues` | Open validation issues with the elements involved. |

### Browse all runnable examples

The opening index features a few examples. Call
`bim_script_reference({ examples: "list" })` to get names in catalog order.
If `next_offset` is a number, repeat the call with that number as `offset`
until `next_offset` is null. Use `bim_script_reference({ example: "rooftop-unit" })`
to read one script. Listing names works even when running scripts is disabled.

### Continue a reference search

For example, call `bim_script_reference({ namespace: "routes", search: "route a drain" })`.
If the reply includes `next_offset`, keep the namespace, search and any
`target_add_ons` unchanged and set `offset` to that number. Repeat until
`next_offset` is absent.

If a connector cannot send `offset`, refresh its tool definitions. Check
`tools/list` on a fresh connection for an optional integer `offset` on
`bim_script_reference`. A connector may still hold an older schema. When
the complete list fits, `remaining_topics` gives the names beyond the
current page in order. Pass one name as `topic` on its own, keeping any
`target_add_ons`. If that list is absent on a partial page, narrow the
search or refresh the connector before continuing.

For sheet review, query `kinds: ["drawing_item"]`. Each row identifies its
shape and `owner_id`. The first point is in paper mm on a sheet or model mm
in a view, including plans, sections, elevations and details. For a computed
table, `table_kind` identifies its source. Scoped tables also report
`table_scope` and, for a level or zone, `table_scope_id`.

The `text` preview contains up to 160 UTF-16 code units of authored text.
For field blocks this is the template or table caption, before rendering.
If `text_truncated` is true, use a script with
`reads: { kinds: ["drawing_item"] }` on the same branch and revision.
Find the item with `ctx.model.ofKind("drawing_item").find(item => item.id === id)`.
Read `item.note.paragraphs` for rich text, `item.text` for plain text or
`item.block.template` for field blocks. Report long text in slices to fit
report limits.

Add-on packs register more tools on the same server through the extension
point (`BimToolPack` in `packages/bim-mcp/src/server.ts`), without touching
the core. Pack membership lives in one place, the `packages/bim-plugin`
catalogue.

**Legacy single-purpose tool families** (parts and equipment, routing and
fittings, electrical and plumbing, views, sheets, drafting and detailing,
drawing sets, schedules, coordination lint, groups and phases, linked models)
live in `packages/bim-mcp-packs`. **These legacy MCP packs are being retired in
favor of `@permitzip/bim-script`**: no new single-purpose MCP tools will be
added, and the daily-driver MCP surface stays at **10 tools at most**. Of the
159 pack tools, **138** are already covered by scripts (see
[Scripting coverage](./SCRIPTING-COVERAGE.md)) and return a hint pointing to
their script equivalent when called; only **21** remain genuine host steps
(rendering, printing, issuing, firm/schedule libraries, Autodesk Docs, lint
settings, and AI cut-sheet/picture reads). Start the server with `--packs
<family>` or `--packs all` only when you need one of those host-step tools (or
a legacy workflow during migration). On your computer, printed sheets, issued
sets and saved pictures are written under `--files <dir>` (default
`./mutinybim-files`); schedules, firm parts, lint settings and route defaults
are kept in memory; and the few tools that need a hosted MutinyBIM (Autodesk
Docs linking, branches, reading a picture with AI, a project's adopted code
editions) answer in plain words that they aren't available here. Every edit any
pack makes asks you first, like the core's.

### Start it

```bash
npm install
npm run mcp:http                     # http://127.0.0.1:3333/mcp
# or
npm run mcp                          # stdio (normally your assistant starts it; see below)
```

| Option | Default | What it does |
| --- | --- | --- |
| `--http`, `--port <n>`, `--host <h>` | stdio | Streamable HTTP at `http://127.0.0.1:<port>/mcp`. It listens on this computer only unless you pass `--host`. |
| `--model-server <ws url>` | in memory | Use a running model server, for example the demo's `ws://127.0.0.1:3095/sync` (`npm run demo`), with `--model <id>` for each model. |
| `--model <id>` | `demo` | Models to serve (in memory: each starts with one level). |
| `--approve ask\|auto` | `ask` | `ask`: every change asks you in your assistant first. `auto`: changes land without asking. A local demo only. |
| `--read-only` | off | Reads and previews only; every edit and save is refused. |
| `--no-scripts` | off | Scripts are refused. |
| `--runner local\|container` | `local` | Where scripts run. `container`: each script in a fresh sealed Docker container (see below). `--runner-image <tag>` picks the image. |
| `--packs none\|all` | `none` | **Deprecated.** Adds legacy single-purpose tool families from `bim-mcp-packs`; use `@permitzip/bim-script` through the core server instead. |
| `--files <dir>` | `./mutinybim-files` | Where printed sheets, issued sets and saved pictures go. |

For cut sheets, the server reads from the `--files` directory. Sheet images
come from its `images/` folder. Either root can point to another volume.
If you use symbolic links or Windows junctions inside these folders, copy
the files into place or link the root folder itself before upgrading.

The in-memory model server keeps nothing after the server stops.

When the OS-local tool server edits Main through a hosted MutinyBIM agent key,
a supported file-backed authority returns `save_receipt` with the exact model
and `committed_revision` only after saving that snapshot. Approval and an
in-memory update alone do not produce it. If the save is unconfirmed, check
the model before trying again. The in-memory demo and older authorities do
not provide this snapshot receipt.

### Try a linked wall on local Showcase

Start `npm run demo` and wait for Showcase to connect. In another terminal
at the repository root run `node --import tsx scripts/bim/showcase-ifc.mjs`.
Connect to `http://127.0.0.1:3397/mcp`. This opt-in launcher cuts the synthetic
studio IFC at 1219.2 mm and supplies the cut wall to the local Showcase script host.
The launcher also supplies a synthetic ceiling at 2400 mm for the P-108 printed
3D view. Compare `documents.renderSheet` with and without `linkedModels: false`.
The ceiling is a demo fixture added separately from the wall cut.
It uses loopback and asks for approval. Set `BIM_DEV_PORT` and `BIM_MCP_PORT`
to change the default ports of 3095 and 3397.

Find `linked-wall-receptacle` with `bim_script_reference`. Check and preview
its source on a fresh demo. Expect one duplex at station 533.25 mm on the
partition west of the building on E-101. The existing R-IFC sits at 1066 mm.
A script calling `ctx.model.snapToLinkedWall` at R-IFC with `cutZMm: 1219.2`
should return the same wall and station. Requesting 1300 mm should return
`null`. This fixture supplies script geometry only. The editor's live link
refresh requires a loaded reference.

The same read works on a branch and on a branch made from that branch. Find
`branch-linked-register`, make a branch with `branches.create`, and preview
the example with `branch` set to it. The preview returns `linked_revisions`
(both IFC revisions) and `apply_with.args` carries them. To try a replaced
link, copy `scripts/bim/studio.ifc` elsewhere, start the launcher with
`BIM_SHOWCASE_IFC` set to the copy, preview, then save any change to the
copy. `bim_apply_output` refuses and names the new revision. Main keeps
reading the file directly. This demo has no sign-in, so it shows the
revision check only. Hosted access rules are in the MutinyBIM Web README.

The launcher links a second synthetic file, `scripts/bim/rooms.ifc`, 60 m west
and 60 m north of the origin. It is converted and read the way the hosted app
reads a link, so a script gets what the file states. Find
`linked-room-schedule` with `bim_script_reference`, check it and preview it.
Expect four rooms on Level 1: 101 Classroom and 103 Art Room at 27 m² each,
six corners, and 102 Storage and 104 Kiln Room at 9 m², all with
`outlineFrom: "mesh"`. Expect two exterior walls at 0.35 W/(m²·K) and two
windows at 1.8 W/(m²·K) with a solar heat gain of 0.4, each naming its wall
with `wallFrom: "ifc"`. Showcase sheet G-913 lists the same rows.

### Approvals

Every change asks you before it lands. The server asks through your
assistant (MCP elicitation): you see what will land and approve or decline;
the assistant cannot answer for you. If your assistant cannot ask (it does
not support elicitation), changes are refused in words and nothing lands.
`--approve auto` lands changes without asking; use it only for a local demo
on your own computer.

### Where scripts run

On your computer, each script runs in a fresh Node process with Node's
permission model (it reads only its own bundle and writes nothing), an empty
environment, and the kit's caps (1 GB memory, 30 s, 2 MB of output). Node
cannot deny a process the network, so this runner is for **your own
scripts on your own computer only**. Never use it to run other people's
scripts on a shared server.

A host that runs other people's scripts runs the same two runner files on a
sealed machine with a deny-all network. `ContainerScriptRunner`
(`@permitzip/bim-script-runner/container`) does that on any machine with
Docker: each run gets a fresh container with no network, a read-only file
system, user nobody, no capabilities and an empty environment. Before the
first run it checks the container and refuses scripts, saying why, if any of
that doesn't hold. Build the image from the checkout:

```bash
docker build -f packages/bim-script-runner/Dockerfile -t mutinybim-script-runner .
```

Then start the tool server with `--runner container`. If the container
can't be used, the server says why and refuses scripts. It never falls back
to the local runner.

[The runner's README](../packages/bim-script-runner/README.md) covers
running it and its limits.

### Connect your assistant

Use the absolute path to your checkout in place of `/path/to/mutinybim`.

**Claude Desktop** (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "mutinybim": {
      "command": "node",
      "args": ["/path/to/mutinybim/packages/bim-mcp/bin/mutinybim-mcp.mjs"]
    }
  }
}
```

**Claude Code:**

```bash
claude mcp add mutinybim -- node /path/to/mutinybim/packages/bim-mcp/bin/mutinybim-mcp.mjs
# or, with npm run mcp:http running:
claude mcp add --transport http mutinybim http://127.0.0.1:3333/mcp
```

**Cursor** (`.cursor/mcp.json` in your project, or `~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "mutinybim": {
      "command": "node",
      "args": ["/path/to/mutinybim/packages/bim-mcp/bin/mutinybim-mcp.mjs"]
    }
  }
}
```

or, over HTTP: `{ "mcpServers": { "mutinybim": { "url": "http://127.0.0.1:3333/mcp" } } }`.

**ChatGPT** (a custom connector in developer mode) and other hosted
assistants connect from the internet to an HTTPS address, so they cannot
reach `127.0.0.1`. To try it, run `npm run mcp:http` and put it behind an
HTTPS tunnel you control, for as long as you are trying it, and keep
`--approve ask`. The local server has no sign-in, so anyone who has the
tunnel address can read your models; never share it.

**Any other MCP client:** stdio with the command above, or streamable HTTP at
`http://127.0.0.1:3333/mcp`.

### A worked example

Ask your assistant: *"In the MutinyBIM model `demo`, add a second level 4 m
above Level 1 with a script."* It does this:

1. `bim_script_reference` with no arguments: scripts can run here, the
   workflow, the kit.
2. It writes the script:

   ```ts
   import { defineScript } from "@permitzip/bim-script";
   export default defineScript({
     kind: "layout",
     reads: { levels: true },
     parameters: {},
     run(ctx) {
       ctx.edit({ type: "create_level", levelId: "level-2", name: "Level 2", elevationMm: 4000 });
     },
   });
   ```

3. `bim_check_output({ model_id: "demo", script: { source, reads: { levels: true } } })`:
   `status: "ok"`, no findings, and `script_id: "scr_…"`. This is the only
   time the script's text is sent.
4. `bim_run_script({ model_id: "demo", script: { id: "scr_…" } })`:
   `status: "previewed"`, `changes: { creates: 1, edits: 0, deletes: 0 }`, and
   `apply_with`. The model has not changed.
5. `bim_apply_output(apply_with.args)`: `apply_with.args` names the script by
   its id, not its text. Your assistant shows you *land "…" in model demo as
   one undo step: 1 new, 0 changed, 0 deleted. Approve?* You approve; the
   answer is `status: "saved"` with the new revision.
6. `bim_model_summary({ model_id: "demo" })` now counts two levels.

If the model moved between the preview and the approval, the apply answers
`stale_preview` and nothing lands; the assistant runs the preview again. If
the assistant changed the call itself (say, rewrote the label), the apply is
refused and names the field; sending `apply_with.args` unchanged lands it.
This exact sequence runs in CI
(`packages/bim-mcp/__tests__/oss-local-end-to-end.test.ts`).

### Bring the editor selection to an assistant

Select one or more native model elements and choose **Ask assistant about
selection** in Properties. The editor makes an unsent draft with the exact IDs,
saved revision, branch, project, model, and active view. It includes no geometry,
screenshots or element properties. Copy the draft into your connected assistant,
or open an unsent composer when your host offers one. Add your request before sending.

The draft supplies `selection_context` to `bim_run_script`. A script with
`reads: { ids: "selection" }` can read those records with
`ctx.model.selection()`. The server refuses a missing or mismatched selection
and won't switch to a newer revision or another branch for you. If the receipt
is stale, reattach the selection in the editor. Older model servers can still
show the preview, but can't apply a pinned edit.

The receipt shows which selected IDs the preview would change. A report-only
result changes nothing. An edit still needs approval through the normal
`apply_with.args` flow. Once a pinned preview is approved, it won't rebase
onto a newer model revision.

### A script is sent once

An assistant pays for every character it sends and reads, on every step. So
the tools keep each script it sends and give it a short id:

| The assistant sends | When |
| --- | --- |
| `script: { source, reads }` | The first time. `reads` may be left out when the script declares them as plain values. |
| `script: { id }` | Any later call about the same script: the preview after a check, a second preview with other values. |
| `script: { id, replace: [{ old, new }] }` | A fix after an error. `old` is exact text that is in the script once (`all: true` changes every place). A replacement that isn't found, or is found more than once, changes nothing and says which one. The answer carries the changed script's own id. |
| `script: { key, version }` | A script saved in the library. |

If a reply contains `script_id` but your connector only offers `source` or
`key`, refresh its tool definitions. Check `tools/list` on a fresh connection
to the same server. The `script` input on the check, run, apply and save tools
should accept `{ id }`. If the field is still missing, ask the connector
owner to update the schema. Keep the preview pending until the connector
can send `apply_with.args` unchanged, including its branch and any receipt.
If the preview expires, run the script again and review the new result.

What an id is tied to, so nothing can be swapped between the preview you saw
and the change you approve:

- The id is a fingerprint of the person, the script's text and its reads.
  Another text, other reads or another person is another id, and only the
  person who sent a script can use its id.
- A successful preview is recorded with what it ran with: the model, the
  level or zone, the values, the selection, and a fingerprint of its output.
  `bim_apply_output` and `bim_save_part_type` by id run exactly that again
  and land only that output. A call that names other values, another
  selection, another area or another model is refused.
- An id lasts 36 hours, longer than an approval can wait. After that the
  answer is "That preview has expired; run the script again".

Answers are kept short too: a search returns its two best matches whole and
the rest by name; a preview lists at most 40 part types and a few plan
pictures; long error messages are cut and say so. Each says how to get the
rest.

### Hosting the tool server

A product that hosts MutinyBIM gives the tool server its own answers to five
questions through one interface (`BimToolHost` in
`packages/bim-mcp/src/host.ts`), and the tools stay the same:

- **Who is calling:** the person and the agent run acting for them.
- **May they do it:** the host checks read access before a model is read and
  edit access before an edit, before any model server contact; it is asked
  before a script runs; its library says who may save.
- **Approval:** a gate decides before anything lands. A host with its own
  approval cards and a durable record of each decision passes the call
  through only after the person approved (`hostDecidedApproval`); the local
  host asks through the client (`elicitationApproval`).
- **Where scripts run:** a sealed machine per conversation, never the
  process serving the tools.
- **The model server:** sessions on the model server as that person.

One more, optional, answer saves an assistant most of what it would send
again: **where scripts are kept between calls** (`previews` on the host, a
`ScriptPreviewStore` with two methods, `put` and `get`, that stores each
record whole under its id). A hosted product keeps them somewhere that
outlives a restart and its longest approval wait (the hosted app uses its
account database); one person's computer uses `MemoryScriptPreviewStore`. The
tools check the owner, the expiry and the id themselves, so the store has no
rules of its own. A host that gives no store still works: a preview then
returns the whole script in `apply_with.args`, as before.

`registerBimCoreTools(server, host)` puts the core pack on a server a host
already runs (its own transport, sign-in and middleware);
`createBimToolServer({ host, packs })` makes a ready one.

## 2. Work in the repository


The simplest way: open this repository in an AI coding assistant and ask it to
build an add-on, write a script, fix a bug or add a test. Point it at:

- [ADD-ON-CONTRACT.md](ADD-ON-CONTRACT.md) for add-ons;
- [SCRIPTING.md](SCRIPTING.md) for scripts;
- [ARCHITECTURE.md](ARCHITECTURE.md) and [CONTRIBUTING.md](../CONTRIBUTING.md)
  for the rules (build on the kernel, typed units, performance budgets).

The kit reference is generated from the kernel's command schemas, so an
assistant can ask for exact command shapes:

```ts
import { searchReference, referenceMarkdown, commandFields } from "@permitzip/bim-script";

searchReference("route a duct");     // ranked commands and helpers
commandFields("route_run");          // fields and JSON Schema of one command
referenceMarkdown();                 // the whole reference as Markdown
```

## 3. Scripts and the command line

An assistant writes a script with `defineScript`, then runs and checks it
against a slice of a model:

```bash
mutinybim-script run   script.json --slice slice.json --out output.json
mutinybim-script check output.json --slice slice.json
```

`check` previews every batch against the slice and reports refusals, what
would re-open, quantity changes and lint, without changing anything. The
output is ordinary `batch_edits` that any MutinyBIM server accepts and
re-checks. Details: [SCRIPTING.md](SCRIPTING.md).

## 4. A live model over the sync protocol

A program can join a live model the same way the editor does. Start the demo:

```bash
npm run demo        # dev server on http://localhost:3095, sync on ws://localhost:3095/sync
```

Then connect with the sync client from `@permitzip/bim-sync`:

```ts
import WebSocket from "ws";
import { SyncClient } from "@permitzip/bim-sync";
import type { Actor } from "@permitzip/bim-kernel";

const actor: Actor = { id: "agent-1", name: "Layout agent", kind: "agent" };
const ws = new WebSocket("ws://localhost:3095/sync");
let started = false;

const client = new SyncClient(
  { send: (data) => ws.readyState === WebSocket.OPEN && ws.send(data), close: () => ws.close() },
  actor,
  {
    // Fires once the server's welcome has arrived, and again on every change.
    onView: (model) => {
      if (started) return;
      started = true;
      console.log("model has", Object.keys(model.elements).length, "elements");
      client.publishPresence({ kind: "working", note: "Adding a level" });
      const result = client.submit({ type: "create_level", levelId: "lvl-9", name: "Level 9", elevationMm: 36_000 });
      if (!result.ok) console.log("refused before sending:", result.error.message);
    },
    onOutcome: (request, outcome) => {
      if (outcome.status === "committed") console.log("saved", request.command.type);
      else console.log("not saved:", outcome.error.message);
    },
  },
);
ws.on("open", () => client.opened());
ws.on("message", (data) => client.receive(data.toString()));
```

`client.view()` returns the model as this client sees it (confirmed edits
plus its own pending ones), or `null` before the welcome.
`packages/bim-devserver/scripts/agents.ts` is a complete example:
scripted agents that read, think, commit (sometimes from a stale base) and
report commits, rebases and conflicts.

Everyone in the demo editor sees the agent's presence and its edits live.

**On the model server** the flow is the same, with two differences: the
`hello` message carries a sign-in token and a model id, and the server asks
its authorizer what that person may do before it loads the model. A person
with view-only access gets a read-only connection. See
`services/bim-authority/README.md` and `packages/bim-sync/AUTHORIZATION.md`.

## 5. The plugin standard: tool packs, skills and MCP

`packages/bim-plugin` describes MutinyBIM's agent tools as an
[Agent Plugins 1.0](https://agent-plugins.org) package:

- **Core MCP server (`/mcp`) + deprecated legacy tool packs.** `mcp.json`
  ships the single core server (`/mcp`, at most 10 tools) backed by
  `@permitzip/bim-script`. The remaining ~11 legacy per-pack MCP servers and
  tool families (`model`, `drafting`, `ducts-pipes`, `electrical`, `plumbing`,
  `views-sheets`, `coordination`, `groups-phases`, `parts`, `calcs`,
  `schedules` at `<base>/packs/<slug>/mcp`) are **deprecated** in favor of
  the core MCP server + scripting and marked `deprecated: true` in the
  catalogue and skills.
- **Agent Skills** (`packages/bim-plugin/skills/*/SKILL.md`), telling the
  assistant how to work with MutinyBIM. The `mutinybim` core skill is
  script-first; each legacy family skill is marked deprecated and points back
  to the core server + `@permitzip/bim-script`. The guidance in each is
  written by hand; its frontmatter and tool list are rendered from the
  catalogue (`npm run build:files` in the package). A host app reads the same
  skills with `bimPluginSkills()` and adds its own notes on top; nothing
  host-specific is written here.
- **MCP manifest (`mcp.json`).** `renderMcpJson(baseUrl)` writes `mcp.json`
  with only the core `<base>/mcp` server by default. (`{ perPack: true }`
  remains only for backwards compatibility with legacy per-pack
  `<base>/packs/<slug>/mcp` servers, which are deprecated.)
- **Add-ons bring tools too.** An add-on declares agent tools as data
  (`AGENT_TOOL_POINT`) and may group them in its own pack.

```ts
import { bimPackCatalogue, renderMcpJson, renderPackageFiles } from "@permitzip/bim-plugin";

bimPackCatalogue();                              // packs, their tools and caps
renderMcpJson("https://your-host.example/bim");  // mcp.json for your server
```

The tool server in this repository (section 1) serves the core pack. The
other packs in the catalogue are served today by host applications that
embed MutinyBIM; they move into this repository as tool server packs.

## Coming next

- **Hosted services for the packs that need one** (Autodesk Docs linking,
  branches, reading pictures with AI) in the hosted free app.
- **A hosted free app** where you bring your own assistant.

Follow progress in [ROADMAP.md](../ROADMAP.md).
