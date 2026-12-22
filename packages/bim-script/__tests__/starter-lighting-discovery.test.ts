/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { building, defineScript, equipment, parts, runScript, searchReference, sliceModel, units } from "../src";

installFirstPartyAddOns();

it.each(["place wall switches", "lighting control", "switches"])("finds native starter types for %s", (query) => {
  expect(searchReference(query, 3).map((hit) => hit.name)).toContain("parts.starterTypes");
});

it("finds a wall switch by host, role or words and places its native symbol on the wall", async () => {
  const script = defineScript({
    kind: "layout",
    reads: {},
    parameters: {},
    run(ctx) {
      const ids = (query: string) => parts.starterTypes(ctx, query).map((entry) => entry.id);
      const single = "builtin:switch-single-pole@1";
      for (const query of ["switches", "wall switch", "lighting control", "switch single pole"]) {
        const matches = ids(query);
        expect(matches).toContain(single);
        expect(matches.some((id) => id.includes("switchboard"))).toBe(false);
      }
      expect(ids("switch")).toContain("builtin:switchboard-800-480@3");
      expect(ids(single)).toEqual([single]);
      expect(ids("ceiling sensors")).toContain("builtin:occupancy-sensor-ceiling@1");
      expect(ids("builtin:switch-single-pole@99")).toEqual([]);
      expect(ids("???")).toEqual([]);
      const level = building.level(ctx, { name: "L1", elevation: units.mm(0) });
      const wall = building.wall(ctx, { level, from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(10), y: units.ft(0) }, thickness: units.in(6), height: units.ft(9) });
      const sw = parts.starterTypes(ctx, "wall switches").find((entry) => entry.id === single);
      if (!sw) throw new Error("No single-pole wall switch");
      const placed = equipment.place(ctx, { level, type: sw.id, onWall: { wall, along: units.ft(3), side: 1 }, height: units.in(48), mark: "S-1" });
      expect(placed.command.host).toMatchObject({ kind: "wall_face", elementId: wall });
      expect(placed.command.partType?.symbol).toContainEqual(expect.objectContaining({ kind: "text", text: "S" }));
    },
  });
  const slice = sliceModel({ modelId: "switch-discovery", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }, {}, [], SERVER_FEATURES);
  await runScript(script, { slice, values: {}, scriptHash: "switch-discovery" });
});
