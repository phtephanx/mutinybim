import { to } from "@permitzip/bim-units";
import { AIR_ROLE_WORDS, pressureBalanceText, makeupLoadOnUnit, pressurizationOf, pressurizationScopeRows, signedCfm, type PressurizationContributor, type PressurizationReport, type PressurizationScope, type PressurizationSet, type ZonePressurization } from "../balance/pressurization";
import { SENSIBLE_HEAT_SOURCE } from "../balance/makeup-air";
import { tableUnits, unitSystemOf, type BlockTableModel, type BimElement, type ElementId, type ModelState, type PressurizationTableSpec, type RenderedBlock } from "@permitzip/bim-kernel";

/**
 * The live pressurization table (HVAC Demo 2, 16:43, drafted as text on 7303
 * today): one signed line per item that moves air in or out (KEF-1 −3,000,
 * MUA-1 +2,400, RTU-1 +320 …), each zone's net against its target, the
 * building's net, and the makeup-air tempering load. Returns a `RenderedBlock`
 * so k4's hash, freeze-at-issue and "changed since" work unchanged.
 */

type Elements = Readonly<Record<string, BimElement>>;

export const PRESSURIZATION_TABLE_TITLE = "BUILDING PRESSURIZATION";
export const PRESSURIZATION_TABLE_MAX_ROWS = 60;

const WHOLE = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

function airUnits(model: BlockTableModel) {
  const unitOf = tableUnits(model);
  const flow = unitOf("cfm", "flow_air", 0);
  return { flow: flow.unit, word: flow.same ? "cfm" : flow.symbol, load: unitOf("Btu/h", "thermal_power", 0, 2) };
}
const US = airUnits({ elements: {} });
const METRIC = airUnits({ elements: {}, settings: { unitSystem: "metric" } });
type AirUnits = ReturnType<typeof airUnits>;

function contributorLine(c: PressurizationContributor, zoneNames: ReadonlyMap<ElementId, string>, u: AirUnits): string {
  const zones = c.zoneIds.length === 0 ? "no zone" : c.zoneIds.map((id) => zoneNames.get(id) ?? id).join(", ");
  const flow = c.value === null ? "—" : signedCfm(c.side === "out" ? -to(c.value, u.flow) : to(c.value, u.flow));
  return `${c.label} | ${AIR_ROLE_WORDS[c.role]} | ${zones} | ${flow}${c.planned ? " (planned)" : ""}`;
}

function subtotalText(s: PressurizationSet, u: AirUnits): string {
  if (!s.subtotals) return "";
  return `exhaust ${WHOLE.format(to(s.subtotals.exhaust, u.flow))}, makeup ${WHOLE.format(to(s.subtotals.makeupAir, u.flow))}, outdoor air ${WHOLE.format(to(s.subtotals.outdoorAir, u.flow))}; `;
}

function summaryText(s: PressurizationSet, u: AirUnits): string {
  return subtotalText(s, u) + pressureBalanceText(s.balance, s.state, s.target, s.meetsTarget, u);
}

export function pressurizationZoneText(z: ZonePressurization, u: AirUnits = US): string {
  const required = z.requiredExhaust === null ? "" : `; exhaust required ${WHOLE.format(to(z.requiredExhaust, u.flow))} ${u.word}${z.exhaustShort ? " (SHORT)" : ""}`;
  return `${z.name}: ${summaryText(z, u)}${required}`;
}

export function pressurizationBuildingText(b: PressurizationSet, u: AirUnits = US): string {
  return `Building: ${summaryText(b, u)}`;
}

/** The table as printed lines (deterministic for the same elements). */
export function pressurizationTableLines(elements: Elements, report: PressurizationReport, scope: PressurizationScope): string[] {
  return tableLines(report, pressurizationScopeRows(elements, report, scope));
}

type ScopeRows = ReturnType<typeof pressurizationScopeRows>;

function tableLines(report: PressurizationReport, { rows, heat, zones, showBuilding, empty }: ScopeRows, u: AirUnits = US): string[] {
  // Keep zone rows with required exhaust visible even when no equipment contributes.
  if (empty && (showBuilding || zones.length === 0)) return [empty];
  const zoneNames = new Map(report.zones.map((z) => [z.zoneId, z.name] as const));
  const lines = [`Item | Air | Zone | ${u.word} (+ in, − out)`];
  const shown = rows.slice(0, PRESSURIZATION_TABLE_MAX_ROWS);
  for (const c of shown) lines.push(contributorLine(c, zoneNames, u));
  if (rows.length > shown.length) lines.push(`… and ${rows.length - shown.length} more. Use a schedule of equipment for the whole list.`);
  for (const z of zones) lines.push(pressurizationZoneText(z, u));
  if (showBuilding) lines.push(pressurizationBuildingText(report.building, u));
  for (const h of heat) {
    const unit = h.servingUnits.length === 1 ? `, added to ${h.servingUnits[0]?.mark}` : h.servingUnits.length > 1 ? `, shared by ${h.servingUnits.map((u) => u.mark).join(" and ")}` : "";
    if (h.heat) {
      const load = u.load.same ? h.heat.arithmetic : `${u.load.text(to(h.heat.load, "Btu/h"))} ${u.load.symbol}`;
      lines.push(`${h.mark} ${h.tempering === "partial" ? "partially tempered" : "untempered"} makeup air: ${load} ${h.heat.direction}${unit}`);
    } else if (h.tempering !== null && h.missing) lines.push(`${h.mark}: ${h.missing}`);
  }
  if (heat.some((h) => h.heat)) lines.push(u.load.same ? `Makeup air load: ${SENSIBLE_HEAT_SOURCE}.` : "Makeup air load: standard air sensible heat, ASHRAE Handbook—Fundamentals (not verified).");
  return lines;
}

function dependencies(elements: Elements, scope: PressurizationScope, { zones, rows, heat }: ScopeRows): ElementId[] {
  const out = new Set<ElementId>();
  if (scope.kind === "level") out.add(scope.levelId);
  if (scope.kind === "zone") out.add(scope.zoneId);
  for (const z of zones) {
    out.add(z.zoneId);
    if (z.servedBy) out.add(z.servedBy.id);
  }
  for (const c of rows) {
    // A shared unit names all the zones it serves, including in the split warning.
    for (const id of c.zoneIds) out.add(id);
    out.add(c.partId);
    const part = elements[c.partId];
    if (part?.kind === "part") out.add(part.typeId);
  }
  for (const h of heat) if (h.heat) for (const unit of h.servingUnits) out.add(unit.id);
  return [...out].sort();
}

/** The table as a block value: text, what couldn't be read, and every element it read. */
export function renderPressurizationTable(model: BlockTableModel, spec: PressurizationTableSpec): RenderedBlock {
  const report = pressurizationOf(model.elements);
  const selection = pressurizationScopeRows(model.elements, report, spec.scope);
  const unresolved = selection.rows.filter((c) => c.value === null).map((c) => c.label);
  return { text: tableLines(report, selection, unitSystemOf(model) === "metric" ? METRIC : US).join("\n"), unresolved, dependsOn: dependencies(model.elements, spec.scope, selection) };
}

/** "RTU-2 carries 31,104 Btu/h of makeup air heating (MUA-1)": the line a unit's properties print, or null. */
export function makeupLoadText(model: Pick<ModelState, "elements">, unitId: ElementId): string | null {
  const load = makeupLoadOnUnit(pressurizationOf(model.elements), unitId);
  if (!load) return null;
  return `${WHOLE.format(Math.round(to(load.load, "Btu/h")))} Btu/h of makeup air load (${load.lines.map((l) => `${l.mark}: ${l.heat?.arithmetic ?? ""}`).join("; ")})`;
}
