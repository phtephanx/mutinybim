/**
 * @jest-environment node
 *
 * Railings come in as their exact pieces (#919). A railing here is a level plan path drawn with its own posts and
 * rails; a file gives only the railing's shape, and that drawing would never match it. So a railing the railing class
 * doesn't take (no predefined type, a handrail, a balustrade) comes in through the generic model when it is exactly
 * one box, upright prism or cylinder, keeps its class and predefined type, and is written back as an IfcRailing. One
 * the class takes (GUARDRAIL) stays linked, saying what is missing. A railing of several exact solids comes in as all
 * of them (import-railing-pieces.test.ts); one with a piece that isn't one stays linked, saying which.
 *
 * Fails on main: every railing stays linked as "Railings can't be edited here yet" or as no class taking it, and an
 * IFC2X3 railing's own predefined type wasn't read.
 */
import { landImport, withUpgradePolicy, type BimElement, type PartInstance, type PartTypeElement } from "@permitzip/bim-kernel";
import { danglingReferences, exportIfc, importIfc, readIfcSource, readStep } from "../src";
import { IfcText, hostModel } from "./i9-fixtures";

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "rail", sourceId: "v1", label: "Other tool", disciplines: ["architecture"] };
const project = { id: "p", name: "Railings" };
const timeStamp = "2026-12-18T00:00:00";

const ofKind = <K extends BimElement["kind"]>(els: readonly BimElement[], kind: K) => els.filter((e): e is Extract<BimElement, { kind: K }> => e.kind === kind);
const GUARDRAIL_LINKED = "the file marks it a guardrail, and a guardrail here is drawn from a plan path and an infill style, which the file doesn't give";
const linkedReasons = (plan: ReturnType<typeof importIfc>) => plan.report.classes.flatMap((c) => c.linked ?? []);

function start(): IfcText {
  const t = IfcText.start();
  t.storey("Level 1", 0);
  return t;
}

/** A glass panel 2,450 long, 14 thick and 800 tall, standing 100 up: one box. */
const panel = (t: IfcText) => t.body([t.extrude(t.rect(2450, 14), 800, t.axis3([0, 0, 100]))]);

/** An IfcRailing with the occurrence predefined type `pre` (an enum, or $), and a type of `typePre` when given. */
function railing(t: IfcText, pre: string, typePre?: string, body = panel(t), at: readonly [number, number, number] = [1000, 2000, 0]): number {
  const id = t.product("Level 1", "IFCRAILING", "Glass panel", at, body, pre, { tag: "R-1" });
  if (typePre) t.type("IFCRAILINGTYPE", "Glass", [id], typePre);
  return id;
}

function onlyPart(plan: ReturnType<typeof importIfc>): { part: PartInstance; type: PartTypeElement } {
  const parts = ofKind(plan.records, "part");
  const types = ofKind(plan.records, "part_type");
  if (parts.length !== 1) throw new Error(`expected one part: ${JSON.stringify(linkedReasons(plan))}`);
  expect(types).toHaveLength(1);
  return { part: parts[0] as PartInstance, type: types[0] as PartTypeElement };
}

const roundTrip = (text: string) => {
  const plan = importIfc(text, opts);
  const model = withUpgradePolicy(() => true, () => landImport(opts.model, plan.records)).model;
  const out = exportIfc({ model, project, timeStamp });
  expect(danglingReferences(readStep(out.text))).toEqual([]);
  return { plan, out, again: importIfc(out.text, opts) };
};

describe("importIfc: a railing comes in as its exact pieces", () => {
  it("one with no predefined type comes in as a generic box that remembers it is a railing", () => {
    const t = start();
    railing(t, "$", "NOTDEFINED");
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    expect(type.definition.source).toMatchObject({ kind: "ifc", entity: "IfcRailing", exportClass: { occurrence: null, type: "NOTDEFINED" } });
    expect(type.definition.geometry).toEqual([expect.objectContaining({ kind: "box", size: [2450, 14, 800] })]);
    expect(part.position).toEqual({ x: 1000, y: 2000 });
  });

  it("a handrail keeps its predefined type, is written back as an IfcRailing, and comes in again the same", () => {
    const t = start();
    railing(t, ".HANDRAIL.", "HANDRAIL");
    const { plan, out, again } = roundTrip(t.text());
    const first = onlyPart(plan);
    expect(first.type.definition.source).toMatchObject({ entity: "IfcRailing", exportClass: { occurrence: "HANDRAIL", type: "HANDRAIL" } });
    expect(out.text).toMatch(/IFCRAILING\([^;]*\.HANDRAIL\.\);/);
    expect(out.text).toMatch(/IFCRAILINGTYPE\([^;]*\.HANDRAIL\.\);/);
    expect(readIfcSource(out.text, opts).products.find((p) => p.entity === "IfcRailing")).toMatchObject({ predefinedType: "HANDRAIL" });
    const second = onlyPart(again);
    expect(second.type.definition.geometry).toEqual(first.type.definition.geometry);
    expect(second.part.position).toEqual(first.part.position);
    expect(second.part.offsetMm).toBe(first.part.offsetMm);
    expect(again.report.stayLinked).toBe(0);
  });

  it("a balustrade with no type comes in too", () => {
    const t = start();
    railing(t, ".BALUSTRADE.");
    const { type } = onlyPart(importIfc(t.text(), opts));
    expect(type.definition.source).toMatchObject({ entity: "IfcRailing", exportClass: { occurrence: "BALUSTRADE", type: "BALUSTRADE" } });
  });

  it("an IFC2X3 railing keeps its own predefined type", () => {
    const t = start();
    railing(t, ".HANDRAIL.", "HANDRAIL");
    const text = t.text().replace("FILE_SCHEMA(('IFC4'))", "FILE_SCHEMA(('IFC2X3'))");
    const { type } = onlyPart(importIfc(text, opts));
    expect(type.definition.source).toMatchObject({ entity: "IfcRailing", exportClass: { occurrence: "HANDRAIL", type: "HANDRAIL" } });
  });

  it("a guardrail stays linked, saying what is missing", () => {
    const t = start();
    railing(t, ".GUARDRAIL.", "GUARDRAIL");
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(linkedReasons(plan)).toEqual([{ reason: GUARDRAIL_LINKED, count: 1 }]);
  });

  it("one with a piece that isn't an exact solid stays linked, saying which (several exact solids: import-railing-pieces.test.ts)", () => {
    const t = start();
    // A panel and a round tube swept along a path.
    const path = t.add("IFCPOLYLINE", `(#${t.pt(0, 0, 900)},#${t.pt(2450, 0, 900)})`);
    railing(t, "$", undefined, t.body([t.extrude(t.rect(2450, 14), 800), t.add("IFCSWEPTDISKSOLID", `#${path},20.,$,$,$`)]));
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(plan.report.stayLinked).toBe(1);
    expect(linkedReasons(plan)).toEqual([{ reason: "one of its 2 pieces is a round tube swept along a path", count: 1 }]);
  });

  it("a user-defined railing stays linked: its label isn't kept on export", () => {
    const t = start();
    railing(t, ".USERDEFINED.");
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(linkedReasons(plan)).toEqual([{ reason: "a generic model cannot preserve its classification on export", count: 1 }]);
  });

  it("a railing in a stair comes in by itself, remembering its own GlobalId", () => {
    const t = start();
    const rail = railing(t, "$");
    const stair = t.product("Level 1", "IFCSTAIR", "Stair", [0, 0, 0], null, ".NOTDEFINED.", { tag: "S-1" });
    t.add("IFCRELAGGREGATES", `${t.guid()},$,$,$,#${stair},(#${rail})`);
    const text = t.text();
    const plan = importIfc(text, opts);
    const { part } = onlyPart(plan);
    const guid = new RegExp(`#${rail}=IFCRAILING\\('([^']+)'`).exec(text)![1];
    expect(part.provenance).toMatchObject({ ifcGlobalId: guid });
  });
});
