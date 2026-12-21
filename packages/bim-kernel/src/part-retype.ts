/**
 * Changing a placed part's type, shared by every edit that does it.
 *
 * `set_part_type` retypes parts in place. `resize_stretch` with `retypeEnd`
 * retypes the part at the end of the stretch it resizes, in the same edit, so
 * a terminal can take a different neck size with its run (#1327). Placement,
 * mark and connections stay; a connection moves to the new type's connector
 * of the same id, else to its one connector of the same domain.
 */
import { canonicalJson } from "./canonical";
import { refuse } from "./command-core";
import { sourceTradeOf } from "./connections/model";
import { unitSystemOf } from "./display-units";
import { TrackedReader, requireKind } from "./model";
import { GLOBAL_PARTITION } from "./partition";
import { instanceValueIssues, partTypeIssues, resolveConnectors, type ResolvedConnector } from "./parts";
import { downgradeShippedBuiltinEndTypes } from "./services/write-gate";
import { asElementId, type BimElement, type ElementId, type ParamValue, type PartInstance, type PartTypeElement } from "./types";

/** The part type a new part uses: the model's, or the sent definition pinned into the model. */
export function partTypeFor(reader: TrackedReader, working: Record<string, BimElement>, touch: (id: ElementId) => void, command: { readonly typeId: string; readonly partType?: PartTypeElement["definition"] }, verb: string): PartTypeElement {
  const typeId = asElementId(command.typeId);
  const existing = reader.find(typeId);
  if (existing) {
    const type = requireKind(existing, "part_type");
    const incoming = command.partType ? downgradeShippedBuiltinEndTypes(command.typeId, command.partType) : undefined;
    if (incoming && canonicalJson(incoming) !== canonicalJson(type.definition)) {
      refuse("already_exists", `This model already has a different part type with id ${command.typeId}; ${verb} that one or use a new type id`, [typeId]);
    }
    return type;
  }
  if (!command.partType) {
    const withWhat = verb === "place" ? "placement" : verb === "plan" ? "plan" : "change";
    refuse("element_not_found", `Part type ${command.typeId} isn't in this model yet; send its definition with the ${withWhat} to add it`, [typeId]);
  }
  const first = partTypeIssues(command.partType, unitSystemOf(reader.model))[0];
  if (first) refuse("invalid_value", `${command.partType.typeName}: ${first.message}`, [typeId]);
  const type: PartTypeElement = { id: typeId, kind: "part_type", version: 0, authoredRev: {}, partition: GLOBAL_PARTITION, definition: command.partType };
  working[typeId] = type;
  touch(typeId);
  return type;
}

/** Instance values the new type still accepts. A name the new type doesn't have is dropped. */
function valuesForType(def: PartTypeElement["definition"], values: Readonly<Record<string, ParamValue>>): Record<string, ParamValue> {
  const next: Record<string, ParamValue> = {};
  for (const [name, value] of Object.entries(values)) {
    if (instanceValueIssues(def, { [name]: value }).some((issue) => issue.field === name)) continue;
    next[name] = value;
  }
  return next;
}

/**
 * Where a connected port lands on the new type: the same connector id when
 * the new type has it, otherwise the one connector of the same domain.
 * Refuses when a connection would have nowhere to go.
 */
function portRemap(before: readonly ResolvedConnector[], after: readonly ResolvedConnector[], used: readonly string[], part: PartInstance, typeName: string): Map<string, string> {
  const map = new Map<string, string>();
  const taken = new Set<string>();
  const pending: ResolvedConnector[] = [];
  const name = part.mark || part.id;
  for (const port of used) {
    const old = before.find((c) => c.id === port);
    const same = after.find((c) => c.id === port && (!old || c.domain === old.domain));
    if (same) {
      map.set(port, port);
      taken.add(port);
    } else if (old) pending.push(old);
    else refuse("has_dependents", `${name} is connected at ${port}, which ${typeName} doesn't have. Disconnect it first.`, [part.id]);
  }
  for (const old of pending) {
    const hits = after.filter((c) => c.domain === old.domain && !taken.has(c.id));
    const hit = hits.length === 1 ? hits[0] : undefined;
    if (!hit) {
      const where = hits.length === 0 ? `no ${old.domain} connector` : `more than one ${old.domain} connector`;
      refuse("has_dependents", `${name} is connected at ${old.label}, and ${typeName} has ${where} to move that connection to. Disconnect it first.`, [part.id]);
    }
    map.set(old.id, hit.id);
    taken.add(hit.id);
  }
  return map;
}

function remapRecord<T>(rec: Readonly<Record<string, T>> | undefined, map: Map<string, string>): Record<string, T> | undefined {
  if (!rec) return undefined;
  const out: Record<string, T> = {};
  for (const [key, value] of Object.entries(rec)) out[map.get(key) ?? key] = value;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The other end of a run, so its back-pointer names the part's new connector. */
function retargetRun(el: BimElement, partId: ElementId, newPort: string): BimElement | null {
  if (el.kind === "run_segment") {
    let changed = false;
    const links = { ...el.links };
    for (const end of ["start", "end"] as const) {
      const link = links[end];
      if (link?.elementId === partId && link.port !== newPort) {
        links[end] = { elementId: link.elementId, port: newPort };
        changed = true;
      }
    }
    return changed ? { ...el, links } : null;
  }
  if (el.kind === "run_fitting") {
    let changed = false;
    const ports = el.ports.map((p) => {
      if (p.link?.elementId !== partId || p.link.port === newPort) return p;
      changed = true;
      return { ...p, link: { elementId: p.link.elementId, port: newPort } };
    });
    return changed ? { ...el, ports } : null;
  }
  return null;
}

/**
 * Point `parts` at `type` in a working copy: each keeps its place, mark and
 * connections, and the runs and service links joined to it follow a moved
 * connector. Refuses a part of another category, a required value the new
 * type needs, a connection with nowhere to go, or a source serving more
 * positions than the new type has. Returns the parts that changed (a part
 * already of that type is left alone). Sizes are not checked here: the edit's
 * final validation refuses a connector that no longer fits its run.
 */
export function retypeParts(reader: TrackedReader, working: Record<string, BimElement>, touch: (id: ElementId) => void, parts: readonly PartInstance[], type: PartTypeElement): PartInstance[] {
  const wrong = parts.find((part) => {
    const current = reader.get(part.typeId);
    return current.kind === "part_type" && current.definition.category !== type.definition.category;
  });
  if (wrong) {
    const current = reader.get(wrong.typeId);
    const from = current.kind === "part_type" ? current.definition.category.replace(/_/g, " ") : "its category";
    refuse("invalid_value", `${wrong.mark || wrong.id} is ${from}; ${type.definition.typeName} is ${type.definition.category.replace(/_/g, " ")}. Change it to a type in the same category.`, [wrong.id, type.id]);
  }
  const changing = parts.filter((part) => part.typeId !== type.id);
  for (const part of changing) {
    const current = requireKind(reader.get(part.typeId), "part_type");
    const values = valuesForType(type.definition, part.values);
    const missing = instanceValueIssues(type.definition, values)[0];
    if (missing) refuse("invalid_value", `${part.mark || part.id}: ${missing.message}`, [part.id]);
    const before = resolveConnectors(current.definition, part.values);
    const after = resolveConnectors(type.definition, values);
    const used = [...Object.keys(part.links ?? {}), ...Object.keys(part.served ?? {})];
    const remap = portRemap(before, after, used, part, type.definition.typeName);
    const afterIds = new Set(after.map((c) => c.id));
    const intakes = part.intakes ? Object.fromEntries(Object.entries(part.intakes).filter(([id]) => afterIds.has(id))) : undefined;
    const connectorDispositions = part.connectorDispositions ? Object.fromEntries(Object.entries(part.connectorDispositions).filter(([id]) => afterIds.has(id))) : undefined;
    const { links: _links, served: _served, intakes: _intakes, connectorDispositions: _connectorDispositions, clearances: _clearances, supportedRunId: _support, positionId: _positionId, values: _values, typeId: _typeId, ...rest } = part;
    const nextLinks = remapRecord(part.links, remap);
    const nextServed = remapRecord(part.served, remap);
    const next: PartInstance = {
      ...rest,
      typeId: type.id,
      values,
      ...(nextLinks ? { links: nextLinks } : {}),
      ...(nextServed ? { served: nextServed } : {}),
      ...(intakes && Object.keys(intakes).length > 0 ? { intakes } : {}),
      ...(connectorDispositions && Object.keys(connectorDispositions).length > 0 ? { connectorDispositions } : {}),
    };
    for (const [oldPort, ref] of Object.entries(part.links ?? {})) {
      const newPort = remap.get(oldPort) ?? oldPort;
      if (newPort === oldPort) continue;
      const other = working[ref.elementId];
      const updated = other ? retargetRun(other, part.id, newPort) : null;
      if (updated) {
        working[updated.id] = updated;
        touch(updated.id);
      }
    }
    for (const [oldPort, linkId] of Object.entries(part.served ?? {})) {
      const newPort = remap.get(oldPort) ?? oldPort;
      const link = working[linkId];
      if (link?.kind !== "service_link") continue;
      const members = link.members.map((m) => (m.elementId === part.id && m.connector === oldPort ? { ...m, connector: newPort } : m));
      if (members.some((m, i) => m.connector !== link.members[i]?.connector)) {
        working[link.id] = { ...link, members };
        touch(link.id);
      }
    }
    working[part.id] = next;
    touch(part.id);
    const info = sourceTradeOf(working, next)?.info;
    if (!info) continue;
    for (const linkId of part.feeds ?? []) {
      const link = working[linkId];
      if (link?.kind !== "service_link" || link.source.elementId !== part.id) continue;
      const positions = info.spaces === "none" ? [] : link.source.positions;
      if (typeof info.spaces === "number") {
        const spaces = info.spaces;
        const over = positions.find((p) => p > spaces);
        if (over !== undefined) refuse("invalid_value", `${part.mark || part.id} serves position ${over}, and ${type.definition.typeName} has ${spaces}. Move what it serves off those positions first.`, [part.id, link.id]);
      }
      if (link.source.port !== info.port || positions.length !== link.source.positions.length) {
        working[link.id] = { ...link, source: { ...link.source, port: info.port, positions } };
        touch(link.id);
      }
    }
  }
  return changing;
}
