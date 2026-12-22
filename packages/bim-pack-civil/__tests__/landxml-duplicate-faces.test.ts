/** @jest-environment node */
import { asElementId, commandSchema, DEFAULT_SETTINGS, planCommit, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { bindModelPacks, PackSet, runPackCalc, withPackSet } from "@permitzip/bim-pack";
import { querySurfaceElevation } from "@permitzip/bim-pack/runtime";
import { IMPORT_LANDXML_SURFACES } from "../src/grading-command";
import { CIVIL_PACK } from "../src/pack";
import { readGradingSurfaces } from "../src/surfaces";

const SET = PackSet.create([CIVIL_PACK]);
const MODEL_ID = "civil-duplicate-tin";
const MAIN = "<F>1 2 3</F><F>1 3 4</F>";
const HALF = "<F>1 2 3</F>";
const ALIAS_POINTS = '<P id="5">0 0 1</P><P id="6">0 2 1</P><P id="7">2 2 1</P>';
const ALIAS_OTHER_Z = '<P id="5">0 0 2</P><P id="6">0 2 2</P><P id="7">2 2 2</P>';
const DUPLICATES = [
  { name: "reversed winding", faces: HALF + "<F>3 2 1</F>", points: "", a: 2, b: 1, c: 0 },
  { name: "different ids at the same XY", faces: HALF + "<F>7 5 6</F>", points: ALIAS_POINTS, a: 6, b: 4, c: 5 },
  { name: "conflicting heights at the same XY", faces: HALF + "<F>7 5 6</F>", points: ALIAS_OTHER_Z, a: 6, b: 4, c: 5 },
];

function landXml(faces: string, extraPoints = ""): string {
  function surface(name: string, z: number, triangles: string, extra = ""): string {
    return `<Surface name="${name}"><Definition surfType="TIN"><Pnts>
      <P id="1">0 0 ${z}</P><P id="2">0 2 ${z}</P><P id="3">2 2 ${z}</P><P id="4">2 0 ${z}</P>
      ${extra}</Pnts><Faces>${triangles}</Faces></Definition></Surface>`;
  }
  return `<LandXML version="1.2"><Units><Metric linearUnit="meter"/></Units><Surfaces>
    ${surface("Existing", 0, MAIN)}${surface("Proposed", 1, faces, extraPoints)}</Surfaces></LandXML>`;
}
function empty(): ModelState {
  return { modelId: MODEL_ID, revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
}
function importSurfaces(head: ModelState, faces: string, points?: string) {
  const command = withPackSet(SET, () => commandSchema.parse({ type: IMPORT_LANDXML_SURFACES, landXml: landXml(faces, points) }));
  return withUpgradePolicy(() => true, () =>
    planCommit(head, [], {
      idempotencyKey: `duplicate-tin-${head.revision}`, baseRevision: head.revision,
      actor: { id: "agent:test", name: "Test", kind: "agent" }, command,
    }, () => "2026-01-15T00:00:00.000Z"),
  );
}
function readBack(model: ModelState): ModelState {
  return JSON.parse(JSON.stringify(model)) as ModelState;
}
function cutFill(model: ModelState) {
  const result = runPackCalc(SET, {
    calc: "civil.surface_cut_fill",
    inputs: { existingId: "gs-existing", proposedId: "gs-proposed" },
    model,
  });
  if (!result.ok) throw new Error(result.reason);
  return result.run;
}

beforeAll(() => { bindModelPacks(MODEL_ID, SET); });

it.each(DUPLICATES)("rejects a duplicate projected LandXML face ($name) before saving either surface", ({ faces, points }) => {
  const head = empty();
  const result = importSurfaces(head, faces, points);
  expect(result).toMatchObject({ ok: false, error: { message: expect.stringMatching(/Proposed: faces 1 and 2 cover the same triangle in plan/) } });
  expect(readBack(head).elements).toEqual({});
});

it("reports original LandXML face numbers when hidden faces are skipped", () => {
  const result = importSurfaces(empty(), HALF + '<F i="1">1 3 4</F><F>3 2 1</F>');
  expect(result).toMatchObject({ ok: false, error: { message: expect.stringMatching(/Proposed: faces 1 and 3 cover the same triangle in plan/) } });
});

it.each(DUPLICATES)("rejects a legacy saved duplicate projected face ($name) at readback and withholds the calculation", ({ points, a, b, c }) => {
  const imported = importSurfaces(empty(), HALF, points);
  if (!imported.ok) throw new Error(imported.error.message);
  const snapshot = readBack(imported.model);
  const proposed = snapshot.elements["gs-proposed"] as unknown as { faces: { a: number; b: number; c: number }[] };
  proposed.faces.push({ a, b, c });
  const reopened = readBack(snapshot);
  const read = readGradingSurfaces(reopened.elements);
  expect(read.surfaces.map((surface) => surface.id)).toEqual(["gs-existing"]);
  expect(read.problems).toEqual([expect.stringMatching(/Proposed: faces 1 and 2 cover the same triangle in plan/)]);
  const result = cutFill(reopened);
  expect(result.values).toEqual([]);
  expect(result.issues).toEqual(expect.arrayContaining([
    expect.objectContaining({ severity: "warning", message: expect.stringMatching(/faces 1 and 2 cover the same triangle in plan/) }),
  ]));
});

it.each([
  { name: "shared edge and opposite winding", faces: HALF + "<F>4 3 1</F>", quantity: 4 },
  { name: "legitimate half coverage", faces: HALF, quantity: 2 },
  { name: "hidden reversed face", faces: HALF + '<F i="1">3 2 1</F>', quantity: 2 },
  { name: "hidden earlier face", faces: '<F i="1">3 2 1</F>' + HALF, quantity: 2 },
])("preserves $name through import, readback and cut/fill", ({ faces, quantity }) => {
  const imported = importSurfaces(empty(), faces);
  if (!imported.ok) throw new Error(imported.error.message);
  const reopened = readBack(imported.model);
  expect(readGradingSurfaces(reopened.elements).problems).toEqual([]);
  const result = cutFill(reopened);
  expect(result.values).toEqual(expect.arrayContaining([
    expect.objectContaining({ key: "fill_m3", value: quantity }),
    expect.objectContaining({ key: "overlap_area_m2", value: quantity }),
  ]));
});

it("does not reuse a warmed terrain index for a malformed saved replacement with the same ID", () => {
  const imported = importSurfaces(empty(), HALF);
  if (!imported.ok) throw new Error(imported.error.message);
  const valid = imported.model;
  const id = asElementId("gs-proposed");
  const pick = { elementId: id };
  expect(querySurfaceElevation(valid.elements, 1500, 500, pick)?.elevationMm).toBe(1000);

  const replacement = readBack(valid);
  const proposed = replacement.elements[id] as unknown as { faces: { a: number; b: number; c: number }[] };
  proposed.faces.push({ a: 2, b: 1, c: 0 });
  const reopened = readBack(replacement);
  expect(reopened.elements[id]).not.toBe(valid.elements[id]);
  const sample = querySurfaceElevation(reopened.elements, 1500, 500, pick);
  const calc = cutFill(reopened);
  expect({ sample, values: calc.values }).toEqual({ sample: null, values: [] });
  expect(querySurfaceElevation(valid.elements, 1500, 500, pick)?.elevationMm).toBe(1000);
});
