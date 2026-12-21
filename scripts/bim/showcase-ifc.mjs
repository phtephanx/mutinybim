// Opt-in local Showcase only. No model supplied by a caller receives demo geometry.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { IfcAPI } from "web-ifc";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { LINKED_ROOMS_SHOWCASE_PLACEMENT, LINKED_ROOMS_SHOWCASE_SOURCE } from "@permitzip/bim-first-party/seed";
import { DEFAULT_CUT_HEIGHT_MM, linkedPlanDisplay, parseBranchModelId } from "@permitzip/bim-kernel";
import { parseArgs, remoteModelServer, startCli } from "@permitzip/bim-mcp/local";
import { cutIfcPlan, IDENTITY4 } from "@permitzip/bim-sheets/ifc-plan";
import { fragmentReader } from "../../apps/mutinybim-web/src/ifc-surfaces.ts";

const port = process.env.BIM_DEV_PORT ?? "3095";
if (!/^\d{1,5}$/.test(port)) throw new Error("Expected a local demo port.");
const address = `ws://127.0.0.1:${port}/sync`;
const MODEL = "showcase-demo";
const options = parseArgs(["--http", "--host", "127.0.0.1", "--port", process.env.BIM_MCP_PORT ?? "3397", "--model", MODEL]);
if ("error" in options) throw new Error(options.error);
installFirstPartyAddOns();
// BIM_SHOWCASE_IFC points at a copy of the studio file to try a replaced link: saving the copy is a new revision.
const file = process.env.BIM_SHOWCASE_IFC ? resolve(process.env.BIM_SHOWCASE_IFC) : fileURLToPath(new URL("./studio.ifc", import.meta.url));
const api = new IfcAPI();
await api.Init();
function studioCut(bytes) {
  const id = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  try {
    return cutIfcPlan(api, id, {
      id: "showcase-architecture", file: "studio.ifc", bytes, discipline: "architecture",
      ifcToHostMetres: IDENTITY4, storeyName: "Level 1", cutAboveLevelMm: DEFAULT_CUT_HEIGHT_MM,
      display: linkedPlanDisplay(),
    }).wallSource;
  } finally {
    api.CloseModel(id);
  }
}
let registered;
/** The link as the file stands now. Its digest is the link's revision, so a replaced file is a new registration. */
function registration() {
  const bytes = readFileSync(file);
  const revision = `sha384:${createHash("sha384").update(bytes).digest("hex")}`;
  if (registered?.revision === revision) return registered;
  const wallCut = studioCut(bytes);
  if (!wallCut.elements.length) throw new Error("The studio IFC cut contains no wall.");
  // The plan cut contains only walls. Add one clearly labelled synthetic ceiling
  // to the opt-in local demo so P-108 can exercise printed overhead context.
  const source = { ...wallCut, revision, elements: [...wallCut.elements, {
    globalId: "showcase-ceiling", name: "Synthetic ceiling for P-108", ifcClass: "IFCCOVERING",
    kind: "covering", box: [-1500, 750, 2400, 2300, 3800, 2450],
  }] };
  return registered = { revision, source };
}
// Sheet G-913's linked file, rooms.ifc, read the way the hosted app reads a link: converted to fragments, then
// indexed by the hosted reader at the Showcase placement. Convert the same bytes that identify the revision.
async function roomsSource(bytes) {
  const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
  const folder = await mkdtemp(join(tmpdir(), "showcase-rooms-"));
  try {
    const input = join(folder, "rooms.ifc");
    await writeFile(input, bytes);
    const fragment = join(folder, "rooms.frag");
    await promisify(execFile)(process.execPath, ["--import", "tsx", path("../../packages/bim-devserver/src/linked-convert.ts"), input, fragment]);
    const fragmentBytes = await readFile(fragment);
    const read = fragmentReader({ open: async (key, sizeBytes) => ({
      info: { key, sizeBytes, modifiedAt: new Date(0).toISOString() }, body: new Response(fragmentBytes).body,
    }) });
    const index = await read("rooms", fragmentBytes.length, LINKED_ROOMS_SHOWCASE_PLACEMENT);
    if (index.skipped || !index.elements.length) throw new Error("The rooms IFC could not be read whole.");
    const { linkId, modelId, label, discipline, storeys } = LINKED_ROOMS_SHOWCASE_SOURCE;
    return { linkId, modelId, label, discipline, storeys, elements: index.elements };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
const roomsFile = new URL("./rooms.ifc", import.meta.url);
const roomsRevision = (bytes) => `sha384:${createHash("sha384").update(JSON.stringify(LINKED_ROOMS_SHOWCASE_PLACEMENT)).update(bytes).digest("hex")}`;
let rooms;
async function roomRegistration() {
  const bytes = readFileSync(roomsFile);
  const revision = roomsRevision(bytes);
  if (rooms?.revision === revision) return rooms;
  return rooms = { ...await roomsSource(bytes), revision };
}

registration();
await roomRegistration();

/** Main reads the two demo links directly. A proposal pins the complete set
 * and checks it again after the script and before an approved edit saves.
 * This demo has no sign-in, so the recheck covers the files only. */
async function linkedSurfaces(_extra, _project, modelId, _points, pins) {
  const copy = modelId ? parseBranchModelId(modelId) : null;
  if ((copy?.baseModelId ?? modelId) !== MODEL) return { sources: [], note: "This launcher links the IFC files to showcase-demo only." };
  let sources;
  try {
    sources = [registration().source, await roomRegistration()];
  } catch (err) {
    return { sources: [], note: `The Showcase IFC files could not be read (${err instanceof Error ? err.message : String(err)}). Linked checks are unverified.` };
  }
  if (!copy) return pins ? { sources: [], note: "Use reads.linkedRevisions on a branch. Main reads its own links." } : { sources, note: null };
  const currentRevisions = sources.map((source) => source.revision);
  if (pins && (pins.length !== currentRevisions.length || !currentRevisions.every((revision) => pins.includes(revision)))) {
    return { sources: [], note: "The linked IFC revisions do not match. Linked checks on this branch are unverified.", currentRevisions };
  }
  return {
    sources, note: null,
    verify: async () => {
      try {
        return registration().revision === currentRevisions[0] && roomsRevision(readFileSync(roomsFile)) === currentRevisions[1];
      } catch { return false; }
    },
  };
}
const started = await startCli(options, fileURLToPath(new URL("../../", import.meta.url)), undefined, {
  server: remoteModelServer(address, options.models),
  where: "local Showcase with the studio and rooms IFC files",
  linkedSurfaces,
});
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => started.close().then(() => process.exit(0)));
