/**
 * @jest-environment node
 *
 * A material an import makes has the surface colour its IFC file states (`IfcMaterialDefinitionRepresentation` →
 * `IfcStyledRepresentation` → `IfcStyledItem` → `IfcSurfaceStyle` → `IfcSurfaceStyleShading` or
 * `IfcSurfaceStyleRendering` → `IfcColourRgb`), and its transparency. No colour, styles that disagree and styles that
 * can't be read give neutral grey. A material the model already has keeps its own colour. A wall, slab, beam or
 * column of one plain material shows that material. A native export writes the colours back. Synthetic STEP only.
 *
 * Fails before this change: every material came in as `#a6a6a6`, and an element of one plain material had none.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { IMPORTED_MATERIAL_COLOR, allMaterials, isProjectAssetRef, landImport, layerSetIn, materialIn, resolveElementFaceMaterials, type BimElement, type ModelState, type ParamValue } from "@permitzip/bim-kernel";
import { danglingReferences, exportIfc, importIfc, readStep } from "../src";
import { importMaterialOf } from "../src/import/material-style";
import { StyledMaterialWriter } from "../src/material-style";
import { serializeStep, StepGraph, str } from "../src/step";
import { hostModel, IfcText } from "./i9-fixtures";

beforeAll(() => installFirstPartyAddOns());

const opts = { referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Colours", disciplines: ["architecture"] };
const PROJECT = { id: "5e1f9b62-0c4d-4e28-b6a1-7d2c8f4e3ba5", name: "Synthetic colours" };
const run = (text: string, model: ModelState = hostModel()) => importIfc(text, { ...opts, model });

type Style = { rgb?: string; transparency?: string; shade?: "SHADING" | "RENDERING"; assignment?: boolean; side?: string };

const material = (f: IfcText, name: string | null) => f.add("IFCMATERIAL", `${name === null ? "$" : `'${name}'`},$,$`);

function surfaceStyle(f: IfcText, { rgb = "0.8,0.2,0.1", transparency = "0.", shade = "RENDERING", side = "BOTH" }: Style = {}): number {
  const colour = f.add("IFCCOLOURRGB", `$,${rgb}`);
  const element = shade === "RENDERING"
    ? f.add("IFCSURFACESTYLERENDERING", `#${colour},${transparency},IFCNORMALISEDRATIOMEASURE(0.5),$,$,$,IFCNORMALISEDRATIOMEASURE(0.5),IFCSPECULAREXPONENT(64.),.NOTDEFINED.`)
    : f.add("IFCSURFACESTYLESHADING", `#${colour}${transparency === "" ? "" : `,${transparency}`}`);
  return f.add("IFCSURFACESTYLE", `'Surface',.${side}.,(#${element})`);
}

/** State `styles` as the look of `m`, all in one styled item. */
function looksLike(f: IfcText, m: number, styles: readonly number[], assignment = false): void {
  const list = styles.map((s) => `#${s}`).join(",");
  const item = f.add("IFCSTYLEDITEM", `$,(${assignment ? `#${f.add("IFCPRESENTATIONSTYLEASSIGNMENT", `(${list})`)}` : list}),$`);
  const rep = f.add("IFCSTYLEDREPRESENTATION", `#${f.context},'Style','Material',(#${item})`);
  f.add("IFCMATERIALDEFINITIONREPRESENTATION", `$,$,(#${rep}),#${m}`);
}

const coloured = (f: IfcText, name: string | null, style: Style = {}): number => {
  const m = material(f, name);
  looksLike(f, m, [surfaceStyle(f, style)], style.assignment);
  return m;
};

function start(): IfcText {
  const f = IfcText.start();
  f.storey("Level 1", 0);
  return f;
}

const associate = (f: IfcText, m: number, ...objects: number[]) => f.add("IFCRELASSOCIATESMATERIAL", `${f.guid()},$,$,$,(${objects.map((o) => `#${o}`).join(",")}),#${m}`);

let row = 0;
/** A 200 thick wall of equal layers, one for each material. */
function layeredWall(f: IfcText, ...materials: number[]): number {
  const wall = f.wall("Level 1", "W", [0, 1000 * row++], 3000, 200, 2700);
  const layers = materials.map((m) => `#${f.add("IFCMATERIALLAYER", `#${m},${200 / materials.length},$`)}`);
  const set = f.add("IFCMATERIALLAYERSET", `(${layers.join(",")}),$`);
  associate(f, f.add("IFCMATERIALLAYERSETUSAGE", `#${set},.AXIS2.,.POSITIVE.,-100.`), wall);
  return wall;
}

const entries = (records: readonly BimElement[]) =>
  records.flatMap((r) => (r.kind === "service_catalog" ? [r.entry as unknown as { type: string; id: string; name: string; color: string; opacity?: number }] : [])).filter((e) => e.type === "material");
/** The materials an import made: name, colour and (when not opaque) opacity. */
const looks = (records: readonly BimElement[]) => entries(records).map((e) => [e.name, e.color, ...(e.opacity === undefined ? [] : [e.opacity])]);
const valueOf = (el: BimElement | undefined, key: string) => (el as { values?: Record<string, ParamValue> } | undefined)?.values?.[key];

describe("the colour an IFC file states for a layer's material", () => {
  it("IFC4: a rendering or a shading, straight from the styled item", () => {
    const f = start();
    layeredWall(f, coloured(f, "Red clay"), coloured(f, "Blue panel", { rgb: "0.,0.501960784313725,0.752941176470588", shade: "SHADING" }));
    const p = run(f.text());
    expect(looks(p.records)).toEqual([["Red clay", "#cc331a"], ["Blue panel", "#0080c0"]]);
    // The file's colour is how it looks, not a measured surface: each material made from one says so.
    expect(entries(p.records).map((e) => (e as { displayColorOnly?: true }).displayColorOnly)).toEqual([true, true]);
  });

  it("IFC2X3: through a presentation style assignment, a shading with no transparency attribute", () => {
    const f = start();
    layeredWall(f, coloured(f, "Red clay", { assignment: true }), coloured(f, "Blue panel", { rgb: "0.,0.5,0.75", shade: "SHADING", transparency: "", assignment: true }));
    const text = f.text().replace("FILE_SCHEMA(('IFC4'))", "FILE_SCHEMA(('IFC2X3'))").replaceAll(/IFCMATERIAL\(('[^']*'),\$,\$\)/g, "IFCMATERIAL($1)");
    expect(looks(run(text).records)).toEqual([["Red clay", "#cc331a"], ["Blue panel", "#0080bf"]]);
  });

  it("records wrapped over several lines read the same", () => {
    const f = start();
    layeredWall(f, coloured(f, "Red clay", { assignment: true }), coloured(f, "Panel", { transparency: "0.25" }));
    const wrapped = f.text().replaceAll(/^(#\d+=IFC(?:COLOURRGB|SURFACE\w+|STYLED\w+|PRESENTATION\w+|MATERIAL\w*)\()(.*)\);$/gm, (_, head: string, args: string) => `${head}\n   ${args.replaceAll(",", ",\n   ")}\n);`);
    expect(wrapped).not.toBe(f.text());
    expect(looks(run(wrapped).records)).toEqual([["Red clay", "#cc331a"], ["Panel", "#cc331a", 0.75]]);
  });

  it("no style, or a style with no surface colour: neutral grey, and nothing said", () => {
    const f = start();
    const hatch = material(f, "Hatched");
    looksLike(f, hatch, [f.add("IFCCURVESTYLE", `$,$,$,#${f.add("IFCCOLOURRGB", "$,1.,0.,0.")}`)]);
    layeredWall(f, material(f, "Plain"), hatch);
    const p = run(f.text());
    expect(looks(p.records)).toEqual([["Plain", IMPORTED_MATERIAL_COLOR], ["Hatched", IMPORTED_MATERIAL_COLOR]]);
    expect(p.report.notes.filter((n) => /colour/.test(n))).toEqual([]);
    expect(entries(p.records).some((e) => "displayColorOnly" in e)).toBe(false);
  });

  it("curve styles beside one surface style, the same colour stated twice, and the inside's colour don't get in the way", () => {
    const f = start();
    const m = material(f, "Red clay");
    looksLike(f, m, [f.add("IFCCURVESTYLE", "$,$,$,$"), surfaceStyle(f), surfaceStyle(f, { rgb: "0.,0.,1.", side: "NEGATIVE" })]);
    looksLike(f, m, [surfaceStyle(f, { shade: "SHADING" })], true);
    layeredWall(f, m);
    expect(looks(run(f.text()).records)).toEqual([["Red clay", "#cc331a"]]);
  });

  it("styles that disagree, in colour or in transparency alone: grey, with a note", () => {
    const f = start();
    const colour = material(f, "Two colours");
    looksLike(f, colour, [surfaceStyle(f), surfaceStyle(f, { rgb: "0.,1.,0." })]);
    const clear = coloured(f, "Two transparencies");
    looksLike(f, clear, [surfaceStyle(f, { transparency: "0.5" })]);
    layeredWall(f, colour, clear);
    const p = run(f.text());
    expect(looks(p.records)).toEqual([["Two colours", IMPORTED_MATERIAL_COLOR], ["Two transparencies", IMPORTED_MATERIAL_COLOR]]);
    expect(p.report.notes).toContain("2 materials came in grey because the file's styles for them disagree or can't be read: Two colours, Two transparencies");
  });

  it("a colour or transparency outside 0 to 1, missing, or not a number: grey, and the wall still converts", () => {
    const bad: Style[] = [{ rgb: "1.2,0.,0." }, { rgb: "-0.1,0.,0." }, { rgb: "$,0.,0." }, { rgb: "'red',0.,0." }, { rgb: "0.5,0.5" }, { transparency: "1.5" }, { transparency: ".T." }];
    const f = start();
    const materials = bad.map((style, i) => coloured(f, `Bad ${i}`, style));
    const dangling = material(f, "Dangling");
    looksLike(f, dangling, [99_999]);
    const named = material(f, "Predefined");
    looksLike(f, named, [f.add("IFCSURFACESTYLE", `$,.BOTH.,(#${f.add("IFCSURFACESTYLESHADING", `#${f.add("IFCDRAUGHTINGPREDEFINEDCOLOUR", "'red'")},$`)})`)]);
    const loop = material(f, "Loop");
    const self = f.add("IFCPRESENTATIONSTYLEASSIGNMENT", "(#1)");
    looksLike(f, loop, [self]);
    layeredWall(f, ...materials, dangling, named, loop);
    const p = run(f.text().replace(`#${self}=IFCPRESENTATIONSTYLEASSIGNMENT((#1))`, `#${self}=IFCPRESENTATIONSTYLEASSIGNMENT((#${self}))`));
    expect(p.records.filter((r) => r.kind === "wall")).toHaveLength(1);
    expect(looks(p.records)).toHaveLength(bad.length + 3);
    expect(new Set(looks(p.records).map(([, c]) => c))).toEqual(new Set([IMPORTED_MATERIAL_COLOR]));
  });

  it("the ends of the range: black, white, and a transparency a hair from none", () => {
    const f = start();
    layeredWall(f, coloured(f, "Black", { rgb: "0.,0.,0." }), coloured(f, "White", { rgb: "1.,1.,1.", transparency: "0.00000001" }), coloured(f, "Unset", { transparency: "$" }));
    expect(looks(run(f.text()).records)).toEqual([["Black", "#000000"], ["White", "#ffffff"], ["Unset", "#cc331a"]]);
  });

  it("a positive opacity below the rounding step stays see-through", () => {
    const f = start();
    layeredWall(f, coloured(f, "Clear", { transparency: "0.9999999" }));
    const p = run(f.text());
    expect(looks(p.records)).toEqual([["Clear", "#cc331a", 0.000001]]);
    expect(p.report.notes.join(" ")).not.toContain("fully see-through");
  });

  it("a value outside 0 to 1 only by float rounding counts, at the end of the range", () => {
    const f = start();
    layeredWall(f, coloured(f, "Just over", { rgb: "1.0000001,-0.0000001,0.5" }), coloured(f, "Not quite clear", { transparency: "-0.0000001" }));
    expect(looks(run(f.text()).records)).toEqual([["Just over", "#ff0080"], ["Not quite clear", "#cc331a"]]);
  });

  it("an assignment that lists itself many times is read once, beside the style it names", () => {
    const f = start();
    const m = material(f, "Self-named");
    const assignment = f.add("IFCPRESENTATIONSTYLEASSIGNMENT", "(#1)");
    looksLike(f, m, [assignment]);
    layeredWall(f, m);
    const red = surfaceStyle(f);
    const text = f.text().replace(`#${assignment}=IFCPRESENTATIONSTYLEASSIGNMENT((#1))`, `#${assignment}=IFCPRESENTATIONSTYLEASSIGNMENT((${[...Array(60).fill(`#${assignment}`), `#${red}`].join(",")}))`);
    const started = performance.now();
    expect(looks(run(text).records)).toEqual([["Self-named", "#cc331a"]]);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("glass: the transparency comes in as opacity; fully see-through can't, so it is opaque with a note", () => {
    const f = start();
    layeredWall(f, coloured(f, "Pale pane", { rgb: "0.5,0.75,1.", transparency: "0.85" }), coloured(f, "Air", { rgb: "1.,1.,1.", transparency: "1." }));
    const p = run(f.text());
    expect(looks(p.records)).toEqual([["Pale pane", "#80bfff", 0.15], ["Air", "#ffffff"]]);
    expect(p.report.notes).toContain("1 material came in opaque because the file makes it fully see-through, which a material here can't be: Air");
    expect(landImport(hostModel(), p.records).dropped).toEqual([]);
  });

  it("unnamed materials each keep their own colour", () => {
    const f = start();
    layeredWall(f, coloured(f, null), coloured(f, null, { rgb: "0.,1.,0." }));
    expect(looks(run(f.text()).records)).toEqual([["Unnamed material", "#cc331a"], ["Unnamed material", "#00ff00"]]);
  });
});

describe("one name, more than one material", () => {
  it("the same name and colour, or one of them saying nothing: one material", () => {
    const f = start();
    layeredWall(f, coloured(f, "Paint"), coloured(f, "PAINT"), material(f, "Paint"));
    expect(looks(run(f.text()).records)).toEqual([["Paint", "#cc331a"]]);
  });

  it("the same name in two colours: two materials, each its own colour, whichever is read first", () => {
    for (const flip of [false, true]) {
      const f = start();
      const red = coloured(f, "Paint");
      const green = coloured(f, "Paint", { rgb: "0.,1.,0." });
      const silent = material(f, "Paint");
      layeredWall(f, ...(flip ? [green, red] : [red, green]), silent);
      const p = run(f.text());
      expect(looks(p.records).sort()).toEqual([["Paint", "#00ff00"], ["Paint", IMPORTED_MATERIAL_COLOR], ["Paint", "#cc331a"]].sort());
      expect(new Set(entries(p.records).map((e) => e.id)).size).toBe(3);
      expect(p.report.notes).toContain("1 material name has more than one colour in the file, so each colour came in as its own material: Paint");
      // Imported again onto the result, each finds its own: nothing new is made.
      const landed = landImport(hostModel(), p.records).model;
      expect(entries(importIfc(f.text(), { ...opts, sourceKey: "v2", model: landed }).records)).toEqual([]);
    }
  });

  it("a material the project already has keeps its colour, is not copied, and the report says so", () => {
    const f = start();
    layeredWall(f, coloured(f, "Red clay"));
    const landed = landImport(hostModel(), run(f.text()).records).model;
    const [record] = Object.values(landed.elements).filter((e) => e.id === "etype:material:project.red_clay" || (e.kind === "service_catalog" && (e.entry as { name?: string }).name === "Red clay"));
    if (record?.kind !== "service_catalog") throw new Error("no material");
    const mine: ModelState = { ...landed, elements: { ...landed.elements, [record.id]: { ...record, entry: { ...record.entry, color: "#123456" } } as BimElement } };
    const p = importIfc(f.text(), { ...opts, sourceKey: "v2", model: mine });
    expect(entries(p.records)).toEqual([]);
    expect(materialIn(landImport(mine, p.records).model.elements, "project.red_clay")).toMatchObject({ color: "#123456", displayColorOnly: true });
    expect(p.report.notes).toContain("1 material keeps the colour this model already has for it, not the file's: Red clay");
  });

  it("an add-on's material of that name is named as it is, too", () => {
    const f = start();
    layeredWall(f, coloured(f, "Gypsum board"));
    const p = run(f.text());
    expect(entries(p.records)).toEqual([]);
    expect(p.report.notes).toContain("1 material keeps the colour this model already has for it, not the file's: Gypsum board");
  });
});

describe("an element of one plain material", () => {
  /** A wall, slab, beam and column, each at its own place. */
  function structure(f: IfcText): { wall: number; slab: number; beam: number; column: number } {
    const wall = f.wall("Level 1", "W", [0, 0], 3000, 200, 2700);
    const slab = f.product("Level 1", "IFCSLAB", "S", [0, 5000, -250], f.body([f.extrude(f.rect(4000, 4000, [2000, 2000]), 250)]), ".FLOOR.");
    const beam = f.product("Level 1", "IFCBEAM", "B", [0, 12_000, 2500], f.body([f.extrude(f.rect(200, 300), 3000)]), ".BEAM.", { z: [1, 0, 0], axis: [0, 1, 0] });
    const column = f.product("Level 1", "IFCCOLUMN", "C", [0, 15_000, 0], f.body([f.extrude(f.rect(300, 300), 2700)]), ".COLUMN.");
    return { wall, slab, beam, column };
  }
  const shown = (records: readonly BimElement[], model = hostModel()) => {
    const elements = { ...model.elements, ...Object.fromEntries(records.map((r) => [r.id, r])) };
    return Object.fromEntries(["wall", "slab", "beam", "column"].map((k) => {
      const el = records.find((r) => r.kind === k);
      if (!el) throw new Error(`no ${k}`);
      return [k, resolveElementFaceMaterials({ elements }, el).primary?.color ?? null];
    }));
  };

  it("shows that material when the file states its colour, one record for all four", () => {
    const f = start();
    const s = structure(f);
    associate(f, coloured(f, "Red clay"), s.wall, s.slab);
    // A profile set of one names one material too.
    const profile = f.add("IFCMATERIALPROFILE", `$,$,#${coloured(f, "RED CLAY")},$,$,$`);
    associate(f, f.add("IFCMATERIALPROFILESET", `$,$,(#${profile}),$`), s.beam, s.column);
    const p = run(f.text());
    expect(looks(p.records)).toEqual([["Red clay", "#cc331a"]]);
    expect(shown(p.records)).toEqual({ wall: "#cc331a", slab: "#cc331a", beam: "#cc331a", column: "#cc331a" });
    expect(landImport(hostModel(), p.records).dropped).toEqual([]);
  });

  it("a plain colour never borrows properties added to an earlier import with the same name and RGB", () => {
    const f = start();
    associate(f, coloured(f, "Red clay"), f.wall("Level 1", "W", [0, 0], 3000, 200, 2700));
    const original = run(f.text()).records.find((r) => r.kind === "service_catalog");
    if (original?.kind !== "service_catalog") throw new Error("no material");
    const edited = { ...original, entry: { ...original.entry, reflectance: 0.75, thermalConductivityWPerMK: 1.2 } } as BimElement;
    const host = hostModel();
    const mine = { ...host, elements: { ...host.elements, [edited.id]: edited } };
    const next = run(f.text(), mine);
    expect(looks(next.records)).toEqual([["Red clay", "#cc331a"]]);
    const landed = landImport(mine, next.records).model;
    const id = valueOf(next.records.find((r) => r.kind === "wall"), "material.id");
    expect(id).toBe(entries(next.records)[0]?.id);
    expect(materialIn(landed.elements, String(id))).toEqual({ id, name: "Red clay", color: "#cc331a", displayColorOnly: true });
    expect(materialIn(landed.elements, "project.red_clay")).toMatchObject({ reflectance: 0.75, thermalConductivityWPerMK: 1.2 });
    // Once a bare colour also exists, it is reused even if the edited material is indexed first.
    expect(entries(importIfc(f.text(), { ...opts, sourceKey: "v2", model: landed }).records)).toEqual([]);
  });

  it("without a stated colour, or with more than one material, it comes in exactly as it did", () => {
    const f = start();
    const s = structure(f);
    associate(f, material(f, "Plain"), s.wall);
    const [a, b] = [coloured(f, "A"), coloured(f, "B")];
    associate(f, f.add("IFCMATERIALLIST", `(#${a},#${b})`), s.slab);
    // Two associations that disagree.
    associate(f, a, s.beam);
    associate(f, b, s.beam);
    const p = run(f.text());
    expect(entries(p.records)).toEqual([]);
    for (const kind of ["wall", "slab", "beam", "column"]) expect(valueOf(p.records.find((r) => r.kind === kind), "material.id")).toBeUndefined();
  });

  it("its type's material when it has none of its own; its own of any kind wins", () => {
    const f = start();
    const s = structure(f);
    const type = f.type("IFCWALLTYPE", "T", [s.wall], "STANDARD");
    associate(f, coloured(f, "Red clay"), type);
    const slabType = f.type("IFCSLABTYPE", "T2", [s.slab], "FLOOR");
    associate(f, coloured(f, "Red clay"), slabType);
    associate(f, f.add("IFCMATERIALLIST", `(#${material(f, "A")})`), s.slab);
    expect(shown(run(f.text()).records)).toMatchObject({ wall: "#cc331a", slab: null });
  });

  it("styles that disagree: it keeps its usual look, and the report names the material", () => {
    const f = start();
    const s = structure(f);
    const mixed = material(f, "Two colours");
    looksLike(f, mixed, [surfaceStyle(f), surfaceStyle(f, { rgb: "0.,1.,0." })]);
    associate(f, mixed, s.wall, s.beam);
    const p = run(f.text());
    expect(entries(p.records)).toEqual([]);
    for (const kind of ["wall", "beam"]) expect(valueOf(p.records.find((r) => r.kind === kind), "material.id")).toBeUndefined();
    expect(p.report.notes).toContain("1 material's colour was not taken because the file's styles for it disagree or can't be read; elements all of it keep their usual look: Two colours");
  });

  it("a colour for a material a beam or column already takes from an add-on is named in the report", () => {
    const f = start();
    const s = structure(f);
    associate(f, coloured(f, "Steel"), s.beam, s.column);
    const p = run(f.text());
    expect(entries(p.records)).toEqual([]);
    expect(p.report.notes).toContain("1 material keeps the colour this model already has for it, not the file's: Steel");
  });

  it("a door of one plain material keeps its own look: its frame and glass aren't one body", () => {
    const f = start();
    const wall = f.wall("Level 1", "W", [0, 0], 3000, 200, 2700);
    associate(f, coloured(f, "Red clay"), f.door("Level 1", wall, [0, 0], 1500, 900, 2100, "D1"));
    const p = run(f.text());
    expect(p.records.some((r) => r.kind === "opening")).toBe(true);
    expect(entries(p.records)).toEqual([]);
  });
});

describe("export and import again", () => {
  const roundTrip = (model: ModelState) => {
    const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-21T00:00:00" });
    expect(danglingReferences(readStep(out.text))).toEqual([]);
    return { text: out.text, back: run(out.text) };
  };

  it("layer and plain materials keep their colours and transparency, and again after a second export", () => {
    const f = start();
    layeredWall(f, coloured(f, "Red clay"), coloured(f, "Pale pane", { rgb: "0.5,0.75,1.", transparency: "0.85" }), material(f, "Plain"));
    for (const [i, kind] of (["IFCBEAM", "IFCCOLUMN"] as const).entries()) {
      const upright = kind === "IFCCOLUMN";
      const el = f.product("Level 1", kind, kind, [9000, 3000 * i, upright ? 0 : 2500], f.body([f.extrude(f.rect(200, 300), 2700)]), upright ? ".COLUMN." : ".BEAM.", upright ? {} : { z: [1, 0, 0], axis: [0, 1, 0] });
      associate(f, coloured(f, "Green steel", { rgb: "0.,1.,0." }), el);
    }
    const plainWall = f.wall("Level 1", "Plain wall", [20_000, 0], 3000, 200, 2700);
    associate(f, coloured(f, "Yellow", { rgb: "1.,1.,0." }), plainWall);
    const first = run(f.text());
    const want = [["Green steel", "#00ff00"], ["Pale pane", "#80bfff", 0.15], ["Plain", IMPORTED_MATERIAL_COLOR], ["Red clay", "#cc331a"], ["Yellow", "#ffff00"]];
    expect(looks(first.records).sort()).toEqual(want);
    const one = roundTrip(landImport(hostModel(), first.records).model);
    expect(looks(one.back.records).sort()).toEqual(want);
    const names = (records: readonly BimElement[]) => {
      const elements = Object.fromEntries(records.map((r) => [r.id, r]));
      return records.flatMap((r) => (["wall", "beam", "column"].includes(r.kind) ? [[r.kind, materialIn(elements, valueOf(r, "material.id") as string)?.name ?? null, layerSetIn(elements, valueOf(r, "material.layer_set"))?.layers.map((l) => materialIn(elements, l.materialId)?.color) ?? null]] : [])).sort();
    };
    expect(names(one.back.records)).toEqual(names(first.records));
    const two = roundTrip(landImport(hostModel(), one.back.records).model);
    expect(looks(two.back.records).sort()).toEqual(want);
  });

  it("a column's stated structural material still goes out, beside a colour of the model's own", () => {
    const f = start();
    const column = f.product("Level 1", "IFCCOLUMN", "C", [0, 0, 0], f.body([f.extrude(f.rect(300, 300), 2700)]), ".COLUMN.");
    associate(f, coloured(f, "Red paint"), column);
    const landed = landImport(hostModel(), run(f.text()).records).model;
    const col = Object.values(landed.elements).find((e) => e.kind === "column");
    if (col?.kind !== "column") throw new Error("no column");
    const steel: ModelState = { ...landed, elements: { ...landed.elements, [col.id]: { ...col, material: "steel" } } };
    const { text, back } = roundTrip(steel);
    expect(text).toContain("IFCMATERIAL('steel'");
    expect(back.records.find((r) => r.kind === "column")).toMatchObject({ material: "steel" });
  });

  it("an add-on's material on a plain wall and slab goes out by name; read back with no colour, they come in as on main", () => {
    const f = start();
    const wall = f.wall("Level 1", "W", [0, 0], 3000, 200, 2700);
    const slab = f.product("Level 1", "IFCSLAB", "S", [0, 5000, -250], f.body([f.extrude(f.rect(4000, 4000, [2000, 2000]), 250)]), ".FLOOR.");
    associate(f, material(f, "Plain"), wall, slab);
    const ids = (records: readonly BimElement[]) => ["wall", "slab"].map((k) => valueOf(records.find((r) => r.kind === k), "material.id"));
    // Someone gives them an add-on's material.
    const addOn = allMaterials().find((m) => m.name.toLowerCase() === "gypsum board" && !isProjectAssetRef(m.id))!.id;
    const first = run(f.text()).records.map((r) => (r.kind === "wall" || r.kind === "slab" ? ({ ...r, values: { ...(r as { values?: object }).values, "material.id": addOn } } as BimElement) : r));
    expect(ids(first)).toEqual([addOn, addOn]);
    const { text, back } = roundTrip(landImport(hostModel(), first).model);
    expect(text).toMatch(/IFCMATERIAL\('Gypsum board'/i);
    // The file now names it with no colour, and a name alone gives a plain wall or slab no material.
    expect(ids(back.records)).toEqual([undefined, undefined]);
    expect(entries(back.records)).toEqual([]);
  });

  it("two materials of one name stay two, each its colour", () => {
    const f = start();
    layeredWall(f, coloured(f, "Paint"), coloured(f, "Paint", { rgb: "0.,1.,0." }));
    const { back } = roundTrip(landImport(hostModel(), run(f.text()).records).model);
    expect(looks(back.records)).toEqual([["Paint", "#cc331a"], ["Paint", "#00ff00"]]);
  });

  it("every channel value and every whole percent of opacity reads back exactly", () => {
    const g = new StepGraph();
    const writer = new StyledMaterialWriter(g, g.add("IFCPERSON", []), str);
    const defs = Array.from({ length: 256 }, (_, i) => {
      const hex = i.toString(16).padStart(2, "0");
      return { id: `project.m${i}`, name: `M${i}`, color: `#${hex}80${hex}`, opacity: Math.max(1, i % 101) / 100 };
    });
    for (const def of defs) writer.ref(def);
    writer.ref({ id: "project.clear", name: "Clear", color: "#aaddff", opacity: 0.0000001 });
    const file = readStep(serializeStep({ description: [""], implementationLevel: "2;1", fileName: "t.ifc", timeStamp: "2026-12-21T00:00:00", author: [""], organization: [""], preprocessor: "", originatingSystem: "", authorization: "", schemas: ["IFC4X3_ADD2"] }, g));
    const back = [...file.entities.values()].filter((e) => e.type === "IFCMATERIAL").map((e) => importMaterialOf(file, e));
    expect(back.map((m) => [m.material, m.color, m.opacity ?? 1])).toEqual([
      ...defs.map((d) => [d.name, d.color, d.opacity]),
      ["Clear", "#aaddff", 0.000001],
    ]);
  });
});

describe("what converts", () => {
  it("the same objects convert with the same shapes whether the file states colours or not", () => {
    const f = start();
    layeredWall(f, coloured(f, "Red clay"), coloured(f, "Pale pane", { rgb: "0.5,0.75,1.", transparency: "0.85" }));
    const wall = f.wall("Level 1", "Plain wall", [20_000, 0], 3000, 200, 2700);
    const slab = f.product("Level 1", "IFCSLAB", "S", [0, 5000, -250], f.body([f.extrude(f.rect(4000, 4000, [2000, 2000]), 250)]), ".FLOOR.");
    const beam = f.product("Level 1", "IFCBEAM", "B", [0, 12_000, 2500], f.body([f.extrude(f.rect(200, 300), 3000)]), ".BEAM.", { z: [1, 0, 0], axis: [0, 1, 0] });
    const column = f.product("Level 1", "IFCCOLUMN", "C", [0, 15_000, 0], f.body([f.extrude(f.rect(300, 300), 2700)]), ".COLUMN.");
    associate(f, coloured(f, "Yellow", { rgb: "1.,1.,0." }), wall, slab, beam, column);
    associate(f, coloured(f, "Red clay"), f.door("Level 1", wall, [0, 0], 1500, 900, 2100, "D1"));
    const styled = f.text();
    const plain = styled.split("\n").filter((line) => !/=IFCMATERIALDEFINITIONREPRESENTATION\(/.test(line)).join("\n");
    expect(plain).not.toBe(styled);
    // Everything but the material an element shows and the record of where its sets came from.
    const shapes = (records: readonly BimElement[]) =>
      records.filter((r) => r.kind !== "service_catalog").map((r) => {
        const { provenance: _provenance, values, ...rest } = r as BimElement & { provenance?: unknown; values?: Record<string, ParamValue> };
        const { "material.id": _id, ...others } = values ?? {};
        return { ...rest, values: others };
      });
    const withColours = shapes(run(styled).records);
    expect(withColours.map((r) => r.kind)).toEqual(expect.arrayContaining(["wall", "slab", "beam", "column"]));
    expect(withColours).toEqual(shapes(run(plain).records));
  });

  it("a file that states no colours gives what it did before, names like an add-on's too", () => {
    const f = start();
    const wall = f.wall("Level 1", "W", [0, 0], 3000, 200, 2700);
    const other = f.wall("Level 1", "W2", [0, 3000], 3000, 200, 2700);
    const slab = f.product("Level 1", "IFCSLAB", "S", [0, 5000, -250], f.body([f.extrude(f.rect(4000, 4000, [2000, 2000]), 250)]), ".FLOOR.");
    associate(f, material(f, "Gypsum board"), wall, slab);
    associate(f, material(f, "Plain"), other);
    layeredWall(f, material(f, "Gypsum board"), material(f, "Plain"));
    const p = run(f.text());
    // A layer's "Gypsum board" is the add-on's, by name, as before; "Plain" is made, grey.
    expect(looks(p.records)).toEqual([["Plain", IMPORTED_MATERIAL_COLOR]]);
    for (const r of p.records) if (r.kind === "wall" || r.kind === "slab") expect(valueOf(r, "material.id")).toBeUndefined();
    expect(entries(p.records).some((e) => "displayColorOnly" in e)).toBe(false);
    expect(p.report.notes.filter((n) => /colour/.test(n))).toEqual([]);
  });
});
