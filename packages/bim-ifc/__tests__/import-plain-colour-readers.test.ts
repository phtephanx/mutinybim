/**
 * @jest-environment node
 *
 * A wall or slab of one plain material whose IFC file states its colour gets a material made from that colour, marked
 * `displayColorOnly`, never an add-on's or a defined project material of the same name: those bring heat, light and
 * glass properties with them. So the heat, light and glass results and the slab note of a small room are what they are
 * when the element has no material, which is how it came in before. Layers resolve by name as they always have.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  allMaterials,
  executeCommand,
  isProjectAssetRef,
  landImport,
  layerSetIn,
  materialIn,
  resolveElementMaterial,
  withUpgradePolicy,
  type BimElement,
  type Command,
  type ModelState,
  type ParamValue,
  type Slab,
} from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { deriveSpaceReflectances, isGlazingMaterial, materialTransmittance } from "@permitzip/bim-pack-electrical";
import { slabNoteText } from "@permitzip/bim-pack-structural";
import { extractThermalEnvelopeAndAssumptions } from "@permitzip/bim-pack-thermal";
import { exportIfc, importIfc } from "../src";
import { hostModel, IfcText } from "./i9-fixtures";

beforeAll(() => installFirstPartyAddOns());

const opts = { referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Room", disciplines: ["architecture"] };
const PROJECT = { id: "6a1f9b62-0c4d-4e28-b6a1-7d2c8f4e3ba5", name: "Synthetic room" };
const OUTLINE = [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 5000, y: 4000 }, { x: 0, y: 4000 }];
const NAMES = ["Concrete", "Red Brick", "Gypsum Board", "Oak Wood", "Clear Glazing"];

type Look = { rgb: string; transparency: string } | null;

const valueOf = (el: BimElement | undefined, key: string) => (el as { values?: Record<string, ParamValue> } | undefined)?.values?.[key];

function material(f: IfcText, name: string, look: Look): number {
  const m = f.add("IFCMATERIAL", `'${name}',$,$`);
  if (!look) return m;
  const colour = f.add("IFCCOLOURRGB", `$,${look.rgb}`);
  const rendering = f.add("IFCSURFACESTYLERENDERING", `#${colour},${look.transparency},$,$,$,$,$,$,.NOTDEFINED.`);
  const style = f.add("IFCSURFACESTYLE", `'Surface',.BOTH.,(#${rendering})`);
  const item = f.add("IFCSTYLEDITEM", `$,(#${style}),$`);
  const rep = f.add("IFCSTYLEDREPRESENTATION", `#${f.context},'Style','Material',(#${item})`);
  f.add("IFCMATERIALDEFINITIONREPRESENTATION", `$,$,(#${rep}),#${m}`);
  return m;
}

const associate = (f: IfcText, m: number, ...objects: number[]) => f.add("IFCRELASSOCIATESMATERIAL", `${f.guid()},$,$,$,(${objects.map((o) => `#${o}`).join(",")}),#${m}`);

/** A 5 by 4 m room of four 200 mm walls, a floor slab and a roof slab, all of one plain material. */
function room(name: string, look: Look): string {
  const f = IfcText.start();
  f.storey("Level 1", 0);
  const walls = [0, 90, 180, 270].map((deg, i) => f.wall("Level 1", `W${i}`, [OUTLINE[i]!.x, OUTLINE[i]!.y], i % 2 ? 4000 : 5000, 200, 2700, deg));
  const slab = (z: number) => f.product("Level 1", "IFCSLAB", `S${z}`, [0, 0, z], f.body([f.extrude(f.rect(5000, 4000, [2500, 2000]), 200)]), ".FLOOR.");
  associate(f, material(f, name, look), ...walls, slab(-200), slab(2700));
  return f.text();
}

function apply(model: ModelState, command: unknown): ModelState {
  const r = withUpgradePolicy(() => true, () => executeCommand(model, command as Command));
  if (!r.ok) throw new Error(r.error.message);
  return r.model;
}

/** The room and the space its heat is read for. */
const withRoom = (model: ModelState) =>
  apply(
    apply(model, { type: "add_architecture", levelId: "L1", walls: [], rooms: [{ roomId: "r1", number: "101", name: "Office", outline: OUTLINE }], openings: [], casework: [] }),
    { type: "create_space", spaces: [{ spaceId: "s1", levelId: "L1", number: "101", name: "Office", outline: OUTLINE }] },
  );

/** The model as it came in before: no plain element given a material from the file. */
function withoutPlainMaterials(model: ModelState): ModelState {
  const elements = Object.fromEntries(Object.entries(model.elements).map(([id, el]) => {
    const values = (el as { values?: Record<string, ParamValue> }).values;
    if ((el.kind !== "wall" && el.kind !== "slab") || !values?.["material.id"]) return [id, el];
    const { "material.id": _id, ...rest } = values;
    return [id, { ...el, values: rest }];
  }));
  return { ...model, elements };
}

/** Everything the review measured: heat, light, glass and the slab note. */
function readings(model: ModelState) {
  const elements = Object.values(model.elements);
  const report = withModelStatePacks(model, () => extractThermalEnvelopeAndAssumptions(model));
  const { ceiling, wall, floor, source } = deriveSpaceReflectances(model, OUTLINE, "L1", 0, 2700);
  return {
    uValues: report.surfaces.map((s) => [s.surfaceId, s.uValueSi, s.thermalSource, s.epConstructionName, s.thermalMassMode].join(" ")).sort(),
    reflectances: { ceiling, wall, floor, source },
    glass: elements.filter((e) => e.kind === "wall").map((w) => {
      const m = resolveElementMaterial(model, w);
      return [isGlazingMaterial(m), materialTransmittance(m)];
    }),
    slabNotes: elements.filter((e): e is Slab => e.kind === "slab").map((s) => slabNoteText(model.elements, s, "metric")).sort(),
  };
}

const landed = (text: string, model = hostModel()) => {
  const p = importIfc(text, { ...opts, model });
  return { p, model: landImport(model, p.records).model };
};

describe("a room of one plain material, read as when its walls and slabs had none", () => {
  it("each name is an add-on's material, so the test means something", () => {
    for (const name of NAMES) expect(allMaterials().some((m) => m.name.toLowerCase() === name.toLowerCase())).toBe(true);
  });

  for (const name of NAMES) {
    for (const look of [{ rgb: "0.25,0.25,0.25", transparency: "0." }, null] as const) {
      it(`${name}, ${look ? "with" : "without"} a stated colour: the same U-values, reflectances, glass and slab note`, () => {
        const { model } = landed(room(name, look));
        const inRoom = withRoom(model);
        const plain = Object.values(model.elements).filter((e) => e.kind === "wall" || e.kind === "slab");
        expect(plain).toHaveLength(6);
        const ids = new Set(plain.map((e) => valueOf(e, "material.id")));
        if (look) {
          // Its own material, from the file's colour, marked as display only.
          expect(ids.size).toBe(1);
          const m = materialIn(model.elements, [...ids][0] as string);
          expect(m).toMatchObject({ name, color: "#404040", displayColorOnly: true });
          expect(isProjectAssetRef(m!.id)).toBe(true);
        } else expect([...ids]).toEqual([undefined]);
        const got = readings(inRoom);
        expect(got.uValues.length).toBeGreaterThan(0);
        expect(got).toEqual(readings(withoutPlainMaterials(inRoom)));
      });
    }
  }

  it("the readings see a material: an add-on's Concrete given on purpose changes them", () => {
    const { model } = landed(room("Plain", null));
    const inRoom = withRoom(model);
    const concrete = allMaterials().find((m) => m.name.toLowerCase() === "concrete" && !isProjectAssetRef(m.id))!.id;
    const given = { ...inRoom, elements: Object.fromEntries(Object.entries(inRoom.elements).map(([id, el]) => [id, el.kind === "wall" || el.kind === "slab" ? ({ ...el, values: { ...(el as { values?: object }).values, "material.id": concrete } } as BimElement) : el])) };
    const before = readings(inRoom);
    const after = readings(given);
    expect(after.uValues).not.toEqual(before.uValues);
    expect(after.reflectances).not.toEqual(before.reflectances);
  });

  it("a material the file makes see-through counts as glass by its opacity in light, not in energy", () => {
    const { model } = landed(room("Pane", { rgb: "0.5,0.75,1.", transparency: "0.7" }));
    const inRoom = withRoom(model);
    const got = readings(inRoom);
    const before = readings(withoutPlainMaterials(inRoom));
    expect(got.glass.every(([glass, t]) => glass === true && Math.abs((t as number) - 0.7) < 1e-9)).toBe(true);
    expect(got.uValues).toEqual(before.uValues);
    expect(got.slabNotes).toEqual(before.slabNotes);
  });
});

describe("layers and a plain element of the same material name", () => {
  /** A layered wall (Concrete, Plain) and a plain wall of a coloured Concrete, in either order in the file. */
  function both(plainFirst: boolean): string {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const plainWall = () => associate(f, material(f, "Concrete", { rgb: "0.25,0.25,0.25", transparency: "0." }), f.wall("Level 1", "Plain", [0, 10_000], 3000, 200, 2700));
    if (plainFirst) plainWall();
    const wall = f.wall("Level 1", "Layered", [0, 0], 3000, 200, 2700);
    const layers = [material(f, "Concrete", { rgb: "0.25,0.25,0.25", transparency: "0." }), material(f, "Plain", null)].map((m) => `#${f.add("IFCMATERIALLAYER", `#${m},100.,$`)}`);
    const set = f.add("IFCMATERIALLAYERSET", `(${layers.join(",")}),$`);
    associate(f, f.add("IFCMATERIALLAYERSETUSAGE", `#${set},.AXIS2.,.POSITIVE.,-100.`), wall);
    if (!plainFirst) plainWall();
    return f.text();
  }
  const addOnConcrete = () => allMaterials().find((m) => m.name.toLowerCase() === "concrete" && !isProjectAssetRef(m.id))!.id;
  const read = (model: ModelState) => {
    const walls = Object.values(model.elements).filter((e) => e.kind === "wall");
    const layered = walls.find((w) => valueOf(w, "material.layer_set") !== undefined)!;
    const plain = walls.find((w) => w !== layered)!;
    return {
      layers: layerSetIn(model.elements, valueOf(layered, "material.layer_set"))?.layers.map((l) => l.materialId),
      plain: materialIn(model.elements, valueOf(plain, "material.id") as string),
    };
  };

  for (const plainFirst of [true, false]) {
    it(`the layer takes the add-on's Concrete as before, the plain wall its own, ${plainFirst ? "plain" : "layered"} wall first`, () => {
      const { model } = landed(both(plainFirst));
      const { layers, plain } = read(model);
      expect(layers?.[0]).toBe(addOnConcrete());
      expect(plain).toMatchObject({ name: "Concrete", color: "#404040", displayColorOnly: true });
    });
  }

  it("a second import: layers still take the add-on's, the plain wall reuses its own, and nothing new is made", () => {
    const text = both(true);
    const first = landed(text).model;
    const { p, model } = landed(text, first);
    expect(p.records.filter((r) => r.kind === "service_catalog" && (r.entry as { type?: string }).type === "material")).toEqual([]);
    expect(read(model).layers?.[0]).toBe(addOnConcrete());
    expect(read(model).plain?.id).toBe(read(first).plain?.id);
  });

  it("import, export and import again: the same", () => {
    const first = landed(both(false)).model;
    const out = exportIfc({ model: first, project: PROJECT, timeStamp: "2026-12-21T00:00:00" });
    const again = landed(out.text).model;
    expect(read(again).layers?.[0]).toBe(addOnConcrete());
    expect(read(again).plain).toMatchObject({ name: "Concrete", color: "#404040", displayColorOnly: true });
  });
});
