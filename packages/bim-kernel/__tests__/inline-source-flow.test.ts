/** @jest-environment node */
import { connectorRoleOf, isFullyDerived, partNode, resolveConnectors, runNeighbours, type LibraryEntry } from "../src";
import { deriveRuns, isRunTree } from "../src/routing/derive";
import { COPPER, CW, FT, IN, K15Model, lib } from "./k15-fixtures";

const gas = { id: "gas", kind: "natural_gas" as const, name: "Natural gas" };
const connector = (partId: string, connectorId: string) => ({ kind: "part" as const, partId, connectorId });
const pt = (x: number, y: number) => ({ x: x * FT, y: y * FT });

/** Two loads tap the last leg of a capped main. Only the inlet pipe's id varies. */
function meteredRun(service: "water" | "gas", stub?: string, custom?: LibraryEntry, regulator = false) {
  const m = new K15Model();
  const water = service === "water";
  const pipe = {
    type: "route_run" as const, levelId: "lvl-1", domain: "pipe" as const,
    system: water ? CW : gas,
    size: water ? COPPER(2) : { shape: "pipe" as const, nominalMm: 1.25 * IN, material: "black_steel" as const },
  };
  const meter = custom ?? lib(`builtin:plumbing-${service}-meter@1`);
  m.place("meter", meter, 10 * FT, 0, 7 * FT, "M");
  if (stub) m.ok({ ...pipe, idPrefix: stub, from: connector("meter", "in"), points: [pt(2, 0)] });
  if (water || regulator) {
    const accessory = lib(water ? "builtin:plumbing-rpz@1" : "builtin:plumbing-gas-regulator@1");
    const height = (entry: LibraryEntry, port: string) => resolveConnectors(entry.definition).find((c) => c.id === port)!.position[2];
    m.place("rpz", accessory, 18 * FT, 0, 7 * FT + height(meter, "out") - height(accessory, "in"), water ? "RPZ" : "GR");
    m.ok({ ...pipe, idPrefix: "link", from: connector("meter", "out"), points: [], to: connector("rpz", "in") });
  }
  m.ok({ ...pipe, idPrefix: "main", from: connector(water || regulator ? "rpz" : "meter", "out"), points: [pt(30, 0), pt(30, 16), pt(54, 16)], capEnd: true });
  const port = water ? "cw" : "g";
  m.place("first", lib(water ? "builtin:plumbing-lavatory@1" : "builtin:plumbing-gas-range@1"), 36 * FT, 10 * FT, 0, "A");
  m.place("second", lib(water ? "builtin:plumbing-lavatory@1" : "builtin:plumbing-gas-fryer@1"), 46 * FT, 10 * FT, 0, "B");
  m.ok({ type: "connect_into", idPrefix: "tap", into: "main-s3", from: [{ elementId: "first", port }, { elementId: "second", port }] });
  return m;
}

describe.each(["z-in", "a-in"])("inline supply with service pipe %s (#1316 B)", (stub) => {
  it.each([
    { service: "water" as const, units: "cold WSFU", first: 1.5, second: 1.5 },
    { service: "gas" as const, units: "MBH", first: 220, second: 120 },
  ])("carries both $service loads ($units) through the meter", ({ service, first, second }) => {
    const m = meteredRun(service, stub);
    const { elements } = m.head;
    for (const port of ["in", "out"]) expect(connectorRoleOf(elements, m.part("meter"), port)).toBe("passthrough");
    expect(runNeighbours(elements, partNode("meter", "in"))).toContain(partNode("meter", "out"));
    expect([m.seg("tap-1-s1").flow, m.seg("tap-2-s1").flow]).toEqual([first, second]);
    const ids = [`${stub}-s1`, ...(service === "water" ? ["link-s1"] : []), "main-s1", "main-s2", "main-s3"];
    expect(ids.map((id) => m.seg(id).flow)).toEqual(ids.map(() => first + second));
    expect(isFullyDerived(m.head)).toBe(true);
  });
});

it("counts from the meter while the service inlet is still open", () => {
  const m = meteredRun("water");
  expect(m.part("meter").links?.in).toBeUndefined();
  expect(["link-s1", "main-s1", "main-s2", "main-s3"].map((id) => m.seg(id).flow)).toEqual([3, 3, 3, 3]);
});

const gasMeter = lib("builtin:plumbing-gas-meter@1");
const gasFlows = (m: K15Model) => ["z-in-s1", "main-s1", "main-s2", "main-s3"].map((id) => m.seg(id).flow);

it("follows directed ports in either catalogue order and through a regulator in series", () => {
  const reversed = { ...gasMeter, definition: { ...gasMeter.definition, connectors: [...gasMeter.definition.connectors].reverse() } };
  const m = meteredRun("gas", "z-in", reversed, true);
  expect(gasFlows(m)).toEqual([340, 340, 340, 340]);
  expect(m.seg("link-s1").flow).toBe(340);
  expect(isFullyDerived(m.head)).toBe(true);
});

function withPort(direction: "in" | "out"): LibraryEntry {
  const def = gasMeter.definition;
  const branch = def.connectors.find((c) => c.id === direction)!;
  return { ...gasMeter, definition: { ...def, connectors: [...def.connectors, {
    ...branch, id: "branch", position: [0, -150, 0], direction: [0, -1, 0],
  }] } };
}

it("sums two outlets at one inlet without adding either appliance twice", () => {
  const m = meteredRun("gas", "z-in", withPort("out"));
  m.ok({
    type: "route_run", levelId: "lvl-1", domain: "pipe", system: gas, idPrefix: "other",
    size: { shape: "pipe", nominalMm: 1.25 * IN, material: "black_steel" },
    from: connector("meter", "branch"), points: [pt(10, -18)], capEnd: true,
  });
  m.place("third", lib("builtin:plumbing-gas-fryer@1"), 16 * FT, -10 * FT, 0, "C");
  m.ok({ type: "connect_into", idPrefix: "last", into: "other-s1", from: [{ elementId: "third", port: "g" }] });
  expect(gasFlows(m)).toEqual([460, 340, 340, 340]);
  expect(m.seg("other-s1").flow).toBe(120);
  expect(isFullyDerived(m.head)).toBe(true);
});

it("keeps the unrooted fallback for two possible inlets or a source for a different service", () => {
  const def = gasMeter.definition;
  const wrong = { ...gasMeter, definition: { ...def, typeValues: { ...def.typeValues, plumbing_source: "water_meter" } } };
  for (const entry of [withPort("in"), wrong]) {
    const m = meteredRun("gas", "z-in", entry);
    expect(gasFlows(m)).toEqual([0, 0, 0, 340]);
    expect(isFullyDerived(m.head)).toBe(true);
  }
});

it("does not choose an inline feed on a loop or count any load twice", () => {
  const m = meteredRun("gas", "z-in");
  const inlet = m.seg("z-in-s1");
  const end = m.seg("main-s3");
  // Close the open service stub back to the far end in place of the cap.
  const elements = { ...m.head.elements };
  delete elements[end.links.end!.elementId];
  elements[inlet.id] = { ...inlet, links: { ...inlet.links, end: { elementId: end.id, port: "end" } } };
  elements[end.id] = { ...end, links: { ...end.links, end: { elementId: inlet.id, port: "end" } } };
  const nodes = new Set<string>([inlet.id]);
  for (const n of nodes) for (const neighbour of runNeighbours(elements, n)) nodes.add(neighbour);
  expect(isRunTree(elements, [...nodes])).toBe(false);
  deriveRuns(elements, [inlet.id]);
  expect(deriveRuns(elements, [end.id])).toEqual([]);
  for (const node of nodes) {
    const seg = elements[node];
    if (seg?.kind === "run_segment") expect(seg.flow).toBeLessThanOrEqual(340);
  }
});
