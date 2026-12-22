// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Tests for live Sheet M-301 HVAC Loads and Psychrometric Coil block tables (#307).
 */
import {
  asElementId,
  asRevision,
  DEFAULT_SETTINGS,
  executeCommand,
  withUpgradePolicy,
  type ModelState,
  type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { pinSpaceUse } from "@permitzip/bim-calc";
import { BUILTIN_SPACE_USES, SPACE_USE_LIBRARY_ID, SPACE_USE_RATE_TARGETS } from "@permitzip/bim-library";
import { setAirflowBasis } from "@permitzip/bim-pack-thermal";
import {
  HVAC_LOADS_TABLE_KIND,
  PSYCHROMETRIC_COIL_TABLE_KIND,
  renderHvacLoadsTable,
  renderPsychrometricCoilTable,
  THERMAL_BLOCK_TABLES,
} from "../src/blocks/thermal-loads-table";

function makeModelWithLoads(): ModelState {
  let model: ModelState = { modelId: "m-sheet-307", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const apply = (cmd: Parameters<typeof executeCommand>[1]) => {
    const res = withUpgradePolicy(() => true, () => executeCommand(model, cmd));
    if (!res.ok) throw new Error(res.error.message);
    model = res.model;
  };
  apply({ type: "create_level", levelId: asElementId("L1"), name: "Level 1", elevationMm: 0 });
  apply({
    type: "set_site_location",
    location: { latitudeDeg: 37.5407, longitudeDeg: -77.436, elevationMm: 49987.2, timeZoneOffsetHours: -5, label: "Richmond, VA" },
    climate: { climateZone: "4A", stationId: "KRIC" },
    designConditions: [
      { id: "summer-db", label: "Summer 0.4% RTU DB", season: "summer", basis: "cooling_dry_bulb", dryBulbC: 35, wetBulbC: 24.4, month: 7, day: 21 },
      { id: "summer-doas", label: "Summer 0.4% DOAS Enthalpy", season: "summer", basis: "peak_enthalpy", dryBulbC: 32.2, enthalpyKJPerKg: 92, month: 7, day: 21 },
      { id: "winter-db", label: "Winter 99.6% Heating", season: "winter", basis: "heating_dry_bulb", dryBulbC: -10, month: 1, day: 21 },
    ],
  });
  apply({
    type: "create_space",
    spaces: [
      {
        spaceId: asElementId("sp-104"),
        levelId: asElementId("L1"),
        number: "104",
        name: "DESIGN STUDIO",
        ceilingHeightMm: 3353,
        outline: [
          { x: 0, y: 0 },
          { x: 8000, y: 0 },
          { x: 8000, y: 4000 },
          { x: 4000, y: 4000 },
          { x: 4000, y: 8000 },
          { x: 0, y: 8000 },
        ],
      },
    ],
  });
  apply({
    type: "create_load",
    loads: [
      {
        id: asElementId("lp-104"),
        anchor: { kind: "space", id: asElementId("sp-104") },
        basis: "calc",
        source: { kind: "calc", ref: "thermal:test:1" },
        values: {
          cfm: 640,
          custom: [
            { name: "hvac.cooling_sensible", value: 4220, unit: "W", add: "sum" },
            { name: "hvac.cooling_latent", value: 1172, unit: "W", add: "sum" },
            { name: "hvac.cooling_total", value: 5392, unit: "W", add: "sum" },
            { name: "hvac.heating_total", value: 4513, unit: "W", add: "sum" },
            { name: "hvac.supply_airflow", value: 0.302, unit: "m3/s", add: "sum" },
          ],
        },
      },
    ],
  });
  return model;
}

describe("Sheet M-301 HVAC Loads & Psychrometric Coil block tables (#307)", () => {
  it("exports both block table definitions with canonical kinds", () => {
    expect(THERMAL_BLOCK_TABLES.map((t) => t.kind)).toEqual([HVAC_LOADS_TABLE_KIND, PSYCHROMETRIC_COIL_TABLE_KIND]);
  });

  it("renders HVAC loads schedule with total tons, ft2/ton, site metadata, and non-convex alert", () => {
    const model = makeModelWithLoads();
    const block = renderHvacLoadsTable(model, { kind: "model" });
    expect(block.text).toContain("DESIGN STUDIO");
    expect(block.text).toContain("SUM OF ROOM PEAKS");
    expect(block.text).toContain("Richmond, VA");
    expect(block.text).toContain("Non-convex");
    expect(block.dependsOn).toContain("sp-104");
  });

  it("adds a load typed without a total to a room that has one", () => {
    const model = makeModelWithLoads();
    const added = withUpgradePolicy(() => true, () => executeCommand(model, {
      type: "create_load",
      loads: [{ id: asElementId("lp-av"), anchor: { kind: "space", id: asElementId("sp-104") }, basis: "lump", values: { custom: [{ name: "hvac.cooling_sensible", value: 1000, unit: "W", add: "sum" }] } }],
    }));
    if (!added.ok) throw new Error(added.error.message);
    // 5,392 W saved + 1,000 W typed = 6,392 W = 21,810 Btu/h.
    expect(renderHvacLoadsTable(added.model, { kind: "model" }).text).toContain("21,810 Btu/h");
  });

  it("renders Psychrometric & Coil schedule comparing RTU DB vs DOAS Peak Enthalpy at site pressure", () => {
    const model = makeModelWithLoads();
    const block = renderPsychrometricCoilTable(model, { kind: "model" });
    expect(block.text).toContain("Summer 0.4% RTU DB");
    expect(block.text).toContain("Summer 0.4% DOAS Enthalpy");
    expect(block.text).toContain("Winter 99.6% Heating");
    expect(block.text).toContain("Richmond, VA");
  });

  describe("a saved airflow that could count the outdoor air's load", () => {
    /** The studio on one unit, its load saved by the design-day calculation. `current` also saves how the airflow was sized. */
    const saved = (current: boolean): ModelState => {
      let model = makeModelWithLoads();
      const run = (command: Parameters<typeof executeCommand>[1]) => {
        const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
        if (!result.ok) throw new Error(result.error.message);
        model = result.model;
      };
      const old = model.elements[asElementId("lp-104")];
      if (old?.kind !== "load_point") throw new Error("lp-104");
      const values = current ? setAirflowBasis(old.values, { roomCoolingSensibleW: 3900, roomHeatingW: 3000, coolingSupplyDeltaTC: 75 / 9, heatingSupplyDeltaTC: 170 / 9 }) : old.values;
      run({ type: "edit_load_point", loadId: old.id, values, source: { kind: "calc", ref: "thermal:ashrae_design_day_reference:abc" } });
      const partType: PartTypeDefinition = {
        familyName: "Rooftop unit", typeName: "900 cfm", category: "mechanical_equipment",
        typeParams: [
          { name: "supply_cfm", label: "Supply airflow", kind: "number", unit: "cfm" },
          { name: "outdoor_cfm", label: "Outdoor airflow", kind: "number", unit: "cfm" },
          { name: "cooling_tons", label: "Rated tons", kind: "number" },
        ], typeValues: { supply_cfm: 900, outdoor_cfm: 120, cooling_tons: 5 },
        instanceParams: [], geometry: [{ kind: "box", center: [0, 0, 500], size: [1000, 1000, 1000] }], connectors: [], symbol: [{ kind: "rect", center: [0, 0], size: [1000, 1000] }], tagFields: [], source: { kind: "builtin", libraryVersion: "test" },
      };
      run({ type: "place_part", partId: asElementId("rtu"), typeId: asElementId("test:rtu@1"), levelId: asElementId("L1"), position: { x: 20_000, y: 0 }, mark: "RTU-9", partType });
      run({ type: "create_zone", zoneId: asElementId("z-104"), name: "Studio", purpose: "thermal", spaceIds: [asElementId("sp-104")], servedBy: asElementId("rtu") });
      // An office, so the 62.1 check has an outdoor air rate and runs.
      const office = BUILTIN_SPACE_USES.find((u) => u.id === "office_space");
      const use = office ? pinSpaceUse(SPACE_USE_LIBRARY_ID, office, SPACE_USE_RATE_TARGETS) : "office_space";
      const studio = model.elements["sp-104"];
      if (typeof use === "string" || studio?.kind !== "space") throw new Error("no office use");
      return { ...model, elements: { ...model.elements, "sp-104": { ...studio, use } } };
    };

    it("prints with a mark and the reason, not as a current airflow", () => {
      const block = renderHvacLoadsTable(saved(false), { kind: "model" });
      expect(block.text).toContain("| 640 * |");
      expect(block.text).toContain("CAN'T CHECK: * 1 of 1 room airflow is out of date");
      expect(block.unresolved).toEqual(["hvac_loads.supply_airflow"]);
      expect(block.text).not.toContain("Assumes supply air");
    });

    it("does not substitute a stale airflow or assume an unmodeled coil path", () => {
      const stale = renderPsychrometricCoilTable(saved(false), { kind: "model" });
      expect(stale.text).not.toContain("640");
      expect(stale.text).not.toMatch(/Vps =|DOAS alternate|PASS:|FAIL:/);
      expect(stale.text).toContain("CAN'T CHECK: the coil load or intake. 1 of 1 room airflow is out of date");
      expect(stale.unresolved).toContain("hvac_loads.supply_airflow");
      expect(stale.text).not.toContain("Coil Total Load");
      expect(stale.text).toMatch(/^Rooms at one hour \| [\d,]+ \| Btu\/h \| /m);

      const current = renderPsychrometricCoilTable(saved(true), { kind: "model" });
      expect(current.text).toContain("Vps = 640 CFM");
      expect(current.text).toContain("DOAS alternate");
      expect(current.text).toContain("120 CFM OA only • Do not add to coil");
      expect(current.text).not.toMatch(/out of date|PASS:|FAIL:|MEETS|EXCEEDS|Cooling Capacity Check/);
    });

    it("ignores a nonthermal airflow and refuses duplicate design-day records", () => {
      const model = saved(true);
      const load = model.elements["lp-104"];
      if (load?.kind !== "load_point") throw new Error("missing load");
      const id = asElementId("other");
      const other = { ...load, id, source: { kind: "calc" as const, ref: "outside:test" }, values: { cfm: 900 } };
      const mixed = { ...model, elements: { ...model.elements, [id]: other } };
      expect(renderHvacLoadsTable(mixed).text).toContain("| 640 |");
      expect(renderPsychrometricCoilTable(mixed).text).toContain("@ 640 CFM");
      const duplicate = { ...model, elements: { ...model.elements, [id]: { ...load, id } } };
      expect(renderHvacLoadsTable(duplicate).text).toContain("reconcile duplicate room load records");
      const coil = renderPsychrometricCoilTable(duplicate);
      expect(coil.text).toContain("Scenario total | —");
      expect(coil.text).not.toMatch(/PASS:|Vot \/ Scheduled/);
      // A second empty calculated record also blocks writeback. Do not
      // present this room as resolved until the duplicate is reconciled.
      const empty = { ...model, elements: { ...model.elements, [id]: { ...load, id, values: {} } } };
      expect(renderPsychrometricCoilTable(empty).text).toContain("Scenario total | —");
    });

    it("never counts one room twice in the same unit's ventilation scenario", () => {
      const model = saved(true);
      const zone = model.elements["z-104"];
      if (zone?.kind !== "zone") throw new Error("missing zone");
      const overlap = { ...model, elements: { ...model.elements, second: { ...zone, id: asElementId("second") } } };
      const block = renderPsychrometricCoilTable(overlap);
      expect(block.unresolved).toContain("multi_zone_ventilation");
      expect(block.text).toContain("@ 640 CFM");
      expect(block.text).not.toMatch(/Vps =|Vot \/ Scheduled/);
    });

    it("holds a partial or ambiguous system instead of choosing the first unit", () => {
      const model = saved(true);
      const zone = model.elements["z-104"], room = model.elements["sp-104"], unit = model.elements.rtu;
      if (zone?.kind !== "zone" || room?.kind !== "space" || unit?.kind !== "part") throw new Error("missing system");
      const second = asElementId("second"), extra = asElementId("extra");
      const another = { ...zone, id: second, servedBy: extra };
      const ambiguous = { ...model, elements: { ...model.elements, [second]: another, [extra]: { ...unit, id: extra } } };
      const missing = { ...model, elements: { ...model.elements, [second]: { ...zone, id: second, spaceIds: [extra], bounds: { kind: "spaces" as const, spaceIds: [extra] } }, [extra]: { ...room, id: extra } } };
      // The only complete match is still ambiguous if another unit also serves this studio.
      const overlap = { ...model, elements: {
        ...ambiguous.elements, [second]: { ...another, spaceIds: [room.id, asElementId("suite")], bounds: { kind: "spaces" as const, spaceIds: [room.id, asElementId("suite")] } },
        suite: { ...room, id: asElementId("suite") },
      } };
      for (const m of [ambiguous, missing, overlap]) {
        const block = renderPsychrometricCoilTable(m);
        expect(block.unresolved).toContain("hvac_loads.supply_airflow");
        expect(block.text).toContain("all rooms served by one unit");
        expect(block.text).not.toMatch(/Mixed Air|Vot \/ Scheduled|PASS:/);
      }
    });

    it("prints the supply air a current airflow assumes, in the model's units", () => {
      const model = saved(true);
      const printed = renderHvacLoadsTable(model, { kind: "model" });
      expect(printed.text).toContain("Assumes supply air 15 °F below the room in cooling and 34 °F above it in heating");
      expect(printed.text).not.toContain("out of date");
      expect(printed.unresolved).toEqual([]);
      const metric = renderHvacLoadsTable({ ...model, settings: { ...model.settings, unitSystem: "metric" } }, { kind: "model" });
      expect(metric.text).toMatch(/Assumes supply air 8\.3 \S+ below the room in cooling and 18\.9 \S+ above it/);
      expect(metric.text).not.toContain("°F");
    });
  });
});
