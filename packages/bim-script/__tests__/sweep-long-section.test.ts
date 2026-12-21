/**
 * @jest-environment node
 *
 * A swept profile's section of up to 128 corners (`building.sweep`, `architecture.sweep`). The sweep takes 128
 * corners (`SWEEP_SECTION_MAX_CORNERS`), but its section travels as text in the `architecture.sweep_section` value,
 * and every `create_element` value held at most 400 characters: about 30 to 40 corners, so a round bead or torus was
 * refused. The sweep's create face now declares that value `SWEEP_SECTION_MAX_LENGTH` long
 * (`elements:create_long_values`, the same `maxLength` a part parameter has), and the kit sends a long section to a
 * model server that takes it. An older server is refused in words; sections that already fitted go byte for byte as
 * before.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, ELEMENTS_CREATE_LONG_VALUES_FEATURE, PARAM_TEXT_DEFAULT_MAX, SWEEP_SECTION_MAX_CORNERS, asRevision, canonicalJson, gatedRecordFeatures, type ModelState, type Vec2 } from "@permitzip/bim-kernel";
import { SWEEP_KIND, SWEEP_KIND_ROW, SWEEP_SECTION_KEY, SWEEP_SECTION_MAX_LENGTH, asSweep, encodeSweepPoints, sweepSectionSize, trimProfileSection } from "@permitzip/bim-pack-architecture";
import { exportGlb } from "@permitzip/bim-kernel/formats";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { building, defineScript, runScript, sliceModel, units, type ScriptDefinition, type ScriptOutput } from "../src";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";

installFirstPartyAddOns();

const { ft, in: inch } = units;
const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...gatedRecordFeatures()])];
const OLDER_SERVER = FEATURES.filter((f) => f !== ELEMENTS_CREATE_LONG_VALUES_FEATURE);
const READS = { levels: true, kinds: ["architecture.sweep"] };

const fresh = () => new Log({ modelId: "sweep-long-section", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });

async function run(def: ScriptDefinition, features: readonly string[] = FEATURES): Promise<{ readonly out: ScriptOutput; readonly model: ModelState }> {
  const log = fresh();
  const out = await runScript(def, { slice: sliceModel(log.head, def.manifest.reads, [], features), values: {}, scriptHash: "sha256:sweep-long-section" });
  if (out.kind === "edits") for (const batch of out.batches) log.ok(batch);
  return { out, model: log.head };
}

const sent = (out: ScriptOutput) => (out.kind === "edits" ? out.batches.flatMap((b) => b.commands).filter((c) => c.type === "create_element") : []);

/** A round section of `n` corners, `diameterIn` across, standing on the path (its centre `diameterIn / 2` up and out). */
const round = (n: number, diameterIn = 12) =>
  Array.from({ length: n }, (_, i) => {
    const t = (2 * Math.PI * i) / n;
    const r = diameterIn / 2;
    return { x: inch(r + r * Math.cos(t)), y: inch(r + r * Math.sin(t)) };
  });

/** A 24-corner ring of 4 ft radius about (3000, 3000) ft, counter-clockwise. */
const ring = Array.from({ length: 24 }, (_, i) => {
  const t = (2 * Math.PI * i) / 24;
  return { x: ft(3000 + 4 * Math.cos(t)), y: ft(3000 + 4 * Math.sin(t)) };
});

const torus = (section: readonly { x: ReturnType<typeof inch>; y: ReturnType<typeof inch> }[], id = "torus") =>
  defineScript({
    kind: "layout",
    reads: READS,
    run(ctx) {
      const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
      building.sweep(ctx, { level, points: ring, closed: true, side: "outside", base: ft(3), section, material: "architecture.plaster_warm", mark: "TR-1", id });
    },
  });

describe("building.sweep with a section of up to 128 corners", () => {
  it("saves a 128-corner round section whole, sent as one value longer than 400 characters", async () => {
    const { out, model } = await run(torus(round(SWEEP_SECTION_MAX_CORNERS)));
    expect(out.kind).toBe("edits");
    const [command] = sent(out);
    const text = (command as { values: Record<string, string> }).values[SWEEP_SECTION_KEY]!;
    expect(text.length).toBeGreaterThan(PARAM_TEXT_DEFAULT_MAX);
    expect(text.length).toBeLessThanOrEqual(SWEEP_SECTION_MAX_LENGTH);
    const torus128 = asSweep(model.elements.torus!)!;
    expect(torus128.sectionOutline).toHaveLength(SWEEP_SECTION_MAX_CORNERS);
    // A 12 in. round section, out of the loop: it stands 12 in. across and 12 in. tall.
    const size = sweepSectionSize(torus128);
    expect(size.widthMm / 25.4).toBeCloseTo(12, 1);
    expect(size.heightMm / 25.4).toBeCloseTo(12, 1);
    // The section is not kept as text on the record; its 128 corners are the record's sectionOutline.
    expect((torus128.values as Record<string, unknown>)[SWEEP_SECTION_KEY]).toBeUndefined();
    const solid = SWEEP_KIND_ROW.solid!(model.elements.torus!, { elements: model.elements, floorMm: 0 });
    if (solid?.form !== "mesh") throw new Error("no body");
    // One station per path corner, closed: 24 rings of 128 corners.
    expect(solid.positionsMm.length / 3).toBeGreaterThanOrEqual(24 * SWEEP_SECTION_MAX_CORNERS);
    expect(exportGlb(model).scene.nodes.filter((n) => n.kind === SWEEP_KIND).map((n) => n.id)).toEqual(["torus"]);
  });

  it("refuses more corners than a section takes, in words", async () => {
    await expect(run(torus(round(SWEEP_SECTION_MAX_CORNERS + 1)))).rejects.toThrow(`building.sweep: the section has ${SWEEP_SECTION_MAX_CORNERS + 1} corners; give at most ${SWEEP_SECTION_MAX_CORNERS}.`);
  });

  it("refuses a long section on an older model server in words, and sends a short one there as before", async () => {
    await expect(run(torus(round(96)), OLDER_SERVER)).rejects.toThrow(
      /^building\.sweep: the model server this model is open on is an older version that takes a sweep's section as text of at most 400 characters \(about 30 to 40 corners\), and this section of 96 corners needs \d+ characters\. Try again once the server is updated, or draw the section with fewer corners\.$/,
    );
  });

  it("sends a section that already fitted byte for byte as before, whatever the server", async () => {
    for (const shape of ["cornice", "band", "sill", "half_round"] as const) {
      const section = building.trimProfile(shape);
      const now = await run(torus(section));
      const older = await run(torus(section), OLDER_SERVER);
      expect(canonicalJson(sent(now.out))).toBe(canonicalJson(sent(older.out)));
      expect(canonicalJson(now.model.elements.torus)).toBe(canonicalJson(older.model.elements.torus));
      // The text is the section's corners at 0.1 mm, out of the loop (x mirrored), as it always was.
      const mm = trimProfileSection(shape).map((p) => ({ x: -p.x, y: p.y }));
      expect((sent(now.out)[0] as { values: Record<string, string> }).values[SWEEP_SECTION_KEY]).toBe(encodeSweepPoints(mm));
    }
  });
});

describe("the kernel holds architecture.sweep_section to its declared length", () => {
  const square = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];
  const draw = (id: string, section: string) => ({ type: "create_element", elementId: id, levelId: "L1", kind: SWEEP_KIND, placement: { kind: "polyline", points: square, closed: true }, values: { [SWEEP_SECTION_KEY]: section } });
  /** 128 corners round a 12 in. circle in mm, as the kit writes them. */
  const round128 = encodeSweepPoints(Array.from({ length: SWEEP_SECTION_MAX_CORNERS }, (_, i): Vec2 => {
    const t = (2 * Math.PI * i) / SWEEP_SECTION_MAX_CORNERS;
    return { x: 152.4 + 152.4 * Math.cos(t), y: 152.4 + 152.4 * Math.sin(t) };
  }));
  /** `text` padded with spaces to exactly `length` characters (a section's text is trimmed when it is read). */
  const padded = (text: string, length: number) => text + " ".repeat(length - text.length);

  it("declares a length that holds 128 corners as far from the path as a corner may be", () => {
    const widest: Vec2[] = Array.from({ length: SWEEP_SECTION_MAX_CORNERS + 1 }, () => ({ x: -19_999.9, y: -19_999.9 }));
    expect(encodeSweepPoints(widest)).toHaveLength(SWEEP_SECTION_MAX_LENGTH);
    expect(SWEEP_KIND_ROW.create?.values).toEqual({ [SWEEP_SECTION_KEY]: { maxLength: SWEEP_SECTION_MAX_LENGTH } });
  });

  it("takes a section of exactly the declared length and refuses one character more, in words", () => {
    const log = fresh();
    log.ok({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    log.ok(draw("at-limit", padded(round128, SWEEP_SECTION_MAX_LENGTH)));
    expect(asSweep(log.head.elements["at-limit"]!)!.sectionOutline).toHaveLength(SWEEP_SECTION_MAX_CORNERS);
    expect(log.refused(draw("over", padded(round128, SWEEP_SECTION_MAX_LENGTH + 1)))).toBe(`A sweep's ${SWEEP_SECTION_KEY} holds at most ${SWEEP_SECTION_MAX_LENGTH} characters, and this one has ${SWEEP_SECTION_MAX_LENGTH + 1}`);
    expect(log.head.elements.over).toBeUndefined();
  });

  it("keeps the old path text and every other sweep value at 400 characters", () => {
    const log = fresh();
    log.ok({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    const section = encodeSweepPoints(trimProfileSection("band"));
    const line = { type: "create_element", elementId: "legacy", levelId: "L1", kind: SWEEP_KIND, placement: { kind: "line", start: square[0], end: square[1] } };
    const path = encodeSweepPoints(Array.from({ length: 40 }, (_, i) => ({ x: 100_000 + i * 1000.1, y: 200_000 + (i % 2) * 500.1 })));
    expect(path.length).toBeGreaterThan(PARAM_TEXT_DEFAULT_MAX);
    expect(log.refused({ ...line, values: { [SWEEP_SECTION_KEY]: section, "architecture.sweep_path": path } })).toBe(`A sweep's architecture.sweep_path holds at most ${PARAM_TEXT_DEFAULT_MAX} characters, and this one has ${path.length}`);
    expect(log.refused({ ...line, values: { [SWEEP_SECTION_KEY]: section, mark: "M".repeat(PARAM_TEXT_DEFAULT_MAX + 1) } })).toMatch(/mark holds at most 400 characters/);
  });

  it("never sends an older peer a section over 400 characters", () => {
    const log = fresh();
    log.ok({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    expect(log.refused(draw("a", padded(encodeSweepPoints(trimProfileSection("band")), PARAM_TEXT_DEFAULT_MAX + 1)), (f) => f !== ELEMENTS_CREATE_LONG_VALUES_FEATURE)).toBe(
      `A sweep's ${SWEEP_SECTION_KEY} can't take text longer than ${PARAM_TEXT_DEFAULT_MAX} characters yet: the model server this model is open on is an older version. Try again once the server is updated`,
    );
  });
});
