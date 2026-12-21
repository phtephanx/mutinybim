import { FOOTING_JOINED_KEY, FOOTING_OUTLINE_KEY, FOOTING_STEPS_KEY, outlineText, polygonArea, footingPlanOutline, readFootingButts, readFootingOutline, readFootingSteps, drawnFootingThicknessMm, stepsText, stepsVolumeMm3, toLocal, toWorld, type FootingStep } from "@permitzip/bim-pack-structural";
import { fineLengthText, unitSystemOf, unionPlanOutlines, unionPlanRegion, type BimElement, type Command } from "@permitzip/bim-kernel";
import { onWorkingIfAny } from "./working";
import { measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";

/**
 * building.joinFootings: one explicit, user-authorised modelling operation that merges several footings into one whose
 * footprint is the exact union of theirs. Nothing here runs on its own: no pair of footings is ever merged because they
 * overlap, and a join asserts nothing about structural continuity or a shared foundation design.
 *
 * Refusals (each says what to change): fewer than two footings; one that isn't a footing, has a polygon outline that
 * can't be used, or states no thickness; a top elevation more than `tolerance` apart (tops are one plane; bottoms and
 * thicknesses may differ, see below);
 * a different class, type or material (unless `onConflict: "keepSurvivor"`, which keeps the survivor's and says what
 * was overridden); footings that don't overlap or share an edge, meet only at a corner, or would enclose a hole;
 * an annotation on a footing that would go away that can't be kept truthfully (see `annotations`).
 *
 * Different thicknesses. Footings whose tops match but whose depths differ (beyond the tolerance) join into ONE footing
 * with a stepped bottom (`struct.footing_steps`): the footprint is the exact union at the top, and each distinct depth
 * covers the area that is at least that deep, so a deep footing next to a shallow one keeps its own depth and the
 * shallow one is never deepened or the deep one cut short. Concrete is the sum of the slabs between depths over those
 * areas: overlap between footings is counted once, at the deeper footing's depth. Depths within the tolerance of each
 * other are one depth (the shallowest of them). A deeper stretch that would enclose a hole in plan is refused.
 * Footings of one depth join exactly as before and store no steps.
 *
 * Survivor policy. The survivor keeps its element id, mark, type, class, material and schedule row. The marks of the
 * footings it absorbs are recorded on it (`struct.footing_joined_from`) and they leave the schedule: the union is one
 * footing and its concrete is counted once. Which columns or pedestals stand on it is read from geometry (a support
 * stands on the footing whose footprint holds it), and the union footprint holds every point the old footprints held,
 * so those relationships carry over without being rewritten. Annotations are reconciled one by one:
 *  - a tag on an absorbed footing moves to the survivor (it still labels "the footing here"; it now reads the survivor's
 *    mark, which the result reports);
 *  - a dimension reference on an absorbed footing moves only when the survivor has the very same point (a footing
 *    dimensions to its position, and a joined footing keeps one position), never to a nearby point;
 *  - anything else can't be kept truthfully and is named in the refusal, with the owner's choices.
 */
export interface JoinFootingsSpec {
  /** The footings to join, two or more. The first is the survivor unless `survivor` names another of them. */
  readonly footings: readonly string[];
  readonly survivor?: string;
  /** How far apart top and bottom elevations may be and still count as matching. Default 1 mm; at most 50 mm. */
  readonly tolerance?: Measure;
  /** `refuse` (default) stops on a class, type or material difference; `keepSurvivor` keeps the survivor's and reports it. */
  readonly onConflict?: "refuse" | "keepSurvivor";
  /**
   * What to do with a tag or dimension on a footing that goes away. `retarget` (default) moves every one that can be
   * kept truthfully to the survivor and refuses, naming each, when any can't be. `refuse` refuses when there is any
   * such annotation, as before. `drop` moves what can be moved and deletes only the annotations that can't be kept.
   * `detach` moves what can be moved and leaves the rest where they are, no longer following any footing (they draw
   * at their stored points and are flagged as orphaned, as when a footing is deleted).
   */
  readonly annotations?: "retarget" | "refuse" | "drop" | "detach";
}

export interface RetargetedAnnotation {
  readonly id: string;
  readonly kind: "tag" | "dimension";
  readonly from: string;
  readonly to: string;
  /** What changed for the reader, when something did (a tag now reads the survivor's mark). */
  readonly note?: string;
}

export interface JoinFootingsResult {
  readonly id: string;
  readonly absorbed: readonly string[];
  readonly areaMm2: number;
  /** The concrete volume once, mm³: the exact footprint × the common thickness, or the sum of a stepped bottom's slabs. */
  readonly volumeMm3: number;
  readonly corners: number;
  /** The distinct depths of the result, mm below its top, shallowest first; one entry when the footing is one thickness. */
  readonly depthsMm: readonly number[];
  /** Differences kept or overridden under `onConflict: "keepSurvivor"`. */
  readonly overridden: readonly string[];
  /** Tags and dimensions deleted under `annotations: "drop"`: only ones that could not be kept. */
  readonly droppedAnnotations: readonly string[];
  /** Tags and dimension references moved to the survivor. */
  readonly retargetedAnnotations: readonly RetargetedAnnotation[];
  /** Annotations left where they were, orphaned, under `annotations: "detach"`. */
  readonly detachedAnnotations: readonly string[];
}

const MAX_TOLERANCE_MM = 50;
/** Two footing positions this close are the same point, so a dimension to one is a dimension to the other. */
const POINT_TOLERANCE_MM = 0.5;
const label = (el: BimElement) => (("values" in el && typeof (el.values as Record<string, unknown> | undefined)?.mark === "string" && (el.values as Record<string, string>).mark) || el.id) as string;

export function joinFootings(ctx: ScriptContext, spec: JoinFootingsSpec): JoinFootingsResult {
  const fail = (m: string): never => {
    throw new ScriptRunError(`building.joinFootings: ${m}`);
  };
  const ids = [...new Set(spec.footings)];
  if (ids.length < 2) fail("name two or more different footings to join.");
  const survivorId = spec.survivor ?? ids[0] ?? fail("name the surviving footing.");
  if (!ids.includes(survivorId)) fail(`the survivor ${survivorId} is not one of the footings to join.`);
  const units = onWorkingIfAny(ctx, unitSystemOf);
  const length = (mm: number) => fineLengthText(mm, units);
  const tolMm = spec.tolerance === undefined ? 1 : (spec.tolerance.kind === "length" ? measureIn(spec.tolerance, "mm") : Number.NaN);
  if (!(tolMm >= 0) || !Number.isFinite(tolMm) || tolMm > MAX_TOLERANCE_MM) fail(`the elevation tolerance must be between 0 and ${length(MAX_TOLERANCE_MM)}; it is ${Number.isFinite(tolMm) ? length(tolMm) : "not a length"}.`);
  const onConflict = spec.onConflict ?? "refuse";
  if (onConflict !== "refuse" && onConflict !== "keepSurvivor") fail('onConflict is "refuse" or "keepSurvivor".');
  if (spec.annotations !== undefined && !["retarget", "refuse", "drop", "detach"].includes(spec.annotations)) fail('annotations is "retarget", "refuse", "drop" or "detach".');
  const policy = spec.annotations ?? "retarget";

  type Footing = Extract<BimElement, { kind: "component" }>;
  const footings: Footing[] = ids.map((id) => {
    const el = ctx.model.find(id);
    if (!el) return fail(`${id} isn't in the model.`);
    if (el.kind !== "component" || !(el.category === "footing" || el.classId === "struct.footing_pad" || el.classId === "struct.footing")) return fail(`${id} is not a footing, so it can't be joined.`);
    if (el.classId === "struct.pile_cap") return fail(`${label(el)} is a pile cap. Pile caps stand on piles and are not joined here.`);
    return el;
  });
  const survivor = footings.find((f) => f.id === survivorId) ?? fail("the survivor is missing.");

  // Do not replace a live cut with a full footprint or orphan another strip's pad.
  const joining = new Set(ids);
  for (const component of ctx.model.ofKind("component")) {
    const cuts = readFootingButts(component.values);
    if (cuts.kind === "none") continue;
    if (joining.has(component.id) || (cuts.kind === "ok" && cuts.butts.pads.some((id) => joining.has(id)))) {
      fail(`release ${label(component)} with building.unbuttFooting before joining its linked footings.`);
    }
  }
  const world = new Map<string, readonly { x: number; y: number }[]>();
  for (const f of footings) {
    const outline = footingPlanOutline(f);
    if (!outline) {
      const stated = readFootingOutline(f.values);
      return fail(`${label(f)}'s outline can't be used (${stated.kind === "invalid" ? stated.reason : "invalid size"}). Fix it first.`);
    }
    world.set(f.id, outline);
  }

  const outlineFor = (id: string) => world.get(id) ?? fail(`missing the outline for ${id}.`);
  // Use the same thickness and top elevation as the drawn body.
  const elements: Record<string, BimElement> = {};
  for (const f of footings) {
    elements[f.id] = f;
    if (f.typeId) {
      const type = ctx.model.find(f.typeId);
      if (type) elements[f.typeId] = type;
    }
  }
  interface Layer { readonly depth: number; readonly polys: readonly (readonly { x: number; y: number }[])[] }
  const facts = footings.map((f) => {
    const p = f.placement;
    if (p?.kind !== "point") return fail(`${label(f)} has no point placement on a level, so its elevation is unknown.`);
    const level = ctx.model.find(p.levelId);
    if (level?.kind !== "level") return fail(`${label(f)}'s level ${p.levelId} isn't in the model, so its elevation is unknown. Include levels in the script's reads.`);
    const thickness = drawnFootingThicknessMm(elements, f);
    const steps = readFootingSteps(f.values);
    if (steps.kind === "invalid") return fail(`${label(f)}'s stepped bottom can't be used (${steps.reason}). Fix it first.`);
    const missingThickness = () => fail(`${label(f)} states no thickness, so its bottom elevation is unknown. Set struct.footing_thickness_mm on it or its type.`);
    const top = level.elevationMm + p.offsetMm;
    // What is how deep, in the world: one layer for a plain footing, a layer per step for a stepped one.
    const layers: Layer[] = steps.kind === "ok" ? steps.steps.map((st) => ({ depth: st.thicknessMm, polys: st.outlines.map((o) => o.map((q) => toWorld(q, f.position, f.rotationDeg))) })) : [{ depth: thickness ?? missingThickness(), polys: [outlineFor(f.id)] }];
    return { f, top, thickness: layers[layers.length - 1]?.depth ?? missingThickness(), layers, stepped: steps.kind === "ok" };
  });
  const ref = facts.find((x) => x.f.id === survivorId) ?? fail("missing the survivor elevation.");
  for (const x of facts) {
    if (Math.abs(x.top - ref.top) > tolMm) fail(`${label(x.f)}'s top is at ${length(x.top)} and ${label(ref.f)}'s at ${length(ref.top)}, more than the ${length(tolMm)} tolerance apart. Footings at different elevations aren't joined; a step between them is a different detail.`);
  }
  // Depths within the tolerance of each other are one depth: the shallowest of the cluster.
  const allDepths = [...new Set(facts.flatMap((x) => x.layers.map((l) => l.depth)))].sort((p, q) => p - q);
  const depthOf = new Map<number, number>();
  let clusterStart = allDepths[0] ?? fail("the footings have no depths.");
  for (const d of allDepths) {
    if (d - clusterStart > tolMm) clusterStart = d;
    depthOf.set(d, clusterStart);
  }
  const depths = [...new Set(depthOf.values())].sort((p, q) => p - q);
  const stepped = depths.length > 1 || facts.some((x) => x.stepped);

  // Class, type and material: transparent conflicts.
  const material = (f: Footing) => (typeof f.values?.["material.id"] === "string" ? f.values["material.id"] : null);
  const conflicts: string[] = [];
  for (const f of footings) {
    if (f === survivor) continue;
    if ((f.classId ?? null) !== (survivor.classId ?? null)) conflicts.push(`${label(f)} is class ${f.classId ?? "none"}, ${label(survivor)} is ${survivor.classId ?? "none"}`);
    if ((f.typeId ?? null) !== (survivor.typeId ?? null)) conflicts.push(`${label(f)} has type ${f.typeId ?? "none"}, ${label(survivor)} has ${survivor.typeId ?? "none"}`);
    if (material(f) !== material(survivor)) conflicts.push(`${label(f)} is material ${material(f) ?? "unstated"}, ${label(survivor)} is material ${material(survivor) ?? "unstated"}`);
  }
  if (conflicts.length > 0 && onConflict === "refuse") fail(`the footings differ: ${conflicts.join("; ")}. Make them match, or pass onConflict: "keepSurvivor" to keep ${label(survivor)}'s class, type and material.`);

  // Annotations on a footing that goes away: moved where that stays true, otherwise named.
  const absorbed = footings.filter((f) => f !== survivor);
  const gone = new Set<string>(absorbed.map((f) => f.id));
  const goneById = new Map<string, Footing>(absorbed.map((f) => [f.id, f]));
  const names = (id: string) => label(goneById.get(id) ?? (ctx.model.find(id) as BimElement));
  const samePoint = (f: Footing) => Math.hypot(f.position.x - survivor.position.x, f.position.y - survivor.position.y) <= POINT_TOLERANCE_MM;
  const retargeted: RetargetedAnnotation[] = [];
  const retargetEdits: Command[] = [];
  const stuck: { readonly id: string; readonly why: string }[] = [];
  // Match references only. An unrelated printed label can equal an absorbed ID.
  const removed = (id?: string) => id !== undefined && gone.has(id);
  const mentions = (item: Extract<BimElement, { kind: "drawing_item" }>) =>
    removed(item.tag?.elementId) || removed(item.block?.subjectId) ||
    item.dim?.refs?.some((r) => removed(r?.elementId)) ||
    item.dim?.anchors3d?.some((r) => removed(r.elementId)) ||
    removed(item.note?.leader?.anchor?.elementId) ||
    item.note?.leaders?.some((leader) => removed(leader.anchor?.elementId));
  // Missing access does not establish that the disappearing footing has no annotations.
  for (const item of ctx.model.ofKind("drawing_item")) {
    if (!mentions(item)) continue;
    let next: typeof item = item;
    const moved: RetargetedAnnotation[] = [];
    const tag = item.tag;
    if (tag && gone.has(tag.elementId)) {
      next = { ...next, tag: { ...tag, elementId: survivor.id } };
      moved.push({ id: item.id, kind: "tag", from: tag.elementId, to: survivor.id, note: `now reads ${label(survivor)}, not ${names(tag.elementId)}` });
    }
    const refs = item.dim?.refs;
    let blocked: string | null = null;
    if (item.dim && refs) {
      const changed = refs.map((ref) => {
        if (!ref || !gone.has(ref.elementId)) return ref;
        const f = goneById.get(ref.elementId) ?? fail("missing the referenced footing.");
        if (samePoint(f)) {
          moved.push({ id: item.id, kind: "dimension", from: ref.elementId, to: survivor.id });
          return { ...ref, elementId: survivor.id };
        }
        blocked ??= `measures to ${names(ref.elementId)}'s position, which ${label(survivor)} does not have (a joined footing keeps one position, ${length(Math.round(Math.hypot(f.position.x - survivor.position.x, f.position.y - survivor.position.y)))} away)`;
        return ref;
      });
      next = { ...next, dim: { ...item.dim, refs: changed as typeof refs } };
    }
    if (!blocked && mentions(next)) blocked = "names a footing that goes away in a field the join does not know how to move";
    if (blocked) stuck.push({ id: item.id, why: blocked });
    else {
      if (!ctx.model.find(item.ownerId)) fail(`${item.id} is drawn in ${item.ownerId}, which the script does not read, so it can't be moved to ${label(survivor)}. Include "view" and "sheet" in the script's reads.kinds.`);
      retargeted.push(...moved);
      retargetEdits.push({ type: "update_drawing_item", itemId: item.id, ...(next.tag !== item.tag ? { tag: next.tag } : {}), ...(next.dim !== item.dim ? { dim: next.dim } : {}) } as Command);
    }
  }
  // The older dimension element (two element ends) can't be re-pointed by a command, so it is kept, dropped or refused whole.
  for (const old of ctx.model.ofKind("dimension")) if (gone.has(old.aId) || gone.has(old.bId)) stuck.push({ id: old.id, why: `is a dimension element between ${gone.has(old.aId) ? names(old.aId) : label(ctx.model.get(old.aId) as BimElement)} and ${gone.has(old.bId) ? names(old.bId) : label(ctx.model.get(old.bId) as BimElement)}, and its ends can't be moved` });
  const touched = retargeted.length > 0 || stuck.length > 0;
  if (policy === "refuse" && touched) fail(`${new Set([...retargeted.map((r) => r.id), ...stuck.map((s) => s.id)]).size} tag or dimension${retargeted.length + stuck.length === 1 ? "" : "s"} (${[...new Set([...retargeted.map((r) => r.id), ...stuck.map((s) => s.id)])].slice(0, 5).join(", ")}) point at a footing that would go away. Move them to the surviving footing ${label(survivor)} first, or pass annotations: "retarget" to move the ones that can be kept.`);
  if (policy === "retarget" && stuck.length > 0) {
    fail(`${stuck.length} annotation${stuck.length === 1 ? "" : "s"} can't be kept on the surviving footing ${label(survivor)} without changing what ${stuck.length === 1 ? "it measures or says" : "they measure or say"}: ${stuck.slice(0, 5).map((s) => `${s.id} ${s.why}`).join("; ")}. Nothing was changed. Pass annotations: "drop" to delete just ${stuck.length === 1 ? "that one" : "those"}, "detach" to leave ${stuck.length === 1 ? "it" : "them"} in place as orphaned, or re-point ${stuck.length === 1 ? "it" : "them"} yourself first.`);
  }
  const marked = policy === "drop" ? stuck.map((x) => x.id) : [];
  const detached = policy === "detach" ? stuck.map((x) => x.id) : [];

  // The exact union, folding in each footing that meets what is built so far.
  let outline = outlineFor(survivorId);
  const pending = absorbed.map((f) => f.id);
  const used: string[] = [];
  while (pending.length > 0) {
    let progressed = false;
    let lastMessage = "";
    for (const id of [...pending]) {
      const r = unionPlanOutlines(outline, outlineFor(id));
      if (r.ok) {
        outline = r.points;
        pending.splice(pending.indexOf(id), 1);
        used.push(id);
        progressed = true;
      } else if (r.reason === "hole" || r.reason === "invalid" || r.reason === "touch_at_point") {
        return fail(`${label(ctx.model.get(id) as BimElement)}: ${r.message}`);
      } else lastMessage = r.message;
    }
    if (!progressed) return fail(`${pending.map((id) => label(ctx.model.get(id) as BimElement)).join(", ")}: ${lastMessage}`);
  }

  const local = outline.map((p) => toLocal(p, survivor.position, survivor.rotationDeg));
  const text = outlineText(local);
  const area = polygonArea(local);

  // A stepped bottom: for each distinct depth, the area at least that deep, from every source's layers.
  let steps: FootingStep[] | null = null;
  if (stepped) {
    steps = [];
    for (const [i, depth] of depths.entries()) {
      if (i === 0) {
        steps.push({ thicknessMm: depth, outlines: [local] });
        continue;
      }
      const polys: { x: number; y: number }[][] = [];
      for (const x of facts) {
        // The shallowest of this footing's layers that is at least this deep is the widest area it has that deep.
        const layer = x.layers.find((l) => (depthOf.get(l.depth) ?? fail("missing the depth of a footing layer.")) >= depth);
        if (layer) for (const poly of layer.polys) polys.push([...poly]);
      }
      const region = unionPlanRegion(polys);
      if (!region.ok) return fail(`at ${length(depth)} deep: ${region.message} A deeper stretch can't surround shallower concrete; join in a different order or change a footing first.`);
      steps.push({ thicknessMm: depth, outlines: region.pieces.map((piece) => piece.map((q) => toLocal(q, survivor.position, survivor.rotationDeg))) });
    }
  }
  let stepsStored = "";
  if (steps) {
    try {
      stepsStored = stepsText(steps);
    } catch (e) {
      return fail(`the joined bottom can't be described (${e instanceof Error ? e.message : String(e)}). Nothing was changed.`);
    }
  }
  const marks = absorbed.map((f) => label(f));
  const prior = typeof survivor.values?.[FOOTING_JOINED_KEY] === "string" ? [survivor.values[FOOTING_JOINED_KEY] as string] : [];
  const joinedText = [...prior, ...marks].join(", ").slice(0, 400);

  const edits: Command[] = [
    { type: "set_element_values", elementIds: [survivor.id], values: { [FOOTING_OUTLINE_KEY]: text, [FOOTING_JOINED_KEY]: joinedText, ...(steps ? { [FOOTING_STEPS_KEY]: stepsStored, "struct.footing_thickness_mm": depths[depths.length - 1] ?? fail("the joined footing has no bottom.") } : {}) } } as Command,
  ];
  edits.push(...retargetEdits);
  if (marked.length > 0) edits.push({ type: "delete_elements", ids: marked, policy: "disconnect" } as Command);
  edits.push({ type: "delete_elements", ids: [...gone], policy: "disconnect" } as Command);
  for (const e of edits) ctx.edit(e);
  const volumeMm3 = steps ? stepsVolumeMm3(steps) : area * ref.thickness;
  return { id: survivor.id, absorbed: [...gone], areaMm2: area, volumeMm3, corners: local.length, depthsMm: steps ? depths : [ref.thickness], overridden: conflicts, droppedAnnotations: marked, retargetedAnnotations: retargeted, detachedAnnotations: detached };
}
