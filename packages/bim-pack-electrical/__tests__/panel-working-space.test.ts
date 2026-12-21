/**
 * @jest-environment node
 *
 * Every built-in panelboard and switchboard carries its NEC 110.26(A)(1)
 * working space, so the clash check flags equipment put in front of it
 * (issue #276). The main-breaker panelboards and the load center (LP-1 in
 * the electrical-room example) had none: equipment in front of them was
 * never flagged, while the same thing in front of the MLO panelboard was.
 */
import { partToWorld, type PartInstance, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { electricalStarterTypes } from "@permitzip/bim-pack-electrical";
import { config, engineFor, FT, Model } from "../../bim-lint/__tests__/fixtures";

const IN = 25.4;
const types = electricalStarterTypes("1.0.0");
const def = (id: string) => {
  const t = types.find((x) => x.id === id);
  if (!t) throw new Error(`no built-in ${id}`);
  return t.definition;
};
const workingSpace = (id: string) => def(id).clearances?.find((z) => z.purpose === "working_space");

describe("built-in panels carry their NEC 110.26 working space", () => {
  it.each(["builtin:panelboard-225-mcb@3", "builtin:panelboard-225-480-mcb@3", "builtin:panelboard-125-208-1ph@3", "builtin:panelboard-225-480@3", "builtin:switchboard-800-480@3"])("%s has a working space zone", (id) => {
    expect(workingSpace(id)).toMatchObject({ id: "working_space", purpose: "working_space", fromFloor: true, height: 78 * IN, cite: "NEC 110.26(A)(1)" });
  });

  it("the main-breaker panel's zone is the MLO panel's at the same voltage and size", () => {
    expect(workingSpace("builtin:panelboard-225-480-mcb@3")).toEqual(workingSpace("builtin:panelboard-225-480@3"));
  });

  it("is 36 in. deep at 208 V and 42 in. at 480 V, and at least 30 in. wide", () => {
    expect(workingSpace("builtin:panelboard-225-mcb@3")).toMatchObject({ depth: 36 * IN, width: 30 * IN });
    expect(workingSpace("builtin:panelboard-225-480-mcb@3")).toMatchObject({ depth: 42 * IN, width: 30 * IN });
    // The 14¼ in. load center still gets the 30 in. minimum width.
    expect(workingSpace("builtin:panelboard-125-208-1ph@3")).toMatchObject({ depth: 36 * IN, width: 30 * IN });
  });
});

/*
 * Where the zone lands. A wall-mounted part's local +Y points into the room
 * (`wall_face` hosting); the cabinet's back sits on the insertion line and
 * its door faces +Y, which is the zone's "left" face. A box in front of the
 * door is flagged; one behind the cabinet or beside it is not, unrotated and
 * turned.
 */
describe("the working space lands in front of the panel's door", () => {
  const BOX = {
    familyName: "Test cabinet",
    typeName: "12 in. cube",
    category: "mechanical_equipment",
    typeParams: [],
    typeValues: {},
    instanceParams: [],
    connectors: [],
    geometry: [{ kind: "box", center: [0, 0, 6 * IN], size: [12 * IN, 12 * IN, 12 * IN] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [12 * IN, 12 * IN] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1.0.0" },
  } as unknown as PartTypeDefinition;

  /** Place a 12 in. box at `local` in the panel's own frame (mm). */
  function placeBox(typeId: string, rotationDeg: number, local: { x: number; y: number }): Model {
    const m = new Model();
    m.ok({ type: "place_part", partId: "lp", typeId, partType: def(typeId), levelId: "lvl-1", position: { x: 20 * FT, y: 20 * FT }, rotationDeg, offsetMm: 0, mark: "LP-T" });
    const panel = m.head.elements["lp"] as PartInstance;
    m.ok({ type: "place_part", partId: "box", typeId: "test:box@1", partType: BOX, levelId: "lvl-1", position: partToWorld(panel, local), offsetMm: 0, mark: "BOX" });
    return m;
  }

  function intrusions(m: Model) {
    return engineFor(m.head).check({ config: config({ ruleset: "issue" }) })
      .filter((finding) => finding.rule === "clearance-intrusion" && finding.elementIds.includes("lp"));
  }

  const PANELS = ["builtin:panelboard-225-mcb@3", "builtin:panelboard-225-480-mcb@3", "builtin:panelboard-125-208-1ph@3"] as const;
  const cases = PANELS.flatMap((id) => [0, 90, 180, 270].map((r) => [id, r] as const));

  it.each(cases)("%s turned %s°: a box in front of the door is in its working space", (id, r) => {
    const depth = Number(def(id).typeValues.depth);
    expect(intrusions(placeBox(id, r, { x: 0, y: depth + 18 * IN }))).toEqual([
      expect.objectContaining({
        id: "clearance-intrusion:box|lp",
        elementIds: ["box", "lp"],
        severity: "error",
      }),
    ]);
  });

  it("renders the same working-space intrusion in both model display units", () => {
    const id = PANELS[0];
    const m = placeBox(id, 0, { x: 0, y: Number(def(id).typeValues.depth) + 18 * IN });
    const [imperial] = intrusions(m);
    expect(imperial?.message).toBe(`BOX is 0'-11 1/2" into LP-T's nec 110.26 working space (3'-0" left)`);

    m.ok({ type: "set_model_unit_system", expected: "imperial", unitSystem: "metric" });
    expect(intrusions(m)).toEqual([{
      ...imperial,
      message: "BOX is 292 mm into LP-T's nec 110.26 working space (914 mm left)",
    }]);
  });

  it.each(cases)("%s turned %s°: a box behind it or beside it is not", (id, r) => {
    const depth = Number(def(id).typeValues.depth);
    const width = Number(def(id).typeValues.width);
    expect(intrusions(placeBox(id, r, { x: 0, y: -18 * IN }))).toEqual([]);
    expect(intrusions(placeBox(id, r, { x: width / 2 + 30 * IN, y: depth / 2 }))).toEqual([]);
  });
});
