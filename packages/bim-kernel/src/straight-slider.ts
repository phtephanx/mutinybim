import { z } from "zod";
import { round } from "./geometry";
import { partBaseMm } from "./spatial";
import { FormulaError } from "./part-model/formula";
import { partDatumFramesSchema, partDatumNameSchema, partToWorld, paramNamed, paramValue, resolveDim, type Vec3 } from "./parts";
import { elementsOfKind, isFrozenElements } from "./store";
import type { ModelState, PartInstance } from "./types";

const target = z.object({ partId: z.string().min(1).max(200), frame: partDatumNameSchema }).strict();
const sliderPose = z.object({ name: partDatumNameSchema, travelMm: z.number().finite().min(-100_000).max(100_000) }).strict();

/** Portable declaration; not an element record or a general assembly graph. */
export const straightSliderSchema = z.object({
  format: z.literal("mutiny.straight-slider.v1"),
  parent: target,
  child: target,
  from: sliderPose,
  to: sliderPose,
}).strict().refine(s => s.parent.partId !== s.child.partId && s.from.name !== s.to.name, "Use distinct parts and two distinct pose names");
export type StraightSlider = z.infer<typeof straightSliderSchema>;

/** Additive part-instance shape. No implicit follow or movement authority. */
export const PARTS_SAVED_SLIDER_FEATURE = "parts:saved_slider";
export const straightSliderAttachmentSchema = z.object({
  format: z.literal("mutiny.straight-slider.v1"),
  parent: target,
  childFrame: partDatumNameSchema,
  from: sliderPose,
  to: sliderPose,
  parked: partDatumNameSchema,
}).strict().refine(s => s.from.name !== s.to.name && s.from.travelMm !== s.to.travelMm && (s.parked === s.from.name || s.parked === s.to.name),
  "Use two distinct named poses with different travel, and set parked to one of them");
export type StraightSliderAttachment = z.infer<typeof straightSliderAttachmentSchema>;

type Endpoint = "parent" | "child";
export type SliderProblem = {
  readonly reason: "part-unavailable" | "unsupported-placement" | "invalid-placement" | "missing-frame" | "invalid-frame";
  readonly endpoint: Endpoint;
  readonly partId: string;
  readonly frame: string;
} | { readonly reason: "invalid-declaration" | "nonfinite-result" };
export interface SliderPose {
  readonly name: string;
  readonly travelMm: number;
  readonly childOriginMm: Vec3;
  readonly frameOriginMm: Vec3;
  readonly yawDeg: number;
}
export interface ResolvedSlider {
  readonly state: "resolved";
  readonly relation: StraightSlider;
  readonly parentFrameOriginMm: Vec3;
  readonly parentFrameYawDeg: number;
  /** +X of the named guide frame in the child's local axes; from/to can reverse. */
  readonly childAxis: Vec3;
  readonly childLevelElevationMm: number;
  readonly from: SliderPose;
  readonly to: SliderPose;
}
export type SliderResolution = ResolvedSlider | { readonly state: "unresolved"; readonly problem: SliderProblem };

const failure = (problem: SliderProblem): Extract<SliderResolution, {state:"unresolved"}> => ({ state: "unresolved", problem });
const yaw = (deg: number) => ((deg % 360) + 360) % 360;
const finite = (...n: number[]) => n.every(Number.isFinite);

type FrameOwner = { part: PartInstance; originMm: Vec3; yawDeg: number; baseMm: number; levelElevationMm: number };

function ownedFrame(model: ModelState, endpoint: Endpoint, { partId, frame }: StraightSlider[Endpoint]): FrameOwner | SliderProblem {
  const part = model.elements[partId];
  const refuse = (reason: Extract<SliderProblem, { endpoint: Endpoint }>["reason"]): SliderProblem => ({ reason, endpoint, partId, frame });
  if (part?.kind !== "part" || part.planned !== undefined) return refuse("part-unavailable");
  const type = model.elements[part.typeId];
  const level = model.elements[part.levelId];
  if (type?.kind !== "part_type" || level?.kind !== "level") return refuse("part-unavailable");
  // Kernel's free placed upright pose only. Do not substitute the nominal
  // placement of a mounted/hosted part, or drag services with this relation.
  if (part.mount || part.host || part.planeId || (part.curbMm !== undefined && part.curbMm !== 0) ||
      (endpoint === "child" && [part.links, part.served, part.feeds].some(r => r && Object.keys(r).length > 0))) {
    return refuse("unsupported-placement");
  }
  // An initially unhosted wall-face type could snap during ordinary move
  // commands. It isn't an eligible freely positioned relation child.
  if (type.definition.hosting === "wall_face") return refuse("unsupported-placement");
  const baseMm = partBaseMm(model, part);
  if (!finite(part.position?.x, part.position?.y, baseMm, part.rotationDeg)) return refuse("invalid-placement");
  if (type.definition.datumFrames === undefined) return refuse("missing-frame");
  const frames = partDatumFramesSchema.safeParse(type.definition.datumFrames);
  if (!frames.success) return refuse("invalid-frame");
  const authored = frames.data.find(f => f.name === frame);
  if (!authored) return refuse("missing-frame");
  try {
    const dim = authored.originMm.map(d => {
      // The legacy geometry reader permits an absent direct parameter to
      // default to zero. A datum may not silently reattach at that origin.
      if (typeof d !== "number" && "param" in d) {
        const declared = paramNamed(type.definition, d.param);
        const value = paramValue(type.definition, part.values, d.param);
        if (!declared || typeof value !== "number" || !finite(value)) return NaN;
      }
      return resolveDim(type.definition, part.values, d);
    });
    if (!finite(...dim)) return refuse("invalid-frame");
    const [x, y, z] = dim as [number, number, number];
    return { part, originMm: [x, y, z], yawDeg: authored.yawDeg, baseMm, levelElevationMm: level.elevationMm };
  } catch (err) {
    if (err instanceof FormulaError) return refuse("invalid-frame");
    throw err;
  }
}

/** Exactly one upright child fits the parent's planar frame, translated along its +X. */
export function resolveStraightSlider(model: ModelState, declaration: StraightSlider): SliderResolution {
  const parsed = straightSliderSchema.safeParse(declaration);
  if (!parsed.success) return failure({ reason: "invalid-declaration" });
  const relation = parsed.data;
  const parent = ownedFrame(model, "parent", relation.parent);
  if ("reason" in parent) return failure(parent);
  const child = ownedFrame(model, "child", relation.child);
  if ("reason" in child) return failure(child);

  const anchor = partToWorld(parent.part, { x: parent.originMm[0], y: parent.originMm[1] });
  const parentFrameOriginMm: Vec3 = [anchor.x, anchor.y, parent.baseMm + parent.originMm[2]];
  const parentFrameYawDeg = yaw(parent.part.rotationDeg + parent.yawDeg);
  const yawDeg = yaw(parentFrameYawDeg - child.yawDeg);
  const rotate = (deg: number, x: number, y: number) => partToWorld({ position: { x: 0, y: 0 }, rotationDeg: deg }, { x, y });
  const offset = rotate(yawDeg, child.originMm[0], child.originMm[1]);
  const worldAxis = rotate(parentFrameYawDeg, 1, 0);
  const localAxis = rotate(child.yawDeg, 1, 0);
  const childAxis: Vec3 = [localAxis.x, localAxis.y, 0];

  const pose = ({ name, travelMm }: StraightSlider["from"]): SliderPose => {
    const x = anchor.x + travelMm * worldAxis.x;
    const y = anchor.y + travelMm * worldAxis.y;
    const z = parentFrameOriginMm[2];
    return { name, travelMm, frameOriginMm: [x, y, z], childOriginMm: [x - offset.x, y - offset.y, z - child.originMm[2]], yawDeg };
  };
  const from = pose(relation.from);
  const to = pose(relation.to);
  if (![from, to].every(p => finite(...p.childOriginMm, ...p.frameOriginMm, p.yawDeg))) return failure({ reason: "nonfinite-result" });
  return { state: "resolved", relation, parentFrameOriginMm, parentFrameYawDeg, childAxis, childLevelElevationMm: child.levelElevationMm, from, to };
}

export type SavedSliderProblem = SliderProblem | { readonly reason:
  "invalid-attachment" | "cyclic-relation" | "nested-relation" | "occupied-parent-frame"; readonly partId: string };
export interface SliderPlacement {
  readonly position: { readonly x: number; readonly y: number };
  readonly offsetMm: number;
  readonly rotationDeg: number;
}
export type SavedSliderStatus =
  | { readonly state: "absent"; readonly childId: string }
  | { readonly state: "unresolved"; readonly childId: string; readonly problem: SavedSliderProblem }
  | {
      readonly state: "aligned" | "needs-realignment";
      readonly childId: string;
      readonly attachment: StraightSliderAttachment;
      readonly resolution: ResolvedSlider;
      readonly expected: SliderPlacement;
      readonly actual: SliderPlacement;
    };

export function storedSliderParentRef(record: PartInstance): { partId?: unknown; frame?: unknown } | null {
  const raw: unknown = record.straightSlider;
  if (typeof raw !== "object" || raw === null || !("parent" in raw)) return null;
  const { parent } = raw;
  return typeof parent === "object" && parent !== null ? { partId:"partId" in parent ? parent.partId : undefined,
    frame:"frame" in parent ? parent.frame : undefined } : null;
}

type SliderOwners = ReadonlyMap<string, readonly PartInstance[]>;
const ownersBySnapshot = new WeakMap<object, SliderOwners>();

/** A guide's dependents, including partially readable historic references.
 * Cache only immutable snapshots. A draft can change between commands. */
export function sliderOwners(elements: ModelState["elements"]): SliderOwners {
  const cached = ownersBySnapshot.get(elements);
  if (cached) return cached;
  const index = new Map<string, PartInstance[]>();
  for (const part of elementsOfKind(elements, "part")) {
    const id = storedSliderParentRef(part)?.partId;
    if (typeof id !== "string") continue;
    const children = index.get(id);
    if (children) children.push(part);
    else index.set(id, [part]);
  }
  if (isFrozenElements(elements)) ownersBySnapshot.set(elements, index);
  return index;
}

/** Narrow topology. No edge can park a parent that is itself a relation child,
 * and no other child may claim the same guide frame. Both sides are checked
 * even for externally restored data, never just during authoring. */
export function savedSliderProblem(model: Pick<ModelState, "elements">, childId: string, attachment: StraightSliderAttachment, owners = sliderOwners(model.elements)): SavedSliderProblem | null {
  const {partId,frame} = attachment.parent;
  if (childId === partId) return {reason:"cyclic-relation",partId};
  const visited = new Set([childId]);
  let parent = model.elements[partId];
  if (parent?.kind === "part" && parent.straightSlider !== undefined) {
    // Distinguish a restored cycle from an ordinary unsupported chain. Stop
    // on invalid or missing parent pointers rather than dereference blindly.
    while(parent?.kind === "part" && parent.straightSlider !== undefined) {
      if (visited.has(parent.id)) return {reason:"cyclic-relation",partId:parent.id};
      visited.add(parent.id);
      const next: unknown = storedSliderParentRef(parent)?.partId;
      if (typeof next !== "string") break;
      parent = model.elements[next];
    }
    if (parent?.kind === "part" && visited.has(parent.id)) return {reason:"cyclic-relation",partId:parent.id};
    return {reason:"nested-relation",partId};
  }
  const dependent = owners.get(childId)?.[0];
  if (dependent) return { reason: "nested-relation", partId: dependent.id };
  for (const other of owners.get(partId) ?? []) {
    if (other.id !== childId && storedSliderParentRef(other)?.frame === frame) {
      return { reason: "occupied-parent-frame", partId: other.id };
    }
  }
  return null;
}

/** Use the same position/angle quantization as ordinary placed-part commands. */
export function sliderPlacementAt(result: ResolvedSlider, which: string): SliderPlacement | null {
  const pose = which === result.from.name ? result.from : which === result.to.name ? result.to : null;
  if (!pose) return null;
  const [x,y,z] = pose.childOriginMm;
  const value = { position:{x:round(x),y:round(y)}, offsetMm:round(z - result.childLevelElevationMm),
    rotationDeg:yaw(round(pose.yawDeg,6)) };
  return finite(value.position.x,value.position.y,value.offsetMm,value.rotationDeg) ? value : null;
}

/** Resolves a single stored intent; reports a mismatch without editing the model. */
export function savedSliderStatus(model: ModelState, childId: string): SavedSliderStatus {
  const child = model.elements[childId];
  if (child?.kind !== "part" || child.straightSlider === undefined) return {state:"absent",childId};
  const decoded = straightSliderAttachmentSchema.safeParse(child.straightSlider);
  const unresolved = (problem:SavedSliderProblem): SavedSliderStatus => ({state:"unresolved",childId,problem});
  if (!decoded.success) return unresolved({reason:"invalid-attachment",partId:childId});
  const attachment = decoded.data;
  const issue = savedSliderProblem(model,childId,attachment);
  if (issue) return unresolved(issue);
  const result = resolveStraightSlider(model,{format:attachment.format,parent:attachment.parent,child:{partId:childId,frame:attachment.childFrame},
    from:attachment.from,to:attachment.to});
  if (result.state === "unresolved") return unresolved(result.problem);
  const expected = sliderPlacementAt(result,attachment.parked);
  if(!expected) return unresolved({reason:"invalid-placement",endpoint:"child",partId:childId,frame:attachment.childFrame});
  const actual = {position:child.position,offsetMm:child.offsetMm,rotationDeg:yaw(child.rotationDeg)};
  const ok = actual.position.x === expected.position.x && actual.position.y === expected.position.y &&
    actual.offsetMm === expected.offsetMm && actual.rotationDeg === expected.rotationDeg;
  return {state:ok?"aligned":"needs-realignment",childId,attachment,resolution:result,expected,actual};
}
