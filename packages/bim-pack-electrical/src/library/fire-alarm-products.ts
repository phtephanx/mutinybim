import { productBody, productOption, type LibraryEntry, type PartConnector } from "@permitzip/bim-kernel";
import { FIRE_ALARM_OUTPUT_TYPE, FIRE_ALARM_MEMBER_CONNECTOR, FIRE_ALARM_CIRCUIT_TYPES_PARAM, type FireAlarmCircuitType } from "../fire-alarm/model";
import { ELECTRICAL_MATERIAL as mat } from "../materials";

const inch = 25.4;
const sheet = (id: string) => "https://www.pottersignal.com/product/datasheet/" + id + ".pdf";

// Wiring groups at the enclosure, not knockout locations or additional AC loads.
function port(id: string, label: string, position: PartConnector["position"], flowDirection: PartConnector["flowDirection"], ceiling = false): PartConnector {
  return {
    id, label, position, flowDirection, domain: "electrical", systemKind: "fire_alarm",
    shape: "none", direction: ceiling ? [0, 0, 1] : [0, -1, 0],
  };
}

/** Preserve the published envelope. The seam between cover and body is schematic. */
function enclosure(width: number, height: number, depth: number, material: string, cover: string) {
  const body = productBody();
  body.box(material, 0, -depth / 8, 0, width, 3 * depth / 4, height);
  body.box(cover, 0, 3 * depth / 8, 0, width, depth / 4, height);
  return body.geometry;
}

export function fireAlarmProducts(starters: readonly LibraryEntry[]): LibraryEntry[] {
  const starter = (name: string) => {
    const base = starters.find(row => row.id === "builtin:fire-alarm-" + name + "@1");
    if (!base) throw new Error("Missing fire alarm starter: " + name);
    return base;
  };
  const common = { manufacturer: "Potter", retainBase: true };
  const circuit = (kind: FireAlarmCircuitType) => ({ [FIRE_ALARM_CIRCUIT_TYPES_PARAM]: kind });
  const metal = mat.switchgearAnsi61;
  const housing = mat.luminaireHousing;
  const panelDepth = 3.875 * inch;
  const output = (id: string, label: string, x: number, kind: FireAlarmCircuitType): PartConnector => ({
    ...port(id, label, [x, -panelDepth / 2, 0], kind === "SLC" ? "bidirectional" : "out"),
    values: { [FIRE_ALARM_OUTPUT_TYPE]: kind },
  });
  const pullDepth = 1.75 * inch;
  const hornDepth = 1.18 * inch;
  const detector = productBody();
  detector.cylinder(housing, 0, 0, 6, 50, 24);
  detector.cylinder("architecture.charcoal_metal", 0, 0, -12, 44, 12);
  return [
    productOption(starter("control-panel"), {
      ...common, model: "AFC-50", sheet: sheet("8830133_AFC-50"), material: metal,
      reference: "16 × 17 × 3⅞ in cabinet. One PAD addressable loop and two notification circuits. Check the shared supply budget separately.",
      geometry: enclosure(16 * inch, 17 * inch, panelDepth, metal, "architecture.charcoal_metal"),
      connectors: [
        output("slc", "PAD SLC", -4 * inch, "SLC"),
        output("nac1", "NAC 1", 0, "NAC"),
        output("nac2", "NAC 2", 4 * inch, "NAC"),
      ],
    }),
    productOption(starter("smoke-detector"), {
      ...common, model: "PAD300-PD", sheet: sheet("8830216_PAD300-PD"), material: housing,
      reference: "Photoelectric head only, Ø100 × 36 mm. Select and coordinate the detector base separately. One PAD loop address.",
      geometry: detector.geometry, values: circuit("SLC"),
      connectors: [port(FIRE_ALARM_MEMBER_CONNECTOR, "PAD SLC via base", [0, 0, 18], "bidirectional", true)],
    }),
    productOption(starter("pull-station"), {
      ...common, model: "PAD100-PSDA", sheet: sheet("8830097_PAD100-PSSA-PSDA"), material: housing,
      reference: "Dual-action addressable station, 3¼ × 4¾ × 1¾ in. Indoor single-gang mounting. One PAD loop address.",
      geometry: enclosure(3.25 * inch, 4.75 * inch, pullDepth, housing, "architecture.charcoal_metal"),
      values: circuit("SLC"), connectors: [port(FIRE_ALARM_MEMBER_CONNECTOR, "PAD SLC", [0, -pullDepth / 2, 0], "bidirectional")],
    }),
    productOption(starter("horn-strobe"), {
      ...common, model: "PE-HSR", sheet: sheet("8830229_PE_Horns_Strobes"), material: housing,
      reference: "Wall horn/strobe 4871006, 2.76 × 4.79 × 1.18 in without trim plate. Set output and current together from the selected operating mode.",
      geometry: enclosure(2.76 * inch, 4.79 * inch, hornDepth, housing, mat.luminaireDiffuser),
      values: circuit("NAC"), connectors: [port(FIRE_ALARM_MEMBER_CONNECTOR, "NAC", [0, -hornDepth / 2, 0], "in")],
    }),
  ];
}
