import { elementsOfKind, type ModelState } from "@permitzip/bim-kernel";
import { openScheduleWithFallback } from "@permitzip/bim-kernel/schedules";
import { jsonBytes } from "./output";

export interface SpaceImpact {
  /** Exact membership in native gen.space list schedules. No name matching. */
  readonly schedules: { readonly checked: number; readonly unchecked: number; readonly total: number;
    readonly shown: readonly { readonly viewId: string; readonly spaceId: string; readonly before: boolean; readonly after: boolean }[] };
  /** Grouped service loads anchored to the reviewed spaces. No automatic repair. */
  readonly assemblyLoads: { readonly total: number; readonly shown: readonly {
    readonly groupId: string; readonly loadId: string; readonly before: string | null; readonly after: string | null;
  }[] };
}

function sample<T>(items: T[]) {
  const shown: T[] = [];
  let size = 0;
  for (const item of items) {
    size += jsonBytes(item) + 1;
    if (size > 900 || shown.length === 16) break;
    shown.push(item);
  }
  return { total: items.length, shown };
}

function assemblyAnchors(model: ModelState) {
  const result = new Map<string, { groupId: string; loadId: string; spaceId: string }>();
  for (const load of elementsOfKind(model.elements, "load_point")) {
    if (load.anchor?.kind !== "space" || !load.service) continue;
    const part = load.attachedPartId ? model.elements[load.attachedPartId] : undefined;
    for (const groupId of new Set([load.groupId, part?.groupId])) {
      if (!groupId) continue;
      const group = model.elements[groupId];
      if (group?.kind !== "organization" || group.deleted || group.entry.type !== "group") continue;
      result.set(JSON.stringify([groupId, load.id]), { groupId, loadId: load.id, spaceId: load.anchor.id });
    }
  }
  return result;
}

/** Compare derived records on both sides of the actual kernel result. A refused command keeps the original model. */
export function spaceImpact(before: ModelState, after: ModelState, spaces: readonly string[]): SpaceImpact {
  const membership: SpaceImpact["schedules"]["shown"][number][] = [];
  let checked = 0, unchecked = 0;
  for (const view of elementsOfKind(before.elements, "view")) {
    const def = view.props?.scheduleV2;
    if (view.viewType !== "schedule" || !def || def.presentation.kind === "form" ||
        def.source.kind !== "classes" || !def.source.classes.includes("gen.space")) continue;
    if (checked + unchecked >= 12) { unchecked++; continue; }
    const ids = (model: ModelState) => {
      const rows = openScheduleWithFallback(model, def, { viewId: view.id, revision: model.revision }).rows();
      return new Set([...rows.elementIds, ...(rows.rowElementIds?.flat() ?? [])]);
    };
    try {
      const prior = ids(before);
      const next = after === before ? prior : ids(after);
      for (const spaceId of spaces) {
        if (prior.has(spaceId) || next.has(spaceId)) membership.push({ viewId: view.id, spaceId, before: prior.has(spaceId), after: next.has(spaceId) });
      }
      checked++;
    } catch {
      // A schedule that cannot evaluate is never evidence of absent rows.
      unchecked++;
    }
  }
  const prior = assemblyAnchors(before);
  const next = before === after ? prior : assemblyAnchors(after);
  const target = new Set(spaces);
  const loads: SpaceImpact["assemblyLoads"]["shown"][number][] = [];
  for (const key of [...new Set([...prior.keys(), ...next.keys()])].sort()) {
    const a = prior.get(key), b = next.get(key);
    if (!(a && target.has(a.spaceId)) && !(b && target.has(b.spaceId))) continue;
    const { groupId, loadId } = (a ?? b)!;
    loads.push({ groupId, loadId, before: a?.spaceId ?? null, after: b?.spaceId ?? null });
  }
  return { schedules: { checked, unchecked, ...sample(membership) }, assemblyLoads: sample(loads) };
}
