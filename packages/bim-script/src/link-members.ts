// SPDX-License-Identifier: Apache-2.0
import { resolveConnectors, sourceTradeOf, type BimElement, type PartInstance } from "@permitzip/bim-kernel";
import { ScriptRunError, type ScriptContext } from "./context";
import { onWorkingIfAny } from "./working";

type Elements = Readonly<Record<string, BimElement>>;
export interface LinkMember {
  readonly elementId: string;
  readonly connector?: string;
}

function partConnectors(elements: Elements, part: PartInstance) {
  const type = elements[part.typeId];
  return type?.kind === "part_type" ? resolveConnectors(type.definition, part.values) : [];
}

/**
 * `mechanical.linkSystems` members, checked against the source before the
 * kernel sees them. A source that is an air source (an air handler, rooftop
 * unit, fan or ERV: the Mechanical add-on's trade adapter) serves each member
 * through one of the member's air duct connectors, so the kernel refuses a
 * member with none ("has no mechanical connector to serve"). This says which
 * member, what connectors it has and the ways out. A member named without a
 * connector that has several air connectors gets the one the source can serve,
 * when exactly one carries an air the source offers and is not open to
 * outdoors by design (a wall cap's mouth); otherwise the script must name it.
 * A source that is not an air source (a chiller, a controller) makes a logical
 * link, which the kernel takes as given: nothing is checked here.
 */
export function airLinkMembers(ctx: ScriptContext, sourceId: string, members: readonly LinkMember[]): readonly LinkMember[] {
  return (
    onWorkingIfAny(ctx, (model) => {
      const elements = model.elements;
      const source = elements[sourceId];
      if (source?.kind !== "part") return members;
      const found = sourceTradeOf(elements, source);
      if (!found || found.adapter.trade !== "mechanical") return members;
      const sourceName = source.mark || source.id;
      return members.map((m, idx): LinkMember => {
        const part = elements[m.elementId];
        if (part?.kind !== "part") return m;
        const name = part.mark || part.id;
        const connectors = partConnectors(elements, part);
        const air = found.adapter.connectors(elements, part);
        const listed = connectors.map((c) => `${c.id} (${c.systemKind})`).join(", ") || "none";
        if (air.length === 0) {
          throw new ScriptRunError(
            `mechanical.linkSystems: ${name} (members[${idx}]) has no air duct connector, so ${sourceName} can't serve it. ` +
              `${sourceName} is an air source, and a link from an air source names the duct connector each member takes its air through; ${name}'s connectors: ${listed}. ` +
              `Give ${name}'s type a duct connector on the air it takes (supply_air, return_air, exhaust_air or outside_air), take it off this link, ` +
              `or, for a control signal, link it with design: { kind: "control" } (or controls.link) in a separate mechanical.linkSystems.`,
          );
        }
        if (m.connector !== undefined && !air.includes(m.connector)) {
          throw new ScriptRunError(`mechanical.linkSystems: ${name} (members[${idx}]) has no air duct connector "${m.connector}"; its air duct connectors are ${air.join(", ")} (all its connectors: ${listed}).`);
        }
        if (m.connector !== undefined || air.length === 1) return m;
        const connector = found.adapter.inferMemberConnector?.(elements, source, part);
        if (connector !== undefined && air.includes(connector)) return { ...m, connector };
        throw new ScriptRunError(
          `mechanical.linkSystems: ${name} (members[${idx}]) has ${air.length} air duct connectors (${air.join(", ")}); name the one ${sourceName} serves: { part, connector: "${air[0]}" }.`,
        );
      });
    }) ?? members
  );
}

/** Whether a plain link from this source is an airflow: a control signal from it (a unit's own controller) needs the controls adapter instead. */
export function isAirSource(ctx: ScriptContext, sourceId: string): boolean {
  return (
    onWorkingIfAny(ctx, (model) => {
      const part = model.elements[sourceId];
      return part?.kind === "part" && sourceTradeOf(model.elements, part)?.adapter.trade === "mechanical";
    }) ?? false
  );
}
