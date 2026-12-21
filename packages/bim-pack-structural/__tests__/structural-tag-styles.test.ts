/**
 * @jest-environment node
 *
 * Structural tag styles (phase 1 of the structural annotation modernization): beams, columns and footings take
 * tag styles, a style can print structural fields, and an optional part of a line drops with no gap.
 *
 * Fails on the code before it: `beam`, `column` and `footing` were not tag style kinds (the command schema refused
 * them), `{struct.section}` and `{struct.camber}` resolved to nothing on any element, and no structural preset existed.
 */
import { blockFieldChoices } from "@permitzip/bim-kernel/blocks";
import {
  TAG_STYLE_CATEGORIES,
  commandSchema,
  createTagStyleFromPreset,
  drawTag,
  defaultTagStyleFor,
  executeCommand,
  organizationOf,
  tagFieldValue,
  tagLines,
  tagStyleCategoryOf,
  tagStylePreset,
  tagStyleResolution,
  withUpgradePolicy,
  type BimElement,
  type Command,
  type DrawingItem,
  type Primitive,
  type ModelState,
  type TagSpec,
} from "@permitzip/bim-kernel";
import { installedFirstPartyPacks, PackSet, withPackSet } from "@permitzip/bim-pack";
import { asElementId } from "@permitzip/bim-kernel";
import { camberInchesText } from "../src/tag-fields";
import { twoBayFrame } from "./two-bay-frame";

const SET = PackSet.create([...installedFirstPartyPacks()]);
const inPack = <R>(fn: () => R): R => withPackSet(SET, fn);
const IN = 25.4;

function exec(model: ModelState, command: Command, peersRead = true): ModelState {
  const res = withUpgradePolicy(
    () => peersRead,
    () => executeCommand(model, command),
  );
  if (!res.ok) throw new Error(res.error.message);
  return { ...res.model, revision: (model.revision + 1) as ModelState["revision"] };
}

const el = (m: ModelState, id: string): BimElement => {
  const e = m.elements[id];
  if (!e) throw new Error(`${id} missing`);
  return e;
};

/** The frame with the beam's own values replaced (a camber, a grade). */
function withValues(m: ModelState, id: string, values: Record<string, unknown>): ModelState {
  const e = el(m, id);
  return { ...m, elements: { ...m.elements, [id]: { ...e, values: { ...("values" in e ? e.values : {}), ...values } } as BimElement } };
}

const frame = () => inPack(() => twoBayFrame());
const styleFromPreset = (m: ModelState, presetId: string, styleId: string, extra: Record<string, unknown> = {}): ModelState =>
  inPack(() => {
    const preset = tagStylePreset(presetId);
    if (!preset) throw new Error(`no preset ${presetId}`);
    const create = createTagStyleFromPreset(preset, styleId, []);
    return exec(m, { ...create, ...extra } as Command);
  });
const tag = (elementId: string, styleId?: string): TagSpec => ({ elementId, template: "auto", leader: false, ...(styleId ? { styleId } : {}) });

describe("structural tag styles: kinds", () => {
  it("beams, columns and footings are tag style kinds; a deck slab is not", () => {
    expect(TAG_STYLE_CATEGORIES).toEqual(expect.arrayContaining(["beam", "column", "footing"]));
    const m = frame();
    inPack(() => {
      expect(tagStyleCategoryOf(m, el(m, "B1"))).toBe("beam");
      expect(tagStyleCategoryOf(m, el(m, "C1A"))).toBe("column");
      expect(tagStyleCategoryOf(m, el(m, "F1A"))).toBe("footing");
      expect(tagStyleCategoryOf(m, el(m, "DECK-1"))).toBeNull();
    });
  });

  it("a model with no structural style draws a beam tag exactly as before: its mark", () => {
    const m = frame();
    inPack(() => {
      expect(defaultTagStyleFor(m, el(m, "B1"))).toBeNull();
      expect(tagLines(m, tag("B1"))).toEqual(["B1"]);
      expect(tagLines(m, tag("C1A"))).toEqual(["C1A"]);
    });
  });
});

describe("structural tag styles: fields", () => {
  it("{struct.section} reads the member's section, through its type", () => {
    const m = frame();
    inPack(() => {
      expect(tagFieldValue(m, el(m, "B1"), "struct.section")).toBe("W16X26");
      expect(tagFieldValue(m, el(m, "C1A"), "struct.section")).toBe("W8X31");
    });
  });

  it("a footing and a deck have no section: the field is empty, never a guess", () => {
    const m = frame();
    inPack(() => {
      expect(tagFieldValue(m, el(m, "F1A"), "struct.section")).toBe("");
      expect(tagFieldValue(m, el(m, "DECK-1"), "struct.section")).toBe("");
    });
  });

  it("camber: unknown and a stored zero print nothing, a value prints as an inch fraction", () => {
    const m = frame();
    inPack(() => {
      expect(tagFieldValue(m, el(m, "B1"), "struct.camber")).toBe("");
      const zero = withValues(m, "B1", { "struct.camber": 0 });
      expect(tagFieldValue(zero, el(zero, "B1"), "struct.camber")).toBe("");
      expect((el(zero, "B1") as { values: Record<string, unknown> }).values["struct.camber"]).toBe(0);
      const some = withValues(m, "B1", { "struct.camber": 0.75 * IN, "struct.camber_unit": "mm" });
      expect(tagFieldValue(some, el(some, "B1"), "struct.camber")).toBe("3/4");
      for (const raw of [0.75, 19.05]) {
        const old = withValues(m, "B1", { "struct.camber": raw });
        expect(tagFieldValue(old, el(old, "B1"), "struct.camber")).toBe("VERIFY UNITS");
      }
      const typed = withValues(m, "B1", { "struct.camber": 0.75, "struct.camber_unit": "in" });
      expect(tagFieldValue(typed, el(typed, "B1"), "struct.camber")).toBe("3/4");
      const bad = withValues(m, "B1", { "struct.camber": -5, "struct.camber_unit": "mm" });
      expect(tagFieldValue(bad, el(bad, "B1"), "struct.camber")).toBe("");
      const text = withValues(m, "B1", { "struct.camber": "three quarters" });
      expect(tagFieldValue(text, el(text, "B1"), "struct.camber")).toBe("");
    });
    expect([0, 0.25, 0.5, 0.75, 1, 1.5, 2.0625].map(camberInchesText)).toEqual(["0", "1/4", "1/2", "3/4", "1", "1 1/2", "2 1/16"]);
  });

  it("grade prints what is stored and nothing when nothing is: a missing grade is not a special grade", () => {
    const m = frame();
    inPack(() => {
      expect(tagFieldValue(m, el(m, "B1"), "struct.grade")).toBe("");
      const g = withValues(m, "B1", { "struct.grade": "A572 Gr. 50" });
      expect(tagFieldValue(g, el(g, "B1"), "struct.grade")).toBe("A572 Gr. 50");
    });
  });

  it("a deleted element answers nothing", () => {
    const m = frame();
    const gone = { ...m, elements: { ...m.elements, B1: { ...el(m, "B1"), deleted: true } as BimElement } };
    inPack(() => {
      expect(tagFieldValue(gone, el(gone, "B1"), "struct.section")).toBe("");
      expect(tagLines(gone, tag("B1"))).toBeNull();
    });
  });
});

describe("structural tag styles: presets and conditional lines", () => {
  const BEAM_PRESET = "structural.beam_size_camber";

  it("the packs offer structural presets, none of them a default", () => {
    inPack(() => {
      for (const id of [BEAM_PRESET, "structural.column_section", "structural.footing_mark"]) expect(tagStylePreset(id)?.trade).toBe("structural");
    });
    const m = styleFromPreset(frame(), BEAM_PRESET, "ts-beam");
    expect(organizationOf(m).tagStyleById.get("ts-beam")?.entry.defaultFor).toEqual([]);
    inPack(() => expect(defaultTagStyleFor(m, el(m, "B1"))).toBeNull());
  });

  it("a beam with no camber prints its section alone, with no gap and no dash", () => {
    const m = styleFromPreset(frame(), BEAM_PRESET, "ts-beam");
    inPack(() => expect(tagLines(m, tag("B1", "ts-beam"))).toEqual(["W16X26"]));
  });

  it("a beam with a camber prints it after the section; a zero camber prints nothing", () => {
    const m = styleFromPreset(frame(), BEAM_PRESET, "ts-beam");
    const cambered = withValues(m, "B1", { "struct.camber": 0.75 * IN, "struct.camber_unit": "mm" });
    const zero = withValues(m, "B1", { "struct.camber": 0 });
    inPack(() => {
      expect(tagLines(cambered, tag("B1", "ts-beam"))).toEqual(['W16X26 C=3/4"']);
      expect(tagLines(zero, tag("B1", "ts-beam"))).toEqual(["W16X26"]);
    });
  });

  it("the column preset drops a line with no value instead of leaving a blank row", () => {
    const m = styleFromPreset(frame(), "structural.column_section", "ts-col");
    const noMark = withValues(m, "C1A", { mark: "" });
    inPack(() => {
      expect(tagLines(m, tag("C1A", "ts-col"))).toEqual(["C1A", "W8X31"]);
      expect(tagLines(noMark, tag("C1A", "ts-col"))).toEqual(["W8X31"]);
    });
  });

  it("a style that is a kind's default is taken by an automatic tag on that kind, and only that kind", () => {
    const m = styleFromPreset(frame(), BEAM_PRESET, "ts-beam", { defaultFor: ["beam"] });
    inPack(() => {
      expect(defaultTagStyleFor(m, el(m, "B1"))).toBe("ts-beam");
      expect(tagLines(m, tag("B1"))).toEqual(["W16X26"]);
      expect(tagLines(m, tag("C1A"))).toEqual(["C1A"]);
    });
  });

  it("a style for beams is refused on a column, in words", () => {
    const m = styleFromPreset(frame(), BEAM_PRESET, "ts-beam");
    const add = (elementId: string) =>
      withUpgradePolicy(
        () => true,
        () => executeCommand(m, commandSchema.parse({ type: "add_drawing_item", itemId: `tag-${elementId}`, ownerId: "plan", shape: "tag", points: [{ x: 0, y: 0 }], tag: tag(elementId, "ts-beam") })),
      );
    expect(inPack(() => add("C1A"))).toMatchObject({ ok: false });
  });
});

describe("structural tag styles: missing values and unknown fields", () => {
  it("reports omitted, flagged and unknown fields apart", () => {
    const m = frame();
    inPack(() => {
      const r = tagStyleResolution(m, el(m, "B1"), ["{struct.section}", "[C={struct.camber}]", "{struct.grade|GRADE?}", "{struct.wrong}"]);
      expect(r.omitted).toEqual(["struct.camber", "struct.wrong"]);
      expect(r.flagged).toEqual(["struct.grade"]);
      expect(r.unknown).toEqual(["struct.wrong"]);
    });
  });

  it("a flagged field prints its fallback beside a value, so a gap that matters to review shows on the sheet", () => {
    const m = exec(frame(), { type: "create_tag_style", styleId: "ts-flag", name: "Flag", lines: ["{struct.section} {struct.grade|GRADE ?}"], appliesTo: ["beam"] });
    inPack(() => expect(tagLines(m, tag("B1", "ts-flag"))).toEqual(["W16X26 GRADE ?"]));
  });

  it("a line made only of fallbacks drops, unless it starts with ! to keep it", () => {
    const lines = ["{struct.section}", "{struct.grade|GRADE ?}", "!{struct.grade|GRADE ?}", "!{struct.grade_note|NOTE ?}"];
    const m = exec(frame(), { type: "create_tag_style", styleId: "ts-keep", name: "Keep", lines, appliesTo: ["beam"] });
    inPack(() => {
      // The plain fallback-only line drops as it always did; the marked ones stay, and only they.
      expect(tagLines(m, tag("B1", "ts-keep"))).toEqual(["W16X26", "GRADE ?", "NOTE ?"]);
      const graded = withValues(m, "B1", { "struct.grade": "A992" });
      expect(tagLines(graded, tag("B1", "ts-keep"))).toEqual(["W16X26", "A992", "A992", "NOTE ?"]);
      // A marked line with nothing to print at all (no fallback) still leaves no blank row.
      const none = exec(frame(), { type: "create_tag_style", styleId: "ts-none", name: "None", lines: ["!{struct.camber}"], appliesTo: ["beam"] });
      expect(tagLines(none, tag("B1", "ts-none"))).toEqual(["B1"]);
    });
  });

  it("a ! that isn't followed by a field is text, as before", () => {
    const m = exec(frame(), { type: "create_tag_style", styleId: "ts-bang", name: "Bang", lines: ["!NOTE {struct.section}"], appliesTo: ["beam"] });
    inPack(() => expect(tagLines(m, tag("B1", "ts-bang"))).toEqual(["!NOTE W16X26"]));
  });

  it("a peer that can't keep fallback lines refuses them in words", () => {
    const refused = inPack(() => withUpgradePolicy(() => false, () => executeCommand(frame(), { type: "create_tag_style", styleId: "ts-k", name: "K", lines: ["!{mark|MARK ?}"], appliesTo: ["duct"] })));
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.message).toMatch(/older version/);
  });

  it("refuses a style that names a dotted field no add-on answers", () => {
    inPack(() => {
      expect(() => exec(frame(), { type: "create_tag_style", styleId: "ts-bad", name: "Bad", lines: ["{struct.nope}"], appliesTo: ["beam"] })).toThrow(/No add-on in this model answers the field \{struct\.nope\}/);
    });
  });
});

describe("structural tag styles: compatibility", () => {
  it("an older model server that doesn't store structural kinds is told so in words, and nothing is saved", () => {
    const m = frame();
    const refused = inPack(() => withUpgradePolicy(() => false, () => executeCommand(m, { type: "create_tag_style", styleId: "ts-old", name: "Old", lines: ["{mark}"], appliesTo: ["beam"] })));
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.message).toMatch(/older version/);
    // The same peer still saves a style that names no structural kind.
    const ok = withUpgradePolicy(() => false, () => executeCommand(m, { type: "create_tag_style", styleId: "ts-mep", name: "Mep", lines: ["{mark}"], appliesTo: ["duct"] }));
    expect(ok.ok).toBe(true);
  });

  it("a saved structural style survives a JSON round trip unchanged", () => {
    const m = styleFromPreset(frame(), "structural.beam_size_camber", "ts-beam", { defaultFor: ["beam"] });
    const entry = organizationOf(m).tagStyleById.get("ts-beam")?.entry;
    expect(entry).toBeDefined();
    expect(JSON.parse(JSON.stringify(entry))).toEqual(entry);
    expect(entry?.appliesTo).toEqual(["beam"]);
  });

  it("existing tag kinds are untouched: the original kinds are still first, in order", () => {
    expect(TAG_STYLE_CATEGORIES.slice(0, 8)).toEqual(["duct", "pipe", "air_terminal", "equipment", "fixture", "part", "room", "space"]);
  });
});

describe("structural tag styles: drawing", () => {
  const drawn = (m: ModelState, spec: TagSpec, scale: number): Primitive[] => {
    const item: DrawingItem = { id: asElementId("tag-x"), version: 1, authoredRev: {}, kind: "drawing_item", ownerId: asElementId("plan"), shape: "tag", points: [{ x: 4572, y: -914 }], tag: spec };
    const prims: Primitive[] = [];
    inPack(() => drawTag({ model: m, view: null, toPaper: (p) => ({ x: p.x / scale, y: -p.y / scale }), scale, prims }, item));
    return prims;
  };
  const words = (prims: Primitive[]) => prims.flatMap((p) => (p.kind === "text" ? [p.text] : []));

  it("draws the beam's words at the same paper size at 1/8\" and 1/4\" scale", () => {
    const m = withValues(styleFromPreset(frame(), "structural.beam_size_camber", "ts-beam"), "B1", { "struct.camber": 0.75 * IN, "struct.camber_unit": "mm" });
    for (const scale of [48, 96]) {
      const texts = drawn(m, tag("B1", "ts-beam"), scale).filter((p) => p.kind === "text");
      expect(texts.map((t) => (t.kind === "text" ? t.text : ""))).toEqual(['W16X26 C=3/4"']);
      expect(texts[0]?.kind === "text" ? texts[0].size : 0).toBeCloseTo(2.4, 6);
    }
  });

  it("draws no words for a beam whose style prints nothing it can resolve, instead of a placeholder", () => {
    const m = exec(frame(), { type: "create_tag_style", styleId: "ts-empty", name: "Empty", lines: ["{struct.camber}"], appliesTo: ["beam"] });
    expect(words(drawn(m, tag("B1", "ts-empty"), 96))).not.toContain("?");
  });
});

it("offers class-specific tag fields only on applicable members", () => {
  const m = frame();
  inPack(() => {
    const paths = (id: string) => blockFieldChoices(m, el(m, id).id).map((field) => field.path);
    expect(paths("B1")).toEqual(expect.arrayContaining(["struct.camber", "struct.studs", "struct.section"]));
    expect(paths("C1A")).toContain("struct.section");
    expect(paths("C1A")).not.toContain("struct.camber");
    expect(paths("DECK-1")).not.toContain("struct.studs");
  });
});
