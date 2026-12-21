/**
 * @jest-environment node
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as WebIFC from "web-ifc";
import { extractLinkedWalls, linkedWallFrame, resolveLinkedWallHost, snapToLinkedWallFace, type ReferencePlan } from "@permitzip/bim-kernel";
import { cutIfcPlan, cutIfcSection, deriveModelFrame, indexPolyCurveSegments, listStoreys, storeyLevel } from "../src/ifc-plan";
import { FIRST_PARTY_LINKED_DISPLAY } from "./fixtures/linked-display";
import { fromRowMajor, IDENTITY4 } from "../src/plan-geometry";

const FT = 304.8;

/**
 * A 20 ft x 6 in x 10 ft wall authored in FEET, its extrusion placed at its
 * centre, and a door whose plan symbol is a FootPrint curve set: a 3 ft swing
 * arc (IfcArcIndex) and the panel line, placed at x = 5 ft.
 */
const IFC = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');
FILE_NAME('feet-wall.ifc','2026-10-18T00:00:00',('PermitZIP test'),('PermitZIP'),'hand-written','none','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPERSON($,'Test',$,$,$,$,$,$);
#2=IFCORGANIZATION($,'PermitZIP',$,$,$);
#3=IFCPERSONANDORGANIZATION(#1,#2,$);
#4=IFCAPPLICATION(#2,'1','Synthetic','SYN');
#5=IFCOWNERHISTORY(#3,#4,$,.ADDED.,$,$,$,0);
#10=IFCCARTESIANPOINT((0.,0.,0.));
#11=IFCDIRECTION((0.,0.,1.));
#12=IFCDIRECTION((1.,0.,0.));
#13=IFCAXIS2PLACEMENT3D(#10,#11,#12);
#14=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#13,$);
#15=IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#14,$,.MODEL_VIEW.,$);
#16=IFCGEOMETRICREPRESENTATIONSUBCONTEXT('FootPrint','Model',*,*,*,*,#14,$,.MODEL_VIEW.,$);
#20=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#25=IFCDIMENSIONALEXPONENTS(1,0,0,0,0,0,0);
#26=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(0.3048),#20);
#27=IFCCONVERSIONBASEDUNIT(#25,.LENGTHUNIT.,'FOOT',#26);
#23=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);
#24=IFCUNITASSIGNMENT((#27,#23));
#30=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',#5,'Synthetic project',$,$,$,$,(#14),#24);
#31=IFCLOCALPLACEMENT($,#13);
#32=IFCSITE('1YvctVUKr0kugbFTf53O9L',#5,'Site',$,$,#31,$,$,.ELEMENT.,$,$,$,$,$);
#33=IFCLOCALPLACEMENT(#31,#13);
#34=IFCBUILDING('2YvctVUKr0kugbFTf53O9L',#5,'Building',$,$,#33,$,$,.ELEMENT.,$,$,$);
#35=IFCLOCALPLACEMENT(#33,#13);
#36=IFCBUILDINGSTOREY('3YvctVUKr0kugbFTf53O9L',#5,'Level 1',$,$,#35,$,$,.ELEMENT.,0.);
#37=IFCRELAGGREGATES('4YvctVUKr0kugbFTf53O9L',#5,$,$,#30,(#32));
#38=IFCRELAGGREGATES('5YvctVUKr0kugbFTf53O9L',#5,$,$,#32,(#34));
#39=IFCRELAGGREGATES('6YvctVUKr0kugbFTf53O9L',#5,$,$,#34,(#36));
#40=IFCCARTESIANPOINT((0.,0.));
#41=IFCDIRECTION((1.,0.));
#42=IFCAXIS2PLACEMENT2D(#40,#41);
#43=IFCRECTANGLEPROFILEDEF(.AREA.,'Wall',#42,20.,0.5);
#44=IFCCARTESIANPOINT((10.,0.25,0.));
#45=IFCAXIS2PLACEMENT3D(#44,#11,#12);
#46=IFCEXTRUDEDAREASOLID(#43,#45,#11,10.);
#47=IFCSHAPEREPRESENTATION(#15,'Body','SweptSolid',(#46));
#48=IFCPRODUCTDEFINITIONSHAPE($,$,(#47));
#49=IFCLOCALPLACEMENT(#35,#13);
#50=IFCWALL('7YvctVUKr0kugbFTf53O9L',#5,'Feet wall',$,$,#49,#48,$,.STANDARD.);
#60=IFCCARTESIANPOINT((5.,1.,0.));
#61=IFCAXIS2PLACEMENT3D(#60,#11,#12);
#62=IFCLOCALPLACEMENT(#35,#61);
#63=IFCCARTESIANPOINT((1.5,0.1));
#64=IFCAXIS2PLACEMENT2D(#63,#41);
#65=IFCRECTANGLEPROFILEDEF(.AREA.,'Door',#64,3.,0.2);
#66=IFCEXTRUDEDAREASOLID(#65,#13,#11,7.);
#67=IFCSHAPEREPRESENTATION(#15,'Body','SweptSolid',(#66));
#68=IFCCARTESIANPOINTLIST2D(((3.,0.),(2.1213203435596424,2.1213203435596424),(0.,3.)));
#69=IFCINDEXEDPOLYCURVE(#68,(IFCARCINDEX((1,2,3))),.F.);
#70=IFCCARTESIANPOINTLIST2D(((0.,0.),(0.,3.)));
#71=IFCINDEXEDPOLYCURVE(#70,$,.F.);
#72=IFCGEOMETRICCURVESET((#69,#71));
#73=IFCSHAPEREPRESENTATION(#16,'FootPrint','GeometricCurveSet',(#72));
#74=IFCPRODUCTDEFINITIONSHAPE($,$,(#67,#73));
#75=IFCDOOR('9YvctVUKr0kugbFTf53O9L',#5,'Door',$,$,#62,#74,$,7.,3.,.DOOR.,$,$);
#51=IFCRELCONTAINEDINSPATIALSTRUCTURE('8YvctVUKr0kugbFTf53O9L',#5,$,$,(#50,#75),#36);
ENDSEC;
END-ISO-10303-21;
`;

const bytes = new TextEncoder().encode(IFC);

function layer(plan: ReferencePlan, key: string): number[] {
  const l = plan.layers.find((x) => `${x.kind}:${x.category}` === key);
  return l ? [...l.segments] : [];
}

function extent(flat: readonly number[]) {
  const xs = flat.filter((_, i) => i % 2 === 0);
  const ys = flat.filter((_, i) => i % 2 === 1);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

function stepReal(n: number): string {
  return Number.isInteger(n) ? `${n}.` : `${n}`;
}

/**
 * Two-storey IFC4 model authored in FEET with configurable IfcSite / IfcBuilding
 * Z offsets and storey Elevation attributes. First-floor wall sits at X=0..20 ft,
 * Y=0..0.5 ft (height 9 ft); second-floor wall sits at X=4..16 ft, Y=10..10.5 ft
 * (height 9 ft).
 */
function offsetStoreysIfc(opts: {
  siteZFt: number;
  buildingZFt: number;
  secondLocalZFt: number;
  firstAttrFt: number;
  secondAttrFt: number;
}): Uint8Array {
  const step = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');
FILE_NAME('offset-storeys.ifc','2026-12-05T00:00:00',('MutinyBIM test'),('MutinyBIM'),'hand-written','none','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPERSON($,'Test',$,$,$,$,$,$);
#2=IFCORGANIZATION($,'MutinyBIM',$,$,$);
#3=IFCPERSONANDORGANIZATION(#1,#2,$);
#4=IFCAPPLICATION(#2,'1','Synthetic','SYN');
#5=IFCOWNERHISTORY(#3,#4,$,.ADDED.,$,$,$,0);
#10=IFCCARTESIANPOINT((0.,0.,0.));
#11=IFCDIRECTION((0.,0.,1.));
#12=IFCDIRECTION((1.,0.,0.));
#13=IFCAXIS2PLACEMENT3D(#10,#11,#12);
#14=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#13,$);
#15=IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#14,$,.MODEL_VIEW.,$);
#20=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#25=IFCDIMENSIONALEXPONENTS(1,0,0,0,0,0,0);
#26=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(0.3048),#20);
#27=IFCCONVERSIONBASEDUNIT(#25,.LENGTHUNIT.,'FOOT',#26);
#23=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);
#24=IFCUNITASSIGNMENT((#27,#23));
#30=IFCPROJECT('0YvctVUKr0kugbFTf53O9A',#5,'Offset project',$,$,$,$,(#14),#24);
#101=IFCCARTESIANPOINT((0.,0.,${stepReal(opts.siteZFt)}));
#102=IFCAXIS2PLACEMENT3D(#101,#11,#12);
#31=IFCLOCALPLACEMENT($,#102);
#32=IFCSITE('1YvctVUKr0kugbFTf53O9A',#5,'Site',$,$,#31,$,$,.ELEMENT.,$,$,$,$,$);
#103=IFCCARTESIANPOINT((0.,0.,${stepReal(opts.buildingZFt)}));
#104=IFCAXIS2PLACEMENT3D(#103,#11,#12);
#33=IFCLOCALPLACEMENT(#31,#104);
#34=IFCBUILDING('2YvctVUKr0kugbFTf53O9A',#5,'Building',$,$,#33,$,$,.ELEMENT.,$,$,$);
#105=IFCCARTESIANPOINT((0.,0.,0.));
#106=IFCAXIS2PLACEMENT3D(#105,#11,#12);
#35=IFCLOCALPLACEMENT(#33,#106);
#36=IFCBUILDINGSTOREY('3YvctVUKr0kugbFTf53O9A',#5,'FIRST FLOOR',$,$,#35,$,$,.ELEMENT.,${stepReal(opts.firstAttrFt)});
#107=IFCCARTESIANPOINT((0.,0.,${stepReal(opts.secondLocalZFt)}));
#108=IFCAXIS2PLACEMENT3D(#107,#11,#12);
#135=IFCLOCALPLACEMENT(#33,#108);
#136=IFCBUILDINGSTOREY('3YvctVUKr0kugbFTf53O9B',#5,'SECOND FLOOR',$,$,#135,$,$,.ELEMENT.,${stepReal(opts.secondAttrFt)});
#37=IFCRELAGGREGATES('4YvctVUKr0kugbFTf53O9A',#5,$,$,#30,(#32));
#38=IFCRELAGGREGATES('5YvctVUKr0kugbFTf53O9A',#5,$,$,#32,(#34));
#39=IFCRELAGGREGATES('6YvctVUKr0kugbFTf53O9A',#5,$,$,#34,(#36,#136));
#40=IFCCARTESIANPOINT((0.,0.));
#41=IFCDIRECTION((1.,0.));
#42=IFCAXIS2PLACEMENT2D(#40,#41);
#43=IFCRECTANGLEPROFILEDEF(.AREA.,'Wall1',#42,20.,0.5);
#44=IFCCARTESIANPOINT((10.,0.25,0.));
#45=IFCAXIS2PLACEMENT3D(#44,#11,#12);
#46=IFCEXTRUDEDAREASOLID(#43,#45,#11,9.);
#47=IFCSHAPEREPRESENTATION(#15,'Body','SweptSolid',(#46));
#48=IFCPRODUCTDEFINITIONSHAPE($,$,(#47));
#49=IFCLOCALPLACEMENT(#35,#13);
#50=IFCWALL('7YvctVUKr0kugbFTf53O9A',#5,'First floor wall',$,$,#49,#48,$,.STANDARD.);
#51=IFCRELCONTAINEDINSPATIALSTRUCTURE('8YvctVUKr0kugbFTf53O9A',#5,$,$,(#50),#36);
#143=IFCRECTANGLEPROFILEDEF(.AREA.,'Wall2',#42,12.,0.5);
#144=IFCCARTESIANPOINT((10.,10.25,0.));
#145=IFCAXIS2PLACEMENT3D(#144,#11,#12);
#146=IFCEXTRUDEDAREASOLID(#143,#145,#11,9.);
#147=IFCSHAPEREPRESENTATION(#15,'Body','SweptSolid',(#146));
#148=IFCPRODUCTDEFINITIONSHAPE($,$,(#147));
#149=IFCLOCALPLACEMENT(#135,#13);
#150=IFCWALL('7YvctVUKr0kugbFTf53O9B',#5,'Second floor wall',$,$,#149,#148,$,.STANDARD.);
#151=IFCRELCONTAINEDINSPATIALSTRUCTURE('8YvctVUKr0kugbFTf53O9B',#5,$,$,(#150),#136);
ENDSEC;
END-ISO-10303-21;
`;
  return new TextEncoder().encode(step);
}

describe("IFC -> plan background", () => {
  let api: WebIFC.IfcAPI;
  let modelId: number;

  beforeAll(async () => {
    api = new WebIFC.IfcAPI();
    await api.Init();
    modelId = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  });
  afterAll(() => api.CloseModel(modelId));

  it("derives web-ifc's mesh frame and finds the file's foot unit applied exactly once", () => {
    const frame = deriveModelFrame(api, modelId);
    expect(frame.lengthUnitName).toBe("FOOT");
    expect(frame.lengthUnitMetres).toBe(0.3048);
    expect(frame.derivation.meshScale).toBeCloseTo(0.3048, 12);
    expect(frame.derivation.originsContained).toBe(frame.derivation.originChecks);
  });

  it("calibrates a standard-case wall without a separate generic wall or filling", () => {
    const step = IFC.replace("=IFCWALL(", "=IFCWALLSTANDARDCASE(").replace("(#67,#73)", "(#73)");
    const data = new TextEncoder().encode(step);
    const id = api.OpenModel(data, { COORDINATE_TO_ORIGIN: false });
    try {
      expect(listStoreys(api, id, IDENTITY4)).toEqual([{ name: "Level 1", elevationMm: 0 }]);
      const { plan, frame } = cutIfcPlan(api, id, {
        id: "standard", file: "standard.ifc", bytes: data, discipline: "architecture",
        ifcToHostMetres: IDENTITY4, storeyName: "Level 1", cutAboveLevelMm: 4 * FT, display: FIRST_PARTY_LINKED_DISPLAY,
      });
      expect(frame.derivation).toMatchObject({ samples: 1, originChecks: 1, originsContained: 1 });
      expect(extent(layer(plan, "cut:IFCWALLSTANDARDCASE"))).toEqual({
        minX: 0, maxX: 20 * FT, minY: 0, maxY: expect.closeTo(0.5 * FT, 0),
      });
    } finally {
      api.CloseModel(id);
    }
  });

  it("uses a directly placed filling to verify a clipped wall without a calibration object", () => {
    const clipped = IFC.replace("#47=IFCSHAPEREPRESENTATION(#15,'Body','SweptSolid',(#46));", `
#80=IFCCARTESIANPOINT((0.,0.,8.));
#81=IFCAXIS2PLACEMENT3D(#80,#11,#12);
#82=IFCPLANE(#81);
#83=IFCHALFSPACESOLID(#82,.F.);
#84=IFCBOOLEANCLIPPINGRESULT(.DIFFERENCE.,#46,#83);
#47=IFCSHAPEREPRESENTATION(#15,'Body','Clipping',(#84));`);
    const check = (step: string) => {
      const id = api.OpenModel(new TextEncoder().encode(step), { COORDINATE_TO_ORIGIN: false });
      try {
        return deriveModelFrame(api, id).derivation;
      } finally {
        api.CloseModel(id);
      }
    };
    expect(check(clipped)).toMatchObject({ samples: 2, agreeing: 2, originChecks: 1, originsContained: 1 });
    // One product may supply more geometries than the entire sampling budget.
    const solids = Array.from({ length: 100 }, (_, i) => `#${100 + i}`);
    const many = clipped.replace("#67=IFCSHAPEREPRESENTATION", [
      ...solids.map((id, i) => `${id}=IFCEXTRUDEDAREASOLID(#65,#13,#11,${i + 1}.);`),
      "#67=IFCSHAPEREPRESENTATION",
    ].join("\n")).replace("(#66)", `(${solids.join(",")})`);
    expect(check(many)).toMatchObject({ samples: 61, agreeing: 61, originChecks: 60, originsContained: 60 });
    // A footprint is not evidence for the model's translation.
    expect(() => check(clipped.replace("(#67,#73)", "(#73)"))).toThrow(/No direct extrusion origins/);
    // A plausible scale cannot rescue a misplaced body.
    expect(() => check(clipped.replace("((1.5,0.1))", "((20.,0.1))"))).toThrow(/Mesh positions do not match/);
  });

  it("reads arc vs line segment kinds from the STEP text", () => {
    expect(indexPolyCurveSegments(bytes).get(69)).toEqual(["arc"]);
  });

  it("cuts the wall at 4'-0\" to its true size in millimetres", () => {
    const { plan, stats } = cutIfcPlan(api, modelId, {
      id: "t",
      file: "feet-wall.ifc",
      bytes,
      discipline: "architecture",
      ifcToHostMetres: IDENTITY4,
      storeyName: "Level 1",
      cutAboveLevelMm: 4 * FT,
      display: FIRST_PARTY_LINKED_DISPLAY,
    });
    const wall = extent(layer(plan, "cut:IFCWALL"));
    expect(wall.minX).toBeCloseTo(0, 1);
    expect(wall.maxX).toBeCloseTo(20 * FT, 1);
    expect(wall.minY).toBeCloseTo(0, 1);
    expect(wall.maxY).toBeCloseTo(0.5 * FT, 1);
    expect(stats.symbols).toBe(1);
    expect(layer(plan, "cut:IFCDOOR")).toEqual([]);
  });

  it("draws the door from its plan symbol, placed and scaled once", () => {
    const { plan } = cutIfcPlan(api, modelId, {
      id: "t",
      file: "feet-wall.ifc",
      bytes,
      discipline: "architecture",
      ifcToHostMetres: IDENTITY4,
      storeyName: "Level 1",
      cutAboveLevelMm: 4 * FT,
      display: FIRST_PARTY_LINKED_DISPLAY,
    });
    const door = layer(plan, "projection:IFCDOOR");
    const hinge = { x: 5 * FT, y: 1 * FT };
    // Every arc vertex is 3 ft from the hinge; the panel line runs 3 ft north of it.
    const radii: number[] = [];
    for (let i = 0; i + 1 < door.length; i += 2) radii.push(Math.hypot((door[i] ?? 0) - hinge.x, (door[i + 1] ?? 0) - hinge.y));
    expect(Math.max(...radii)).toBeCloseTo(3 * FT, 0);
    expect(extent(door)).toEqual({ minX: expect.closeTo(hinge.x, 0), maxX: expect.closeTo(hinge.x + 3 * FT, 0), minY: expect.closeTo(hinge.y, 0), maxY: expect.closeTo(hinge.y + 3 * FT, 0) });
  });

  it("refreshes the Showcase duplex against the studio IFC after a translated recut", () => {
    const studio = readFileSync(join(__dirname, "../../../scripts/bim/studio.ifc"));
    const id = api.OpenModel(studio, { COORDINATE_TO_ORIGIN: false });
    try {
      const cut = (dx: number) => cutIfcPlan(api, id, {
        id: "showcase-architecture", file: "studio.ifc", bytes: studio, discipline: "architecture",
        ifcToHostMetres: fromRowMajor([[1, 0, 0, dx], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]),
        storeyName: "Level 1", cutAboveLevelMm: 1219.2, display: FIRST_PARTY_LINKED_DISPLAY,
      }).wallSource;
      const original = cut(0);
      const snap = snapToLinkedWallFace({ x: -2134, y: 6248 }, extractLinkedWalls([original], { cutZMm: 1219.2 }))!;
      expect(snap.host).toMatchObject({ globalId: "7YvctVUKr0kugbFTf53O9L", stationMm: 1066 });
      expect(extractLinkedWalls([original], { cutZMm: 1300 })).toEqual([]);
      const refreshed = resolveLinkedWallHost(snap.host, extractLinkedWalls([cut(0.25)], { cutZMm: 1219.2 }))!;
      expect(linkedWallFrame(refreshed).position).toEqual({ x: -1884, y: 6248 });
    } finally {
      api.CloseModel(id);
    }
  });

  it("applies the link placement once (180 degrees about Z)", () => {
    const { plan, wallSource } = cutIfcPlan(api, modelId, {
      id: "t",
      file: "feet-wall.ifc",
      bytes,
      discipline: "architecture",
      ifcToHostMetres: fromRowMajor([
        [-1, 0, 0, 0],
        [0, -1, 0, 0],
        [0, 0, 1, 0],
        [0, 0, 0, 1],
      ]),
      storeyName: "Level 1",
      cutAboveLevelMm: 4 * FT,
      display: FIRST_PARTY_LINKED_DISPLAY,
    });
    const wall = extent(layer(plan, "cut:IFCWALL"));
    expect(wall.minX).toBeCloseTo(-20 * FT, 1);
    expect(wall.maxX).toBeCloseTo(0, 1);
    expect(wall.minY).toBeCloseTo(-0.5 * FT, 1);
    const globalId = "7YvctVUKr0kugbFTf53O9L";
    const segments = plan.wallCuts![globalId]!;
    const actual = snapToLinkedWallFace({ x: -10 * FT, y: -200 }, extractLinkedWalls([wallSource]));
    expect(actual?.pointOnFace.y).toEqual(wall.minY);
    expect(actual?.host.globalId).toEqual(globalId);
    const walls = extractLinkedWalls([{ modelId: plan.id, label: "Feet", elements: [{
      kind: "wall", ifcClass: "IFCWALL", name: "Feet wall", globalId,
      box: [-20 * FT, -170, 0, 0, 20, 10 * FT], wallCuts: [{ zMm: 4 * FT, segments }],
    }] }], { cutZMm: 4 * FT });
    const hit = snapToLinkedWallFace({ x: -10 * FT, y: -200 }, walls)!;
    expect(hit.pointOnFace).toEqual({ x: -10 * FT, y: wall.minY });
    expect(hit.rotationDeg).toBe(180);
  });

  it("refuses an unknown storey with the names it has", () => {
    expect(() =>
      cutIfcPlan(api, modelId, { id: "t", file: "f", bytes, discipline: "architecture", ifcToHostMetres: IDENTITY4, storeyName: "Level 9", cutAboveLevelMm: 1200, display: FIRST_PARTY_LINKED_DISPLAY }),
    ).toThrow('No storey named "Level 9"; the file has "Level 1"');
  });

  it("a vertical section cuts the wall to its true thickness and height, in the section's frame", () => {
    // Cut across the wall at x = 10 ft, from 5 ft south to 5 ft north, looking west.
    for (const direction of [1, -1] as const) {
      const { plan, stats } = cutIfcSection(api, modelId, {
        id: "t",
        file: "feet-wall.ifc",
        bytes,
        discipline: "architecture",
        ifcToHostMetres: IDENTITY4,
        cut: { start: { x: 10 * FT, y: -5 * FT }, end: { x: 10 * FT, y: 5 * FT }, direction, depthMm: 30 * FT },
      });
      expect(stats.cut).toBe(1);
      const wall = extent(layer(plan, "cut:IFCWALL"));
      // u = distance along the cut from its start: the wall's 6" (y = 0..0.5 ft) sits 5 ft along; v = elevation 0..10 ft.
      expect(wall.minX).toBeCloseTo(5 * FT, 0);
      expect(wall.maxX).toBeCloseTo(5.5 * FT, 0);
      expect(wall.minY).toBeCloseTo(0, 0);
      expect(wall.maxY).toBeCloseTo(10 * FT, 0);
    }
  });

  it("a section past the wall's end sees its end face beyond, and nothing past the far clip", () => {
    const at = (depthMm: number) =>
      cutIfcSection(api, modelId, { id: "t", file: "f", bytes, discipline: "architecture", ifcToHostMetres: IDENTITY4, cut: { start: { x: 25 * FT, y: -5 * FT }, end: { x: 25 * FT, y: 5 * FT }, direction: 1, depthMm } });
    expect(at(3 * FT).plan.layers.filter((l) => l.category === "IFCWALL")).toHaveLength(0);
    const seen = at(10 * FT);
    expect(seen.stats.cut).toBe(0);
    const face = extent(layer(seen.plan, "projection:IFCWALL"));
    expect(face.minX).toBeCloseTo(5 * FT, 0);
    expect(face.maxX).toBeCloseTo(5.5 * FT, 0);
    expect(face.maxY).toBeCloseTo(10 * FT, 0);
  });

  it("lists storeys with host elevations", () => {
    expect(listStoreys(api, modelId, IDENTITY4)).toEqual([{ name: "Level 1", elevationMm: 0 }]);
  });

  it("cuts storeys at true world Z when IfcSite has a non-zero Z offset and Elevation is building-relative", () => {
    const secondLocalFt = 2.921 / 0.3048;
    const offsetBytes = offsetStoreysIfc({
      siteZFt: 8,
      buildingZFt: 0,
      secondLocalZFt: secondLocalFt,
      firstAttrFt: 0,
      secondAttrFt: secondLocalFt,
    });
    const mId = api.OpenModel(offsetBytes, { COORDINATE_TO_ORIGIN: false });
    try {
      const frame = deriveModelFrame(api, mId);
      const firstLevel = storeyLevel(api, mId, frame, "FIRST FLOOR");
      expect(firstLevel.elevationMetres).toBeCloseTo(2.4384, 6);
      expect(firstLevel.localElevationMetres).toBeCloseTo(0, 6);
      expect(firstLevel.attributeElevationMetres).toBeCloseTo(0, 6);

      const secondLevel = storeyLevel(api, mId, frame, "SECOND FLOOR");
      expect(secondLevel.elevationMetres).toBeCloseTo(5.3594, 4);
      expect(secondLevel.localElevationMetres).toBeCloseTo(2.921, 4);
      expect(secondLevel.attributeElevationMetres).toBeCloseTo(2.921, 4);

      expect(listStoreys(api, mId, IDENTITY4)).toEqual([
        { name: "FIRST FLOOR", elevationMm: 2438.4 },
        { name: "SECOND FLOOR", elevationMm: 5359.4 },
      ]);

      const firstCut = cutIfcPlan(api, mId, {
        id: "t1",
        file: "offset-storeys.ifc",
        bytes: offsetBytes,
        discipline: "architecture",
        ifcToHostMetres: IDENTITY4,
        storeyName: "FIRST FLOOR",
        cutAboveLevelMm: 4 * FT,
        display: FIRST_PARTY_LINKED_DISPLAY,
      });
      expect(firstCut.plan.level).toEqual({ name: "FIRST FLOOR", elevationMm: 2438.4 });
      expect(firstCut.stats.cut).toBe(1);
      const firstWall = extent(layer(firstCut.plan, "cut:IFCWALL"));
      expect(firstWall.minX).toBeCloseTo(0, 1);
      expect(firstWall.maxX).toBeCloseTo(20 * FT, 1);
      expect(firstWall.minY).toBeCloseTo(0, 1);
      expect(firstWall.maxY).toBeCloseTo(0.5 * FT, 1);

      const secondCut = cutIfcPlan(api, mId, {
        id: "t2",
        file: "offset-storeys.ifc",
        bytes: offsetBytes,
        discipline: "architecture",
        ifcToHostMetres: IDENTITY4,
        storeyName: "SECOND FLOOR",
        cutAboveLevelMm: 4 * FT,
        display: FIRST_PARTY_LINKED_DISPLAY,
      });
      expect(secondCut.plan.level).toEqual({ name: "SECOND FLOOR", elevationMm: 5359.4 });
      expect(secondCut.stats.cut).toBe(1);
      const secondWall = extent(layer(secondCut.plan, "cut:IFCWALL"));
      expect(secondWall.minX).toBeCloseTo(4 * FT, 1);
      expect(secondWall.maxX).toBeCloseTo(16 * FT, 1);
      expect(secondWall.minY).toBeCloseTo(10 * FT, 1);
      expect(secondWall.maxY).toBeCloseTo(10.5 * FT, 1);
    } finally {
      api.CloseModel(mId);
    }
  });

  it("accepts a non-zero IfcBuilding Z offset with either world-datum or building-relative Elevation attributes", () => {
    const secondLocalFt = 2.921 / 0.3048;
    const offsetBytes = offsetStoreysIfc({
      siteZFt: 0,
      buildingZFt: 8,
      secondLocalZFt: secondLocalFt,
      firstAttrFt: 8, // world/datum elevation (2.4384 m)
      secondAttrFt: secondLocalFt, // building-relative elevation (2.921 m)
    });
    const mId = api.OpenModel(offsetBytes, { COORDINATE_TO_ORIGIN: false });
    try {
      const firstCut = cutIfcPlan(api, mId, {
        id: "b1",
        file: "offset-storeys.ifc",
        bytes: offsetBytes,
        discipline: "architecture",
        ifcToHostMetres: IDENTITY4,
        storeyName: "FIRST FLOOR",
        cutAboveLevelMm: 4 * FT,
        display: FIRST_PARTY_LINKED_DISPLAY,
      });
      expect(firstCut.level.elevationMetres).toBeCloseTo(2.4384, 6);
      expect(firstCut.level.localElevationMetres).toBeCloseTo(0, 6);
      expect(firstCut.level.attributeElevationMetres).toBeCloseTo(2.4384, 6);
      expect(firstCut.stats.cut).toBe(1);

      const secondCut = cutIfcPlan(api, mId, {
        id: "b2",
        file: "offset-storeys.ifc",
        bytes: offsetBytes,
        discipline: "architecture",
        ifcToHostMetres: IDENTITY4,
        storeyName: "SECOND FLOOR",
        cutAboveLevelMm: 4 * FT,
        display: FIRST_PARTY_LINKED_DISPLAY,
      });
      expect(secondCut.level.elevationMetres).toBeCloseTo(5.3594, 4);
      expect(secondCut.level.localElevationMetres).toBeCloseTo(2.921, 4);
      expect(secondCut.stats.cut).toBe(1);
    } finally {
      api.CloseModel(mId);
    }
  });

  it("still throws when Elevation disagrees with both world and parent-relative placement", () => {
    const badOffsetBytes = offsetStoreysIfc({
      siteZFt: 8,
      buildingZFt: 0,
      secondLocalZFt: 10,
      firstAttrFt: 5, // 1.524 m: matches neither 2.4384 m (world) nor 0 m (local)
      secondAttrFt: 10,
    });
    const mOffset = api.OpenModel(badOffsetBytes, { COORDINATE_TO_ORIGIN: false });
    try {
      expect(() =>
        cutIfcPlan(api, mOffset, {
          id: "bad-offset",
          file: "offset-storeys.ifc",
          bytes: badOffsetBytes,
          discipline: "architecture",
          ifcToHostMetres: IDENTITY4,
          storeyName: "FIRST FLOOR",
          cutAboveLevelMm: 4 * FT,
          display: FIRST_PARTY_LINKED_DISPLAY,
        }),
      ).toThrow(/Storey FIRST FLOOR: placement elevation 2\.4384\d* m \(local 0 m\) disagrees with its Elevation attribute 1\.524\d* m/);
    } finally {
      api.CloseModel(mOffset);
    }

    const badZeroBytes = offsetStoreysIfc({
      siteZFt: 0,
      buildingZFt: 0,
      secondLocalZFt: 10,
      firstAttrFt: 5, // 1.524 m vs 0 m placement
      secondAttrFt: 10,
    });
    const mZero = api.OpenModel(badZeroBytes, { COORDINATE_TO_ORIGIN: false });
    try {
      expect(() =>
        cutIfcPlan(api, mZero, {
          id: "bad-zero",
          file: "offset-storeys.ifc",
          bytes: badZeroBytes,
          discipline: "architecture",
          ifcToHostMetres: IDENTITY4,
          storeyName: "FIRST FLOOR",
          cutAboveLevelMm: 4 * FT,
          display: FIRST_PARTY_LINKED_DISPLAY,
        }),
      ).toThrow(/Storey FIRST FLOOR: placement elevation 0 m disagrees with its Elevation attribute 1\.524\d* m/);
    } finally {
      api.CloseModel(mZero);
    }
  });
});
