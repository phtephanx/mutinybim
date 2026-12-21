// SPDX-License-Identifier: Apache-2.0
import type { Dim, LibraryEntry, ParamDef, PartConnector, PartPrimitive, PartTypeDefinition, SymbolPrimitive } from "@permitzip/bim-kernel";
import { MECHANICAL_MATERIAL as metal } from "../materials";

/**
 * Small air terminals for the starter library: small square ceiling
 * diffusers, sidewall registers, return filter grilles, and the outdoor ends
 * of a ventilation system, hooded wall caps and an intake hood, as used in
 * apartments, offices, corridors and toilet rooms alike. Generic and made up:
 * no maker's model or rating.
 *
 * Every one carries what the 24x24 ceiling terminals carry: a duct neck whose
 * flow is the part's `airflow`, the `airflow` (CFM) and `room` instance
 * parameters, a plan symbol and `mark` / `airflow` tag fields, so the air
 * device schedule, tags, `mechanical.connectDiffusers` and `mechanical.sizeDucts`
 * treat them as they treat the 24x24 ones. Default airflows are starting
 * values for layout, not a design: check each against the load and the code.
 */

const IN = 25.4;
const aluminum = "architecture.aluminum_frame";
const face = metal.diffuserWhite;
const sheet = metal.galvanizedDuct;

const p = (param: string, scale = 1, add = 0): Dim => (scale === 1 && add === 0 ? { param } : { param, scale, add });

const length = (name: string, label: string): ParamDef => ({ name, label, kind: "length", unit: "mm", min: 0 });
const text = (name: string, label: string): ParamDef => ({ name, label, kind: "text" });
const flag = (name: string, label: string): ParamDef => ({ name, label, kind: "boolean" });

/** The two instance parameters every builtin air terminal has. */
function terminalParams(defaultCfm: number): ParamDef[] {
  return [{ name: "airflow", label: "Airflow", kind: "number", unit: "cfm", min: 0, max: 20000, default: defaultCfm }, text("room", "Room")];
}

type AirService = "supply_air" | "return_air" | "exhaust_air" | "outside_air";

/** The duct neck: round, slip-fit, carrying the part's airflow. Supply flows into the terminal; return, exhaust and outdoor air flow out of it into the duct. */
function neck(system: AirService, position: PartConnector["position"], direction: PartConnector["direction"], into: boolean): PartConnector {
  return {
    id: "neck",
    label: "Neck",
    domain: "duct",
    systemKind: system,
    flowDirection: into ? "in" : "out",
    position,
    direction,
    shape: "round",
    diameter: p("neck_diameter"),
    endType: "mechanical.slip",
    flow: p("airflow"),
  };
}

function source(version: string): PartTypeDefinition["source"] {
  return { kind: "builtin", libraryVersion: version };
}

// ------------------------------------------------------------ ceiling terminals

/**
 * A small square ceiling diffuser or a return filter grille: the face in the
 * ceiling plane at z = 0 and the round neck straight up, as the 24x24
 * terminals are drawn.
 */
function smallDiffuser(version: string, id: string, faceIn: number, neckIn: number, cfm: number): LibraryEntry {
  return {
    id,
    definition: {
      familyName: "Ceiling diffuser, square",
      typeName: `${faceIn}x${faceIn}, ${neckIn}" neck`,
      category: "air_terminal",
      description: `Generic ${faceIn}x${faceIn} four-way ceiling diffuser with a ${neckIn}" round neck, for small rooms. The default airflow is a starting value: check it against the room's load.`,
      typeParams: [length("face_size", "Face size"), length("neck_diameter", "Neck diameter"), text("model", "Model")],
      typeValues: { face_size: faceIn * IN, neck_diameter: neckIn * IN, model: "Generic" },
      instanceParams: terminalParams(cfm),
      connectors: [neck("supply_air", [0, 0, 150], [0, 0, 1], true)],
      geometry: [
        { kind: "box", center: [0, 0, 20], size: [p("face_size"), p("face_size"), 40], material: face },
        { kind: "box", center: [0, 0, 60], size: [p("face_size", 0.7), p("face_size", 0.7), 40], material: face },
        { kind: "cylinder", center: [0, 0, 115], radius: p("neck_diameter", 0.5), height: 70, axis: "z", material: sheet },
      ],
      symbol: [
        { kind: "rect", center: [0, 0], size: [p("face_size"), p("face_size")], fill: "mask", pen: "medium" },
        { kind: "line", from: [p("face_size", -0.5), p("face_size", -0.5)], to: [p("face_size", 0.5), p("face_size", 0.5)] },
        { kind: "line", from: [p("face_size", -0.5), p("face_size", 0.5)], to: [p("face_size", 0.5), p("face_size", -0.5)] },
      ],
      tagFields: ["mark", "airflow"],
      source: source(version),
    },
  };
}

/**
 * A return filter grille: a hinged face over a 1" filter, on a return box
 * with a round collar on top. Ceiling-mounted here; turned on its side it
 * is the same grille in a wall.
 */
function filterGrille(version: string, id: string, faceIn: number, neckIn: number, cfm: number): LibraryEntry {
  const box = 8 * IN;
  const filter = IN;
  return {
    id,
    definition: {
      familyName: "Return filter grille",
      typeName: `${faceIn}x${faceIn}, ${neckIn}" neck`,
      category: "air_terminal",
      description: `Generic ${faceIn}x${faceIn} return filter grille with a ${faceIn}x${faceIn}x1 filter behind a hinged face, on a return box with a ${neckIn}" round collar. The default airflow is a starting value: check the filter's face velocity and pressure drop at the design airflow.`,
      typeParams: [length("face_size", "Face size"), length("neck_diameter", "Neck diameter"), length("filter_thickness", "Filter thickness"), text("filter_size", "Filter size"), text("model", "Model")],
      typeValues: { face_size: faceIn * IN, neck_diameter: neckIn * IN, filter_thickness: filter, filter_size: `${faceIn}x${faceIn}x1`, model: "Generic" },
      instanceParams: terminalParams(cfm),
      connectors: [neck("return_air", [0, 0, box + 2 * IN], [0, 0, 1], false)],
      geometry: [
        { kind: "box", center: [0, 0, 10], size: [p("face_size", 1, IN), p("face_size", 1, IN), 20], material: face },
        { kind: "box", center: [0, 0, p("filter_thickness", 0.5, 20)], size: [p("face_size"), p("face_size"), p("filter_thickness")] },
        { kind: "box", center: [0, 0, box / 2 + 20], size: [p("face_size"), p("face_size"), box - 40], material: sheet },
        { kind: "cylinder", center: [0, 0, box + IN], radius: p("neck_diameter", 0.5), height: 2 * IN, axis: "z", material: sheet },
      ],
      symbol: [
        { kind: "rect", center: [0, 0], size: [p("face_size", 1, IN), p("face_size", 1, IN)], fill: "mask", pen: "medium" },
        { kind: "rect", center: [0, 0], size: [p("face_size", 0.6), p("face_size", 0.6)] },
        { kind: "line", from: [p("face_size", -0.5), p("face_size", -0.5)], to: [p("face_size", 0.5), p("face_size", 0.5)], pen: "thin" },
      ],
      tagFields: ["mark", "airflow"],
      source: source(version),
    },
  };
}

// --------------------------------------------------------------- wall terminals

/**
 * A sidewall supply register on a boot, for a wall face: the face plate on
 * the finish face (y = 0) with the room at +y, the boot in the wall behind
 * it and the round collar straight back into the wall. Its height is the
 * bottom of the face plate.
 */
function sidewallRegister(version: string, id: string, widthIn: number, heightIn: number, neckIn: number, cfm: number): LibraryEntry {
  const trim = 1.5 * IN;
  const collar = 2 * IN;
  const mid = p("face_height", 0.5, trim / 2);
  const back = p("boot_depth", -1, -collar);
  return {
    id,
    definition: {
      familyName: "Sidewall register",
      typeName: `${widthIn}x${heightIn}, ${neckIn}" neck`,
      category: "air_terminal",
      hosting: "wall_face",
      description: `Generic ${widthIn}x${heightIn} double-deflection sidewall supply register on a boot with a ${neckIn}" round collar into the wall. Its height is the bottom of the face plate. The default airflow is a starting value: check throw and the room's load.`,
      typeParams: [length("face_width", "Face width"), length("face_height", "Face height"), length("neck_diameter", "Neck diameter"), length("boot_depth", "Boot depth"), text("model", "Model")],
      typeValues: { face_width: widthIn * IN, face_height: heightIn * IN, neck_diameter: neckIn * IN, boot_depth: 4 * IN, model: "Generic" },
      instanceParams: terminalParams(cfm),
      connectors: [neck("supply_air", [0, back, mid], [0, -1, 0], true)],
      geometry: [
        { kind: "box", center: [0, 3, mid], size: [p("face_width", 1, trim), 6, p("face_height", 1, trim)], material: face },
        { kind: "box", center: [0, p("boot_depth", -0.5), mid], size: [p("face_width"), p("boot_depth"), p("face_height")], material: sheet },
        { kind: "cylinder", center: [0, p("boot_depth", -1, -collar / 2), mid], radius: p("neck_diameter", 0.5), height: collar, axis: "y", material: sheet },
      ],
      symbol: [
        { kind: "rect", center: [0, 3], size: [p("face_width", 1, trim), 6], fill: "solid", pen: "medium" },
        { kind: "rect", center: [0, p("boot_depth", -0.5)], size: [p("face_width"), p("boot_depth")], fill: "mask", pen: "thin" },
        // Supply throw into the room.
        { kind: "line", from: [0, 6], to: [0, 10 * IN], pen: "thin" },
        { kind: "line", from: [-2 * IN, 8 * IN], to: [0, 10 * IN], pen: "thin" },
        { kind: "line", from: [2 * IN, 8 * IN], to: [0, 10 * IN], pen: "thin" },
      ],
      tagFields: ["mark", "airflow"],
      source: source(version),
    },
  };
}

interface Cap {
  readonly key: string;
  readonly familyName: string;
  readonly typeName: string;
  readonly system: "exhaust_air" | "outside_air";
  readonly neckIn: number;
  readonly hoodIn: number;
  readonly projectionIn: number;
  readonly damper: boolean;
  readonly screen: boolean;
  readonly cfm: number;
  readonly description: string;
}

/**
 * An exterior wall cap or intake hood on the outside face of a wall: the
 * hood stands out from the finish face (y = 0, outdoors at +y) with its
 * mouth turned down, the sleeve runs back through the wall, and the round
 * duct collar is the sleeve's inner end. Its height is the bottom of the
 * hood. A second, open connector is the hood's mouth to outdoors, so the
 * opening counts as open by design, not as an open duct end.
 */
function wallCap(version: string, c: Cap): LibraryEntry {
  const mid = p("face_size", 0.5);
  const out = p("projection", 0.5, 4);
  const exhaust = c.system === "exhaust_air";
  const geometry: PartPrimitive[] = [
    // Mounting flange on the wall face.
    { kind: "box", center: [0, 2, mid], size: [p("face_size", 1, IN), 4, p("face_size", 1, IN)], material: aluminum },
    // Hood: a top, two sides and a front, open at the bottom.
    { kind: "box", center: [0, out, p("face_size", 1, -1.5)], size: [p("face_size"), p("projection"), 3], material: aluminum },
    { kind: "box", center: [p("face_size", -0.5, 1.5), out, mid], size: [3, p("projection"), p("face_size")], material: aluminum },
    { kind: "box", center: [p("face_size", 0.5, -1.5), out, mid], size: [3, p("projection"), p("face_size")], material: aluminum },
    { kind: "box", center: [0, p("projection", 1, 2.5), p("face_size", 0.65)], size: [p("face_size"), 3, p("face_size", 0.7)], material: aluminum },
    // Sleeve through the wall to the duct collar.
    { kind: "cylinder", center: [0, p("sleeve_length", -0.5), mid], radius: p("neck_diameter", 0.5), height: p("sleeve_length"), axis: "y", material: sheet },
  ];
  // Gravity backdraft damper: a flap across the sleeve just inside the wall face.
  if (c.damper) geometry.push({ kind: "cylinder", center: [0, -12, mid], radius: p("neck_diameter", 0.5, -3), height: 2, axis: "y", material: sheet });
  // Bird / insect screen across the hood's mouth.
  if (c.screen) geometry.push({ kind: "box", center: [0, out, 1.5], size: [p("face_size", 1, -6), p("projection", 1, -3), 1], material: sheet });
  const symbol: SymbolPrimitive[] = [
    { kind: "rect", center: [0, p("projection", 0.5, 2)], size: [p("face_size"), p("projection", 1, 4)], fill: "mask", pen: "medium" },
    { kind: "line", from: [p("neck_diameter", -0.5), 0], to: [p("neck_diameter", -0.5), p("sleeve_length", -1)], pen: "thin" },
    { kind: "line", from: [p("neck_diameter", 0.5), 0], to: [p("neck_diameter", 0.5), p("sleeve_length", -1)], pen: "thin" },
    // The hood's mouth seen from above: a V from the hood's front corners back to the wall.
    { kind: "line", from: [p("face_size", -0.5), p("projection", 1, 4)], to: [0, 0], pen: "thin" },
    { kind: "line", from: [p("face_size", 0.5), p("projection", 1, 4)], to: [0, 0], pen: "thin" },
  ];
  if (c.damper) symbol.push({ kind: "line", from: [p("neck_diameter", -0.5), -12], to: [p("neck_diameter", 0.5), -12], pen: "medium" });
  // A wall cap is where an exhaust duct ends, a load like any grille. An intake
  // hood is where outdoor air enters: the source of its duct, which the unit's
  // outdoor air connection draws from (as a rooftop unit's economizer does).
  const duct: PartConnector = {
    ...neck(c.system, [0, p("sleeve_length", -1), mid], [0, -1, 0], exhaust),
    id: exhaust ? "inlet" : "outlet",
    label: exhaust ? "Duct inlet" : "Duct outlet",
    ...(exhaust ? {} : { role: "source" as const }),
  };
  const mouth: PartConnector = {
    id: "mouth",
    label: exhaust ? "Discharge to outdoors" : "Intake from outdoors",
    domain: "duct",
    systemKind: c.system,
    flowDirection: exhaust ? "out" : "in",
    position: [0, out, 0],
    direction: [0, 0, -1],
    shape: "rect",
    width: p("face_size", 1, -6),
    height: p("projection"),
    endType: "mechanical.atmosphere",
    openAsDesigned: true,
  };
  return {
    id: `builtin:${c.key}@1`,
    definition: {
      familyName: c.familyName,
      typeName: c.typeName,
      category: "air_terminal",
      hosting: "wall_face",
      description: c.description,
      typeParams: [
        length("neck_diameter", "Duct size"),
        length("face_size", "Hood size"),
        length("projection", "Projection"),
        length("sleeve_length", "Sleeve length"),
        flag("backdraft_damper", "Gravity backdraft damper"),
        flag("bird_screen", "Bird screen"),
        text("model", "Model"),
      ],
      typeValues: {
        neck_diameter: c.neckIn * IN,
        face_size: c.hoodIn * IN,
        projection: c.projectionIn * IN,
        sleeve_length: 8 * IN,
        backdraft_damper: c.damper,
        bird_screen: c.screen,
        model: "Generic",
      },
      instanceParams: terminalParams(c.cfm),
      connectors: [duct, mouth],
      geometry,
      symbol,
      tagFields: ["mark", "airflow"],
      source: source(version),
    },
  };
}

const SLEEVE_NOTE = "Its height is the bottom of the hood; the sleeve runs 8\" back from the wall face (change it for a thicker wall).";

export function smallAirTerminals(version: string): LibraryEntry[] {
  return [
    smallDiffuser(version, "builtin:supply-diffuser-10@1", 10, 6, 75),
    smallDiffuser(version, "builtin:supply-diffuser-12@1", 12, 8, 125),
    sidewallRegister(version, "builtin:sidewall-register-10x6@1", 10, 6, 6, 75),
    sidewallRegister(version, "builtin:sidewall-register-14x6@1", 14, 6, 8, 125),
    filterGrille(version, "builtin:return-filter-grille-14@1", 14, 8, 250),
    filterGrille(version, "builtin:return-filter-grille-16@1", 16, 10, 400),
    filterGrille(version, "builtin:return-filter-grille-20@1", 20, 12, 550),
    wallCap(version, {
      key: "wall-cap-4", familyName: "Exterior wall cap, hooded", typeName: '4" duct, damper and screen', system: "exhaust_air",
      neckIn: 4, hoodIn: 7, projectionIn: 4, damper: true, screen: true, cfm: 50,
      description: `Generic hooded exterior wall cap for a 4" bath or kitchen exhaust duct, with a gravity backdraft damper and a bird screen. ${SLEEVE_NOTE}`,
    }),
    wallCap(version, {
      key: "wall-cap-6", familyName: "Exterior wall cap, hooded", typeName: '6" duct, damper and screen', system: "exhaust_air",
      neckIn: 6, hoodIn: 9, projectionIn: 5, damper: true, screen: true, cfm: 100,
      description: `Generic hooded exterior wall cap for a 6" ERV, HRV or exhaust fan duct, with a gravity backdraft damper and a bird screen. ${SLEEVE_NOTE}`,
    }),
    wallCap(version, {
      key: "dryer-wall-cap-4", familyName: "Exterior wall cap, dryer", typeName: '4" duct, damper, no screen', system: "exhaust_air",
      neckIn: 4, hoodIn: 7, projectionIn: 4, damper: true, screen: false, cfm: 150,
      description: `Generic hooded exterior wall cap for a 4" clothes dryer exhaust duct, with a gravity backdraft damper and no screen: a screen traps lint, and codes generally do not allow one on a dryer exhaust termination. ${SLEEVE_NOTE}`,
    }),
    wallCap(version, {
      key: "intake-hood-6", familyName: "Exterior intake hood", typeName: '6" duct, screen', system: "outside_air",
      neckIn: 6, hoodIn: 10, projectionIn: 6, damper: false, screen: true, cfm: 100,
      description: `Generic exterior intake hood for a 6" ERV, HRV or outdoor air duct, with a bird screen and no damper. Keep it the separation the code requires from exhaust outlets, vents and other contaminant sources. ${SLEEVE_NOTE}`,
    }),
    wallCap(version, {
      key: "intake-hood-8", familyName: "Exterior intake hood", typeName: '8" duct, screen', system: "outside_air",
      neckIn: 8, hoodIn: 12, projectionIn: 7, damper: false, screen: true, cfm: 200,
      description: `Generic exterior intake hood for an 8" outdoor air or makeup air duct, with a bird screen and no damper. Keep it the separation the code requires from exhaust outlets, vents and other contaminant sources. ${SLEEVE_NOTE}`,
    }),
  ];
}
