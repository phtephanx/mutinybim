// SPDX-License-Identifier: Apache-2.0
// Writes a synthetic architect's IFC4 file of room modules, for the local
// Showcase link (scripts/bim/rooms.ifc) and for index size checks.
//
//   node scripts/bim/write-rooms-ifc.mjs [out.ifc] [--modules N] [--at x,y]
//
// One module is nine elements: an L-shaped room and the small room in its
// notch (IfcSpace, Name = number, LongName = name), an exterior wall with a
// window, an interior wall with a door, the two openings and a floor slab.
// The walls, window and door carry the common property sets a design tool
// writes (IsExternal, ThermalTransmittance, glazing solar heat gain). Nothing
// here comes from a real building.
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";

/** A deterministic 22-character IFC GlobalId for the nth rooted entity. */
function globalId(n) {
  let out = "";
  for (let i = 0; i < 21; i++) {
    out = CHARS[n % 64] + out;
    n = Math.floor(n / 64);
  }
  return `2${out}`;
}

/** The large room and the small room in its notch, with the large room's stated occupancy. */
const ROOMS = [
  ["Classroom", "Storage", "Education", 24],
  ["Art Room", "Kiln Room", "Education", 20],
  ["Library", "Office", "Assembly", 30],
  ["Music Room", "Instrument Store", "Education", 28],
];

const real = (n) => {
  const text = String(Math.round(n * 1e6) / 1e6);
  return text.includes(".") ? text : `${text}.`;
};

/** The file's text. `modules` room modules in a row of ten, the first at `at` (metres). */
export function roomsIfc({ modules = 1, at = [0, 0] } = {}) {
  const lines = [];
  let next = 100;
  let rooted = 0;
  const add = (text) => {
    const id = next++;
    lines.push(`#${id}=${text};`);
    return `#${id}`;
  };
  const root = () => `'${globalId(rooted++)}',#5`;
  const point = (x, y, z) => add(`IFCCARTESIANPOINT((${real(x)},${real(y)},${real(z)}))`);
  const point2 = (x, y) => add(`IFCCARTESIANPOINT((${real(x)},${real(y)}))`);
  /** A solid pushed up from a plan outline, as a product shape at the storey origin. */
  const prism = (outline, baseZ, height) => {
    const corners = outline.map(([x, y]) => point2(x, y));
    const loop = add(`IFCPOLYLINE((${[...corners, corners[0]].join(",")}))`);
    const profile = add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${loop})`);
    const position = add(`IFCAXIS2PLACEMENT3D(${point(0, 0, baseZ)},#11,#12)`);
    const solid = add(`IFCEXTRUDEDAREASOLID(${profile},${position},#11,${real(height)})`);
    const body = add(`IFCSHAPEREPRESENTATION(#15,'Body','SweptSolid',(${solid}))`);
    return add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${body}))`);
  };
  const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const placement = () => add("IFCLOCALPLACEMENT(#35,#13)");
  const single = (name, value) => add(`IFCPROPERTYSINGLEVALUE('${name}',$,${value},$)`);
  const pset = (name, properties) => add(`IFCPROPERTYSET(${root()},'${name}',$,(${properties.join(",")}))`);
  const define = (objects, set) => add(`IFCRELDEFINESBYPROPERTIES(${root()},$,$,(${objects.join(",")}),${set})`);

  // Types are shared by every module, as a design tool writes them.
  const exteriorType = add(`IFCWALLTYPE(${root()},'Exterior - Brick on Block',$,$,(${pset("Pset_WallCommon", [
    single("ThermalTransmittance", "IFCTHERMALTRANSMITTANCEMEASURE(0.35)"),
  ])}),$,$,$,.STANDARD.)`);
  const interiorType = add(`IFCWALLTYPE(${root()},'Interior - Partition',$,$,$,$,$,$,.STANDARD.)`);
  const windowType = add(`IFCWINDOWTYPE(${root()},'Fixed 1200 x 1500',$,$,(${pset("Pset_DoorWindowGlazingType", [
    single("SolarHeatGainTransmittance", "IFCNORMALISEDRATIOMEASURE(0.4)"),
  ])}),$,$,$,.WINDOW.,.SINGLE_PANEL.,$,$)`);
  const doorType = add(`IFCDOORTYPE(${root()},'Single Flush 900 x 2100',$,$,$,$,$,$,.DOOR.,.SINGLE_SWING_LEFT.,$,$)`);

  const spaces = [], contained = [];
  const typed = new Map([[exteriorType, []], [interiorType, []], [windowType, []], [doorType, []]]);
  for (let m = 0; m < modules; m++) {
    const ox = at[0] + (m % 10) * 8, oy = at[1] + Math.floor(m / 10) * 8;
    const shift = (outline) => outline.map(([x, y]) => [ox + x, oy + y]);
    const number = 101 + m * 2;
    const [large, small, occupancy, occupants] = ROOMS[m % ROOMS.length];

    const classroom = add(`IFCSPACE(${root()},'${number}',$,$,${placement()},${prism(shift([[0, 0], [6, 0], [6, 3], [3, 3], [3, 6], [0, 6]]), 0, 3)},'${large}',.ELEMENT.,.SPACE.,$)`);
    define([classroom], pset("Pset_SpaceCommon", [single("Reference", `IFCIDENTIFIER('${large}')`), single("IsExternal", "IFCBOOLEAN(.T.)")]));
    define([classroom], pset("Pset_SpaceOccupancyRequirements", [single("OccupancyType", `IFCLABEL('${occupancy}')`), single("OccupancyNumber", `IFCCOUNTMEASURE(${occupants})`)]));
    const storage = add(`IFCSPACE(${root()},'${number + 1}',$,$,${placement()},${prism(shift(box(3, 3, 6, 6)), 0, 3)},'${small}',.ELEMENT.,.SPACE.,$)`);
    define([storage], pset("Pset_SpaceCommon", [single("Reference", `IFCIDENTIFIER('${small}')`), single("IsExternal", "IFCBOOLEAN(.F.)")]));
    spaces.push(classroom, storage);

    const exterior = add(`IFCWALL(${root()},'Basic Wall:Exterior - Brick on Block:${1000 + m}',$,$,${placement()},${prism(shift(box(0, -0.3, 6, 0)), 0, 3)},'${1000 + m}',.STANDARD.)`);
    define([exterior], pset("Pset_WallCommon", [single("IsExternal", "IFCBOOLEAN(.T.)"), single("LoadBearing", "IFCBOOLEAN(.T.)")]));
    const interior = add(`IFCWALL(${root()},'Basic Wall:Interior - Partition:${3000 + m}',$,$,${placement()},${prism(shift(box(3, 2.95, 6, 3.05)), 0, 3)},'${3000 + m}',.STANDARD.)`);
    define([interior], pset("Pset_WallCommon", [single("IsExternal", "IFCBOOLEAN(.F.)")]));
    typed.get(exteriorType).push(exterior);
    typed.get(interiorType).push(interior);

    const windowVoid = add(`IFCOPENINGELEMENT(${root()},'Window opening',$,$,${placement()},${prism(shift(box(1, -0.3, 2.2, 0)), 0.9, 1.5)},$,.OPENING.)`);
    add(`IFCRELVOIDSELEMENT(${root()},$,$,${exterior},${windowVoid})`);
    const window = add(`IFCWINDOW(${root()},'Fixed:1200 x 1500:${5000 + m}',$,$,${placement()},${prism(shift(box(1, -0.2, 2.2, -0.1)), 0.9, 1.5)},'${5000 + m}',1.5,1.2,.WINDOW.,.SINGLE_PANEL.,$)`);
    add(`IFCRELFILLSELEMENT(${root()},$,$,${windowVoid},${window})`);
    define([window], pset("Pset_WindowCommon", [single("IsExternal", "IFCBOOLEAN(.T.)"), single("ThermalTransmittance", "IFCTHERMALTRANSMITTANCEMEASURE(1.8)")]));
    typed.get(windowType).push(window);

    const doorVoid = add(`IFCOPENINGELEMENT(${root()},'Door opening',$,$,${placement()},${prism(shift(box(4, 2.95, 4.9, 3.05)), 0, 2.1)},$,.OPENING.)`);
    add(`IFCRELVOIDSELEMENT(${root()},$,$,${interior},${doorVoid})`);
    const door = add(`IFCDOOR(${root()},'Single Flush:900 x 2100:${7000 + m}',$,$,${placement()},${prism(shift(box(4, 2.98, 4.9, 3.02)), 0, 2.1)},'${7000 + m}',2.1,0.9,.DOOR.,.SINGLE_SWING_LEFT.,$)`);
    add(`IFCRELFILLSELEMENT(${root()},$,$,${doorVoid},${door})`);
    define([door], pset("Pset_DoorCommon", [single("IsExternal", "IFCBOOLEAN(.F.)")]));
    typed.get(doorType).push(door);

    const slab = add(`IFCSLAB(${root()},'Floor:Concrete 200:${9000 + m}',$,$,${placement()},${prism(shift(box(0, -0.3, 6, 6)), -0.2, 0.2)},'${9000 + m}',.FLOOR.)`);
    contained.push(exterior, interior, windowVoid, window, doorVoid, door, slab);
  }
  for (const [type, objects] of typed) add(`IFCRELDEFINESBYTYPE(${root()},$,$,(${objects.join(",")}),${type})`);
  add(`IFCRELAGGREGATES(${root()},$,$,#36,(${spaces.join(",")}))`);
  add(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${root()},$,$,(${contained.join(",")}),#36)`);

  return [
    "ISO-10303-21;",
    "HEADER;",
    "FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');",
    "FILE_NAME('rooms.ifc','2026-12-19T00:00:00',('Synthetic'),('Synthetic'),'scripts/bim/write-rooms-ifc.mjs','none','');",
    "FILE_SCHEMA(('IFC4'));",
    "ENDSEC;",
    "DATA;",
    "#1=IFCPERSON($,'Synthetic',$,$,$,$,$,$);",
    "#2=IFCORGANIZATION($,'Synthetic',$,$,$);",
    "#3=IFCPERSONANDORGANIZATION(#1,#2,$);",
    "#4=IFCAPPLICATION(#2,'1','Synthetic','SYN');",
    "#5=IFCOWNERHISTORY(#3,#4,$,.ADDED.,$,$,$,0);",
    "#10=IFCCARTESIANPOINT((0.,0.,0.));",
    "#11=IFCDIRECTION((0.,0.,1.));",
    "#12=IFCDIRECTION((1.,0.,0.));",
    "#13=IFCAXIS2PLACEMENT3D(#10,#11,#12);",
    "#14=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#13,$);",
    "#15=IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#14,$,.MODEL_VIEW.,$);",
    "#20=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);",
    "#23=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);",
    // W/(m2.K) spelled out in base units (kg.K-1.s-3), as design tools declare it.
    "#25=IFCSIUNIT(*,.MASSUNIT.,.KILO.,.GRAM.);",
    "#26=IFCSIUNIT(*,.THERMODYNAMICTEMPERATUREUNIT.,$,.KELVIN.);",
    "#27=IFCSIUNIT(*,.TIMEUNIT.,$,.SECOND.);",
    "#28=IFCDERIVEDUNITELEMENT(#25,1);",
    "#29=IFCDERIVEDUNITELEMENT(#26,-1);",
    "#21=IFCDERIVEDUNITELEMENT(#27,-3);",
    "#22=IFCDERIVEDUNIT((#28,#29,#21),.THERMALTRANSMITTANCEUNIT.,$);",
    "#24=IFCUNITASSIGNMENT((#20,#23,#22));",
    "#30=IFCPROJECT('0000000000000000000001',#5,'Synthetic rooms',$,$,$,$,(#14),#24);",
    "#31=IFCLOCALPLACEMENT($,#13);",
    "#32=IFCSITE('0000000000000000000002',#5,'Site',$,$,#31,$,$,.ELEMENT.,$,$,$,$,$);",
    "#33=IFCLOCALPLACEMENT(#31,#13);",
    "#34=IFCBUILDING('0000000000000000000003',#5,'Building',$,$,#33,$,$,.ELEMENT.,$,$,$);",
    "#35=IFCLOCALPLACEMENT(#33,#13);",
    "#36=IFCBUILDINGSTOREY('0000000000000000000004',#5,'Level 1',$,$,#35,$,$,.ELEMENT.,0.);",
    "#37=IFCRELAGGREGATES('0000000000000000000005',#5,$,$,#30,(#32));",
    "#38=IFCRELAGGREGATES('0000000000000000000006',#5,$,$,#32,(#34));",
    "#39=IFCRELAGGREGATES('0000000000000000000007',#5,$,$,#34,(#36));",
    ...lines,
    "ENDSEC;",
    "END-ISO-10303-21;",
    "",
  ].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const i = args.indexOf(name);
    return i < 0 ? undefined : args.splice(i, 2)[1];
  };
  const modules = Number(flag("--modules") ?? 1);
  const at = (flag("--at") ?? "0,0").split(",").map(Number);
  if (!Number.isInteger(modules) || modules < 1 || modules > 2000 || at.length !== 2 || !at.every(Number.isFinite)) {
    throw new Error("Expected --modules 1..2000 and --at x,y in metres.");
  }
  const out = args[0] ?? new URL("./rooms.ifc", import.meta.url);
  writeFileSync(out, roomsIfc({ modules, at }));
}
