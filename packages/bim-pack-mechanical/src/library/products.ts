import { unitAirPath } from "@permitzip/bim-pack-thermal";
import { productBody, productOption, type Dim, type LibraryEntry, type PartConnector, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { MECHANICAL_MATERIAL as metal } from "../materials";

const inch = 25.4;
const sheet = metal.galvanizedDuct;
const enamel = metal.ahuEnamel;
const face = metal.diffuserWhite;
const dark = "architecture.charcoal_metal";

const p = (param: string, scale = 1, add = 0): Dim => ({ param, scale, add });
const nominal = (size: number) => Math.round(size * inch * 10) / 10;
const sizes = (param: string, ...inches: number[]) => ({ param, mm: inches.map(nominal) });

/** Retain the original connector ids so the same commands can route the
 * product and its generic reference. Names and bodies are new, versioned ids. */
function revise(base: LibraryEntry, change: Partial<PartTypeDefinition>): LibraryEntry {
  return { id: base.id, definition: { ...base.definition, ...change } };
}

function terminal(base: LibraryEntry, supply: boolean): LibraryEntry {
  const { box, cylinder, geometry } = productBody();
  const mod = Number(base.definition.typeValues.face_size);
  const span = mod - inch / 4;
  const radius = p("neck_diameter", 0.5, -inch / 16);
  const lip = 9;
  const small = mod < 400;
  // Ceiling plane at zero. Four folded returns leave the face open.
  let neckTop: number;
  if (supply) {
    for (const side of [-1, 1]) {
      box(face, side * (span - lip) / 2, 0, 4, lip, span, 8);
      box(face, 0, side * (span - lip) / 2, 4, span - 2 * lip, lip, 8);
    }
    // D-TMS-1.0, border 3, 24" module. Both 6 and 8 have identical C, D, E.
    const drop = inch * 1.25;
    neckTop = inch * 5 - drop;
    // Three flared cones. The intermediate folds are indicative.
    for (const [outer, inner, bottom, top] of [[span - 2 * lip, 306, 0, neckTop - drop], [413, 227, -16, 38], [278, 126, -drop, 15]] as const) {
      const steps = 9;
      const thickness = (top - bottom) / steps;
      for (let i = 0; i < steps; i++) {
        const width = outer - (outer - inner) * Math.sqrt(i / (steps - 1));
        box(face, 0, 0, bottom + (i + 0.5) * thickness, width, width, thickness);
      }
    }
    // Recessed throats distinguish the three overlapping cones from below.
    box(dark, 0, 0, -0.5, 448, 448, 1);
    box(dark, 0, 0, -16.5, 317, 317, 1);
    cylinder(face, 0, 0, neckTop - drop / 2 - 0.05, radius, drop - 0.1);
    cylinder(dark, 0, 0, neckTop - 0.05, p("neck_diameter", 0.5, -4), 0.1);
  } else {
    // 350R, lay-in panel with 3/4" blade pitch. The round takeoff and box
    // are field additions to the square factory neck.
    const opening = (small ? 10 : 20) * inch;
    const trim = (span - opening) / 2;
    const boxTop = small ? 102 : 153;
    neckTop = boxTop + 51;
    for (const side of [-1, 1]) {
      box(face, side * (opening + trim) / 2, 0, 1, trim, span, 2);
      box(face, 0, side * (opening + trim) / 2, 1, opening, trim, 2);
    }
    const pitch = inch * 0.75;
    const count = Math.floor(opening / pitch);
    for (let i = 0; i < count; i++) {
      const y = (i - (count - 1) / 2) * pitch;
      // Two folds approximate each 35-degree blade within the primitive budget.
      const step = 6 * Math.tan(35 * Math.PI / 180);
      box(face, 0, y - step / 2, 3, opening, 5, 6);
      box(face, 0, y + step / 2, 9, opening, 5, 6);
    }
    box(dark, 0, 0, 13, opening, opening, 2);
    box(sheet, 0, 0, (boxTop + 14) / 2, opening, opening, boxTop - 14);
    box(sheet, 0, 0, boxTop - 2, opening + 10, opening + 10, 4);
    cylinder(sheet, 0, 0, boxTop + 25.45, radius, 50.9);
    cylinder(dark, 0, 0, neckTop - 0.05, p("neck_diameter", 0.5, -4), 0.1);
  }
  return productOption(revise(base, { hosting: "ceiling" }), {
    manufacturer: "Titus",
    model: supply ? "TMS · 24 × 24 lay-in" : "350RL · " + (small ? "12 × 12 exhaust" : "24 × 24 return"),
    sheet: supply ? "https://www.titus-hvac.com/file/287/TMS.pdf" : "https://www.titus-hvac.com/file/1480/350R-SUB.pdf",
    reference: supply
      ? "D-TMS-1.0 p. 1, full face. Module less ¼ in, nominal neck less ⅛ in, 5 in overall, 1¼ in drop. Cone folds schematic."
      : "350R pp. 1–2, border 3. Steel blades at ¾ in centres, 35° profile approximated. Square grille with a project plenum and round adapter. Confirm adapter depth and airflow before ordering.",
    material: face, geometry, values: { face_size: span, neck_diameter: nominal(Number(base.definition.typeValues.neck_diameter) / inch) },
    connectors: base.definition.connectors.map(c => ({ ...c, position: [0, 0, neckTop], role: "load", flowDirection: supply ? "in" : "out" })),
    sizes: sizes("neck_diameter", ...(supply ? [6, 8] : small ? [4, 6, 8] : [8, 10, 12, 14, 16])),
  });
}

function fan(base: LibraryEntry, outside: boolean): LibraryEntry {
  const { box, cylinder, geometry } = productBody();
  // FG 10XL, catalog p. 2. End E discharges, end F is suction.
  const length = 8 * inch;
  const radius = 13.375 * inch / 2;
  const barrel = p("duct_diameter", 0.5, -inch / 16);
  const split = length / 2 - inch * 1.125 - 75;
  cylinder(sheet, -length / 2 + (inch + 1) / 2, 0, 0, barrel, inch - 1, "x");
  cylinder(sheet, length / 2 - (1.125 * inch + 1) / 2, 0, 0, barrel, inch * 1.125 - 1, "x");
  const taper = split + length / 2 - inch;
  for (let i = 0; i < 16; i++) {
    const t = i / 15;
    cylinder(sheet, split - (15.5 - i) * taper / 16, 0, 0,
      p("duct_diameter", (1 - t) / 2, (radius - 3) * t - (1 - t) * inch / 16), taper / 16, "x");
  }
  cylinder(sheet, split + 37.5, 0, 0, radius - 3, 75, "x");
  cylinder(metal.stainlessExhaust, split, 0, 0, radius, 6, "x");
  for (const sign of [-1, 1]) {
    cylinder(dark, sign * (length / 2 - 1.5), 0, 0, p("duct_diameter", 0.5, -4), 1, "x");
  }
  cylinder(enamel, length / 2 - 0.25, 0, 0, 40, 0.5, "x");
  box(dark, length / 2 - 0.75, 0, 0, 0.5, 14, 246);
  box(dark, length / 2 - 0.75, 0, 0, 0.5, 246, 14);
  const top = radius + inch * 2;
  box(dark, 27, 0, top - 27, 72, inch * 3.75 - 4, 54);
  box(dark, 27, 0, top - 4, 74, inch * 3.75, 6);
  box(face, 27, 0, top - 0.5, 42, 59, 1);
  for (const y of [-39, 39]) cylinder(sheet, 27, y, top - 0.5, 3, 1);
  const fanDef = revise(base, {
    typeParams: [
      ...base.definition.typeParams.filter(q => q.name !== "motor_hp"),
      { name: "fan_speed", label: "Nominal speed (RPM)", kind: "number", min: 0 },
      { name: "max_pressure", label: "Maximum static pressure", kind: "number", unit: "in_wc", min: 0 },
      { name: "rated_watts", label: "Rated input", kind: "number", unit: "w", min: 0 },
      { name: "max_amps", label: "Maximum current", kind: "number", unit: "a", min: 0 },
    ],
    typeValues: Object.fromEntries(Object.entries(base.definition.typeValues).filter(([k]) => k !== "motor_hp")),
  });
  return productOption(fanDef, {
    manufacturer: "Fantech", model: "FG 10XL · 10 in · " + (outside ? "outdoor air" : "exhaust"),
    sheet: "https://www.hvacquick.com/catalog_files/Fantech_FG_Series_Catalog.pdf",
    reference: "FG 10XL p. 2. Free air rating 589 CFM at 0 in w.g. At 0.4 in w.g. the curve gives 531 CFM, at 1 in w.g. 441 CFM. 120 V, 1.96 A max. Housing taper and wiring location schematic.",
    values: { length, diameter: radius * 2, airflow: 589, ...(outside ? { outdoor_cfm: 589 } : {}), static_pressure: 0, fan_speed: 3100, max_pressure: 3.02, rated_watts: 196, max_amps: 1.96 },
    material: sheet, geometry, access: ["top", 305],
    connectors: fanDef.definition.connectors.map(c => c.id === "power" ? {
      ...c, position: [27, 0, top], flow: p("max_amps", 120), loadClass: "motor", flowDirection: "in", role: "load",
    } : c),
  });
}

function vav(base: LibraryEntry): LibraryEntry {
  const { box, cylinder, geometry } = productBody();
  const length = 39.5 * inch, width = 14 * inch, height = 12.5 * inch;
  const start = -length / 2;
  const end = length / 2;
  const inlet = start - 3.375 * inch;
  const y = -width / 2;
  const controls = y - 6.25 * inch;
  // Electric section. Inlet and outlet are centred vertically on the duct.
  box(sheet, -10, 0, 0, length - 20, width, height);
  cylinder(sheet, (inlet + start + 1) / 2, 0, 0, p("inlet_diameter", 0.5, -inch / 16), start - inlet - 1, "x");
  cylinder(dark, inlet + 3, 0, 0, p("inlet_diameter", 0.5, -4), 2, "x");
  box(enamel, inlet + 1.5, 0, 0, 1, 6, p("inlet_diameter", 1, -5));
  box(enamel, inlet + 1.5, 0, 0, 1, p("inlet_diameter", 1, -5), 6);
  cylinder(sheet, inlet + 0.5, 0, 0, 9, 1, "x");
  box(dark, end - 19, 0, 0, 2, width, height);
  for (const sign of [-1, 1]) {
    box(sheet, end - 10, sign * (width - 5) / 2, 0, 20, 5, height);
    box(sheet, end - 10, 0, sign * (height - 5) / 2, 20, width, 5);
    box(enamel, sign * 231, 0, 0, 12, width + 4, height + 4);
  }
  for (let i = -2; i <= 2; i++) {
    cylinder(metal.stainlessExhaust, end - 10, i * 64, 0, 4, height - 10);
    for (let j = -2; j <= 2; j++) cylinder(sheet, end - 10, i * 64, j * 53, 8, 8);
  }
  const panelLength = 36.625 * inch, panelX = start + panelLength / 2;
  box(enamel, panelX, (controls + y) / 2, 0, panelLength, y - controls, 12 * inch);
  box(sheet, start + 137, controls - 1, 0, 270, 2, 300);
  box(sheet, start + 603, controls - 1, 0, 654, 2, 300);
  box(dark, start + 327, controls - 3, 0, 50, 6, 35);
  box(face, start + 327, controls - 7, 0, 36, 2, 14);
  const connectors: PartConnector[] = base.definition.connectors.map(c => {
    if (c.id === "inlet") return { ...c, position: [inlet, 0, 0] };
    if (c.id === "outlet") return { ...c, position: [end, 0, 0], width, height, endType: "mechanical.slip" };
    return { ...c, position: [start + 680, controls - 2, 0], direction: [0, -1, 0], flow: p("heater_kw", 1000), flowDirection: "in", role: "load", loadClass: "heating" };
  });
  connectors.push({ id: "controls", label: "Digital controls", domain: "electrical", systemKind: "electrical.controls", shape: "none", direction: [0, -1, 0], position: [start + 140, controls - 2, 0], flowDirection: "bidirectional" });
  return productOption(base, {
    manufacturer: "Titus", model: "DESV · 7E / 8E · electric reheat",
    sheet: "https://www.titus-hvac.com/file/13104/DESV_Submittal.pdf",
    reference: "DESV pp. 1, 3. Page 1 casing H/W used for discharge. Electric coil option, 277 V single phase. Size 7E to 650 CFM or 8E to 900 CFM. Inlet OD is nominal less ⅛ in. Project choices include 3 kW and 600 CFM. Verify field wiring locations and access.",
    values: { length, width, height }, sizes: sizes("inlet_diameter", 7, 8),
    material: sheet, geometry, connectors, access: ["right", 914.4],
  });
}

/** Downflow 48FC. Origin at base-rail centre, looking at the control panel
 * from -Y. Carrier's front is the kernel's right, rear is left. Dimensions
 * follow the metric annotations in 48TC003093 Rev D sheets 1–3. */
function rooftop(base: LibraryEntry, coolingOnly = false): LibraryEntry {
  // Version 1 is the unit before its air path was given (`supersededRooftopProducts`).
  const airPath = base.definition.sections ? unitAirPath({
    fan: "draw_through", economizer: true, relief: "barometric", ...(coolingOnly ? {} : { heat: "gas" }),
    connectors: { supply: "supply", return: "return", outdoor: "outdoor_air", relief: "relief" },
  }) : null;
  const version = airPath ? 2 : 1;
  const { geometry, box, cylinder } = productBody();
  const length = 1889, width = 1186, height = 847;
  const x = length / 2, y = width / 2;
  const fanX = -545, fanY = 181, hoodX = 490;
  const saX = x - 81 - 307 / 2, saY = -y + 158 + 451 / 2;
  const raX = x - 81 - 652 / 2, raY = -y + 748 + 277 / 2;
  const gasX = 766 - x, drainY = 682 - y, electricalY = 118 - y;

  // Curb rails, discharge apertures, deck and panel joints.
  for (const side of [-1, 1]) {
    box(sheet, 0, side * (y - 21), 47.5, length, 42, 95);
    box(sheet, side * (x - 21), 0, 47.5, 42, width - 84, 95);
  }
  box(dark, saX, saY, 47.5, 307, 451, 95);
  box(dark, raX, raY, 47.5, 652, 277, 95);
  box(enamel, 0, 0, 458, length - 28, width - 36, 726);
  box(enamel, 0, 0, 834, length, width, 26);
  for (const side of [-1, 1]) {
    box(sheet, 50, side * (y - 10), 458, 32, 16, 726);
    box(sheet, x - 32, side * (y - 10), 458, 28, 16, 726);
    box(sheet, -x + 32, side * (y - 10), 458, 28, 16, 726);
  }
  // Guard, fan blades and centre bearing. The blade profile is illustrative.
  cylinder(sheet, fanX, fanY, height + 5, 325, 10);
  cylinder(dark, fanX, fanY, height + 11, 307, 4);
  for (let i = 0; i < 7; i++) {
    const a = 2 * Math.PI * i / 7;
    const profile = [[60, -24], [239, -122], [282, -62], [278, -5], [100, 47], [60, 30]].map(
      ([u = 0, v = 0]): [number, number] => [fanX + u * Math.cos(a) - v * Math.sin(a), fanY + u * Math.sin(a) + v * Math.cos(a)],
    );
    geometry.push({ kind: "extrusion", profile, z: height + 13, height: 5, material: metal.stainlessExhaust });
  }
  cylinder(enamel, fanX, fanY, height + 19, 75, 12);
  box(sheet, fanX, fanY, height + 20, 636, 9, 4);
  box(sheet, fanX, fanY, height + 20, 9, 636, 4);
  box(dark, -x + 9, 205, 455, 10, 694, 685);
  box(dark, -455, y - 13, 455, 910, 10, 685);
  for (let i = 0; i < 6; i++) {
    box(sheet, -x + 2, 205, 177 + i * 110, 4, 680, 12);
    box(sheet, -455, y - 6, 177 + i * 110, 890, 4, 12);
  }
  for (let i = 0; i < 5; i++) box(dark, -830 + 113 * i, -y + 12, 372, 93, 12, 442);
  box(dark, 12, -y + 6, 335, 27, 12, 106);
  box(dark, 485, -y + 6, 175, 100, 12, 22);
  // Factory economizer with a field-coordinated intake face. The housing
  // already includes the hood, so do not add a generic intake cover here.
  box(sheet, hoodX, y + 203.5, 532, 848, 407, 14);
  box(dark, hoodX, y + 394, 365, 820, 26, 320);
  for (const side of [-1, 1]) box(enamel, hoodX + side * 417, y + 203.5, 338, 14, 407, 388);
  for (let i = 0; i < 5; i++) box(sheet, hoodX, y + 396, 225 + i * 71, 820, 22, 15);
  box(dark, hoodX, y + 154, 148, 793, 280, 8);
  if (!coolingOnly) {
    box(metal.stainlessExhaust, 0, -y - 43, 394, 54, 116, 91);
    cylinder(dark, gasX, -y + 7, 214, 13, 22, "y");
  }
  cylinder(sheet, x - 3, drainY, 177, 19, 22, "x");
  cylinder(dark, -x + 5, electricalY, 494, 17.5, 18, "x");
  cylinder(dark, -x + 5, electricalY, 168, 11, 18, "x");

  const connectors: PartConnector[] = [
    { id: "supply", label: "SA · downflow", domain: "duct", systemKind: "supply_air", position: [saX, saY, 0], direction: [0, 0, -1], widthAxis: [1, 0, 0], shape: "rect", width: 307, height: 451, flow: p("supply_cfm"), flowDirection: "out", role: "source", endType: "mechanical.flanged" },
    { id: "return", label: "RA · downflow", domain: "duct", systemKind: "return_air", position: [raX, raY, 0], direction: [0, 0, -1], widthAxis: [1, 0, 0], shape: "rect", width: 652, height: 277, flow: airPath ? { formula: "supply_cfm - outdoor_cfm + relief_cfm" } : p("supply_cfm"), flowDirection: "in", role: "source", endType: "mechanical.flanged" },
    { id: "outdoor_air", label: "OA · economizer", domain: "duct", systemKind: "outside_air", position: [hoodX, y + 407, 365], direction: [0, 1, 0], shape: "rect", width: 820, height: 320, flow: p("outdoor_cfm"), flowDirection: "in", role: "load", openAsDesigned: true, endType: "mechanical.atmosphere" },
    { id: "relief", label: "Barometric relief", domain: "duct", systemKind: "exhaust_air", position: [hoodX, y + 154, 144], direction: [0, 0, -1], shape: "rect", width: 793, height: 280, ...(airPath ? { flow: p("relief_cfm") } : {}), flowDirection: "out", openAsDesigned: true, endType: "mechanical.atmosphere" },
    { id: "gas", label: "Natural gas · ½ in NPT", domain: "pipe", systemKind: "natural_gas", position: [gasX, -y - 4, 214], direction: [0, -1, 0], shape: "round", diameter: inch / 2, flowDirection: "in", role: "load", endType: "plumbing_gas.threaded" },
    { id: "condensate", label: "Condensate · ¾ in NPT", domain: "pipe", systemKind: "condensate", position: [x + 8, drainY, 177], direction: [1, 0, 0], shape: "round", diameter: inch * 0.75, flowDirection: "out", role: "source", endType: "plumbing_gas.threaded" },
    { id: "flue", label: "Combustion flue hood", domain: "duct", systemKind: "mechanical.flue", position: [0, -y - 101, 394], direction: [0, -1, 0], shape: "rect", width: 54, height: 91, flowDirection: "out", openAsDesigned: true, endType: "mechanical.atmosphere" },
    { id: "combustion", label: "Burner intake grille", domain: "duct", systemKind: "mechanical.combustion_air", position: [-378, -y + 6, 372], direction: [0, -1, 0], shape: "rect", width: 93, height: 442, flowDirection: "in", openAsDesigned: true, endType: "mechanical.atmosphere" },
    { id: "power", label: "Power · 460 V 3-phase", domain: "electrical", systemKind: "power", position: [-x - 4, electricalY, 494], direction: [-1, 0, 0], shape: "none", voltage: p("voltage"), poles: 3, flowDirection: "in", role: "load", loadClass: "hvac", flow: p("voltage", Math.sqrt(3) * (7.8 + 0.8 + 1.5)) },
    { id: "controls", label: "Control wiring · ⅞ in entry", domain: "electrical", systemKind: "electrical.controls", position: [-x - 4, electricalY, 168], direction: [-1, 0, 0], shape: "none", flowDirection: "bidirectional" },
  ];
  const cite = coolingOnly ? "Carrier 48TC003094 rev C, sheet 2" : "Carrier 48TC003093 rev D, sheet 2";
  const selected = revise(base, {
    ...airPath,
    typeParams: [
      ...base.definition.typeParams,
      { name: "heating_mbh", label: "Heating output (MBH)", kind: "number", min: 0 },
      { name: "service_depth", kind: "length", unit: "mm", label: "Control panel access", min: 1219, max: 6000 },
      ...(airPath ? [{ name: "relief_cfm", label: "Relief airflow at minimum outdoor air", kind: "number" as const, unit: "cfm" as const, min: 0 }] : []),
    ],
    ...(airPath ? { typeValues: { ...base.definition.typeValues, relief_cfm: 0 } } : {}),
    clearances: [
      { id: "front_access", name: "Control panel · conductive barrier", purpose: "service_access", face: "right", depth: p("service_depth"), cite },
      { id: "coil_access", name: "Condenser · conductive barrier", purpose: "service_access", face: "back", depth: 1219, cite },
      { id: "hood_access", name: "Economizer hood", purpose: "economizer_access", face: "left", depth: 914, cite },
      { id: "drain_access", name: "Drain side", purpose: "service_access", face: "front", depth: 914, cite },
      { id: "fan_access", name: "Above condenser fan", purpose: "service_access", face: "top", depth: 1829, cite },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [length, width], fill: "mask", pen: "medium" },
      { kind: "circle", center: [fanX, fanY], radius: 325 },
      { kind: "circle", center: [fanX, fanY], radius: 75 },
      { kind: "rect", center: [hoodX, y + 203.5], size: [848, 407] },
      { kind: "rect", center: [saX, saY], size: [307, 451] },
      { kind: "rect", center: [raX, raY], size: [652, 277] },
      { kind: "text", at: [saX, saY], text: "SA", heightMm: 80 },
      { kind: "text", at: [raX, raY], text: "RA", heightMm: 80 },
    ],
  });
  // Carrier 50FC uses the same curb openings, economizer and side entry.
  // The cooling-only configuration has no burner, fuel tap or flue.
  if (coolingOnly) return productOption(selected, {
    version, manufacturer: "Carrier", model: "50FC-A06 · 5 ton · cooling only",
    sheet: "https://brandportal.carrier.com/asset/1b93ce80-5078-457f-a16f-11afbb1d7e9e/48-50FC-4-7-07PD.pdf",
    reference: "48/50FC pp. 14, 27–29, 116. 460 V, three phase, standard static, no electric heat, no powered outlet. 511 lb base without options. VA estimated from cooling currents. Check economizer trim and access on final submittal.",
    values: { length, width, height, weight: 511, service_depth: 1219, heating_btuh: 0, heating_mbh: 0, mca: 13, mocp: 20 },
    geometry, material: enamel, connectors: connectors.filter(c => !["gas", "flue", "combustion"].includes(c.id)),
  });
  return productOption(selected, {
    version, manufacturer: "Carrier", model: "48FCDA06 · 5 ton · gas heat",
    sheet: "https://hvacdirect.com/media/pdf/Carrier-3-6-ton-packaged-units-product-info.pdf",
    reference: "48FC pp. 9, 20–22, 98, 100. Standard static, low gas, economizer, side entry. 556 lb base weight without options. VA estimate from cooling currents. Project flows, open-air faces and trim schematic. Confirm clearances and ratings on final submittal.",
    values: { length, width, height, weight: 556, service_depth: 1219, heating_btuh: 67000, heating_mbh: 54, mca: 13, mocp: 15 },
    geometry, material: enamel, connectors,
  });
}

export function mechanicalProducts(entries: readonly LibraryEntry[]): LibraryEntry[] {
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  function source(id: string): LibraryEntry {
    const entry = byId.get("builtin:" + id);
    if (!entry) throw new Error("Missing mechanical reference " + id);
    return entry;
  }
  return [
    terminal(source("supply-diffuser-24@1"), true),
    terminal(source("return-grille-24@1"), false),
    terminal(source("exhaust-grille-12@1"), false),
    rooftop(source("rtu-5-ton@3")),
    rooftop(source("rtu-5-ton@3"), true),
    fan(source("inline-fan-10@1"), false),
    fan(source("inline-fan-oa-10@1"), true),
    vav(source("vav-8@2")),
  ];
}

/** The rooftop products as first shipped, for models that hold them. */
export function supersededRooftopProducts(base: LibraryEntry): LibraryEntry[] {
  return [rooftop(base), rooftop(base, true)];
}
