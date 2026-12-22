import { productBody, productOption, type Dim, type LibraryEntry, type PartConnector, type ProductOption } from "@permitzip/bim-kernel";
import { ELECTRICAL_MATERIAL as mat } from "../materials";

const IN = 25.4;
const white = mat.luminaireHousing;
const lens = mat.luminaireDiffuser;
const metal = mat.emtConduit;
const dark = "architecture.charcoal_metal";
const brass = "architecture.brass_brushed";

type Point = PartConnector["position"];
type Axis = PartConnector["direction"];
const back: Axis = [0, -1, 0];
const up: Axis = [0, 0, 1];
const down: Axis = [0, 0, -1];
const p = (param: string, scale = 1, add = 0): Dim => ({ param, scale, add });

/** Ports represent wiring groups. Keep one design load on the supply. A
 * traveler, switched leg or feed-through must never double the load. */
function power(base: LibraryEntry, position: Point, direction: Axis, label = "Power"): PartConnector {
  return { ...base.definition.connectors[0]!, position, direction, label, flowDirection: "in" };
}

function leg(source: PartConnector, id: string, label: string, position: Point, flowDirection: "in" | "out" | "bidirectional"): PartConnector {
  return { ...source, id, label, position, flowDirection, role: "passthrough", flow: 0 };
}

function control(id: string, label: string, position: Point, direction: Axis, flowDirection: "in" | "out"): PartConnector {
  return { id, label, position, direction, flowDirection, domain: "electrical", systemKind: "electrical.controls", shape: "none" };
}

function withProtocol(base: LibraryEntry, protocol: "low_voltage" | "line_voltage" | "0-10v"): LibraryEntry {
  const instanceParams = base.definition.instanceParams.map(v => v.name === "control_type" ? { ...v, default: protocol } : v);
  return { ...base, definition: { ...base.definition, typeParams: base.definition.typeParams.slice(), instanceParams } };
}

const ORBIT = "https://www.orbitelectric.com/docs/Catalog/Cat37/Pages/A9.pdf";
const SWITCHES = "https://leviton.com/content/dam/leviton/commercial-industrial/product_documents/brochure/Commercial%20Industrial%20Switch%20Brochure%20Q-1223A%20AUG23v1.pdf";
const OUTLETS = "https://leviton.com/content/dam/leviton/commercial-industrial/product_documents/brochure/Straight%20Blade%20Receptacle%20Catalog%20Q-1101H.pdf";
const DUPLEX = "https://ideadigitalcontent.com/files/10962/ID-SPE-v1-5362-SW.pdf";
const GFCI = "https://leviton.com/content/dam/leviton/residential/product_documents/product_bulletin/GFCI-Product-Bulletin.pdf";

function junction(base: LibraryEntry, equipment: boolean): LibraryEntry {
  const { box, cylinder, geometry } = productBody();
  const size = 4 * IN, d = 2.125 * IN, h = size / 2;
  box(metal, 0, -d + 0.8, h, size, 1.6, size);
  for (const side of [-1, 1]) {
    box(metal, side * (h - 0.8), -d / 2, h, 1.6, d, size);
    box(metal, 0, -d / 2, h + side * (h - 0.8), size - 3.2, d, 1.6);
    box(metal, side * 41, -1.2, h + side * 45, 14, 2.4, 10);
    cylinder(dark, side * 41, -1, h + side * 45, 2.3, 2.2, "y");
    for (const x of [-29, 0, 29]) {
      // Two half-inch KOs and one concentric KO on each edge.
      for (const r of x ? [11] : [14, 11]) {
        cylinder(r === 14 ? dark : mat.rmcConduit, side * (h - 0.6), -d / 2, h + x, r, 2, "x");
        cylinder(r === 14 ? dark : mat.rmcConduit, x, -d / 2, h + side * (h - 0.6), r, 2);
      }
    }
    for (const z of [-21, 21]) cylinder(mat.rmcConduit, side * 21, -d + 1, h + z, side * z > 0 ? 14 : 11, 2.4, "y");
  }
  cylinder(metal, 0, -d + 2, h, 6, 4, "y");
  cylinder(brass, 0, -d + 4, h, 3, 3, "y");
  const line = power(base, [0, -d / 2, size + 0.4], up, "Supply knockout");
  const outlet = leg(line, "out", equipment ? "Equipment whip" : "Branch continuation", [0, -d / 2, -0.4], "out");
  outlet.direction = down;
  const suffix = equipment ? " · " + line.poles + "P" : "";
  return productOption(base, {
    manufacturer: "Orbit Industries", model: "4SDB-MKO" + suffix, sheet: ORBIT, material: metal, geometry,
    reference: "A9 • 4″ square, 2⅛″ deep welded box, 30.3 in³. Eight ½″ and four multi-size side knockouts. Two of each in back. Wiring points are project selections. Cover and whip by installer.",
    connectors: [line, outlet],
  });
}

function wallDevice(base: LibraryEntry, slug: string): LibraryEntry {
  const { box, cylinder, geometry } = productBody();
  const isSwitch = slug.startsWith("switch-");
  const dimmer = slug === "switch-dimmer";
  const gfci = slug === "gfci-receptacle" || slug === "countertop-receptacle";
  const controlled = slug === "controlled-receptacle";
  const horizontal = slug === "receptacle-nema-6-20r";
  const locking = slug === "receptacle-twist-lock";
  const four = slug === "switch-four-way";
  const three = slug === "switch-three-way";
  const ceiling = slug === "ceiling-receptacle";
  const depth = gfci ? 26 : dimmer ? 35.8 : four ? 22.8 : isSwitch ? 26.1 : horizontal ? 22.5 : locking ? 42.8 : 21.1;
  const strap = dimmer ? 105.4 : four ? 102.9 : locking ? 92 : 103.2;
  const breadth = dimmer ? 53.8 : gfci ? 42.7 : horizontal ? 38.9 : 33.3;
  const h = 60;
  const line = power(base, [0, -depth, h - 12], back, controlled ? "Always-on half" : "Line");
  const connectors = [line];
  const detail: Pick<ProductOption, "sheet" | "model" | "reference"> = { sheet: DUPLEX, model: "5362-SW", reference: "20 A, 125 V • NEMA 5-20R. Duplex strap and mounting centers per drawing, p. 2." };
  // Y=0 is the finish face. Front graphics and the plate are schematic.
  box(dark, 0, -depth / 2, h, breadth - 5, depth, gfci || dimmer ? 68 : 54);
  box(metal, 0, -0.8, h, breadth, 1.6, strap);
  box(white, 0, 2, h, 69.85, 4, 114.3);
  for (const side of [-1, 1]) {
    cylinder(metal, 0, 4.4, h + side * 41.65, 3, 1.1, "y");
    box(dark, 0, 5, h + side * 41.65, 4, 0.25, 0.7);
    for (const dz of [-14, 14]) cylinder(brass, side * (breadth / 2 - 2), -depth / 2, h + dz, 4, 3, "x");
  }
  if (isSwitch) {
    detail.sheet = four ? "https://leviton.com/content/dam/leviton/commercial-industrial/product_documents/dimensional_drawing/CATSTD-01224-000-D01.PDF" : dimmer ? "https://leviton.com/content/dam/leviton/residential/product_documents/product_specification/Leviton-IllumaTech-Product-Bulletin.pdf" : SWITCHES;
    detail.model = dimmer ? "IP710-DL" : four ? "1224-2W" : three ? "1223-2W" : "1221-2W";
    detail.reference = dimmer ? "IllumaTech pp. 4–6 • 10 A LED, 120/277 VAC. 35.8 mm recess and separate 0–10 V pair. Single-location wiring shown."
      : "Industrial toggle, 20 A, 120/277 VAC. " + (four ? "1224 drawing • 83 mm mounting centers." : "Catalog p. 7 and Leviton dimensional data • 83.3 mm mounting centers.");
    box(dark, 0, 4.4, h, dimmer ? 35 : 14, 1.4, dimmer ? 68 : 26);
    if (dimmer) {
      box(white, 0, 6, h + 10, 32, 4, 44);
      box(dark, 0, 8.2, h + 10, 2, 0.7, 31);
      box(white, 0, 9, h + 15, 26, 3, 7);
      box(white, 0, 6, h - 23, 31, 4, 19);
      cylinder(mat.copperBusbar, 0, 8.4, h - 24, 1.5, 1, "y");
      connectors.push(control("dim", "0–10 V pair", [10, -depth, h], back, "out"));
    } else {
      box(white, 0, 6, h, 11, 4, 21);
      box(white, 0, 11, h + 3, 9, 12, 11);
      box(white, 0, 18, h + 6, 9, 4, 9);
    }
    if (three || four) {
      // A 3-way may terminate either end of the run. The 4-way pair
      // labels explicitly designate its orientation in the circuit.
      line.label = four ? "Traveler A in" : "Common";
      if (three) line.flowDirection = "bidirectional";
      connectors.push(leg(line, "traveler_a", four ? "Traveler A out" : "Traveler A", [-7, -depth, h + 12], four ? "out" : "bidirectional"));
      connectors.push(leg(line, "traveler_b", four ? "Traveler B out" : "Traveler B", [7, -depth, h + 12], four ? "out" : "bidirectional"));
      if (four) connectors.push(leg(line, "traveler_b_in", "Traveler B in", [7, -depth, h - 12], "in"));
    } else connectors.push(leg(line, "switched", "Switched leg", [0, -depth, h + 12], "out"));
  } else if (locking) {
    detail.sheet = "https://leviton.com/content/dam/leviton/commercial-industrial/product_documents/dimensional_drawing/CATSTD-02320-000-D01.PDF";
    detail.model = "2320";
    detail.reference = "CATSTD-02320 • 20 A, 250 V locking L6-20R. 39.7 mm face diameter, 83.3 mm yoke centers.";
    cylinder(dark, 0, 5, h, 19.85, 5, "y");
    for (let j = 0; j < 3; j++) {
      const angle = j * Math.PI * 2 / 3;
      for (let i = 0; i < 7; i++) {
        const t = angle + i * 0.125;
        cylinder(metal, Math.sin(t) * 12, 7.55, h + Math.cos(t) * 12, 1.5, 0.4, "y");
      }
    }
  } else {
    if (gfci) {
      detail.sheet = GFCI;
      detail.model = "GFTR2-W";
      detail.reference = "SmartlockPro • 20 A, 125 V, 1.026″ wallbox recess. Tamper resistant with test, reset and protected feed-through.";
      box(white, 0, 5.5, h, 34, 4, 67);
      for (const z of [-4, 4]) box(dark, 0, 8, h + z, 13, 1.6, 5);
      cylinder(mat.copperBusbar, 10, 8, h, 1, 1.5, "y");
      connectors.push(leg(line, "protected", "Protected load", [0, -depth, h + 12], "out"));
    } else if (controlled) {
      detail.model = "5362-1PW";
      detail.sheet = OUTLETS;
      detail.reference = "Straight blade catalog p. 39 • split circuit, one outlet marked controlled. Coordination envelope based on the 5362 family.";
      connectors.push(leg(line, "controlled", "Switched half", [0, -depth, h + 12], "in"));
    } else if (horizontal) {
      detail.model = "5462-W";
      detail.sheet = "https://leviton.com/content/dam/leviton/commercial-industrial/product_documents/dimensional_drawing/CATSTD-05462-00X-D01.pdf";
      detail.reference = "CATSTD-05462 • 20 A, 250 V NEMA 6-20R. 103.2 mm strap, 22.5 mm recess. 208 V project supply.";
    }
    for (const dz of [-19, 19]) {
      const z = h + dz;
      if (!gfci) {
        cylinder(controlled && dz > 0 ? metal : dark, 0, 5, z, 16, 3, "y");
        cylinder(white, 0, 6.1, z, 15, 2.8, "y");
      }
      for (const side of [-1, 1]) box(dark, side * 6.35, 7.8, z + 3, horizontal ? 7 : 2, 0.8, horizontal ? 2 : 7);
      box(dark, -6.35, 7.8, z + 3, horizontal ? 2 : 7, 0.8, horizontal ? 7 : 2);
      cylinder(dark, 0, 7.8, z - 7, 2.8, 0.8, "y");
    }
  }
  if (ceiling) {
    // Turn the same device face down at the ceiling datum.
    for (const g of geometry) {
      if (g.kind === "extrusion" || g.kind === "oriented_extrusion") continue;
      const [x, y, z] = g.center;
      g.center = [x, Number(z) - h, -Number(y)];
      if (g.kind === "box") g.size = [g.size[0], g.size[2], g.size[1]];
      else if (g.axis === "y") g.axis = "z";
    }
    line.direction = up;
    line.position = [0, -12, depth];
  }
  return productOption(dimmer ? withProtocol(base, "0-10v") : base, { ...detail, manufacturer: "Leviton", material: white, geometry, connectors, values: dimmer ? { rating: 10 } : {} });
}

function quad(base: LibraryEntry): LibraryEntry {
  const { geometry, box, cylinder } = productBody();
  const w = 114.3;
  box(dark, 0, -3.2, 60, 99, 6.4, 99);
  box(white, 0, 2, 60, w, 4, w);
  for (const side of [-1, 1]) {
    cylinder(metal, 0, 4.5, 60 + side * 47, 3, 1.4, "y");
    for (const row of [-1, 1]) {
      const x = side * 24, z = 60 + row * 24;
      cylinder(metal, side * 42.95, 4.5, 60 + row * 42.95, 2.5, 1.3, "y");
      box(white, x, 7.1, z, 35, 6.2, 36);
      const sign = row > 0 ? -1 : 1;
      cylinder(dark, x, 10.55, z - sign * 9, 3.7, 0.9, "y");
      for (const slot of [-1, 1]) box(dark, x + slot * 6.35, 10.55, z + sign * 4, 2, 0.9, 9);
      box(dark, x - sign * 6.35, 10.55, z + sign * 4, 8, 0.9, 2);
    }
  }
  return productOption(base, {
    manufacturer: "Leviton", model: "21254-W", sheet: OUTLETS, material: white, geometry,
    reference: "Straight blade catalog p. 45 and 21254 dimensional diagram • 4-in-1, 20 A 125 V. 114.3 mm square face and 85.9 mm mounting pattern. Box by installer.",
    connectors: [power(base, [0, -6.4, 60], back)],
  });
}

function floorBox(base: LibraryEntry, dual: boolean): LibraryEntry {
  const { geometry, box, cylinder } = productBody();
  const w = dual ? 118 : 72;
  // The template includes two opposed ¼″ reliefs and tapered end tabs.
  // Use an inset shell, leaving room for those features in the cutout.
  const cutWidth = (dual ? 4.15625 : 2.28125) * IN;
  const cutBody = 3.3125 * IN;
  const cutOverall = 4.1875 * IN;
  const tabRoot = (dual ? 2.8125 : 1) * IN / 2;
  const tabTip = (dual ? 2.1875 : 0.375) * IN / 2;
  box(metal, 0, 0, -40, cutWidth - 2, cutBody - 2, 80);
  for (const side of [-1, 1]) {
    cylinder(metal, side * cutWidth / 2, side * (cutBody / 2 - 6.35), -10, 5.5, 20);
    geometry.push({
      kind: "extrusion", material: metal, z: -8, height: 8,
      profile: [[-tabRoot, side * (cutBody / 2 - 1)], [tabRoot, side * (cutBody / 2 - 1)], [tabTip, side * (cutOverall / 2 - 1)], [-tabTip, side * (cutOverall / 2 - 1)]],
    });
  }
  box(brass, 0, 0, 1.5, w, 121, 3);
  const line = power(base, [dual ? -23 : 0, 0, -80], down);
  const connectors = [line];
  if (dual) connectors.push(leg(line, "second", "Second gang", [23, 0, -80], "in"));
  for (const x of dual ? [-23, 23] : [0]) {
    for (const row of [-1, 1]) {
      const y = row * 21;
      cylinder(dark, x, y, 3.3, 19, 0.75);
      cylinder(brass, x, y, 4.1, 17.75, 1.5);
      box(dark, x, y, 4.8, 23, 2, 0.45);
      cylinder(metal, x, row * (cutBody / 2 - 1), -42, 11, 1, "y");
    }
  }
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) cylinder(metal, sx * (w / 2 - 7), sy * 52, 3, 2.5, 1.5);
  return productOption(base, {
    manufacturer: "Leviton", model: dual ? "35349-TFB" : "25349-TFB", sheet: dual ? "https://leviton.com/content/dam/leviton/commercial-industrial/product_documents/instruction_sheet/Installation%20Instructions.pdf" : "https://leviton.com/content/dam/leviton/commercial-industrial/product_documents/instruction_sheet/PK-93600-10-00-0G-W.pdf", material: brass, geometry,
    reference: "Installation template p. 2 • 20 A tamper-resistant duplex, brass. Cutout body " + (dual ? "4-5/32" : "2-9/32") + " × 3-5/16 in, 4-3/16 in over tabs. Include both ¼ in radius reliefs per template. Cover, depth and cable entries approximate.",
    connectors, access: ["top", 150],
  });
}

function sensor(base: LibraryEntry, occupancy: boolean): LibraryEntry {
  const { geometry, cylinder, box } = productBody();
  const r = occupancy ? 53.34 : 31.875;
  const height = occupancy ? 39.9 : 25.14;
  cylinder(white, 0, 0, -4, r, 8);
  cylinder(metal, 0, 0, -8.5, r - 1.5, 1);
  cylinder(white, 0, 0, -12, r - 3, 6);
  for (let i = 0; i < 6; i++) {
    const slice = (height - 15) / 6;
    cylinder(lens, 0, 0, -15 - (i + 0.5) * slice, (occupancy ? 18 : 6) * Math.sqrt(1 - (i / 6) ** 2), slice);
  }
  for (const s of [-1, 1]) {
    cylinder(metal, 0, s * r * 0.7, -15, 2, 1);
    if (occupancy) {
      box(white, s * 33, 0, -18, 19, 28, 9);
      for (let i = -3; i <= 3; i++) box(dark, s * 33, i * 3, -22.5, 13, 1, 1);
    }
  }
  const connectors: PartConnector[] = [
    { ...power(base, [-12, 0, 0], up, "24 VDC supply"), flow: occupancy ? 0.72 : 0.24 },
    control("signal", occupancy ? "Occupancy • 24 V active high" : "Daylight • switched 24 V", [12, 0, 0], up, "out"),
  ];
  if (occupancy) connectors.push(
    control("hvac", "HVAC isolated relay • COM/NO/NC", [0, 23, 0], up, "out"),
    control("photocell", "Occupancy with photocell • gray lead", [0, -23, 0], up, "out"),
  );
  return productOption(withProtocol(base, "low_voltage"), {
    manufacturer: "Leviton", model: occupancy ? "OSC20-M0W" : "ODC0P-S0W",
    sheet: occupancy ? "https://leviton.com/content/dam/leviton/lighting-controls/controls/product_documents/product_specification/Multi-Technology-Ceiling-Mount-Occupancy-Sensor-OSCxx-MxW-English-Data-Sheet.pdf" : "https://leviton.com/content/dam/leviton/lighting-controls/controls/product_documents/product_specification/Switching-Photocell-ODC0P-S0W-English-Data-Sheet.pdf", material: white, geometry, connectors, values: { voltage: 24 },
    reference: occupancy ? "OSCxx data pp. 2–4 • Ø106.68 × 39.90 mm, 2,000 ft² dual technology. 30 mA from remote power pack. HVAC relay and occupancy output."
      : "Switching photocell pp. 2–4 • Ø63.75 × 25.14 mm. 12–24 VDC at 10 mA, modeled at 24 VDC. Class 2 switching signal.",
  });
}

/** Provolt ODCxx drawing, p. 3. Use the printed metric dimensions. Z=0 is
 * the ceiling, with the screw terminals inside the box above the ceiling. */
function lineVoltageSensor(base: LibraryEntry): LibraryEntry {
  const { geometry, cylinder, box } = productBody();
  const recess = 29.60;
  const projection = 29.91;
  const face = 24.06;
  const terminals = 60.71 - projection;
  cylinder(white, 0, 0, recess / 2, 34, recess);
  cylinder(white, 0, 0, -4, 121.92 / 2, 8);
  // Bevel, four ultrasonic grilles, PIR lens and daylight light pipe.
  const step = (face - 8) / 8;
  for (let i = 0; i < 8; i++) cylinder(white, 0, 0, -8 - (i + 0.5) * step, 59 - i * 2.4, step);
  for (const x of [-45, 45]) for (const y of [-20, 20]) {
    cylinder(dark, x, y, -16, 8, 9);
    for (let i = -2; i <= 2; i++) box(white, x, y + 3 * i, -20.75, 16 - i * i, 1.3, 0.7);
  }
  cylinder(dark, 0, 0, -face - 0.5, 22, 1);
  const slice = (projection - face - 1) / 5;
  for (let i = 0; i < 5; i++) cylinder(lens, 0, 0, -face - 1 - (i + 0.5) * slice, 20 - i * i * 0.65, slice);
  cylinder(dark, 0, 36, -face - 0.5, 5, 1);
  cylinder(lens, 0, 36, -face - 1.4, 3.6, 1);
  for (const x of [-16, 0, 16]) {
    box(dark, x, -18, recess - 5, 13, 14, 10);
    cylinder(brass, x, -18, (recess + terminals) / 2, 4, terminals - recess);
  }
  for (const x of [-10, 10]) {
    box(white, x, 18, recess - 4, 16, 12, 8);
    for (const dx of [-4, 4]) cylinder(metal, x + dx, 18, (recess + terminals) / 2, 2.5, terminals - recess);
  }
  // PK-93308, fig. 1 groups L1/N, switched load, MAN +/- and EMER +/-.
  // 60 mA at 120 V is the sensor allowance, not the controlled lamp load.
  const line = { ...power(base, [8, -18, terminals], up, "120 VAC supply · L1 + N"), flow: 7.2 };
  const remote = (id: string, label: string, x: number): PartConnector => ({
    ...control(id, label, [x, 18, terminals], up, "in"), voltage: 12, openAsDesigned: true,
  });
  const option = productOption(withProtocol(base, "line_voltage"), {
    manufacturer: "Leviton", model: "ODC20-MDW", material: white, geometry,
    sheet: "https://leviton.com/content/dam/leviton/lighting-controls/controls/product_documents/product_specification/Provolt-Series-Multi-Technology-Occupancy-Sensors-ODCxx-English-Data-Sheet.pdf",
    reference: "Provolt pp. 3–4 • 2,000 ft² PIR + ultrasonic, integral photocell and relay. 120 VAC design, 7.2 VA sensor allowance. No remote pack. Ø121.92 × 60.71 mm overall, 29.91 mm exposed. Use a 4 in square or octagon box. Terminal locations, finishes and grille profiles schematic.",
    connectors: [
      line, leg(line, "switched", "Switched lighting load", [-16, -18, terminals], "out"),
      remote("manual", "Manual switch · MAN ±", -10), remote("emergency", "Emergency override · EMER ±", 10),
    ],
  });
  option.definition.typeParams.push({ name: "manual", label: "Installation and wiring", kind: "text" });
  option.definition.typeValues.manual = "https://leviton.com/content/dam/leviton/lighting-controls/controls/product_documents/instruction_sheet/Provolt-Multi-Technology-Ceiling-Mounted-Line-Voltage-Occupancy-Sensor-English-Instruction-Sheet.pdf";
  return option;
}

function troffer(base: LibraryEntry, emergency: boolean): LibraryEntry {
  const { geometry, box, cylinder } = productBody();
  const length = 47.75 * IN, width = 23.75 * IN, height = 2.375 * IN;
  box(white, 0, 0, 35, p("length"), p("width"), 8);
  for (const s of [-1, 1]) {
    box(metal, 0, p("width", s * 0.48), 10, p("length", 1, -10), 8, 20);
    box(metal, p("length", s * 0.49), 0, 14, 12, p("width", 1, -15), 28);
    box(white, 0, p("width", s * 0.26), 18, p("length", 1, -40), p("width", 0.37), 26);
    box(metal, 0, s * 85, 30, p("length", 1, -42), 8, 32);
    for (const x of [-1, 1]) cylinder(metal, x * 550, s * 263, 33, 7, 4);
  }
  box(lens, 0, 0, 18.5, p("length", 1, -34), 162, 37);
  box(metal, 0, 0, 50, 460, 125, (height - 50) * 2);
  if (emergency) box(mat.switchgearAnsi61, 390, 0, 47, 280, 108, 23);
  const line = power(base, [120, 0, height], up, emergency ? "Switched power" : "Power");
  const connectors = [line, control("dim", "0–10 V pair", [-120, 0, height], up, "in")];
  if (emergency) connectors.push(leg(line, "unswitched", "Unswitched charger", [390, 0, 58.5], "in"));
  return productOption(withProtocol(base, "0-10v"), {
    manufacturer: "Lithonia Lighting", model: "BLC 2X4 4000LM 35K" + (emergency ? " E10WLCP" : ""), sheet: "https://img.acuitybrands.com/public-assets/catalog/853029/d/blc.pdf?abl_version=09%2f11%2f2025+07%3a46%3a09&DOC_Type=SPEC_SHEET",
    reference: "BLC pp. 1–2 • 47¾ × 23¾ × 2⅜ in, 3,500 K. Base photometry 4,034 lm, 32 W. " + (emergency ? "10 W emergency pack shown schematically. Verify charger load." : "0–10 V driver."),
    geometry, material: white, connectors, values: { length, width, watts: 32, ...(emergency ? {} : { lumens: 4034 }) }, access: ["top", 300],
  });
}

function downlight(base: LibraryEntry): LibraryEntry {
  const { geometry, box, cylinder } = productBody();
  const length = 11.1875 * IN, width = 9.4375 * IN, height = 4.5 * IN;
  const x = -39;
  box(metal, 0, 0, 8.35, length, width, 4);
  box(metal, x, 0, 14, 170, 170, 24);
  box(white, x, 0, 4.5, 190.5, 190.5, 4.5);
  box(dark, x, 0, 1.75, 158.75, 158.75, 1.5);
  box(lens, x, 0, 0.5, 125, 125, 1);
  cylinder(metal, x, 0, 66, 54, 86);
  for (let i = 0; i < 6; i++) cylinder(dark, x, 0, 55 + i * 8, 70 - i * 4, 4);
  cylinder(metal, x, 0, height - 7, 40, 14);
  box(mat.switchgearAnsi61, 96, 0, 42, 80, 145, 77);
  for (const s of [-1, 1]) {
    box(metal, 0, s * 110, 20, length, 8, 33);
    cylinder(metal, 96, s * 72, 42, 13, 2, "y");
    cylinder(dark, 96, s * 42, 80.5, 11, 1);
  }
  return productOption(withProtocol(base, "0-10v"), {
    manufacturer: "Lithonia Lighting", model: "LDN6SQ 35/15 LS6 AR LSS MVOLT EZ1", sheet: "https://img.acuitybrands.com/public-assets/catalog/564951/ldn6sq.pdf?abl_version=11%2f24%2f2026+10%3a11%3a17&DOC_Type=SPEC_SHEET",
    reference: "LDN6SQ pp. 1, 5 • 1,500 lm nominal, 17.5 W. 4½″ high. Square 7⅛″ ceiling opening, 7½″ trim. Mounting rails and J-box shown schematically.",
    geometry, material: metal, values: { length, width, watts: 17.5 }, access: ["top", 200],
    connectors: [power(base, [96, 42, 81], up), control("dim", "0–10 V pair", [96, -42, 81], up, "in")],
  });
}

function pendant(base: LibraryEntry): LibraryEntry {
  const { geometry, box, cylinder } = productBody();
  const length = 48 * IN, width = 2.5 * IN, height = 4.5 * IN;
  const drop = "suspension_drop";
  const offset = (add: number) => p(drop, 1, add);
  const hardware = withProtocol(base, "0-10v");
  hardware.definition.typeParams.push({ name: drop, label: "Suspension drop", kind: "length", unit: "mm", min: 100, max: 36 * IN });
  box(metal, 0, 0, height / 2, p("length"), width - 5, height - 12);
  box(lens, 0, 0, 3, p("length"), width - 6, 6);
  box(lens, 0, 0, height - 3, p("length"), width - 6, 6);
  for (const s of [-1, 1]) {
    box(white, 0, s * (width / 2 - 1.5), height / 2, p("length"), 3, height);
    box(white, p("length", 0.5 * s, -2 * s), 0, height / 2, 4, width, height);
    const x = p("length", s * 0.5, -45 * s);
    cylinder(metal, x, 0, p(drop, 0.5, height), 1.3, p(drop));
    cylinder(metal, x, 0, height + 10, 5, 20);
    cylinder(white, x, 0, offset(height - 6), 55, 12);
    cylinder(dark, x, 0, offset(height - 15), 5, 6);
  }
  cylinder(white, -530, 0, p(drop, 0.5, height), 4, p(drop));
  return productOption(hardware, {
    manufacturer: "Mark Architectural Lighting", model: "SLOT 2 S2PID 4FT 600LMF I600LMF ZT", sheet: "https://img.acuitybrands.com/public-assets/catalog/1252937/mark-architectural-lighting-slot-2-s2pid-pendant.pdf?abl_version=09%2f24%2f2026+11%3a40%3a30&DOC_Type=SPEC_SHEET",
    reference: "S2PID pp. 1–2 • 2½ × 4½ in extrusion, 4 ft run. Direct 4.68 W/ft plus indirect 3.82 W/ft. Adjustable 36A suspension. Confirm canopy locations.",
    material: white, geometry, values: { length, width, watts: 34, [drop]: 24 * IN },
    sizes: { param: drop, mm: [12 * IN, 18 * IN, 24 * IN, 36 * IN] },
    connectors: [power(base, [-540, 0, offset(height)], up), control("dim", "0–10 V pair", [-570, 0, offset(height)], up, "in")],
  });
}

function exitSign(base: LibraryEntry, combo: boolean): LibraryEntry {
  const { box, cylinder, geometry } = productBody();
  const length = (combo ? 16.46 : 11.63) * IN, depth = (combo ? 2.05 : 1.63) * IN, h = (combo ? 7.24 : 7.2) * IN;
  const body = 11.63 * IN;
  box(white, 0, (depth - 3) / 2, h / 2, body, depth - 3, h);
  box(metal, 0, depth - 3, h / 2, body - 4, 1, h - 4);
  box(white, 0, depth - 2, h / 2, body - 6, 2, h - 6);
  if (combo) for (const s of [-1, 1]) {
    const x = s * (length / 2 - 29);
    box(white, s * body / 2, depth / 2, h * 0.68, 23, 12, 16);
    cylinder(white, x, depth / 2, h * 0.68, 29, depth - 4, "y");
    cylinder(metal, x, depth - 2, h * 0.68, 25, 2, "y");
    cylinder(lens, x, depth - 1, h * 0.68, 23, 2, "y");
  }
  // Raised stencil, read looking toward the wall. Lettering is symbolic.
  const stroke = (x: number, z: number, w: number, height: number) => box(dark, x, depth - 1, h / 2 + z, w, 2, height);
  stroke(103, 0, 14, 152);
  for (const z of [-69, 0, 69]) stroke(80, z, 42, 14);
  for (let i = -8; i <= 8; i++) {
    stroke(23 + i * 3, i * 8.5, 14, 9);
    if (i) stroke(23 - i * 3, i * 8.5, 14, 9);
  }
  stroke(-31, 0, 14, 152);
  stroke(-84, 0, 14, 152);
  stroke(-84, 69, 64, 14);
  cylinder(dark, 0, depth / 2, 1, 4, 3);
  return productOption(base, {
    manufacturer: "Lithonia Lighting", model: combo ? "ECRG RD M6" : "EXRG EL M6",
    sheet: combo ? "https://img.acuitybrands.com/public-assets/catalog/2131609/contractor-select-ecrg-led.pdf?abl_version=11%2f13%2f2026+09%3a32%3a48&DOC_Type=SPEC_SHEET" : "https://img.acuitybrands.com/public-assets/catalog/2131600/contractor-select-exrg-led-exits.pdf?abl_version=12%2f09%2f2026+09%3a07%3a39&DOC_Type=SPEC_SHEET", material: white, geometry,
    reference: "pp. 1–2 • Wall mount, battery backup, 120/277 V. " + (combo ? "16.46 × 2.05 × 7.24 in overall. Twin emergency heads." : "11.63 × 1.63 × 7.2 in.") + " Lettering and test switch schematic.",
    values: { length, width: depth, watts: combo ? 2 : 1 },
    connectors: [power(base, [0, 0, h / 2], back, "Unswitched 120/277 V")],
  });
}

function wallPack(base: LibraryEntry): LibraryEntry {
  const { geometry, box, cylinder } = productBody();
  const length = 11.5 * IN, width = 7 * IN, h = 9 * IN, baseDepth = 1.5 * IN;
  box(metal, 0, 2, h / 2, length - 16, 4, h - 16);
  box(dark, 0, (baseDepth + 4) / 2, h / 2, length, baseDepth - 4, h);
  box(dark, 0, width / 2, h - 27, length, width, 54);
  for (let i = 0; i < 6; i++) {
    const d = (width - baseDepth) * (6 - i) / 6;
    box(dark, 0, baseDepth + d / 2, h - 60 - 8 * i, length, d, 8);
  }
  box(metal, 0, 112, h - 105, length - 18, 111, 21);
  box(lens, 0, 112, h - 117, length - 26, 100, 5);
  for (const x of [-90, -45, 0, 45, 90]) {
    for (const y of [91, 133]) cylinder(lens, x, y, h - 121, 15, 6);
    box(dark, x, baseDepth, h * 0.27, 29, 8, 99);
  }
  for (const x of [-130, 130]) cylinder(metal, x, baseDepth, 14, 4, 4, "y");
  return productOption(withProtocol(base, "0-10v"), {
    manufacturer: "Lithonia Lighting", model: "WDGE2 LED P2 40K 80CRI T3M MVOLT SRM E10WH DMG DBLXD", sheet: "https://img.acuitybrands.com/public-assets/catalog/1008038/wdge2-led_precision_refractive_optic.pdf?abl_version=07%2f21%2f2026+04%3a06%3a17&DOC_Type=SPEC_SHEET",
    reference: "WDGE2 pp. 1–2 • 11½ × 7 × 9 in, 1½ in return. P2, 4,000 K, type III medium, integral 10 W battery. Optical layout schematic. Verify charger load.",
    geometry, material: dark, values: { length, width, watts: 19 },
    connectors: [power(base, [-42, 0, h / 2], back, "Unswitched 120/277 V"), control("dim", "0–10 V pair", [42, 0, h / 2], back, "in")],
  });
}

export function deviceProducts(bases: readonly LibraryEntry[]): LibraryEntry[] {
  return bases.flatMap(base => {
    if (!base.id.startsWith("builtin:") || !base.id.endsWith("@1")) return [];
    // Manufacturer bodies replace the generic box and its mounting dimensions.
    const typeParams = base.definition.typeParams.filter(p => !p.name.startsWith("wall_recess_"));
    if (typeParams.length !== base.definition.typeParams.length) base = { ...base, definition: { ...base.definition, typeParams } };
    const slug = base.id.slice(8, -2);
    switch (slug) {
      case "duplex-receptacle":
      case "switch-single-pole":
      case "switch-three-way":
      case "switch-four-way":
      case "switch-dimmer":
      case "gfci-receptacle":
      case "controlled-receptacle":
      case "countertop-receptacle":
      case "ceiling-receptacle":
      case "receptacle-nema-6-20r":
      case "receptacle-twist-lock": return wallDevice(base, slug);
      case "junction-box-4sq": return junction(base, false);
      case "equipment-connection-1p":
      case "equipment-connection-2p":
      case "equipment-connection-3p":
      case "hardwired-connection": return junction(base, true);
      case "occupancy-sensor-ceiling": return [sensor(base, true), lineVoltageSensor(base)];
      case "daylight-sensor": return sensor(base, false);
      case "quad-receptacle": return quad(base);
      case "floor-receptacle": return floorBox(base, false);
      case "floor-receptacle-quad": return floorBox(base, true);
      case "troffer-2x4-led": return troffer(base, false);
      case "troffer-2x4-led-em": return troffer(base, true);
      case "downlight-6-led": return downlight(base);
      case "exit-sign-led": return exitSign(base, false);
      case "linear-pendant-led": return pendant(base);
      case "exit-combo-wall-pack": return exitSign(base, true);
      case "exterior-wall-pack-led": return wallPack(base);
      default: return [];
    }
  });
}
