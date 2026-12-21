/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { defineScript, RUNNER_CONTRACT, runScript, type ScriptRunRequest } from "@permitzip/bim-script";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { createBimToolServer, LOCAL_SCHEMAS } from "../src";
import { createLocalHost, startInMemoryModelServer } from "../src/local";

installFirstPartyAddOns();

// The terrain is 100 mm above the wall base. Both civil records live outside the wall's storey.
const landXml = `<LandXML version="1.2"><Units><Metric linearUnit="millimeter"/></Units>
  <Surfaces><Surface name="Existing"><Definition surfType="TIN">
    <Pnts><P id="1">0 0 100</P><P id="2">0 6000 100</P><P id="3">1000 6000 100</P><P id="4">1000 0 100</P></Pnts>
    <Faces><F>1 2 3</F><F>1 3 4</F></Faces>
  </Definition></Surface></Surfaces></LandXML>`;

function site(withGrade: boolean, withRoof = false) {
  const fixture = twoLevels("scoped-terrain-junctions");
  fixture.ok({ type: "civil.import_landxml_surfaces", landXml, levelId: "L2" });
  if (withRoof) {
    fixture.ok({ type: "create_level", levelId: "L3", name: "Roof", elevationMm: 7000 });
    fixture.ok({ type: "create_element", kind: "architecture.roof", elementId: "roof", levelId: "L3",
      placement: { kind: "area", outline: [{ x: -500, y: -500 }, { x: 6500, y: -500 }, { x: 6500, y: 500 }, { x: -500, y: 500 }] } });
  }
  fixture.ok({ type: "create_element", kind: "wall", elementId: "wall", levelId: "L1",
    ...(withRoof && { topSurface: { to: "roof", elementId: "roof" } }),
    placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } }, size: { thicknessMm: 200, ...(!withRoof && { heightMm: 3000 }) } });
  fixture.ok({ type: "create_element_type", typeId: "window-type", name: "Window", forKinds: ["opening"], values: { "opening.sill_mm": 900 } });
  fixture.ok({ type: "create_hosted", kind: "opening", openingType: "window", elementId: "window", typeId: "window-type",
    hostId: "wall", s: 3100, side: 1, size: { widthMm: 900, heightMm: 1200 } });
  if (withGrade) {
    fixture.ok({ type: "civil.create_feature_line", id: "grade", levelId: "L2", role: "breakline", name: "Finish grade",
      vertices: [{ xMm: 0, yMm: 100, elevationMm: 250 }, { xMm: 6000, yMm: 100, elevationMm: 250 }] });
  }
  fixture.ok({ type: "civil.create_terrain_wall_contact", id: "contact", wallId: "wall", wallSide: "left", terrainId: "gs-existing",
    from: { xMm: 0, yMm: 0 }, to: { xMm: 6000, yMm: 0 }, ...(withGrade ? { gradeLineId: "grade" } : {}) });
  return fixture.head;
}

const wallEdit = { type: "set_element_thickness", elementIds: ["wall"], thicknessMm: 204 } as const;
const sillEdit = { type: "set_element_values", elementIds: ["window-type"], values: { "opening.sill_mm": 0 } } as const;
const levelEdit = { type: "update_level", levelId: "L1", elevationMm: 300 } as const;

async function preview(edit: typeof wallEdit | typeof sillEdit | typeof levelEdit, options: { grade?: boolean; offAreaWindow?: boolean; withRoof?: boolean } = {}) {
  const model = site(!!options.grade, options.withRoof);
  const models = startInMemoryModelServer();
  const window = model.elements.window!;
  const elements = options.offAreaWindow ? {
    ...model.elements, window: { ...window, partition: { ...window.partition!, level: "Level 2" } },
  } : model.elements;
  await models.seed({ ...model, elements });
  const reads = { levels: true, kinds: ["wall", "element_type"] };
  const source = `import { defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: ${JSON.stringify(reads)}, parameters: {},
  run(ctx) { ctx.edit(${JSON.stringify(edit)}); } });`;
  const script = defineScript({ kind: "layout", reads, parameters: {}, run(ctx) { ctx.edit(edit); } });
  const run = async (request: ScriptRunRequest) => ({ ok: true as const, output: await runScript(script, request), ms: 1, bytes: 100 });
  const host = createLocalHost({ server: models, repoRoot: process.cwd(), runner: { id: "terrain", limits: RUNNER_CONTRACT, run } });
  const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS });
  const client = new Client({ name: "scoped-terrain", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  async function report(scope: "all" | "touched", level?: string, checkLevel?: string) {
    const { content } = await client.callTool({ name: "bim_run_script", arguments: {
      project_id: "local", model_id: model.modelId, level, script: { source },
      clashes: { scope, types: ["junctions"], detail: "full", level: checkLevel },
    } });
    const response = JSON.parse((content as { text: string }[])[0]!.text) as { status: string; clashes: Record<string, unknown> };
    expect(response.status).toBe("previewed");
    return response.clashes;
  }
  try {
    const full = await report("touched");
    expect(await report("touched", "Level 1")).toEqual(full);
    const whole = await report("all");
    expect(whole).not.toHaveProperty("warning");
    expect(await report("all", "Level 1")).toEqual({
      ...whole, warning: expect.stringContaining("limited to a level or zone"),
    });
    if (options.withRoof) {
      expect(await report("touched", "Level 2", "Level 1")).toEqual(full);
      const level = await report("all", undefined, "Level 1");
      expect(level.warning).toEqual(expect.stringContaining("limited to a level or zone"));
      expect(await report("all", "Level 2", "Level 1")).toEqual(level);
    }
    return full;
  } finally {
    await client.close();
    host.dispose();
    await models.close();
  }
}

it("keeps a valid contact quiet when the named terrain is on another storey", async () => {
  expect(await preview(wallEdit)).toMatchObject({ total: 0 });
});

it("measures the off-storey design line against the off-storey terrain", async () => {
  expect(await preview(wallEdit, { grade: true })).toMatchObject({ total: 1, findings: [{
    rule: "civil.terrain_wall_grade", subject: "grade-low/0", elementIds: ["contact", "grade", "gs-existing", "wall"],
  }] });
});

it.each([false, true])("reports a changed type's sill even for an off-area opening (%s)", async (offAreaWindow) => {
  expect(await preview(sillEdit, { offAreaWindow })).toMatchObject({ total: 1, findings: [{ rule: "civil.terrain_wall_contact", subject: "opening/window/2650" }] });
});

it("reports the wall above the terrain when only its level moves", async () => {
  expect(await preview(levelEdit)).toMatchObject({ total: 1, findings: [{ rule: "civil.terrain_wall_contact", subject: "below-wall/0" }] });
});

it("follows a contact's wall to its roof on a third storey when checking another level", async () => {
  expect(await preview(sillEdit, { withRoof: true })).toMatchObject({ total: 1, findings: [{ rule: "civil.terrain_wall_contact" }] });
});
