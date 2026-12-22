// SPDX-License-Identifier: Apache-2.0
import type { SectionParameterRow } from "@permitzip/bim-pack/runtime";
import { to } from "@permitzip/bim-units";
import { blockoutsProblem, parseBlockouts } from "./blockouts";
import { parseHssDesignation } from "./hss-designation";
import { STRUCT_KEYS } from "./frame";
import { isPrecastSection, memberSectionNamed, sectionProblem, WIDE_FLANGE_SECTIONS } from "./sections";
import { doubleTeeOfWidth, precastFamiliesText } from "./sections-precast";

/**
 * `struct.section` is authoritative on a column or beam: setting it with
 * `set_element_values` redraws the member from the catalogue in the same edit
 * (`kernel.section_parameter`), so a re-sectioned column is never a PC24X36
 * drawn 24 x 24. A precast member is drawn as its section's overall box; a
 * steel member as its flange width by its depth. A precast class takes only
 * a precast section and a steel class only a wide flange; a section the
 * catalogue lacks, or one for the other member, is refused in words listing
 * the families the member can take. A wide flange the catalogue lacks is taken
 * with its own dimensions beside it (`struct.section_definition`). A double tee keeps a flange width set
 * with it (`struct.flange_width`, checked against the tee). A steel column
 * also takes a rectangular or square HSS ("HSS8X8X1/2"), drawn as its
 * outside B by Ht box; a round HSS is refused.
 */
export const STRUCT_SECTION_PARAMETER: SectionParameterRow = {
  key: STRUCT_KEYS.section,
  label: "Member section",
  detailKeys: [STRUCT_KEYS.sectionDefinition],
  resolve({ kind, classId, value, values, name }) {
    if (typeof value !== "string" || value.trim() === "") return `${name}: a section is a designation such as "W16X26", "PC24X36" or "12DT30".`;
    const hss = parseHssDesignation(value);
    if (hss) {
      if (kind !== "column" || classId === `struct.${kind}_precast`) return `${name}: ${hss.designation} is a steel tube; only a steel column takes an HSS section.`;
      if (hss.shape !== "HSS_RECT") return `${name}: ${hss.designation} is a round HSS; a column takes a rectangular or square HSS (HSS8X8X1/2) or a wide flange.`;
      return { name: hss.designation, widthMm: hss.bf * 25.4, depthMm: hss.d * 25.4 };
    }
    const definition = values[STRUCT_KEYS.sectionDefinition];
    const problem = sectionProblem(value, kind, definition);
    if (problem) return `${name}: ${problem}`;
    const sec = memberSectionNamed(value, definition);
    if (!sec) return `${name}: "${value}" isn't a section in the Structural catalogue.`;
    if (classId === `struct.${kind}_precast` && !isPrecastSection(sec)) {
      return `${name} is a precast concrete ${kind}, and ${sec.id} is a steel section. A precast ${kind} takes ${precastFamiliesText(kind)}.`;
    }
    if (classId === `struct.${kind}_steel` && isPrecastSection(sec)) {
      return `${name} is a steel ${kind}, and ${sec.id} is a precast concrete section. A steel ${kind} takes a wide-flange section (${WIDE_FLANGE_SECTIONS.map((s) => s.id).join(", ")}).`;
    }
    if (!isPrecastSection(sec)) return { name: sec.id, widthMm: to(sec.flangeWidth, "mm"), depthMm: to(sec.depth, "mm") };
    const flangeWidth = values[STRUCT_KEYS.flangeWidth];
    let sized = sec;
    if (flangeWidth !== undefined) {
      const tee = typeof flangeWidth === "number" && sec.family === "double_tee" ? doubleTeeOfWidth(sec, flangeWidth) : `${sec.id} isn't a double tee, so it has no flange width; clear ${STRUCT_KEYS.flangeWidth} in the same edit.`;
      if (typeof tee === "string") return `${name}: ${tee}`;
      sized = tee;
    }
    const cuts = values[STRUCT_KEYS.blockouts];
    if (kind === "beam" && cuts !== undefined) {
      const list = parseBlockouts(cuts);
      if (!list) return `${name}: clear the invalid blockouts before changing section.`;
      // Changing section leaves the span alone. Check the new profile over the full extent of the cuts.
      const extentMm = Math.max(0, ...list.map((cut) => cut.alongMm + cut.lengthMm / 2));
      const conflict = blockoutsProblem(sized, extentMm, list, undefined, name);
      if (conflict) return `${name}: ${sec.id} cannot keep these blockouts. ${conflict} Clear or resize the blockouts first.`;
    }
    return { name: sec.id, widthMm: to(sized.width, "mm"), depthMm: to(sized.depth, "mm") };
  },
};
