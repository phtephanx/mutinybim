// SPDX-License-Identifier: Apache-2.0
import { catalogKey, elementsOfKind, leafSpaces, organizationOf, phaseStatusAt, type BimElement, type ModelState } from "@permitzip/bim-kernel";

/** A row of the fixture table the person supplies: from this occupant load up, this many of each fixture group. */
export interface FixtureTableRow {
  readonly fromOccupants: number;
  /** Required count per fixture group (`wc`, `lavatory`, `shower`, or a group of the person's own). */
  readonly required: Readonly<Record<string, number>>;
}

export interface RequiredFixturesSpec {
  /** The occupant load: a number the person states, or `"spaces"` to sum stated occupants, using the sub-rooms of a split space. */
  readonly occupantLoad: number | "spaces";
  /** Where a stated load comes from (a code analysis sheet, a calc). Required with a number. */
  readonly occupantLoadSource?: string;
  /** The table to read, with where its numbers come from. The kit ships no code table: the person supplies it. */
  readonly table: { readonly source: string; readonly rows: readonly FixtureTableRow[] };
  /** Which fixtures count in each group, by starter connection type. Defaults: wc = WC-FT, WC-FV; lavatory = LAV, HS. */
  readonly groups?: Readonly<Record<string, readonly string[]>>;
}

export interface RequiredFixtureGroup {
  readonly group: string;
  readonly required: number;
  /** Fixtures in the model that count in this group; null when no connection type is mapped to the group (unknown, not zero). */
  readonly modelled: number | null;
  readonly designators: readonly string[];
  readonly status: "meets" | "short" | "unknown";
}

export interface RequiredFixturesResult {
  /** The active analysis phase. Only existing and new work at its completion counts. */
  readonly phaseId: string;
  readonly occupantLoad: number | null;
  /** Where the load came from: the person's source, or the spaces summed. */
  readonly occupantLoadSource: string;
  readonly tableSource: string;
  /** The table row used (`fromOccupants`), or null when none applies. */
  readonly row: number | null;
  readonly groups: readonly RequiredFixtureGroup[];
  /** One plain sentence per shortfall or unknown. Empty when every group meets the table. */
  readonly findings: readonly string[];
  /** "meets" when every group meets the table, "short" when one is short, "unknown" when the load, the row or a group can't be read. */
  readonly status: "meets" | "short" | "unknown";
}

/** Which fixtures count in each group unless the person says otherwise, by starter connection type. */
const DEFAULT_FIXTURE_GROUPS: Readonly<Record<string, readonly string[]>> = { wc: ["WC-FT", "WC-FV"], lavatory: ["LAV", "HS"] };

export function requiredFixturesOf(m: ModelState, spec: RequiredFixturesSpec): RequiredFixturesResult {
  if (!spec || typeof spec !== "object") throw new RangeError("plumbing.requiredFixtures needs { occupantLoad, table: { source, rows } }.");
  const table = spec.table;
  if (!table || typeof table.source !== "string" || table.source.trim() === "") throw new RangeError("plumbing.requiredFixtures: say where the fixture table comes from (table.source), e.g. the code section and edition you read it from.");
  if (!Array.isArray(table.rows) || table.rows.length === 0) throw new RangeError("plumbing.requiredFixtures: the fixture table has no rows (table.rows). Give one row per occupant-load step: { fromOccupants, required: { wc, lavatory } }.");
  // Array.isArray narrows readonly arrays to any[]. Keep the declared row type.
  const rows: readonly FixtureTableRow[] = table.rows;
  const thresholds = new Set<number>();
  for (const r of rows) {
    if (typeof r?.fromOccupants !== "number" || !Number.isFinite(r.fromOccupants) || r.fromOccupants < 0) throw new RangeError(`plumbing.requiredFixtures: a table row's fromOccupants must be a number of 0 or more, got ${JSON.stringify(r?.fromOccupants)}.`);
    if (thresholds.has(r.fromOccupants)) throw new RangeError("plumbing.requiredFixtures: use one row per occupant threshold.");
    thresholds.add(r.fromOccupants);
    if (!r.required || typeof r.required !== "object" || Array.isArray(r.required) || !Object.keys(r.required).length || Object.keys(r.required).some((key) => !key.trim())) {
      throw new RangeError("plumbing.requiredFixtures: each row needs at least one named fixture group.");
    }
    for (const [group, n] of Object.entries(r.required ?? {})) if (typeof n !== "number" || !Number.isInteger(n) || n < 0) throw new RangeError(`plumbing.requiredFixtures: the row from ${r.fromOccupants} occupants needs a whole number of ${group}, got ${JSON.stringify(n)}.`);
  }
  const groupsMap = { ...DEFAULT_FIXTURE_GROUPS, ...(spec.groups ?? {}) };

  // Count completed work in the same phase for fixtures and rooms. Exclude temporary work.
  const org = organizationOf(m);
  const phaseId = org.activePhaseId;
  const at = org.phaseIndex.get(phaseId);
  if (at === undefined) throw new RangeError("plumbing.requiredFixtures needs a valid active phase.");
  const standing = (el: BimElement) => {
    const status = phaseStatusAt(org, el, at);
    return status === "new" || status === "existing";
  };

  // The load: stated with its source, or the occupants stated on the model's spaces.
  let load: number | null = null;
  let loadSource: string;
  const findings: string[] = [];
  if (spec.occupantLoad === "spaces") {
    // A split room keeps its parent record. Loads use the sub-rooms, each exactly once.
    const activeSpaces = elementsOfKind(m.elements, "space").filter(standing);
    const spaces = leafSpaces(Object.fromEntries(activeSpaces.map(s => [s.id, s])));
    const unstated = spaces.filter((s) => typeof s.occupants !== "number" || !Number.isFinite(s.occupants));
    loadSource = `the occupants stated on ${spaces.length} space${spaces.length === 1 ? "" : "s"}`;
    if (spaces.length === 0) findings.push("The model has no spaces to read an occupant load from; state the load instead.");
    else if (unstated.length > 0) findings.push(`${unstated.length} of ${spaces.length} spaces have no occupants stated (${unstated.slice(0, 5).map((s) => s.number || s.name || s.id).join(", ")}${unstated.length > 5 ? ", …" : ""}); the occupant load is unknown until they do.`);
    else load = spaces.reduce((sum, s) => sum + (s.occupants ?? 0), 0);
  } else {
    if (typeof spec.occupantLoad !== "number" || !Number.isFinite(spec.occupantLoad) || spec.occupantLoad < 0) throw new RangeError(`plumbing.requiredFixtures: occupantLoad must be a number of 0 or more, or "spaces", got ${JSON.stringify(spec.occupantLoad)}.`);
    if (typeof spec.occupantLoadSource !== "string" || spec.occupantLoadSource.trim() === "") throw new RangeError("plumbing.requiredFixtures: say where the occupant load comes from (occupantLoadSource), e.g. the code analysis sheet.");
    load = spec.occupantLoad;
    loadSource = spec.occupantLoadSource.trim();
  }

  // The row: the largest "from occupants" at or below the load, compared exactly (counts are typed, not computed).
  let row: FixtureTableRow | null = null;
  if (load !== null) {
    for (const r of rows) if (r.fromOccupants <= load && (!row || r.fromOccupants > row.fromOccupants)) row = r;
    if (!row) findings.push(`The fixture table has no row for an occupant load of ${load} (its lowest row starts at ${Math.min(...rows.map((r) => r.fromOccupants))}).`);
  }

  // What is modelled: placed plumbing fixtures (not planned ghosts), by their type's starter connection type.
  const byDesignator = new Map<string, number>();
  for (const part of elementsOfKind(m.elements, "part")) {
    if (part.planned || !standing(part)) continue;
    const type = m.elements[part.typeId];
    if (type?.kind !== "part_type" || type.definition.category !== "plumbing_fixture") continue;
    const d = type.definition.typeValues.default_connection_type;
    const code = typeof d === "string" ? catalogKey(d) : "";
    if (code) byDesignator.set(code, (byDesignator.get(code) ?? 0) + 1);
  }

  const groups: RequiredFixtureGroup[] = [];
  for (const [group, required] of Object.entries(row?.required ?? {})) {
    const codes = Object.hasOwn(groupsMap, group) ? groupsMap[group] : [];
    if (!Array.isArray(codes) || codes.some((d) => typeof d !== "string" || !d.trim())) {
      throw new RangeError(`plumbing.requiredFixtures: give a list of connection types for ${group}.`);
    }
    const designators = [...new Set(codes.map(catalogKey))];
    const modelled = designators.length === 0 ? null : designators.reduce((sum, d) => sum + (byDesignator.get(d) ?? 0), 0);
    const status = modelled === null ? "unknown" : modelled >= required ? "meets" : "short";
    if (modelled === null) findings.push(`No fixture connection type counts as ${group}; say which do (groups.${group}) before ${required} required can be checked.`);
    else if (status === "short") findings.push(`${required} ${group} required for an occupant load of ${load} (table: ${table.source.trim()}); ${modelled} modelled, ${required - modelled} short.`);
    groups.push({ group, required, modelled, designators, status });
  }
  const status = load === null || !row || groups.some((g) => g.status === "unknown") ? "unknown" : groups.some((g) => g.status === "short") ? "short" : "meets";
  return { phaseId, occupantLoad: load, occupantLoadSource: loadSource, tableSource: table.source.trim(), row: row?.fromOccupants ?? null, groups, findings, status };
}
