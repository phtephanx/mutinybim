import type { BimElement, ElementId, ModelState } from "../types";
import { elementViewCategory } from "../categories/element";
import { activeCategoryRegistry } from "../categories/registry";
import { storedField } from "../kinds";
import { elementKindTable } from "../registry/element-kind-point";
import { existingConditionsTest } from "./existing-conditions";
import { DEFAULT_GROUP_ID, DEFAULT_PHASE_ID, groupOf, isOrganized, organizationOf, type Organization } from "./model";

/**
 * Rules every model command obeys, applied once in the shared commit path
 * (`finish`), so routing, parts, fittings, undo and agents all get them:
 *
 * - A new element goes in the model's active group and is created in its
 *   active phase (unless the command already set them, as a copy does).
 * - Nothing in a locked group is created, changed, moved out, moved in or
 *   deleted. Derived values (a flow total recomputed downstream) are not edits
 *   and still update.
 */

/**
 * Stamp new elements with the active group and phase. Writes into `working`.
 * `restored` lists elements an undo brings back: they return exactly as they
 * were, so an implicit group or phase stays implicit rather than taking
 * whatever happens to be active now. A record an add-on marks as existing
 * conditions (`EXISTING_CONDITIONS_POINT`: a parcel, existing ground) is
 * created in the first phase instead: the site as found exists in every
 * phase after it, whichever phase is active while it is drawn.
 */
export function stampNewElements(
  base: ModelState,
  working: Record<string, BimElement>,
  touched: readonly ElementId[],
  restored: ReadonlySet<ElementId> = new Set(),
): void {
  const org = organizationOf(base);
  const group = org.activeGroupId;
  const phase = org.activePhaseId;
  const first = org.phases[0]?.id ?? DEFAULT_PHASE_ID;
  // Existing conditions only matter when they'd land somewhere else than the active phase.
  const asFound = first !== phase ? existingConditionsTest() : null;
  if (group === DEFAULT_GROUP_ID && phase === DEFAULT_PHASE_ID && !asFound) return;
  for (const id of touched) {
    if (base.elements[id] || restored.has(id)) continue;
    const el = working[id];
    if (!el || !isOrganized(el)) continue;
    const createdIn = el.phaseCreated === undefined && asFound?.(el) ? first : phase;
    const needsGroup = group !== DEFAULT_GROUP_ID && el.groupId === undefined;
    const needsPhase = createdIn !== DEFAULT_PHASE_ID && el.phaseCreated === undefined;
    if (!needsGroup && !needsPhase) continue;
    working[id] = { ...el, ...(needsGroup ? { groupId: group } : {}), ...(needsPhase ? { phaseCreated: createdIn } : {}) };
  }
}

function describe(el: BimElement): string {
  switch (el.kind) {
    case "part":
      return el.mark ? el.mark : "This part";
    case "run_segment":
      return "This run";
    case "run_fitting":
      return "This fitting";
    default:
      return describeByRow(el) ?? `This ${el.kind.replace(/_/g, " ")}`;
  }
}

/** An add-on kind's record in its row's words: its mark when its shape keeps one ("This element" while unmarked), else "This <label>". Null when no row names the kind. */
function describeByRow(el: BimElement): string | null {
  const row = elementKindTable().row(el.kind);
  if (!row) return null;
  if (row.shape?.fields.some((f) => f.name === "mark")) {
    const mark = storedField(el, "mark");
    return typeof mark === "string" && mark !== "" ? mark : "This element";
  }
  const label = row.label;
  const word = label.length > 1 && label[1] === label[1]?.toUpperCase() && label[1] !== label[1]?.toLowerCase() ? label : label.charAt(0).toLowerCase() + label.slice(1);
  return `This ${word}`;
}

function lockedName(org: Organization, el: BimElement | undefined): string | null {
  if (!el || !isOrganized(el)) return null;
  const group = groupOf(org, el);
  return group.entry.locked ? group.entry.name : null;
}

export interface LockRefusal {
  readonly message: string;
  readonly elementIds: readonly ElementId[];
}

/** What holds one element an edit sets or removes: its locked group, its own entry in the locked elements, or its locked category. */
export interface OrganizationLock {
  readonly elementId: ElementId;
  readonly reason: "group" | "element" | "category";
  /** The group's name, the element's description, or the category's label. */
  readonly label: string;
  /** The record the words name: before the edit, or the new record when the edit creates it. */
  readonly subject: BimElement;
  /** The edit creates the element (it isn't in the model before). */
  readonly created: boolean;
}

/**
 * Each of `ids` an edit sets or removes that a locked group, element or
 * category holds, in `ids` order. `working` is the model after the edit, new
 * records already stamped with the active group. The one rule `finish`
 * applies to every command (through `lockRefusal`), so a merge preview that
 * reads it predicts the landing's refusal exactly.
 */
export function organizationLocksOn(base: ModelState, working: Readonly<Record<string, BimElement>>, ids: readonly ElementId[]): OrganizationLock[] {
  const org = organizationOf(base);
  const hasGroupLock = org.groups.some((g) => g.entry.locked);
  const hasElementLock = org.lockedElementIds.size > 0;
  const hasCategoryLock = org.lockedCategories.size > 0;
  if (!hasGroupLock && !hasElementLock && !hasCategoryLock) return [];
  const out: OrganizationLock[] = [];
  for (const id of ids) {
    const before = base.elements[id];
    const after = working[id];
    const subject = before ?? after;
    if (!subject || after === before) continue;
    const created = !before;
    if (hasGroupLock) {
      const group = lockedName(org, before) ?? lockedName(org, after);
      if (group !== null) {
        out.push({ elementId: id, reason: "group", label: group, subject, created });
        continue;
      }
    }
    if (hasElementLock && org.lockedElementIds.has(id)) {
      out.push({ elementId: id, reason: "element", label: describe(subject), subject, created });
      continue;
    }
    if (hasCategoryLock && isOrganized(subject)) {
      const cat = elementViewCategory(before ? base.elements : working, subject);
      if (cat && org.lockedCategories.has(cat)) out.push({ elementId: id, reason: "category", label: activeCategoryRegistry().get(cat)?.label ?? cat, subject, created });
    }
  }
  return out;
}

/** The plain refusal for one organization lock; `more` counts the other locked elements the same edit touches. */
export function organizationLockWords(lock: OrganizationLock, more = 0): string {
  const also = more > 0 ? ` (and ${more} more)` : "";
  if (lock.reason === "element") return `${describe(lock.subject)}${also} is locked, so it can't be changed. Right-click and choose Unlock element first.`;
  if (lock.reason === "category") {
    return lock.created
      ? `Category "${lock.label}" is locked, so new ${lock.label.toLowerCase()} elements can't be added. Unlock the category first.`
      : `${describe(lock.subject)}${also} is in the locked category "${lock.label}", so it can't be changed. Unlock the category first.`;
  }
  return lock.created
    ? `New elements go in "${lock.label}", which is locked. Make another group active, or unlock "${lock.label}" (Manage › Groups & phases).`
    : `${describe(lock.subject)}${also} is in the locked group "${lock.label}", so it can't be changed. Unlock the group first (Manage › Groups & phases).`;
}

/**
 * Plain reason the command touches a locked group, or null. `ids` are the
 * elements the command set or removed (not ones only re-derived).
 */
export function lockRefusal(base: ModelState, working: Readonly<Record<string, BimElement>>, ids: readonly ElementId[]): LockRefusal | null {
  const locks = organizationLocksOn(base, working, ids);
  const first = locks[0];
  if (!first) return null;
  return { message: organizationLockWords(first, locks.length - 1), elementIds: locks.map((l) => l.elementId) };
}
