/** Run with node --import tsx tools/ifc-fidelity-witness/records.ts <new-directory>. */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { FIRST_PARTY_ADDONS } from "@permitzip/bim-first-party";
import { ELEMENT_KIND_POINT, asElementId, elementKindTable, kindRowOf, type BimElement, type ElementKindItem } from "@permitzip/bim-kernel";
import { kernelKindRowKinds } from "../../packages/bim-kernel/src/registry/element-kind-point";
import { PackSet, contribute, definePack, withPackSet } from "@permitzip/bim-kernel/packs";
import { exportIfc, importIfc } from "@permitzip/bim-ifc";
import { syntheticModel } from "../../packages/bim-ifc/__tests__/c5i-model";
import { hostModel } from "../../packages/bim-ifc/__tests__/i9-fixtures";

const rows: ElementKindItem[] = [
  { kind: "sample.goal", label: "Target", nature: "intent" },
  { kind: "sample.memo", label: "Memo", nature: "record" },
  { kind: "sample.page", label: "Page", nature: "document" },
  { kind: "sample.column", label: "Test post", nature: "physical",
    solid: () => ({ form: "run", a: { x: 1200, y: 2400, z: 0 }, b: { x: 1200, y: 2400, z: 3000 },
      size: { shape: "rect", width: 200, height: 200 }, sizeMm: 200, category: "structure", role: "architecture" }) },
];
const sample = definePack({ id: "sample", name: "Synthetic proof", version: "1.0.0", kernel: "^1.14.0" },
  [contribute(ELEMENT_KIND_POINT, rows)]);

function capture() {
  const model = hostModel();
  const partType = syntheticModel().elements["pt-ahu"];
  if (partType?.kind !== "part_type") throw new Error("Missing synthetic part definition");
  const kinds = [...new Set([...kernelKindRowKinds(), ...elementKindTable().kinds, "vertical_run"])]
    .filter(kind => kind === "vertical_run" || (kindRowOf(kind)?.nature ?? "physical") !== "physical");
  // Deliberately minimal records exercise the product filter independently of authoring.
  const entries = [...kinds, "sample.column"].map((kind, i) => {
    const id = asElementId("record-" + i);
    return [id, { kind, id, authoredRev: {}, version: 1, levelId: "L1", name: kind,
      ...(kind === "part_type" ? { definition: partType.definition } : {}),
      ...(kind === "mep_system" ? { systemKind: "supply_air" } : {}),
      ...(kind === "service_link" ? { role: "branch", trade: "electrical", source: { elementId: "unplaced", positions: [], port: "bus" }, members: [] } : {}),
      label: kind === "sample.column" ? "Post A" : kind, position: { x: 1200, y: 2400, z: 0 } } as unknown as BimElement] as const;
  });
  const result = exportIfc({ model: { ...model, elements: { ...model.elements, ...Object.fromEntries(entries) } },
    project: { id: "sample", name: "Synthetic record coverage" }, timeStamp: "2026-12-14T00:00:00" });
  const guid = result.report.globalIds["record-" + kinds.length];
  if (!guid) throw new Error("Missing physical control");
  if (result.report.warnings.some(w => !w.startsWith("record-" + kinds.length + ":"))) throw new Error(result.report.warnings.join("\n"));
  const damaged = result.text.replace(/(IFCBUILDINGELEMENTPROXY\([^\n]*?,\$,\x27Post A\x27,[^,]*,[^,]*,)#\d+,/, "$1$,");
  if (damaged === result.text) throw new Error(result.text.split("\n").find(l => l.includes("IFCBUILDINGELEMENTPROXY")));
  function receipt(text: string) {
    const plan = importIfc(text, { model: hostModel(), referenceId: "test", sourceId: "proof", sourceKey: "proof",
      label: "Record sample", disciplines: ["architecture"], collectObjectEvidence: true });
    return { ...plan.report, objectEvidence: plan.objectEvidence };
  }
  return { clean: result.text, damaged, evidence: { kinds, guid, clean: receipt(result.text), damaged: receipt(damaged) } };
}

async function run() {
  const dest = process.argv[2];
  if (!dest || process.argv.length !== 3) throw new Error("Provide a new output directory");
  const result = withPackSet(PackSet.create([...FIRST_PARTY_ADDONS, sample]), capture);
  await mkdir(dest);
  for (const key of ["clean", "damaged"] as const) await writeFile(path.join(dest, key + ".ifc"), result[key], { flag: "wx" });
  await writeFile(path.join(dest, "records.json"), JSON.stringify(result.evidence), { flag: "wx" });
  console.log(result.evidence.kinds.length, "nonphysical records", result.evidence.damaged.objectEvidence?.rows);
}
void run().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
