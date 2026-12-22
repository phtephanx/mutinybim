/**
 * @jest-environment node
 *
 * Wave 7 (#1063): Graphic title blocks in @permitzip/bim-script.
 * Verifies `documents.titleBlockDefinition(spec)` (typed Measure & mm inputs),
 * `documents.sheet({ titleBlockRow })`, `documents.setSheet({ titleBlockRow })`,
 * null reset to built-in, and dynamic `titleBlockDrawingArea`-based bounds in
 * `documents.inspectSheetLayout` (replacing the hardcoded 100 mm strip).
 */
import {
  DEFAULT_SETTINGS,
  buildSheetSceneFor,
  planCommit,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type Revision,
  type TitleBlockRow,
} from "@permitzip/bim-kernel";
import { defineScript, documents, runScript, sliceModel, units, type SheetLayoutInspection } from "../src";

const peerReads = () => true;
let seq = 0;

function emptyModel(): ModelState {
  return {
    modelId: "wave7-tb-script-1063",
    revision: 0 as Revision,
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

function commit(model: ModelState, command: Command): ModelState {
  const res = withUpgradePolicy(peerReads, () =>
    planCommit(
      model,
      [],
      {
        idempotencyKey: `tb1063-${++seq}`,
        baseRevision: model.revision,
        actor: { id: "tester", name: "Tester", kind: "human" },
        command,
      },
      () => "2026-12-14T00:00:00.000Z",
    ),
  );
  if (!res.ok) throw new Error(`${command.type}: ${res.error.code} — ${res.error.message}`);
  return res.model;
}

describe("wave7-title-block-script-1063", () => {
  it("gives equal graphic definitions the same identity and rejects competing changes on the same paper", async () => {
    let model = emptyModel();
    const graphic = (text: string) => documents.titleBlockDefinition({
      paperName: "ARCH D",
      orientation: "bottom",
      stripHeight: units.mm(52),
      slots: [{ kind: "graphic", texts: [{ text, x: 8, y: 20, capMm: 4 }] }],
    });
    const script = defineScript({
      kind: "layout",
      reads: { kinds: ["sheet"] },
      parameters: {},
      run(ctx) {
        documents.sheet(ctx, { id: "first", number: "G-201", name: "First", titleBlockRow: graphic("Draft") });
        const copy = documents.sheet(ctx, { id: "copy", number: "G-202", name: "Copy" });
        documents.setSheet(ctx, copy, { titleBlockRow: graphic("Draft") });
        documents.sheet(ctx, { id: "other", number: "G-203", name: "Other", titleBlockRow: graphic("Approved") });
        documents.sheet(ctx, { id: "target", number: "G-204", name: "Target" });
      },
    });
    const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], []), values: {}, scriptHash: "sha256:tb1063-id" });
    if (out.kind !== "edits") throw new Error("expected edits");
    for (const batch of out.batches) model = commit(model, batch);
    const row = (id: string): TitleBlockRow => {
      const sheet = model.elements[id];
      if (sheet?.kind !== "sheet" || !sheet.props?.titleBlockRow) throw new Error(`Missing title block on ${id}`);
      return sheet.props.titleBlockRow;
    };
    expect(row("copy")).toEqual(row("first"));
    const request = (id: string) => ({
      idempotencyKey: `tb1063-write-${id}`,
      baseRevision: model.revision,
      actor: { id, name: id, kind: "human" as const },
      command: { type: "set_sheet_properties" as const, sheetId: "target", titleBlockRow: row(id) },
    });
    const first = withUpgradePolicy(peerReads, () => planCommit(model, [], request("first")));
    if (!first.ok) throw new Error(first.error.message);
    const second = (id: string) => withUpgradePolicy(peerReads, () => planCommit(first.model, [first.changeset], request(id)));
    expect(second("copy").ok).toBe(true);
    expect(second("other")).toMatchObject({ ok: false, conflict: { reason: "competing_authored_value" } });
    expect(row("other").id).not.toBe(row("first").id);
  });

  it("documents.titleBlockDefinition normalizes typed Measure and mm inputs for graphic right-edge and bottom-edge definitions", () => {
    const rightDef = documents.titleBlockDefinition({
      borderStyles: { left: "dashed", right: "hidden" },
      paperName: "ARCH D",
      paper: { width: units.in(36), height: units.in(24) },
      margins: { top: units.in(0.5), right: units.in(0.5), bottom: units.in(0.5), left: units.in(1.5) },
      orientation: "right",
      stripWidth: units.mm(180),
      slots: [
        {
          kind: "graphic",
          height: units.mm(80),
          label: "Header",
          rects: [{ x: units.mm(0), y: units.mm(0), width: units.mm(180), height: units.mm(20), fill: "#F4F7E1", stroke: "#1C1E1B", weightMm: 0.3 }],
          lines: [{ x1: units.mm(4), y1: units.mm(24), x2: units.mm(176), y2: units.mm(24), dashed: true }],
          polygons: [{ points: [{ x: 6, y: 4 }, { x: 16, y: 4 }, { x: 11, y: 14 }], fill: "#9DB01C" }],
          texts: [
            { field: "project_name", x: units.mm(22), y: units.mm(14), capMm: 4.5, font: "displayBold", maxWidth: units.mm(150) },
            { template: "SHEET {sheet_number} - {sheet_title}", x: units.mm(6), y: units.mm(42), capMm: 3.5 },
          ],
        },
        { kind: "revisions" },
      ],
    });

    expect(rightDef.schema).toBe(1);
    expect(rightDef.borderStyles).toEqual({ left: "dashed", right: "hidden" });
    expect(rightDef.orientation).toBe("right");
    expect(rightDef.paperMm.x).toBeCloseTo(914.4, 3);
    expect(rightDef.paperMm.y).toBeCloseTo(609.6, 3);
    expect(rightDef.stripWidthMm).toBe(180);
    expect(rightDef.slots[0]?.kind).toBe("graphic");

    const bottomDef = documents.titleBlockDefinition({
      paperName: "ARCH D",
      paper: { width: units.in(36), height: units.in(24) },
      orientation: "bottom",
      stripHeight: units.mm(80),
      slots: [
        {
          kind: "graphic",
          width: units.mm(220),
          texts: [{ field: "firm_name", x: 8, y: 20, capMm: 4 }],
        },
        {
          kind: "graphic",
          texts: [{ field: "sheet_number", x: 40, y: 44, capMm: 12 }],
        },
      ],
    });

    expect(bottomDef.orientation).toBe("bottom");
    expect(bottomDef.stripHeightMm).toBe(80);
    expect(bottomDef.slots).toHaveLength(2);
  });

  it("documents.sheet and documents.setSheet attach, swap, and clear graphic TitleBlockDefinition and TitleBlockRow values", async () => {
    let model = emptyModel();
    const rightGraphic = documents.titleBlockDefinition({
      paperName: "ARCH D",
      orientation: "right",
      stripWidth: units.mm(120),
      slots: [
        {
          kind: "graphic",
          heightMm: 90,
          texts: [
            { field: "sheet_number", x: 60, y: 40, capMm: 10, anchor: "middle", font: "displayBold" },
            { template: "BY {drawn_by} / {date}", x: 8, y: 70, capMm: 2.5 },
          ],
        },
        { kind: "revisions" },
      ],
    });

    const explicitRow: TitleBlockRow = {
      id: "studio:tb:bottom-custom",
      revision: 2,
      name: "Studio Bottom Bar",
      definition: documents.titleBlockDefinition({
        paperName: "ARCH D",
        orientation: "bottom",
        stripHeight: units.mm(64),
        slots: [
          {
            kind: "graphic",
            texts: [{ template: "BOTTOM {sheet_number}: {sheet_title}", x: 10, y: 36, capMm: 5 }],
          },
        ],
      }),
    };

    const script = defineScript({
      kind: "layout",
      reads: { kinds: ["sheet"] },
      parameters: {},
      run(ctx) {
        const s1 = documents.sheet(ctx, {
          id: "s-right",
          number: "G-101",
          name: "First Floor",
          titleBlockRow: rightGraphic,
          fields: { drawn_by: "KL", date: "2026-12-14" },
        });
        const s2 = documents.sheet(ctx, {
          id: "s-swap",
          number: "G-102",
          name: "Second Floor",
          titleBlockRow: rightGraphic,
        });
        documents.setSheet(ctx, s2, { titleBlockRow: explicitRow });
        const s3 = documents.sheet(ctx, {
          id: "s-reset",
          number: "G-103",
          name: "Reset Sheet",
          titleBlockRow: rightGraphic,
        });
        documents.setSheet(ctx, s3, { titleBlockRow: null });
        ctx.report("ids", { s1, s2, s3 });
      },
    });

    const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], []), values: {}, scriptHash: "sha256:tb1063-a" });
    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") throw new Error("expected edits");
    for (const batch of out.batches) model = commit(model, batch);

    const s1 = model.elements["s-right"];
    expect(s1?.kind).toBe("sheet");
    if (s1?.kind === "sheet") {
      expect(s1.props?.titleBlockRow?.definition.stripWidthMm).toBe(120);
      const scene = buildSheetSceneFor(model, s1.id, { projectName: "Civic Hall" });
      const texts = scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
      expect(texts).toEqual(expect.arrayContaining(["G-101", "BY KL / 12/14/2026"]));
    }

    const s2 = model.elements["s-swap"];
    expect(s2?.kind).toBe("sheet");
    if (s2?.kind === "sheet") {
      expect(s2.props?.titleBlockRow).toEqual(explicitRow);
      expect(s2.props?.titleBlockRow?.definition.orientation).toBe("bottom");
      const scene = buildSheetSceneFor(model, s2.id, { projectName: "Civic Hall" });
      const texts = scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
      expect(texts).toContain("BOTTOM G-102: SECOND FLOOR");
    }

    const s3 = model.elements["s-reset"];
    expect(s3?.kind).toBe("sheet");
    if (s3?.kind === "sheet") {
      expect(s3.props?.titleBlockRow).toBeUndefined();
    }
  });

  it("documents.inspectSheetLayout derives dynamic drawingArea bounds for wide right-edge and bottom-edge title blocks (no hardcoded 100 mm)", async () => {
    const model = emptyModel();

    const wideRightDef = documents.titleBlockDefinition({
      paperName: "ARCH D",
      paper: { width: units.in(36), height: units.in(24) },
      margins: { top: units.mm(12.7), right: units.mm(12.7), bottom: units.mm(12.7), left: units.mm(38.1) },
      orientation: "right",
      stripWidth: units.mm(180),
      slots: [{ kind: "graphic", texts: [{ field: "sheet_number", x: 10, y: 20, capMm: 8 }] }],
    });

    const bottomDef = documents.titleBlockDefinition({
      paperName: "ARCH D",
      paper: { width: units.in(36), height: units.in(24) },
      margins: { top: units.mm(12.7), right: units.mm(12.7), bottom: units.mm(12.7), left: units.mm(38.1) },
      orientation: "bottom",
      stripHeight: units.mm(80),
      slots: [{ kind: "graphic", texts: [{ field: "sheet_number", x: 10, y: 30, capMm: 8 }] }],
    });

    const script = defineScript({
      kind: "layout",
      reads: { levels: true, kinds: ["level", "view", "sheet", "viewport", "drawing_item"] },
      parameters: {},
      run(ctx) {
        const crop = { from: { x: units.mm(0), y: units.mm(0) }, to: { x: units.mm(4800), y: units.mm(2400) } };
        const vRight = documents.planView(ctx, { id: "v-right", level: "L1", name: "Box Plan Right", scale: 48, crop });
        const vBottomOk = documents.planView(ctx, { id: "v-bottom-ok", level: "L1", name: "Box Plan Bottom OK", scale: 48, crop });
        const vBottomHit = documents.planView(ctx, { id: "v-bottom-hit", level: "L1", name: "Box Plan Bottom Hit", scale: 48, crop });
        // 4800/48 = 100 mm wide × 2400/48 = 50 mm tall on paper.
        const shRight = documents.sheet(ctx, { id: "sh-wide-right", number: "G-301", name: "Wide Right", titleBlockRow: wideRightDef });
        // Center x=760 => right edge 810 mm (inside old 814.4 hardcoded check, but encroaches on 180 mm right strip at 721.7 mm).
        documents.place(ctx, shRight, vRight, { x: units.mm(760), y: units.mm(200) }, 48);
        const rightReport = documents.inspectSheetLayout(ctx, shRight);

        const shBottom = documents.sheet(ctx, { id: "sh-bottom", number: "G-302", name: "Bottom Bar", titleBlockRow: bottomDef });
        // Center x=820, y=120 => x=770..870 (past old 814.4 hardcoded check, but cleanly inside bottom-edge drawingArea max.x = 901.7 mm).
        const vpOk = documents.place(ctx, shBottom, vBottomOk, { x: units.mm(820), y: units.mm(120) }, 48);
        // Center x=300, y=510 => bottom=535 mm (encroaches on 80 mm bottom strip whose top is 516.9 mm).
        const vpBottomHit = documents.place(ctx, shBottom, vBottomHit, { x: units.mm(300), y: units.mm(510) }, 48);
        const bottomReport = documents.inspectSheetLayout(ctx, shBottom);

        ctx.report("layout", { rightReport, bottomReport, vpOk, vpBottomHit });
      },
    });

    // Seed level L1 so planView resolves cleanly.
    const withLevel: ModelState = {
      ...model,
      elements: {
        L1: {
          id: "L1" as ModelState["elements"][string]["id"],
          version: 1,
          authoredRev: {},
          kind: "level",
          name: "L1",
          elevationMm: 0,
        } as ModelState["elements"][string],
      },
    };

    const out = await runScript(script, { slice: sliceModel(withLevel, script.manifest.reads, [], []), values: {}, scriptHash: "sha256:tb1063-b" });
    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") throw new Error("expected edits");
    const entry = out.report?.find((r) => r.label === "layout");
    expect(entry).toBeDefined();
    const payload = entry!.value as {
      rightReport: SheetLayoutInspection;
      bottomReport: SheetLayoutInspection;
      vpOk: string;
      vpBottomHit: string;
    };

    // The drawing area every check uses (the edit-time warning, Print Proof, this): inside the border and the strip, less 6 mm each side.
    // Wide right-edge: drawingArea.widthMm = 914.4 - 38.1 - 12.7 - 180 - 12 = 671.6 mm; viewport at right=810 encroaches.
    expect(payload.rightReport.drawingArea.xMm).toBeCloseTo(44.1, 2);
    expect(payload.rightReport.drawingArea.widthMm).toBeCloseTo(671.6, 2);
    expect(payload.rightReport.outOfBounds).toHaveLength(1);
    expect(payload.rightReport.outOfBounds[0]!.reason).toMatch(/encroaches on title block/i);

    // Bottom-edge: drawingArea spans x=44.1..895.7 (width 851.6), y=18.7..510.9 (height 492.2).
    expect(payload.bottomReport.drawingArea.widthMm).toBeCloseTo(851.6, 2);
    expect(payload.bottomReport.drawingArea.heightMm).toBeCloseTo(492.2, 2);
    // vpOk (x=770..870) is NOT out of bounds; vpBottomHit (bottom=535 > 510.9) IS out of bounds.
    expect(payload.bottomReport.outOfBounds.map((o) => o.id)).toEqual([payload.vpBottomHit]);
    expect(payload.bottomReport.outOfBounds[0]!.reason).toMatch(/bottom edge .* encroaches on title block/i);
  });
});
