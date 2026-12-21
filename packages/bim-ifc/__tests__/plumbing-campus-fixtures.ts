import { planCommit, withUpgradePolicy } from "@permitzip/bim-kernel";
import { exportIfc } from "../src";
import { hostModel, IfcText } from "./i9-fixtures";

/** A foreign campus has repeated storey and system names but separate occurrences. */
export function foreignCampus(worksElevationMm = 7000, plantName = "Ground") {
  const t = IfcText.start();
  function storey(key: string, origin: readonly [number, number, number], name = "Ground") {
    const buildingPlacement = t.place(null, t.axis3(origin));
    const building = t.add("IFCBUILDING", `${t.guid()},$,'${key}',$,$,#${buildingPlacement},$,$,.ELEMENT.,$,$,$`);
    const placement = t.place(buildingPlacement, t.axis3([0, 0, 0]));
    const level = t.add("IFCBUILDINGSTOREY", `${t.guid()},$,'${name}',$,$,#${placement},$,$,.ELEMENT.,0.`);
    t.add("IFCRELAGGREGATES", [t.guid(), "$", "$", "$", "#" + t.project, "(#" + building + ")"].join(","));
    t.add("IFCRELAGGREGATES", [t.guid(), "$", "$", "$", "#" + building, "(#" + level + ")"].join(","));
    t.storeyPlacements.set(key, placement);
    t.storeys.set(key, level);
  }
  storey("Annex", [0, 0, 0]);
  storey("Works", [18000, 0, worksElevationMm]);
  storey("Plant", [42000, 0, 13000], plantName);
  const sweep = () => t.body([t.extrude(t.circle(22.225 / 2), 3000, t.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0]))]);
  const pipe = (building: string, name: string, y: number) => t.product(building, "IFCPIPESEGMENT", name, [100, y, 500], sweep(), ".RIGIDSEGMENT.");
  const a = pipe("Annex", "Annex editable", 0);
  const b = pipe("Works", "Works editable", 0);
  const c = pipe("Plant", "Plant editable", 0);
  const missing = pipe("Works", "Works no material", 1200);
  t.product("Works", "IFCSANITARYTERMINAL", "Works basin", [500, 3000, 900],
    t.body([t.extrude(t.rect(480, 430), 200)]), ".WASHHANDBASIN.", { tag: "WORKS-LAV-1" });
  const accessory = t.product("Works", "IFCPIPEFITTING", "Works unfamiliar item", [0, 2500, 500],
    t.body([t.extrude(t.circle(35), 100)]), ".USERDEFINED.", { objectType: "Synthetic one-off fitting" });
  t.assign(t.system("Domestic Water", "DOMESTICCOLDWATER"), [a]);
  t.assign(t.system("Domestic Water", "DOMESTICCOLDWATER"), [b, missing, accessory]);
  t.assign(t.system("Domestic Water", "DOMESTICCOLDWATER"), [c]);
  const material = t.add("IFCMATERIAL", "'Copper - Type L',$,$");
  t.add("IFCRELASSOCIATESMATERIAL", [t.guid(), "$", "$", "$", "(#" + a + ",#" + b + ",#" + c + ")", "#" + material].join(","));
  return t.text();
}

export function nativeDrain() {
  const model = hostModel();
  const size = { shape: "pipe", nominalMm: 101.6, material: "pvc" } as const;
  const result = withUpgradePolicy(() => true, () => planCommit(model, [], {
    actor: { id: "witness", name: "Synthetic proof author", kind: "human" },
    idempotencyKey: "drain", baseRevision: model.revision,
    command: { type: "route_run", idPrefix: "native-drain", levelId: "L1", domain: "pipe", size,
    elevationMm: 600, system: { id: "native-sanitary", kind: "sanitary" },
    points: [{ x: 0, y: 0 }, { x: 6000, y: 0 }], slopeInPerFt: 0.25, flow: "with_points" },
  }));
  if (!result.ok) throw new Error(result.error.message);
  const original = result.model.elements["native-drain-s1"];
  if (original?.kind !== "run_segment") throw new Error("Missing native drain.");
  const output = exportIfc({ model: result.model, project: { id: "0a9eff1d-a746-40b5-8d0b-a350f6529687", name: "Synthetic own drain" },
    timeStamp: "2026-12-06T00:00:00Z" });
  return { output, original, size };
}
