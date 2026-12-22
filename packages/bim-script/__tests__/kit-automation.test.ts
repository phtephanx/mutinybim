// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { asRevision, DEFAULT_SETTINGS, planRings, type ModelState } from "@permitzip/bim-kernel";
import { serverProtocol } from "@permitzip/bim-sync";
import {
  applyConsequences, consequenceLines,
  automation, checkScriptOutput, ctxFirstKitCalls, defineScript, evaluateSelfClashesOnModel, kitDeclarations, resolveValues,
  runScript, searchReference, sliceModel, thermal, type RtuReview, type ScriptDefinition, type ScriptOutput,
} from "../src";
import example from "../examples/rtu-controls";
import drawings from "../examples/rtu-drawings";

const unit = { equipmentId: "rtu-1", controllerId: "ddc-1" };
const blank: ModelState = { modelId: "controls-blank", revision: asRevision(0), settings: DEFAULT_SETTINGS, connections: [], elements: {} };

function run(model: ModelState, script: ScriptDefinition = example, values: Record<string, boolean | string | number> = {}) {
  return runScript(script, {
    slice: sliceModel(model, script.manifest.reads, [], serverProtocol().features),
    values: resolveValues(script.manifest, values),
    scriptHash: "kit-automation-test",
  });
}

function report(output: ScriptOutput, label: string) {
  return output.report?.find((r) => r.label === label)?.value;
}

describe("Building automation in the script kit", () => {
  const model = createShowcaseDemoModel("kit-automation-showcase");

  it("publishes the controls helpers through the kit and checks the script context", () => {
    const hits = [...searchReference("automation."), ...searchReference("sequence.")].map((e) => e.name);
    for (const name of ["automation.configure", "automation.drawings", "automation.review", "automation.simulate", "sequence.recordTest"]) {
      expect(hits).toContain(name);
      expect(ctxFirstKitCalls().has(name)).toBe(true);
    }
    for (const alarm of ["OA-TRACK", "RELIEF-TRACK", "EA-TRACK", "EF-FAIL"]) {
      expect(searchReference(alarm).slice(0,5).map(e => e.name)).toContain("automation.simulate");
    }
    const declarations = kitDeclarations();
    expect(declarations).toContain("review(ctx: ScriptContext, spec: RtuReviewSpec): RtuReview");
    expect(declarations).toContain("configure(ctx: ScriptContext, spec: RtuConfigureSpec): void");
    expect(declarations).toContain("drawings(ctx: ScriptContext, spec: RtuDrawingSpec): RtuDrawingSet");
    expect(declarations).toContain("recordTest(ctx: ScriptContext, spec: SequenceTestSpec): string");
  });

  it("reads the saved air states only when the script can check the whole run", async () => {
    const read = (reads: { all: true } | { ids: string[] }) => defineScript({
      kind: "route", reads, parameters: {},
      run(ctx) {
        const unit = ctx.model.find("rtu-1");
        if (!unit) throw new Error("Missing RTU-1");
        const { status, values, parts } = thermal.unitAirStates(ctx, unit);
        ctx.report("RTU-1", { status, cooling: values.some(v => v.mode === "cooling"), mapped: parts.length > 0 });
      },
    });
    const result = await run(model, read({ all: true }));
    expect(report(result, "RTU-1")).toMatchObject({ status: "current", cooling: true, mapped: true });
    await expect(run(model, read({ ids: ["rtu-1"] }))).rejects.toThrow(/thermal.unitAirStates.*complete working model/);
  });

  it("previews five live views with their own cross-references and leaves a repeated set alone", async () => {
    const numbers = ["BA-301", "BA-302", "BA-303", "BA-304", "BA-305"];
    const kinds = ["mechanical.rtu_flow", "mechanical.rtu_modes", "mechanical.rtu_tests", "mechanical.rtu_objects", "mechanical.rtu_energy"];
    const result = await run(model, drawings);
    expect(report(result, "Building Automation drawings")).toMatchObject({
      created: true, sheets: numbers.map(number => ({ number })),
    });
    expect(report(result, "Printed frames")).toMatchObject(numbers.map(number => ({
      number, widthMm: expect.any(Number), heightMm: expect.any(Number),
    })));
    expect(model.elements["sheet-ba301"]).toBeUndefined();
    let checked = model;
    const check = checkScriptOutput(model, result, {
      features: serverProtocol().features,
      onAfterEdits(after) { checked = after; },
    });
    expect(check.ok).toBe(true);
    for (const [index, number] of numbers.entries()) {
      const id = "ba" + (301 + index);
      expect(checked.elements["sheet-" + id]).toMatchObject({
        kind: "sheet", number, viewIds: ["view-" + id], props: { group: "Building Automation" },
      });
      expect(checked.elements["view-" + id]).toMatchObject({
        kind: "view", viewType: "detail", props: { discipline: "mechanical.automation", diagram: {
          kind: kinds[index], hints: { roots: ["rtu-1"], sheetNumbers: numbers, sheetIndex: index + 1, sheetCount: 5 },
        } },
      });
      expect(checked.elements["vp-" + id]).toMatchObject({
        kind: "viewport", sheetId: "sheet-" + id, viewId: "view-" + id, scale: 1, title: "none",
      });
    }
    const repeated = await run(checked, drawings);
    expect(repeated).toMatchObject({ kind: "edits", steps: 0, batches: [] });
    expect(report(repeated, "Building Automation drawings")).toMatchObject({ created: false });
  });

  it("reuses the seeded set, refuses an overlap before editing and requires complete document reads", async () => {
    expect(await run(blank, drawings)).toMatchObject({ steps: 0, report: [{ label: expect.stringMatching(/Showcase/) }] });
    expect(await run(model, drawings, { start: 101 })).toMatchObject({ steps: 0, batches: [] });
    await expect(run(model, drawings, { start: 100 })).rejects.toThrow(/BA-101 conflicts/);
    expect(model.elements["sheet-ba100"]).toBeUndefined();
    await expect(run(model, defineScript({
      kind: "layout", reads: example.manifest.reads, parameters: {},
      run(ctx) { automation.drawings(ctx, { equipmentId: "rtu-1" }); },
    }))).rejects.toThrow(/view, sheet, viewport.*reads\.kinds/);
  });

  it("refuses incomplete airflow reads even when a script calls a pack directly", async () => {
    const kinds = drawings.manifest.reads.kinds?.filter(kind => kind !== "load_point") ?? [];
    for (const read of ["mechanical.rtu_controls", "mechanical.rtu_drawings"]) {
      await expect(run(model, defineScript({
        kind: "layout", reads: { kinds }, parameters: {},
        run(ctx) { ctx.read(read, { equipmentId: unit.equipmentId }); },
      }))).rejects.toThrow(/load_point.*reads\.kinds/);
    }
  });

  it("refuses the drawing set for a unit that lists no DX cooling coil", async () => {
    const part = model.elements["rtu-1"];
    const type = part?.kind === "part" && model.elements[part.typeId];
    if (!type || type.kind !== "part_type") throw new Error("Missing Showcase RTU-1 type.");
    const sections = type.definition.sections?.filter(section => section.role !== "cooling_coil") ?? [];
    const altered: ModelState = { ...model, elements: {
      ...model.elements, [type.id]: { ...type, definition: { ...type.definition, sections } },
    } };
    await expect(run(altered, drawings)).rejects.toThrow(/lists a DX cooling coil/);
  });

  it("returns guidance on a blank model and a read-only controls report on Showcase", async () => {
    expect(await run(blank)).toMatchObject({ kind: "edits", steps: 0, batches: [], report: [{ label: expect.stringMatching(/Showcase/) }] });
    const result = await run(model);
    expect(result).toMatchObject({ kind: "edits", steps: 0, batches: [] });
    expect(report(result, "RTU-1 assignments")).toMatchObject({
      controller: "DDC-1", sensor: "zts-1", space: "sp-104", confirmed: true,
      points: expect.arrayContaining([expect.objectContaining({ tag: "ZCO2", channel: "AI3", mapped: true })]),
    });
    expect(report(result, "Simulated fan proof after the delay")).toBe("mismatch");
    expect(report(result, "RTU-1 supply airflow")).toMatchObject({
      ratedCfm: 2000, connectedCfm: 2000, outdoorCfm: 400, differenceCfm: 0, returnCfm: 1700,
      assumed: expect.any(Array),
      outlets: expect.arrayContaining([expect.objectContaining({ id: "sd-1", spaceId: "sp-104" })]),
    });
  });

  it("previews one assignment and reads the updated controls without changing the source model", async () => {
    const result = await run(model, example, { assignCo2: true });
    expect(result).toMatchObject({
      kind: "edits", steps: 2,
      batches: [{ commands: [
        { type: "mechanical.configure_rtu", ...unit, changes: { channels: { ZCO2: "AI8" } } },
        { type: "record_determination", key: "script.change_note" },
      ] }],
    });
    const points = expect.arrayContaining([
      expect.objectContaining({ id: "seq-rtu-1-space.co2", tag: "ZCO2", channel: "AI8", mapped: true }),
      expect.objectContaining({ tag: "ZT", channel: "AI2", mapped: true }),
    ]);
    expect(report(result, "RTU-1 assignments")).toMatchObject({ points });
    let checked = model;
    const check = checkScriptOutput(model, result, {
      features: serverProtocol().features,
      onAfterEdits(after) { checked = after; },
    });
    expect(check.ok).toBe(true);
    if (result.kind !== "edits") throw new Error("Expected control assignment edits");
    const preview = applyConsequences({
      before: model, after: checked, operations: result.batches.flatMap((batch) => batch.commands.map((cmd) => cmd.type)),
    });
    expect(preview.unmappedOperations).toBeUndefined();
    expect(preview).toMatchObject({ changed: 1, deleted: 0, signoffs: false, exportsFiles: false });
    const lines = consequenceLines(preview);
    expect(lines).toContain("Changes properties: 1 element (mechanical.configure_rtu)");
    expect(lines).toContain('  - mechanical.control_point seq-rtu-1-space.co2: values.mechanical.point_terminal "AI3" → "AI8"');
    expect(report(await run(checked), "RTU-1 assignments")).toMatchObject({ points });
    expect(report(await run(model), "RTU-1 assignments")).toMatchObject({ points: expect.arrayContaining([expect.objectContaining({ tag: "ZCO2", channel: "AI3" })]) });
  });

  it("returns point CSV and distinguishes an unknown fan state, delay and confirmed feedback", async () => {
    const result = await run(model, defineScript({
      kind: "layout", reads: example.manifest.reads, parameters: {},
      run(ctx) {
        const equipmentId = unit.equipmentId;
        for (const feedback of ["unknown", "off", "on"] as const) {
          const review: RtuReview = automation.review(ctx, { equipmentId, proof: { request: true, feedback, delayElapsed: false } });
          ctx.report(feedback, review.proof);
          if (feedback === "on") ctx.report("csv", review.csv);
        }
      },
    }));
    expect(report(result, "unknown")).toBe("inconclusive");
    expect(report(result, "off")).toBe("pending");
    expect(report(result, "on")).toBe("pass");
    expect(report(result, "csv")).toContain('"SF-P","Supply fan proof","BI","BI1"');
  });

  it("reads each point’s access and withdraws the proof when its method is cleared", async () => {
    const result = await run(model, defineScript({
      kind: "layout", reads: example.manifest.reads, parameters: {},
      run(ctx) {
        const spec = { equipmentId: "rtu-1", proof: { request: true, feedback: "on" as const, delayElapsed: true } };
        const before = automation.review(ctx, spec);
        ctx.report("Integration", before.integration);
        ctx.report("Access", before.bacnet.points.map(p => [p.tag, p.object, p.access, p.wired]));
        ctx.note({ publicNote: "Check what depends on the fan proof method." });
        automation.configure(ctx, { ...unit, changes: { fanProof: "unassigned" } });
        const after = automation.review(ctx, spec);
        ctx.report("Proof", after.proof);
        ctx.report("Open", after.issues);
      },
    }));
    expect(report(result, "Integration")).toMatchObject({
      fanProof: "differential-pressure", exhaustId: "ef-1", exhaustMark: "EF-1", exhaustCfm: 300,
      authority: "DDC requests / OEM outputs",
    });
    expect(report(result, "Access")).toEqual(expect.arrayContaining([
      ["SF-C", "BO:1", "Read", true], ["SF-P", "BI:1", "Read", true], ["CSP", "AV:1", "Read/write", false], ["OCC", "BV:1", "Read/write", false],
    ]));
    expect(report(result, "Proof")).toBe("inconclusive");
    expect(report(result, "Open")).toContainEqual(expect.stringMatching(/independent supply fan proof/));
  });

  it("previews a BACnet change and an independent field failure without treating simulation as evidence", async () => {
    const edit = await run(model, example, { remap: true });
    expect(report(edit, "Proposed BACnet objects")).toMatchObject({
      device: 1001, points: expect.arrayContaining([["ZCO2", "analog-input", 103, "AI3", true]]),
    });
    expect(report(edit, "Offline controls test")).toMatchObject({
      test: { id: "fan-failure", passed: true }, events: expect.arrayContaining([expect.objectContaining({ id: "FAN-START", state: "active" })]),
    });
    expect(report(edit, "Field checklist")).toContainEqual(["fan_failure", "pending"]);
    const failed = await run(model, example, { field: "fail", witness: "QA fixture", date: "2026-12-19", observation: "Synthetic proof fault." });
    expect(report(failed, "Field checklist")).toContainEqual(["fan_failure", "fail"]);
    expect(checkScriptOutput(model, failed, { features: serverProtocol().features }).ok).toBe(true);
    await expect(run(model, example, { field: "pass", remap: true })).rejects.toThrow(/separately/);
  });

  it("RTU-81 and EF-81 need aligned openings through both the deck and the roofing", () => {
    const ids = Object.keys(model.elements).filter((id) => id.startsWith("ba201-"));
    const check = (m: ModelState) => evaluateSelfClashesOnModel(m, ids, { toleranceIn: 0 });
    expect(check(model)).toMatchObject({ evaluated: true, total: 0 });
    const roofing = model.elements["roof-dh-flat"];
    if (!roofing) throw new Error("Missing the data hall roofing.");
    const rings = planRings(roofing);
    expect(rings?.holes).toHaveLength(3);
    // Without the separate roof cuts both ducts still intersect that layer.
    const uncut = { ...roofing, holes: [] };
    const roof = check({ ...model, elements: { ...model.elements, [roofing.id]: uncut } });
    expect(roof).toMatchObject({ evaluated: true, total: 2 });
    expect(roof.warnings.map(w => [...w.elements].sort())).toEqual(expect.arrayContaining([
      ["ba201-exhaust-s1", "roof-dh-flat"],
      ["ba201-main-s1", "roof-dh-flat"],
    ]));
    const elements = { ...model.elements };
    delete elements["roof-dh-flat"];
    expect(check({ ...model, elements })).toMatchObject({ evaluated: true, total: 0 });
    // EF-81 draws its 300 CFM from one grille in the room, through the duct between them.
    expect(model.elements["ba201-eg-1"]).toMatchObject({ values: { airflow: 300 }, links: { neck: { elementId: "ba201-exhaust-s1" } } });
    expect(model.elements["ba201-ef"]).toMatchObject({ links: { inlet: { elementId: "ba201-exhaust-s1" } } });
    // Move just the deck openings 100 mm and both ducts clip the deck.
    const deck = model.elements["deck-dh-roof"];
    if (deck?.kind !== "slab" || deck.placement?.kind !== "area") throw new Error("Missing the data hall roof deck.");
    expect(rings?.holes).toEqual(deck.placement.holes);
    const holes = (deck.placement.holes ?? []).map((hole) => hole.map((v) => ({ ...v, y: v.y + 100 })));
    const movedRoof = { ...roofing, holes };
    const shifted = { ...model, elements: { ...model.elements, [roofing.id]: movedRoof } };
    expect(check(shifted).warnings.map(w => [...w.elements].sort())).toEqual(roof.warnings.map(w => [...w.elements].sort()));
    const moved = { ...model, elements: { ...model.elements, [deck.id]: { ...deck, placement: { ...deck.placement, holes } } } };
    expect(check(moved).warnings.map((w) => w.elements.find((id) => id !== "deck-dh-roof")).sort()).toEqual(["ba201-exhaust-s1", "ba201-main-s1"]);
  });

  it("refuses a missing assignment slice and surfaces the pack's duplicate-channel diagnostic", async () => {
    const configure = (kinds: string[]) => defineScript({
      kind: "layout", reads: { kinds }, parameters: {},
      run(ctx) { automation.configure(ctx, { ...unit, changes: { channels: { ZCO2: "AI2" } } }); },
    });
    await expect(run(model, configure(["part"]))).rejects.toThrow(/mechanical\.rtu_controls.*reads\.kinds/);
    await expect(run(model, configure(example.manifest.reads.kinds ?? []))).rejects.toThrow(/AI2.*already assigned/);
  });
});
