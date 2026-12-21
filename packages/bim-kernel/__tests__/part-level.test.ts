/**
 * @jest-environment node
 *
 * set_part_level: a placed part moves to another level and keeps its id,
 * type, mark, values, plan position, rotation, service links and joined runs
 * (a roof lowered 4 ft in a design revision: the exhaust fans on their cap
 * slabs and a heat pump on a stand go down to the new roof).
 */
import {
  DEFAULT_SETTINGS,
  applyChangeset,
  canonicalJson,
  commandSchema,
  executeCommand,
  hostState,
  planCommit,
  slabsUnder,
  validateModel,
  withUpgradePolicy,
  type Changeset,
  type Command,
  type CommandRequest,
  type ModelState,
  type PartInstance,
  type PartTypeDefinition,
  type RunSegment,
  type ServiceLink,
  type Slab,
} from "../src";

const FT = 304.8;
const IN = 25.4;
const NOW = () => "2026-12-18T00:00:00.000Z";
const ROOF_MM = 30 * FT;
const LOW_ROOF_MM = 26 * FT;
const DROP_MM = ROOF_MM - LOW_ROOF_MM;
const CURB_MM = 305;
const STAND_MM = 711;

let counter = 0;
function request(base: number, command: Command): CommandRequest {
  counter += 1;
  return { idempotencyKey: `pl-${counter}`, baseRevision: base, actor: { id: "drafter", name: "Drafter", kind: "human" }, command, clientSessionId: "tab" };
}

function square(cx: number, cy: number, half: number) {
  return [
    { x: cx - half, y: cy - half },
    { x: cx + half, y: cy - half },
    { x: cx + half, y: cy + half },
    { x: cx - half, y: cy + half },
  ];
}

const slab = (id: string, level: string, cx: number, cy: number, half: number): Slab => ({
  id: id as Slab["id"],
  kind: "slab",
  version: 1,
  authoredRev: {},
  partition: { level, zone: "Z1", discipline: "architecture" },
  outline: square(cx, cy, half),
  thickness: 6 * IN,
});

/** Cap slabs at the old roof and the new, lower roof, where the exhaust fans stand. */
const CAP_OLD = slab("cap-old", "Roof", 10 * FT, 0, 2 * FT);
const CAP_NEW = slab("cap-new", "Low Roof", 10 * FT, 0, 2 * FT);

const duct = (id: string, label: string, position: [number, number, number], direction: [number, number, number]) =>
  ({ id, label, domain: "duct" as const, systemKind: "exhaust_air", position, direction, shape: "rect" as const, width: 10 * IN, height: 10 * IN });
const definition = (familyName: string, category: PartTypeDefinition["category"], connectors: PartTypeDefinition["connectors"]): PartTypeDefinition => ({
  familyName,
  typeName: "Test",
  category,
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors,
  geometry: [{ kind: "box", center: [0, 0, 250], size: [600, 600, 500] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [600, 600] }],
  tagFields: ["mark"],
  source: { kind: "builtin", libraryVersion: "test" },
});
/** A roof exhaust fan drawing air up through its base. */
const FAN = definition("Roof exhaust fan", "mechanical_equipment", [duct("inlet", "Inlet", [0, 0, 0], [0, 0, -1])]);
/** The same fan, with its inlet on its west side (fed by a level duct across the roof). */
const SIDE_FAN = definition("Roof exhaust fan, side inlet", "mechanical_equipment", [duct("inlet", "Inlet", [-300, 0, 250], [-1, 0, 0])]);
const GRILLE = definition("Ceiling exhaust grille", "air_terminal", [duct("neck", "Neck", [0, 0, 0], [0, 0, 1])]);
const HEAT_PUMP = definition("Heat pump", "mechanical_equipment", []);
const AIR_HANDLER = definition("Air handler", "mechanical_equipment", []);
const EXHAUST = { id: "ex-1", kind: "exhaust_air" as const, name: "Toilet exhaust" };
const SIZE = { shape: "rect" as const, width: 10 * IN, height: 10 * IN };

class Model {
  head: ModelState = {
    modelId: "part-level",
    revision: 0 as ModelState["revision"],
    elements: { [CAP_OLD.id]: CAP_OLD, [CAP_NEW.id]: CAP_NEW },
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
  readonly log: Changeset[] = [];
  submit(command: Command) {
    const parsed = commandSchema.parse(command);
    const decision = withUpgradePolicy(() => true, () => planCommit(this.head, [], request(this.head.revision, parsed), NOW, this.log));
    if (decision.ok) {
      expect(canonicalJson(applyChangeset(this.head, decision.changeset))).toBe(canonicalJson(decision.model));
      this.head = decision.model;
      this.log.push(decision.changeset);
    }
    return decision;
  }
  ok(command: Command): Changeset {
    const d = this.submit(command);
    if (!d.ok) throw new Error(`expected ${command.type} to commit: ${d.error.message}`);
    return d.changeset;
  }
  /** Commits the command and returns what it said it did. */
  said(command: Command): readonly string[] {
    const r = withUpgradePolicy(() => true, () => executeCommand(this.head, commandSchema.parse(command)));
    if (!r.ok) throw new Error(`expected ${command.type} to commit: ${r.error.message}`);
    this.ok(command);
    return r.summary ?? [];
  }
  refused(command: Command): string {
    const d = this.submit(command);
    if (d.ok) throw new Error(`expected ${command.type} to be refused`);
    return d.error.message;
  }
  part(id: string): PartInstance {
    const el = this.head.elements[id];
    if (el?.kind !== "part") throw new Error(`missing part ${id}`);
    return el;
  }
  segment(id: string): RunSegment {
    const el = this.head.elements[id];
    if (el?.kind !== "run_segment") throw new Error(`missing run segment ${id}`);
    return el;
  }
}

/** Level 1, the roof as drawn and the new roof 4 ft lower; a heat pump on a stand feeding an air handler indoors. */
function building(): Model {
  const m = new Model();
  m.ok({ type: "create_level", levelId: "l1", name: "Level 1", elevationMm: 0 });
  m.ok({ type: "create_level", levelId: "roof", name: "Roof", elevationMm: ROOF_MM });
  m.ok({ type: "create_level", levelId: "low-roof", name: "Low Roof", elevationMm: LOW_ROOF_MM });
  m.ok({ type: "place_part", partId: "hp-1", typeId: "test.heat-pump", partType: HEAT_PUMP, levelId: "roof", position: { x: 0, y: 20 * FT }, offsetMm: STAND_MM, rotationDeg: 90, mark: "HP-1", values: {} });
  m.ok({ type: "place_part", partId: "ah-1", typeId: "test.air-handler", partType: AIR_HANDLER, levelId: "l1", position: { x: 0, y: 30 * FT }, mark: "AH-1" });
  m.ok({ type: "create_service_link", linkId: "ls-1", sourceId: "hp-1", members: [{ elementId: "ah-1" }], description: "Refrigerant line set", adapter: "mechanical" });
  return m;
}

describe("set_part_level: a part moves to another level and keeps what it is", () => {
  it("keeps its height above the level by default: 4 ft lower with the roof, same id, type, mark, place and turn", () => {
    const m = building();
    const before = m.part("hp-1");
    const said = m.said({ type: "set_part_level", ids: ["hp-1"], levelId: "low-roof" });
    const after = m.part("hp-1");
    expect(after).toMatchObject({ id: "hp-1", typeId: before.typeId, mark: "HP-1", levelId: "low-roof", offsetMm: STAND_MM, position: before.position, rotationDeg: 90, values: before.values });
    expect(after.partition?.level).toBe("Low Roof");
    expect(said).toEqual([`Moved HP-1 from Roof to Low Roof, 4'-0" lower, still 2'-4" above the level`]);
    expect(validateModel(m.head)).toEqual([]);
    // One undo step puts it back on the roof as drawn.
    m.ok({ type: "undo", revision: m.head.revision });
    expect(m.part("hp-1")).toMatchObject({ levelId: "roof", offsetMm: STAND_MM });
    expect(m.part("hp-1").partition?.level).toBe("Roof");
  });

  it("keeps its elevation when asked: its height above the new level is worked out", () => {
    const m = building();
    const said = m.said({ type: "set_part_level", ids: ["hp-1"], levelId: "low-roof", keep: "elevation" });
    const after = m.part("hp-1");
    expect(after.levelId).toBe("low-roof");
    expect(after.offsetMm).toBeCloseTo(STAND_MM + DROP_MM, 3);
    expect(LOW_ROOF_MM + after.offsetMm).toBeCloseTo(ROOF_MM + STAND_MM, 3);
    expect(said[0]).toMatch(/^Moved HP-1 from Roof to Low Roof, at the same elevation, now 6'-4" above the level$/);
  });

  it("keeps the service link it is the source of, with both ends as they were", () => {
    const m = building();
    const link = m.head.elements["ls-1"] as ServiceLink;
    m.ok({ type: "set_part_level", ids: ["hp-1"], levelId: "low-roof" });
    expect(m.head.elements["ls-1"]).toEqual(link);
    expect(m.part("hp-1").feeds).toEqual(["ls-1"]);
    expect(link.source.elementId).toBe("hp-1");
    expect(link.members).toEqual([expect.objectContaining({ elementId: "ah-1" })]);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("re-hosts a slab-hosted fan onto the slab named at the new level, still seated on its curb", () => {
    const m = building();
    m.ok({ type: "place_part", partId: "ef-1", typeId: "test.fan", partType: FAN, levelId: "roof", position: { x: 10 * FT, y: 0 }, offsetMm: CURB_MM, mark: "EF-1", host: { kind: "slab", elementId: CAP_OLD.id }, curbMm: CURB_MM });
    expect(hostState(m.head, m.part("ef-1")).status).toBe("seated");
    const said = m.said({ type: "set_part_level", ids: ["ef-1"], levelId: "low-roof", host: { kind: "slab", elementId: CAP_NEW.id } });
    const fan = m.part("ef-1");
    expect(fan).toMatchObject({ levelId: "low-roof", offsetMm: CURB_MM, curbMm: CURB_MM, host: { kind: "slab", elementId: "cap-new" } });
    expect(hostState(m.head, fan)).toMatchObject({ status: "seated", topMm: LOW_ROOF_MM });
    expect(said[0]).toContain("standing on slab cap-new on Low Roof");
  });

  it("uses the same slab footprint as the host picker when moving across an opening", () => {
    const m = building();
    const x = 10 * FT;
    const opening = (half: number): Slab => ({
      ...CAP_NEW,
      placement: { kind: "area", levelId: "low-roof" as Slab["id"], outline: CAP_NEW.outline, holes: [square(x, 0, half).reverse()], offsetMm: 0, vertical: "top" },
    });
    m.ok({ type: "place_part", partId: "ef-1", typeId: "test.fan", partType: FAN, levelId: "roof", position: { x, y: 0 }, mark: "EF-1" });
    const move: Command = { type: "set_part_level", ids: ["ef-1"], levelId: "low-roof", host: { kind: "slab", elementId: CAP_NEW.id } };
    const offered = () => slabsUnder(m.head, m.part("ef-1")).some((s) => s.id === CAP_NEW.id);
    // The part is 600 mm square. An 800 mm opening leaves no material under it.
    m.head = { ...m.head, elements: { ...m.head.elements, [CAP_NEW.id]: opening(400) } };
    expect(offered()).toBe(false);
    expect(m.refused(move)).toContain("wholly over an opening");
    expect(m.part("ef-1").levelId).toBe("roof");
    // A 400 mm opening leaves a 100 mm strip below each side.
    m.head = { ...m.head, elements: { ...m.head.elements, [CAP_NEW.id]: opening(200) } };
    expect(offered()).toBe(true);
    m.ok(move);
    expect(hostState(m.head, m.part("ef-1"))).toMatchObject({ status: "seated", opening: "spans" });
  });

  it("does not report a newly assigned host as supporting a part left above it", () => {
    const m = building();
    m.ok({ type: "place_part", partId: "ef-1", typeId: "test.fan", partType: FAN, levelId: "roof", position: { x: 10 * FT, y: 0 }, offsetMm: 700, mark: "EF-1" });
    expect(m.refused({ type: "set_part_level", ids: ["ef-1"], levelId: "low-roof", host: { kind: "slab", elementId: CAP_NEW.id } })).toContain("would not stand on slab cap-new");
    expect(m.part("ef-1").levelId).toBe("roof");
    expect(m.part("ef-1").host).toBeUndefined();
  });

  it("refuses to leave a seated fan buried in its old cap slab, and says what to do", () => {
    const m = building();
    m.ok({ type: "place_part", partId: "ef-1", typeId: "test.fan", partType: FAN, levelId: "roof", position: { x: 10 * FT, y: 0 }, offsetMm: CURB_MM, mark: "EF-1", host: { kind: "slab", elementId: CAP_OLD.id }, curbMm: CURB_MM });
    expect(m.refused({ type: "set_part_level", ids: ["ef-1"], levelId: "low-roof" })).toBe(
      `EF-1 stands on slab cap-old on Roof. Moved to Low Roof at the same height above the level, it would be 4'-0" below the top of slab cap-old on Roof on a 1'-0" curb. Name the slab it stands on at Low Roof (host), keep its elevation (keep "elevation"), or take it off its host (host null)`,
    );
    // A slab that isn't under it is refused too, and nothing moved.
    expect(m.refused({ type: "set_part_level", ids: ["ef-1"], levelId: "low-roof", host: { kind: "slab", elementId: "nope" } })).toMatch(/no slab nope/);
    m.head = { ...m.head, elements: { ...m.head.elements, "deck-far": slab("deck-far", "Low Roof", 100 * FT, 0, 2 * FT) } };
    expect(m.refused({ type: "set_part_level", ids: ["ef-1"], levelId: "low-roof", host: { kind: "slab", elementId: "deck-far" } })).toMatch(/^EF-1 isn't over slab deck-far on Low Roof/);
    expect(m.part("ef-1")).toMatchObject({ levelId: "roof", host: { kind: "slab", elementId: "cap-old" } });
  });

  it("carries a joined exhaust riser: the fan drops with the roof and the riser below it shrinks, still joined", () => {
    const m = building();
    m.ok({ type: "place_part", partId: "ef-2", typeId: "test.fan", partType: FAN, levelId: "roof", position: { x: 40 * FT, y: 0 }, mark: "EF-2" });
    m.ok({ type: "place_part", partId: "eg-1", typeId: "test.grille", partType: GRILLE, levelId: "l1", position: { x: 40 * FT, y: 0 }, offsetMm: 9 * FT, mark: "EG-1" });
    m.ok({ type: "route_run", idPrefix: "ex-riser", levelId: "l1", domain: "duct", size: SIZE, system: EXHAUST, insulation: null, points: [], from: { kind: "part", partId: "eg-1", connectorId: "neck" }, to: { kind: "part", partId: "ef-2", connectorId: "inlet" } });
    const riser = Object.values(m.head.elements).filter((el): el is RunSegment => el.kind === "run_segment" && el.id.startsWith("ex-riser"));
    expect(riser).toHaveLength(1);
    const was = riser[0]!;
    const said = m.said({ type: "set_part_level", ids: ["ef-2"], levelId: "low-roof" });
    const now = m.segment(was.id);
    const top = was.end.z > was.start.z ? "end" : "start";
    const bottom = top === "end" ? "start" : "end";
    expect(now[top].z).toBeCloseTo(was[top].z - DROP_MM, 3);
    expect(now[bottom]).toEqual(was[bottom]);
    expect(now.levelId).toBe("l1");
    expect(m.part("ef-2").links).toEqual(m.part("ef-2").links && { inlet: { elementId: was.id, port: top } });
    expect(said).toEqual([`Moved EF-2 from Roof to Low Roof, 4'-0" lower, still at the level`, `Joined runs that followed: 10"x10" exhaust air duct (${was.id}), 4'-0" shorter`]);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("refuses when a level duct on its inlet would have to move down with it and stay on the old roof, naming the connector and run", () => {
    const m = building();
    m.ok({ type: "place_part", partId: "ef-3", typeId: "test.side-fan", partType: SIDE_FAN, levelId: "roof", position: { x: 60 * FT, y: 0 }, mark: "EF-3" });
    m.ok({ type: "route_run", idPrefix: "ex-roof", levelId: "roof", domain: "duct", size: SIZE, system: EXHAUST, insulation: null, elevationMm: 250, points: [{ x: 50 * FT, y: 0 }], to: { kind: "part", partId: "ef-3", connectorId: "inlet" } });
    const runId = Object.keys(m.head.elements).find((id) => id.startsWith("ex-roof"))!;
    const message = m.refused({ type: "set_part_level", ids: ["ef-3"], levelId: "low-roof" });
    expect(message).toMatch(/^Moving EF-3 to Low Roof takes it down 4'-0"; the 10"x10" exhaust air duct \(ex-roof-s1\) joined through its inlet connector would have to move 4'-0" with it and stay on Roof\. Keep its elevation \(keep "elevation"\), or disconnect the run first and route it again on Low Roof$/);
    expect(m.part("ef-3").levelId).toBe("roof");
    // At the same elevation nothing joined to it moves, and the run stays joined.
    const run = m.head.elements[runId];
    m.ok({ type: "set_part_level", ids: ["ef-3"], levelId: "low-roof", keep: "elevation" });
    expect(m.head.elements[runId]).toEqual(run);
    expect(m.part("ef-3").levelId).toBe("low-roof");
    expect(m.part("ef-3").offsetMm).toBeCloseTo(DROP_MM, 3);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("refuses in words: an unknown level, the level it is already on, a part listed twice", () => {
    const m = building();
    expect(m.refused({ type: "set_part_level", ids: ["hp-1"], levelId: "roof" })).toBe("HP-1 is already on Roof");
    expect(m.refused({ type: "set_part_level", ids: ["hp-1", "hp-1"], levelId: "low-roof" })).toBe("hp-1 is listed twice");
    expect(m.refused({ type: "set_part_level", ids: ["hp-1"], levelId: "nowhere" })).toMatch(/nowhere/);
    expect(commandSchema.safeParse({ type: "set_part_level", ids: ["hp-1"], levelId: "low-roof", keep: "height" }).success).toBe(false);
  });

  it("moves several parts in one edit, each from its own level", () => {
    const m = building();
    m.ok({ type: "place_part", partId: "ef-4", typeId: "test.fan", partType: FAN, levelId: "l1", position: { x: 80 * FT, y: 0 }, offsetMm: 100, mark: "EF-4" });
    const said = m.said({ type: "set_part_level", ids: ["hp-1", "ef-4"], levelId: "low-roof" });
    expect(m.part("hp-1")).toMatchObject({ levelId: "low-roof", offsetMm: STAND_MM });
    expect(m.part("ef-4")).toMatchObject({ levelId: "low-roof", offsetMm: 100 });
    expect(said[0]).toBe("Moved 2 parts to Low Roof");
    expect(said).toContain(`- EF-4 from Level 1 to Low Roof, 26'-0" higher, still 0'-3 15/16" above the level`);
  });
});
