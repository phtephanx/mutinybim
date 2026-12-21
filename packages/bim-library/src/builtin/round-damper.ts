// SPDX-License-Identifier: Apache-2.0
import type { PartTypeDefinition, SystemKind } from "@permitzip/bim-kernel";

export type DamperKind = "volume" | "fire" | "smoke" | "fire_smoke" | "backdraft";

export const DAMPER_LABELS: Readonly<Record<DamperKind, { readonly family: string; readonly code: string; readonly lengthMm: number }>> = {
  volume: { family: "Volume damper", code: "VD", lengthMm: 150 },
  fire: { family: "Fire damper", code: "FD", lengthMm: 200 },
  smoke: { family: "Smoke damper", code: "SD", lengthMm: 250 },
  fire_smoke: { family: "Combination fire/smoke damper", code: "FSD", lengthMm: 300 },
  backdraft: { family: "Backdraft damper", code: "BDD", lengthMm: 150 },
};

/** Positive Z is up, negative Z is down. Zero keeps the existing level family and its pinned ID. */
export function roundDamperType(kind: DamperKind, diameterMm: number, systemKind: SystemKind, direction: -1 | 0 | 1) {
  const meta = DAMPER_LABELS[kind];
  const L = meta.lengthMm;
  // The cylinder, symbol and connector pair share one editable type length.
  const end = (sign: number) => ({ param: "length", scale: sign * 0.5 });
  const position = (sign: number): PartTypeDefinition["connectors"][number]["position"] =>
    direction ? [0, 0, end(direction * sign)] : [end(sign), 0, 0];
  const axis = (value: number): [number, number, number] => direction ? [0, 0, direction * value] : [value, 0, 0];
  const dIn = Math.round((diameterMm / 25.4) * 10) / 10;
  const typeId = `mutiny.damper.${kind}.r${Math.round(diameterMm)}` + (direction ? `.${systemKind}.${direction > 0 ? "up" : "down"}.${diameterMm}` : "");
  const definition: PartTypeDefinition = {
    familyName: meta.family,
    typeName: `${dIn}" round` + (direction ? (direction > 0 ? " up" : " down") : ""),
    category: "duct_accessory",
    description: `Inline ${meta.family.toLowerCase()} sized to match ${dIn}" round duct.`,
    typeParams: [
      { name: "length", label: "Length", kind: "length", unit: "mm", min: 50 },
      { name: "diameter", label: "Diameter", kind: "length", unit: "mm", min: 50 },
      { name: "damper_kind", label: "Damper kind", kind: "text" },
    ],
    typeValues: { length: L, diameter: diameterMm, damper_kind: kind },
    instanceParams: [],
    connectors: [
      { id: "in", label: "Inlet", domain: "duct", systemKind, position: position(-1), direction: axis(-1), shape: "round", diameter: { param: "diameter" }, endType: "mechanical.slip", flowDirection: "in" },
      { id: "out", label: "Outlet", domain: "duct", systemKind, position: position(1), direction: axis(1), shape: "round", diameter: { param: "diameter" }, endType: "mechanical.slip", flowDirection: "out" },
    ],
    geometry: [
      { kind: "cylinder", center: [0, 0, 0], radius: { param: "diameter", scale: 0.5 }, height: { param: "length" }, axis: direction ? "z" : "x" },
    ],
    symbol: direction ? [
      { kind: "circle", center: [0, 0], radius: { param: "diameter", scale: 0.5 } },
      { kind: "line", from: [{ param: "diameter", scale: -0.5 }, 0], to: [{ param: "diameter", scale: 0.5 }, 0] },
    ] : [
      { kind: "rect", center: [0, 0], size: [{ param: "length" }, { param: "diameter" }] },
      { kind: "line", from: [end(-1), { param: "diameter", scale: -0.5 }], to: [end(1), { param: "diameter", scale: 0.5 }] },
    ],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1" },
  };
  return { typeId, definition };
}
