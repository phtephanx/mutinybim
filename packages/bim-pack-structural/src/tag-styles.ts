import type { TagStylePresetRow } from "@permitzip/bim-pack/runtime";

/**
 * Tag style presets for beams, columns and footings. They are offered in Tag
 * styles › Start from and by `bim_save_tag_style`; none is a default, so a
 * model draws exactly as before until someone picks one (Phase 6 decides
 * defaults). Every optional part sits in a `[ … ]` group, so it drops with no
 * gap when its field has no value.
 */
export const STRUCTURAL_TAG_PRESETS: readonly TagStylePresetRow[] = [
  {
    id: "structural.beam_size_camber",
    rank: 10,
    preset: {
      id: "structural.beam_size_camber",
      name: "Beam size and camber",
      trade: "structural",
      description: "The beam's section, then its camber when one is set (W14X22 C=3/4\"). Nothing prints for a camber that isn't set.",
      lines: ['{struct.section}[ C={struct.camber}"]'],
      appliesTo: ["beam"],
      orientation: "along",
      box: "none",
    },
  },
  {
    id: "structural.column_section",
    rank: 20,
    preset: {
      id: "structural.column_section",
      name: "Column section",
      trade: "structural",
      description: "The column's mark and section, one per line. A line with no value drops, with no gap.",
      lines: ["{mark}", "{struct.section}"],
      appliesTo: ["column"],
      box: "none",
    },
  },
  {
    id: "structural.footing_mark",
    rank: 30,
    preset: {
      id: "structural.footing_mark",
      name: "Footing mark",
      trade: "structural",
      description: "The footing's mark (F1).",
      lines: ["{mark}"],
      appliesTo: ["footing"],
      box: "none",
    },
  },
  {
    id: "structural.foundation_type_mark",
    rank: 40,
    preset: {
      id: "structural.foundation_type_mark",
      name: "Foundation type mark",
      trade: "structural",
      description: "The foundation type's mark (F5.0, F5.0A, CF5.0-2.5, PD1, P1). An element with no type prints the mark typed on it.",
      lines: ["{fnd.tag_mark}"],
      appliesTo: ["footing"],
      box: "none",
    },
  },
];
