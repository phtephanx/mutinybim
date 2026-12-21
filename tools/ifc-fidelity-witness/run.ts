import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { activePackSet } from "@permitzip/bim-kernel/packs";
import { activeClassRegistry, type PartTypeDefinition, PART_TYPE_POINT, asElementId, type BimElement, DEFAULT_SETTINGS, asRevision, canonicalJson, planCommit, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { exportIfc, readIfcSource } from "@permitzip/bim-ifc";
import { runExample } from "@permitzip/bim-mcp/examples";
import { InMemoryBranchHost } from "@permitzip/bim-sync";
import { IfcText, hostModel, mechanicalAndSprinkler } from "../../packages/bim-ifc/__tests__/i9-fixtures";
import { foreignCampus, nativeDrain } from "../../packages/bim-ifc/__tests__/plumbing-campus-fixtures";
import { landImportOnBranch } from "../../services/bim-authority/src/import/land";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const ACTOR = { id: "witness", name: "Synthetic proof author", kind: "human" } as const;
const PROJECT = { id: "ifc-structured-fidelity", name: "Synthetic IFC fidelity witness" };
const TIME = "2026-12-06T00:00:00";
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

function nativeStructure(rise = 0) {
  let model: ModelState = { modelId: "native-structure-witness", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const steps: Command[] = [
    { type: "create_level", levelId: "level", name: "Level 1", elevationMm: 0 },
    { type: "create_element", elementId: "deck", kind: "slab", levelId: "level", classId: "struct.floor_deck",
      size: { thicknessMm: 200 }, placement: { kind: "area", outline: [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }] } },
    { type: "create_element", elementId: "beam", kind: "beam", levelId: "level", classId: "struct.beam_steel",
      values: { "struct.section": "W12x26", mark: "WB1" }, placement: { kind: "line", start: { x: 800, y: 1500 }, end: { x: 5800, y: 1500 } } },
    { type: "set_element_placement", elementId: "beam", placement: { kind: "line", levelId: "level",
      start: { x: 800, y: 1500 }, end: { x: 5800, y: 1500 }, startOffsetMm: 750, endOffsetMm: 750 + rise, lateral: "center", vertical: "center" } },
  ];
  for (const [i, command] of steps.entries()) {
    const outcome = withUpgradePolicy(() => true, () =>
      planCommit(model, [], { command, baseRevision: model.revision, actor: ACTOR, idempotencyKey: `witness-${i}` }));
    if (!outcome.ok) throw new Error(outcome.error.message);
    model = outcome.model;
  }
  return model;
}

function foreignStructure() {
  const text = IfcText.start("mm");
  text.storey("Level 1", 0);
  const profile = text.polygon([[0, 0], [6000, 0], [6000, 4000], [0, 4000]]);
  const floor = text.product("Level 1", "IFCSLAB", "Level floor", [0, 0, -200], text.body([text.extrude(profile, 200)]), ".FLOOR.");
  text.product("Level 1", "IFCSLAB", "Raised floor", [0, 5000, 300], text.body([text.extrude(profile, 100)]), ".FLOOR.");
  text.product("Level 1", "IFCBEAM", "Unknown section beam", [0, 2500, 1250],
    text.body([text.extrude(text.rect(300, 500), 6000, text.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0]))]), ".BEAM.");
  text.pset("Pset_WitnessForeign", [floor], { ContractComment: "Synthetic external treatment" });
  return text.text();
}

interface Fixture {
  readonly name: string;
  readonly disciplines?: ("plumbing" | "mechanical" | "architecture")[];
  readonly text: string;
  readonly selectors: readonly { readonly label: string; readonly sourceName?: string; readonly globalId?: string }[];
}

function beamCases(): Fixture[] {
  const cases: Fixture[] = [];
  for (const units of ["mm", "ft"] as const) {
    const f = IfcText.start(units);
    const k = units === "ft" ? 1 / 304.8 : 1;
    f.storey("Upper", 4250 * k);
    const labels = ["Longitudinal", "Footprint", "Sloped"];
    const shapes = [
      f.extrude(f.rect(200 * k, 400 * k), 6000 * k, f.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0])),
      f.extrude(f.rect(6000 * k, 200 * k, [3000 * k, 0]), 400 * k, f.axis3([0, 0, -200 * k])),
      f.extrude(f.rect(200 * k, 400 * k), Math.hypot(6000, 600) * k, f.axis3([0, 0, 0], [1, 0, 0.1], [0, 1, 0])),
    ];
    shapes.forEach((shape, i) => f.product("Upper", "IFCBEAM", labels[i]!, [1000 * k, (2000 + 3000 * i) * k, 750 * k],
      f.body([shape], "Body", "SweptSolid"), ".BEAM.", { axis: [0.6, 0.8, 0] }));
    cases.push({ name: "foreign-" + units, text: f.text(), selectors: labels.map(label => ({ label, sourceName: label })) });
  }
  for (const rise of [0, 600]) {
    const out = exportIfc({ model: nativeStructure(rise), project: PROJECT, timeStamp: TIME });
    cases.push({ name: "native-" + rise, text: out.text, selectors: [{ label: "beam", globalId: out.report.globalIds.beam }] });
  }
  return cases;
}

function campusCases(): Fixture[] {
  const { output, original } = nativeDrain();
  const names = ["Annex editable", "Works editable", "Plant editable", "Works basin", "Works no material", "Works unfamiliar item"];
  return [
    { name: "foreign-campus", text: foreignCampus(), disciplines: ["plumbing"],
      selectors: names.map(label => ({ label, sourceName: label })) },
    { name: "native-drain", text: output.text, disciplines: ["plumbing"],
      selectors: [{ label: "drain", globalId: output.report.globalIds[original.id] }] },
  ];
}

async function inlineCases(): Promise<Fixture[]> {
  const name = "fuel-gas-hybrid-pressure";
  const script = await readFile(path.join(REPO, "packages/bim-script/examples", name + ".ts"), "utf8");
  const { model } = await runExample(script, { repoRoot: REPO, modelId: name });
  const out = exportIfc({ model, project: PROJECT, timeStamp: TIME });
  const ids = new Map<string, string>();
  for (const part of Object.values(model.elements)) {
    if (part.kind !== "run_fitting" || part.fittingType !== "accessory" || !part.host || !part.family) continue;
    if (ids.has(part.family)) throw new Error("Ambiguous accessory " + part.family);
    ids.set(part.family, part.id);
    ids.set(part.family === "pipe.gas.drip_leg" ? "drip-host" : "shared-host", part.host.segmentId);
  }
  const selectors = Array.from(ids, ([label, id]) => ({ label, globalId: out.report.globalIds[id] }));
  // Keep the entire port graph and the neighbouring shut-off. Change only the regulator's identity.
  const vendor = out.text.replaceAll("'Gas pressure regulator'", "'Vendor inline item'")
    .replaceAll("'pipe.gas.regulator'", "'vendor.unknown'");
  return [
    { name: "known", text: out.text, selectors, disciplines: ["plumbing"] },
    { name: "vendor", text: vendor, selectors, disciplines: ["plumbing"] },
  ];
}

function classCases(): Fixture[] {
  const base = hostModel();
  const elements: Record<string, BimElement> = { ...base.elements };
  const labels = ["recirc-pump", "water-meter", "gas-meter", "damper"];
  const damper: PartTypeDefinition = {
    familyName: "Damper", typeName: "Sample damper", category: "duct_accessory",
    typeParams: [], typeValues: {}, instanceParams: [], tagFields: [], connectors: [],
    geometry: [{ kind: "box", center: [0, 0, 0], size: [400, 100, 300] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [400, 100] }],
    source: { kind: "builtin", libraryVersion: "test" },
  };
  const common = { version: 1, authoredRev: {} };
  labels.forEach((label, index) => {
    const definition = label === "damper" ? damper : activePackSet().items(PART_TYPE_POINT)
      .find(row => row.entry.id === "builtin:plumbing-" + label + "@1")?.entry.definition;
    if (!definition) throw new Error("Missing " + label);
    const typeId = asElementId("pt-" + label);
    elements[typeId] = { ...common, id: typeId, kind: "part_type", definition };
    elements[label] = { ...common, id: asElementId(label), kind: "part", typeId, levelId: asElementId("L1"),
      position: { x: 2000 * (index + 1), y: 3000 }, offsetMm: 900, rotationDeg: 0, mark: label, values: {} };
  });
  const registry = activeClassRegistry().extend().addClass({
    id: "zz.gizmo", label: "Gizmos", discipline: "general", ifc: { entity: "IfcNoSuchThing" },
    recognize: { elementKinds: ["wall"] }, source: "library:zz@1",
  }).build();
  elements.gizmo = { ...common, id: asElementId("gizmo"), kind: "wall", start: { x: 0, y: 0 }, end: { x: 8000, y: 0 },
    thickness: 150, height: 3000, wallType: "Synthetic partition", partition: { level: "L1", zone: "Z1", discipline: "architecture" } };
  const out = exportIfc({ model: { ...base, elements }, registry, project: PROJECT, timeStamp: TIME });
  if (!out.report.warnings.some(w => w.includes("IfcNoSuchThing"))) throw new Error("Unsupported class was silent");
  return [{ name: "classes", disciplines: ["architecture", "plumbing", "mechanical"], text: out.text, selectors: [...labels, "gizmo"].map(label => ({ label, globalId: out.report.globalIds[label] })) }];
}

function pressureCases(): Fixture[] {
  const entry = activePackSet().items(PART_TYPE_POINT).find(row => row.entry.id === "builtin:plumbing-rpz@1")?.entry;
  if (!entry) throw new Error("Missing synthetic RPZ type");
  return ["psi", "zero", "metric", "unsupported"].map(name => {
    const definition = { ...entry.definition, typeValues: { ...entry.definition.typeValues, pressure_drop_psi: name === "zero" ? 0 : 12 } };
    const elements = [
      { id: asElementId("pt"), kind: "part_type", version: 1, authoredRev: {}, definition },
      { id: asElementId("valve"), kind: "part", version: 1, authoredRev: {}, typeId: asElementId("pt"),
        levelId: asElementId("L1"), position: { x: 2000, y: 3000 }, offsetMm: 900, rotationDeg: 0, mark: "BFP-1", values: {} },
    ] as BimElement[];
    const base = hostModel();
    const model = { ...base, elements: { ...base.elements, ...Object.fromEntries(elements.map(e => [e.id, e])) } };
    const out = exportIfc({ model, project: PROJECT, timeStamp: TIME });
    let text = out.text;
    // Simulate another writer. The metric file carries 50 kPa, independent of the source's 12 psi.
    if (name === "metric") {
      text = text.replace(".PRESSUREUNIT.,$,.PASCAL.", ".PRESSUREUNIT.,.KILO.,.PASCAL.")
        .replace(/IFCPRESSUREMEASURE\([^)]+\)/, "IFCPRESSUREMEASURE(50.)");
    } else if (name === "unsupported") {
      text = text.replace(/(IFCPRESSUREMEASURE\([^)]+\),)\$/, "$1#900001")
        .replace("ENDSEC;\nEND-ISO", "#900000=IFCDIMENSIONALEXPONENTS(-1,1,-2,0,0,0,0);\n#900001=IFCCONTEXTDEPENDENTUNIT(#900000,.PRESSUREUNIT.,'Unspecified pressure scale');\nENDSEC;\nEND-ISO");
    }
    return { name, text, disciplines: ["plumbing"], selectors: [{ label: "valve", globalId: out.report.globalIds.valve }] };
  });
}

async function fixtures(): Promise<readonly Fixture[]> {
  const structure = exportIfc({ model: nativeStructure(), project: PROJECT, timeStamp: TIME });
  const script = await readFile(path.join(REPO, "packages/bim-script/examples/rooftop-unit.ts"), "utf8");
  const nativeRuns = (await runExample(script, { repoRoot: REPO, modelId: "native-run-witness" })).model;
  const runs = exportIfc({ model: nativeRuns, project: PROJECT, timeStamp: TIME });
  return [
    { name: "native-structure", text: structure.text, selectors: ["deck", "beam"].map((id) => ({ label: id, globalId: structure.report.globalIds[id] })) },
    { name: "native-runs", text: runs.text, selectors: Object.values(nativeRuns.elements).flatMap((element) =>
      element.kind === "run_segment" ? [{ label: element.id, globalId: runs.report.globalIds[element.id] }] : []) },
    { name: "foreign-structure", text: foreignStructure(), selectors: ["Level floor", "Raised floor", "Unknown section beam"].map((n) => ({ label: n, sourceName: n })) },
    { name: "foreign-runs", text: mechanicalAndSprinkler().text, selectors: ["Duct 1", "Duct 2", "Branch line"].map((n) => ({ label: n, sourceName: n })) },
  ];
}

async function capture(fixture: Fixture, destination: string) {
  const main = hostModel();
  const host = await InMemoryBranchHost.start(main);
  const open = async (id: string) => {
    const branch = await host.open(id);
    if (!branch) throw new Error(`The synthetic branch ${id} could not open.`);
    return branch.sequencer;
  };
  const result = await landImportOnBranch({
    createBranch: (input) => host.registry.create({ ...input, baseModelId: main.modelId }),
    closeBranch: async (id) => { await host.registry.close(id); },
    openBranch: open,
  }, {
    main, actor: ACTOR, branchName: "Structured IFC evidence", referenceId: "synthetic-reference",
    sourceKey: "witness", source: readIfcSource(fixture.text, {
      sourceId: fixture.name, label: fixture.name, disciplines: fixture.disciplines ?? ["architecture", "structure", "mechanical"], collectObjectEvidence: true,
    }),
  });
  if (result.status !== "done") throw new Error(`${fixture.name} did not land an import branch.`);
  const head = await (await open(result.branch.modelId)).head();
  const reexport = exportIfc({ model: head, project: PROJECT, timeStamp: TIME });
  if (canonicalJson(await host.main.store.head()) !== canonicalJson(main)) throw new Error("Main changed while exercising the witness.");
  const files = {
    "source.ifc": fixture.text, "landed.ifc": reexport.text,
    "landed.json": canonicalJson(head) + "\n", "import-report.json": canonicalJson(result.report) + "\n",
    "reexport-ids.json": canonicalJson(reexport.report.globalIds) + "\n",
  };
  const dir = path.join(destination, fixture.name);
  await mkdir(dir);
  for (const [name, text] of Object.entries(files)) await writeFile(path.join(dir, name), text, { flag: "wx" });
  return { name: fixture.name, selectors: fixture.selectors, requestedBranch: result.branch.modelId, revision: head.revision,
    artifacts: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, hash(text)])) };
}

async function main() {
  const dest = process.argv[2];
  const mode = process.argv[3];
  const generators = new Map<string, () => readonly Fixture[] | Promise<readonly Fixture[]>>([
    ["--beams", beamCases], ["--pressure", pressureCases], ["--classes", classCases], ["--inline", inlineCases], ["--campus", campusCases],
  ]);
  const generate = mode === undefined ? fixtures : generators.get(mode);
  if (!dest || process.argv.length > 4 || !generate) {
    throw new Error("Usage: node --import tsx tools/ifc-fidelity-witness/run.ts <new-output-folder> [--beams|--pressure|--classes|--inline|--campus]");
  }
  // Refuse existing directories and files so the earlier proof cannot be overwritten.
  await mkdir(dest);
  installFirstPartyAddOns();
  const cases = [];
  const inputs = await generate();
  for (const fixture of inputs) cases.push(await capture(fixture, dest));
  const schema = mode ? `mutiny.ifc-${mode.slice(2)}/1` : "mutiny.ifc-fidelity-witness/1";
  await writeFile(path.join(dest, "manifest.json"), canonicalJson({ schema, cases }) + "\n", { flag: "wx" });
  console.log(`Captured ${cases.length} synthetic IFC cases in ${dest}`);
}

void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
