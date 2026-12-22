import { projectPiece } from "./showcase-fitout";
import { basin, basinNotes, kitchenette, kitchenetteBowl, vanity } from "./showcase-casework";
import { downlight, sconce, troffer } from "./showcase-lighting";
import { signal } from "./showcase-coordination";
import { builtinPartType, BUILTIN_LIBRARY_VERSION, type ParamDef, type PartTypeDefinition } from "@permitzip/bim-kernel";
import {
  SHOWCASE_CAFE_ISLAND_VISUAL,
  SHOWCASE_COFFEE_TABLE,
  SHOWCASE_CONF_TABLE_VISUAL,
  SHOWCASE_HERO_FURNITURE_TYPES,
  SHOWCASE_LOUNGE_ARMCHAIR,
  SHOWCASE_LOUNGE_SOFA,
  SHOWCASE_OLIVE_TREE,
  SHOWCASE_WORKTABLE_VISUAL,
} from "./showcase-visual-assets";

export { SHOWCASE_LOUNGE_SOFA, SHOWCASE_LOUNGE_ARMCHAIR, SHOWCASE_COFFEE_TABLE, SHOWCASE_OLIVE_TREE, SHOWCASE_HERO_FURNITURE_TYPES };

/**
 * Commercial MEP equipment, fixtures, luminaires, and millwork
 * authored for MutinyBIM's default showcase building (`createShowcaseDemoModel`).
 *
 * Orientation convention across every wall-facing fixture/casework part:
 * - Local `y = 0` is the rear mounting wall face; the fixture projects into `+Y`.
 * - `rotationDeg = 0` faces North (+Y); `90` faces West (-X); `180` faces South (-Y); `270` faces East (+X).
 *
 * References and project allowances are distinguished in the type records (Trane RTU-1 candidate,
 * Project exhaust, Titus TMS-3-8-24X24, A.O. Smith DRE-52, Kohler K-4350 Wellcomme,
 * Kohler K-2210 Caxton, Elkay LR2522 Lustertone, Lithonia 2GTL4 / LDN6 / WDGE2).
 */

const IN = 25.4;
const FT = 304.8;

const len = (name: string, label: string): ParamDef => ({ name, label, kind: "length", unit: "mm", min: 0 });
const num = (name: string, label: string, unit: ParamDef["unit"] = "none", def?: number): ParamDef => ({
  name,
  label,
  kind: "number",
  unit,
  min: 0,
  ...(def !== undefined ? { default: def } : {}),
});
const txt = (name: string, label: string): ParamDef => ({ name, label, kind: "text" });
const bool = (name: string, label: string, def = false): ParamDef => ({ name, label, kind: "boolean", default: def });
const choice = (name: string, label: string, choices: readonly string[], def?: string): ParamDef => ({
  name,
  label,
  kind: "choice",
  choices: [...choices],
  ...(def !== undefined ? { default: def } : {}),
});
const src = () => ({ kind: "builtin" as const, libraryVersion: BUILTIN_LIBRARY_VERSION });

/** Smooth left-half semicircle polygon of radius `r` for ANSI/NEC emergency luminaire shading. */
const halfCircleLeft = (r: number, steps = 20): Array<[number, number]> =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const a = Math.PI / 2 + (Math.PI * i) / steps;
    return [Number((r * Math.cos(a)).toFixed(3)), Number((r * Math.sin(a)).toFixed(3))] as [number, number];
  });

// =============================================================================
// 1. RTU-1. Trane Precedent YHK072, RT-PRC115F-EN Tables 9, 49, 124, 178 and 179.
//    2,000 supply = 1,600 recirculated + 400 outdoor. Of 1,700 return, relieve 100.
//    The other 300 leave through the two restroom exhaust grilles on EF-1.
// =============================================================================
export const SHOWCASE_RTU: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:rtu-design-6t@1",
  definition: {
    familyName: "Rooftop unit, packaged DX",
    typeName: "Precedent YHK072 (6 ton, 460 V, 3Ø)",
    category: "mechanical_equipment",
    description: "Design candidate only. Medium staged gas heat, R-454B, economizer and Symbio. Require a project selection for humidity control, relief, curb transitions and actual option weights before release.",
    typeParams: [
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      txt("cut_sheet", "Cut sheet URL"),
      num("cooling_tons", "Nominal size (tons)", "none"),
      num("cooling_capacity_btuh", "AHRI net cooling at rated conditions", "btuh"),
      num("base_weight_lb", "Base operating weight (lb)"),
      num("heating_mbh", "Heating capacity (MBH)", "none"),
      num("input_mbh", "Gas input (MBH)", "none"),
      num("supply_cfm", "Supply airflow", "cfm"),
      num("outdoor_cfm", "Outdoor airflow", "cfm"),
      num("economizer_high_limit_f", "Economizer high limit, outdoor dry bulb (°F)", "none"),
      num("hp", "Blower motor HP", "none"),
      num("voltage", "Voltage", "v"),
      num("mca", "MCA", "a"),
      num("mocp", "MOCP", "a"),
      num("operating_weight", "Operating weight allowance (lb)", "none"),
      txt("curb_size", "Roof curb size"),
      len("service_clearance", "Service clearance"),
      txt("sequence_of_operation", "Sequence of operation"),
    ],
    typeValues: {
      manufacturer: "Trane",
      model: "YHK072A4S0M",
      cut_sheet: "[Trane Precedent RT-PRC115F-EN](https://elibrary.tranetechnologies.com/public/commercial-hvac/Literature/Product%20Catalog/RT-PRC115F-EN_08292026.pdf)",
      "material_id": "architecture.galvanized_steel",
      cooling_tons: 6,
      cooling_capacity_btuh: 78000,
      heating_mbh: 97.2,
      input_mbh: 120,
      supply_cfm: 2000,
      outdoor_cfm: 400,
      hp: 3,
      voltage: 460,
      mca: 20,
      mocp: 25,
      base_weight_lb: 937,
      operating_weight: 1300,
      curb_size: "B.0 with 14 in adapter allowance",
      service_clearance: 48 * IN,
      sequence_of_operation: "BA-102/103 · Single zone. Occupied fan proof enables measured OA and Symbio DX or staged gas heat. Recovery disabled. Unoccupied setback. Independent safeties override.",
    },
    instanceParams: [txt("circuit", "Circuit"), txt("serves", "Serves"), txt("room", "Location")],
    connectors: [
      {
        id: "supply",
        label: "Supply discharge",
        domain: "duct",
        systemKind: "supply_air",
        role: "source",
        position: [153, -205, 0],
        direction: [0, 0, -1],
        shape: "rect",
        width: 20 * IN,
        height: 10 * IN,
        endType: "mechanical.flanged",
        flowDirection: "out",
        flow: 2000,
      },
      {
        id: "return",
        label: "Return intake",
        domain: "duct",
        systemKind: "return_air",
        role: "source",
        position: [153, 1037, 0],
        direction: [0, 0, -1],
        shape: "rect",
        width: 18 * IN,
        height: 12 * IN,
        endType: "mechanical.flanged",
        flowDirection: "in",
        flow: 1700,
      },
      {
        id: "g",
        label: "Through-base gas to 1/2 in inlet",
        domain: "pipe",
        systemKind: "natural_gas",
        role: "load",
        position: [-460, -400, 0],
        direction: [0, 0, -1],
        shape: "round",
        diameter: 0.5 * IN,
        endType: "plumbing_gas.threaded",
        flowDirection: "in",
      },
      {
        id: "power",
        label: "Power",
        domain: "electrical",
        systemKind: "power",
        flowDirection: "in",
        role: "load",
        position: [-676, -650, 620],
        direction: [-1, 0, 0],
        shape: "none",
        voltage: 480,
        poles: 3,
        // Connected load estimate at 480 V using 7.0 + 4.2 compressor RLA,
        // 4.6 blower and 1.5 condenser FLA. Verify option loads on the submittal.
        flow: 14400,
      },
    ],
    // B.0 cabinet, control panels west, economizer north. The project adapter
    // shifts the two downflow connections to independent openings either side of the girder.
    geometry: [
      { kind: "box", center: [0, 0, 178], size: [1280, 2146, 356] },
      { kind: "box", center: [153, 1165, 178], size: [700, 200, 356] },
      { kind: "box", center: [0, 0, 356 + 628], size: [1352, 2251, 1256] },
      { kind: "box", center: [0, 0, 1630], size: [1352, 2251, 36] },
      { kind: "cylinder", center: [0, -600, 1655], radius: 330, height: 14, axis: "z" },
      { kind: "box", center: [0, 1326, 856], size: [980, 400, 700] },
    ],
    // The engine's local front and back faces are +X and -X respectively.
    clearances: [
      { id: "service", name: "East access", purpose: "service_access", face: "front", depth: 36 * IN, cite: "Trane RT-PRC115F-EN Fig. 35" },
      { id: "controls", name: "Control and compressor access", purpose: "service_access", face: "back", depth: 48 * IN, cite: "Trane RT-PRC115F-EN Fig. 35" },
      { id: "intake", name: "Outdoor air hood", purpose: "mechanical.airflow", face: "left", depth: 36 * IN, cite: "Trane RT-PRC115F-EN Fig. 35" },
      { id: "coil", name: "Condenser access", purpose: "service_access", face: "right", depth: 36 * IN, cite: "Trane RT-PRC115F-EN Fig. 35" },
      { id: "condenser_airflow", name: "Condenser discharge", purpose: "mechanical.airflow", face: "top", depth: 72 * IN, cite: "Trane RT-PRC115F-EN Fig. 35" },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [1352, 2251], fill: "mask", pen: "medium" },
      { kind: "rect", center: [0, 1326], size: [980, 400], fill: "mask", pen: "thin" },
      { kind: "circle", center: [0, -600], radius: 330, pen: "thin" },
      { kind: "line", from: [-280, -600], to: [280, -600], pen: "thin" },
      { kind: "line", from: [0, -880], to: [0, -320], pen: "thin" },
      { kind: "rect", center: [153, -205], size: [508, 254], pen: "thin" },
      { kind: "line", from: [-101, -332], to: [407, -78], pen: "thin" },
      { kind: "line", from: [-101, -78], to: [407, -332], pen: "thin" },
      { kind: "rect", center: [153, 1037], size: [457, 305], pen: "thin" },
      { kind: "line", from: [-76, 885], to: [382, 1189], pen: "thin" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 2. Project roof exhaust — Spun Aluminum Centrifugal Roof Exhaust Fan (EF-1)
//    Cut sheet: 18"×18" curb, 24" Ø spun hood, 300 CFM, 1/6 HP, 120V/1Ø, 42 lb
// =============================================================================
export const SHOWCASE_EXHAUST_FAN: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:ef-greenheck-g085@1",
  definition: {
    familyName: "Exhaust fan, centrifugal roof",
    typeName: "Project roof exhaust (300 CFM, 120V/1Ø)",
    category: "mechanical_equipment",
    description: "Direct-drive spun-aluminum downblast centrifugal roof exhaust fan serving stacked restrooms.",
    typeParams: [
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      num("exhaust_cfm", "Exhaust airflow", "cfm"),
      num("hp", "Motor HP", "none"),
      num("voltage", "Voltage", "v"),
      num("mca", "MCA", "a"),
      num("mocp", "MOCP", "a"),
      num("operating_weight", "Operating weight (lb)", "none"),
      txt("curb_size", "Roof curb size"),
      len("service_clearance", "Service clearance"),
      txt("sequence_of_operation", "Sequence of operation"),
    ],
    typeValues: {
      manufacturer: "Project allowance",
      model: "Downblast roof exhaust",
      "material_id": "architecture.brushed_stainless",
      exhaust_cfm: 300,
      hp: 0.17,
      voltage: 120,
      mca: 2.4,
      mocp: 15,
      operating_weight: 42,
      curb_size: "18 x 18 in",
      service_clearance: 24 * IN,
      sequence_of_operation: "Continuous during occupied hours; timeclock interlocked",
    },
    instanceParams: [txt("circuit", "Circuit"), txt("serves", "Serves"), txt("room", "Location")],
    connectors: [
      {
        id: "exhaust",
        label: "Exhaust intake",
        domain: "duct",
        systemKind: "exhaust_air",
        role: "source",
        position: [0, 0, 0],
        direction: [0, 0, -1],
        shape: "round",
        diameter: 8 * IN,
        endType: "mechanical.flanged",
        flowDirection: "in",
        flow: 300,
      },
      {
        id: "power",
        label: "Power",
        domain: "electrical",
        systemKind: "power",
        flowDirection: "in",
        role: "load",
        position: [228.5, 0, 200],
        direction: [1, 0, 0],
        shape: "none",
        voltage: 120,
        poles: 1,
        flow: 250,
      },
    ],
    geometry: [
      // 18"×18"×12" roof mounting curb
      { kind: "box", center: [0, 0, 152], size: [457, 457, 305] },
      // Spun aluminum curb cap & windband throat
      { kind: "cylinder", center: [0, 0, 305 + 90], radius: 225, height: 180, axis: "z" },
      // Spun aluminum mushroom weather shroud (24" Ø)
      { kind: "cylinder", center: [0, 0, 305 + 215], radius: 305, height: 130, axis: "z" },
      // Top motor cover cap
      { kind: "cylinder", center: [0, 0, 305 + 310], radius: 195, height: 65, axis: "z" },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [457, 457], fill: "mask", pen: "thin" },
      { kind: "circle", center: [0, 0], radius: 305, pen: "medium" },
      { kind: "circle", center: [0, 0], radius: 175, pen: "thin" },
      { kind: "line", from: [-215, -215], to: [215, 215], pen: "thin" },
      { kind: "line", from: [-215, 215], to: [215, -215], pen: "thin" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 2B. Project inline — Indoor Inline Cabinet Exhaust Fan (IMC 306.5 compliant)
//     Mounted inside Mechanical Room 103 ceiling space with 36" service access;
//     discharges vertically up through passive roof gravity hood GV-1.
// =============================================================================
export const SHOWCASE_INLINE_FAN: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:ef-greenheck-csp-b150@1",
  definition: {
    familyName: "Exhaust fan, inline cabinet",
    // The inlet and power labels share the left side of the M-202 symbol.
    schematic: { mode: "auto", heightMm: 20 },
    typeName: "Project inline (300 CFM, 120V/1Ø, Indoor)",
    category: "mechanical_equipment",
    description: "Acoustically lined indoor inline cabinet exhaust fan with 36\" bottom/front service clearance (IMC 306.3/306.5 compliant — keeps serviceable equipment off sloped roof).",
    typeParams: [
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      num("exhaust_cfm", "Exhaust airflow", "cfm"),
      num("hp", "Motor HP", "none"),
      num("voltage", "Voltage", "v"),
      num("mca", "MCA", "a"),
      num("mocp", "MOCP", "a"),
      num("operating_weight", "Operating weight (lb)", "none"),
      len("service_clearance", "Service clearance"),
      txt("sequence_of_operation", "Sequence of operation"),
    ],
    typeValues: {
      manufacturer: "Project allowance",
      model: "Indoor cabinet with round transitions",
      "material_id": "architecture.galvanized_steel",
      exhaust_cfm: 300,
      hp: 0.17,
      voltage: 120,
      mca: 2.1,
      mocp: 15,
      operating_weight: 34,
      service_clearance: 36 * IN,
      sequence_of_operation: "BA-102 · DDC requests exhaust with outdoor air. Verify fan proof and 300 CFM separately.",
    },
    instanceParams: [txt("circuit", "Circuit"), txt("serves", "Serves"), txt("room", "Location")],
    connectors: [
      {
        id: "inlet",
        label: "Exhaust inlet",
        domain: "duct",
        systemKind: "exhaust_air",
        role: "source",
        position: [0, 0, -215],
        direction: [0, 0, -1],
        shape: "round",
        diameter: 8 * IN,
        endType: "mechanical.slip",
        flowDirection: "in",
        flow: 300,
      },
      {
        id: "discharge",
        label: "Exhaust discharge",
        domain: "duct",
        systemKind: "exhaust_air",
        role: "source",
        position: [0, 0, 215],
        direction: [0, 0, 1],
        shape: "round",
        diameter: 8 * IN,
        endType: "mechanical.slip",
        flowDirection: "out",
        flow: 300,
      },
      {
        id: "power",
        label: "Power",
        domain: "electrical",
        systemKind: "power",
        flowDirection: "in",
        role: "load",
        position: [296, 0, 0],
        direction: [1, 0, 0],
        shape: "none",
        voltage: 120,
        poles: 1,
        flow: 220,
      },
      { ...signal("bas", "Start and airflow proof", [296, 0, 60], [1, 0, 0]), flowDirection: "in" },
    ],
    geometry: [
      // Insulated galvanized steel inline fan cabinet (20" × 16" × 14" H)
      { kind: "box", center: [0, 0, 0], size: [508, 406, 356] },
      // Bottom 8" inlet collar & top 8" discharge collar
      { kind: "cylinder", center: [0, 0, -195], radius: 102, height: 40, axis: "z" },
      { kind: "cylinder", center: [0, 0, 195], radius: 102, height: 40, axis: "z" },
      // Side junction box / disconnect
      { kind: "box", center: [275, 0, 0], size: [42, 140, 180] },
    ],
    clearances: [
      {
        id: "service",
        name: "Service Access Clearance",
        purpose: "service_access",
        face: "front",
        depth: 36 * IN,
        cite: "IMC 306.3",
      },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [508, 406], fill: "mask", pen: "medium" },
      { kind: "circle", center: [0, 0], radius: 145, pen: "thin" },
      { kind: "line", from: [-100, -100], to: [100, 100], pen: "thin" },
      { kind: "line", from: [-100, 100], to: [100, -100], pen: "thin" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 2C. Project gravity hood — Passive Spun-Aluminum Roof Gravity Ventilator Hood (GV-1)
//     Non-mechanical roof discharge hood (no motor/fall-protection trigger on 1:12 roof).
// =============================================================================
export const SHOWCASE_GRAVITY_HOOD: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:hood-greenheck-grs8@1",
  definition: {
    familyName: "Roof ventilator, gravity hood",
    typeName: "Project gravity hood (Passive Relief / Exhaust Hood)",
    category: "duct_accessory",
    description: "Passive spun-aluminum roof gravity ventilator hood with birdscreen and backdraft damper (no roof-mounted motor).",
    typeParams: [
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      txt("curb_size", "Roof curb size"),
    ],
    typeValues: {
      manufacturer: "Project allowance",
      model: "Passive relief hood with round transition",
      "material_id": "architecture.brushed_stainless",
      curb_size: "16 x 16 in",
    },
    instanceParams: [txt("serves", "Serves"), txt("room", "Location")],
    connectors: [
      {
        id: "throat",
        label: "Throat inlet",
        domain: "duct",
        systemKind: "exhaust_air",
        position: [0, 0, 0],
        direction: [0, 0, -1],
        shape: "round",
        diameter: 8 * IN,
        endType: "mechanical.flanged",
        flowDirection: "in",
        flow: 300,
      },
    ],
    geometry: [
      // 16"×16"×12" roof curb
      { kind: "box", center: [0, 0, 152], size: [406, 406, 305] },
      // Spun aluminum throat & weather dome (22" Ø)
      { kind: "cylinder", center: [0, 0, 305 + 80], radius: 190, height: 160, axis: "z" },
      { kind: "cylinder", center: [0, 0, 305 + 195], radius: 280, height: 105, axis: "z" },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [406, 406], fill: "mask", pen: "thin" },
      { kind: "circle", center: [0, 0], radius: 280, pen: "medium" },
      { kind: "circle", center: [0, 0], radius: 150, pen: "thin" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 3. Titus TMS-3-8-24X24 — 3-Cone Louvered Ceiling Supply Diffuser
//    Cut sheet: 24"×24" lay-in T-bar face (610 mm), 8" round neck (203 mm)
//    Origin z = 0 is the finished ceiling plane; collar extends UP into plenum.
// =============================================================================
export const SHOWCASE_DIFFUSER: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:diffuser-titus-tms-24x24@1",
  definition: {
    familyName: "Supply diffuser, 3-cone louvered",
    typeName: 'Titus TMS-3-8 (24"×24" Face, 8" Neck)',
    typeMark: "SD-1",
    category: "air_terminal",
    description: "Square ceiling supply diffuser with 3 stamped louvers and 8\" round top inlet neck.",
    typeParams: [
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      len("face_size", "Face size"),
      len("neck_diameter", "Neck diameter"),
    ],
    typeValues: {
      manufacturer: "Titus",
      model: "TMS-3-8-24X24",
      "material_id": "architecture.powder_coat_white",
      face_size: 24 * IN,
      neck_diameter: 8 * IN,
    },
    instanceParams: [
      num("airflow", "Airflow", "cfm", 400),
      txt("room", "Room"),
    ],
    connectors: [
      {
        id: "neck",
        label: "Neck",
        domain: "duct",
        systemKind: "supply_air",
        position: [0, 0, 125],
        direction: [0, 0, 1],
        shape: "round",
        diameter: 8 * IN,
        endType: "mechanical.slip",
        flowDirection: "in",
        flow: { param: "airflow" },
      },
    ],
    geometry: [
      // Outer 24"×24" lay-in ceiling trim frame flush with ceiling (z = -6..+14 mm)
      { kind: "box", center: [0, 0, 4], size: [604, 604, 20] },
      // Stepped middle louver cone recessed into plenum
      { kind: "box", center: [0, 0, 26], size: [430, 430, 28] },
      // Upper plenum backpan cone
      { kind: "box", center: [0, 0, 56], size: [290, 290, 36] },
      // 8" round top duct collar for flex duct connection
      { kind: "cylinder", center: [0, 0, 98], radius: 102, height: 56, axis: "z" },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [610, 610], fill: "mask", pen: "medium" },
      { kind: "rect", center: [0, 0], size: [420, 420], pen: "thin" },
      { kind: "rect", center: [0, 0], size: [230, 230], pen: "thin" },
      { kind: "line", from: [-305, -305], to: [305, 305], pen: "thin" },
      { kind: "line", from: [-305, 305], to: [305, -305], pen: "thin" },
    ],
    tagFields: ["mark", "airflow"],
    source: src(),
  },
};

// =============================================================================
// 4. A.O. Smith DRE-52 — 50-Gallon Commercial Electric Water Heater (WH-1)
//    Cut sheet: 21-3/4" Ø (552 mm) × 55-3/4" H (1416 mm), 18 kW, 480V/3Ø
// =============================================================================
export const SHOWCASE_WATER_HEATER: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:wh-aosmith-dre52@1",
  definition: {
    familyName: "Water heater, commercial electric",
    typeName: "A.O. Smith DRE-52-18 (50 Gal, 18 kW, 480V/3Ø)",
    category: "plumbing_fixture",
    description: "50-gallon commercial electric storage water heater with project manifold. Route the field cold drop to the low 1¼ in inlet. Return connection is field piping.",
    typeParams: [
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      txt("heater_kind", "Water heater kind"),
      num("capacity_gal", "Storage capacity (gal)", "none"),
      num("input_kw", "Input power (kW)", "none"),
      num("voltage", "Voltage", "v"),
      len("connection_size", "Water connection size"),
      txt("cut_sheet", "Cut sheet URL"),
    ],
    typeValues: {
      manufacturer: "A.O. Smith",
      model: "DRE-52-18",
      "material_id": "plumbing_gas.equipment_enamel_blue",
      heater_kind: "tank",
      capacity_gal: 50,
      input_kw: 18,
      voltage: 480,
      connection_size: 1.25 * IN,
      cut_sheet: "[A.O. Smith DRE-52](https://assets.hotwater.com/damroot/Original/10001/AOSCE15300.pdf)",
    },
    instanceParams: [txt("room", "Room"), txt("circuit", "Circuit")],
    connectors: [
      {
        id: "cw",
        label: "Cold water inlet",
        domain: "pipe",
        systemKind: "domestic_cold_water",
        role: "load",
        position: [-102, 0, 1535],
        direction: [0, 0, 1],
        shape: "round",
        diameter: 1.25 * IN,
        endType: "plumbing_gas.threaded",
        flowDirection: "in",
      },
      {
        id: "hw",
        label: "Hot water outlet",
        domain: "pipe",
        systemKind: "domestic_hot_water",
        role: "source",
        position: [102, 0, 1535],
        direction: [0, 0, 1],
        shape: "round",
        diameter: 1.25 * IN,
        endType: "plumbing_gas.threaded",
        flowDirection: "out",
      },
      {
        id: "hwr",
        label: "Hot water return inlet",
        domain: "pipe",
        systemKind: "domestic_hot_water_return",
        role: "source",
        position: [0, -311, 560],
        direction: [0, -1, 0],
        shape: "round",
        diameter: 0.75 * IN,
        endType: "plumbing_gas.threaded",
        flowDirection: "in",
      },
      {
        id: "power",
        label: "Power",
        domain: "electrical",
        systemKind: "power",
        flowDirection: "in",
        role: "load",
        position: [0, -155, 1546],
        direction: [0, 0, 1],
        shape: "none",
        voltage: 480,
        poles: 3,
        flow: 18000,
      },
    ],
    geometry: [
      // Overflow drain pan at floor (24" Ø × 2" H)
      { kind: "cylinder", center: [0, 0, 25], radius: 305, height: 50, axis: "z" },
      // Insulated commercial tank jacket (21.75" Ø × 55.75" H)
      { kind: "cylinder", center: [0, 0, 50 + 708], radius: 276, height: 1416, axis: "z" },
      // Top recessed control & thermostat junction box
      { kind: "box", center: [0, -155, 50 + 1456], size: [215, 140, 80] },
      // Cold inlet & hot outlet 1-1/4" NPT top nipples (8" OC)
      { kind: "cylinder", center: [-102, 0, 50 + 1450], radius: 22, height: 70, axis: "z" },
      { kind: "cylinder", center: [102, 0, 50 + 1450], radius: 22, height: 70, axis: "z" },
      // Side 3/4" NPT hot-water recirculation return stub (-Y, flush at -311)
      { kind: "cylinder", center: [0, -293.5, 560], radius: 18, height: 35, axis: "y" },
      // Front drain valve stub
      { kind: "box", center: [0, 290, 190], size: [38, 60, 38] },
    ],
    symbol: [
      { kind: "circle", center: [0, 0], radius: 276, fill: "mask", pen: "medium" },
      { kind: "circle", center: [0, 0], radius: 230, pen: "thin" },
      { kind: "circle", center: [-102, 0], radius: 24, pen: "thin" },
      { kind: "circle", center: [102, 0], radius: 24, pen: "thin" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 5. Kohler Wellcomme K-4350 — Commercial Flushometer Elongated WC
//    Cut sheet: 14-5/8" W × 26-1/8" D × 16-5/8" ADA rim (372 × 664 × 422 mm)
//    2D CAD symbol uses true smooth kernel `arc` curves at crisp `pen: "thin"`.
// =============================================================================
export const SHOWCASE_WC_COMMERCIAL: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:wc-kohler-k4350@1",
  definition: {
    familyName: "Water closet, flushometer",
    typeName: "Kohler K-4350 Wellcomme (1.28 gpf)",
    category: "plumbing_fixture",
    description: "Floor-mounted commercial elongated flushometer bowl with project flush valve and supply rough-in. Verify installed seat height.",
    typeParams: [
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      txt("default_connection_type", "Starter connection type"),
      num("fixture_units", "Drainage fixture units (DFU)", "count"),
      num("wsfu_cold", "Cold water fixture units (WSFU)", "none"),
      num("flush_gpf", "Flush volume (gpf)", "none"),
      len("connection_size", "Waste connection"),
      len("cw_connection_size", "Cold water connection"),
      len("vent_size", "Vent connection"),
      len("rim_height", "Flood-level rim height"),
    ],
    typeValues: {
      manufacturer: "Kohler",
      model: "K-4350",
      "material_id": "architecture.vitreous_china",
      default_connection_type: "WC-FV",
      fixture_units: 4,
      wsfu_cold: 5,
      flush_gpf: 1.28,
      connection_size: 3 * IN,
      cw_connection_size: 1 * IN,
      vent_size: 2 * IN,
      rim_height: 16.5 * IN,
    },
    instanceParams: [txt("room", "Room"), bool("accessible", "ADA Accessible", true)],
    connectors: [
      { id: "w", label: "Waste", domain: "pipe", systemKind: "sanitary", flowDirection: "out", position: [0, 305, 0], direction: [0, 0, -1], shape: "round", diameter: 3 * IN, endType: "plumbing_gas.no_hub" },
      { id: "cw", label: "Cold water", domain: "pipe", systemKind: "domestic_cold_water", flowDirection: "in", position: [-120, 0, 520], direction: [0, -1, 0], shape: "round", diameter: 1 * IN, endType: "plumbing_gas.threaded" },
    ],
    geometry: [
      // Contoured vitreous-china pedestal foot
      { kind: "box", center: [0, 290, 125], size: [220, 380, 250] },
      // Rear vertical spud deck & trapway housing
      { kind: "box", center: [0, 120, 210], size: [295, 190, 420] },
      // Elongated bowl outer body (rounded cylinder front + tapered rear rim)
      { kind: "cylinder", center: [0, 455, 340], radius: 184, height: 164, axis: "z" },
      { kind: "box", center: [0, 295, 340], size: [368, 320, 164] },
      // Molded seat ring slightly proud of rim
      { kind: "cylinder", center: [0, 455, 434], radius: 174, height: 22, axis: "z" },
      { kind: "box", center: [0, 315, 434], size: [348, 250, 22] },
      // Sloan flushometer vertical chrome tailpiece & top valve
      { kind: "cylinder", center: [0, 125, 560], radius: 19, height: 280, axis: "z" },
      { kind: "cylinder", center: [0, 125, 700], radius: 34, height: 70, axis: "z" },
      // Wall supply ell & angle stop
      { kind: "box", center: [-60, 62, 690], size: [140, 124, 40] },
    ],
    symbol: [
      // Crisp outer elongated bowl contour: rear flat + tapered sides + smooth 180° semicircular front arc
      { kind: "line", from: [-155, 42], to: [155, 42], pen: "thin" },
      { kind: "line", from: [-155, 42], to: [-184, 460], pen: "thin" },
      { kind: "line", from: [155, 42], to: [184, 460], pen: "thin" },
      { kind: "arc", center: [0, 460], radius: 184, startDeg: 0, sweepDeg: 180, pen: "thin" },
      // Smooth inner bowl opening
      { kind: "line", from: [-110, 195], to: [110, 195], pen: "thin" },
      { kind: "line", from: [-110, 195], to: [-132, 450], pen: "thin" },
      { kind: "line", from: [110, 195], to: [132, 450], pen: "thin" },
      { kind: "arc", center: [0, 450], radius: 132, startDeg: 0, sweepDeg: 180, pen: "thin" },
      // Flushometer valve symbol at rear spud + wall stop
      { kind: "circle", center: [0, 115], radius: 32, pen: "thin" },
      { kind: "line", from: [-115, 0], to: [-115, 115], pen: "thin" },
      { kind: "line", from: [-115, 115], to: [-32, 115], pen: "thin" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 6. Kohler Caxton K-2210. Undermount bowl at the underside of the 40 mm deck.
// =============================================================================
export const SHOWCASE_LAV_UNDERMOUNT: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:lav-kohler-k2210@1",
  definition: {
    familyName: "Lavatory, undermount vitreous china",
    typeName: 'Kohler Caxton K-2210 (492 × 411 mm, project faucet)',
    category: "plumbing_fixture",
    description: "Vitreous china recessed undermount lavatory with ADA metering faucet.",
    typeParams: [
      ...basinNotes(true).params,
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      txt("default_connection_type", "Starter connection type"),
      num("fixture_units", "Drainage fixture units (DFU)", "count"),
      num("wsfu_cold", "Cold WSFU", "none"),
      num("wsfu_hot", "Hot WSFU", "none"),
    ],
    typeValues: {
      ...basinNotes(true).values,
      manufacturer: "Kohler",
      model: "K-2210",
      "material_id": "architecture.vitreous_china",
      default_connection_type: "LAV",
      fixture_units: 1,
      wsfu_cold: 1,
      wsfu_hot: 1,
      connection_size: 1.5 * IN,
      cw_connection_size: 0.5 * IN,
      hw_connection_size: 0.5 * IN,
      vent_size: 1.5 * IN,
      rim_height: 34 * IN,
    },
    instanceParams: [txt("room", "Room")],
    connectors: [
      { id: "w", label: "Waste", domain: "pipe", systemKind: "sanitary", flowDirection: "out", position: [0, 315, 682], direction: [0, 0, -1], shape: "round", diameter: { param: "connection_size" }, endType: "plumbing_gas.solvent_weld" },
      { id: "cw", label: "Cold water", domain: "pipe", systemKind: "domestic_cold_water", flowDirection: "in", position: [100, 110, 700], direction: [0, -1, 0], shape: "round", diameter: { param: "cw_connection_size" }, endType: "plumbing_gas.threaded" },
      { id: "hw", label: "Hot water", domain: "pipe", systemKind: "domestic_hot_water", flowDirection: "in", position: [-100, 110, 700], direction: [0, -1, 0], shape: "round", diameter: { param: "hw_connection_size" }, endType: "plumbing_gas.threaded" },
      { id: "v", label: "Vent", domain: "pipe", systemKind: "vent", flowDirection: "bidirectional", position: [0, 50, 880], direction: [0, 0, 1], shape: "round", diameter: { param: "vent_size" }, endType: "plumbing_gas.solvent_weld" },
    ],
    ...basin(true),
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 7. Elkay Lustertone LR2522. Separate faucet and field rough-ins.
// =============================================================================
export const SHOWCASE_SINK_KITCHENETTE: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:sink-elkay-lr2522@1",
  definition: {
    familyName: "Sink, commercial kitchenette",
    typeName: `Elkay LR2522 (${kitchenetteBowl.bowl_length_in}×${kitchenetteBowl.bowl_width_in}×${kitchenetteBowl.bowl_depth_in} in bowl)`,
    category: "plumbing_fixture",
    description: "18-gauge brushed 304 stainless steel single-bowl kitchenette sink with 7¾\" deep recessed basin.",
    typeParams: [
      ...basinNotes(false).params,
      num("bowl_length_in", "Bowl length (in)"),
      num("bowl_width_in", "Bowl width (in)"),
      num("bowl_depth_in", "Bowl depth (in)"),
      num("bowl_count", "Bowls", "count"),
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      txt("default_connection_type", "Starter connection type"),
      num("fixture_units", "Drainage fixture units (DFU)", "count"),
      num("wsfu_cold", "Cold WSFU", "none"),
      num("wsfu_hot", "Hot WSFU", "none"),
    ],
    typeValues: {
      ...basinNotes(false).values,
      ...kitchenetteBowl,
      manufacturer: "Elkay",
      model: "LR2522",
      "material_id": "architecture.brushed_stainless",
      default_connection_type: "SK1",
      fixture_units: 2,
      wsfu_cold: 1.5,
      wsfu_hot: 1.5,
      connection_size: 2 * IN,
      cw_connection_size: 0.5 * IN,
      hw_connection_size: 0.5 * IN,
      vent_size: 1.5 * IN,
      rim_height: 36 * IN,
    },
    instanceParams: [txt("room", "Room")],
    connectors: [
      { id: "w", label: "Waste", domain: "pipe", systemKind: "sanitary", flowDirection: "out", position: [0, 349, 700], direction: [0, 0, -1], shape: "round", diameter: { param: "connection_size" }, endType: "plumbing_gas.solvent_weld" },
      { id: "cw", label: "Cold water", domain: "pipe", systemKind: "domestic_cold_water", flowDirection: "in", position: [120, 35, 916], direction: [0, -1, 0], shape: "round", diameter: { param: "cw_connection_size" }, endType: "plumbing_gas.threaded" },
      { id: "hw", label: "Hot water", domain: "pipe", systemKind: "domestic_hot_water", flowDirection: "in", position: [-120, 35, 916], direction: [0, -1, 0], shape: "round", diameter: { param: "hw_connection_size" }, endType: "plumbing_gas.threaded" },
      { id: "v", label: "Vent", domain: "pipe", systemKind: "vent", flowDirection: "bidirectional", position: [0, 35, 916], direction: [0, -1, 0], shape: "round", diameter: { param: "vent_size" }, endType: "plumbing_gas.solvent_weld" },
    ],
    ...basin(false),
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 8. Architectural Lighting Cut-Sheet Luminaires (Recessed Flush + Exterior Sconce)
// =============================================================================
const CONTROL_PROTOCOLS = ["line_voltage", "0-10v", "dali", "low_voltage"];

/** Lithonia Lighting 2GTL4 — 2x4 Recessed Volumetric LED Troffer (flush ceiling trim, housing UP into plenum). */
export const SHOWCASE_TROFFER_2X4: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:light-lithonia-2gtl4@1",
  definition: {
    familyName: "Troffer, recessed volumetric LED",
    ...troffer(),
    category: "lighting_fixture",
    instanceParams: [
      txt("circuit", "Circuit"),
      txt("switch_leg", "Switch leg"),
      bool("emergency", "Emergency battery", false),
      choice("emergency_mode", "Emergency mode", ["none", "unswitched", "switched"], "none"),
      choice("control_type", "Control wiring", CONTROL_PROTOCOLS, "0-10v"),
      txt("type_mark", "Fixture type"),
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [47.75 * IN, 23.75 * IN], fill: "mask", pen: "medium", minPaperMm: 4 },
      { kind: "rect", center: [-1 * FT, 0], size: [2 * FT, 2 * FT], fill: "solid", pen: "medium", when: { param: "emergency", truthy: true } },
      { kind: "line", from: [-2 * FT, 0], to: [2 * FT, 0], pen: "thin", detailLevels: ["medium", "fine"] },
    ],
    tagFields: ["mark", "circuit"],
    source: src(),
  },
};

/** Lithonia Lighting LDN6 — 6" Architectural Recessed LED Downlight (flush circular bezel, can UP into soffit). */
export const SHOWCASE_DOWNLIGHT_6: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:light-lithonia-ldn6@1",
  definition: {
    familyName: "Downlight, recessed architectural LED",
    ...downlight(),
    category: "lighting_fixture",
    instanceParams: [
      txt("circuit", "Circuit"),
      txt("switch_leg", "Switch leg"),
      bool("emergency", "Emergency battery", false),
      choice("emergency_mode", "Emergency mode", ["none", "unswitched", "switched"], "none"),
      choice("control_type", "Control wiring", CONTROL_PROTOCOLS, "0-10v"),
      txt("type_mark", "Fixture type"),
    ],
    symbol: [
      { kind: "circle", center: [0, 0], radius: 1.8, fill: "mask", pen: "medium", units: "paper", detailLevels: ["coarse", "medium"] },
      { kind: "polyline", points: halfCircleLeft(1.8), closed: true, fill: "solid", pen: "thin", units: "paper", detailLevels: ["coarse", "medium"], when: { param: "emergency", truthy: true } },
      { kind: "circle", center: [0, 0], radius: 95, fill: "mask", pen: "medium", detailLevels: ["fine"] },
      { kind: "polyline", points: halfCircleLeft(95), closed: true, fill: "solid", pen: "thin", detailLevels: ["fine"], when: { param: "emergency", truthy: true } },
      { kind: "circle", center: [0, 0], radius: 66, pen: "thin", detailLevels: ["fine"] },
    ],
    tagFields: ["mark", "circuit"],
    source: src(),
  },
};

/** Lithonia Lighting WDGE2 — Exterior Architectural Dark-Bronze LED Wall Sconce (wall-face hosted). */
export const SHOWCASE_EXTERIOR_SCONCE: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:light-lithonia-wdge2@1",
  definition: {
    familyName: "Wall sconce, exterior architectural LED",
    ...sconce(),
    category: "lighting_fixture",
    hosting: "wall_face",
    instanceParams: [
      txt("circuit", "Circuit"),
      txt("switch_leg", "Switch leg"),
      bool("emergency", "Emergency battery", true),
      choice("emergency_mode", "Emergency mode", ["none", "unswitched", "switched"], "switched"),
      choice("control_type", "Control wiring", CONTROL_PROTOCOLS, "low_voltage"),
      txt("type_mark", "Fixture type"),
    ],
    symbol: [
      { kind: "line", from: [0, 0], to: [0, 1.4], pen: "medium", units: "paper" },
      { kind: "circle", center: [0, 2.7], radius: 1.45, fill: "mask", pen: "medium", units: "paper" },
      { kind: "line", from: [-1.45, 2.7], to: [1.45, 2.7], pen: "thin", units: "paper" },
      { kind: "line", from: [0, 1.25], to: [0, 4.15], pen: "thin", units: "paper" },
      { kind: "text", at: [0, 2.7], uprightOffset: [1.85, 0], text: "WP", heightMm: 1.25, anchor: "start", units: "paper" },
    ],
    tagFields: ["mark", "circuit"],
    source: src(),
  },
};

/** Separate schedule entries keep the lower-output roof and balcony trims tied to their own driver ratings. */
export const SHOWCASE_ROOF_DOWNLIGHT = {
  id: "showcase:light-lithonia-ldn6-35-10@1",
  definition: { ...SHOWCASE_DOWNLIGHT_6.definition, ...downlight(1000) },
};

export const SHOWCASE_BALCONY_SCONCE = {
  id: "showcase:light-lithonia-wdge2-p1@1",
  definition: { ...SHOWCASE_EXTERIOR_SCONCE.definition, ...sconce("P1") },
};

// =============================================================================
// 9. Real Architectural Millwork & Casework (With Cut-Out Countertop Openings!)
// =============================================================================

/** 6'-8" Commercial ADA Dual-Lavatory Quartz Vanity with TWO real 432×356 mm cutouts at x = ±549 mm (clears toilet stall!). */
export const SHOWCASE_VANITY_DUAL: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:vanity-dual-quartz@1",
  definition: {
    familyName: "Vanity, commercial dual quartz",
    typeName: "6'-8\" × 2'-0\" ADA Dual-Lavatory Quartz Vanity",
    category: "generic",
    description: "Floating ADA commercial quartz vanity top with two undermount cutouts and 4\" backsplash.",
    ...vanity(),
    instanceParams: [txt("room", "Room")],
    connectors: [],
    symbol: [
      { kind: "rect", center: [0, 305], size: [2032, 610], pen: "thin" },
    ],
    tagFields: [],
    source: src(),
  },
};

/** 8'-6" Break Room Kitchenette Base Cabinet & Countertop with REAL 24⅜ × 21⅜ in sink cutout at x = 0. */
export const SHOWCASE_KITCHENETTE_COUNTER: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:kitchenette-counter@1",
  definition: {
    familyName: "Casework, kitchenette counter",
    typeName: "8'-6\" × 2'-1\" Walnut Kitchenette Base & Counter",
    category: "generic",
    description: "Break room walnut & Carrara marble kitchenette cabinet run with open sink cutout for Elkay LR2522.",
    ...kitchenette(),
    instanceParams: [txt("room", "Room")],
    connectors: [],
    symbol: [
      { kind: "rect", center: [0, 317.5], size: [2590, 635], pen: "thin" },
    ],
    tagFields: [],
    source: src(),
  },
};

/** 8'-0"×3'-0" Architectural Studio Worktable (real oak slab tabletop + 4 dark steel legs + sculpted GLB asset). */
export const SHOWCASE_WORKTABLE: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:worktable-studio@1",
  definition: {
    familyName: "Furniture, studio worktable",
    typeName: "8'-0\" × 3'-0\" Oak Studio Worktable",
    category: "generic",
    description: "Architectural studio drafting and team worktable with 30\" height beveled oak tabletop and matte steel frame.",
    ...projectPiece("architecture.wood_oak", 914, "2438 × 914 mm oak work surface on four charcoal steel legs."),
    instanceParams: [txt("room", "Room")],
    connectors: [],
    geometry: [
      // Oak tabletop (2438 × 914 × 42 mm at z = 718..760 mm)
      { kind: "box", center: [0, 0, 739], size: [2438, 914, 42], material: "architecture.wood_oak" },
      // 4 crisp charcoal steel corner legs (z = 0..718 mm)
      { kind: "box", center: [-1120, -370, 359], size: [56, 56, 718], material: "architecture.charcoal_metal" },
      { kind: "box", center: [1120, -370, 359], size: [56, 56, 718], material: "architecture.charcoal_metal" },
      { kind: "box", center: [-1120, 370, 359], size: [56, 56, 718], material: "architecture.charcoal_metal" },
      { kind: "box", center: [1120, 370, 359], size: [56, 56, 718], material: "architecture.charcoal_metal" },
      // Longitudinal under-frame apron rails
      { kind: "box", center: [0, -370, 688], size: [2184, 34, 60], material: "architecture.charcoal_metal" },
      { kind: "box", center: [0, 370, 688], size: [2184, 34, 60], material: "architecture.charcoal_metal" },
    ],
    visualAsset: SHOWCASE_WORKTABLE_VISUAL(),
    symbol: [
      { kind: "rect", center: [0, 0], size: [2438, 914], pen: "thin" },
    ],
    tagFields: [],
    source: src(),
  },
};

/** 6'-6"×2'-6" Architectural Carrara Marble & Fluted Walnut Café Break Island (sculpted GLB + multi-material fallback). */
export const SHOWCASE_CAFE_ISLAND: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:cafe-island-quartz@1",
  definition: {
    familyName: "Casework, café island",
    typeName: "6'-6\" × 2'-6\" Marble & Walnut Break Island",
    category: "generic",
    description: "Reception break room waterfall Carrara marble island with fluted walnut cabinet, brushed brass plinth, and sculpted stools.",
    ...projectPiece("architecture.marble_carrara", 1067, "1981 × 762 mm marble top and walnut case over a brass plinth. Dry island, no equipment."),
    instanceParams: [txt("room", "Room")],
    connectors: [],
    geometry: [
      // Honed Carrara marble top slab with seating overhang (1981 × 762 × 44 mm at z = 870..914 mm)
      { kind: "box", center: [0, 0, 892], size: [1981, 762, 44], material: "architecture.marble_carrara" },
      // Fluted walnut recessed cabinet body (z = 100..870 mm)
      { kind: "box", center: [0, -70, 485], size: [1880, 560, 770], material: "architecture.walnut_wood" },
      // Brushed brass recessed toe-kick plinth (z = 0..100 mm)
      { kind: "box", center: [0, -70, 50], size: [1780, 480, 100], material: "architecture.brass_brushed" },
    ],
    visualAsset: SHOWCASE_CAFE_ISLAND_VISUAL(),
    symbol: [{ kind: "rect", center: [0, 0], size: [1981, 762], pen: "thin" }],
    tagFields: [],
    source: src(),
  },
};

/** 10'-0"×4'-0" Architectural Walnut & Brushed Brass Conference Table (boat-shaped sculpted GLB + multi-material fallback). */
export const SHOWCASE_CONF_TABLE: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:conference-table-oak@1",
  definition: {
    familyName: "Furniture, conference table",
    typeName: "10'-0\" × 4'-0\" Walnut & Brass Conference Table",
    category: "generic",
    description: "Commercial 10-seat boat-shaped chamfered walnut conference table with twin brushed-brass pedestals and inlaid cable grommet.",
    ...projectPiece("architecture.walnut_wood", 1067, "3048 × 1219 mm walnut table with brass pedestals. Empty grommet, no power unit supplied."),
    instanceParams: [txt("room", "Room")],
    connectors: [],
    geometry: [
      // Walnut tabletop slab (3048 × 1219 × 48 mm at z = 712..760 mm)
      { kind: "box", center: [0, 0, 736], size: [3048, 1219, 48], material: "architecture.walnut_wood" },
      // Twin architectural brushed-brass slab pedestal legs (z = 0..712 mm)
      { kind: "box", center: [-960, 0, 356], size: [110, 840, 712], material: "architecture.brass_brushed" },
      { kind: "box", center: [960, 0, 356], size: [110, 840, 712], material: "architecture.brass_brushed" },
      // Center structural beam stretcher
      { kind: "box", center: [0, 0, 668], size: [1920, 120, 80], material: "architecture.charcoal_metal" },
    ],
    visualAsset: SHOWCASE_CONF_TABLE_VISUAL(),
    symbol: [{ kind: "rect", center: [0, 0], size: [3048, 1219], pen: "thin" }],
    tagFields: [],
    source: src(),
  },
};

/** Exterior Utility Gas Service Pressure Regulator (25 PSI street -> 2 PSI meter delivery) mounted on vertical riser at GM-1. */
export const SHOWCASE_GAS_SERVICE_REGULATOR: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:gas-service-regulator@1",
  // The registry is populated during first-party bootstrap, after module evaluation.
  get definition() {
    const service = builtinPartType("builtin:gas-service-regulator-125-belgas-p302h-1-25-1-5-in-npt@1");
    if (!service) throw new Error("Missing utility service regulator");
    return service.definition;
  },
};

export const SHOWCASE_PART_TYPES = [
  SHOWCASE_RTU,
  SHOWCASE_EXHAUST_FAN,
  SHOWCASE_INLINE_FAN,
  SHOWCASE_GRAVITY_HOOD,
  SHOWCASE_DIFFUSER,
  SHOWCASE_WATER_HEATER,
  SHOWCASE_WC_COMMERCIAL,
  SHOWCASE_LAV_UNDERMOUNT,
  SHOWCASE_SINK_KITCHENETTE,
  SHOWCASE_TROFFER_2X4,
  SHOWCASE_DOWNLIGHT_6,
  SHOWCASE_EXTERIOR_SCONCE,
  SHOWCASE_ROOF_DOWNLIGHT,
  SHOWCASE_BALCONY_SCONCE,
  SHOWCASE_VANITY_DUAL,
  SHOWCASE_KITCHENETTE_COUNTER,
  SHOWCASE_WORKTABLE,
  SHOWCASE_CAFE_ISLAND,
  SHOWCASE_CONF_TABLE,
  ...SHOWCASE_HERO_FURNITURE_TYPES,
  SHOWCASE_GAS_SERVICE_REGULATOR,
] as const;
