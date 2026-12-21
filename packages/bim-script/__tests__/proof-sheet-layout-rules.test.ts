/**
 * @jest-environment node
 *
 * `documents.proofSheet` and `documents.inspectSheetLayout` judge a sheet's layout by the same rules as the
 * warning an edit gets. Reported on a 36x24 sheet: a plan whose frame was x 218.97, y 14.39 (top-down paper mm),
 * 162.06 x 161.23 got "runs past the sheet's drawing area" when applied, yet proofSheet reported 0 findings and
 * inspectSheetLayout no outOfBounds (it measured from the border, without the drawing area's 6 mm band). And a
 * schedule whose footer notes ran down onto the schedule under it passed both. Also: a long title block value fits.
 */
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { defineScript, documents, drafting, runScript, sliceModel, units, type ProofSheetReport, type SheetLayoutInspection } from "../src";

const empty = (): ModelState => ({
  modelId: "proof-layout-rules",
  revision: 0 as Revision,
  elements: { L1: { id: "L1", version: 1, authoredRev: {}, kind: "level", name: "L1", elevationMm: 0 } as ModelState["elements"][string] },
  connections: [],
  settings: DEFAULT_SETTINGS,
});

interface Out {
  readonly layout: SheetLayoutInspection;
  readonly proof: ProofSheetReport;
}

async function layoutAndProof(build: Parameters<typeof defineScript>[0]["run"]): Promise<Out & { readonly bad?: ProofSheetReport }> {
  const script = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run: build });
  const model = empty();
  const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], []), values: {}, scriptHash: "sha256:proof-layout-rules" });
  if (out.kind !== "edits") throw new Error(`expected edits, got ${out.kind}`);
  const bad = out.report?.find((r) => r.label === "bad")?.value as ProofSheetReport | undefined;
  return { ...(out.report?.find((r) => r.label === "out")?.value as Out), ...(bad ? { bad } : {}) };
}

describe("proofSheet and inspectSheetLayout use the drawing area an edit is warned about", () => {
  const plan = (top: number) =>
    layoutAndProof((ctx) => {
      // 162.06 x 161.23 mm on paper at 1/4" = 1'-0" (48).
      const crop = { from: { x: units.mm(0), y: units.mm(0) }, to: { x: units.mm(162.06 * 48), y: units.mm(161.23 * 48) } };
      const v = documents.planView(ctx, { id: "v-plan", level: "L1", name: "Level 1 Plan", scale: 48, crop });
      const sh = documents.sheet(ctx, { id: "sh", number: "S-101", name: "FOUNDATION PLAN" });
      documents.place(ctx, sh, v, { x: units.mm(218.97 + 162.06 / 2), y: units.mm(top + 161.23 / 2) }, 48);
      ctx.report("out", { layout: documents.inspectSheetLayout(ctx, sh), proof: documents.proofSheet(ctx, sh) });
    });

  it("finds sheet note text under a bottom title strip without counting the empty width of another note", async () => {
    const { layout, proof } = await layoutAndProof(ctx => {
      const titleBlockRow = documents.titleBlockDefinition({
        orientation: "bottom", stripHeight: units.mm(55),
        slots: [{ kind: "graphic", texts: [{ field: "sheet_number", x: 10, y: 34, capMm: 10 }] }],
      });
      const sheet = documents.sheet(ctx, { number: "G-062", name: "NOTES", titleBlockRow });
      drafting.note(ctx, { view: sheet, at: { x: units.mm(850), y: units.mm(70) }, width: units.mm(90), text: "CLEAR" });
      drafting.note(ctx, { view: sheet, at: { x: units.mm(70), y: units.mm(540) }, width: units.mm(90), text: "CHECK LEVELS" });
      ctx.report("out", { layout: documents.inspectSheetLayout(ctx, sheet), proof: documents.proofSheet(ctx, sheet, { kinds: ["note_overhang"] }) });
    });
    expect(layout.outOfBounds).toHaveLength(1);
    expect(proof.counts.note_overhang).toBe(1);
    expect(proof.findings).toEqual([expect.objectContaining({ kind: "note_overhang", ids: [layout.outOfBounds[0]?.id] })]);
  });

  it("flags the reported frame (top edge 14.39 mm) in both", async () => {
    const { layout, proof } = await plan(14.39);
    expect(layout.drawingArea).toEqual({ xMm: 18.7, yMm: 18.7, widthMm: 777, heightMm: 572.2 });
    expect(layout.outOfBounds).toHaveLength(1);
    expect(layout.outOfBounds[0]!.reason).toMatch(/^top edge/);
    expect(proof.counts.viewport_overhang).toBe(1);
    expect(proof.findings.find((f) => f.kind === "viewport_overhang")?.message).toMatch(/Viewport "Level 1 Plan" on sheet S-101 .* runs past the sheet's drawing area/);
  });

  it("selects finding kinds before the detail limit and retains the full sheet counts", async () => {
    const { proof, bad } = await layoutAndProof((ctx) => {
      const sh = documents.sheet(ctx, { number: "S-612", name: "DETAILS", fields: { client: "W".repeat(120) } });
      const crop = { from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(60), y: units.ft(40) } };
      const v = documents.planView(ctx, { level: "L1", name: "Key Plan", scale: 96, crop });
      documents.place(ctx, sh, v, { x: units.mm(760), y: units.mm(300) }, 96);
      ctx.report("out", { layout: documents.inspectSheetLayout(ctx, sh), proof: documents.proofSheet(ctx, sh) });
      ctx.report("bad", documents.proofSheet(ctx, sh, { kinds: ["viewport_overhang"], maxFindings: 1 }));
    });
    expect(proof.findings.map((f) => f.kind)).toEqual(["title_block_overflow", "viewport_overhang"]);
    expect(bad?.findings).toEqual([proof.findings[1]]);
    expect(bad?.counts).toEqual(proof.counts);
    expect(bad?.totalFindings).toBe(2);
  });

  it("passes the same frame moved inside the drawing area in both", async () => {
    const { layout, proof } = await plan(30);
    expect(layout.outOfBounds).toEqual([]);
    expect(proof.counts.viewport_overhang).toBe(0);
    expect(proof.totalFindings).toBe(0);
  });
});

describe("a schedule's box takes in its grand total and footer notes", () => {
  const schedules = (gap: number) =>
    layoutAndProof((ctx) => {
      const table = (id: string, name: string) =>
        documents.staticTable(ctx, {
          id,
          name,
          columns: [{ key: "mark", label: "MARK" }, { key: "qty", label: "QTY" }],
          rows: [{ mark: "P1", qty: 4 }, { mark: "P2", qty: 6 }],
          footerNotes: ["1. ALL PILES TO BE TESTED PER THE SPECIFICATION AND THE GEOTECHNICAL REPORT.", "2. QUANTITIES ARE FOR BIDDING ONLY."],
        });
      const a = table("v-piles", "Pile Schedule");
      const b = table("v-caps", "Pile Cap Schedule");
      const sh = documents.sheet(ctx, { id: "sh", number: "S-301", name: "SCHEDULES" });
      const vpA = documents.place(ctx, sh, a, { x: units.mm(200), y: units.mm(150) });
      const first = documents.inspectSheetLayout(ctx, sh).items.find((i) => i.id === vpA)!;
      // The second schedule's top edge `gap` mm under the first one's box (negative: up into it).
      documents.place(ctx, sh, b, { x: units.mm(200), y: units.mm(first.box.yMm + first.box.heightMm + gap + first.box.heightMm / 2) });
      ctx.report("out", { layout: documents.inspectSheetLayout(ctx, sh), proof: documents.proofSheet(ctx, sh) });
    });

  it("footer notes running onto the schedule below: an overlap in inspectSheetLayout and a viewport_overlap in proofSheet", async () => {
    const { layout, proof } = await schedules(-4);
    expect(layout.overlaps).toHaveLength(1);
    expect(proof.counts.viewport_overlap).toBe(1);
    expect(proof.findings.find((f) => f.kind === "viewport_overlap")?.message).toMatch(/"Pile Schedule" and "Pile Cap Schedule" on sheet S-301 overlap by/);
  });

  it("placed clear of it: neither reports anything", async () => {
    const { layout, proof } = await schedules(6);
    expect(layout.overlaps).toEqual([]);
    expect(proof.counts.viewport_overlap).toBe(0);
  });
});

describe("title block fields fit through the kit", () => {
  it("a long project name and title wrap and pass; a value too long for any slot is a title_block_overflow", async () => {
    const out = await layoutAndProof((ctx) => {
      const fields = { project_name: "Multi-Modal Transportation Facility (Parking Garage)" };
      const ok = documents.sheet(ctx, { id: "s-ok", number: "S-601", name: "SCHEDULES - FOUNDATIONS, COLUMNS & PRECAST PIECES", fields });
      const bad = documents.sheet(ctx, { id: "s-bad", number: "S-602", name: "DETAILS", fields: { ...fields, client: "Metropolitan Regional Transit Authority, Capital Programs and Facilities Design Division" } });
      ctx.report("out", { layout: documents.inspectSheetLayout(ctx, ok), proof: documents.proofSheet(ctx, ok) });
      ctx.report("bad", documents.proofSheet(ctx, bad));
    });
    expect(out.proof.totalFindings).toBe(0);
    expect(out.bad?.counts.title_block_overflow).toBe(1);
    expect(out.bad?.findings.map((f) => f.kind)).toEqual(["title_block_overflow"]);
  });
});
