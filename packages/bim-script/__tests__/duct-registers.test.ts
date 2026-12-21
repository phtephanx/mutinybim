/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { builtinPartType, resolveFitting, runFacePlacement, resolveConnectors, DEFAULT_SETTINGS, executeCommand, partConnector, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { extractExportScene } from "@permitzip/bim-kernel/formats";
import { runScript, sliceModel } from "@permitzip/bim-script";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import fixture from "../examples/duct-registers";

installFirstPartyAddOns();

function edit(m: ModelState, cmd: Command): ModelState {
  const result = withUpgradePolicy(() => true, () => executeCommand(m, cmd));
  if (!result.ok) throw new Error(cmd.type + ": " + result.error.message);
  return result.model;
}

async function built() {
  let m: ModelState = { modelId: "registers", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const output = await runScript(fixture, {
    slice: sliceModel(m, fixture.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:register-test",
  });
  if (output.kind !== "edits") throw new Error("Expected edits");
  for (const batch of output.batches) for (const cmd of batch.commands) m = edit(m, cmd);
  return m;
}

function at(m: ModelState, mark: string) {
  const part = Object.values(m.elements).find(el => el.kind === "part" && el.mark === mark);
  if (part?.kind !== "part" || !part.links?.neck) throw new Error("Missing mounted terminal " + mark);
  const type = m.elements[part.typeId];
  const tap = m.elements[part.links.neck.elementId];
  if (type?.kind !== "part_type" || tap?.kind !== "run_fitting" || !tap.host) throw new Error("Missing connection");
  const host = m.elements[tap.host.segmentId];
  if (host?.kind !== "run_segment") throw new Error("Missing host");
  const port = partConnector(part, type, "neck")!;
  const system = m.elements[host.systemId];
  if (system?.kind !== "mep_system") throw new Error("Missing air system");
  expect(resolveFitting(system, tap)).toBeNull();
  expect(tap.ports[0]?.position).toEqual(port.position);
  expect(tap.ports[0]?.link).toEqual({ elementId: part.id, port: "neck" });
  expect(host.branches).toEqual([tap.id]);
  return { part, host, tap, port };
}

test("one run per terminal, neck seated at the skin, full CFM through its tap", async () => {
  const m = await built();
  expect(Object.values(m.elements).filter(el => el.kind === "run_segment")).toHaveLength(3);
  for (const [i, half] of [8, 10, 12].entries()) {
    const { host, port } = at(m, "DR-" + (i + 1));
    expect(port.position.y).toBeCloseTo(host.start.y + half * 25.4);
    expect(port.direction.y).toBeCloseTo(-1);
    expect(host.flow).toBe(80);
  }
});

test("a face connection exports the host and register without a stub back to the axis", async () => {
  const m = await built();
  for (const mark of ["DR-1", "DR-2", "DR-3"]) {
    const { part, host, tap } = at(m, mark);
    const scene = extractExportScene(m, { kind: "elements", ids: [host.id, part.id, tap.id] });
    expect(scene.nodes.map(node => node.id).sort()).toEqual([host.id, part.id].sort());
  }
});

test("sliding and resizing a host moves its terminal, disconnect cleans up the tap", async () => {
  const m = await built();
  const { part, host, tap } = at(m, "DR-1");
  const shifted = edit(m, { type: "slide_branch", tapId: tap.id, s: 800 });
  expect(at(shifted, part.mark).port.position.x).toBeCloseTo(host.start.x + 800);
  const resized = edit(shifted, { type: "resize_run", segmentId: host.id, profile: { shape: "round", diameter: 500 } });
  expect(at(resized, part.mark).port.position.y).toBeCloseTo(250);
  const disconnected = edit(resized, { type: "disconnect_run", elementId: part.id, port: "neck" });
  expect(disconnected.elements[tap.id]).toBeUndefined();
  expect(disconnected.elements[host.id]).toMatchObject({ branches: [], flow: 0 });
});

test.each(["right", "top", "bottom"] as const)("vertical neck rotates onto the %s face and deletion removes the join", async (face) => {
  const m = await built();
  const { host } = at(m, "DR-2");
  const type = builtinPartType("builtin:supply-diffuser-10@1")!;
  const pose = runFacePlacement(host, 800, face, resolveConnectors(type.definition)[0]!);
  if ("refused" in pose) throw new Error(pose.refused);
  const free = edit(m, { type: "place_part", partId: "face", typeId: type.id, partType: type.definition, levelId: host.levelId, ...pose });
  const attach = { type: "attach_run_face", partId: "face", connectorId: "neck", segmentId: host.id, fittingId: "tap", face, s: 800 } as const;
  expect(() => edit(free, { ...attach, s: 900 })).toThrow(/meet the run face/);
  const mounted = edit(free, attach);
  const stale = withUpgradePolicy(() => false, () => executeCommand(free, attach));
  expect(stale.ok).toBe(false);
  const deleted = edit(mounted, { type: "delete_elements", ids: ["face"], policy: "disconnect" });
  expect(deleted.elements.tap).toBeUndefined();
  expect(deleted.elements[host.id]).toMatchObject({ flow: 80, branches: host.branches });
});

test("a custom rectangular opening must fit the face, even after resizing", async () => {
  const m = await built();
  const { host } = at(m, "DR-3");
  const type = builtinPartType("builtin:sidewall-register-10x6@1")!;
  const partType = { ...type.definition, connectors: [{ ...type.definition.connectors[0]!, shape: "rect" as const, diameter: undefined,
    width: 350, height: 200, widthAxis: [1, 0, 0] as [number, number, number] }] };
  const pose = runFacePlacement(host, 800, "right", resolveConnectors(partType)[0]!);
  if ("refused" in pose) throw new Error(pose.refused);
  const free = edit(m, { type: "place_part", partId: "custom", typeId: "test-register", partType, levelId: host.levelId, ...pose });
  const mounted = edit(free, { type: "attach_run_face", partId: "custom", connectorId: "neck", segmentId: host.id, fittingId: "tap", face: "right", s: 800 });
  expect(mounted.elements.tap).toMatchObject({ ports: [{ size: { shape: "rect", width: 350, height: 200 } }] });
  expect(() => edit(mounted, { type: "resize_run", segmentId: host.id, profile: { shape: "oval", width: 600, height: 175 } })).toThrow();
});

test("a rectangular side opening must fit the round duct diameter on attachment and resize", async () => {
  const m = await built();
  const { host } = at(m, "DR-1");
  const type = builtinPartType("builtin:sidewall-register-10x6@1")!;
  const place = (height: number) => {
    const partType = { ...type.definition, connectors: [{ ...type.definition.connectors[0]!, shape: "rect" as const, diameter: undefined,
      width: 300, height, widthAxis: [1, 0, 0] as [number, number, number] }] };
    const pose = runFacePlacement(host, 800, "right", resolveConnectors(partType)[0]!);
    if ("refused" in pose) throw new Error(pose.refused);
    const free = edit(m, { type: "place_part", partId: "custom", typeId: "test-register", partType, levelId: host.levelId, ...pose });
    return edit(free, { type: "attach_run_face", partId: "custom", connectorId: "neck", segmentId: host.id, fittingId: "tap", face: "right", s: 800 });
  };
  expect(() => place(500)).toThrow(/taller than the run diameter/);
  const mounted = place(400);
  expect(mounted.elements.tap).toBeDefined();
  expect(() => edit(mounted, { type: "resize_run", segmentId: host.id, profile: { shape: "round", diameter: 375 } })).toThrow(/taller than the run diameter/);
});
