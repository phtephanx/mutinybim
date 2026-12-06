import { KIT_EXAMPLE_SOURCES } from "./examples.generated";

export { KIT_EXAMPLE_SOURCES };

/**
 * The showcase scripts in packages/bim-script/examples: whole jobs, written
 * against the public kit. People copy them and agents start from them
 * (bim_script_reference({ example })).
 */
export interface KitExample {
  /** The file name without .ts, and what `npm run example -- <name>` takes. */
  readonly name: string;
  readonly title: string;
  /** What it does, in plain words. */
  readonly builds: string;
  /** Model to load before running the example, when it needs existing elements. */
  readonly fixture?: "showcase";
  readonly topics: readonly string[];
  readonly source: string;
}

/** Where the files are, in the repository. */
export const KIT_EXAMPLES_PATH = "packages/bim-script/examples";

const ABOUT: readonly Omit<KitExample, "source">[] = [
  {
    name: "schedule-baseline-rebase",
    title: "Preview nested schedule baselines",
    builds: "A synthetic monthly and nested weekly schedule. The approved January plan stays pinned, the working implementation moves, and preparation stays on its original dates. Previews a synthetic notes sheet by default. Set preview_sample_sheet to false for just the report.",
    topics: ["schedule", "baseline", "weekly", "monthly", "nested", "rebase", "implementation", "anchor"],
  },
  {
    name: "styled-gantt-review",
    title: "Review styled Excel schedule evidence",
    builds: "Two planned bands from a synthetic XLSX, separated by an unknown month, with exact cell citations. Previews a synthetic notes sheet by default. Set preview_sample_sheet to false for a read-only report. Neither mode edits a model schedule.",
    topics: ["xlsx", "excel", "gantt", "schedule", "construction", "cell evidence", "planned bands"],
  },
  {
    name: "data-hall-route-review",
    title: "Check data hall route continuity",
    builds: "Independent native cooling supply and return systems and a review sheet. The report distinguishes selected route continuity from approved clearance, capacity or fabrication.",
    topics: ["data hall", "routing", "system", "fittings", "continuity", "pipe"],
  },
  {
    name: "deliverable-matrix",
    title: "Declared deliverables by phase and discipline",
    builds: "Expands a permit template into expected sheets, calculations, reports and editable files, then lays out a synthetic review sheet. Exact receipts, a scoped waiver and matching review evidence stay distinct. Nothing is issued.",
    topics: ["deliverable matrix", "phase", "discipline", "waiver", "receipt", "approval", "sheet review"],
  },
  {
    name: "stage-activity-map",
    title: "Map planned activities to construction stages",
    builds: "A synthetic plan links two activities to one native stage and an activity to a second stage, keeping payment and procurement independent of geometry. Previews a synthetic notes sheet by default. Set preview_sample_sheet to false for just the report.",
    topics: ["construction stage", "schedule", "activity", "quantity", "takeoff", "procurement", "payment", "source receipt"],
  },
  {
    name: "budget-reconciliation",
    title: "Budget and estimate reconciliation",
    builds: "Compares exact approved budget and detailed estimate snapshots, separating missing lines, explicit rounding tolerance, and material differences without editing the model.",
    topics: ["budget", "estimate", "cost", "rollup", "reconciliation", "rounding", "pin"],
  },
  {
    name: "quantity-handoff",
    title: "Quantity handoff with PDF reference evidence",
    builds: "A model wall, a takeoff schedule and count, length and area from a synthetic calibrated PDF page. The length is reviewed and the other measurements stay pending.",
    topics: ["quantities", "takeoff", "handoff", "PDF", "reference measurement", "review"],
  },
  {
    name: "bulk-group-review",
    title: "Bulk group review",
    builds: "Draws three walls in different groups and previews the one eligible group assignment without applying it. One wall is locked, one is already in the target group, and the level is incompatible.",
    topics: ["group", "selection", "bulk edit", "lock", "partial"],
  },
  {
    name: "small-office",
    title: "Small office",
    builds: "Two floors of a 40 x 30 ft office: exterior and interior walls, doors and windows, rooms found from the walls (open office, conference, office), and a plan of each floor on its own sheet.",
    topics: ["office", "walls", "rooms", "doors", "windows", "levels", "sheets", "floor plan", "architecture"],
  },
  {
    name: "door-schedule-handing",
    title: "Door schedule handing",
    builds: "A synthetic door and editable Architecture handing field on A-103. Reads the field before and after a door hinge edit, or verifies D102 on the Showcase Door Schedule.",
    topics: ["architecture", "door schedule", "handing", "add-on field", "sheets"],
  },
  {
    name: "rooftop-unit",
    title: "Rooftop unit",
    builds: "A 10 ton rooftop unit built as a part type, placed on the roof, its supply and return ducts sized from airflow and routed down into two rooms, every duct tagged, and an equipment schedule on a sheet.",
    topics: ["rooftop unit", "rtu", "ducts", "duct sizing", "hvac", "mechanical", "equipment schedule", "tags"],
  },
  {
    name: "plumbing-riser",
    title: "Plumbing riser",
    builds: "Toilet rooms on two floors with their fixture units counted, branches, a stack and a building drain sized by the plumbing code and sloped 1/4 in per ft, the fixtures connected, water demand from the Hunter curve, and the drain tagged with size and slope.",
    topics: ["plumbing", "riser", "stack", "building drain", "dfu", "wsfu", "fixture units", "slope", "sanitary"],
  },
  {
    name: "electrical-room",
    title: "Electrical room",
    builds: "A one-bedroom unit: walls and rooms, a panel, receptacles placed by NEC 210.52 wall spacing, one circuit per room from a room template, and the panel schedule on a sheet with the code's demand factors.",
    topics: ["electrical", "receptacles", "panel", "panel schedule", "circuits", "nec 210.52", "power plan"],
  },
  {
    name: "mechanical-details",
    title: "Mechanical details sheet",
    builds: "Two permit-ready CAD mechanical details (RTU on 14 in insulated roof curb with concentric diffuser dog-leg, and ceiling toilet exhaust fan with 6 in hooded exterior wall cap) using halftone/screened hatches, mechanical 2D components, break lines, CAD dimensions, aligned callout stacks, and automated overlap QA on sheet M-501.",
    topics: ["mechanical details", "drafting", "detail view", "rtu curb", "exhaust fan", "louver", "callout", "hatch", "cad"],
  },
  {
    name: "civil-site",
    title: "Civil site grading, CRS & storm profile",
    builds: "Sets projected NAD83/NAVD88 CRS (US survey feet), imports existing and proposed LandXML 1.2 TIN surfaces onto a Site level, samples terrain elevation, computes prismoidal cut/fill earthwork, and lays out a Site Grading Plan (C-101, 1\" = 20') and 10x vertically exaggerated Storm Sewer Profile (C-301, 1\" = 50' H, 1\" = 5' V).",
    topics: ["civil", "grading", "landxml", "tin", "cut and fill", "earthwork", "site plan", "contours", "crs", "ftus", "profile view", "storm profile", "hgl"],
  },
  {
    name: "fuel-gas-hybrid-pressure",
    title: "Commercial fuel gas (hybrid 2 psi / 7 in. w.c.)",
    builds: "A commercial kitchen and mechanical room supplied at 2 psi natural gas through a line pressure regulator to 7 in. w.c. appliances, with shutoff valve, drip leg, combustion exhaust/intake venting, IFGC 2021 zone-by-zone gas sizing, and a plan, live riser diagram, and gas schedules on sheet P-401.",
    topics: ["plumbing", "fuel gas", "gas", "hybrid pressure", "2 psi", "regulator", "ifgc", "gas sizing", "combustion vent", "riser"],
  },
  {
    name: "domestic-water-recirc-pressure-loss",
    title: "Commercial domestic water, DHWR loop & pressure loss",
    builds: "A commercial domestic water service with hydrant flow test curve, RPZ backflow preventer, water heater, expansion tank, insulated DHW/DHWR recirculation loop with balancing and check valves, IECC pipe insulation schedule, IPC pipe sizing & pressure-loss report, and a plan, riser diagram, and fixture schedule on sheet P-201.",
    topics: ["plumbing", "domestic water", "dhwr", "recirculation", "rpz", "backflow", "pressure loss", "flow test", "water heater", "insulation", "riser"],
  },
  {
    name: "commercial-kitchen-dwv-grease",
    title: "Commercial kitchen DWV, grease & indirect waste",
    builds: "A commercial kitchen and restroom core with segregated sanitary waste, dedicated grease waste through an inline 100 gpm grease interceptor, separate clear-water/indirect waste, named soil stack, IPC 708 cleanout spacing, under-slab DWV plan (negative viewBottom, non-negative viewDepth), live riser diagram, and fixture schedule on sheet P-101.",
    topics: ["plumbing", "dwv", "sanitary", "grease waste", "grease interceptor", "indirect waste", "cleanouts", "stack", "under-slab", "riser"],
  },
  {
    name: "export-3d-object",
    title: "Export 3D",
    builds: "Air handler in a room with fine GLB/OBJ exports (isolated unit + room).",
    topics: ["export", "export 3d", "3d export", "exportmodel", "3d", "glb", "gltf", "obj", "stl", "sketchup", "blender", "rhino", "cad", "mesh", "part"],
  },
  {
    name: "sheet-table-graphics",
    title: "Sheet table graphics (keynotes, schedules & legends)",
    builds: "A mechanical sheet M-101 demonstrating unified SheetTableGraphics across Plan Reference Notes (hex key badges, column headers, groups, zebra striping), an equipment schedule, and a live model legend.",
    topics: ["table graphics", "keynotes", "plan reference notes", "keynote badge", "schedule", "legend", "borders", "zebra stripe", "sheets"],
  },
  {
    name: "wall-junctions",
    title: "Wall-to-roof junctions",
    builds: "Checks an uncovered span in plan and a 150 mm wall-top gap under a gable ridge with checks.clashReport({ types: [\"junctions\"] }), then verifies both repairs.",
    topics: ["wall", "roof", "gable", "ridge", "junctions", "surface binding", "coordination", "lint", "coverage", "clearance"],
  },
  {
    name: "wall-floor-junctions",
    title: "Wall-to-slab junction",
    builds: "Checks a 150 mm difference from the intended wall-base height when a raised slab cannot be followed, then verifies the repair with the 40 mm planned offset preserved.",
    topics: ["wall", "floor", "slab", "wall base", "junctions", "surface binding", "coordination", "clearance", "offset"],
  },
  {
    name: "drawing-evidence",
    title: "Exact drawing and worksheet evidence",
    builds: "Two distinct readings pinned to a synthetic PDF page region and worksheet cell. A separate OCR draft remains in the Storybook review queue.",
    topics: ["page evidence", "worksheet cell", "pdf region", "ocr review", "decision provenance", "storybook"],
  },
];

export const KIT_EXAMPLES: readonly KitExample[] = ABOUT.map((a) => ({ ...a, source: KIT_EXAMPLE_SOURCES[a.name] ?? "" }));

export function kitExample(name: string): KitExample | undefined {
  const key = name.trim().toLowerCase().replace(/\.ts$/, "");
  return KIT_EXAMPLES.find((e) => e.name === key);
}
