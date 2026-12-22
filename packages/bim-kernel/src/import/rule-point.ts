import type { UnitSystem } from "../display-units";
import type { MeshFileInfo } from "../part-model/mesh-file";
import { defineExtensionPoint } from "../packs/contract";
import type { ObjectClass } from "../registry/types";
import type { BimElement, ElementId, Level, ParamValue, Partition } from "../types";
import type { HostFromShape } from "./host-from-shape";
import { KERNEL_IMPORT_RULES } from "./rules";
import type { ImportGroup, ImportJoin, ImportPort, ImportProduct, ImportRuleResult } from "./types";

/**
 * How a class's instances come in from a linked model (contract 1.7.0,
 * `kernel.ifc_import_rule` v1). The importer never decides what a product
 * becomes: it finds the class whose IFC home the product matches (the
 * reverse class map) and asks that class's rule. A class names its rule in
 * `ifc.import.rule`; without one it takes the rule registered for the kind it
 * recognises (`forKinds`). The kernel's rules read only geometry and the
 * class's own recognition fields, so any trade's class of those kinds comes
 * in with no kernel or importer edit, and an add-on registers rules for its
 * own kinds or classes the same way.
 *
 * A group of the file (a system, a zone, a served-from link) finds its class
 * the same way, by the class's IFC home, and comes in through that class's
 * rule when the rule converts groups (`convertGroup`). Groups are asked after
 * every product, so a group's rule can name the records its members became.
 */
export interface ImportRuleContext {
  /** The destination model's display units for human-readable report notes and reasons. */
  readonly units?: UnitSystem;
  /** The class the product resolved to. */
  readonly cls: ObjectClass;
  /** Fields the class's recognition fixes (`openingType`, `domain`, `classId`…), to write on the record. */
  readonly fields: Readonly<Record<string, string | number | boolean>>;
  /** The class's `ifc.import.options`. */
  readonly options: Readonly<Record<string, string | number | boolean>>;
  /** The element id a product (and an optional suffix for a second record) becomes. Stable for a source. */
  idFor(sourceId: string, suffix?: string): ElementId;
  /** The level the product's storey maps to (the nearest level when it has none). */
  level(product: ImportProduct): Level | null;
  /** The mapped level of a stated storey, without a fallback to the product's own level. */
  levelForStorey?(sourceId: string): Level | null;
  /** The level (the model's, or one this import adds) nearest a height, within `withinMm` of it; null: none. Absent: the rule can't ask. */
  levelAt?(elevationMm: number, withinMm: number): Level | null;
  /** Where a record of this class on that level lives. */
  partition(level: Level): Partition;
  /** A record another product already became in this import (a door's host wall), or an element of the model. */
  converted(sourceId: string): BimElement | null;
  /** A product of the file by its id (the element a door's opening is cut in), to name it in a reason. Null: the reader left it out. */
  product?(sourceId: string): ImportProduct | null;
  /**
   * What the file joins a connection point to: each far point with the product it is on (a fitting reads the runs
   * its openings join). Empty when the file joins it to nothing; a far point on a product the reader left out is
   * skipped. Whether that product converted is `converted(join.product.sourceId)`; when it became a part,
   * `join.connector` is the id of the part's connector at that point.
   */
  joinedTo(port: ImportPort): readonly ImportJoin[];
  /**
   * Every product of the file that has this product's type, itself among them, in the file's order: what a type
   * made here must hold for all of them. A product with no type is alone.
   */
  sameType(product: ImportProduct): readonly ImportProduct[];
  /** A group the file assigns products to (a distribution system). */
  group(sourceId: string): ImportGroup | null;
  /** A record several products share (their type, their system), made once per key. */
  shared<T extends BimElement>(key: string, make: () => T | string): T | string;
  /** Values the registry maps from the product's IFC attributes or property sets (`ifc` homes on the class's fields), by parameter key. */
  values(product: ImportProduct): Readonly<Record<string, ParamValue>>;
  /**
   * Whether the file says the product is the class it resolved to, rather than `recognisedAs` (the class recognition
   * gives its record without one written on it): the file names that class on the product, or the product carries a
   * value only that class has. A subclass can share its parent's IFC entity and predefined type, which other tools
   * write for any of them, so a rule writes a subclass only when this holds. Absent: only a class the file names counts.
   */
  saysClass?(product: ImportProduct, recognisedAs: string | null): boolean;
  /** What every record remembers: the GlobalId and the linked model version. */
  provenance(product: ImportProduct): { readonly ifcGlobalId: string; readonly ifcReferenceId?: string; readonly source: string };
  /** A note for the report, once per text. */
  note(text: string): void;
  /**
   * Keep a mesh file a part's shape names (`part-model/mesh-file.ts`): the plan adds its `mesh_file` record once
   * (none when the model has it already) and hands its bytes to the caller to store before landing
   * (`IfcImportPlan.meshFiles`). Returns null once it is kept (its record's id is `meshFileId`), or why it can't be. Absent: this import can't keep
   * mesh files, so a mesh-shaped product stays linked.
   */
  meshFile?(file: { readonly info: MeshFileInfo; readonly bytes: Uint8Array }): string | null;
  /**
   * The one wall a door or window the file doesn't link to a wall sits inside, found from where it is
   * (`host-from-shape.ts`), or why there is none. Absent: hosts are only read from the file.
   */
  hostFromShape?(product: ImportProduct): HostFromShape;
  /**
   * The doors and windows in a wall: those the file links to it, and those the file links to no wall that sit inside
   * it. Absent: none are known.
   */
  openingsIn?(wall: ImportProduct): readonly ImportProduct[];
  /** Explicit fills of this host whose classes opt into measuring frame depth. */
  readonly depthFills?: readonly ImportProduct[];
}

/** What a rule that converts a group is given: the class the group resolved to, and the plan so far. */
export interface ImportGroupContext {
  /** The class the group resolved to. */
  readonly cls: ObjectClass;
  /** Fields the class's recognition fixes, to write on the record. */
  readonly fields: Readonly<Record<string, string | number | boolean>>;
  /** The class's `ifc.import.options`. */
  readonly options: Readonly<Record<string, string | number | boolean>>;
  /** The element id a group (and an optional suffix for a second record) becomes. Stable for a source. */
  idFor(sourceId: string, suffix?: string): ElementId;
  /** A product of the file by its id (one of the group's members), to name it in a reason. Null: the reader left it out, or it isn't a product. */
  product(sourceId: string): ImportProduct | null;
  /** The record a product became in this import, or null when it stays on the linked model. */
  converted(sourceId: string): BimElement | null;
  /** A record of the plan as it stands (a converted part's type), or one the model already has. */
  record(id: ElementId): BimElement | undefined;
  /**
   * The connector a converted part's port became, by the product's and the port's ids in the file. Null: that port
   * didn't become a connector here, or the part's rule doesn't say. Absent: this context can't tell.
   */
  connectorOf?(productSourceId: string, portId: string): string | null;
  /**
   * Values the file gives, in the group's property sets, for the class's fields that a command writes (a field
   * whose `ifc` home is that set and property, and whose writer is `command`): each with the command's argument
   * for it and the field's label. A number is in the field's unit; `value` is null when the file gives a number
   * whose unit couldn't be read, so a rule never takes it for one in another unit.
   */
  written(group: ImportGroup, command: string): readonly ImportWrittenValue[];
  /** What every record remembers: the group's GlobalId and the linked model version. */
  provenance(group: ImportGroup): { readonly ifcGlobalId: string; readonly ifcReferenceId?: string; readonly source: string };
  /** A note for the report, once per text. */
  note(text: string): void;
  /**
   * Keep a mesh file a part's shape names (`part-model/mesh-file.ts`): the plan adds its `mesh_file` record once
   * (none when the model has it already) and hands its bytes to the caller to store before landing
   * (`IfcImportPlan.meshFiles`). Returns null once it is kept (its record's id is `meshFileId`), or why it can't be. Absent: this import can't keep
   * mesh files, so a mesh-shaped product stays linked.
   */
  meshFile?(file: { readonly info: MeshFileInfo; readonly bytes: Uint8Array }): string | null;
}

/** A value the file gives for a field a command writes (`ImportGroupContext.written`). */
export interface ImportWrittenValue {
  /** The command's argument the field is written through (a path into the command, `a.b`). */
  readonly argument: string;
  /** What a person calls the field. */
  readonly label: string;
  readonly value: ParamValue | null;
}

export interface ImportRuleDef {
  /** `kernel.<name>` for the kernel's; `<pack>.<name>` for an add-on's. */
  readonly id: string;
  readonly label: string;
  /** Classes recognised as these element kinds take this rule unless they name another. */
  readonly forKinds?: readonly string[];
  /** Lower runs first (hosts before what they host). Absent: 10. */
  readonly order?: number;
  convert(product: ImportProduct, ctx: ImportRuleContext): ImportRuleResult;
  /**
   * Set on a rule that converts a group of the file: the records the group becomes, or why it wasn't brought in
   * (the report names the group with that reason). A record that names other records (a served-from link's source
   * and members) is written here alone; the plan then writes the names back on those records, or leaves the record
   * out and says why. Absent: the rule converts products only, and a group of its class is
   * named in the report as not brought in.
   */
  convertGroup?(group: ImportGroup, ctx: ImportGroupContext): ImportRuleResult;
}

export const IFC_IMPORT_RULE_POINT = defineExtensionPoint<ImportRuleDef>({
  id: "kernel.ifc_import_rule",
  version: 1,
  label: "IFC import rules",
  idOf: (rule) => rule.id,
  builtins: () => KERNEL_IMPORT_RULES,
});

/** Problems with import-rule rows, in words (pack conformance). */
export function importRuleRowProblems(items: readonly ImportRuleDef[]): string[] {
  const out: string[] = [];
  for (const item of items) {
    if (item.label.trim().length === 0) out.push(`import rule ${item.id} has no label`);
    if (item.order !== undefined && !Number.isFinite(item.order)) out.push(`import rule ${item.id} has an order that isn't a number`);
  }
  return out;
}
