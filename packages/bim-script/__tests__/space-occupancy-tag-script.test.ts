/**
 * @jest-environment node
 *
 * Verifies the unified scripting API (`@permitzip/bim-script`) and agent read surface
 * (`queryElements`) for space occupancy, pinned space uses, starter tag style presets
 * (including `general.space_occupancy`), tag field catalog, and tag style CRUD.
 */
import {
  DEFAULT_SETTINGS,
  executeCommand,
  organizationOf,
  tagLines,
  validateModel,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type Revision,
} from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { PROTOCOL_FEATURES, queryElements } from "@permitzip/bim-sync";
import {
  KIT_ENTRIES,
  building,
  checkScriptOutput,
  defineScript,
  documents,
  kitDeclarations,
  runScript,
  sliceModel,
  units,
} from "../src";
import { typeCheck } from "./support/type-check";

const ALL_FEATURES: readonly string[] = Object.values(PROTOCOL_FEATURES);

function emptyModel(modelId: string): ModelState {
  return { modelId, revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
}

function applyAll(model: ModelState, commands: readonly Command[]): ModelState {
  let state = model;
  withUpgradePolicy(
    (f) => ALL_FEATURES.includes(f),
    () => {
      for (const command of commands) {
        const res = executeCommand(state, command);
        if (!res.ok) throw new Error(`${command.type}: ${res.error.message}`);
        state = { ...res.model, revision: (state.revision + 1) as Revision };
      }
    },
  );
  return state;
}

const typeCheckAgainstKit = (code: string) => typeCheck(new Map([["/kit/bim-script.d.ts", kitDeclarations()], ["/script.ts", code]]));

describe("space occupancy and starter tag presets through @permitzip/bim-script", () => {
  beforeAll(() => {
    installFirstPartyAddOns();
  });

  it("discovers presets and fields, creates general.space_occupancy, pins space uses, and edits occupants", async () => {
    let base = emptyModel("occ-script");
    base = applyAll(base, [
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      { type: "create_view", viewId: "v-plan", name: "Level 1 Plan", viewType: "floor_plan", props: { level: "Level 1", scale: 48 } },
    ]);

    let ids: Record<string, string | number> = {};
    const script = defineScript({
      kind: "layout",
      reads: { levels: true, kinds: ["view", "organization", "space"] },
      parameters: {},
      run(ctx) {
        const presets = documents.tagStylePresets(ctx);
        const occPreset = presets.find((p) => p.id === "general.space_occupancy");
        if (!occPreset) throw new Error("Expected general.space_occupancy preset");

        const fields = documents.tagFields(ctx);
        if (!fields.common.some((f) => f.name === "occupants")) {
          throw new Error("Expected occupants in documents.tagFields().common");
        }

        const uses = building.spaceUses(ctx);
        if (!uses.some((u) => u.id === "conference_meeting")) {
          throw new Error("Expected conference_meeting in building.spaceUses()");
        }

        const styleId = documents.tagStyle(ctx, {
          preset: "general.space_occupancy",
          defaultFor: ["space"],
          mask: true,
        });
        const tempStyleId = documents.tagStyle(ctx, {
          preset: "general.space_occupancy",
          name: "Temp copy",
        });
        documents.deleteTagStyle(ctx, tempStyleId);

        const rect = (x0: number, y0: number, w: number, h: number) => [
          { x: units.ft(x0), y: units.ft(y0) },
          { x: units.ft(x0 + w), y: units.ft(y0) },
          { x: units.ft(x0 + w), y: units.ft(y0 + h) },
          { x: units.ft(x0), y: units.ft(y0 + h) },
        ];

        const confId = building.space(ctx, {
          level: "L1",
          number: "101",
          name: "Conference",
          use: "conference_meeting",
          outline: rect(0, 0, 20, 15), // 300 ft² × 50/1000 = 15 occ
        });
        const studioId = building.space(ctx, {
          level: "L1",
          number: "102",
          name: "Studio",
          use: "office_space",
          occupants: 14,
          outline: rect(20, 0, 20, 15),
        });
        const zeroId = building.space(ctx, {
          level: "L1",
          number: "103",
          name: "Closet",
          use: "storage",
          occupants: 0,
          outline: rect(40, 0, 10, 15),
        });

        // Edit studio occupants via building.editSpace, then clear back to use default on a fourth space
        building.editSpace(ctx, studioId, { occupants: 16 });
        const officeId = building.space(ctx, {
          level: "L1",
          number: "104",
          name: "Open Office",
          use: "office_space",
          occupants: 99,
          outline: rect(50, 0, 20, 20), // 400 ft² × 5/1000 = 2 occ
        });
        building.editSpace(ctx, officeId, { occupants: null });

        const tConf = documents.tag(ctx, { view: "v-plan", element: confId, at: { x: units.ft(10), y: units.ft(7) }, styleId, leader: false });
        const tStudio = documents.tag(ctx, { view: "v-plan", element: studioId, at: { x: units.ft(30), y: units.ft(7) }, styleId, leader: false });
        const tZero = documents.tag(ctx, { view: "v-plan", element: zeroId, at: { x: units.ft(45), y: units.ft(7) }, styleId, leader: false });
        const tOffice = documents.tag(ctx, { view: "v-plan", element: officeId, at: { x: units.ft(60), y: units.ft(10) }, styleId, leader: false });

        ids = { styleId, confId, studioId, zeroId, officeId, tConf, tStudio, tZero, tOffice, stylesCount: documents.tagStyles(ctx).length };
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(base, script.manifest.reads, [], ALL_FEATURES),
      values: {},
      scriptHash: "sha256:space-occ",
    });
    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;

    const checked = checkScriptOutput(base, out, { features: ALL_FEATURES, pictures: false });
    expect(checked.ok).toBe(true);

    const next = applyAll(base, out.batches.flatMap((b) => b.commands));
    expect(validateModel(next)).toEqual([]);

    const tagText = (id: string) => {
      const item = next.elements[id];
      if (!item || item.kind !== "drawing_item" || !item.tag) throw new Error(`Missing tag ${id}`);
      return tagLines(next, item.tag);
    };

    expect(tagText(String(ids.tConf))).toEqual(["Conference", "101", "15"]);
    expect(tagText(String(ids.tStudio))).toEqual(["Studio", "102", "16"]);
    expect(tagText(String(ids.tZero))).toEqual(["Closet", "103", "0"]);
    expect(tagText(String(ids.tOffice))).toEqual(["Open Office", "104", "2"]);
    const customStyles = organizationOf(next).tagStyles.filter((t) => !t.builtIn);
    expect(customStyles).toHaveLength(1);
    expect(customStyles[0]?.id).toBe(ids.styleId);
    expect(ids.stylesCount).toBe(organizationOf(next).tagStyles.length);

    // queryElements exposes rich space occupancy and tag style facts to agents
    const spaceRead = queryElements(next, { kinds: ["space"] });
    const confRow = spaceRead.rows.find((i) => i.id === ids.confId);
    expect(confRow?.facts).toMatchObject({
      number: "101",
      name: "Conference",
      occupants: 15,
      occupants_from: "use default",
      use_id: "conference_meeting",
    });
    const studioRow = spaceRead.rows.find((i) => i.id === ids.studioId);
    expect(studioRow?.facts).toMatchObject({
      occupants: 16,
      occupants_from: "typed",
    });

    const orgRead = queryElements(next, { kinds: ["organization"] });
    const styleRow = orgRead.rows.find((i) => i.id === ids.styleId);
    expect(styleRow?.facts).toMatchObject({
      entry_type: "tag_style",
      name: "Space name, number and occupancy",
      lines: "{name} / {number} / {occupants}",
      box: "rounded",
      applies_to: "space",
      default_for: "space",
    });
  });

  it("refuses unknown preset ids and unknown space-use ids with available options", async () => {
    const base = applyAll(emptyModel("occ-errors"), [
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    ]);
    const slice = sliceModel(base, { levels: true }, [], ALL_FEATURES);

    const badPreset = defineScript({
      kind: "layout",
      reads: { levels: true },
      parameters: {},
      run(ctx) {
        documents.tagStyle(ctx, { preset: "general.does_not_exist" });
      },
    });
    await expect(runScript(badPreset, { slice, values: {}, scriptHash: "sha256:bad-preset" })).rejects.toThrow(/general\.space_occupancy/);

    const badUse = defineScript({
      kind: "layout",
      reads: { levels: true },
      parameters: {},
      run(ctx) {
        building.space(ctx, { level: "L1", number: "101", name: "Bad", use: "not_a_real_use" });
      },
    });
    await expect(runScript(badUse, { slice, values: {}, scriptHash: "sha256:bad-use" })).rejects.toThrow(/office_space/);
  });

  it("type-checks new space-occupancy and tag-style entries cleanly against kitDeclarations()", () => {
    for (const name of [
      "building.spaceUses",
      "building.space",
      "building.editSpace",
      "documents.tagStylePresets",
      "documents.tagFields",
      "documents.tagStyles",
      "documents.tagStyle",
      "documents.deleteTagStyle",
    ]) {
      const entry = KIT_ENTRIES.find((e) => e.name === name);
      expect(entry).toBeDefined();
      expect(typeCheckAgainstKit(entry!.example)).toEqual([]);
    }
  });
});
