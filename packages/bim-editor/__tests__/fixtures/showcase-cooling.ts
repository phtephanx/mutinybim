// SPDX-License-Identifier: Apache-2.0
import { elementsOfKind, loadAnchorOf, type ModelState } from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";

/** Independent room takeoff from the Showcase plans in m². Check both displays
 * against the saved combined room peaks, which can change when the design day changes. */
const rooms = [
  ["sp-102", 11.701638], ["sp-103", 41.620318], ["sp-104", 50.958506], ["sp-105", 6.270498],
  ["sp-201", 35.115886], ["sp-202", 11.701638], ["sp-203", 41.620318],
] as const;

export function showcaseCooling(model: ModelState) {
  const loads = elementsOfKind(model.elements, "load_point");
  return rooms.map(([id, area]) => {
    const totals = loads.flatMap((load) => {
      const anchor = loadAnchorOf(load);
      if (anchor.kind !== "space" || anchor.id !== id) return [];
      return (load.values.custom ?? []).filter((value) => value.name === "hvac.cooling_total");
    });
    const [total] = totals;
    if (totals.length !== 1 || !total || total.unit !== "W" || !(total.value > 0)) {
      throw new Error(`Expected exactly one cooling peak in watts for ${id}`);
    }
    const btuh = convert(total.value, "W", "Btu/h");
    const areaFt2 = convert(area, "m2", "ft2");
    return { id, btuh, areaFt2, density: btuh / areaFt2 };
  });
}
