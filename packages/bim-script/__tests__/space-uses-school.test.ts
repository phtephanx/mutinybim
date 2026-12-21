/**
 * @jest-environment node
 *
 * `building.spaceUses` lists the school uses with their ventilation rates and
 * the clause to cite, a script types against those fields, and a room drawn
 * with an exhausted use keeps exhaust apart from its outdoor air.
 */
import ts from "typescript";
import { DEFAULT_SETTINGS, executeCommand, pinnedUse, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { building, defineScript, kitDeclarations, runScript, sliceModel, units, type SpaceUseSummary } from "../src";

const ALL_FEATURES: readonly string[] = Object.values(PROTOCOL_FEATURES);

function applyAll(model: ModelState, commands: readonly Command[]): ModelState {
  let state = model;
  withUpgradePolicy(
    (f) => ALL_FEATURES.includes(f),
    () => {
      for (const command of commands) {
        const res = executeCommand(state, command);
        if (!res.ok) throw new Error(`${command.type}: ${res.error.message}`);
        state = { ...res.model, revision: (state.revision + 1) as Revision };
      }
    },
  );
  return state;
}

function typeCheckAgainstKit(code: string): string[] {
  const files = new Map<string, string>([["/kit/bim-script.d.ts", kitDeclarations()], ["/script.ts", code]]);
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ["lib.es2022.d.ts"], types: [], skipLibCheck: true };
  const host = ts.createCompilerHost(options);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version) => (files.has(name) ? ts.createSourceFile(name, files.get(name) ?? "", version) : read(name, version));
  host.fileExists = ((exists) => (name: string) => files.has(name) || exists(name))(host.fileExists.bind(host));
  host.readFile = ((readFile) => (name: string) => files.get(name) ?? readFile(name))(host.readFile.bind(host));
  return ts.getPreEmitDiagnostics(ts.createProgram([...files.keys()], options, host)).map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
}

describe("school space uses through @permitzip/bim-script", () => {
  beforeAll(() => {
    installFirstPartyAddOns();
  });

  const base = applyAll({ modelId: "school-uses", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }, [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
  ]);

  async function runWith(features: readonly string[]) {
    let uses: readonly SpaceUseSummary[] = [];
    const script = defineScript({
      kind: "layout",
      reads: { levels: true, kinds: ["space"] },
      parameters: {},
      run(ctx) {
        uses = building.spaceUses(ctx);
        building.space(ctx, { id: "sp-art", level: "L1", number: "105", name: "Art", use: "art_classroom", outline: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(40), y: units.ft(0) }, { x: units.ft(40), y: units.ft(25) }, { x: units.ft(0), y: units.ft(25) }] });
      },
    });
    const out = await runScript(script, { slice: sliceModel(base, script.manifest.reads, [], features), values: {}, scriptHash: "sha256:school-uses" });
    if (out.kind !== "edits") throw new Error(`Expected edits, got ${out.kind}`);
    return { uses, model: applyAll(base, out.batches.flatMap((b) => b.commands)) };
  }

  it("lists each school use with its people, outdoor air, exhaust, recirculation limit and citation", async () => {
    const { uses } = await runWith(ALL_FEATURES);
    const byId = new Map(uses.map((u) => [u.id, u]));
    expect(byId.get("classroom_5_8")).toMatchObject({ name: "Classrooms (ages 5 to 8)", category: "Education", occupantsPer1000Ft2: 25, outdoorAirCfmPerPerson: 10, outdoorAirCfmPerFt2: 0.12, ventilationCite: "IMC 2021 Table 403.3.1.1 (Education: Classrooms (ages 5-8)) (not verified)" });
    expect(byId.get("classroom_5_8")?.exhaustCfmPerFt2).toBeUndefined();
    expect(byId.get("classroom_5_8")?.recirculation).toBeUndefined();
    expect(byId.get("art_classroom")).toMatchObject({
      occupantsPer1000Ft2: 20, outdoorAirCfmPerPerson: 10, outdoorAirCfmPerFt2: 0.18, exhaustCfmPerFt2: 0.7,
      recirculation: { maxSupplyFraction: 0.1, cite: "IMC 2021 Table 403.3.1.1 note g; 403.2.1 item 4 (not verified)" },
    });
    expect(byId.get("gym_play_area")).toMatchObject({ category: "Sports and amusement", occupantsPer1000Ft2: 7, outdoorAirCfmPerPerson: 20, outdoorAirCfmPerFt2: 0.18 });
    // A room with exhaust only: no people and no outdoor air rate to report.
    expect(byId.get("locker_dressing_room")).toMatchObject({ exhaustCfmPerFt2: 0.25, recirculation: { maxSupplyFraction: 0.1 } });
    expect(byId.get("locker_dressing_room")?.outdoorAirCfmPerPerson).toBeUndefined();
    // Uses that were there before read the same, with their rates added.
    expect(byId.get("office_space")).toMatchObject({ occupantsPer1000Ft2: 5, outdoorAirCfmPerPerson: 5, outdoorAirCfmPerFt2: 0.06 });
    expect(uses.filter((u) => u.category === "Education").length).toBeGreaterThanOrEqual(15);
  });

  it("pins exhaust beside outdoor air, never added into it", async () => {
    const { model } = await runWith(ALL_FEATURES);
    const art = model.elements["sp-art"];
    const use = art?.kind === "space" ? pinnedUse(art) : null;
    if (!use) throw new Error("Expected the art room with a pinned use");
    expect(use.useId).toBe("art_classroom");
    expect((use.rates ?? []).filter((r) => r.key === "cfm").map((r) => r.per).sort()).toEqual(["area", "occupant"]);
    expect(use.parameterRates).toMatchObject([{ key: "exhaust_cfm", per: "area" }]);
  });

  it("still pins the use on a server that cannot store per-parameter rates", async () => {
    const { model } = await runWith(ALL_FEATURES.filter((f) => f !== PROTOCOL_FEATURES.spacesParameterRates));
    const art = model.elements["sp-art"];
    const use = art?.kind === "space" ? pinnedUse(art) : null;
    if (!use) throw new Error("Expected the art room with a pinned use");
    expect(use.useId).toBe("art_classroom");
    expect(use.parameterRates).toBeUndefined();
    expect((use.rates ?? []).filter((r) => r.key === "cfm")).toHaveLength(2);
  });

  it("types a script against the new fields", () => {
    const code = `import { building, defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) {
  for (const u of building.spaceUses(ctx)) {
    const rp: number | undefined = u.outdoorAirCfmPerPerson;
    const ra: number | undefined = u.outdoorAirCfmPerFt2;
    const ex: number | undefined = u.exhaustCfmPerFt2;
    const limit: number | undefined = u.recirculation?.maxSupplyFraction;
    const cite: string | undefined = u.ventilationCite;
    ctx.report(u.id, { rp, ra, ex, limit, cite, why: u.recirculation?.why, note: u.note });
  }
} });`;
    expect(typeCheckAgainstKit(code)).toEqual([]);
  });
});
