# Your first add-on: a planter

This walkthrough adds a made-up planter. It is not a manufacturer's product,
structural design or quantity take-off method. All example data is synthetic.

The finished code is in `packages/bim-pack-tutorial/src/index.ts`. Its only
package dependency is `@permitzip/bim-pack`. The host integration and test
engines belong to the host, not the add-on.

## 1. Make the package

From a checkout with Node 22.13 or newer:

```sh
npm ci
```

Read `packages/bim-pack-tutorial/package.json`. The repository's workspace
pattern already includes it. A fresh `npm ci` links the package; after adding
your own package to an existing checkout, update the lockfile and links with
steps 2 to 4 of [Change a dependency](../CONTRIBUTING.md#change-a-dependency). Add its public import to `packages/tsconfig.bim.json` too.

Use `@permitzip/bim-pack/runtime` for the pack's code and the package root for
its conformance and test tools. Do not import a kernel `src` path or another
trade's implementation. The [contract](ADD-ON-CONTRACT.md) lists the points.

## 2. Register a class and typed properties

Open the finished source beside this page. `PLANTER_CLASSES` declares
`garden.planter`, a subclass of `gen.generic_model`. Recognition limits it to
parts that explicitly carry that class. Contributing a class does not place
anything or assign the class to every generic part.

`PLANTER_PARAMETERS` adds two instance properties:

| Key | Type | Stored unit |
| --- | --- | --- |
| `garden.soil_volume` | quantity, kind `volume` | `m3` |
| `garden.plant` | text | none |

The unit is part of the definition, not a suffix attached to a number. A
value of `0.12` means 0.12 cubic metres. The schedule engine carries its
quantity kind and converts for display. These values are written with
`set_element_values` after assigning the class.

The `garden` prefix belongs to the pack's namespace. Keep stored ids stable.
A new label is harmless; a new id is a different class or property.

## 3. Give it a type, schedule and tag

A class is not geometry. `PLANTER_TYPE` contributes a separate stored part
type through `PART_TYPE_POINT`: a 600 mm box, a square plan symbol and no
connectors. `garden:planter@1` is the part type's stored id, not a registry
row id. This sample deliberately keeps the shape fixed. Soil volume is
metadata and does not change the box.

`PLANTER_SCHEDULE` contributes one `scheduleTemplates` library row through
`LIBRARY_ROWS_POINT`. Its class source finds only `garden.planter` instances.
Its fields are mark, plant and soil volume.

`PLANTER_TAGS` contributes a starter style through `TAG_STYLE_PRESET_POINT`.
It prints `{mark}` and `{type}`. This is a preset, not a tag already placed
in a view. Its `part` category makes it available to parts; it does not
filter the picker to the planter class. The example intentionally uses the
existing mark/type fields rather than assuming arbitrary namespaced
properties are supported by every tag field reader.

Finally, `definePack` combines the manifest and contributions. The manifest
pins the pack version separately from its supported contract range.

## 4. Run conformance and the working example

```sh
npx jest packages/bim-pack/__tests__/first-addon-tutorial.test.ts --runInBand
```

The test is part of the repository's ordinary Jest suite, so CI runs it too.
It checks conformance against the current contract, pins the pack, places
its part, assigns the class and writes both values. It then checks the real
schedule row values and rendered tag text. It also checks that the example
has only the contract dependency.

The engine test supplies `packFieldRegistry(set)` to `buildRowSet`. Without
it, the schedule engine's default registry does not include the pack's
classes and parameter fields. The host owns that registry and scope.

Conformance checks the pack's contract. It does not prove that geometry is
correct, that a host installed the pack, or that its rendered result is useful.

## 5. Load it in the local demo

Code packs run as application code. The demo does not discover arbitrary
packages from disk. A host loads only the add-on packages named in its
opt-in list, `MUTINYBIM_OPT_IN_ADDONS` (package names, separated by commas).
Each listed package exports its pack as `addOnPack`; the tutorial does:

```ts
export const addOnPack = PLANTER_PACK;
```

The script runner reads the list at build time. The local MCP tool server
and the model server (`services/bim-authority`) read it at startup.
All three use the same reader and checks. Each loads every listed package
once to check its `addOnPack`, and a bad list (a package that won't load,
no `addOnPack`, a first-party id, an id listed twice) stops the build or
the start with the reason. Where the runner is built decides where you set
the list:

- **Your own computer.** A local host builds the runner the first time it
  runs a script, so set the list in that host's environment:

  ```sh
  MUTINYBIM_OPT_IN_ADDONS=@permitzip/bim-pack-tutorial npm run mcp
  ```

  The web host reads it only in local mode, which is for one person's own
  computer: `MUTINYBIM_WEB_SCRIPTS=local MUTINYBIM_OPT_IN_ADDONS=@permitzip/bim-pack-tutorial npm run web`.
  Its default is the sealed script box, and that box runs the runner built
  into its image, not one built from this variable.
- **The supplied image.** `apps/mutinybim-web/Dockerfile` builds the runner
  with no opt-in list, so it carries no opt-in add-ons. Setting the variable
  when the container runs changes nothing: the runner was already built.
- **Your own image.** Set `MUTINYBIM_OPT_IN_ADDONS` on the step that runs
  `packages/bim-script-runner/src/build.ts`, with those packages installed.
  The build writes `opt-in-addons.json` (package, id, version) beside the
  runner's two files.

Scripts there can then use the pack on a model that pins it. Carrying a
pack makes it available to the host. Only a script whose model pins the
pack loads its code in the runner child. The list adds no MCP tool: a
listed pack's agent tools stay off the tool list, with `--packs` or
without, and scripts reach its reads with `ctx.read`.

**Find a read.** Call `bim_script_reference({ target_add_ons: ["<packId>"] })`
on a tool server that lists the pack. The index lists the pack's reads
under `addon_reads`, with each read's label, pack id, version and call
signature; without `target_add_ons`, the index names the listed packs
under `opt_in_add_ons`. Add `search` to find a read, or `topic` set to its
id to see how to call it. Listing reads switches nothing on: a script
still needs a model that pins the pack. The tutorial pack currently contributes library data. A pack
publishes a script read by contributing it to `PACK_READ_POINT`.

**Offer a Showcase sheet.** Contribute an optional read named
`<packId>.showcase_commands`. It receives the model and `{ levelId }`
and returns `{ commands: [...] }` or `{ refused: "what to change" }`.
The seed passes `L1`. Choose the placement and sheet number in the add-on.
To seed a Showcase with the packages you selected, pass their exported
pack objects to the existing seed function:

```ts
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { addOnPack } from "@permitzip/bim-pack-tutorial";

const model = createShowcaseDemoModel("showcase-demo", { optIn: [addOnPack] });
```

The seed pins each selected version, then applies each pack's own Showcase
commands if it offers them. Calling the seed with just the model id builds
the standard Showcase. To inspect the edits proposed for a pinned model,
open the read's reference topic for a script that calls `ctx.read` and
reports the command types in order. Set its level id and declare the model
data the read needs before running it.

**The model server.** Set the same list where it starts:

```sh
MUTINYBIM_OPT_IN_ADDONS=@permitzip/bim-pack-tutorial \
MUTINYBIM_OPT_IN_INVENTORY=/usr/local/lib/mutinybim/script-runner \
  npm --prefix services/bim-authority start
```

Each listed package must resolve from `services/bim-authority`; in a
checkout it does, and the supplied image copies none, so your own image
copies them in. `MUTINYBIM_OPT_IN_INVENTORY` names the runner's build
folder (or its `opt-in-addons.json`). When it is set, the server compares
its list with the runner's and refuses to start if any add-on's package,
id or version differs, so a script never runs with add-ons the server
lacks, or the reverse. Unset, the server starts and says it didn't compare.
As on the runner, a listed add-on is available, not on: a model the server
serves gets it only by pinning it.

The editor and the demo server don't read the list yet: each host bundles
the editor itself, so the list would have to reach every host's build.
For this local exercise, explicitly make the pack available on **both** of
them. These are temporary checkout edits, not changes to ship in a
production host.

In `packages/bim-editor/src/contracts/building-model/installed-packs.ts`,
add this import:

```ts
import { PLANTER_PACK } from '@permitzip/bim-pack-tutorial'
```

Append it to the existing `INSTALLED_PACKS` array.
This makes it available in the browser's model settings. Availability alone
does not switch it on in a model.

In `packages/bim-devserver/src/server.ts`, add:

```ts
import { createPlanterDemoModel, installPlanterDemoHost } from '../../bim-pack/__tests__/fixtures/planter-demo'
```

Immediately after `installFirstPartyAddOns()`, call `installPlanterDemoHost()`.
For this exercise, replace the existing `const startingModel = ...` selection
with:

```ts
const startingModel = createPlanterDemoModel()
```

The helper is the same host code the test runs. It pins garden 0.1.0, creates
a Garden level, places P1 at the origin, assigns its class and writes Lavender
and 0.12 m3. It uses real kernel commands, not a hand-built element record.
Its feature-upgrade policy is for this current-checkout local demo only.
It is not part of the pack and must not be copied into a production host.
The helper installs only garden as an optional pack; retain any other optional
packs if you have modified this demo. First-party packs remain installed.

Restart the demo after these source changes:

```sh
npm run demo
```

Open the local address printed in the terminal. The model already has P1
placed on Garden. Its settings pin **Tutorial garden**; both hosts must have
that same version available. The add-on also appears in Building Model >
Manage > Model settings > Add-ons.

The helper shows the placement sequence for a second planter: `place_part`,
`set_element_class`, then `set_element_values`. Use your model's actual level
and element ids. A bare class contribution does not assign itself when a
part is placed from the catalog.

Create a schedule from **Planters**. It should have one row for P1, with
Lavender and a soil volume equivalent to 0.12 m3 in the model's display units.
Create a project tag style from **Planter mark and type**, then tag P1. It
should print two lines: `P1` and `600 mm square`.

If the class, template or type is missing, check both host lists, the
opt-in list, the model's pack pin and the restart before changing the pack. A type can be stored in a
model while its pack's class or fields are unavailable.

Stop the demo and revert the two local host edits after the exercise. Keep
the tutorial package and its test as the starting point for your own pack.
