/**
 * The showcase exported once and read back, with what a reader composes from it: an entity's world frame through
 * every PlacementRelTo, the ports nested on an element, and the port each one is connected to (#258, items 2 and 5).
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import type { ModelState } from "@permitzip/bim-kernel";
import { exportIfc, readStep, type ReadEntity, type StepFile } from "../src";
import { ofType, ref, refs } from "./a13a-ifc-support";

/**
 * Independent inventory for both directions of the inline accessory round trip.
 * A count alone would miss a dropped cleanout replaced by an unrelated fitting.
 * P-111 (#1288) keeps its original p109-a/b/c ids; p109-stack-co is P-109 door clearance (#1242).
 */
export const SHOWCASE_INLINE_ITEMS: readonly (readonly [string, string])[] = [
  ["co-head", "dwv.cleanout_wye"],
  ["co-ext", "dwv.cleanout_wye"],
  ["co-stack-base", "dwv.cleanout_wye"],
  ["co-stack-l2", "dwv.cleanout_wye"],
  ["co-ks-bend", "dwv.cleanout_wye"],
  ["co-lav1", "dwv.cleanout_tee"],
  ["co-lav2", "dwv.cleanout_tee"],
  ["drip-rtu1", "pipe.gas.drip_leg"],
  ["drip-wh2", "pipe.gas.drip_leg"],
  ["p001-dwv-co-trunk", "dwv.cleanout_wye"],
  ["p001-dwv-co-branch", "dwv.cleanout_wye"],
  ["p001-aav-co", "dwv.cleanout_wye"],
  ["p104-stack-a-co", "dwv.cleanout_wye"],
  ["p104-stack-b-co", "dwv.cleanout_wye"],
  ["p104-stack-c-co", "dwv.cleanout_wye"],
  ["p105-lav-stack-co", "dwv.cleanout_tee"],
  ["p105-wc-stack-co", "dwv.cleanout_tee"],
  ["p107-wc-1a-waste-co", "dwv.cleanout_wye"],
  ["p107-wc-1b-waste-co", "dwv.cleanout_wye"],
  ["p109-a-co", "dwv.cleanout_wye"],
  ["p109-b-co", "dwv.cleanout_wye"],
  ["p109-c-co", "dwv.cleanout_wye"],
  ["p109-stack-co", "dwv.cleanout_tee"],
];

export type V3 = readonly [number, number, number];

export interface Frame {
  readonly origin: V3;
  readonly x: V3;
  readonly y: V3;
  readonly z: V3;
}

export interface ShowcaseFile {
  readonly model: ModelState;
  readonly file: StepFile;
  readonly warnings: readonly string[];
  readonly get: (id: number) => ReadEntity;
  /** The product an element of the model was written as. */
  readonly productOf: (elementId: string) => ReadEntity;
  /** The ports nested on an element of the model. */
  readonly portsOf: (elementId: string) => ReadEntity[];
  /** The ports a port is connected to. */
  readonly partnersOf: (port: ReadEntity) => ReadEntity[];
  /** An IfcLocalPlacement in world coordinates. */
  readonly frameOf: (placementId: number) => Frame;
  /** A point of an entity's local coordinates in world coordinates. */
  readonly world: (frame: Frame, p: V3) => V3;
}

const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function exportShowcase(): ShowcaseFile {
  const model = createShowcaseDemoModel("showcase-ports");
  const out = exportIfc({ model, project: { id: "2c9a7e14-5b3d-4f86-a1e0-7d4c3b2a1f09", name: "Showcase" }, timeStamp: "2026-12-01T00:00:00" });
  const file = readStep(out.text);
  const get = (id: number): ReadEntity => {
    const e = file.entities.get(id);
    if (!e) throw new Error(`no entity #${id}`);
    return e;
  };
  const triple = (id: number): V3 => {
    const a = get(id).args[0];
    const v = a?.kind === "list" ? a.items.map((c) => (c.kind === "number" ? c.value : NaN)) : [];
    return [v[0] ?? NaN, v[1] ?? NaN, v[2] ?? 0];
  };
  const frameOf = (placementId: number): Frame => {
    const lp = get(placementId);
    const parent: Frame = lp.args[0]?.kind === "ref" ? frameOf(lp.args[0].id) : { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
    const a = get(ref(lp, 1));
    const o = triple(ref(a, 0));
    const hasAxis = a.args[1]?.kind === "ref" && a.args[2]?.kind === "ref";
    const lz: V3 = hasAxis ? triple(ref(a, 1)) : [0, 0, 1];
    const lx: V3 = hasAxis ? triple(ref(a, 2)) : [1, 0, 0];
    const out = (v: V3): V3 => [0, 1, 2].map((i) => v[0] * (parent.x[i] ?? 0) + v[1] * (parent.y[i] ?? 0) + v[2] * (parent.z[i] ?? 0)) as unknown as V3;
    const origin = out(o).map((c, i) => c + (parent.origin[i] ?? 0)) as unknown as V3;
    return { origin, x: out(lx), y: out(cross(lz, lx)), z: out(lz) };
  };
  const world = (f: Frame, p: V3): V3 => [0, 1, 2].map((i) => (f.origin[i] ?? 0) + p[0] * (f.x[i] ?? 0) + p[1] * (f.y[i] ?? 0) + p[2] * (f.z[i] ?? 0)) as unknown as V3;
  const byGuid = new Map([...file.entities.values()].flatMap((e) => (e.args[0]?.kind === "string" ? [[e.args[0].value, e] as const] : [])));
  const productOf = (elementId: string): ReadEntity => {
    const e = byGuid.get(out.report.globalIds[elementId] ?? "");
    if (!e) throw new Error(`no product for ${elementId}`);
    return e;
  };
  const nests = ofType(file, "IFCRELNESTS");
  const portsOf = (elementId: string) => {
    const host = productOf(elementId);
    return nests.filter((r) => ref(r, 4) === host.id).flatMap((r) => refs(r, 5)).map(get).filter((p) => p.type === "IFCDISTRIBUTIONPORT");
  };
  const connections = ofType(file, "IFCRELCONNECTSPORTS");
  const partnersOf = (port: ReadEntity) => connections.flatMap((c) => (ref(c, 4) === port.id ? [get(ref(c, 5))] : ref(c, 5) === port.id ? [get(ref(c, 4))] : []));
  return { model, file, warnings: out.report.warnings, get, productOf, portsOf, partnersOf, frameOf, world };
}
