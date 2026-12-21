// SPDX-License-Identifier: Apache-2.0

import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { asElementId, asRevision, canonicalJson, DEFAULT_SETTINGS, SITE_ID, type ModelState, type Opening, type Space, type Wall } from "@permitzip/bim-kernel";
import { compileModelToEpJson, validateEpJsonDocument } from "../src";

beforeAll(() => {
  installFirstPartyAddOns();
});

describe("@permitzip/bim-pack-thermal epJSON 26.1 compiler (#306)", () => {
  it("keeps the default location warning until annual weather supplies coordinates", () => {
    const model = { modelId: "weather-test", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const datesOnly = compileModelToEpJson(model, { annual: {} });
    expect(datesOnly.epJson["Site:Location"]).toMatchObject({ "Default Site": { latitude: 39.7392, longitude: -104.9903 } });
    expect(datesOnly.warnings.join(" ")).toContain("39.7392, -104.9903");

    const epwText = [
      "LOCATION,Test City,AA,USA,Test,000000,42,-72,-5,50",
      "DESIGN CONDITIONS,0", "TYPICAL/EXTREME PERIODS,0", "GROUND TEMPERATURES,0",
      "HOLIDAYS/DAYLIGHT SAVINGS,No,0,0,0", "COMMENTS 1,Test", "COMMENTS 2,Test",
      "DATA PERIODS,1,1,Data,Sunday,1/1,12/31", "2024,1,1,1,60",
    ].join("\n");
    const imported = compileModelToEpJson(model, { annual: { epwText } });
    expect(imported.epJson["Site:Location"]).toMatchObject({ "Test City, AA": { latitude: 42, longitude: -72 } });
    expect(imported.warnings.join(" ")).not.toMatch(/39\.7392|-104\.9903|starter|synthesi/i);
  });

  it("keeps the default location warning in its place, after the non-convex notice", () => {
    const model = createShowcaseDemoModel("showcase-warning-order");
    const elements = { ...model.elements };
    delete elements[asElementId(SITE_ID)];
    const { warnings } = compileModelToEpJson({ ...model, elements });
    // Hashed design-day receipts include these warnings in order.
    expect(warnings[0]).toContain("Loads are incomplete");
    const nonConvex = warnings.findIndex((warning) => warning.includes("Non-convex space(s)"));
    expect(nonConvex).toBeGreaterThan(0);
    expect(warnings[nonConvex + 1]).toContain("39.7392, -104.9903");
  });

  it("compiles Showcase deterministically (byte-for-byte identical) and passes structural epJSON validation", () => {
    const model = createShowcaseDemoModel("showcase-epjson");
    const a = compileModelToEpJson(model);
    const b = compileModelToEpJson(model);

    expect(canonicalJson(a.epJson)).toBe(canonicalJson(b.epJson));
    expect(a.digest).toBe(b.digest);

    expect(a.counts.zones).toBeGreaterThanOrEqual(7);
    expect(a.counts.surfaces).toBeGreaterThanOrEqual(40);
    expect(a.counts.fenestrations).toBeGreaterThanOrEqual(10);
    expect(a.counts.designDays).toBe(3);

    const validation = validateEpJsonDocument(a.epJson);
    expect(validation.errors).toEqual([]);
    expect(validation.ok).toBe(true);

    // Must preserve both RTU dry-bulb & DOAS peak-enthalpy design days + site barometric pressure
    const dds = Object.keys((a.epJson as Record<string, Record<string, unknown>>)["SizingPeriod:DesignDay"] ?? {});
    expect(dds.length).toBe(3);
  });
});

describe("interzone area matching", () => {
  it.each<{
    west: number; east: number; matches: boolean; door?: boolean;
    gap?: number; shift?: number; stacked?: boolean; overlap?: number;
  }>([
    { west: 3000, east: 3000, matches: true },
    { west: 3000, east: 3060, matches: true },
    { west: 3000, east: 3800, matches: false },
    { west: 2200, east: 2244, matches: true },
    { west: 2244, east: 2200, matches: true },
    { west: 2200, east: 2245, matches: false },
    // Deducting a 2.1 m² door leaves 4.2 and 4.284 m², exactly 2% apart.
    { west: 2100, east: 2128, matches: true, door: true },
    { west: 2128, east: 2100, matches: true, door: true },
    { west: 2100, east: 2129, matches: false, door: true },
    { west: 2128.1, east: 2100, matches: false, door: true },
    // A wall or slab separates opposing faces along their normals. An
    // additional offset along the face is a different, partial boundary.
    { west: 3000, east: 3000, matches: true, gap: 200 },
    { west: 3000, east: 3000, matches: false, shift: 300, overlap: 8.1 },
    { west: 3000, east: 3000, matches: false, gap: 200, shift: 800, overlap: 6.6 },
    { west: 3000, east: 3000, matches: true, gap: 250, stacked: true },
    { west: 3000, east: 3000, matches: false, gap: 250, stacked: true, shift: 300, overlap: 10.8 },
  ])("checks reciprocal boundaries %# %j", ({ west, east, matches, door, gap = 0, shift = 0, stacked, overlap }) => {
    const levelId = asElementId("level");
    const core = { version: 1, authoredRev: {} };
    const upperId = asElementId("upper");
    const room = (name: string, x: number, length: number, y = 0, level = levelId): Space => ({
      ...core, id: asElementId(name), levelId: level, kind: "space", name, number: name,
      origin: { kind: "drawn" }, ceilingHeightMm: 3000,
      bounds: { kind: "outline", outline: [
        { x, y }, { x: x + 4000, y }, { x: x + 4000, y: y + length }, { x, y: y + length },
      ] },
    });
    const start = { x: 4000 + gap / 2, y: 0 };
    const end = { x: start.x, y: Math.max(west, east + shift) };
    const wall: Wall = {
      ...core, id: asElementId("wall"), kind: "wall", wallType: "Interior", height: 3000, thickness: gap || 150, start, end,
      partition: { level: "First", zone: "Z1", discipline: "architecture" },
      placement: { kind: "line", levelId, start, end, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" },
    };
    const opening: Opening = {
      ...core, id: asElementId("opening"), kind: "opening", openingType: "door", mark: "D1", hostId: wall.id,
      offset: 1000, width: 1000, height: 2100, position: { x: 4000, y: 1000 },
    };
    const compiled = compileModelToEpJson({
      modelId: "pair-test", revision: 0 as ModelState["revision"], settings: DEFAULT_SETTINGS, connections: [],
      elements: {
        level: { ...core, id: levelId, kind: "level", name: "First", elevationMm: 0, buildingStory: true },
        ...(stacked ? { upper: { ...core, id: upperId, kind: "level" as const, name: "Second", elevationMm: 3000 + gap, buildingStory: true } } : {}),
        west: room("west", 0, west),
        east: stacked ? room("east", 0, east, shift, upperId) : room("east", 4000 + gap, east, shift),
        ...(door || (!stacked && gap) ? { wall } : {}),
        ...(door ? { opening } : {}),
      },
    });
    const faces = compiled.epJson["BuildingSurface:Detailed"] as Record<string, Record<string, unknown>>;
    const openings = compiled.epJson["FenestrationSurface:Detailed"] as Record<string, Record<string, unknown>> | undefined;
    if (door && matches) {
      expect(Object.keys(openings ?? {})).toHaveLength(2);
      for (const [name, entry] of Object.entries(openings ?? {})) {
        expect(openings?.[String(entry.outside_boundary_condition_object)]?.outside_boundary_condition_object).toBe(name);
      }
    }
    const paired = Object.entries(faces).filter(([, f]) => f.outside_boundary_condition === "Surface");
    if (!matches) {
      expect(paired).toHaveLength(0);
      expect(compiled.warnings.filter(w => /interzone (areas|faces)/i.test(w))).toHaveLength(1);
      if (overlap !== undefined) expect(compiled.warnings[0]).toContain(`overlap by only ${overlap} m²`);
      else expect(compiled.warnings[0]).toMatch(/interzone areas/i);
      expect(compiled.warnings[0]).toMatch(/incomplete.*adiabatic.*overlap.*doors and windows.*split.*before sizing/i);
      expect(Object.keys(openings ?? {})).toHaveLength(0);
      expect(Object.values(faces).filter(f => f.outside_boundary_condition === "Adiabatic")).toHaveLength(2);
    } else {
      expect(compiled.warnings.join(" ")).not.toMatch(/interzone (areas|faces)/i);
      expect(paired).toHaveLength(2);
      for (const [name, face] of paired) {
        expect(faces[String(face.outside_boundary_condition_object)]?.outside_boundary_condition_object).toBe(name);
      }
    }
  });
});
