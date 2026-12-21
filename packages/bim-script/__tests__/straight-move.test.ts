/** @jest-environment node */
import { DEFAULT_SETTINGS, elementTypeValue, readClassifiedElement, readCoreElement, type BimElement, type ModelState, type ParamValue } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { linkedMoveBounds, checkStraightMove, isMoveAnswerCurrent, type StraightMove, type MoveAnswer } from "@permitzip/bim-moves";
import { showcaseSavedSliderSheet } from "../../bim-first-party/src/seed/showcase-saved-slider";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { checks, defineScript, parts, runScript, searchReference, sliceModel, units, workcells } from "../src";
installFirstPartyAddOns();
const request:StraightMove={partId:"carriage",kind:"slide",localAxis:[1,0,0],fromMm:0,toMm:2000};
/** A complete native-only model with no linked models: the inventory these tests attest. */
const NATIVE_ONLY: readonly [] = [];
const rec=(id:string,kind:string,data:Record<string,unknown>)=>({id,kind,version:1,authoredRev:{},...data} as unknown as BimElement);
const level=(id:string,elevationMm:number)=>rec(id,"level",{name:id,elevationMm});
const box=(center:number[],size:number[])=>({kind:"box",center,size});
const partType=(id:string, primitive:unknown)=>rec(id,"part_type",{definition:{familyName:"Bay",typeName:id,category:"generic",typeParams:[],typeValues:{},instanceParams:[],geometry:[primitive],
  symbol:[],connectors:[],tagFields:[],source:{kind:"builtin",libraryVersion:"1"}}});
const part=(id:string,typeId:string,x:number,y:number,z:number,ang=0)=>rec(id,"part",{typeId,position:{x,y},offsetMm:z,levelId:"floor",rotationDeg:ang,values:{},mark:id});
function bay(postY:number,deg=0) {
  const ang=deg*Math.PI/180;
  const pt=(x:number,y:number)=>({x:500+x*Math.cos(ang)-y*Math.sin(ang),y:300+y*Math.cos(ang)+x*Math.sin(ang)});
  const p=(id:string,t:string,x:number,y:number,z:number)=>{const q=pt(x,y);return part(id,t,q.x,q.y,z,deg);};
  const elements=[
    level("floor",0),level("rack",3000),partType("jaw",box([200,0,0],[400,100,100])),partType("obstruction",box([60,0,0],[120,80,200])),
    p("carriage","jaw",0,0,150),p("post","obstruction",1540,postY,150),
    rec("deck","slab",{partition:{level:"floor"},outline:[pt(-600,-1200),pt(3000,-1200),pt(3000,1200),pt(-600,1200)],thickness:150}),
    rec("side","wall",{partition:{level:"floor"},start:pt(-650,800),end:pt(3000,800),height:2500,thickness:150,wallType:"simple"}),
    rec("top","beam",{classId:"struct.beam_steel",sectionName:"W16X26",partition:{level:"rack"},start:pt(1500,-1000),end:pt(1500,1000)}),
    rec("duct","run_segment",{levelId:"rack",links:{},branches:[],domain:"duct",size:{shape:"rect",width:180,height:180},insulation:{kind:"wrap",thicknessMm:15},start:{...pt(1900,-500),z:150},end:{...pt(1900,500),z:150}})
  ];
  return {modelId:"bay",revision:1 as ModelState["revision"],elements:Object.fromEntries(elements.map(e=>[e.id,e])),connections:[],settings:DEFAULT_SETTINGS} satisfies ModelState;
}
async function run(m:ModelState,inventory=true,stroke=2000){
  const script=defineScript({kind:"layout",parameters:{},reads:{all:true},async run(ctx){
    ctx.report("answer",await checks.move(ctx,{partId:"carriage",kind:"slide",localAxis:[1,0,0],from:units.mm(0),to:units.mm(stroke)}));
  }});
  const out=await runScript(script,{slice:sliceModel(m,{all:true},[],[],{},inventory?{moveLinkInventoryComplete:true}:{}),scriptHash:"sha256:move",values:{}});
  return out.report?.[0]?.value as unknown as MoveAnswer;
}
it.each([0,37])("2m slide at %i degrees: cluttered deck, steel beam, wall, elevated duct, post out/in/out",async d=>{
  const clear=await run(bay(400,d)),blocked=await run(bay(0,d)),back=await run(bay(400,d));
  expect(clear.unresolved).toEqual([]);expect(clear.state).toBe("clear");expect(back.state).toBe("clear");
  expect(blocked.state).toBe("blocked");expect(blocked.contacts).toHaveLength(1);
  expect(blocked.contacts[0]?.obstacleId).toBe("post");expect(blocked.firstContactMm).toBeCloseTo(1140,7);expect(blocked.contacts[0]?.exitMm).toBeCloseTo(1660,7);
  expect(isMoveAnswerCurrent(clear,blocked)).toBe(false);
});
it.each(["instance", "type"])("an unknown %s section cannot certify a stale W16X26 for travel", async source => {
  const m = bay(400);
  const beam = m.elements.top;
  if (beam?.kind !== "beam") throw new Error("missing overhead beam");
  const check = (section: ParamValue, sectionName = beam.sectionName) => {
    const beamType = rec("beam-type", "element_type", {
      name: "Overhead beam", classId: "struct.beam_steel", forKinds: ["beam"],
      values: { "struct.section": source === "type" ? section : "W14X22" },
    });
    const values = source === "instance" ? { "struct.section": section } : beam.values;
    const top = {
      ...beam, sectionName, typeId: beamType.id, values,
      partition: { level: "rack", zone: "Z1", discipline: "structure" },
    };
    const elements = { ...m.elements, [beamType.id]: beamType, top };
    // Verify both stored records survive the tolerant readers and the intended value wins.
    expect(readCoreElement(top).ok).toBe(true);
    expect(readClassifiedElement(beamType).ok).toBe(true);
    expect(elementTypeValue(elements, top, "struct.section")).toBe(section);
    return run({ ...m, elements });
  };

  const blank = await check("  ");
  expect(blank.state).toBe("clear");
  const known = await check("W14X22", "UNKNOWN-LEGACY");
  expect(known.state).toBe("clear");
  expect(known.coverage).toContainEqual({ id: "top", grade: "outer", reason: "resolved-section-prisms" });

  for (const section of ["UNKNOWN-SECTION", 0, false]) {
    const unknown = await check(section);
    expect(unknown.state).toBe("not-proven");
    expect(unknown.unresolvedEvidence).toEqual([{
      obstacleId: "top", reason: "beam-section-not-certified", earliestPossibleMm: 0, possibleSpanMm: null,
    }]);
    expect(unknown.prefix.distanceMm).toBe(0);
    expect(unknown.firstContactMm).toBeNull();
    expect(isMoveAnswerCurrent(known, unknown)).toBe(false);
  }
});
it("touch at zero; unknown early obstacle withholds first, never hides witnessed blockage",async()=>{
  const m=bay(0);
  const touch={...m,elements:{...m.elements,carriage:part("carriage","jaw",500,300,50)}};
  expect((await run(touch)).firstContactMm).toBe(0);
  const result=await run(m,false);
  expect(result.state).toBe("blocked");expect(result.firstContactMm).toBeNull();expect(result.unresolved).toContain("$linked-inventory");
});
it("level edit changes duct evidence, while unsupported two-leaf motion refuses",()=>{
  const m=bay(400);const duct=m.elements.duct!;
  const lowered={...m,elements:{...m.elements,duct:{...duct,levelId:"floor"} as BimElement}};
  const a=checkStraightMove(lowered,request,NATIVE_ONLY);expect(a.contacts.map(c=>c.obstacleId)).toEqual(["duct"]);
  expect(checkStraightMove(m,{...request,kind:"unsupported"},NATIVE_ONLY).state).toBe("not-proven");
});
it("circumscribed round envelope excludes 40-mm corner block despite overlapping AABBs",()=>{
  const m=bay(400);
  const native=[
    level("floor",0),partType("round",{kind:"cylinder",center:[200,0,0],axis:"x",radius:200,height:400}),
    partType("corner",box([0,0,0],[40,40,40])),part("carriage","round",0,0,300),part("speck","corner",1200,215,515)
  ];const model={...m,elements:Object.fromEntries(native.map(e=>[e.id,e]))};
  expect(checkStraightMove(model,request,NATIVE_ONLY).state).toBe("clear");
});
it("vise: widening the workpiece moves the jaw's stop, including after a JSON snapshot roundtrip",async()=>{
  const blank=bay(500);
  const t=partType("stock", {kind:"box",center:[0,0,0],size:[{param:"width"},100,120]});
  if(t.kind!=="part_type") throw Error("bad fixture type");
  const stockType:BimElement={...t,definition:{...t.definition,instanceParams:[{name:"width",kind:"length",label:"Width"}]}};
  const elements=[level("floor",0),blank.elements.jaw!,part("carriage","jaw",0,0,150),stockType];
  const make=(width:number)=>{const stock=part("workpiece","stock",1500,0,150);
    if(stock.kind!=="part") throw Error("bad fixture instance");
    return {...blank,elements:{...Object.fromEntries(elements.map(e=>[e.id,e])),workpiece:{...stock,values:{width}}}};};
  const initial=await run(make(200));
  const wider=await run(make(350));
  expect(initial.firstContactMm).toBe(1000);expect(wider.firstContactMm).toBe(925);
  expect(wider.basis.geometryKey).not.toBe(initial.basis.geometryKey);
  expect(await run(JSON.parse(JSON.stringify(make(350))))).toEqual(wider);
});

it("retains a fitting or sloping duct in coverage near its body but can exclude it from a distant move", async () => {
  const m = bay(400);
  const stock = box([0,0,0], [2,2,2]);
  const base = [level("floor",0), partType("jaw-small",stock)];
  const levelDuct = {id:"slope", kind:"run_segment",domain:"duct",levelId:"floor",start:{x:0,y:0,z:0},
    end:{x:1000,y:1000,z:1000},size:{shape:"rect",width:200,height:200},links:{},branches:[]};
  const conduitCap = {id:"cap",kind:"run_fitting",fittingType:"cap",domain:"conduit",levelId:"floor",position:{x:1800,y:1900,z:150},
    ports:[{id:"p",position:{x:1800,y:1900,z:150},direction:{x:1,y:0,z:0},size:{shape:"conduit",tradeSizeMm:100,conduitType:"emt"}}]};
  const make=(near:boolean,piece:typeof levelDuct|typeof conduitCap) => ({...m,elements:Object.fromEntries([
    ...base, piece === levelDuct ? part("carriage","jaw-small",970,near?1111:1130,918)
      : part("carriage","jaw-small",0,near?1900:2100,150),rec(piece.id,piece.kind,piece)
  ].map(e=>[e.id,e]))});
  for (const e of [levelDuct,conduitCap]) {
    const hit = await run(make(true,e));
    const away = await run(make(false,e));
    expect(hit.contacts).toEqual([]);
    expect(hit.state).toBe("not-proven");
    expect(hit.unresolved).toEqual([e.id]);
    expect(away.state).toBe("clear");
  }
  // The old near fixture sat only inside the world AABB, not on the diagonal
  // duct. The actual high-Y corner is approximately (970.11,1111.54,918.35).
  // Whole-stroke separation: this 2 mm cube starts beyond the duct's end
  // plane x+y+z=3000 (minimum cube sum 3097); +X travel only increases it.
  expect((1030+1110+960-3-3000)/Math.sqrt(3)).toBeGreaterThan(56);
  const miss=make(true,levelDuct);
  const disjoint=await run({...miss,elements:{...miss.elements,carriage:part("carriage","jaw-small",1030,1110,960)}});
  expect(disjoint.state).toBe("clear");
});

it("roof-profile and soffit enclosures reach above their old nominal tops, but cannot witness", async () => {
  const m = bay(400);
  const moving = part("carriage","jaw",500,300,400);
  const wall = rec("profile","wall",{classId:"arch.wall",partition:{level:"floor"},start:{x:1000,y:300},end:{x:2000,y:300},
    height:200,thickness:100,wallType:"simple",bodyProfile:[{atMm:0,baseMm:0,topMm:450},{atMm:1000,baseMm:0,topMm:520}]});
  const soffit = rec("soffit","ceiling",{levelId:"floor",form:"soffit",heightMm:200,
    outline:[{x:1400,y:200},{x:1600,y:200},{x:1600,y:400},{x:1400,y:400}]});
  const elements=Object.fromEntries([m.elements.floor!,m.elements.rack!,m.elements.jaw!,moving,wall,soffit].map(e=>[e.id,e]));
  const a = await run({...m,elements});
  expect(a.state).toBe("not-proven");
  expect(a.contacts).toEqual([]);
  expect(a.unresolved).toEqual(["profile","soffit"]);
  expect(a.unresolvedEvidence.every(o=>o.possibleSpanMm!==null)).toBe(true);
  expect(a.prefix.limits).toEqual([{kind:"uncertainty",obstacleId:"profile"}]);
  expect(a.prefix.distanceMm).toBeCloseTo(50,2);
});

it("prefix names earlier and later uncertainty and never marks a touching endpoint clear", () => {
  const m=bay(0);
  const bound=(id:string,x:number)=>({id,revision:"r1",bound:{min:{x,y:285,z:125},max:{x:x+20,y:315,z:175}}});
  const before=checkStraightMove(m,request,[bound("near",1200)]);
  expect(before.contacts[0]?.enterMm).toBeCloseTo(1140,8);
  expect(before.firstContactMm).toBeNull();
  expect(before.prefix).toEqual({distanceMm:300,includesLimit:false,limits:[{kind:"uncertainty",obstacleId:"near"}]});
  expect(before.unresolvedEvidence).toEqual([{obstacleId:"near",reason:"host-world-outer-bound",earliestPossibleMm:300,possibleSpanMm:[300,720]}]);
  const after=checkStraightMove(m,request,[bound("later",2400)]);
  expect(after.firstContactMm).toBe(1140);
  expect(after.prefix).toEqual({distanceMm:1140,includesLimit:false,limits:[{kind:"witness",obstacleId:"post"}]});
  expect(after.unresolvedEvidence[0]?.earliestPossibleMm).toBe(1500);
  const tie=checkStraightMove(m,request,[bound("tie",2040)]);
  expect(tie.firstContactMm).toBe(1140);
  expect(tie.prefix.limits).toEqual([{kind:"witness",obstacleId:"post"},{kind:"uncertainty",obstacleId:"tie"}]);
  const unknown=checkStraightMove(m,request,[{id:"unloaded-link"}]);
  expect(unknown.prefix).toEqual({distanceMm:0,includesLimit:false,limits:[{kind:"uncertainty",obstacleId:"unloaded-link"}]});
  expect(checkStraightMove(bay(400),request,NATIVE_ONLY).prefix).toEqual({distanceMm:2000,includesLimit:true,limits:[]});
});

it.each([0,37])("stair at %i degrees: a rail-only probe is not proven; moving away is clear",async degrees=>{
  const theta=degrees*Math.PI/180;
  const xy=(x:number,y:number)=>({x:200+x*Math.cos(theta)-y*Math.sin(theta),y:300+x*Math.sin(theta)+y*Math.cos(theta)});
  const top=level("upper",3000);
  const floor=level("floor",0);
  const shape=partType("probe",box([0,0,0],[2,2,2]));
  const stairs=rec("stair","architecture.stair",{classId:"arch.stair",levelId:"floor",topLevelId:"upper",widthMm:1000,
    start:xy(0,0),end:xy(4000,0),form:"straight",risers:16});
  // Around x=1500, the top rail spans z=1998..2040 while no tread on
  // the 1400..1600 mm interval reaches 1300 mm. y=490 is 10 mm inboard of the rail.
  const model=(y:number,s: BimElement=stairs)=>{
    const p=xy(1400,y);
    const moved=part("carriage","probe",p.x,p.y,2020,degrees);
    return {...bay(400),elements:Object.fromEntries([top,floor,shape,s,moved].map(e=>[e.id,e]))};
  };
  const near=await run(model(490),true,200);
  expect(near.state).toBe("not-proven");
  expect(near.contacts).toEqual([]);
  expect(near.unresolvedEvidence[0]).toMatchObject({obstacleId:"stair",reason:"whole-stair-with-guards-and-landings"});
  expect(near.unresolvedEvidence[0]?.possibleSpanMm).not.toBeNull();
  const far=await run(model(4000),true,200);
  expect(far.state).toBe("clear");
  expect(far.prefix).toEqual({distanceMm:200,includesLimit:true,limits:[]});
  const missingParams={...stairs,topLevelId:"missing"} as unknown as BimElement;
  const unknown=await run(model(4000,missingParams),true,200);
  expect(unknown.unresolvedEvidence[0]).toEqual({obstacleId:"stair",reason:"whole-stair-envelope-unavailable",
    earliestPossibleMm:0,possibleSpanMm:null});
  const legacy={...stairs,values:{"architecture.stair_form":"future-form"}} as BimElement;
  expect((await run(model(4000,legacy),true,200)).unresolvedEvidence[0]?.possibleSpanMm).toBeNull();
});

it("keeps an unreadable linked box unknown even when the inventory is complete", () => {
  const outside = [10_000, 10_000, 0, 10_100, 10_100, 400] as const;
  const source = (box: typeof outside, version: string) => ({
    modelId: "link", version, elements: [{ globalId: "post", name: "Post", ifcClass: "IfcColumn", box }],
  });
  const check = (box: unknown, version = "v1") =>
    checkStraightMove(bay(400), request, linkedMoveBounds([source(box as typeof outside, version)], true));
  // Restored data can be missing, truncated, non-finite or longer than a host-frame box.
  for (const box of [null, undefined, [1, 2, 3], [...outside, 1], [...outside.slice(0, 5), NaN]]) {
    expect(check(box)).toMatchObject({ state: "not-proven", contacts: [], unresolved: ["link/post"] });
  }
  const a = check(outside);
  expect(a.state).toBe("clear");
  expect(isMoveAnswerCurrent(a, check(outside, "v2"))).toBe(false);
});

it("counts side contact throughout a quarter turn slide while preserving a 0.001 mm gap", () => {
  const cube = partType("cube", box([0,0,0], [100,100,100]));
  for (const deg of [90, -270, 450]) {
    const check = (x: number) => {
      const elements = [level("floor", 0), cube, part("carriage","cube",0,0,150,deg), part("post","cube",x,1000,150)];
      return checkStraightMove({...bay(0), elements:Object.fromEntries(elements.map(e=>[e.id,e]))}, request, NATIVE_ONLY);
    };
    expect(check(-100).contacts).toEqual([{ obstacleId:"post", enterMm:900, exitMm:1100 }]);
    expect(check(-100.001).state).toBe("clear");
  }
});

it("never certifies clearance using a default column height", () => {
  const check = (height?: number) => {
    const elements = [level("floor",0),partType("cube",box([0,0,0],[100,100,100])),
      part("carriage","cube",0,0,3500),rec("col","column",{partition:{level:"floor"},material:"concrete",
        position:{x:1000,y:0},size:{x:250,y:250},height})];
    return checkStraightMove({...bay(0), elements:Object.fromEntries(elements.map(e=>[e.id,e]))}, request, NATIVE_ONLY);
  };
  expect(check()).toMatchObject({state:"not-proven",unresolved:["col"]});
  expect(check(4200).state).toBe("blocked");
  expect(check(3000).state).toBe("clear");
});

it("records changes to complete empty linked sources without inventing obstacles", () => {
  const check = (version: string) => checkStraightMove(bay(400), request,
    linkedMoveBounds([{modelId:"empty",version,elements:[],verifiedEmpty:true}], true));
  expect(check("v1").state).toBe("clear");
  expect(isMoveAnswerCurrent(check("v1"), check("v2"))).toBe(false);
});

it("certifies resolved PartBuilder boxes and refuses a curved feature on the same body", () => {
  const builder = parts.part("Cell", { type:"Carriage", category:"generic" });
  const width = builder.param("width", {label:"Width",value:units.mm(400)});
  builder.box({length:width,width:units.mm(100),height:units.mm(100)}, {x:units.mm(200),base:units.mm(-50)});
  const m = bay(0);
  const check = () => checkStraightMove({...m,elements:{...m.elements,
    jaw:rec("jaw","part_type",{definition:builder.build()})}},request,NATIVE_ONLY);
  expect(check().contacts).toEqual([{obstacleId:"post",enterMm:1140,exitMm:1660}]);
  builder.cylinder({diameter:units.mm(100),height:units.mm(100)});
  expect(check()).toMatchObject({state:"not-proven",contacts:[]});
});

it.each(["first contact", "straight slide", "moving part", "swept path"])("surfaces travel checks for %s", query => {
  expect(searchReference(query).slice(0, 3).map(hit => hit.name)).toContain("workcells.checkSavedSlide");
});

it("keeps the civil vehicle path discoverable beside part travel", () => {
  expect(searchReference("swept path").slice(0, 3).map(hit => hit.name)).toContain("civil.sweptPath");
});

it.each(["rail and shoe", "part collision", "check travel"])("finds the saved slider for %s", query => {
  expect(searchReference(query).slice(0, 10).map(hit => hit.name)).toContain("workcells.checkSavedSlide");
});

describe("link inventory never defaults to Clear", () => {
  it("withdraws Clear on a saved G-440 slide when only the inventory attestation is withdrawn", async () => {
    const model = twoLevels("saved-slider-inventory");
    for (const command of showcaseSavedSliderSheet()) {
      if (command.type === "place_part" || command.type === "set_straight_slider") model.ok({ ...command });
    }
    const script = defineScript({
      kind: "layout", parameters: {}, reads: { all: true },
      async run(ctx) {
        const result = await workcells.checkSavedSlide(ctx, "showcase-slider-shuttle");
        const answer = result.check?.answer;
        if (!answer) throw Error("Expected an aligned saved slider");
        ctx.report("travel", { state: answer.state, contacts: answer.contacts, unresolved: answer.unresolved });
      },
    });
    async function check(complete: boolean) {
      const slice = sliceModel(model.head, { all: true }, [], [], {}, complete ? { moveLinkInventoryComplete: true } : {});
      const result = await runScript(script, { slice, scriptHash: "sha256:saved-slider-inventory", values: {} });
      expect(result).toMatchObject({ kind: "edits", steps: 0 });
      return result.report?.[0]?.value;
    }
    const clear = { state: "clear", contacts: [], unresolved: [] };
    expect(await check(true)).toEqual(clear);
    expect(await check(false)).toEqual({ state: "not-proven", contacts: [], unresolved: ["$linked-inventory"] });
    expect(await check(true)).toEqual(clear);
  });

  it("an unknown inventory is Not proven on an otherwise clear path; the argument is required", () => {
    const m = bay(400);
    expect(checkStraightMove(m, request, NATIVE_ONLY).state).toBe("clear");
    const unknown = checkStraightMove(m, request, linkedMoveBounds([]));
    expect(unknown.state).toBe("not-proven");
    expect(unknown.unresolved).toContain("$linked-inventory");
    // Compile-time only: links is required, so there is no implicit "complete and empty" inventory.
    // @ts-expect-error missing links
    const requiresLinks = () => checkStraightMove(m, request);
    expect(typeof requiresLinks).toBe("function");
  });

  it("an attested inventory with an unloaded source is Not proven; a verified empty one is Clear", () => {
    const m = bay(400);
    const unloaded = linkedMoveBounds([{ modelId: "arch", elements: [], version: "v7" }], true);
    expect(unloaded).toEqual([{ id: "arch/$unloaded", revision: "v7" }]);
    const a = checkStraightMove(m, request, unloaded);
    expect(a.state).toBe("not-proven");
    expect(a.unresolved).toContain("arch/$unloaded");
    const verified = linkedMoveBounds([{ modelId: "arch", elements: [], version: "v7", verifiedEmpty: true }], true);
    expect(verified).toEqual([{ id: "arch", revision: "v7", emptySource: true }]);
    expect(checkStraightMove(m, request, verified).state).toBe("clear");
    // The two states never share a basis.
    expect(checkStraightMove(m, request, verified).basis).not.toEqual(a.basis);
  });
});

it("geometryKey does not depend on the host's collation", () => {
  const base = bay(400);
  const post = base.elements.post!;
  // Ids that a Danish collation orders differently from code points (E11).
  const m: ModelState = { ...base, elements: { ...base.elements, ...Object.fromEntries(["aa-post", "ab-post", "z-post"].map(id => [id, { ...post, id } as BimElement])) } };
  const plain = checkStraightMove(m, request, NATIVE_ONLY);
  const original = String.prototype.localeCompare;
  try {
    // Stand in for a Danish-locale host, where "aa" sorts after "z".
    String.prototype.localeCompare = function (this: string, that: string) { return original.call(this, that, "da"); };
    expect(checkStraightMove(m, request, NATIVE_ONLY).basis).toEqual(plain.basis);
  } finally {
    String.prototype.localeCompare = original;
  }
});

it("the receipt names a render mesh and site context massing it does not sweep", () => {
  const base = bay(400);
  const jaw = base.elements.jaw as Extract<BimElement, { kind: "part_type" }>;
  const withAsset: ModelState = { ...base, elements: { ...base.elements,
    jaw: { ...jaw, definition: { ...jaw.definition, visualAsset: { uri: "/assets/jaw.glb" } } } as BimElement,
    site: rec("site", "site", { basePoint: { x: 0, y: 0 }, visualContext: { surroundingMassing: [{ id: "block" }] } }),
  } };
  const plain = checkStraightMove(base, request, NATIVE_ONLY);
  const a = checkStraightMove(withAsset, request, NATIVE_ONLY);
  // The answer is unchanged; only the receipt says what was skipped.
  expect(a.state).toBe(plain.state);
  expect(a.contacts).toEqual(plain.contacts);
  expect(a.coverage.find(c => c.id === "carriage")?.reason).toBe("placed-boxes; render-asset-not-swept");
  expect(a.coverage).toContainEqual({ id: "site/context-massing", grade: "reference", reason: "site-context-massing-not-swept" });
  // Receipt notes only: neither is geometry, so the travel basis is unchanged.
  expect(a.basis.geometryKey).toBe(plain.basis.geometryKey);
});

it("applies the obstacle mount once when checking slide clearance", () => {
  const post = part("post", "obstruction", 1000, 200, 150);
  if (post.kind !== "part") throw new Error("Expected post");
  const elements = [
    level("floor", 0), partType("jaw", box([0,0,0], [100,100,100])),
    part("carriage", "jaw", 0, 0, 150),
    partType("obstruction", box([0,200,0], [100,100,100])),
    { ...post, mount: "turned_over" as const },
  ];
  const m = { ...bay(0), elements: Object.fromEntries(elements.map(e => [e.id, e])) };
  expect(checkStraightMove(m, request, NATIVE_ONLY).contacts).toEqual([{ obstacleId: "post", enterMm: 900, exitMm: 1100 }]);
});

it.each([-300, 300])("keeps both legs of a notched obstruction in slide checks at y=%i", y => {
  const elements = [
    level("floor", 0), partType("jaw", box([0,0,0], [100,100,100])),
    part("carriage", "jaw", 0, y, 150),
    partType("angle", { kind: "extrusion", z: 0, height: 300,
      profile: [[0,-500],[600,-500],[600,-100],[100,-100],[100,500],[0,500]] }),
    part("post", "angle", 1000, 0, 0),
  ];
  const m = { ...bay(0), elements: Object.fromEntries(elements.map(e => [e.id, e])) };
  const answer = checkStraightMove(m, request, NATIVE_ONLY);
  expect(answer.state).toBe("not-proven");
  expect(answer.prefix.distanceMm).toBeCloseTo(950);
});
