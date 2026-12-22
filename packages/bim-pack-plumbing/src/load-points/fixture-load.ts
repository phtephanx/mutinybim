import {
  connectorRoleOf, paramValue, partConnectionTypeLoad, resolveConnectors,
  type BimElement, type MepSystem, type PartInstance, type PipeDesign,
} from "@permitzip/bim-kernel";

type Elements = Readonly<Record<string, BimElement>>;
type Service = "water" | "drainage" | "gas";

/** One fixture's design load, before combining it with other fixtures on the same pipe. */
export function fixtureLoad(elements: Elements, part: PartInstance, connectorId: string, service: Service, kind: MepSystem["systemKind"], design?: PipeDesign, trackRead?: (id: string) => void): { value: number; found: boolean } {
  if (connectorRoleOf(elements, part, connectorId) !== "load") return { value: 0, found: true };
  const type = elements[part.typeId];
  if (type?.kind !== "part_type") return { value: 0, found: false };
  const c = resolveConnectors(type.definition, part.values).find((x) => x.id === connectorId);
  if (c?.flow !== undefined) return { value: c.flow, found: true };
  // The connection type the fixture names (P01, K07): one record with its load points.
  const fromType = partConnectionTypeLoad(elements, part, c?.systemKind ?? kind);
  if (fromType !== null) return { value: fromType, found: true };
  // A coupling may reach a fixture on another system. Read its local table
  // only when no connector flow or connection type supplies the quantity.
  if (!design) {
    const id = part.links?.[connectorId]?.elementId;
    const run = id ? elements[id] : undefined;
    if (run?.kind === "run_segment" || run?.kind === "run_fitting") {
      const system = elements[run.systemId];
      if (system?.kind === "mep_system") {
        trackRead?.(system.id);
        design = system.design?.pipe;
      }
    }
  }
  const name = type.definition.familyName.trim().toLowerCase();
  const row = design?.fixtureTable?.find((r) => r.fixture.trim().toLowerCase() === name);
  const fromRow = service === "water" ? row?.wsfu : service === "drainage" ? row?.dfu : row?.mbh;
  if (fromRow !== undefined) return { value: fromRow, found: true };
  const keys =
    service === "water"
      ? [kind === "domestic_hot_water" ? "wsfu_hot" : "wsfu_cold", "wsfu", "water_fixture_units"]
      : service === "drainage"
        ? [kind === "storm" ? "drain_gpm" : "dfu", "fixture_units"]
        : ["input_mbh", "gas_input_mbh", "mbh"];
  for (const k of keys) {
    const v = paramValue(type.definition, part.values, k);
    if (typeof v === "number") return { value: v, found: true };
  }
  return { value: 0, found: false };
}
