/**
 * Synthetic sources only. Run from the repository root with a new output directory.
 *   node --import tsx tools/ifc-fidelity-witness/services.ts service-proof
 *   python tools/ifc-fidelity-witness/verify_services.py service-proof
 *   python tools/ifc-fidelity-witness/mutate_services.py service-proof
 *
 * IfcOpenShell reads the emitted files. The size oracle is the installed product
 * table, so this detects export disagreement, not mistakes in the table itself.
 * Only listed sizes are exercised. The synthetic exports never touch a saved project.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson, pipeDims } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { exportIfc } from "@permitzip/bim-ifc";
import { runExample } from "@permitzip/bim-mcp/examples";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const names = ["plumbing-riser", "commercial-kitchen-dwv-grease", "domestic-water-recirc-pressure-loss", "fuel-gas-hybrid-pressure"];

async function capture() {
  const dest = process.argv[2];
  if (!dest || process.argv.length !== 3) throw new Error("Usage: node --import tsx tools/ifc-fidelity-witness/services.ts <new-output-folder>");
  await mkdir(dest);
  installFirstPartyAddOns();
  for (const name of names) {
    const script = await readFile(path.join(repoRoot, "packages/bim-script/examples", name + ".ts"), "utf8");
    const { model } = await runExample(script, { repoRoot, modelId: name });
    const dimensions = Object.fromEntries(Object.values(model.elements).flatMap(el =>
      el.kind === "run_segment" && el.size.shape === "pipe" ? [[el.id, pipeDims(el.size)]] : []));
    const { bytes, report } = exportIfc({ model, project: { id: name, name }, timeStamp: "2026-12-14T00:00:00" });
    const evidence = { elements: model.elements, dimensions, ids: report.globalIds, sha256: createHash("sha256").update(bytes).digest("hex") };
    await writeFile(path.join(dest, name + ".ifc"), bytes, { flag: "wx" });
    await writeFile(path.join(dest, name + ".json"), canonicalJson(evidence) + "\n", { flag: "wx" });
    console.log(name, Object.keys(dimensions).length, "pipes");
  }
}

void capture().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
