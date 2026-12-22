import { productBody, productOption, type Dim, type LibraryEntry, type PartConnector, type ProductOption } from "@permitzip/bim-kernel";
import { ELECTRICAL_MATERIAL as material } from "../materials";

// All dimensions are local mm. A catalog envelope includes trim and handles.
// The documented terminal topology is independent from field conduit routing.
// Entry centers, door hardware and internal positions are coordination details.
const finish = material.switchgearAnsi61;
const steel = material.emtConduit;
const dark = "architecture.charcoal_metal";
const enamel = "architecture.powder_coat_white";
const ref = (id: string) => "https://download.se.com/files?p_Doc_Ref=" + id;
const dataSheet = (sku: string) => ref(sku + "_DATASHEET") + "&p_enDocType=Product+Data+Sheet&p_File_Name=" + sku + "_DATASHEET_US_en-US.pdf";
const w = (scale = 1, add = 0): Dim => ({ param: "width", scale, add });
const d = (scale = 1, add = 0): Dim => ({ param: "depth", scale, add });
const h = (scale = 1, add = 0): Dim => ({ param: "height", scale, add });
const c150d6dSubmittal = "https://csdieselgenerators.com/Images/Generators/2712/CSDG-C150D6D-submittal.pdf";
const wallBase = 300;
const z = (scale: number, add = 0) => h(scale, wallBase + add);
type Point = PartConnector["position"];

function power(id: string, label: string, position: Point, up: boolean, input: boolean, voltage = "voltage", poles = 3): PartConnector {
  return {
    id, label, domain: "electrical", systemKind: "power", position, direction: [0, 0, up ? 1 : -1],
    shape: "none", voltage: { param: voltage }, poles, flow: 0,
    flowDirection: input ? "in" : "out", role: input ? "load" : "source",
  };
}

function control(id: string, label: string, x: Dim, y: Dim, bottom: number, flowDirection: "in" | "out"): PartConnector {
  return { id, label, flowDirection, domain: "electrical", systemKind: "electrical.controls", shape: "none", position: [x, y, bottom], direction: [0, 0, -1] };
}

function cabinet() {
  const body = productBody();
  const { box, cylinder } = body;
  box(finish, 0, d(0.5, -7), z(0.5), w(), d(1, -14), h());
  box(dark, 0, d(1, -13), z(0.5), w(1, -3), 2, h(1, -4));
  box(finish, 0, d(1, -10), z(0.5), w(1, -6), 4, h(1, -7));
  for (const side of [-1, 1]) {
    for (const level of [0.15, 0.85]) {
      cylinder(steel, w(side * 0.5, -side * 9), d(1, -7), z(level), 3, 2, "y");
    }
    cylinder(steel, w(-0.5, 1), d(0.45), z(0.5, side * 43), 18, 4, "x");
    cylinder(finish, w(-0.5, 1), d(0.45), z(0.5, side * 43), 16, 4.2, "x");
  }
  return body;
}

function panelBody(breaker: boolean) {
  const body = cabinet();
  const { box, cylinder } = body;
  box(dark, 0, d(1, -7), z(0.5), w(0.73), 2, h(0.86));
  box(finish, 0, d(1, -5), z(0.5), w(0.72), 2, h(0.855));
  for (const row of [0.14, 0.5, 0.86]) cylinder(steel, w(-0.36), d(1, -4), z(row), 4, 55);
  box(dark, w(0.294), d(1, -2), z(0.5), 24, 4, 89);
  cylinder(steel, w(0.294), d(1, -2), z(0.5, 25), 8, 4, "y");
  box(steel, w(0.294), d(1, -2), z(0.5, -12), 9, 4, 39);
  box(dark, 0, d(1, -3), z(0.84), 120, 2, 28);
  box(enamel, 0, d(1, -1), z(0.84), 98, 2, 13);
  if (breaker) box(steel, 0, d(1, -3), z(0.78), 98, 2, 28);
  return body.geometry;
}

function panels(add: AddProduct) {
  const sheet = ref("0100CT2401-SEC-09");
  for (const [slug, model, height, bus, notes] of [
    ["panelboard-225", "NQ442L2", 965.2, 225, "p. 9-8, 42 spaces, aluminum bus, MH38, main lugs only."],
    ["panelboard-225-480", "NF442L2C", 1117.6, 250, "p. 9-30, 42 spaces, copper bus, MH44, main lugs only. 250 A bus."],
    ["panelboard-225-mcb", "NQ442L2C + NQMB2HJ", 1270, 225, "p. 9-11, 42 spaces, copper bus, MH50, J-frame 225 A main selected."],
    ["panelboard-225-480-mcb", "NF442L2C + N250MJ", 1422.4, 250, "p. 9-31, 42 spaces, copper bus, MH56, 250 A bus with 225 A J-frame main."],
    ["panelboard-125-208-1ph", "NQ30L2 + NQMB2HJ", 1117.6, 225, "p. 9-10, 30 spaces, single phase, MH44, 225 A bus with 125 A H-frame main."],
  ] as const) {
    const poles = slug.endsWith("1ph") ? 2 : 3;
    const mcb = model.includes("+");
    add(slug, {
      manufacturer: "Square D", model, material: finish, sheet, reference: "Schneider Electric digest, " + notes,
      values: { width: 508, depth: 146.05, height, ...(mcb ? { bus_rating: bus } : {}) },
      geometry: panelBody(mcb),
      connectors: [
        power("feeder", "Incoming feeder", [0, d(0.5), z(1)], true, true, "voltage", poles),
        power("branch", "Branch circuit raceway", [0, d(0.5), wallBase], false, false, "voltage", poles),
      ],
    }, { bus_rating: bus });
  }
}

function transformers(add: AddProduct) {
  for (const [rating, model, width, depth, height, boxNumber, kg, impedance, efficiency] of [
    ["45", "EXN45T3H", 648, 659, 745, "19M", 167.38, 4.1, 98.45],
    ["75", "EXN75T3H", 764, 697, 851, "20M", 233.6, 4.9, 98.63],
    ["112_5", "EXN112T3H", 795, 722, 953, "21M", 328.4, 3.7, 98.8],
  ] as const) {
    const { geometry, box, cylinder } = productBody();
    box(finish, 0, 0, h(0.5, 16), w(1, -10), d(1, -18), h(1, -48));
    box(steel, 0, 0, h(1, -8), w(), d(), 16);
    for (const side of [-1, 1]) {
      box(dark, w(0.36 * side), 0, 15, 70, d(1, -30), 30);
      box(steel, w(0.36 * side), 0, 31, 86, d(), 2);
      box(steel, 0, d(side * 0.5, -side * 7), h(0.50), w(1, -26), 4, h(0.46));
      for (const row of [0.158, 0.842]) {
        box(dark, 0, d(side * 0.5, -side * 8), h(row), w(0.88), 2, h(0.185));
        for (let i = -3; i <= 3; i++) {
          box(finish, 0, d(side * 0.5, -side * 4), h(row + i * 0.026), w(0.91), 8, h(0.012));
        }
      }
      box(dark, w(0.23 * side), d(side * 0.5, -side * 3), h(0.62), 122, 4, 62);
      for (const x of [-0.44, 0.44]) {
        for (const f of [0.30, 0.70]) cylinder(steel, w(x), d(side * 0.5, -side * 3), h(f), 5, 4, "y");
      }
    }
    add("transformer-" + rating + "kva", {
      manufacturer: "Square D", model, material: finish, sheet: dataSheet(model), geometry, access: ["right", 1067],
      values: { width, depth, height },
      reference: `Data sheet pp. 1–2. ${boxNumber}, Type 2, aluminum windings, 150 °C rise. 480 Δ to 208Y/120 V. Four 13 mm mounting holes. Floor mount.`,
      connectors: [
        power("primary", "Primary · 480 V Δ", [w(-0.26), 0, h()], true, true, "primary_voltage"),
        power("secondary", "Secondary · 208Y/120 V with X0", [w(0.26), 0, h()], true, false, "secondary_voltage"),
      ],
    }, {}, { net_mass_kg: kg, impedance_percent: impedance, efficiency_percent_at_35_load: efficiency });
  }
}

function disconnects(add: AddProduct) {
  for (const [slug, model, width, depth, height, lug, hp] of [
    ["nf-30", "HU361RB", 191.77, 123.44, 377.95, "14–6 Cu or 12–6 Al", 20],
    ["nf-60", "HU362", 266.7, 162.05, 539.75, "14–3 Cu or 12–3 Al", 50],
    ["fused-60", "H362", 266.7, 162.05, 444.5, "14–3 Cu or 12–3 Al", 30],
    ["fused-100", "H363RB", 260.35, 162.05, 539.75, "14–1/0 Cu or 12–1/0 Al", 60],
  ] as const) {
    const { geometry, box, cylinder } = cabinet();
    box(dark, w(-0.1), d(1, -6), z(0.7), w(0.46), 4, h(0.15));
    box(enamel, w(-0.1), d(1, -3), z(0.67), w(0.38), 2, h(0.057));
    cylinder(steel, w(0.33), d(1, -5), z(0.5), 24, 6, "y");
    box(dark, w(0.33), d(1, -2), z(0.58), 17, 4, 98);
    box(steel, w(-0.3), d(1, -4), z(0.15), 32, 8, 25);
    for (const level of [0.27, 0.74]) cylinder(steel, w(-0.5, 5), d(1, -9), z(level), 5, 40);
    if (model.endsWith("RB")) box(steel, 0, d(1, -7), z(1, -3), w(), 14, 6);
    add("disconnect-" + slug + "-480", {
      manufacturer: "Square D", model, sheet: dataSheet(model), geometry, material: finish, access: ["left", 1067],
      values: { width, depth, height },
      reference: `Data sheet pp. 1–2. 3-pole, 600 V maximum, 480 V project use. AWG ${lug}. ${slug.startsWith("fused") ? "Class H or K. Fuse amps are a project choice." : "Non-fusible."}`,
      connectors: [
        power("line", "Line", [0, d(0.5), z(1)], true, true),
        power("load", "Switched load", [0, d(0.5), wallBase], false, false),
      ],
    }, {}, { motor_hp_at_480v_three_phase: hp });
  }
}

type EntryOffset = { name: string; label: string; value: number; min: number; max: number };
type AddProduct = (slug: string, product: ProductOption, defaults?: Record<string, number>, specs?: Record<string, number>, offsets?: EntryOffset[]) => void;

export function gearProducts(bases: readonly LibraryEntry[]): LibraryEntry[] {
  const rows: LibraryEntry[] = [];
  const add: AddProduct = (slug, product, defaults = {}, specs = {}, offsets = []) => {
    const base = bases.find(b => b.id.startsWith("builtin:" + slug + "@"));
    if (!base) return;
    const option = productOption(base, { ...product,
      retainBase: ["generator-150kw-480", "tap-box-1200-480", "ct-cabinet-meter-800-480", "panelboard-225-480", "panelboard-125-208-1ph", "panelboard-225-480-mcb"].includes(slug),
      reference: product.reference + " Hardware and field entry locations are schematic.",
      access: product.access ?? ["left", Number(base.definition.typeValues.voltage) >= 480 ? 1067 : 915],
    });
    const def = option.definition;
    if (slug.startsWith("switchboard") || slug.startsWith("ct-cabinet")) def.hosting = "floor";
    const manual = product.model.startsWith("RS150") ? "https://norwall.com/content/norwall-pim-app/assets/documents/63ade399-0918-4c34-bc3a-f51be2d1f88d_RS125RS150InstallationA056K3962019.pdf"
      : product.model.startsWith("C150D6D A061T474") ? c150d6dSubmittal
      : product.model.startsWith("AP6347-O") ? "https://www.milbankworks.com/specsheets/CD-6347.PDF"
      : product.model.startsWith("MSX-") ? "https://content.greenheck.com/public/DAMProd/Original/10001/470658MSX_iom.pdf"
      : product.manufacturer === "ASCO" ? ref("ASC-TS-DS-300-GROUP-G") : undefined;
    if (manual) {
      def.typeParams.push({ name: "manual", label: "Additional product literature", kind: "text" });
      def.typeValues.manual = manual;
    }
    if (product.model.startsWith("AP6347-O")) {
      def.typeParams.push({ name: "envelope_sheet", label: "Tap box dimensions and enclosure", kind: "text" });
      def.typeValues.envelope_sheet = "https://www.milbankworks.com/getmedia/2aec3302-4558-42f9-82af-b0d156be1821/28748724-4bfc-4657-ab03-ea48fbe052e5.pdf";
    }
    for (const [name, value] of Object.entries(specs)) {
      def.typeParams.push({ name, label: name.replace(/_/g, " "), kind: name.endsWith("_mm") ? "length" : "number", unit: name.endsWith("_mm") ? "mm" : "none", min: name.endsWith("_mm") ? 1 : 0 });
      def.typeValues[name] = value;
    }
    for (const { name, label, value, min, max } of offsets) {
      def.typeParams.push({ name, label, kind: "length", unit: "mm", min, max });
      def.typeValues[name] = value;
    }
    // Fault duty depends on the selected overcurrent protective devices.
    def.instanceParams = def.instanceParams.map(p => {
      if (p.name === "aic") {
        const param = { ...p };
        delete param.default;
        return param;
      }
      return defaults[p.name] === undefined ? p : { ...p, default: defaults[p.name] };
    });
    rows.push(option);
  };
  panels(add);
  transformers(add);
  disconnects(add);
  meters(add);
  for (const voltage of [208, 480]) {
    const base = bases.find(b => b.id === `builtin:wire-trough-${voltage}@1`);
    if (base) rows.push(wireTroughOption(base, voltage));
  }
  transfer(add);
  switchboards(add);
  serviceMain(add);
  distributionTap(add);
  makeupAir(add);
  generators(add);
  return rows;
}

/** Keep the wire trough separate from the switchgear service allowance added by add(). */
function wireTroughOption(base: LibraryEntry, voltage: number): LibraryEntry {
  const { geometry, box } = productBody();
  // Body, removable front cover and drip shield within the nominal envelope.
  box(finish, 0, d(0.49), h(0.49), w(), d(0.98), h(0.98));
  box(finish, 0, d(0.99), h(0.49), w(), d(0.02), h(0.98));
  box(finish, 0, d(0.5), h(0.99), w(), d(), h(0.02));
  return productOption(base, {
    manufacturer: "nVent HOFFMAN", model: `A8848RT · ${voltage} V system`, material: finish, geometry, retainBase: true,
    sheet: "https://nvent.widen.net/content/nrujg21rma/original/spec-00329.pdf",
    reference: "Spec-00329 pp. 1–2. A8848RT, 8 × 8 × 48 in, 14-gauge steel, NEMA 3R. System voltage is a project setting. No factory knockouts. Cover, drip shield and field entry are schematic.",
    values: { width: 1219.2, height: 203.2, depth: 203.2, enclosure: "NEMA 3R" },
    connectors: [power("line", "Line", [0, d(0.5), 0], false, true)],
  });
}

function meters(add: AddProduct) {
  for (const [count, model, width, depth, height] of [
    [4, "EZM314125", 311, 180, 1222],
    [6, "EZM316125", 311.15, 180.09, 1679.45],
  ] as const) {
    const { box, cylinder, geometry } = productBody();
    box(finish, 0, d(0.5, -13), z(0.5), w(), d(1, -26), h());
    box(steel, 0, d(1, -15), z(1, -4), w(), 30, 8);
    box(dark, 0, d(1, -24), z(0.055), w(0.93), 4, 85);
    box(finish, 0, d(1, -18), z(0.055), w(0.92), 8, 82);
    const connectors = [power("feeder", "Incoming bus · 3 phase", [0, d(0.5), z(1)], true, true)];
    for (let i = 0; i < count; i++) {
      const level = 0.11 + (i + 0.5) * 0.88 / count;
      box(dark, 0, d(1, -25), z(level - 0.44 / count), w(0.96), 2, 3);
      cylinder(steel, -37, d(1, -17), z(level), 92, 18, "y");
      cylinder(dark, -37, d(1, -9), z(level), 84, 16, "y");
      cylinder(finish, -37, d(1, -5), z(level), 78, 10, "y");
      box(dark, 98, d(1, -23), z(level), 68, 6, 134);
      box(finish, 98, d(1, -16), z(level), 64, 8, 130);
      box(enamel, 98, d(1, -11), z(level, 42), 54, 2, 19);
      box(steel, 98, d(1, -9), z(level, -44), 38, 6, 20);
      connectors.push(power("tenant_" + (i + 1), "Tenant " + (i + 1) + " · 1 phase",
        [w((i + 0.5) / count - 0.5), d(0.5), wallBase], false, false, "voltage", 2));
    }
    add("meter-stack-" + count + "gang-208", {
      manufacturer: "Square D", model, material: finish, geometry, connectors, sheet: dataSheet(model),
      reference: "EZ Meter-Pak data sheet p. 1. Surface Type 3R steel, 800 A aluminum bus, 208Y/120 V, 4 wire. Ringed 125 A five-jaw sockets without bypass. Meters by utility.",
      values: { width, depth, height, bus_rating: 800, circuits: count * 2 },
    }, {}, { socket_rating_a: 125 });
  }
}

function transfer(add: AddProduct) {
  const { geometry, box, cylinder } = cabinet();
  box(dark, 0, d(1, -7), z(0.72), 280, 2, 203);
  box(steel, 0, d(1, -5), z(0.72), 266, 2, 188);
  box(dark, -28, d(1, -3), z(0.72, 28), 141, 2, 58);
  for (const x of [-77, -36, 5, 46, 87]) cylinder(dark, x, d(1, -2), z(0.72, -43), 13, 4, "y");
  for (const dy of [5, 25, 45, 65]) cylinder(enamel, 92, d(1, -2), z(0.72, dy), 6, 4, "y");
  for (const side of [-1, 1]) {
    cylinder(steel, w(0.46), d(1, -4), z(0.5, side * 330), 15, 8, "y");
    cylinder(steel, w(-0.49), d(1, -5), z(0.5, side * 460), 5, 95);
  }
  add("ats-400-480", {
    manufacturer: "ASCO", model: "J03ATSB30400NG0C", material: finish, geometry,
    sheet: ref("ASC-TS-DS-300-ORDERING"),
    reference: "300 Series ordering guide pp. 2–3. Type 1, 400 A, 480 V, switched neutral, open transition, Group G. One #4–600 kcmil or two 1/0–250 per terminal.",
    values: { width: 609.6, height: 1422.4, depth: 355.6 },
    connectors: [
      power("normal", "Normal source", [w(-0.26), d(0.5), z(1)], true, true),
      power("emergency", "Emergency source", [w(0.26), d(0.5), z(1)], true, true),
      power("load", "Transferred load", [0, d(0.5), wallBase], false, false),
      control("engine_start", "Engine start contacts", w(-0.39), d(0.33), wallBase, "out"),
      control("remote_test", "Remote test", w(-0.28), d(0.33), wallBase, "in"),
      control("normal_aux", "Normal position contacts", w(0.28), d(0.33), wallBase, "out"),
      control("emergency_aux", "Emergency position contacts", w(0.39), d(0.33), wallBase, "out"),
    ],
  }, {}, { shipping_weight_lb: 270 });
}

function switchboards(add: AddProduct) {
  for (const [slug, model, bays, layout] of [
    ["switchboard-800-480", "QED-2 · 800 A combination", 1, "p. 66 table 22. PowerPacT M with I-Line feeders."],
    ["switchboard-sections-1600-480", "QED-2 · 1600 A lineup", 3, "pp. 65–67 tables 21 and 23. R-frame main and two I-Line distribution sections."],
    ["ct-cabinet-meter-800-480", "QED-2 · 800 A utility CT", 1, "p. 67 table 23. Floor-mounted NEMA utility compartment. Confirm utility metering arrangement."],
  ] as const) {
    const ct = slug.startsWith("ct-");
    const { geometry, box, cylinder } = productBody();
    const connectors = [power("line", "Incoming service", [w(-0.5 + 0.5 / bays), d(0.5), 0], false, true)];
    for (let i = 0; i < bays; i++) {
      const center = (i + 0.5) / bays - 0.5;
      const x = (offset = 0) => w(center, offset);
      const span = (gap: number) => w(1 / bays, -gap);
      box(dark, x(), d(0.5), 19, span(4), d(1, -18), 38);
      box(finish, x(), d(0.5, -10), h(0.5, 19), span(2), d(1, -20), h(1, -38));
      box(dark, x(), d(1, -18), h(0.5, 19), span(12), 4, h(1, -58));
      for (const sign of [-1, 1]) {
        box(steel, x(), d(1, -10), h(0.5 + sign * 0.442, 19), span(18), 12, h(0.084));
        for (const dy of [-25, 0, 25]) box(dark, x(), d(1, -2), h(0.5 + sign * 0.442, 19 + dy), span(185), 4, 9);
      }
      if (ct) {
        for (const level of [0.245, 0.773]) box(finish, x(), d(1, -12), h(level), span(18), 8, h(0.26));
        for (const side of [-1, 1]) {
          box(finish, x(226 * side), d(1, -12), h(0.509), w(0.5, -14), 8, h(0.26));
          cylinder(steel, x(28 * side), d(1, -4), h(0.509), 17, 8, "y");
        }
        connectors.push(control("meter", "CT secondary to meter", w(0.34), d(0.24), 0, "out"));
      } else if (i === 0) {
        box(finish, x(), d(1, -12), h(0.705), span(18), 8, h(0.393));
        box(dark, x(), d(1, -6), h(0.68), 238, 4, 325);
        box(steel, x(), d(1, -3), h(0.68), 158, 2, 238);
        box(dark, x(), d(1, -1), h(0.68), 94, 2, 33);
        box(enamel, x(), d(1, -6), h(0.8), 190, 4, 40);
        if (bays === 3) box(finish, x(), d(1, -12), h(0.311), span(18), 8, h(0.39));
      }
      if (!ct && (i > 0 || bays === 1)) {
        const middle = i === 0 ? 0.311 : 0.509;
        const extent = i === 0 ? 0.39 : 0.786;
        box(finish, x(), d(1, -12), h(middle), span(18), 8, h(extent));
        box(dark, x(), d(1, -6), h(middle), 344, 4, h(extent * 0.88));
        for (let row = -3; row <= 3; row++) box(steel, x(-32), d(1, -2), h(middle + row * extent * 0.121), 210, 4, h(extent * 0.088));
      }
      if (bays === 1 || i > 0) connectors.push(power("load_" + i, ct ? "Metered service" : "Distribution feeders · bay " + (i + 1), [x(), d(0.5), h()], true, false));
    }
    add(slug, {
      manufacturer: "Square D", model, material: finish, geometry, connectors, sheet: ref("2700CT1101"),
      values: { ...(bays === 3 ? { section_width: 914.4 } : { width: 914.4 }), height: 2324.1, depth: 914.4 },
      reference: "Power-Style QED-2, " + layout + " Estimated arrangement. Obtain certified drawings before fabrication.",
    });
  }
}

// CD-6347, cover off as drawn. Each index sits below the four bus
// rows to mark a connection position without modeling individual holes.
// Each electrical terminal represents all three phases plus neutral.
function distributionTap(add: AddProduct) {
  const { box, cylinder, geometry } = productBody();
  box(finish, 0, 3, z(0.5), w(), 6, h());
  box(finish, 0, d(0.5), z(1, -8), w(), d(), 16);
  box(finish, 0, d(0.5), wallBase + 4, w(), d(), 8);
  box(finish, 0, d(1, -5), wallBase + 66, w(), 10, 132);
  for (const side of [-1, 1]) {
    const x = w(side * 0.5, -5 * side);
    box(finish, x, d(0.5), z(0.5), 6, d(), h());
    box(steel, x, d(0.25), z(0.21), 10, d(0.48), h(0.32));
    for (const level of [0.065, 0.35]) {
      for (const row of [0.04, 0.45]) cylinder(dark, x, d(row), z(level), 7, 10, "x");
    }
  }
  for (const level of [0.405, 0.56, 0.715, 0.87]) {
    box(material.copperBusbar, 0, 62, z(level), w(0.85), 12, 88);
    for (const side of [-1, 1]) box(dark, w(0.40 * side), 33, z(level), 42, 60, 92);
  }
  for (let i = -6; i <= 6; i++) {
    box(dark, w(i * 0.056), 7, z(0.315), 9, 2, 25);
  }
  add("tap-box-1200-480", {
    manufacturer: "Milbank", model: "AP6347-O · 480Y/277 V · Non-UL", material: finish, geometry,
    sheet: "https://www.milbankworks.com/specsheets/1191596_SS.pdf",
    reference: "AP6347-O p. 1. Non-UL. Confirm utility and local approval. 1200 A, 600 VAC max. Copper bus, 13 positions per phase and neutral. One feed and 12 taps assumed. Cover off. Multi-Position Tap Box table gives 24⅛ in depth and NEMA 3R. CD-6347 gives 23⅞ in inside.",
    values: { width: 781.05, depth: 612.775, height: 1092.2, voltage: 480 },
    connectors: [
      power("line", "Incoming service", [0, d(0.5), wallBase], false, true),
      ...Array.from({ length: 12 }, (_, i) => ({
        ...power("tap_" + (i + 1), "Tap " + (i + 1), [w(i < 6 ? -0.5 : 0.5), d(0.09 + 0.15 * (i % 3)), z(i % 6 < 3 ? 0.14 : 0.28)], false, false),
        direction: [i < 6 ? -1 : 1, 0, 0] as PartConnector["direction"],
      })),
    ],
  }, {}, { max_voltage: 600, positions_per_phase: 13, weight_lb: 105 });
}

function serviceMain(add: AddProduct) {
  const { geometry, box, cylinder } = cabinet();
  box(steel, 0, d(1, -4), z(1, -4), w(), 8, 8);
  box(dark, 0, d(1, -7), z(0.66), w(1, -44), 2, 4);
  for (const side of [-1, 1]) {
    box(dark, w(0.45 * side), d(1, -5), z(0.51), 35, 6, 78);
    box(steel, w(0.45 * side), d(1, -1), z(0.51), 22, 2, 50);
    cylinder(steel, w(0.45 * side), d(1, -4), z(0.84), 9, 8, "y");
  }
  box(steel, 0, d(1, -6), z(0.84), 260, 4, 112);
  box(enamel, 0, d(1, -3), z(0.84), 246, 2, 98);
  add("tap-box-1200-480", {
    manufacturer: "Square D", model: "EZM31200TBU · 208Y/120 V", material: finish, geometry, sheet: dataSheet("EZM31200TBU"),
    reference: "EZ Meter-Pak p. 1. Underground main lugs unit, 1200 A, 208Y/120 V only in this design. 240 VAC maximum. Meter center bus only, incompatible with 480 V service. EUSERC, 3 line and 3 neutral studs. Ground 6 AWG–300 kcmil.",
    values: { width: 842.26, depth: 296.67, height: 1135.63, voltage: 208 },
    access: ["left", 915],
    connectors: [
      power("line", "Underground feed", [0, d(0.5), wallBase], false, true),
      { ...power("load", "Meter bus", [w(0.5), d(0.5), z(0.82)], true, false), direction: [1, 0, 0] },
    ],
  });
}

function makeupAir(add: AddProduct) {
  const { box, cylinder, geometry } = productBody();
  const l = (scale: number, add = 0): Dim => ({ param: "length", scale, add });
  const coat = "mechanical.ahu_enamel";
  const galvanized = "mechanical.galvanized_duct";
  const inlet = { param: "inlet_width_mm" };
  const outlet = { param: "outlet_width_mm" };
  const inletHeight = { param: "inlet_height_mm" };
  const outletHeight = { param: "outlet_height_mm" };
  box(dark, 0, 0, 48, l(0.98), w(0.98), 96);
  box(coat, 0, 0, h(0.5, 38), l(1, -50), w(1, -60), h(1, -116));
  box(galvanized, 0, 0, h(1, -10), l(1), w(), 20);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const mid = (i - 1) * 0.32;
      box(dark, l(mid), w(0.5 * side, -side * 27), h(0.5, 38), l(0.31), 6, h(0.77));
      box(coat, l(mid), w(0.5 * side, -side * 18), h(0.5, 38), l(0.31, -8), 12, h(0.77, -8));
      for (const level of [0.31, 0.75]) {
        cylinder(steel, l(mid - 0.15), w(0.5 * side, -side * 12), h(level), 7, 78);
        box(dark, l(mid + 0.13), w(0.5 * side, -side * 6), h(level), 35, 12, 63);
      }
    }
  }
  box(galvanized, l(0.5, -13), 0, h(0.5), 24, { ...inlet, add: 42 }, { ...inletHeight, add: 42 });
  box(dark, l(0.5, -1), 0, h(0.5), 2, inlet, inletHeight);
  for (let row = -4; row <= 4; row++) {
    // Opening center is tied to the case. Louver count follows this selected configuration.
    box(galvanized, l(0.5, -2), 0, h(0.50 + 0.04 * row), 4, inlet, 12);
  }
  box(galvanized, l(-0.31), 0, 4, { ...outletHeight, add: 38 }, { ...outlet, add: 38 }, 6);
  box(dark, l(-0.31), 0, 1, outletHeight, outlet, 2);
  box(dark, 0, w(0.5, -9), h(0.68), 235, 6, 166);
  box(enamel, 0, w(0.5, -5), h(0.68), 164, 2, 82);
  add("makeup-air-unit-480", {
    manufacturer: "Greenheck", model: "MSX-P115-H22 · electric heat", material: coat, geometry,
    sheet: "https://content.greenheck.com/public/DAMProd/Original/10002/MSX_catalog.pdf",
    reference: "MSX catalog pp. 3–7. 15 in plenum fan, 24 V controls, electric heat without cooling. Cabinet, openings and electrical duty are project estimates pending CAPS selection. IOM 470658 p. 6 requires 42 in controls-side access.",
    access: ["left", 1066.8],
    connectors: [
      { id: "outdoor_air", label: "Outdoor air", domain: "duct", systemKind: "outside_air", position: [l(0.5), 0, h(0.5)], direction: [1, 0, 0], shape: "rect", width: inlet, height: inletHeight, endType: "mechanical.flanged", intake: "hood", flow: { param: "outdoor_cfm" }, flowDirection: "in" },
      { id: "supply", label: "Supply downblast", domain: "duct", systemKind: "supply_air", position: [l(-0.31), 0, 0], direction: [0, 0, -1], widthAxis: [0, 1, 0], shape: "rect", width: outlet, height: outletHeight, endType: "mechanical.flanged", flow: { param: "supply_cfm" }, flowDirection: "out" },
      { ...power("power", "Fan and heater", [0, w(0.35), 0], false, true), flow: { param: "load_va" }, loadClass: "hvac" },
      control("remote", "Remote enable · 24 V", l(0.14), w(0.35), 0, "in"),
      control("thermostat", "Room sensor", l(0.18), w(0.35), 0, "in"),
    ],
  }, {}, { inlet_width_mm: 762, inlet_height_mm: 457.2, outlet_width_mm: 609.6, outlet_height_mm: 304.8 });
}

// Cummins A060C858, sheets 1–2. Centered on the skid, radiator toward +X.
// The tabulated ADS-209 alternator matches B943-2, 277/480 V, R002-2.
// Positions inside the shaded stub-up areas are project choices.
function diesel480(add: AddProduct) {
  const { geometry, box, cylinder } = productBody();
  const fuelX = (add: number): Dim => ({ param: "fuel_entry_mm", add: add - 1434 });
  const breakerX: Dim = { param: "breaker_entry_mm", add: -1434 };
  const fuelY = 726 - 508;
  const exhaustX = 1434 - 795;
  const exhaustY = 726 - 508;
  const intakeX = 330;
  const intakeZ = 1050;

  // Rails, cross members and mounting points.
  for (const sign of [-1, 1]) {
    box(dark, 0, sign * 483, 85, 2868, 50, 170);
    for (const offset of [50, 1671, 2818]) cylinder(dark, 1434 - offset, sign * 483, 170, 10.5, 3);
  }
  for (const offset of [170, 2620]) box(steel, 1434 - offset, 0, 110, 90, 916, 120);
  // Breaker enclosure, access covers, PowerCommand panel and E-stop.
  box(finish, -790, 0, 527, 910, 690, 714);
  for (const x of [-1010, -790, -570]) {
    box(dark, x, -347, 566, 162, 6, 206);
    box(finish, x, -352, 566, 150, 6, 194);
  }
  box(dark, -508, 349, 701, 146, 10, 112);
  box(enamel, -508, 356, 718, 112, 4, 54);
  cylinder(dark, -378, 357, 701, 32, 24, "y");
  box(steel, -1298, 0, 506, 98, 590, 570);

  // QSB7 inline six, intake cleaner, exhaust stub and radiator.
  cylinder(dark, -242, 0, 526, 300, 186, "x");
  box(finish, 281, 0, 557, 860, 465, 758);
  for (let i = 0; i < 6; i++) {
    box(steel, -72 + i * 139, 0, 971, 128, 410, 70);
    cylinder(dark, -72 + i * 139, 270, 819, 36, 110, "y");
  }
  cylinder(steel, 282, 309, 819, 50, 796, "x");
  cylinder(finish, intakeX, 0, intakeZ, 106, 556, "y");
  cylinder(dark, exhaustX, exhaustY, 1047, 44, 456);
  box(finish, 1158, 0, 768, 212, 915, 1140);
  box(dark, 1267, 0, 666, 6, 807, 900);
  for (let i = 0; i < 4; i++) box(steel, 1273, 0, 360 + 200 * i, 6, 807, 12);
  box(finish, 1158, 0, 1357, 212, 915, 38);
  cylinder(steel, 1208, 0, 1390.5, 37, 29);
  cylinder(dark, 886, 0, 665, 386, 332, "x");
  for (const y of [-416, 416]) {
    for (const z of [228, 665, 1112]) cylinder(steel, 1270, y, z, 7, 12, "x");
  }

  // Flexible hoses terminate in ¼ in male NPT at the foundation. Model
  // nominal services separately from the larger outside fitting diameters.
  for (const side of [-1, 1]) {
    cylinder(steel, fuelX(40 * side), fuelY, 95, 9, 190);
    cylinder(dark, fuelX(40 * side), fuelY, 20, 14, 22);
  }
  cylinder(steel, breakerX, -390, 85, 44, 170);
  for (const x of [-704, -544, -464]) cylinder(steel, x, 390, 85, 18, 170);

  add("generator-150kw-480", {
    manufacturer: "Cummins", model: "C150D6D B943-2 · 480 V diesel", geometry, material: finish,
    sheet: c150d6dSubmittal,
    reference: "Open skid, 150 kW standby at 0.8 PF (188 kVA rounded). NAD-6372 pp. 7–9, B943-2 / ADS-209. A060C858 pp. 16–17 governs over the nominal envelope on p. 5. Fuel and breaker entries measured from the alternator end. Confirm breaker stub-up, heater allowance and internal details with supplier. Fuel consumption differs from circulating flow.",
    values: { width: 2868, depth: 1016, height: 1405, kva: 187.5, voltage: 480, phases: "3", fuel: "Diesel" },
    connectors: [
      power("output", "Emergency 277/480 V", [breakerX, -390, 0], false, false),
      { ...power("heater", "Coolant heater allowance", [-704, 390, 0], false, true, "aux_voltage", 1), flow: { param: "aux_va" } },
      control("remote_start", "ATS start contacts", -544, 390, 0, "in"),
      control("alarm", "Common alarm", -464, 390, 0, "out"),
      { id: "diesel", label: "Diesel supply · ¼ in MNPT", domain: "pipe", systemKind: "plumbing_gas.diesel_supply", shape: "round", endType: "plumbing_gas.threaded", position: [fuelX(-40), fuelY, 0], direction: [0, 0, -1], diameter: 6.35, flowDirection: "in", role: "load" },
      { id: "return", label: "Diesel return · ¼ in MNPT", domain: "pipe", systemKind: "plumbing_gas.diesel_return", shape: "round", endType: "plumbing_gas.threaded", position: [fuelX(40), fuelY, 0], direction: [0, 0, -1], diameter: 6.35, flowDirection: "out", role: "source" },
      { id: "intake", label: "Air cleaner", domain: "duct", systemKind: "mechanical.combustion_air", shape: "round", position: [intakeX, -278, intakeZ], direction: [0, -1, 0], diameter: 212, flowDirection: "in", flow: { param: "combustion_scfm" }, endType: "mechanical.atmosphere", openAsDesigned: true },
      { id: "exhaust", label: "Engine exhaust · 3 in NPT", domain: "duct", systemKind: "mechanical.flue", shape: "round", endType: "mechanical.threaded_flue", position: [exhaustX, exhaustY, 1275], direction: [0, 0, 1], diameter: 76.2, flowDirection: "out", flow: { param: "exhaust_cfm" } },
      { id: "radiator", label: "Radiator discharge", domain: "duct", systemKind: "exhaust_air", shape: "rect", position: [1276, 0, 666], direction: [1, 0, 0], widthAxis: [0, 1, 0], width: 807, height: 900, flowDirection: "out", flow: { param: "cooling_scfm" }, endType: "mechanical.atmosphere", openAsDesigned: true },
    ],
  }, {}, {
    aux_voltage: 120, aux_va: 1500, wet_mass_kg: 1390, rated_rpm: 1800,
    combustion_scfm: 522, exhaust_cfm: 1258, cooling_scfm: 10800,
    exhaust_temp_f: 872, max_back_pressure_kpa: 10, standby_us_gph: 11.7, max_fuel_flow_us_gph: 27,
    fuel_supply_hose_mm: 670, fuel_return_hose_mm: 930,
  }, [
    { name: "fuel_entry_mm", label: "Fuel pair center from alternator end", value: 1403, min: 1357, max: 1449 },
    { name: "breaker_entry_mm", label: "Breaker stub from alternator end", value: 658, min: 261, max: 1055 },
  ]);
}

function generators(add: AddProduct) {
  diesel480(add);
  // The controls are dry contacts. The jacket heater is an independent load,
  // not a tap from the emergency output of the generator.
  const signals = [
    control("remote_start", "ATS start contacts", w(0.28), d(0.3), 0, "in"),
    control("alarm", "Common alarm", w(0.32), d(0.3), 0, "out"),
  ];
  const gasBody = productBody();
  const { box, cylinder } = gasBody;
  const aluminum = material.cableTrayAluminum;
  box(dark, 0, 0, 81, w(), d(1, -24), 162);
  box(aluminum, 0, 0, h(0.5, 69), w(1, -24), d(1, -40), h(1, -186));
  box(steel, 0, 0, h(1, -12), w(), d(), 24);
  for (const side of [-1, 1]) {
    for (const offset of [-0.004, 0.319]) {
      box(dark, w(offset), d(0.5 * side, -side * 17), 910, 982, 6, 1500);
      box(aluminum, w(offset), d(0.5 * side, -side * 10), 910, 973, 8, 1493);
      const edge = offset > 0 ? 1 : -1;
      cylinder(steel, w(offset, edge * 413), d(0.5 * side, -side * 3), 770, 41, 6, "y");
      box(dark, w(offset, edge * 413), d(0.5 * side, -side * 1), 741, 30, 2, 94);
      for (const level of [0.18, 0.52, 0.81]) cylinder(steel, w(offset, -edge * 485), d(0.5 * side, -side * 9), h(level), 9, 72);
    }
    box(dark, w(0.5, -9), d(0.23 * side), 933, 6, d(0.44), 1440);
  }
  for (let i = 0; i < 12; i++) {
    box(aluminum, w(0.5, -3), 0, 265 + i * 120, 6, d(0.94), 48);
    box(steel, w(-0.483, i * 53), 0, h(1, -4), 28, d(0.94), 8);
  }
  box(dark, w(-0.40), 0, h(1, -9), w(0.18), d(0.94), 2);
  cylinder(steel, w(-0.137), d(0.5, -15), 83, { param: "gas_size_mm", scale: 0.5 }, 30, "y");
  add("generator-150kw-480", {
    manufacturer: "Cummins", model: "RS150 C150N6 · 480 V natural gas", material: aluminum,
    geometry: gasBody.geometry, access: ["left", 1524],
    sheet: "https://norwall.com/content/norwall-pim-app/assets/document/9693_Cummins_150kW_Generator_RS150_Quiet_Connect_Series_NAS_6310_2021.pdf",
    reference: "NAS-6310-EN pp. 1–3. NG option, 277/480 V three phase, 250 A breaker. 973 × 1493 mm service doors, 985 mm door swing. 1¼ in NPT female gas inlet per A056K396 Fig. 40. Auxiliary circuit is a project allowance. Confirm installation drawing.",
    values: { width: 3621, depth: 1016, height: 1836, fuel: "Natural gas" },
    connectors: [
      power("output", "Emergency 277/480 V", [w(0.35), 0, 0], false, false),
      { ...power("auxiliary", "Heater and charger", [w(0.22), d(0.3), 0], false, true, "aux_voltage", 1), flow: { param: "aux_va" } },
      ...signals,
      { id: "gas", label: "Natural gas", domain: "pipe", systemKind: "natural_gas", shape: "round", endType: "plumbing_gas.threaded", position: [w(-0.137), d(0.5), 83], direction: [0, 1, 0], diameter: { param: "gas_size_mm" }, flowDirection: "in", role: "load" },
      { id: "intake", label: "Cooling and combustion air", domain: "duct", systemKind: "mechanical.combustion_air", shape: "rect", position: [w(0.5), 0, 933], direction: [1, 0, 0], width: d(0.94), height: 1440, flowDirection: "in", endType: "mechanical.atmosphere", openAsDesigned: true },
      { id: "discharge", label: "Air and exhaust discharge", domain: "duct", systemKind: "mechanical.flue", shape: "rect", position: [w(-0.4), 0, h()], direction: [0, 0, 1], width: w(0.18), height: d(0.94), flowDirection: "out", endType: "mechanical.atmosphere", openAsDesigned: true },
    ],
  }, {}, { gas_size_mm: 31.75, aux_voltage: 120, aux_va: 1500, rated_amps: 225.3, natural_gas_full_load_cfh: 1915, average_mass_kg: 1776 });

  const skid = productBody();
  for (const side of [-1, 1]) {
    skid.box(dark, 0, d(0.4 * side), 75, w(), 102, 150);
    skid.box(steel, 0, d(0.4 * side), 152, w(), 144, 4);
    skid.box(dark, w(0.22 * side), 0, 198, 142, d(0.92), 88);
  }
  skid.box(finish, w(-0.45), 0, h(0.5, 77), w(0.1), d(), h(1, -154));
  skid.box(dark, w(-0.5, -1), 0, h(0.5, 77), 2, d(0.91), h(1, -224));
  for (let i = 0; i < 12; i++) skid.box(steel, w(-0.5), 0, h(0.19 + i * 0.068), 6, d(0.91), 15);
  skid.cylinder(dark, w(-0.34), 0, h(0.54), 405, w(0.12), "x");
  skid.box(finish, w(-0.1), 0, 670, w(0.41), d(0.52), 810);
  for (let i = 0; i < 6; i++) {
    skid.box(steel, w(-0.25 + i * 0.062), 0, 1126, w(0.059), d(0.48), 102);
    skid.cylinder(dark, w(-0.25 + i * 0.062), d(0.30), 913, 52, d(0.17), "y");
  }
  skid.cylinder(steel, w(-0.1), d(0.39), 913, 66, w(0.36), "x");
  skid.cylinder(steel, w(0.046), d(0.39), h(0.5, 456), { param: "exhaust_size_mm", scale: 0.5 }, h(1, -912));
  skid.cylinder(dark, w(-0.15), d(-0.335), h(1, -167), 122, 334);
  skid.cylinder(steel, w(-0.15), d(-0.335), h(1, -14), 130, 16);
  skid.cylinder(finish, w(0.27), 0, 636, 358, w(0.33), "x");
  for (let i = 0; i < 7; i++) skid.cylinder(steel, w(0.15 + i * 0.031), 0, 636, 368, 12, "x");
  skid.box(finish, w(0.33), 0, 1113, w(0.28), d(0.65), 365);
  skid.box(dark, w(0.33), d(0.33), 1133, 262, 16, 166);
  skid.box(enamel, w(0.33), d(0.34), 1153, 188, 8, 82);
  for (const side of [-1, 1]) skid.cylinder(steel, w(-0.1, side * 49), d(0.37), 306, { param: side > 0 ? "return_mm" : "supply_mm", scale: 0.5 }, d(0.26), "y");
  add("generator-150kw-480", {
    manufacturer: "Cummins", model: "C150D6D A061T474 · 240 V diesel", geometry: skid.geometry, material: finish,
    sheet: "https://norwall.com/content/norwall-pim-app/assets/documents/835b5aca-feb0-414d-ba72-b6a29c5cdbbe_PreconfigureddieselAgSpecSheet.pdf",
    reference: "Agricultural NAS-6317 pp. 1–3. A061T474 open skid, 150 kVA, 800 A adjustable breaker. Single-phase 120/240 V selection per supplemental NAD-6372 p. 9. Confirm ordered alternator, voltage, estimated connections, pipe sizes and heater circuit with supplier.",
    values: { width: 2867, depth: 1016, height: 1415, kva: 150, voltage: 240, phases: "1" },
    connectors: [
      power("output", "Emergency 120/240 V", [w(0.32), 0, 0], false, false, "voltage", 2),
      { ...power("heater", "Coolant heater", [w(0.22), d(0.3), 0], false, true, "aux_voltage", 1), flow: { param: "aux_va" } },
      ...signals,
      { id: "diesel", label: "Diesel supply", domain: "pipe", systemKind: "plumbing_gas.diesel_supply", shape: "round", endType: "plumbing_gas.threaded", position: [w(-0.1, -49), d(0.5), 306], direction: [0, 1, 0], diameter: { param: "supply_mm" }, flowDirection: "in", role: "load" },
      { id: "return", label: "Diesel return", domain: "pipe", systemKind: "plumbing_gas.diesel_return", shape: "round", endType: "plumbing_gas.threaded", position: [w(-0.1, 49), d(0.5), 306], direction: [0, 1, 0], diameter: { param: "return_mm" }, flowDirection: "out", role: "source" },
      { id: "intake", label: "Air cleaner", domain: "duct", systemKind: "mechanical.combustion_air", shape: "round", position: [w(-0.15), d(-0.335), h()], direction: [0, 0, 1], diameter: 244, flowDirection: "in", endType: "mechanical.atmosphere", openAsDesigned: true },
      { id: "exhaust", label: "Engine exhaust", domain: "duct", systemKind: "mechanical.flue", shape: "round", endType: "mechanical.flanged", position: [w(0.046), d(0.39), h()], direction: [0, 0, 1], diameter: { param: "exhaust_size_mm" }, flowDirection: "out" },
      { id: "radiator", label: "Radiator discharge", domain: "duct", systemKind: "exhaust_air", shape: "rect", position: [w(-0.5), 0, h(0.5, 77)], direction: [-1, 0, 0], width: d(0.91), height: h(1, -224), flowDirection: "out", endType: "mechanical.atmosphere", openAsDesigned: true },
    ],
  }, {}, { supply_mm: 19.05, return_mm: 12.7, exhaust_size_mm: 101.6, aux_voltage: 120, aux_va: 1500, wet_mass_kg: 1390, rated_rpm: 1800 });
}
