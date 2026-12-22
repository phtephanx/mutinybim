/**
 * @jest-environment node
 *
 * A pipe changes material only through a transition fitting named for that pair
 * of materials, at one nominal size. The router never picks one by default.
 * Before: `resize_stretch` to another material was refused with "routing doesn't
 * place [an adapter] yet", even when a listed coupling joins the two.
 */
import {
  DEFAULT_SETTINGS,
  applyChangeset,
  canonicalJson,
  fittingBody,
  fittingFamily,
  jointIssue,
  transitionReason,
  planCommit,
  validateModel,
  type Changeset,
  type Command,
  type CommandRequest,
  type ModelState,
  type RunFitting,
  type RunSegment,
} from "@permitzip/bim-kernel";
import { installFirstPartyPacks } from "@permitzip/bim-kernel/packs";
import { PLUMBING_GAS_PACK } from "../src";

const IN = 25.4;
const NOW = () => "2026-12-22T00:00:00.000Z";
const SAN = { id: "sys-san", kind: "sanitary" as const, name: "Sanitary 1" };
const pipe = (inches: number, material: "pvc" | "abs" | "cast_iron" | "copper") => ({ shape: "pipe" as const, nominalMm: inches * IN, material });
const COUPLING = "dwv.transition_coupling";

let seq = 0;
class Model {
  head: ModelState;
  readonly log: Changeset[] = [];
  constructor() {
    this.head = { modelId: "mat-xition", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    this.ok({ type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  }
  submit(command: Command) {
    seq += 1;
    const base = this.head.revision;
    const req: CommandRequest = { idempotencyKey: `mt-${seq}`, baseRevision: base, actor: { id: "engineer", name: "Engineer", kind: "human" }, command, clientSessionId: "mat-xition" };
    return planCommit(this.head, this.log.filter((cs) => cs.revision > base), req, NOW, this.log);
  }
  ok(command: Command): Changeset {
    const d = this.submit(command);
    if (!d.ok) throw new Error(`expected ${command.type} to commit: ${d.error.message}`);
    expect(canonicalJson(applyChangeset(this.head, d.changeset))).toBe(canonicalJson(d.model));
    this.head = d.model;
    this.log.push(d.changeset);
    return d.changeset;
  }
  refused(command: Command): { code: string; message: string } {
    const before = this.head;
    const d = this.submit(command);
    if (d.ok) throw new Error(`expected ${command.type} to be refused`);
    expect(this.head).toBe(before);
    return { code: d.error.code, message: d.error.message };
  }
  segments(): RunSegment[] {
    return Object.values(this.head.elements).filter((e): e is RunSegment => e.kind === "run_segment");
  }
  fittings(): RunFitting[] {
    return Object.values(this.head.elements).filter((e): e is RunFitting => e.kind === "run_fitting");
  }
}

beforeAll(() => {
  installFirstPartyPacks([PLUMBING_GAS_PACK]);
});

/** A 12 ft straight run of `material` pipe along x, one segment. */
const straight = (material: "pvc" | "abs" | "cast_iron", inches = 2): Model => {
  const m = new Model();
  m.ok({ type: "route_run", idPrefix: "main", levelId: "lvl-1", domain: "pipe", size: pipe(inches, material), system: SAN, elevationMm: 600, points: [{ x: 0, y: 0 }, { x: 3600, y: 0 }] });
  expect(m.segments()).toHaveLength(1);
  expect(validateModel(m.head)).toEqual([]);
  return m;
};
const retype = (material: "pvc" | "abs" | "cast_iron" | "copper", family?: string, inches = 2): Extract<Command, { type: "resize_stretch" }> => ({
  type: "resize_stretch", idPrefix: "mat", segmentIds: ["main-s1"], fromMm: 1200, toMm: 2400, size: pipe(inches, material),
  ...(family ? { transition: { family } } : {}),
});

describe("a material change through a named transition coupling", () => {
  it("is refused when no fitting is named, and says what to name", () => {
    const m = straight("pvc");
    const r = m.refused(retype("cast_iron"));
    expect(r.code).toBe("profile_incompatible");
    expect(r.message).toMatch(/changing material needs a transition fitting made for PVC to cast iron/i);
    expect(r.message).not.toMatch(/doesn't place yet/);
  });

  it.each([
    ["pvc", "cast_iron"],
    ["cast_iron", "pvc"],
    ["abs", "cast_iron"],
    ["cast_iron", "abs"],
  ] as const)("commits %s -> %s with a coupling at each end of the stretch", (from, to) => {
    const m = straight(from);
    m.ok(retype(to, COUPLING));
    const couplings = m.fittings().filter((f) => f.fittingType === "transition");
    expect(couplings).toHaveLength(2);
    expect(couplings.every((f) => f.family === COUPLING)).toBe(true);
    // Each piece keeps its own material, size and system; the whole run stays one connected, valid system.
    const mats = m.segments().map((s) => s.size.shape === "pipe" ? s.size.material : "?").sort();
    expect(mats).toEqual([from, from, to].sort());
    expect(m.segments().every((s) => s.size.shape === "pipe" && s.size.nominalMm === 2 * IN)).toBe(true);
    expect(new Set(m.segments().map((s) => s.systemId)).size).toBe(1);
    expect(couplings.every((f) => f.ports.length === 2 && f.ports.every((p) => p.link))).toBe(true);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("survives save and reopen: the stored model is valid and byte-identical", () => {
    const m = straight("pvc");
    m.ok(retype("cast_iron", COUPLING));
    const reopened = JSON.parse(canonicalJson(m.head)) as ModelState;
    expect(canonicalJson(reopened)).toBe(canonicalJson(m.head));
    expect(validateModel(reopened)).toEqual([]);
  });

  it("changing back to the first material takes the couplings out again", () => {
    const m = straight("pvc");
    m.ok(retype("cast_iron", COUPLING));
    m.ok({ ...retype("pvc", COUPLING), segmentIds: m.segments().filter((s) => s.size.shape === "pipe" && s.size.material === "cast_iron").map((s) => s.id), fromMm: undefined, toMm: undefined });
    expect(m.fittings().filter((f) => f.fittingType === "transition")).toHaveLength(0);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("a same-material resize is unchanged: the default reducer, no coupling", () => {
    const m = straight("pvc");
    // The downstream part grows 2" -> 3" (a drain may only get larger downstream): one reducer, not a coupling.
    m.ok({ type: "split_run", idPrefix: "sp", segmentId: "main-s1", atMm: 2400 });
    m.ok({ type: "resize_stretch", idPrefix: "rz", segmentIds: ["sp-s1"], size: pipe(3, "pvc") });
    const reducers = m.fittings().filter((f) => f.fittingType === "transition");
    expect(reducers).toHaveLength(1);
    expect(reducers[0]?.family).not.toBe(COUPLING);
    expect(validateModel(m.head)).toEqual([]);
  });
});

describe("undo, redo and the fitting's body", () => {
  it("is undone and redone like any edit", () => {
    // Edit stamps (version, authoring revision) move with every commit; the pipe itself must come back exactly.
    const shape = (m: Model) => JSON.stringify({
      segments: m.segments().map((s) => [s.id, s.size.shape === "pipe" ? s.size.material : "", s.start, s.end]).sort(),
      fittings: m.fittings().map((f) => [f.id, f.fittingType, f.family ?? ""]).sort(),
    });
    const m = straight("pvc");
    const before = shape(m);
    const cs = m.ok(retype("cast_iron", COUPLING));
    const after = shape(m);
    expect(after).not.toBe(before);
    const undo = m.ok({ type: "undo", revision: cs.revision });
    expect(shape(m)).toBe(before);
    m.ok({ type: "undo", revision: undo.revision });
    expect(shape(m)).toBe(after);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("draws a body for each coupling, between the two pipes it joins, with each end at its own pipe's size", () => {
    const m = straight("pvc");
    m.ok(retype("cast_iron", COUPLING));
    for (const f of m.fittings().filter((x) => x.fittingType === "transition")) {
      const body = fittingBody(m.head.elements, f);
      expect(body.family?.id).toBe(COUPLING);
      expect(body.tubes.length).toBeGreaterThan(0);
      expect(body.lengthMm !== undefined && Number.isFinite(body.lengthMm) && body.lengthMm > 0).toBe(true);
      const mats = f.ports.map((p) => (p.size.shape === "pipe" ? p.size.material : "?")).sort();
      expect(mats).toEqual(["cast_iron", "pvc"]);
    }
  });
});

describe("refusals that keep the safety rule", () => {
  it("never substitutes a reader fallback for the named material", () => {
    const imported = { ...pipe(2, "pvc"), materialId: "other.plastic" };
    const family = fittingFamily(COUPLING);
    // A reducer between two PVC sizes still uses the existing fallback compatibility.
    expect(transitionReason({ ...pipe(3, "pvc"), materialId: "other.pvc" }, pipe(2, "pvc"))).toBeNull();
    expect(transitionReason(imported, pipe(2, "cast_iron"), family)).toMatch(/doesn't join/);
    expect(transitionReason(pipe(2, "pvc"), pipe(3, "pvc"), family)).toMatch(/both ends/);
  });

  it("still checks an explicitly selected joint on a transition coupling", () => {
    const family = fittingFamily(COUPLING);
    if (!family) throw new Error("Missing coupling");
    expect(jointIssue(family, { joint: "no_hub" }, pipe(2, "pvc"))).toBeNull();
    expect(jointIssue(family, { joint: "sweat" }, pipe(2, "pvc"))).toMatch(/does not support/);
    expect(jointIssue(family, { end_type: "unknown.joint" }, pipe(2, "pvc"))).toMatch(/isn't on/);
  });

  it("refuses a coupling that is not made for the pair of materials", () => {
    const m = straight("pvc");
    const r = m.refused(retype("abs", COUPLING));
    expect(r.message).toMatch(/Transition coupling, no-hub doesn't join PVC to ABS pipe/i);
  });

  it("refuses a coupling for a material it was never made for (copper)", () => {
    const m = straight("pvc");
    const r = m.refused(retype("copper", COUPLING));
    expect(r.message).toMatch(/isn't made for copper|doesn't join/i);
  });

  it("refuses a size outside the range the coupling is made in", () => {
    const m = straight("pvc", 6);
    const r = m.refused(retype("cast_iron", COUPLING, 6));
    expect(r.message).toMatch(/made up to 4/);
  });

  it("refuses a size change and a material change in one fitting", () => {
    const m = straight("pvc", 2);
    const r = m.refused(retype("cast_iron", COUPLING, 3));
    expect(r.message).toMatch(/at one size|reducer first/);
  });

  it("refuses a reducer named for a material change (it keeps the material)", () => {
    const m = straight("pvc");
    const r = m.refused(retype("cast_iron", "dwv.reducer"));
    expect(r.message).toMatch(/doesn't join/);
  });

  it("a hand-edited model with a reducer between two materials still fails validation", () => {
    const m = straight("pvc");
    m.ok(retype("cast_iron", COUPLING));
    const id = m.fittings().find((f) => f.fittingType === "transition")?.id ?? "";
    const el = m.head.elements[id];
    if (el?.kind !== "run_fitting") throw new Error("no coupling");
    const tampered: ModelState = { ...m.head, elements: { ...m.head.elements, [id]: { ...el, family: "dwv.reducer" } } };
    expect(validateModel(tampered).map((i) => i.message).join("\n")).toMatch(/changing material needs a transition fitting|doesn't join/);
  });
});
