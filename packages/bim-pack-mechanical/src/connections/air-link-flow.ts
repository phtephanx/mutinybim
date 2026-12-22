// SPDX-License-Identifier: Apache-2.0
import type { BimElement, ElementId, PartConnector, ServiceLink, UnitSystem } from "@permitzip/bim-kernel";
import { convert, formatQuantity, PROFILE_METRIC_MM, PROFILE_US_FEET_INCHES, qty } from "@permitzip/bim-units";

/** Routed duct, equipment and logical link labels share the model's airflow profile. */
export function airflowText(cfm: number, units: UnitSystem): string {
  return formatQuantity(qty("flow_air", cfm, "cfm"), "flow_air", units === "metric" ? PROFILE_METRIC_MM : PROFILE_US_FEET_INCHES, { label: "suffix" });
}

/** Fan pressure and duct losses share one label. Compare unrounded values before formatting. */
export function airPressureText(inWc: number, units: UnitSystem, ratingInWc?: number): string {
  const metric = units === "metric";
  const value = (pressure: number) => metric ? convert(pressure, "in_wc", "Pa").toFixed(1) : pressure.toFixed(2);
  const label = ratingInWc === undefined ? value(inWc) : `${value(inWc)} / ${value(ratingInWc)}`;
  return `${label} ${metric ? "Pa" : "in.w.g."}`;
}

type Elements = Readonly<Record<string, BimElement>>;

/** One end of a line on a schematic. No port: the line ends at the equipment itself. */
export interface LinkEnd {
  readonly id: ElementId;
  readonly port?: string;
}

/** Which way the air, water or signal runs on one member of a link. */
export interface LinkFlow {
  readonly from: LinkEnd;
  readonly to: LinkEnd;
}

/** Air on its way back to a unit or out of the building. */
export function isReturnAirStream(kind: string): boolean {
  return kind === "return_air" || kind === "exhaust_air" || kind === "relief_air";
}

function connectorsOf(elements: Elements, id: ElementId): readonly PartConnector[] {
  const part = elements[id];
  const type = part?.kind === "part" ? elements[part.typeId] : undefined;
  return type?.kind === "part_type" ? type.definition.connectors : [];
}

const isDuct = (c: PartConnector | undefined): c is PartConnector => c?.domain === "duct";

/**
 * The air one member of an air link takes or gives, or null when the link does
 * not join two duct connectors. A link names what a unit serves, so the unit is
 * its source even for return and exhaust. The member's own connector says which
 * air it is and which way it runs; the unit's end is its one port for that air.
 */
export function airLinkFlow(elements: Elements, source: ServiceLink["source"], member: ServiceLink["members"][number]): (LinkFlow & { readonly service: string }) | null {
  const sourcePorts = connectorsOf(elements, source.elementId);
  const named = sourcePorts.find((c) => c.id === source.port);
  const memberPort = connectorsOf(elements, member.elementId).find((c) => c.id === member.connector);
  if (!isDuct(memberPort) || (named && !isDuct(named)) || !sourcePorts.some(isDuct)) return null;
  const service = memberPort.systemKind;
  const sameAir = sourcePorts.filter((c) => isDuct(c) && c.systemKind === service);

  // The fan can have both intake and discharge on the same air service.
  // If the terminal has no direction, prefer the explicitly connected port.
  const namedDirection = named?.systemKind === service ? named.flowDirection : undefined;
  const towardUnit = namedDirection === "in" ||
    (namedDirection !== "out" && (sameAir.length > 0 ? sameAir.every((c) => c.flowDirection === "in") : service === "return_air"));
  const back = memberPort.flowDirection === "out" || (memberPort.flowDirection !== "in" && towardUnit);
  const fits = sameAir.filter((c) => c.flowDirection !== (back ? "out" : "in"));
  const port = (fits.find((c) => c.id === source.port) ?? (fits.length === 1 ? fits[0] : undefined))?.id;

  const unit: LinkEnd = { id: source.elementId, ...(port !== undefined ? { port } : {}) };
  const end: LinkEnd = { id: member.elementId, port: member.connector };
  return back ? { service, from: end, to: unit } : { service, from: unit, to: end };
}
