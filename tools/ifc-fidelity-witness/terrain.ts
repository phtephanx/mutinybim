/** Capture a synthetic two-level LandXML import for verify_terrain.py.
 * node --import tsx tools/ifc-fidelity-witness/terrain.ts <new-directory>
 * python tools/ifc-fidelity-witness/verify_terrain.py <same-directory>
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { exportIfc } from "@permitzip/bim-ifc";
import { IMPORT_LANDXML_SURFACES } from "@permitzip/bim-pack-civil";
import { asRevision, DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";

const surface = (name: string, z: readonly number[]) => {
  const points = [[210, 105], [210, 115], [218, 115], [218, 105], [214, 110]];
  const rows = points.map(([n, e], i) => `<P id="${i + 1}">${n} ${e} ${z[i]}</P>`);
  return `<Surface name="${name}"><Definition surfType="TIN"><Pnts>${rows.join("")}</Pnts>` +
    "<Faces><F>1 2 5</F><F>2 3 5</F><F>3 4 5</F><F>4 1 5</F></Faces></Definition></Surface>";
};

async function run() {
  const dest = process.argv[2];
  if (!dest || process.argv.length !== 3) throw new Error("Provide a new output directory");
  await mkdir(dest);
  installFirstPartyAddOns();
  const landXml = '<LandXML version="1.2"><Units><Metric linearUnit="meter"/></Units><Surfaces>' +
    surface("Existing Grade", [17, 18, 19, 17, 17.25]) +
    surface("Proposed Pad", [18, 18.5, 18.25, 18, 19.5]) + "</Surfaces></LandXML>";
  await writeFile(path.join(dest, "survey.xml"), landXml, { flag: "wx" });
  for (const levelId of ["L1", "L2"]) {
    let model: ModelState = { modelId: "survey", revision: asRevision(0), settings: DEFAULT_SETTINGS, elements: {}, connections: [] };
    const commands = [
      { type: "create_level", levelId: "L1", name: "Lower", elevationMm: 0 },
      { type: "create_level", levelId: "L2", name: "Upper", elevationMm: 4250 },
      { type: IMPORT_LANDXML_SURFACES, landXml, levelId },
    ];
    for (const command of commands) {
      const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
      if (!result.ok) throw new Error(result.error.message);
      model = result.model;
    }
    const out = exportIfc({ model, project: { id: "survey", name: "Synthetic terrain" }, timeStamp: "2026-12-14T00:00:00" });
    await writeFile(path.join(dest, levelId + ".ifc"), out.bytes, { flag: "wx" });
    console.log(levelId, out.report.warnings);
  }
}

void run().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
