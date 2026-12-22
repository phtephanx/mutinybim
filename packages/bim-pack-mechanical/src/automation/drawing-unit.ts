// SPDX-License-Identifier: Apache-2.0
import { composeCasingSchematic, type ParamValue, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { unitStatePoints } from "@permitzip/bim-pack-thermal";
import { unitAirBalance, type UnitAirBalance, type UnitDescription } from "../units/unit-description";
import { casingGlyphReachMm } from "../diagrams/casing-glyphs";
import type { Drawing } from "./drawing-paper";

/** Where one section landed on the drawing, for whatever is tagged to it. */
export interface UnitPictureSection {
  readonly id: string;
  readonly role: string;
  /** The main duct, the duct over it, or the leg between them. */
  readonly row: "main" | "upper" | "throat";
  /** Its centre, and the duct walls above and below it. */
  readonly x: number;
  readonly y: number;
  readonly top: number;
  readonly bottom: number;
  /** Where a leader starts: the duct wall, or the far side of the motor or detector that stands on it. */
  readonly lead: number;
  /** In the leg, the same to its right. */
  readonly right: number;
}
export interface UnitPicture {
  readonly sections: ReadonlyMap<string, UnitPictureSection>;
  /** Inside the supply opening, for a reading no section takes. */
  readonly supply: UnitPictureSection;
  /** The leg between the ducts. Null: one straight duct. */
  readonly throat: { readonly left: number; readonly right: number } | null;
  /** What the sheet says about the airflows, a line each. */
  readonly words: readonly { readonly text: string; readonly bold: boolean }[];
}

export interface UnitPictureInput {
  readonly def: PartTypeDefinition;
  readonly unit: UnitDescription;
  readonly values: Readonly<Record<string, ParamValue>>;
  /** Airflow summed from the return grilles. Null: not known. */
  readonly returnCfm: number | null;
  /** Airflow summed from the supply outlets the unit reaches. */
  readonly outlets: { readonly cfm: number | null; readonly count: number };
}

const FRAME = { left: 4, right: 496, upperRightAtPlenum: 408, upper: 96, lower: 201, casing: 32, end: 36 } as const;
const cfm = (value: number | null) => (value === null ? "MISSING" : Math.round(value).toLocaleString("en-US"));

/**
 * The unit as one duct, laid out from its own sections and links, in the look
 * of the first Building Automation flow sheet. A straight cooling unit, a gas
 * unit with an economizer and an electric heat unit with reheat and relief all
 * come out of the same call. The numbers are the unit's state points.
 */
export function drawUnitPicture(p: Drawing, input: UnitPictureInput): UnitPicture | null {
  const { def, unit } = input;
  const at = p.paper(FRAME.left, FRAME.lower);
  const plenum = unit.returnPath === "plenum";
  const drawn = composeCasingSchematic(def, {
    nodeId: p.nodeId,
    values: { ...def.typeValues, ...input.values },
    frame: { left: at.x, right: p.paper(FRAME.right, 0).x, ...(plenum ? { upperRight: p.paper(FRAME.upperRightAtPlenum, 0).x } : {}), upperY: p.paper(0, FRAME.upper).y, lowerY: at.y, casingMm: FRAME.casing * p.mm, endMm: FRAME.end * p.mm },
  });
  if ("refused" in drawn) {
    p.box(FRAME.left, 80, FRAME.right - FRAME.left, 137, "medium", true);
    p.text(250, 138, "COMPONENTS NOT LISTED", 6, "center", 480, true);
    p.text(250, 152, drawn.refused, 4.4, "center", 480);
    p.text(250, 163, "Add the unit's sections and links to its type, for example with parts.unitAirPath, to draw it here.", 4.4, "center", 480);
    return null;
  }
  p.items.push(...drawn.items);

  const sections = new Map<string, UnitPictureSection>();
  for (const [id, s] of drawn.sections) {
    const c = p.from(s.box.center);
    const row = s.row === "main" || s.row === "throat" ? s.row : "upper";
    const half = row === "throat" ? s.box.heightMm / 2 / p.mm : FRAME.casing / 2;
    const reach = casingGlyphReachMm(s.section) / p.mm;
    sections.set(id, { id, role: s.section.role, row, x: c.x, y: c.y, top: c.y - half, bottom: c.y + half, lead: c.y - half - reach, right: p.from(s.max).x + reach });
  }
  for (const point of unitStatePoints(def)) {
    const s = drawn.sections.get(point.sectionId);
    if (s) {
      const c = p.from(s.after);
      p.numbered(c.x, c.y, point.number);
    }
  }

  const air = unitAirBalance(unit, input.returnCfm);
  const stream = (x: number, y: number, tag: string, flow: number | null) => {
    p.text(x, y - 5, tag, 4.8, "center", 34, true);
    p.text(x, y + 6, cfm(flow), 4.4, "center", 34);
  };
  let supplyAt = { x: FRAME.right - 40, y: FRAME.lower as number };
  for (const o of drawn.openings) {
    const c = p.from(o.at);
    if (o.row === "main" && o.direction === "out") {
      stream(c.x - 32, c.y, "SA", air.supplyCfm);
      supplyAt = { x: c.x - 52, y: c.y };
    } else if (o.row === "main") {
      const outside = sections.get(o.sectionId)?.role === "intake";
      stream(c.x + 32, c.y, outside ? "OA" : "RA", outside ? air.outdoorCfm : air.returnCfm);
    } else if (o.row === "upper") {
      stream(c.x - 36, c.y, "RA", air.returnCfm);
      if (plenum) {
        // What the return opening is open to, clear of the opening itself.
        p.box(c.x + 12, c.y - 20, FRAME.right - c.x - 12, 40, "medium", true);
        p.text((c.x + 12 + FRAME.right) / 2, c.y - 6, "CEILING PLENUM", 4.2, "center", 70, true);
        p.text((c.x + 12 + FRAME.right) / 2, c.y + 6, "Open return", 4, "center", 70);
        p.arrow(c.x + 12, c.y, c.x - 10, c.y);
      }
    } else stream(c.x + 30, c.y, "RELIEF", air.reliefCfm);
  }

  const throat = [...drawn.sections.values()].filter((s) => s.row === "throat").at(-1);
  const walls = throat ? { left: p.from(throat.min).x, right: p.from(throat.max).x } : null;
  if (throat && walls) {
    const { y } = p.from(throat.box.center);
    p.text(walls.left - 4, 121, "RECIRCULATION", 3.9, "right", 60, true);
    p.text(walls.left - 4, 131, cfm(air.recirculatedCfm) + (air.recirculatedFrom === "supply_less_outdoor" ? " (SA - OA)" : ""), 4.2, "right", 60);
    const linked = [...sections.values()].find((s) => s.row === "main" && s.role === "damper" && drawn.sections.get(s.id)?.section.params?.["actuators"] === "linked");
    if (linked) {
      // One motor, on the outdoor air damper and linked to the other one.
      const motor = linked.top - 11;
      p.line(linked.x, linked.top, linked.x, motor + 5, "thin");
      p.box(linked.x - 5, motor - 5, 10, 10, "medium");
      p.text(linked.x, motor, "M", 4.2, "center", 9, true);
      const turn = walls.left - 4;
      p.poly([[linked.x + 5, motor], [turn, motor], [turn, y], [walls.left, y]], "thin", true);
      sections.set(linked.id, { ...linked, lead: motor - 5 });
    }
  }

  const wrong = airflowProblems(air, input.outlets);
  const missing = [
    ...(def.sections?.some((s) => s.role === "damper" && s.params?.["control"] === "modulating" && s.params["actuators"] === undefined) ? ["damper actuator not stated"] : []),
    // Sensors and controllers are on no air path: panel 02 and the tags show them.
    ...drawn.unlinked.filter((s) => s.role !== "sensor" && s.role !== "controls").map((s) => s.name + " is not linked, so not drawn"),
  ];
  const words = [
    { text: "AIRFLOWS IN CFM AT MINIMUM OUTDOOR AIR", bold: true },
    { text: wrong.length ? "AIRFLOWS DON'T BALANCE: " + wrong.join(" ") : balanceWords(air), bold: wrong.length > 0 },
    { text: returnWords(unit, air) + " " + (input.outlets.cfm === null ? "Supply outlet airflow is missing." : cfm(input.outlets.cfm) + " CFM at " + input.outlets.count + " supply outlets."), bold: false },
    ...(missing.length ? [{ text: "MISSING: " + missing.join("; "), bold: true }] : []),
  ];
  const inside = { row: "main", x: supplyAt.x, y: supplyAt.y, top: supplyAt.y + 7, bottom: supplyAt.y + FRAME.casing / 2, lead: supplyAt.y + 7, right: supplyAt.x } as const;
  return { sections, supply: { id: "", role: "", ...inside }, throat: walls, words };
}

/**
 * The airflow notes, over the return duct where no tag stands: at its right
 * end, else its left, else under it at the right.
 */
export function drawAirflowWords(p: Drawing, words: UnitPicture["words"], over: readonly (readonly [number, number])[]): void {
  const size = 4;
  const w = Math.min(380, Math.max(...words.map((q) => p.measure(q.text, size, q.bold)))) + 6;
  const clear = (from: number, to: number) => !over.some(([a, b]) => b > from && a < to);
  const [x, y, align, pitch] = clear(FRAME.right - w, FRAME.right) ? [FRAME.right, 46, "right", 8.5] as const
    : clear(FRAME.left, FRAME.left + w) ? [FRAME.left, 46, "left", 8.5] as const : [FRAME.right, 117.5, "right", 6.5] as const;
  words.forEach((q, i) => p.text(x, y + i * pitch, q.text, size, align, 380, q.bold));
}

/** Every pair of airflows that disagrees, with the gap. Nothing is adjusted to close it. */
function airflowProblems(air: UnitAirBalance, outlets: UnitPictureInput["outlets"]): string[] {
  const out: string[] = [];
  if (air.gapCfm !== null && air.gapCfm !== 0 && air.recirculatedCfm !== null) {
    out.push(`Return leaves ${cfm(air.recirculatedCfm)} CFM to recirculate, but supply less outdoor air is ${cfm(air.recirculatedCfm - air.gapCfm)}. Gap ${cfm(Math.abs(air.gapCfm))}.`);
  }
  if (air.supplyCfm !== null && outlets.cfm !== null && Math.abs(outlets.cfm - air.supplyCfm) > 0.5) {
    out.push(`The supply outlets take ${cfm(Math.abs(outlets.cfm - air.supplyCfm))} CFM ${outlets.cfm > air.supplyCfm ? "more" : "less"} than the unit supplies.`);
  }
  return out;
}

function balanceWords(air: UnitAirBalance): string {
  if (air.gapCfm === null) return "Balance not checked: " + (air.returnCfm === null ? "no return airflow." : "supply or outdoor airflow is missing.");
  return air.hasRelief ? "Return less relief equals supply less outdoor air." : "Return equals supply less outdoor air. No relief on this unit.";
}

function returnWords(unit: UnitDescription, air: UnitAirBalance): string {
  const path = unit.returnPath === "plenum" ? "Ceiling plenum return" : unit.returnPath === "ducted" ? "Ducted return" : "Return path not in the model";
  return path + (air.returnCfm === null ? "." : ", " + cfm(air.returnCfm) + " CFM at the grilles.");
}
