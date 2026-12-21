/**
 * @jest-environment node
 *
 * Bug 76: the Radiance daylight scene puts each window's glass at the
 * kernel's one sill (`openingSillMm`: the window's own `opening.sill_mm`, else
 * its type's, else 900 mm), the sill its hole in the wall and the 3D view use.
 * A value under another key (`architecture.sill_height`) is no sill.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  DEFAULT_SETTINGS,
  OPENING_SILL_KEY,
  executeCommand,
  hostVoidsOf,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type Revision,
} from "@permitzip/bim-kernel";
import { exportRadianceScene } from "@permitzip/bim-pack-electrical";

installFirstPartyAddOns();

function runCmds(commands: readonly Command[]): ModelState {
  return withUpgradePolicy(
    () => true,
    () => {
      let m: ModelState = { modelId: "radiance-sill", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
      for (const cmd of commands) {
        const res = executeCommand(m, cmd);
        if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.code} — ${res.error.message}`);
        m = res.model;
      }
      return m;
    },
  );
}

const window = (elementId: string, s: number, extra: object): Command =>
  ({
    type: "create_hosted", elementId, kind: "opening", openingType: "window", hostId: "w",
    s, side: 1, mark: elementId, size: { widthMm: 900, heightMm: 1000 }, ...extra,
  }) as Command;

/** The heights (m) of the corners of one named Radiance polygon. */
function polygonZ(rad: string, name: string): number[] {
  const at = rad.indexOf(` polygon ${name}\n`);
  if (at < 0) throw new Error(`no polygon ${name}`);
  const lines = rad.slice(at).split("\n");
  const count = Number(lines[3]) / 3;
  return lines.slice(4, 4 + count).map((l) => Number(l.trim().split(/\s+/)[2]));
}

describe("Radiance glass sits at the kernel's one sill (bug 76)", () => {
  it("puts typed, own-sill and legacy-key windows where their holes are", () => {
    const m = runCmds([
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      { type: "add_architecture", levelId: "L1", rooms: [], openings: [], casework: [], walls: [{ wallId: "w", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 }, thicknessMm: 200, heightMm: 3000 }] },
      { type: "create_element_type", typeId: "high-sill", forKinds: ["opening"], name: "High sill", values: { [OPENING_SILL_KEY]: 1500 } } as Command,
      window("typed", 1000, { typeId: "high-sill" }),
      window("own", 3000, { values: { [OPENING_SILL_KEY]: 1600 } }),
      window("legacy", 5000, { values: { "architecture.sill_height": 1800 } }),
    ]);
    const { geometryRad } = exportRadianceScene(m);
    for (const id of ["typed", "own", "legacy"]) {
      const ys = hostVoidsOf(m.elements, "w").find((v) => v.elementId === id)!.profile.map((p) => p.y);
      const bottom = Math.min(...ys) / 1000;
      const top = Math.max(...ys) / 1000;
      const zs = polygonZ(geometryRad, `glass_${id}`);
      expect(Math.min(...zs)).toBeCloseTo(bottom, 6);
      expect(Math.max(...zs)).toBeCloseTo(top, 6);
    }
    expect(polygonZ(geometryRad, "glass_typed")).toContain(1.5);
    expect(polygonZ(geometryRad, "glass_legacy")).toContain(0.9);
  });
});
