// SPDX-License-Identifier: Apache-2.0
import { linkedAuthoringTool, linkedToolDisplayName, type LinkedAuthoringEvidence } from "@permitzip/bim-kernel/linked-authoring-tool";

/**
 * Which program wrote a linked IFC file, and what to tell a person who finds
 * an element of it with no properties. The advice names that program ("Export
 * it again from Archicad"), never Revit by default: a file from any other
 * tool would send the person to a program they don't use. When the file
 * doesn't say, the advice is neutral ("from the program that made it").
 *
 * The evidence is what the file states: the full name of each IfcApplication
 * it names (the owning application of its objects) and, from its FILE_NAME
 * header, only the originating system. The header's other strings (the
 * file's own name, its author, organization, preprocessor and authorization)
 * don't say which program made the file, so they are never read.
 */

export type IfcAuthoringEvidence = LinkedAuthoringEvidence;

/** Match a product and its optional version/locale, never a filename or the target of an export utility. */
const product = (body: string) => new RegExp(`^(?:${body})®?(?:[ -]v?\\d+(?:\\.\\d+)*)?(?: \\([a-z]{2,4}\\))?$`, "iu");
const KNOWN_TOOLS: readonly (readonly [string, RegExp])[] = [
  ["Revit", product(String.raw`(?:autodesk®? )?revit(?: (?:architecture|structure|mep|lt))?`)],
  ["Archicad", product("(?:graphisoft )?archicad")],
  ["Tekla Structures", product("(?:trimble )?tekla structures")],
  ["Vectorworks", product("vectorworks(?: architect| landmark| spotlight| designer)?")],
  ["Allplan", product("(?:nemetschek )?allplan")],
  ["Bonsai", product("bonsai|blenderbim(?: add-on)?")],
  ["MutinyBIM", product("mutinybim")],
];

// Only in FILE_NAME's originating system. An application called "Exporter" is not evidence of Revit.
const REVIT_EXPORTER = /^\d+(?:\.\d+){3} - Exporter \d+(?:\.\d+){3} - (?:Default|Alternate) UI(?: \d+(?:\.\d+){3})?$/i;

/** The programs this module names the usual way; any other name is the file's own and is quoted. */
export const KNOWN_IFC_AUTHORING_TOOLS: readonly string[] = KNOWN_TOOLS.map(([name]) => name);

export function ifcAuthoringTool(evidence: IfcAuthoringEvidence): string | null {
  return linkedAuthoringTool(evidence, (name, source) => {
    if (source === "header" && REVIT_EXPORTER.test(name)) return "Revit";
    return KNOWN_TOOLS.find(([, re]) => re.test(name))?.[0] ?? null;
  });
}

/** A FILE_NAME time stamp: ISO 8601, date and time. */
const TIME_STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/**
 * FILE_NAME's originating system from Fragments' `names` metadata. Fragments
 * flattens the header's lists and drops `$` fields, so the originating system
 * is only where it belongs (the 6th string) when the header has the shape real
 * exports write: seven strings (one author, one organization) with the time
 * stamp second. Any other shape gives none, so a file's own name, author or
 * organization can never stand in for its program. Only the originating
 * system is read: it is where exports name themselves, and a dropped
 * preprocessor would move the organization into the preprocessor's place.
 */
export function ifcHeaderProgram(names: readonly string[]): { originatingSystem: string | null } {
  if (names.length !== 7 || !TIME_STAMP.test(names[1] ?? "")) return { originatingSystem: null };
  return { originatingSystem: names[5] ?? null };
}

export interface LinkedPropertiesAdvice {
  readonly title: string;
  readonly body: string;
}

/** What the properties view says about a linked element with no properties, for the program that wrote its file (null: unknown). */
export function linkedPropertiesAdvice(tool: string | null): LinkedPropertiesAdvice {
  if (tool === "Revit") {
    return {
      title: "No Revit parameters on this element",
      body: "Export it again from Revit to see type and instance values here.",
    };
  }
  const name = linkedToolDisplayName(tool);
  const from =
    name === null ? "the program that made it"
    : KNOWN_IFC_AUTHORING_TOOLS.includes(name) ? name
    : `the program that made it (the file names it “${name}”)`;
  return {
    title: "No properties on this element",
    body: `Export it again from ${from}, with property sets included, to see type and instance values here.`,
  };
}
