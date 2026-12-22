// SPDX-License-Identifier: Apache-2.0
import { showcaseTakeoffSchedule } from "./showcase-takeoff";
import { CAMPUS_KEY_PLAN } from "./showcase-campus-labels";
import { pinSpaceUse, pinnedUseForCommand } from "@permitzip/bim-calc";
import { elementValues, OPENING_SILL_KEY, payloadDigest, utf8Bytes, type Command, type ModelState, type Vec2 } from "@permitzip/bim-kernel";
import { spaceUseCatalog, spaceUseRateTargets } from "@permitzip/bim-library";
import { SITE_LAYOUT_CLASS, SITE_LAYOUT_PARAM, UTILITY_MATERIAL, UTILITY_SERVICE } from "@permitzip/bim-pack-civil";
import { ROOF_ORDINARY_USE } from "@permitzip/bim-pack-structural";
import { RACK_XFMR, RACK_RPP, RACK_TAP, RACK_FIBER } from "./showcase-rack-distribution";
import { rackPower } from "./showcase-rack-power";
import { SHOWCASE_EXTERIOR_SCONCE, SHOWCASE_TROFFER_2X4 } from "./showcase-parts";
import {
  DC_ARCH_LOUVER_SCREEN,
  DC_ARCH_MONUMENT_SIGN,
  DC_BATTERY_RACK,
  DC_CDU_LIQUID,
  DC_CHILLER_AIR,
  DC_CRAH_UNIT,
  DC_GENERATOR_2MW,
  DC_NOC_CONSOLE,
  DC_SERVER_RACK_42U,
  DC_SWITCHBOARD_4000A,
  DC_TRANSFORMER_2500KVA,
  DC_UPS_1000KVA,
  SHOWCASE_DATA_HALL_PART_TYPES,
} from "./showcase-data-hall-parts";

type Route = Extract<Command, { type: "route_run" }>;

const FT = 304.8;
const IN = 25.4;
const pt = (x: number, y: number): Vec2 => ({ x: Math.round(x), y: Math.round(y) });

/**
 * Unified Campus Building B — Tier III Enterprise Data Center (120'-0" × 80'-0" = 9,600 sq ft)
 * Positioned east across the central campus boulevard (x = 112'..232', y = -4'..76')
 * within the unified 300' × 140' campus parcel (-44'..256', -36'..104'), complete with:
 *   - 2× 1 MW Data Halls (48× 42U IT Server Racks across 8 Hot/Cold Aisle rows)
 *   - 2N Redundant Electrical Rooms A & B (4000A Switchboards, 1000 kVA UPS, Battery Banks)
 *   - Central Mechanical / Cooling Plant (4× CRAH units + 2× Direct-Liquid-Cooling CDUs)
 *   - Meet-Me Room (MMR / NetPOP), Security Mantrap, NOC, Ops Office & Secure Loading Dock
 *   - Outdoor North Equipment Yard (2× 2.0 MW Generators, Utility Transformers A/B, 2× 250T Chillers)
 *   - Full multi-row Overhead Open Data Cable Tray Grid, 2N Enclosed Busways A & B, and Liquid Cooling loops
 *   - Unified Campus Civil Drives, Parking, Loading Apron, Fire Main Extension (FH-2/PIV-2/FDC-2),
 *     Landscape Screening Buffers/Trees, and Dark-Sky Exterior Site Lighting
 */
export const DC_X0 = 112 * FT;
export const DC_X1 = 232 * FT;
export const DC_Y0 = -4 * FT;
export const DC_Y1 = 76 * FT;

const H1 = Math.round(12 * FT);
const PARAPET_H = Math.round(3.5 * FT);
const EXT_T = Math.round(10 * IN);
const CORE_T = Math.round(8 * IN);
const HALF_EXT = EXT_T / 2;

const dcWall = (
  elementId: string,
  levelId: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  thicknessMm: number,
  heightMm: number,
  typeId: string,
): Command => ({
  type: "create_element",
  elementId,
  levelId,
  kind: "wall",
  typeId,
  placement: { kind: "line", start: pt(x1, y1), end: pt(x2, y2) },
  size: { thicknessMm, heightMm },
});

const dcDoor = (
  openingId: string,
  wallId: string,
  offsetMm: number,
  widthMm: number,
  heightMm: number,
  mark: string,
  values: Record<string, string | number | boolean>,
): Command[] => [
  {
    type: "add_architecture",
    levelId: "L1",
    walls: [],
    rooms: [],
    casework: [],
    openings: [{ openingId, wallId, kind: "door", offsetMm: Math.round(offsetMm), widthMm: Math.round(widthMm), heightMm: Math.round(heightMm), mark }],
  },
  { type: "set_element_values", elementIds: [openingId], values },
];

export function showcaseDataHall(): readonly Command[] {
  const { catalog } = spaceUseCatalog();
  const targets = spaceUseRateTargets();
  const pinnedUseOf = (useId: string) => {
    const row = catalog.get(useId);
    if (!row) throw new Error(`Missing built-in space use ${useId}`);
    const pinned = pinSpaceUse(catalog.libraryId, row, targets);
    if (typeof pinned === "string") throw new Error(pinned);
    return pinnedUseForCommand(pinned);
  };
  const storageUse = pinnedUseOf("storage");
  const officeUse = pinnedUseOf("office_space");

  // Structural 6 × 4 column grid (five 24'-0" X bays × 28'/28'/24' Y bays)
  const gxDefs = [
    { key: "D1", x: 112 * FT },
    { key: "D2", x: 136 * FT },
    { key: "D3", x: 160 * FT },
    { key: "D4", x: 184 * FT },
    { key: "D5", x: 208 * FT },
    { key: "D6", x: 232 * FT },
  ] as const;
  const gyDefs = [
    { key: "DA", y: -4 * FT },
    { key: "DB", y: 24 * FT },
    { key: "DC", y: 52 * FT },
    { key: "DD", y: 76 * FT },
  ] as const;

  const gridCmds: Command[] = [
    ...gxDefs.map((g): Command => ({
      type: "create_element",
      elementId: `grid-${g.key.toLowerCase()}`,
      levelId: "L1",
      kind: "grid",
      label: g.key,
      placement: { kind: "line", start: pt(g.x, -12 * FT), end: pt(g.x, 86 * FT) },
    })),
    ...gyDefs.map((g): Command => ({
      type: "create_element",
      elementId: `grid-${g.key.toLowerCase()}`,
      levelId: "L1",
      kind: "grid",
      label: g.key,
      placement: { kind: "line", start: pt(104 * FT, g.y), end: pt(240 * FT, g.y) },
    })),
  ];

  // 24 Steel Columns + 23 Pad Footings and a Pile Cap
  const structCmds: Command[] = [];
  const shellStageIds: string[] = [
    "slab-dh-l1",
    "slab-dh-yard",
    "slab-dh-plaza",
    "slab-dh-canopy",
    "deck-dh-roof",
    "roof-dh-flat",
    "w-dh-s-pier-w",
    "w-dh-s-cedar-1",
    "w-dh-s-pier-m1",
    "w-dh-s",
    "w-dh-s-corten",
    "w-dh-s-cedar-2",
    "w-dh-s-pier-e",
    "w-dh-s-noc",
    "w-dh-n",
    "w-dh-w",
    "w-dh-w-north",
    "w-dh-e-noc",
    "w-dh-e",
    "w-dh-gallery",
    "w-dh-elec-a",
    "w-dh-elec-b",
    "w-dh-ops-w",
    "w-dh-mmr-w",
    "w-dh-mmr-e",
    "w-dh-mmr-s",
    "w-dh-noc-s",
    "w-dh-para-s",
    "w-dh-para-n",
    "w-dh-para-w",
    "w-dh-para-e",
    "w-dh-screen-s",
    "w-dh-screen-n",
    "w-dh-screen-w",
    "w-dh-screen-e",
    "w-dh-yard-n",
    "w-dh-yard-w",
    "w-dh-yard-e",
  ];

  // The S-151 note and its geometry use the same stored millimetres.
  const pileDiameterMm = Math.round(16 * IN);
  const pileLengthMm = Math.round(40 * FT);
  const matThicknessMm = Math.round(10 * IN);
  const yardThicknessMm = Math.round(12 * IN);
  for (const gx of gxDefs) {
    for (const gy of gyDefs) {
      const colId = `col-dh-${gx.key}-${gy.key}`;
      const ftgId = `ftg-dh-${gx.key}-${gy.key}`;
      const isCornerOrEdge = gx.key === "D1" || gx.key === "D6" || gy.key === "DA" || gy.key === "DD";
      // Column D3-DC stands on a pile cap over four 16" piles, 40'-0" long (idea bank #78); the rest on pad footings.
      const onPiles = gx.key === "D3" && gy.key === "DC";
      const footingTopMm = -Math.round(1.5 * FT);
      shellStageIds.push(colId, ftgId);
      structCmds.push(
        {
          type: "create_element",
          elementId: colId,
          levelId: "L1",
          kind: "column",
          classId: "struct.column_steel",
          typeId: "type-col-w10x33",
          label: "W10x33",
          placement: { kind: "point", position: pt(gx.x, gy.y) },
          size: { widthMm: 254, depthMm: 254 },
          baseOffsetMm: onPiles ? footingTopMm : 0,
          topLevelId: "L2",
          topOffsetMm: -Math.round(4 * IN),
          values: { mark: `CD-${gx.key}${gy.key}` },
        },
        {
          type: "create_element",
          elementId: ftgId,
          levelId: "L1",
          kind: "component",
          category: "footing",
          classId: onPiles ? "struct.pile_cap" : "struct.footing_pad",
          typeId: onPiles ? "type-pile-cap-6x6" : isCornerOrEdge ? "type-ftg-5x5" : "type-ftg-6x6",
          label: onPiles ? "6'-0\" x 6'-0\" Pile Cap" : isCornerOrEdge ? "5'-0\" x 5'-0\" x 1'-6\" Footing" : "6'-0\" x 6'-0\" x 1'-6\" Footing",
          placement: { kind: "point", position: pt(gx.x, gy.y) },
          size: { widthMm: Math.round((isCornerOrEdge ? 5 : 6) * FT), depthMm: Math.round((isCornerOrEdge ? 5 : 6) * FT), heightMm: onPiles ? Math.round(20 * IN) : Math.round(1.5 * FT) },
          baseOffsetMm: footingTopMm,
          values: { mark: `FD-${gx.key}${gy.key}` },
        },
      );
      if (onPiles) {
        // Each pile's top 6" into the cap: the cap's top is 1'-6" down and its type makes it 20" deep.
        [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy], i) => {
          const pileId = `pile-dh-${gx.key}-${gy.key}-${i + 1}`;
          shellStageIds.push(pileId);
          structCmds.push({
            type: "create_element",
            elementId: pileId,
            levelId: "L1",
            kind: "component",
            category: "pile",
            classId: "struct.pile",
            label: "16\" Pile",
            placement: { kind: "point", position: pt(gx.x + (sx ?? 0) * 21 * IN, gy.y + (sy ?? 0) * 21 * IN) },
            size: { widthMm: pileDiameterMm, depthMm: pileDiameterMm },
            baseOffsetMm: -Math.round(32 * IN),
            values: { mark: `PD-${gx.key}${gy.key}-${i + 1}`, "struct.pile_length_mm": pileLengthMm },
          });
        });
      }
    }
  }

  // Primary E-W Girders (20) & Secondary N-S Beams (18) — every end lands directly on a grid column
  for (const gy of gyDefs) {
    for (let i = 0; i < gxDefs.length - 1; i++) {
      const a = gxDefs[i]!;
      const b = gxDefs[i + 1]!;
      const bmId = `bm-dh-ew-${gy.key}-${i + 1}`;
      shellStageIds.push(bmId);
      structCmds.push({
        type: "create_element",
        elementId: bmId,
        levelId: "L2",
        kind: "beam",
        classId: "struct.beam_steel",
        typeId: "type-bm-w18x35",
        label: "W18x35",
        placement: { kind: "line", start: pt(a.x, gy.y), end: pt(b.x, gy.y) },
        baseOffsetMm: -Math.round(4 * IN),
        values: { mark: `GD-${gy.key}${i + 1}` },
      });
    }
  }
  for (const gx of gxDefs) {
    for (let i = 0; i < gyDefs.length - 1; i++) {
      const a = gyDefs[i]!;
      const b = gyDefs[i + 1]!;
      const bmId = `bm-dh-ns-${gx.key}-${i + 1}`;
      shellStageIds.push(bmId);
      structCmds.push({
        type: "create_element",
        elementId: bmId,
        levelId: "L2",
        kind: "beam",
        classId: "struct.beam_steel",
        typeId: "type-bm-w14x22",
        label: "W14x22",
        placement: { kind: "line", start: pt(gx.x, a.y), end: pt(gx.x, b.y) },
        baseOffsetMm: -Math.round(4 * IN),
        values: { mark: `BD-${gx.key}${i + 1}` },
      });
    }
  }

  // =========================================================================
  // 48× 42U IT Server Racks (Data Hall 01: 4 rows × 6 racks; Data Hall 02: 4 rows × 6 racks)
  // Hot/Cold Aisle Containment geometry (alternating 0 / 180 facing cold aisles)
  // =========================================================================
  const equipmentCmds: Command[] = [];
  const dh1RowYs = [5, 17, 29, 41] as const;
  const dh1RackXs = [120, 124, 128, 132, 144, 148] as const; // clear of interior col D2 (136')
  dh1RowYs.forEach((ry, rIdx) => {
    const rowLetter = String.fromCharCode(65 + rIdx); // A, B, C, D
    const rot = rIdx % 2 === 0 ? 0 : 180;
    dh1RackXs.forEach((rx, cIdx) => {
      equipmentCmds.push({
        type: "place_part",
        partId: `dc-rack-dh1-${rowLetter}${cIdx + 1}`,
        typeId: DC_SERVER_RACK_42U.id,
        levelId: "L1",
        discipline: "electrical",
        position: pt(rx * FT, ry * FT),
        offsetMm: 0,
        rotationDeg: rot,
        mark: `R1-${rowLetter}${cIdx + 1}`,
        values: { row: `DH1-Row-${rowLetter}`, aisle: rIdx % 2 === 0 ? "Cold Aisle 1" : "Cold Aisle 2", busway_a: "BW-A1", busway_b: "BW-B1" },
      });
    });
  });

  const dh2RowYs = [5, 17, 29, 41] as const;
  const dh2RackXs = [180, 184, 188, 199, 203, 207] as const; // symmetrical 3+3 rack pod around central 8' egress corridor at x=194 (midpoint of 176..212)
  dh2RowYs.forEach((ry, rIdx) => {
    const rowLetter = String.fromCharCode(69 + rIdx); // E, F, G, H
    const rot = rIdx % 2 === 0 ? 0 : 180;
    dh2RackXs.forEach((rx, cIdx) => {
      equipmentCmds.push({
        type: "place_part",
        partId: `dc-rack-dh2-${rowLetter}${cIdx + 1}`,
        typeId: DC_SERVER_RACK_42U.id,
        levelId: "L1",
        discipline: "electrical",
        position: pt(rx * FT, ry * FT),
        offsetMm: 0,
        rotationDeg: rot,
        mark: `R2-${rowLetter}${cIdx + 1}`,
        values: { row: `DH2-Row-${rowLetter}`, aisle: rIdx % 2 === 0 ? "Cold Aisle 3" : "Cold Aisle 4", busway_a: "BW-A2", busway_b: "BW-B2" },
      });
    });
  });

  // MMR / NetPOP Fiber Aggregation Racks (4 racks inside Room 215)
  for (let i = 0; i < 4; i++) {
    equipmentCmds.push({
      type: "place_part",
      partId: `dc-mmr-rack-${i + 1}`,
      typeId: DC_SERVER_RACK_42U.id,
      levelId: "L1",
      discipline: "electrical",
      position: pt((164 + i * 3) * FT, 41 * FT),
      offsetMm: 0,
      rotationDeg: 180,
      mark: `MMR-${i + 1}`,
      values: { row: "MMR-Core", aisle: "Fiber Spine", busway_a: "BW-A2", busway_b: "BW-B1" },
    });
  }

  // 2N Electrical Gallery Equipment — Elec Room A (West) & Elec Room B (East)
  equipmentCmds.push(
    // Elec Room A (x=112..140, y=52..76)
    { type: "place_part", partId: "dc-swbd-a", typeId: DC_SWITCHBOARD_4000A.id, levelId: "L1", discipline: "electrical", position: pt(124 * FT, 71 * FT), offsetMm: 0, rotationDeg: 180, mark: "SWBD-A", values: { path: "2N-A", serves: "Data Hall Busway A" } },
    { type: "place_part", partId: "dc-ups-a1", typeId: DC_UPS_1000KVA.id, levelId: "L1", discipline: "electrical", position: pt(120 * FT, 60 * FT), offsetMm: 0, rotationDeg: 0, mark: "UPS-A1", values: { path: "2N-A", serves: "Data Hall 01 Path A" } },
    { type: "place_part", partId: "dc-ups-a2", typeId: DC_UPS_1000KVA.id, levelId: "L1", discipline: "electrical", position: pt(130 * FT, 60 * FT), offsetMm: 0, rotationDeg: 0, mark: "UPS-A2", values: { path: "2N-A", serves: "Data Hall 02 Path A" } },
    { type: "place_part", partId: "dc-batt-a1", typeId: DC_BATTERY_RACK.id, levelId: "L1", discipline: "electrical", position: pt(116 * FT, 66 * FT), offsetMm: 0, rotationDeg: 270, mark: "BATT-A1", values: { path: "2N-A" } },
    { type: "place_part", partId: "dc-batt-a2", typeId: DC_BATTERY_RACK.id, levelId: "L1", discipline: "electrical", position: pt(136 * FT, 66 * FT), offsetMm: 0, rotationDeg: 90, mark: "BATT-A2", values: { path: "2N-A" } },
    // Elec Room B (x=184..212, y=52..76)
    { type: "place_part", partId: "dc-swbd-b", typeId: DC_SWITCHBOARD_4000A.id, levelId: "L1", discipline: "electrical", position: pt(198 * FT, 71 * FT), offsetMm: 0, rotationDeg: 180, mark: "SWBD-B", values: { path: "2N-B", serves: "Data Hall Busway B" } },
    { type: "place_part", partId: "dc-ups-b1", typeId: DC_UPS_1000KVA.id, levelId: "L1", discipline: "electrical", position: pt(192 * FT, 60 * FT), offsetMm: 0, rotationDeg: 0, mark: "UPS-B1", values: { path: "2N-B", serves: "Data Hall 01 Path B" } },
    { type: "place_part", partId: "dc-ups-b2", typeId: DC_UPS_1000KVA.id, levelId: "L1", discipline: "electrical", position: pt(202 * FT, 60 * FT), offsetMm: 0, rotationDeg: 0, mark: "UPS-B2", values: { path: "2N-B", serves: "Data Hall 02 Path B" } },
    { type: "place_part", partId: "dc-batt-b1", typeId: DC_BATTERY_RACK.id, levelId: "L1", discipline: "electrical", position: pt(188 * FT, 66 * FT), offsetMm: 0, rotationDeg: 270, mark: "BATT-B1", values: { path: "2N-B" } },
    { type: "place_part", partId: "dc-batt-b2", typeId: DC_BATTERY_RACK.id, levelId: "L1", discipline: "electrical", position: pt(208 * FT, 66 * FT), offsetMm: 0, rotationDeg: 90, mark: "BATT-B2", values: { path: "2N-B" } },
    // Mechanical / Cooling Plant (x=140..184, y=52..76): 4× CRAH units + 2× Liquid-Cooling CDUs
    { type: "place_part", partId: "dc-crah-1", typeId: DC_CRAH_UNIT.id, levelId: "L1", discipline: "mechanical", position: pt(146 * FT, 57 * FT), offsetMm: 0, rotationDeg: 180, mark: "CRAH-1", values: { serves: "Data Hall 01", chw_loop: "Primary CHW" } },
    { type: "place_part", partId: "dc-crah-2", typeId: DC_CRAH_UNIT.id, levelId: "L1", discipline: "mechanical", position: pt(156 * FT, 57 * FT), offsetMm: 0, rotationDeg: 180, mark: "CRAH-2", values: { serves: "Data Hall 01", chw_loop: "Primary CHW" } },
    { type: "place_part", partId: "dc-crah-3", typeId: DC_CRAH_UNIT.id, levelId: "L1", discipline: "mechanical", position: pt(168 * FT, 57 * FT), offsetMm: 0, rotationDeg: 180, mark: "CRAH-3", values: { serves: "Data Hall 02", chw_loop: "Primary CHW" } },
    { type: "place_part", partId: "dc-crah-4", typeId: DC_CRAH_UNIT.id, levelId: "L1", discipline: "mechanical", position: pt(178 * FT, 57 * FT), offsetMm: 0, rotationDeg: 180, mark: "CRAH-4", values: { serves: "Data Hall 02", chw_loop: "Primary CHW" } },
    { type: "place_part", partId: "dc-cdu-1", typeId: DC_CDU_LIQUID.id, levelId: "L1", discipline: "mechanical", position: pt(154 * FT, 69 * FT), offsetMm: 0, rotationDeg: 180, mark: "CDU-1", values: { serves: "Data Hall 01 Liquid Loop" } },
    { type: "place_part", partId: "dc-cdu-2", typeId: DC_CDU_LIQUID.id, levelId: "L1", discipline: "mechanical", position: pt(170 * FT, 69 * FT), offsetMm: 0, rotationDeg: 180, mark: "CDU-2", values: { serves: "Data Hall 02 Liquid Loop" } },
    // NOC Consoles (Room 218: x=212..232, y=24..52)
    { type: "place_part", partId: "dc-noc-1", typeId: DC_NOC_CONSOLE.id, levelId: "L1", discipline: "architecture", position: pt(222 * FT, 34 * FT), offsetMm: 0, rotationDeg: 0, mark: "NOC-1", values: { room: "NOC / Operations" } },
    { type: "place_part", partId: "dc-noc-2", typeId: DC_NOC_CONSOLE.id, levelId: "L1", discipline: "architecture", position: pt(222 * FT, 44 * FT), offsetMm: 0, rotationDeg: 0, mark: "NOC-2", values: { room: "NOC / Operations" } },
    // Outdoor North Mission-Critical Yard (y = 85'): 2× 2.0 MW Generators, 2× 2500 kVA Transformers, 2× 250-Ton Air-Cooled Chillers
    { type: "place_part", partId: "dc-gen-a", typeId: DC_GENERATOR_2MW.id, levelId: "L1", discipline: "electrical", position: pt(124 * FT, 85 * FT), offsetMm: 0, rotationDeg: 0, mark: "GEN-A", values: { path: "2N-A", serves: "SWBD-A" } },
    { type: "place_part", partId: "dc-tx-a", typeId: DC_TRANSFORMER_2500KVA.id, levelId: "L1", discipline: "electrical", position: pt(143 * FT, 85 * FT), offsetMm: 0, rotationDeg: 0, mark: "TX-A", values: { path: "2N-A", serves: "SWBD-A" } },
    { type: "place_part", partId: "dc-ch-1", typeId: DC_CHILLER_AIR.id, levelId: "L1", discipline: "mechanical", position: pt(162 * FT, 85 * FT), offsetMm: 0, rotationDeg: 0, mark: "CH-1", values: { serves: "CHW Loop / CDU-1" } },
    { type: "place_part", partId: "dc-ch-2", typeId: DC_CHILLER_AIR.id, levelId: "L1", discipline: "mechanical", position: pt(182 * FT, 85 * FT), offsetMm: 0, rotationDeg: 0, mark: "CH-2", values: { serves: "CHW Loop / CDU-2" } },
    { type: "place_part", partId: "dc-tx-b", typeId: DC_TRANSFORMER_2500KVA.id, levelId: "L1", discipline: "electrical", position: pt(200 * FT, 85 * FT), offsetMm: 0, rotationDeg: 0, mark: "TX-B", values: { path: "2N-B", serves: "SWBD-B" } },
    { type: "place_part", partId: "dc-gen-b", typeId: DC_GENERATOR_2MW.id, levelId: "L1", discipline: "electrical", position: pt(220 * FT, 85 * FT), offsetMm: 0, rotationDeg: 0, mark: "GEN-B", values: { path: "2N-B", serves: "SWBD-B" } },
    // Architectural Vertical Cedar/Bronze Facade Fin Screens (Northridge / Stratos inspired rhythm on South & West facades)
    { type: "place_part", partId: "dc-fins-s1", typeId: DC_ARCH_LOUVER_SCREEN.id, levelId: "L1", discipline: "architecture", position: pt(128 * FT, DC_Y0 - 0.8 * FT), offsetMm: 0, rotationDeg: 0, mark: "FIN-S1", values: { facade: "South Data Hall 01 West" } },
    { type: "place_part", partId: "dc-fins-s2", typeId: DC_ARCH_LOUVER_SCREEN.id, levelId: "L1", discipline: "architecture", position: pt(144 * FT, DC_Y0 - 0.8 * FT), offsetMm: 0, rotationDeg: 0, mark: "FIN-S2", values: { facade: "South Data Hall 01 East" } },
    { type: "place_part", partId: "dc-fins-s3", typeId: DC_ARCH_LOUVER_SCREEN.id, levelId: "L1", discipline: "architecture", position: pt(195 * FT, DC_Y0 - 0.8 * FT), offsetMm: 0, rotationDeg: 0, mark: "FIN-S3", values: { facade: "South Data Hall 02" } },
    { type: "place_part", partId: "dc-fins-w1", typeId: DC_ARCH_LOUVER_SCREEN.id, levelId: "L1", discipline: "architecture", position: pt(DC_X0 - 0.8 * FT, 26 * FT), offsetMm: 0, rotationDeg: 90, mark: "FIN-W1", values: { facade: "West Courtyard South" } },
    { type: "place_part", partId: "dc-fins-w2", typeId: DC_ARCH_LOUVER_SCREEN.id, levelId: "L1", discipline: "architecture", position: pt(DC_X0 - 0.8 * FT, 42 * FT), offsetMm: 0, rotationDeg: 90, mark: "FIN-W2", values: { facade: "West Courtyard North" } },
    // Architectural Limestone & Corten Campus Monument Sign at Central Boulevard Entrance
    { type: "place_part", partId: "dc-monument-1", typeId: DC_ARCH_MONUMENT_SIGN.id, levelId: "L1", discipline: "architecture", position: pt(101 * FT, -28 * FT), offsetMm: -130, rotationDeg: 0, mark: "SIGN-1", values: { text: "PERMITZIP TECHNOLOGY CAMPUS — DATA CENTER" } },
  );

  // =========================================================================
  // FULL-SCALE MULTI-ROW OVERHEAD DATA CENTER MEP ROUTES
  // Vertical stratification below 11'-4" steel framing:
  //   Chilled-Water / Liquid Cooling Supply : 2,500 mm (8'-2.5")
  //   Chilled-Water / Liquid Cooling Return : 2,680 mm (8'-9.5")
  //   Open Data Cable Tray Grid (18"×4")    : 2,900 mm (9'-6")
  //   2N Enclosed Busway A & B (8"×5")      : 3,150 / 3,285 mm
  // =========================================================================
  const traySize = { shape: "rect" as const, width: 450, height: 100, openWallMm: 2 };
  const pipeSize = { shape: "pipe" as const, nominalMm: 101.6, material: "steel" as const, spec: "sch40" as const };
  const branchPipeSize = { shape: "pipe" as const, nominalMm: 50.8, material: "steel" as const, spec: "sch40" as const };

  const traySysA = { id: "show-hall-tray", kind: "electrical.data_tray", name: "Data Hall 01 Open Cable Tray Grid" };
  const traySysB = { id: "show-hall-tray-dh2", kind: "electrical.data_tray", name: "Data Hall 02 Open Cable Tray Grid" };
  const supSys = { id: "show-hall-supply", kind: "chilled_water_supply", name: "Data Hall Liquid Cooling Supply" };
  const retSys = { id: "show-hall-return", kind: "chilled_water_return", name: "Data Hall Liquid Cooling Return" };

  const runs: ReadonlyArray<Pick<Route, "domain" | "size" | "system"> & { prefix: string; elevationMm: number; points: readonly Vec2[] }> = [
    // Open Data Cable Trays (MMR -> Spine -> All 4 rows in Data Hall 01 + All 4 rows in Data Hall 02)
    { prefix: "tray", elevationMm: 2900, domain: "profile", size: traySize, system: traySysA, points: [pt(168 * FT, 41 * FT), pt(118 * FT, 41 * FT), pt(118 * FT, 5 * FT)] },
    { prefix: "tray-r2", elevationMm: 2900, domain: "profile", size: traySize, system: traySysA, points: [pt(152 * FT, 29 * FT), pt(118 * FT, 29 * FT)] },
    { prefix: "tray-r3", elevationMm: 2900, domain: "profile", size: traySize, system: traySysA, points: [pt(152 * FT, 17 * FT), pt(118 * FT, 17 * FT)] },
    { prefix: "tray-r4", elevationMm: 2900, domain: "profile", size: traySize, system: traySysA, points: [pt(152 * FT, 5 * FT), pt(118 * FT, 5 * FT)] },
    { prefix: "tray-dh2-main", elevationMm: 2900, domain: "profile", size: traySize, system: traySysB, points: [pt(168 * FT, 41 * FT), pt(209 * FT, 41 * FT), pt(209 * FT, 5 * FT)] },
    { prefix: "tray-dh2-r2", elevationMm: 2900, domain: "profile", size: traySize, system: traySysB, points: [pt(180 * FT, 29 * FT), pt(209 * FT, 29 * FT)] },
    { prefix: "tray-dh2-r3", elevationMm: 2900, domain: "profile", size: traySize, system: traySysB, points: [pt(180 * FT, 17 * FT), pt(209 * FT, 17 * FT)] },
    { prefix: "tray-dh2-r4", elevationMm: 2900, domain: "profile", size: traySize, system: traySysB, points: [pt(180 * FT, 5 * FT), pt(209 * FT, 5 * FT)] },

    // Chilled-Water / Direct Liquid Cooling Supply & Return Headers (Outdoor Chillers CH-1/CH-2 -> CDU/CRAH -> Data Hall 01 & 02)
    { prefix: "supply", elevationMm: 2500, domain: "pipe", size: pipeSize, system: supSys, points: [pt(162 * FT, 81 * FT), pt(162 * FT, 66 * FT), pt(146 * FT, 66 * FT), pt(146 * FT, 57 * FT)] },
    { prefix: "supply-dh1", elevationMm: 2500, domain: "pipe", size: branchPipeSize, system: supSys, points: [pt(154 * FT, 64 * FT), pt(154 * FT, 35 * FT), pt(118 * FT, 35 * FT), pt(118 * FT, 11 * FT)] },
    { prefix: "supply-dh2", elevationMm: 2500, domain: "pipe", size: branchPipeSize, system: supSys, points: [pt(170 * FT, 67 * FT), pt(170 * FT, 62 * FT), pt(182 * FT, 62 * FT), pt(182 * FT, 11 * FT), pt(206 * FT, 11 * FT)] },
    { prefix: "return", elevationMm: 2680, domain: "pipe", size: pipeSize, system: retSys, points: [pt(182 * FT, 81 * FT), pt(182 * FT, 69 * FT), pt(154 * FT, 69 * FT), pt(154 * FT, 57 * FT)] },
    // Keep the return between the 120 ft and 124 ft rack drops in rows B and C.
    { prefix: "return-dh1", elevationMm: 2680, domain: "pipe", size: branchPipeSize, system: retSys, points: [pt(156 * FT, 67 * FT), pt(156 * FT, 37 * FT), pt(122 * FT, 37 * FT), pt(122 * FT, 13 * FT)] },
    { prefix: "return-dh2", elevationMm: 2680, domain: "pipe", size: branchPipeSize, system: retSys, points: [pt(172 * FT, 67 * FT), pt(172 * FT, 60 * FT), pt(186 * FT, 60 * FT), pt(186 * FT, 13 * FT), pt(206 * FT, 13 * FT)] },
  ];

  // =========================================================================
  // Building B Battery-Backed LED Luminaires (passing IES normal + NFPA 101 egress across all 10 rooms)
  // Every luminaire kept >= 750 mm (2.5') clear of all structural columns!
  // =========================================================================
  // Fictional ratings preserve the demonstration's initial output and 90-minute preview.
  const demoBattery = {
    "electrical.emergency_mode": "battery_pack",
    "electrical.emergency_runtime_min": 90,
    "electrical.emergency_end_factor": 0.6,
  };
  type Placement = Extract<Command, { type: "place_part" }>;
  const led = (id: string, xFt: number, yFt: number, mark: string): Placement => ({
    type: "place_part",
    partId: id,
    typeId: SHOWCASE_TROFFER_2X4.id,
    levelId: "L1",
    position: pt(xFt * FT, yFt * FT),
    offsetMm: Math.round(10.5 * FT),
    mark,
    values: { control_type: "0-10v", emergency: true, emergency_mode: "unswitched", type_mark: "F2E" },
  });

  const luminaires: Placement[] = [
    // Data Hall 01 (x=112..160, y=-4..52): 5×5 grid centered squarely over the open aisles (passes IES normal + NFPA 101 egress)
    ...[115.5, 125.5, 136, 146.5, 156.5].flatMap((x, xi) =>
      [-0.5, 11, 20.5, 35, 48.5].map((y, yi) => led(`lt-dc-dh1-${xi}-${yi}`, x, y, `FD1-${xi * 5 + yi + 1}`)),
    ),
    // Data Hall 02 (x=176..212, y=-4..52): 4×5 grid + south-east corner egress balance (passes IES normal + NFPA 101 egress)
    ...[179, 188.5, 198.5, 208.5].flatMap((x, xi) =>
      [0, 11, 21.5, 35, 48.5].map((y, yi) => {
        // Centre the east aisle light on the gap between racks 5 and 6 so the upper banks do not shadow the exit path.
        const centreX = x === 208.5 && y === 35 ? 205 : x;
        return led(`lt-dc-dh2-${xi}-${yi}`, centreX, y, `FD2-${xi * 5 + yi + 1}`);
      }),
    ),
    led("lt-dc-dh2-eg1", 204.5, 5, "FD2-21"),
    // Elec Room A (x=112..140, y=52..76): 3×3 uniform grid with tight corner uniformity
    ...[115.5, 126, 136.5].flatMap((x, xi) =>
      [56, 64, 72].map((y, yi) => led(`lt-dc-ea-${xi}-${yi}`, x, y, `FEA-${xi * 3 + yi + 1}`)),
    ),
    // Mechanical / Cooling Plant (x=140..184, y=52..76): 4×3 uniform grid (ASHRAE 90.1 LPD <= 0.43 W/ft² & Max:Min <= 10:1)
    ...[143.5, 155.5, 168.5, 180.5].flatMap((x, xi) =>
      [55.5, 64, 72.5].map((y, yi) => led(`lt-dc-mc-${xi}-${yi}`, x, y, `FMC-${xi * 3 + yi + 1}`)),
    ),
    // Elec Room B (x=184..212, y=52..76): 3×3 uniform grid with tight corner uniformity
    ...[187.5, 198, 208.5].flatMap((x, xi) =>
      [56, 64, 72].map((y, yi) => led(`lt-dc-eb-${xi}-${yi}`, x, y, `FEB-${xi * 3 + yi + 1}`)),
    ),
    // Secure Loading & Staging (x=212..232, y=52..76): 2×3 uniform grid
    ...[217, 227].flatMap((x, xi) =>
      [57, 64, 71].map((y, yi) => led(`lt-dc-ld-${xi}-${yi}`, x, y, `FLD-${xi * 3 + yi + 1}`)),
    ),
    // MMR / NetPOP (x=160..176, y=24..52): 2×3 uniform grid
    ...[164, 172].flatMap((x, xi) =>
      [29, 38, 47].map((y, yi) => led(`lt-dc-mmr-${xi}-${yi}`, x, y, `FMR-${xi * 3 + yi + 1}`)),
    ),
    // Security Mantrap (x=160..176, y=-4..24): 2×3 uniform grid
    ...[164, 172].flatMap((x, xi) =>
      [1, 10, 19].map((y, yi) => led(`lt-dc-mt-${xi}-${yi}`, x, y, `FMT-${xi * 3 + yi + 1}`)),
    ),
    // NOC / Operations Center (x=212..232, y=24..52): 2×4 uniform office-level grid (>= 25 fc avg)
    ...[217, 227].flatMap((x, xi) =>
      [28, 35, 42, 48].map((y, yi) => led(`lt-dc-noc-${xi}-${yi}`, x, y, `FNC-${xi * 4 + yi + 1}`)),
    ),
    // Ops Office & Break Room (x=212..232, y=-4..24): 2×4 uniform office-level grid (>= 25 fc avg)
    ...[217, 227].flatMap((x, xi) =>
      [0, 7, 14, 20].map((y, yi) => led(`lt-dc-off-${xi}-${yi}`, x, y, `FOF-${xi * 4 + yi + 1}`)),
    ),
  ];
  const sconces: Placement[] = [
    // Exterior emergency exit-discharge sconces above all 4 exterior doors (NFPA 101 §7.9.2.1; >= 20' inside parcel PL!)
    { type: "place_part", partId: "lt-dh-ext-1", typeId: SHOWCASE_EXTERIOR_SCONCE.id, levelId: "L1", position: pt(168 * FT, DC_Y0 - 0.6 * FT), offsetMm: Math.round(9.0 * FT), rotationDeg: 270, mark: "XFD-1", values: { emergency: true, emergency_mode: "unswitched", type_mark: "F4E" } },
    { type: "place_part", partId: "lt-dh-ext-2", typeId: SHOWCASE_EXTERIOR_SCONCE.id, levelId: "L1", position: pt(DC_X0 - 0.6 * FT, 10 * FT), offsetMm: Math.round(9.0 * FT), rotationDeg: 180, mark: "XFD-2", values: { emergency: true, emergency_mode: "unswitched", type_mark: "F4E" } },
    { type: "place_part", partId: "lt-dh-ext-3", typeId: SHOWCASE_EXTERIOR_SCONCE.id, levelId: "L1", position: pt(DC_X1 + 0.6 * FT, 64 * FT), offsetMm: Math.round(9.0 * FT), rotationDeg: 0, mark: "XFD-3", values: { emergency: true, emergency_mode: "unswitched", type_mark: "F4E" } },
    { type: "place_part", partId: "lt-dh-ext-4", typeId: SHOWCASE_EXTERIOR_SCONCE.id, levelId: "L1", position: pt(222 * FT, DC_Y0 - 0.6 * FT), offsetMm: Math.round(9.0 * FT), rotationDeg: 270, mark: "XFD-4", values: { emergency: true, emergency_mode: "unswitched", type_mark: "F4E" } },
  ];

  // =========================================================================
  // UNIFIED CAMPUS CIVIL, PARKING, LANDSCAPING, FIRE MAIN EXTENSION & SITE LIGHTING
  // =========================================================================
  const dipSize = (inches: number) => ({ shape: "pipe" as const, nominalMm: inches * IN, material: "steel" as const, materialId: UTILITY_MATERIAL.dip });
  const fireSiteSys = { id: "sys-fire-site", kind: UTILITY_SERVICE.fireWater, name: "Site Fire Main" };

  const campusCivilCmds: Command[] = [
    // Continuous Central Campus Boulevard, Building B South Operations Parking, East Loading Dock & Yard Drive
    {
      type: "create_element",
      elementId: "site-slab-asphalt-campus-blvd",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-civil-asphalt",
      baseOffsetMm: -130,
      size: { thicknessMm: 520 },
      placement: { kind: "area", outline: [pt(84 * FT, -32 * FT), pt(110 * FT, -32 * FT), pt(110 * FT, 94 * FT), pt(84 * FT, 94 * FT)] },
    },
    {
      type: "create_element",
      elementId: "site-slab-asphalt-dc-south",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-civil-asphalt",
      baseOffsetMm: -130,
      size: { thicknessMm: 520 },
      placement: { kind: "area", outline: [pt(110 * FT, -32 * FT), pt(248 * FT, -32 * FT), pt(248 * FT, -10 * FT), pt(110 * FT, -10 * FT)] },
    },
    {
      type: "create_element",
      elementId: "site-slab-asphalt-dc-east-dock",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-civil-asphalt",
      baseOffsetMm: -130,
      size: { thicknessMm: 520 },
      placement: { kind: "area", outline: [pt(232 * FT, -10 * FT), pt(248 * FT, -10 * FT), pt(248 * FT, 94 * FT), pt(232 * FT, 94 * FT)] },
    },
    {
      type: "create_element",
      elementId: "site-slab-concrete-dc-walk",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-civil-concrete",
      baseOffsetMm: -25,
      size: { thicknessMm: 450 },
      placement: { kind: "area", outline: [pt(112 * FT, -10 * FT), pt(232 * FT, -10 * FT), pt(232 * FT, -4 * FT), pt(112 * FT, -4 * FT)] },
    },
    // Mulch Landscape Buffers screening the Generator/Chiller Yard (North) & East Perimeter
    {
      type: "create_element",
      elementId: "site-slab-mulch-dc-north",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-civil-mulch",
      baseOffsetMm: -60,
      size: { thicknessMm: 520 },
      placement: { kind: "area", outline: [pt(110 * FT, 94 * FT), pt(252 * FT, 94 * FT), pt(252 * FT, 102 * FT), pt(110 * FT, 102 * FT)] },
    },
    {
      type: "create_element",
      elementId: "site-slab-mulch-dc-island",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-civil-mulch",
      baseOffsetMm: -60,
      size: { thicknessMm: 520 },
      placement: { kind: "area", outline: [pt(94 * FT, -10 * FT), pt(108 * FT, -10 * FT), pt(108 * FT, 40 * FT), pt(94 * FT, 40 * FT)] },
    },

    // Building B South Operations & Staff Parking Bay (22 stalls, 2 ADA) + East Loading Zone
    {
      type: "create_zone",
      zoneId: "parking-bay-dc-south",
      name: "Data Center South Operations Parking",
      purpose: SITE_LAYOUT_CLASS.parkingBay,
      outline: { levelId: "L1", outline: [pt(116 * FT, -32 * FT), pt(226 * FT, -32 * FT), pt(226 * FT, -14 * FT), pt(116 * FT, -14 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["parking-bay-dc-south"],
      values: { [SITE_LAYOUT_PARAM.stallType]: "mixed", [SITE_LAYOUT_PARAM.stallCount]: 22, [SITE_LAYOUT_PARAM.adaStallCount]: 2 },
    },
    // Open Space Buffers for East Campus Parcel (maintaining >= 20% campus open space)
    {
      type: "create_zone",
      zoneId: "open-space-campus-north",
      name: "Data Center North Equipment Screening Buffer",
      purpose: SITE_LAYOUT_CLASS.openSpace,
      outline: { levelId: "L1", outline: [pt(92 * FT, 92 * FT), pt(254 * FT, 92 * FT), pt(254 * FT, 102 * FT), pt(92 * FT, 102 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["open-space-campus-north"],
      values: { [SITE_LAYOUT_PARAM.openSpaceType]: "landscape_buffer" },
    },
    {
      type: "create_zone",
      zoneId: "open-space-campus-courtyard",
      name: "Central Campus Green Courtyard & Swale",
      purpose: SITE_LAYOUT_CLASS.openSpace,
      outline: { levelId: "L1", outline: [pt(92 * FT, -10 * FT), pt(110 * FT, -10 * FT), pt(110 * FT, 88 * FT), pt(92 * FT, 88 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["open-space-campus-courtyard"],
      values: { [SITE_LAYOUT_PARAM.openSpaceType]: "turf_lawn" },
    },
    // Safety Bollards protecting East Secure Loading Dock & North Generator Yard
    { type: "place_part", partId: "site-bol-3", typeId: "civil-site-bollard", levelId: "L1", discipline: "civil", position: pt(234 * FT, 59 * FT), offsetMm: -130, rotationDeg: 0, mark: "BOL-3" },
    { type: "place_part", partId: "site-bol-4", typeId: "civil-site-bollard", levelId: "L1", discipline: "civil", position: pt(234 * FT, 69 * FT), offsetMm: -130, rotationDeg: 0, mark: "BOL-4" },
    { type: "set_element_class", elementIds: ["site-bol-3", "site-bol-4"], classId: SITE_LAYOUT_CLASS.bollard },

    // Extended Campus 8" DIP Fire Main East to Building B (FH-2, PIV-2, FDC-2 @ EL -5.60', >= 4.1' cover!)
    { type: "place_part", partId: "cpiv-2", typeId: "civil-piv", levelId: "L1", discipline: "civil", position: pt(100 * FT, 49 * FT), offsetMm: Math.round(-5.60 * FT) + 1067, rotationDeg: 0, mark: "PIV-2" },
    { type: "place_part", partId: "cfh-2", typeId: "civil-fire-hydrant", levelId: "L1", discipline: "civil", position: pt(106 * FT, 45 * FT), offsetMm: Math.round(-5.60 * FT) + 1067, rotationDeg: -90, mark: "FH-2" },
    { type: "place_part", partId: "cfdc-2", typeId: "civil-fdc", levelId: "L1", discipline: "civil", position: pt(108 * FT, 56 * FT), offsetMm: Math.round(-5.60 * FT) + 1067, rotationDeg: 0, mark: "FDC-2" },
    { type: "set_parameters", id: "cfdc-2", scope: "instance", connectorDispositions: { out: { status: "future", reason: "Future Bldg B fire-water loop tie-in stub" } } },
    {
      type: "route_run",
      idPrefix: "fm-201",
      levelId: "L1",
      domain: "pipe",
      elevationMm: Math.round(-5.60 * FT),
      size: dipSize(8),
      system: fireSiteSys,
      from: { kind: "run_branch", segmentId: "fm-101b-s1" },
      points: [pt(70 * FT, 49 * FT), pt(70 * FT, 51 * FT), pt(96 * FT, 51 * FT), pt(96 * FT, 49 * FT)],
      to: { kind: "part", partId: "cpiv-2", connectorId: "in" },
    },
    {
      type: "route_run",
      idPrefix: "fm-202",
      levelId: "L1",
      domain: "pipe",
      elevationMm: Math.round(-5.60 * FT),
      size: dipSize(6),
      system: fireSiteSys,
      from: { kind: "part", partId: "cpiv-2", connectorId: "out" },
      points: [pt(106 * FT, 49 * FT)],
      to: { kind: "part", partId: "cfh-2", connectorId: "in" },
    },

    // Campus East & Generator-Yard Screening Trees & Shrubs (C-104 Unified Landscape Plan)
    ...([
      { id: "plant-dc-ev-1", typeId: "civil-tree-evergreen", x: 118, y: 98, z: -60, mark: "TO-4", bot: "Thuja standishii × plicata", com: "Green Giant Arborvitae", cat: "evergreen_tree", cal: 2.0, ht: 10, spr: 10, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-dc-ev-2", typeId: "civil-tree-evergreen", x: 134, y: 98, z: -60, mark: "TO-5", bot: "Thuja standishii × plicata", com: "Green Giant Arborvitae", cat: "evergreen_tree", cal: 2.0, ht: 10, spr: 10, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-dc-ev-3", typeId: "civil-tree-evergreen", x: 150, y: 98, z: -60, mark: "TO-6", bot: "Thuja standishii × plicata", com: "Green Giant Arborvitae", cat: "evergreen_tree", cal: 2.0, ht: 10, spr: 10, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-dc-ev-4", typeId: "civil-tree-evergreen", x: 166, y: 98, z: -60, mark: "TO-7", bot: "Thuja standishii × plicata", com: "Green Giant Arborvitae", cat: "evergreen_tree", cal: 2.0, ht: 10, spr: 10, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-dc-ev-5", typeId: "civil-tree-evergreen", x: 182, y: 98, z: -60, mark: "TO-8", bot: "Thuja standishii × plicata", com: "Green Giant Arborvitae", cat: "evergreen_tree", cal: 2.0, ht: 10, spr: 10, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-dc-ev-6", typeId: "civil-tree-evergreen", x: 198, y: 98, z: -60, mark: "TO-9", bot: "Thuja standishii × plicata", com: "Green Giant Arborvitae", cat: "evergreen_tree", cal: 2.0, ht: 10, spr: 10, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-dc-ev-7", typeId: "civil-tree-evergreen", x: 214, y: 98, z: -60, mark: "TO-10", bot: "Thuja standishii × plicata", com: "Green Giant Arborvitae", cat: "evergreen_tree", cal: 2.0, ht: 10, spr: 10, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-dc-ev-8", typeId: "civil-tree-evergreen", x: 230, y: 98, z: -60, mark: "TO-11", bot: "Thuja standishii × plicata", com: "Green Giant Arborvitae", cat: "evergreen_tree", cal: 2.0, ht: 10, spr: 10, qty: 1, cont: "B&B", role: "street_buffer" },
      // The mature 20 ft canopy must stay west of the DC2 exit discharge and its wall light.
      { id: "plant-dc-tr-1", typeId: "civil-tree-deciduous", x: 95, y: 2, z: -60, mark: "AR-3", bot: "Acer rubrum", com: "Red Maple", cat: "shade_tree", cal: 2.5, ht: 12, spr: 20, qty: 1, cont: "B&B", role: "interior_parking" },
      { id: "plant-dc-tr-2", typeId: "civil-tree-deciduous", x: 101, y: 26, z: -60, mark: "AR-4", bot: "Acer rubrum", com: "Red Maple", cat: "shade_tree", cal: 2.5, ht: 12, spr: 20, qty: 1, cont: "B&B", role: "interior_parking" },
      { id: "plant-dc-tr-3", typeId: "civil-tree-deciduous", x: 136, y: -33, z: -220, mark: "QR-8", bot: "Quercus rubra", com: "Northern Red Oak", cat: "shade_tree", cal: 2.5, ht: 12, spr: 25, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-dc-tr-4", typeId: "civil-tree-deciduous", x: 174, y: -33, z: -220, mark: "QR-9", bot: "Quercus rubra", com: "Northern Red Oak", cat: "shade_tree", cal: 2.5, ht: 12, spr: 25, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-dc-tr-5", typeId: "civil-tree-deciduous", x: 212, y: -33, z: -220, mark: "QR-10", bot: "Quercus rubra", com: "Northern Red Oak", cat: "shade_tree", cal: 2.5, ht: 12, spr: 25, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-dc-tr-6", typeId: "civil-tree-deciduous", x: 251, y: 20, z: -220, mark: "QR-11", bot: "Quercus rubra", com: "Northern Red Oak", cat: "shade_tree", cal: 2.5, ht: 12, spr: 25, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-dc-tr-7", typeId: "civil-tree-deciduous", x: 251, y: 60, z: -220, mark: "QR-12", bot: "Quercus rubra", com: "Northern Red Oak", cat: "shade_tree", cal: 2.5, ht: 12, spr: 25, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-dc-sh-1", typeId: "civil-shrub-mass", x: 146, y: -11, z: -130, mark: "IG-4", bot: "Ilex glabra", com: "Inkberry Holly", cat: "shrub", cal: 0, ht: 2.5, spr: 3, qty: 8, cont: "#3 Cont.", role: "foundation" },
      { id: "plant-dc-sh-2", typeId: "civil-shrub-mass", x: 196, y: -11, z: -130, mark: "IG-5", bot: "Ilex glabra", com: "Inkberry Holly", cat: "shrub", cal: 0, ht: 2.5, spr: 3, qty: 8, cont: "#3 Cont.", role: "foundation" },
    ] as const).flatMap((pl): Command[] => [
      { type: "place_part", partId: pl.id, typeId: pl.typeId, levelId: "L1", discipline: "civil", position: pt(pl.x * FT, pl.y * FT), offsetMm: pl.z, rotationDeg: 0, mark: pl.mark,
        values: { plant_height: pl.ht * FT, canopy_width: pl.spr * FT, ...(pl.cal > 0 ? { trunk_caliper: pl.cal * 25.4 } : {}) } },
      { type: "set_element_class", elementIds: [pl.id], classId: SITE_LAYOUT_CLASS.plant },
      {
        type: "set_element_values",
        elementIds: [pl.id],
        values: {
          [SITE_LAYOUT_PARAM.botanicalName]: pl.bot,
          [SITE_LAYOUT_PARAM.commonName]: pl.com,
          [SITE_LAYOUT_PARAM.plantCategory]: pl.cat,
          ...(pl.cal > 0 ? { [SITE_LAYOUT_PARAM.plantCaliperIn]: pl.cal } : {}),
          [SITE_LAYOUT_PARAM.plantHeightFt]: pl.ht,
          [SITE_LAYOUT_PARAM.plantSpreadFt]: pl.spr,
          [SITE_LAYOUT_PARAM.plantQuantity]: pl.qty,
          [SITE_LAYOUT_PARAM.plantContainer]: pl.cont,
          [SITE_LAYOUT_PARAM.landscapeRole]: pl.role,
        },
      },
    ]),

    // Exterior Dark-Sky Full-Cutoff LED Site Poles for Building B Parking, Campus Blvd & North Yard (all >= 20' inside parcel PL!)
    ...([
      { id: "ext-lp-8", typeId: "elec-site-pole-20ft-led", x: 102, y: -12, z: -130, rot: 270, mark: "LP-8", profile: "site_area_pole_type5_led" },
      { id: "ext-lp-9", typeId: "elec-site-pole-20ft-led", x: 140, y: -12, z: -130, rot: 270, mark: "LP-9", profile: "site_area_pole_type5_led" },
      { id: "ext-lp-10", typeId: "elec-site-pole-20ft-led", x: 180, y: -12, z: -130, rot: 270, mark: "LP-10", profile: "site_area_pole_type5_led" },
      { id: "ext-lp-11", typeId: "elec-site-pole-20ft-led", x: 220, y: -12, z: -130, rot: 270, mark: "LP-11", profile: "site_area_pole_type5_led" },
      { id: "ext-lp-12", typeId: "elec-site-pole-20ft-led", x: 102, y: 42, z: -130, rot: 180, mark: "LP-12", profile: "site_area_pole_type5_led" },
      { id: "ext-lp-13", typeId: "elec-site-pole-20ft-led", x: 102, y: 78, z: -130, rot: 180, mark: "LP-13", profile: "site_area_pole_type5_led" },
      { id: "ext-lp-14", typeId: "elec-site-pole-20ft-led", x: 234, y: 26, z: -130, rot: 0, mark: "LP-14", profile: "site_area_pole_type5_led" },
    ] as const).flatMap((lum): Command[] => [
      {
        type: "place_part",
        partId: lum.id,
        typeId: lum.typeId,
        levelId: "L1",
        discipline: "electrical",
        position: pt(lum.x * FT, lum.y * FT),
        offsetMm: lum.z,
        rotationDeg: lum.rot,
        mark: lum.mark,
        values: {
          "electrical.photometric_profile": lum.profile,
          "electrical.exterior_luminaire": true,
        },
      },
    ]),
  ];

  const coolingBasisDigest = payloadDigest(utf8Bytes("campus-b:cooling-basis-pdf:rev1"));
  const coolingSheetDigest = payloadDigest(utf8Bytes("campus-b:cooling-loads-xlsx:rev1"));
  const geotechScanDigest = payloadDigest(utf8Bytes("campus-b:geotech-boring-scan-png:rev1"));

  // Keep the overhead routes sized on paper. Label source equipment with
  // live tags instead of printing every tap and fiber ID over its rack.
  const routingLabels = {
    part_marks: { visible: false }, space_labels: { visible: false }, opening_tags: { visible: false },
    "struct.footing": { visible: false }, lighting_fixtures: { visible: false },
  } as const;
  const rackCommands = rackPower(equipmentCmds);
  // The floor plan cuts below the overhead drops. Keep the rack marks on that
  // plan and the tap and fiber terminations on the overhead routing plan.
  const overhead = rackCommands.flatMap(c => c.type === "batch_edits" ? c.commands.flatMap(edit =>
    edit.type === "place_part" && (edit.typeId === RACK_TAP.id || edit.typeId === RACK_FIBER.id) ? [edit.partId] : [],
  ) : []);
  const equipmentMarks = equipmentCmds.flatMap((cmd): Command[] => {
    if (cmd.type !== "place_part") return [];
    const electrical = [DC_SWITCHBOARD_4000A, DC_UPS_1000KVA, DC_GENERATOR_2MW, DC_TRANSFORMER_2500KVA].some(t => t.id === cmd.typeId);
    const mechanical = [DC_CRAH_UNIT, DC_CDU_LIQUID, DC_CHILLER_AIR].some(t => t.id === cmd.typeId);
    if (!electrical && !mechanical) return [];
    return [{
      type: "add_drawing_item", shape: "tag", itemId: "tag-plant-" + cmd.partId,
      ownerId: electrical ? "view-data-hall-electrical" : "view-data-hall-mechanical",
      points: [pt(cmd.position.x, cmd.position.y + 4 * FT)],
      tag: { elementId: cmd.partId, template: "mark", textSizeMm: 2, leader: false, mask: true },
    }];
  });
  return [
    // Register hall equipment and project power and data terminations
    {
      type: "save_part_types",
      types: [...SHOWCASE_DATA_HALL_PART_TYPES, RACK_XFMR, RACK_RPP, RACK_TAP, RACK_FIBER].map((p) => ({ typeId: p.id, definition: p.definition })),
    },

    // Design Phase 2 (Building B Data Center) + Unified 4D Construction Stages & Milestones (all Gantt CPM edge cases!)
    { type: "create_phase", phaseId: "phase-2-data-center", name: "Campus Phase 2 — Building B Tier III Data Center", after: "phase-new" },
    { type: "create_phase", phaseId: "phase-3-future-expansion", name: "Campus Phase 3 — Future Data Hall 02 Expansion", after: "phase-2-data-center" },
    // Enrich Site E&SC stages with baseline, recorded % complete, and FS +5d stabilization lag
    { type: "edit_construction_stage", stageId: "esc-stage-1", baselineStart: "2026-04-01", baselineFinish: "2026-06-15", percentComplete: 100 },
    { type: "edit_construction_stage", stageId: "esc-stage-2", plannedStart: "2026-06-20", plannedFinish: "2026-09-30", baselineStart: "2026-06-20", baselineFinish: "2026-09-30", percentComplete: 65, dependencies: [{ predecessorId: "esc-stage-1", type: "FS", lagDays: 5 }] },
    // Parallel non-critical Building A track with positive float (+35d+) and ahead of baseline (-5d)
    { type: "add_construction_stage", stageId: "stage-campus-a-fitout", name: "Building A — Studio Interior Fit-Out & Commissioning (Parallel)", order: 3, phaseId: "phase-new", plannedStart: "2026-07-05", plannedFinish: "2026-10-15", baselineStart: "2026-07-05", baselineFinish: "2026-10-20", percentComplete: 35, dependencies: [{ predecessorId: "esc-stage-2", type: "SS", lagDays: 15 }] },
    // Critical Path Building B Shell, Dry-In Milestone, Fast-Tracked Split & Slipped 2N MEP, FF Commissioning, Handover Milestone, and Unscheduled Future Stage
    { type: "add_construction_stage", stageId: "stage-campus-b-shell", name: "Campus Phase 2A — Building B Data Center Shell, Framing & Yard", order: 4, phaseId: "phase-2-data-center", plannedStart: "2026-10-01", plannedFinish: "2026-12-15", baselineStart: "2026-10-01", baselineFinish: "2026-12-15", percentComplete: 25, dependencies: [{ predecessorId: "esc-stage-2", type: "FS", lagDays: 1 }] },
    { type: "add_construction_stage", stageId: "ms-campus-dry-in", name: "Milestone — Building B Weathertight Dry-In & Draw", kind: "milestone", order: 5, phaseId: "phase-2-data-center", plannedStart: "2026-12-15", plannedFinish: "2026-12-15", baselineStart: "2026-12-15", baselineFinish: "2026-12-15", dependencies: [{ predecessorId: "stage-campus-b-shell", type: "FS" }] },
    {
      type: "add_construction_stage",
      stageId: "stage-campus-b-mep",
      name: "Campus Phase 2B — Building B 2N Electrical, Trays, Busways & Cooling",
      order: 6,
      phaseId: "phase-2-data-center",
      plannedStart: "2026-12-01",
      plannedFinish: "2027-02-15",
      baselineStart: "2026-12-01",
      baselineFinish: "2027-02-03",
      percentComplete: 10,
      dependencies: [{ predecessorId: "stage-campus-b-shell", type: "FS", lagDays: -14 }],
      segments: [
        { start: "2026-12-01", finish: "2027-01-05", label: "2N Busway & Tray Rough-In" },
        { start: "2027-01-16", finish: "2027-02-15", label: "Post-CRAH Submittal Tie-In" },
      ],
    },
    { type: "add_construction_stage", stageId: "stage-campus-b-cx", name: "Campus Phase 2C — Tier III L4 Commissioning & IST", order: 7, phaseId: "phase-2-data-center", plannedStart: "2027-01-25", plannedFinish: "2027-03-05", baselineStart: "2027-01-20", baselineFinish: "2027-02-24", percentComplete: 0, dependencies: [{ predecessorId: "stage-campus-b-mep", type: "FF", lagDays: 18 }, { predecessorId: "ms-campus-dry-in", type: "FS" }] },
    { type: "add_construction_stage", stageId: "ms-campus-handover", name: "Milestone — Campus Substantial Completion & Turnover", kind: "milestone", order: 8, phaseId: "phase-2-data-center", plannedStart: "2027-03-05", plannedFinish: "2027-03-05", baselineStart: "2027-02-24", baselineFinish: "2027-02-24", dependencies: [{ predecessorId: "stage-campus-b-cx", type: "FS" }] },
    { type: "add_construction_stage", stageId: "stage-campus-phase3-future", name: "Phase 3 — Data Hall 02 Build-Out (Unscheduled)", order: 9, phaseId: "phase-3-future-expansion" },

    // Live Campus Quantity Takeoff Schedule (grouped by CSI MasterFormat cost code & construction stage; supports "Price with…"!)
    {
      type: "create_view",
      viewId: "view-sched-campus-takeoff",
      name: "Campus Quantity Takeoff (QTO by Cost Code & Stage)",
      viewType: "schedule",
      props: { discipline: "general", scheduleV2: showcaseTakeoffSchedule("Campus Quantity Takeoff (QTO by Cost Code & Stage)") },
    },

    // Architectural Data Center Exterior Wall Types (Fluted Precast, Natural Cedar, Weathered Corten, Charcoal Metal — ASHRAE 90.1 CZ4A insulated thermal-mass assemblies)
    { type: "create_element_type", typeId: "type-wall-dc-precast", name: "Exterior Wall — Fluted Architectural Precast Concrete", forKinds: ["wall"], values: { "material.id": "architecture.fluted_precast", "architecture.is_external": true, "architecture.wall_function": "EXTERIOR", "architecture.thermal_transmittance": 0.22, "architecture.r_value": 4.38 } },
    { type: "create_element_type", typeId: "type-wall-dc-cedar", name: "Exterior Wall — Warm Natural Cedar Architectural Cladding", forKinds: ["wall"], values: { "material.id": "architecture.cedar_siding", "architecture.is_external": true, "architecture.wall_function": "EXTERIOR", "architecture.thermal_transmittance": 0.23, "architecture.r_value": 4.18 } },
    { type: "create_element_type", typeId: "type-wall-dc-corten", name: "Exterior Wall — Weathered Corten Architectural Steel", forKinds: ["wall"], values: { "material.id": "architecture.corten_steel", "architecture.is_external": true, "architecture.wall_function": "EXTERIOR", "architecture.thermal_transmittance": 0.23, "architecture.r_value": 4.18 } },
    { type: "create_element_type", typeId: "type-wall-dc-charcoal", name: "Exterior Wall — Charcoal Matte Metal Portal Cladding", forKinds: ["wall"], values: { "material.id": "architecture.charcoal_metal", "architecture.is_external": true, "architecture.wall_function": "EXTERIOR", "architecture.thermal_transmittance": 0.23, "architecture.r_value": 4.18 } },
    { type: "create_element_type", typeId: "type-slab-dc-canopy", name: "Architectural Entry Canopy — Dark Bronze Metal", forKinds: ["slab"], values: { "material.id": "architecture.bronze_mullion" } },
    { type: "create_element_type", typeId: "type-slab-dc-sog", name: 'Data Hall Ground Slab — Reinforced Concrete (R-10 Perim.)', forKinds: ["slab"], values: { "material.id": "architecture.concrete_slab", "architecture.thermal_transmittance": 0.42, "architecture.r_value": 1.76 } },

    // Building B Slabs, Honed Limestone Entry Plaza, Cantilevered Dark-Bronze Entry Canopy & Outdoor Yard Pad
    {
      type: "create_element",
      elementId: "slab-dh-l1",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-dc-sog",
      placement: { kind: "area", outline: [pt(DC_X0 - HALF_EXT, DC_Y0 - HALF_EXT), pt(DC_X1 + HALF_EXT, DC_Y0 - HALF_EXT), pt(DC_X1 + HALF_EXT, DC_Y1 + HALF_EXT), pt(DC_X0 - HALF_EXT, DC_Y1 + HALF_EXT)] },
      size: { thicknessMm: matThicknessMm },
    },
    {
      type: "create_element",
      elementId: "slab-dh-plaza",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-limestone",
      baseOffsetMm: -20,
      placement: { kind: "area", outline: [pt(152 * FT, -12 * FT), pt(186 * FT, -12 * FT), pt(186 * FT, DC_Y0 - HALF_EXT), pt(152 * FT, DC_Y0 - HALF_EXT)] },
      size: { thicknessMm: Math.round(6 * IN) },
    },
    {
      type: "create_element",
      elementId: "slab-dh-canopy",
      levelId: "L2",
      kind: "slab",
      typeId: "type-slab-dc-canopy",
      baseOffsetMm: Math.round(6 * IN),
      placement: { kind: "area", outline: [pt(156 * FT, -11.5 * FT), pt(180 * FT, -11.5 * FT), pt(180 * FT, DC_Y0 + HALF_EXT), pt(156 * FT, DC_Y0 + HALF_EXT)] },
      size: { thicknessMm: Math.round(10 * IN) },
    },
    {
      type: "create_element",
      elementId: "slab-dh-yard",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-concrete",
      baseOffsetMm: -80,
      placement: { kind: "area", outline: [pt(DC_X0, DC_Y1 + HALF_EXT), pt(DC_X1, DC_Y1 + HALF_EXT), pt(DC_X1, 93 * FT), pt(DC_X0, 93 * FT)] },
      size: { thicknessMm: yardThicknessMm },
    },
    {
      type: "create_element",
      elementId: "deck-dh-roof",
      levelId: "L2",
      kind: "slab",
      typeId: "type-slab-concrete",
      placement: { kind: "area", outline: [pt(DC_X0, DC_Y0), pt(DC_X1, DC_Y0), pt(DC_X1, DC_Y1), pt(DC_X0, DC_Y1)] },
      size: { thicknessMm: Math.round(4 * IN) },
    },
    { type: "set_element_values", elementIds: ["deck-dh-roof"], values: { "structural.deck_use": ROOF_ORDINARY_USE } },
    {
      type: "create_element",
      elementId: "roof-dh-flat",
      levelId: "L2",
      kind: "architecture.roof",
      name: "Building B Data Center Flat TPO Roof",
      placement: {
        kind: "area",
        outline: [
          pt(DC_X0 + HALF_EXT, DC_Y0 + HALF_EXT),
          pt(DC_X1 - HALF_EXT, DC_Y0 + HALF_EXT),
          pt(DC_X1 - HALF_EXT, DC_Y1 - HALF_EXT),
          pt(DC_X0 + HALF_EXT, DC_Y1 - HALF_EXT),
        ],
      },
      values: {
        "architecture.roof_form": "flat",
        "architecture.roof_pitch_deg": 0,
        "architecture.roof_eave_overhang_mm": 0,
        "architecture.roof_thickness_mm": 220,
        "architecture.roof_base_offset_mm": 0,
      },
    } as unknown as Command,

    // Grids, Columns, Foundations & Structural Steel Framing
    ...gridCmds,
    ...structCmds,

    // Building B Multi-Material Architectural Exterior Envelope (Fluted Precast Piers, Warm Cedar Bays, Weathered Corten Accent & Charcoal Portal)
    // South Hero Facade (y = -4'): Fluted Precast | Cedar + Fins | Precast | Charcoal Glazed Portal | Corten Accent | Cedar + Fins | Precast | Charcoal Glazed NOC Corner
    dcWall("w-dh-s-pier-w", "L1", DC_X0, DC_Y0, 120 * FT, DC_Y0, EXT_T + 100, H1 + Math.round(1.5 * FT), "type-wall-dc-precast"),
    dcWall("w-dh-s-cedar-1", "L1", 120 * FT, DC_Y0, 152 * FT, DC_Y0, EXT_T, H1, "type-wall-dc-cedar"),
    dcWall("w-dh-s-pier-m1", "L1", 152 * FT, DC_Y0, 160 * FT, DC_Y0, EXT_T + 100, H1 + Math.round(1.5 * FT), "type-wall-dc-precast"),
    dcWall("w-dh-s", "L1", 160 * FT, DC_Y0, 176 * FT, DC_Y0, EXT_T, H1, "type-wall-dc-charcoal"),
    dcWall("w-dh-s-corten", "L1", 176 * FT, DC_Y0, 184 * FT, DC_Y0, EXT_T + 100, H1 + Math.round(1.5 * FT), "type-wall-dc-corten"),
    dcWall("w-dh-s-cedar-2", "L1", 184 * FT, DC_Y0, 206 * FT, DC_Y0, EXT_T, H1, "type-wall-dc-cedar"),
    dcWall("w-dh-s-pier-e", "L1", 206 * FT, DC_Y0, 212 * FT, DC_Y0, EXT_T + 100, H1 + Math.round(1.5 * FT), "type-wall-dc-precast"),
    dcWall("w-dh-s-noc", "L1", 212 * FT, DC_Y0, DC_X1, DC_Y0, EXT_T, H1, "type-wall-dc-charcoal"),
    // North, West Courtyard & East Ops/Dock Exterior Walls
    dcWall("w-dh-n", "L1", DC_X0, DC_Y1, DC_X1, DC_Y1, EXT_T, H1, "type-wall-dc-precast"),
    dcWall("w-dh-w", "L1", DC_X0, DC_Y0, DC_X0, 52 * FT, EXT_T, H1, "type-wall-dc-cedar"),
    dcWall("w-dh-w-north", "L1", DC_X0, 52 * FT, DC_X0, DC_Y1, EXT_T, H1, "type-wall-dc-precast"),
    dcWall("w-dh-e-noc", "L1", DC_X1, DC_Y0, DC_X1, 52 * FT, EXT_T, H1, "type-wall-dc-charcoal"),
    dcWall("w-dh-e", "L1", DC_X1, 52 * FT, DC_X1, DC_Y1, EXT_T, H1, "type-wall-dc-precast"),
    // East-West spine separating North Electrical/Mechanical Gallery (y=52..76) from South Data Halls (y=-4..52)
    dcWall("w-dh-gallery", "L1", DC_X0, 52 * FT, DC_X1, 52 * FT, CORE_T, H1, "type-wall-cmu"),
    // North Gallery partitions (Elec A | Mech Plant | Elec B | Loading Dock)
    dcWall("w-dh-elec-a", "L1", 140 * FT, 52 * FT, 140 * FT, DC_Y1, CORE_T, H1, "type-wall-cmu"),
    dcWall("w-dh-elec-b", "L1", 184 * FT, 52 * FT, 184 * FT, DC_Y1, CORE_T, H1, "type-wall-cmu"),
    dcWall("w-dh-ops-w", "L1", 212 * FT, DC_Y0, 212 * FT, DC_Y1, CORE_T, H1, "type-wall-cmu"),
    // Central MMR / Security Mantrap spine between Data Hall 01 & Data Hall 02
    dcWall("w-dh-mmr-w", "L1", 160 * FT, DC_Y0, 160 * FT, 52 * FT, CORE_T, H1, "type-wall-cmu"),
    dcWall("w-dh-mmr-e", "L1", 176 * FT, DC_Y0, 176 * FT, 52 * FT, CORE_T, H1, "type-wall-cmu"),
    dcWall("w-dh-mmr-s", "L1", 160 * FT, 24 * FT, 176 * FT, 24 * FT, CORE_T, H1, "type-wall-cmu"),
    // NOC / Ops Office divider
    dcWall("w-dh-noc-s", "L1", 212 * FT, 24 * FT, DC_X1, 24 * FT, CORE_T, H1, "type-wall-cmu"),
    // Crisp Charcoal Matte Metal Roof Parapets (3'-6" tall) + Stepped Weathered Corten Mechanical Penthouse Screen (6'-0" tall)
    dcWall("w-dh-para-s", "L2", DC_X0, DC_Y0, DC_X1, DC_Y0, EXT_T, PARAPET_H, "type-wall-dc-charcoal"),
    dcWall("w-dh-para-n", "L2", DC_X0, DC_Y1, DC_X1, DC_Y1, EXT_T, PARAPET_H, "type-wall-dc-charcoal"),
    dcWall("w-dh-para-w", "L2", DC_X0, DC_Y0, DC_X0, DC_Y1, EXT_T, PARAPET_H, "type-wall-dc-charcoal"),
    dcWall("w-dh-para-e", "L2", DC_X1, DC_Y0, DC_X1, DC_Y1, EXT_T, PARAPET_H, "type-wall-dc-charcoal"),
    dcWall("w-dh-screen-s", "L2", 120 * FT, 54 * FT, 224 * FT, 54 * FT, Math.round(6 * IN), Math.round(6.5 * FT), "type-wall-dc-corten"),
    dcWall("w-dh-screen-n", "L2", 120 * FT, 74 * FT, 224 * FT, 74 * FT, Math.round(6 * IN), Math.round(6.5 * FT), "type-wall-dc-corten"),
    dcWall("w-dh-screen-w", "L2", 120 * FT, 54 * FT, 120 * FT, 74 * FT, Math.round(6 * IN), Math.round(6.5 * FT), "type-wall-dc-corten"),
    dcWall("w-dh-screen-e", "L2", 224 * FT, 54 * FT, 224 * FT, 74 * FT, Math.round(6 * IN), Math.round(6.5 * FT), "type-wall-dc-corten"),
    // Architectural Acoustic Yard Screen Wall framing North Generator / Transformer / Chiller Yard behind Evergreen Buffer
    dcWall("w-dh-yard-n", "L1", DC_X0, 93 * FT, DC_X1, 93 * FT, Math.round(8 * IN), Math.round(8.5 * FT), "type-wall-dc-precast"),
    dcWall("w-dh-yard-w", "L1", DC_X0, DC_Y1, DC_X0, 93 * FT, Math.round(8 * IN), Math.round(8.5 * FT), "type-wall-dc-charcoal"),
    dcWall("w-dh-yard-e", "L1", DC_X1, DC_Y1, DC_X1, 93 * FT, Math.round(8 * IN), Math.round(8.5 * FT), "type-wall-dc-charcoal"),

    // Exterior & Interior Doors + Full-Height Architectural Curtain-Wall Glazing (Lobby Portal & NOC/Office Corner)
    ...dcDoor("d-dh-101", "w-dh-s", 8 * FT, 4 * FT, 8 * FT, "DC1", { "architecture.door_operation": "SINGLE_SWING_RIGHT", "host.side": 1 }),
    ...dcDoor("d-dh-102", "w-dh-w", 14 * FT, 4 * FT, 8 * FT, "DC2", { "architecture.door_operation": "SINGLE_SWING_RIGHT", "host.side": 1 }),
    ...dcDoor("d-dh-103", "w-dh-e", 16 * FT, 10 * FT, 10 * FT, "DC3", { "architecture.door_operation": "DOUBLE_DOOR_SINGLE_SWING", "host.side": 1 }),
    ...dcDoor("d-dh-104", "w-dh-s-noc", 10 * FT, 3.5 * FT, 7 * FT, "DC4", { "architecture.door_operation": "SINGLE_SWING_LEFT", "host.side": 1 }),
    ...dcDoor("d-dh-105", "w-dh-mmr-w", 16 * FT, 6 * FT, 8 * FT, "DC5", { "architecture.door_operation": "DOUBLE_DOOR_SINGLE_SWING", "host.side": 1 }),
    ...dcDoor("d-dh-106", "w-dh-mmr-e", 16 * FT, 6 * FT, 8 * FT, "DC6", { "architecture.door_operation": "DOUBLE_DOOR_SINGLE_SWING", "host.side": 1 }),
    ...dcDoor("d-dh-107", "w-dh-mmr-s", 8 * FT, 4 * FT, 8 * FT, "DC7", { "architecture.door_operation": "SINGLE_SWING_RIGHT", "host.side": 1 }),
    ...dcDoor("d-dh-108", "w-dh-ops-w", 40 * FT, 4 * FT, 8 * FT, "DC8", { "architecture.door_operation": "SINGLE_SWING_LEFT", "host.side": 1 }),
    {
      type: "add_architecture",
      levelId: "L1",
      walls: [],
      rooms: [],
      casework: [],
      openings: [
        // Entry Portal side glazing flanking Mantrap door DC1
        { openingId: "win-dh-lobby-w", wallId: "w-dh-s", kind: "window", offsetMm: Math.round(3 * FT), widthMm: Math.round(4 * FT), heightMm: Math.round(9.5 * FT), mark: "WDC-1" },
        { openingId: "win-dh-lobby-e", wallId: "w-dh-s", kind: "window", offsetMm: Math.round(13 * FT), widthMm: Math.round(4 * FT), heightMm: Math.round(9.5 * FT), mark: "WDC-2" },
        // South & East Architectural Curtain-Wall Glazing for NOC & Ops Office Corner
        { openingId: "win-dh-noc-s1", wallId: "w-dh-s-noc", kind: "window", offsetMm: Math.round(4 * FT), widthMm: Math.round(6 * FT), heightMm: Math.round(9 * FT), mark: "WDC-3" },
        { openingId: "win-dh-noc-s2", wallId: "w-dh-s-noc", kind: "window", offsetMm: Math.round(16 * FT), widthMm: Math.round(6 * FT), heightMm: Math.round(9 * FT), mark: "WDC-4" },
        { openingId: "win-dh-noc-e1", wallId: "w-dh-e-noc", kind: "window", offsetMm: Math.round(14 * FT), widthMm: Math.round(18 * FT), heightMm: Math.round(9 * FT), mark: "WDC-5" },
        { openingId: "win-dh-noc-e2", wallId: "w-dh-e-noc", kind: "window", offsetMm: Math.round(40 * FT), widthMm: Math.round(18 * FT), heightMm: Math.round(9 * FT), mark: "WDC-6" },
      ],
    },
    {
      type: "set_element_values",
      elementIds: ["win-dh-lobby-w", "win-dh-lobby-e", "win-dh-noc-s1", "win-dh-noc-s2", "win-dh-noc-e1", "win-dh-noc-e2"],
      // The sill the model reads is opening.sill_mm (else 900 mm). At 1 ft the 9 ft
      // glazing heads out at the NOC and office's 10 ft ceilings instead of above them.
      values: { "architecture.window_partitioning": "TRIPLE_PANEL_VERTICAL", [OPENING_SILL_KEY]: Math.round(1.0 * FT), "material.id": "architecture.bronze_mullion" },
    },

    // 10 Real Mission-Critical Data Center Program Spaces
    {
      type: "create_space",
      spaces: [
        { spaceId: "sp-210", levelId: "L1", number: "210", name: "ELEC ROOM A (2N)", use: storageUse, ceilingHeightMm: 3353, outline: [pt(112 * FT, 52 * FT), pt(140 * FT, 52 * FT), pt(140 * FT, 76 * FT), pt(112 * FT, 76 * FT)] },
        { spaceId: "sp-211", levelId: "L1", number: "211", name: "MECHANICAL / COOLING PLANT", use: storageUse, ceilingHeightMm: 3353, outline: [pt(140 * FT, 52 * FT), pt(184 * FT, 52 * FT), pt(184 * FT, 76 * FT), pt(140 * FT, 76 * FT)] },
        { spaceId: "sp-212", levelId: "L1", number: "212", name: "ELEC ROOM B (2N)", use: storageUse, ceilingHeightMm: 3353, outline: [pt(184 * FT, 52 * FT), pt(212 * FT, 52 * FT), pt(212 * FT, 76 * FT), pt(184 * FT, 76 * FT)] },
        { spaceId: "sp-213", levelId: "L1", number: "213", name: "SECURE LOADING & STAGING", use: storageUse, ceilingHeightMm: 3353, outline: [pt(212 * FT, 52 * FT), pt(232 * FT, 52 * FT), pt(232 * FT, 76 * FT), pt(212 * FT, 76 * FT)] },
        { spaceId: "sp-214", levelId: "L1", number: "214", name: "DATA HALL 01 (WEST POD)", use: storageUse, ceilingHeightMm: 3353, outline: [pt(112 * FT, -4 * FT), pt(160 * FT, -4 * FT), pt(160 * FT, 52 * FT), pt(112 * FT, 52 * FT)] },
        { spaceId: "sp-215", levelId: "L1", number: "215", name: "MMR / NETPOP", use: storageUse, ceilingHeightMm: 3353, outline: [pt(160 * FT, 24 * FT), pt(176 * FT, 24 * FT), pt(176 * FT, 52 * FT), pt(160 * FT, 52 * FT)] },
        { spaceId: "sp-216", levelId: "L1", number: "216", name: "SECURITY MANTRAP", use: storageUse, ceilingHeightMm: 3353, outline: [pt(160 * FT, -4 * FT), pt(176 * FT, -4 * FT), pt(176 * FT, 24 * FT), pt(160 * FT, 24 * FT)] },
        { spaceId: "sp-217", levelId: "L1", number: "217", name: "DATA HALL 02 (EAST POD)", use: storageUse, ceilingHeightMm: 3353, outline: [pt(176 * FT, -4 * FT), pt(212 * FT, -4 * FT), pt(212 * FT, 52 * FT), pt(176 * FT, 52 * FT)] },
        { spaceId: "sp-218", levelId: "L1", number: "218", name: "NOC / OPERATIONS CENTER", use: officeUse, ceilingHeightMm: 3048, outline: [pt(212 * FT, 24 * FT), pt(232 * FT, 24 * FT), pt(232 * FT, 52 * FT), pt(212 * FT, 52 * FT)] },
      ],
    },

    // A-103. Keep office 219's identity, use and ceiling height. Trace its
    // inside faces and split the lit room without adding another enclosure.
    // The wall below the slab does not divide the office above it.
    { type: "create_element", elementId: "w-dh-office-stem", levelId: "L1", kind: "wall",
      placement: { kind: "line", start: pt(222 * FT, DC_Y0), end: pt(222 * FT, 24 * FT) },
      baseOffsetMm: -600, size: { thicknessMm: 250, heightMm: 450 } },
    { type: "place_space_in_walls", levelId: "L1", spaceId: "sp-219", number: "219", name: "OPS OFFICE & BREAK", use: officeUse, seed: pt(217 * FT, 8 * FT) },
    { type: "edit_space", spaceId: "sp-219", ceilingHeightMm: 3048 },
    { type: "split_space", spaceId: "sp-219", separatorId: "sp-219-line", childIds: ["sp-219a", "sp-219b"],
      line: { start: pt(211 * FT, 10 * FT), end: pt(233 * FT, 10 * FT) } },
    { type: "create_zone", zoneId: "dc-zone-219-lights", name: "219 office and break lights", purpose: "lighting_control", spaceIds: ["sp-219a", "sp-219b"] },

    // All 48 IT Racks + 2N Switchboards/UPS/Batteries + CRAHs/CDUs + NOC + Outdoor Generators/Transformers/Chillers
    ...equipmentCmds,

    // E-201 distinguishes the designer's declaration on this instance from its three type-recognized peers.
    { type: "set_element_values", elementIds: ["dc-ups-a1"], values: { "electrical.standby_role": "ups" } },
    // Keep wiring on the part and assign the electrical pack ratings after placement.
    ...luminaires,
    ...sconces,
    {
      type: "set_element_values",
      elementIds: luminaires.map((light) => light.partId),
      values: { ...demoBattery, "electrical.photometric_profile": "troffer_2x4_led", "electrical.emergency_lumens": 1400 },
    },
    {
      type: "set_element_values",
      elementIds: sconces.map((light) => light.partId),
      values: { ...demoBattery, "electrical.photometric_profile": "exterior_wall_pack_led", "electrical.emergency_lumens": 1200 },
    },

    // Full Multi-Row Overhead Data Hall MEP Routes (Cable Tray Grid, 2N Busway A/B, Liquid Cooling Supply/Return)
    ...runs.map(({ prefix, elevationMm, points, ...spec }): Route => ({
      type: "route_run",
      ...spec,
      idPrefix: `show-hall-${prefix}`,
      levelId: "L1",
      elevationMm,
      points: [...points],
    })),

    ...rackCommands,

    // Unified Campus Civil Drives, Parking, Loading Apron, Fire Main Extension, Landscaping & Dark-Sky Site Poles
    ...campusCivilCmds,

    // Assign Building B shell, framing & yard to Phase 2A construction stage
    { type: "set_construction_stage", elementIds: shellStageIds, stageId: "stage-campus-b-shell" },

    // Verified DocumentEvidenceAnchor Provenance Determinations on Building B (PR #479 unified)
    {
      type: "record_determination",
      determinationId: "det-campus-b-cooling",
      subject: { kind: "element", id: "show-hall-supply" },
      key: "data_hall_cooling_separation",
      value: '4" Main / 2" Row Liquid Cooling Headers @ 8\'-2" / 8\'-9.5" below 9\'-6" Open Cable Tray Grid & 10\'-4" 2N Busways A/B',
      reasoning: "Maintains vertical wet-below-electrical separation between chilled-water / liquid-cooling headers and overhead open data cable tray grid & 2N enclosed busways across Data Hall 01 and Data Hall 02.",
      publicNote: "Vertical stratification keeps liquid cooling piping cleanly below open data cable tray and 2N busway envelopes across both 1 MW Data Halls.",
      decidedBy: "K. Engineer, PE",
      decidedAt: "2026-12-04T18:00:00Z",
      confidence: "high",
      inputs: [
        {
          key: "cooling_basis_pdf",
          value: "45 deg F supply / 57 deg F return (2× 250T Chillers + 2× 600 kW CDUs)",
          evidence: {
            assetRef: "campus-b-cooling-basis.pdf",
            digest: coolingBasisDigest,
            reading: "direct",
            locator: { kind: "pdf_page", page: 4, region: { left: 0.12, top: 0.2, right: 0.84, bottom: 0.42 } },
          },
        },
        {
          key: "rack_load_schedule",
          value: 960,
          unit: "kW",
          evidence: {
            assetRef: "campus-b-cooling-loads.xlsx",
            digest: coolingSheetDigest,
            reading: "direct",
            locator: { kind: "worksheet_cells", sheet: "CoolingLoads", range: "B4:E12" },
          },
        },
      ],
    },
    {
      type: "record_determination",
      determinationId: "det-campus-b-slab-ocr-draft",
      subject: { kind: "element", id: "slab-dh-l1" },
      key: "data_hall_slab_bearing_draft",
      value: "4,000 psf allowable bearing for 2 MW generator & 48-rack mat slab (OCR pending PE verification)",
      reasoning: "Draft reading extracted from scanned geotechnical boring log; awaiting PE direct verification before promotion.",
      publicNote: "Pending OCR verification against signed geotechnical report.",
      decidedBy: "MutinyBIM Intake Agent",
      decidedAt: "2026-12-04T18:10:00Z",
      status: "draft",
      confidence: "low",
      inputs: [
        {
          key: "geotech_scan_bearing",
          value: 4000,
          unit: "psf",
          evidence: {
            assetRef: "campus-b-geotech-boring-scan.png",
            digest: geotechScanDigest,
            reading: "ocr_pending",
            locator: { kind: "image_region", region: { left: 0.15, top: 0.55, right: 0.72, bottom: 0.68 } },
          },
        },
      ],
    },

    // =========================================================================
    // CAMPUS DATA CENTER DELIVERABLE SHEETS: A-151, S-151, E-152, M-152
    // =========================================================================
    // Sheet A-151: Building B Tier III Data Center Architectural & Equipment Yard Plan + Campus Overview
    {
      type: "create_view",
      viewId: "view-plan-dh-l1",
      name: "Building B — Tier III Data Center Floor Plan & Equipment Yard",
      viewType: "floor_plan",
      crop: { min: pt(DC_X0 - 8 * FT, DC_Y0 - 10 * FT), max: pt(DC_X1 + 10 * FT, 98 * FT) },
      props: { level: "Level 1", scale: 120, cutHeightMm: 1400, discipline: "architecture", phaseId: "phase-2-data-center",
        hiddenElementIds: overhead, showClearanceLabels: false,
        categoryOverrides: { run_labels: { visible: false }, opening_tags: { visible: false }, "struct.footing": { visible: false }, lighting_fixtures: { visible: false } } },
    },
    {
      type: "create_view",
      viewId: "view-campus-overview",
      name: "Unified Campus Overall Plan (Building A Studio + Building B Data Center)",
      viewType: "floor_plan",
      crop: { min: pt(-48 * FT, -40 * FT), max: pt(260 * FT, 108 * FT) },
      props: { level: "Level 1", scale: 360, cutHeightMm: 1400, discipline: "architecture", ...CAMPUS_KEY_PLAN, phaseId: "phase-2-data-center", phaseFilterId: "pf-complete" },
    },
    { type: "create_sheet", sheetId: "sheet-a151", number: "A-151", name: "BUILDING B — TIER III DATA CENTER PLAN & CAMPUS CONTEXT", discipline: "architecture", group: "Architectural", sortOrder: 151 },
    { type: "place_viewport", viewportId: "vp-plan-dh-l1", sheetId: "sheet-a151", viewId: "view-plan-dh-l1", center: { x: 255, y: 295 } },
    { type: "place_viewport", viewportId: "vp-campus-overview", sheetId: "sheet-a151", viewId: "view-campus-overview", center: { x: 635, y: 295 } },
    {
      type: "create_text_note",
      itemId: "note-campus-b-overview",
      ownerId: "sheet-a151",
      at: { x: 41, y: 58 },
      width: 680,
      paragraphs: [
        { runs: [{ text: "BUILDING B — TIER III ENTERPRISE DATA CENTER (120'-0\" × 80'-0\" / 9,600 SF)", bold: true }] },
        { runs: [{ text: "Two 1 MW Data Halls (48× 42U IT racks, 8 hot/cold aisle rows), 2N Electrical Rooms A & B (4000A SWBD, 1000 kVA UPS, Batteries), Mech/Cooling Plant (4× CRAH, 2× CDU), MMR/NetPOP, Mantrap, NOC & Loading Dock." }] },
        { runs: [{ text: "North Outdoor Yard: 2× 2.0 MW Standby Diesel Generators, 2× 2500 kVA Utility Transformers & 2× 250T Air-Cooled Chillers. See S-151, E-152, M-152, C-100..C-105 & G-721/901/902." }] },
      ],
    },

    // Sheet S-151: Building B Structural Steel Framing and Foundation Notes
    {
      type: "create_view",
      viewId: "view-struct-dh",
      name: "Building B — Data Center Roof Framing & Footing Plan",
      viewType: "floor_plan",
      crop: { min: pt(DC_X0 - 10 * FT, DC_Y0 - 10 * FT), max: pt(DC_X1 + 10 * FT, DC_Y1 + 12 * FT) },
      props: { level: "Level 2", scale: 120, cutHeightMm: 1200, discipline: "structure", phaseId: "phase-2-data-center" },
    },
    { type: "create_sheet", sheetId: "sheet-s151", number: "S-151", name: "BUILDING B — DATA CENTER STRUCTURAL FRAMING PLAN", discipline: "structure", group: "Structural", sortOrder: 251 },
    { type: "place_viewport", viewportId: "vp-struct-dh", sheetId: "sheet-s151", viewId: "view-struct-dh", center: { x: 430, y: 310 } },
    {
      type: "create_text_note",
      itemId: "note-struct-dh",
      ownerId: "sheet-s151",
      at: { x: 41, y: 58 },
      width: 680,
      paragraphs: [
        { runs: [{ text: "BUILDING B — STRUCTURAL STEEL FRAMING (6×4 GRID: 24× W10×33 COLUMNS, W18×35 GIRDERS, W14×22 INFILL)", bold: true }] },
        { runs: [{ text: `D3-DC bears on pile cap FD-D3DC over four ${pileDiameterMm} mm diameter piles, each ${pileLengthMm / 1000} m long. The other 23 columns bear on concrete pads. See S-101 for foundation sizes. Data hall mat ${matThicknessMm} mm, yard pad ${yardThicknessMm} mm.` }] },
      ],
    },

    // Sheet E-152: Building B Overhead Cable Tray Grid & 2N Enclosed Busway A/B Plan
    {
      type: "create_view",
      viewId: "view-data-hall-electrical",
      name: "Building B — Overhead Open Cable Tray Grid & 2N Busway A/B Plan",
      viewType: "floor_plan",
      crop: { min: pt(DC_X0 - 6 * FT, DC_Y0 - 6 * FT), max: pt(DC_X1 + 6 * FT, 94 * FT) },
      props: { level: "Level 1", scale: 120, cutHeightMm: 3400, discipline: "electrical", showClearanceLabels: false, categoryOverrides: routingLabels, phaseId: "phase-2-data-center", circuitGraphics: { style: "off" } },
    },
    { type: "create_sheet", sheetId: "sheet-e152", number: "E-152", name: "BUILDING B — DATA HALL CABLE TRAY & 2N BUSWAY PLAN", discipline: "electrical", group: "Electrical", sortOrder: 352 },
    { type: "place_viewport", viewportId: "vp-data-hall-electrical", sheetId: "sheet-e152", viewId: "view-data-hall-electrical", center: { x: 430, y: 315 } },
    {
      type: "create_text_note",
      itemId: "note-data-hall-electrical",
      ownerId: "sheet-e152",
      at: { x: 41, y: 58 },
      width: 680,
      paragraphs: [
        { runs: [{ text: "BUILDING B — DATA HALL OVERHEAD CABLE TRAY GRID & 2N REDUNDANT BUSWAY A/B", bold: true }] },
        { runs: [{ text: "Open 18\"×4\" data tray at 9'-6\" AFF. A/B busways at 3,150 / 3,285 mm AFF serve 48 hall and 4 MMR racks. Verify tap protection, cord reach and fiber termination in the field." }] },
      ],
    },

    // Sheet M-152: Building B Liquid Cooling, Chilled-Water Supply/Return & CRAH/CDU Plan + CRAH Equipment Schedule
    {
      type: "create_view",
      viewId: "view-data-hall-mechanical",
      name: "Building B — Data Hall Liquid Cooling & Chilled-Water Plan",
      viewType: "floor_plan",
      crop: { min: pt(DC_X0 - 6 * FT, DC_Y0 - 6 * FT), max: pt(DC_X1 + 6 * FT, 94 * FT) },
      props: { level: "Level 1", scale: 128, cutHeightMm: 3400, discipline: "mechanical", showClearanceLabels: false, categoryOverrides: routingLabels, phaseId: "phase-2-data-center" },
    },
    {
      type: "create_view",
      viewId: "view-sched-dc-crah",
      name: "Data Hall CRAH Equipment Schedule",
      viewType: "schedule",
      props: {
        discipline: "mechanical",
        scheduleV2: {
          name: "DATA HALL CRAH EQUIPMENT SCHEDULE",
          source: { kind: "classes", classes: ["mep.mechanical_equipment"], includeSubclasses: true },
          columns: [
            { id: "mark", kind: "field", path: "mark", heading: "MARK", widthMm: 22 },
            { id: "own.manufacturer", kind: "parameter", path: "manufacturer", heading: "MANUFACTURER", widthMm: 40 },
            { id: "own.model", kind: "parameter", path: "model", heading: "MODEL", widthMm: 42 },
            { id: "own.sensible_kw", kind: "parameter", path: "sensible_kw", heading: "SENSIBLE kW", widthMm: 24 },
            { id: "own.supply_cfm", kind: "parameter", path: "supply_cfm", heading: "SUPPLY CFM", widthMm: 26 },
            { id: "own.serves", kind: "parameter", path: "serves", heading: "SERVES", widthMm: 62 },
            { id: "own.chw_loop", kind: "parameter", path: "chw_loop", heading: "CHW LOOP", widthMm: 30 },
          ],
          filters: [{ path: "mark", op: "contains", value: "CRAH" }],
          sort: [{ path: "mark", direction: "asc" }],
          groups: [],
          grandTotals: false,
          itemize: true,
          presentation: { kind: "list" },
          display: {
            textSizeMm: 2.5,
            emptyText: "—",
            graphics: {
              border: "box",
              rowDivider: "hairline",
              columnDivider: "hairline",
              headerFill: "light",
              zebraStripe: true,
              titleAlign: "left",
            },
          },
        },
      },
    },
    { type: "create_sheet", sheetId: "sheet-m152", number: "M-152", name: "BUILDING B — DATA HALL ROUTING & CRAH SCHEDULE", discipline: "mechanical", group: "Mechanical", sortOrder: 452 },
    { type: "place_viewport", viewportId: "vp-data-hall-mechanical", sheetId: "sheet-m152", viewId: "view-data-hall-mechanical", center: { x: 405, y: 242 }, titleOffsetMm: { x: 0, y: 18 }, titleRuleMm: 174 },
    { type: "place_viewport", viewportId: "vp-sched-dc-crah", sheetId: "sheet-m152", viewId: "view-sched-dc-crah", center: { x: 405, y: 465 } },
    {
      type: "create_text_note",
      itemId: "note-data-hall-routes",
      ownerId: "sheet-m152",
      at: { x: 41, y: 58 },
      width: 680,
      paragraphs: [
        { runs: [{ text: "BUILDING B — DATA HALL ROUTING (CHILLED WATER, LIQUID COOLING & CRAH/CDU PLANT)", bold: true }] },
        { runs: [{ text: "4\" main & 2\" row liquid cooling supply (8'-2\") and return (8'-9.5\") loops from Outdoor Chillers CH-1/CH-2 through 4× CRAH units & 2× 600 kW CDUs into Data Halls 01 & 02." }] },
        { runs: [{ text: "Wet-below-electrical vertical stratification keeps cooling headers strictly below overhead open cable trays (9'-6\") and 2N busways (10'-4\")." }] },
      ],
    },
    ...equipmentMarks,
  ];
}

/**
 * Assigns generated Building B MEP/equipment (`show-hall-*`, `dc-*`) to Phase 2B construction stage
 * AND tags Building A + Building B assets with real CSI MasterFormat 2018 (`firm:csi_2018`) cost codes
 * so live QTO schedules, "Price with…", and `G-901` budget reconciliation share one unified 5D source of truth.
 */
export function assignDataHallMepStageCommands(model: ModelState): readonly Command[] {
  const active = elementValues(model.elements).filter((el) => !("deleted" in el && el.deleted));
  const idsBy = (pred: (el: (typeof active)[number]) => boolean) => active.filter(pred).map((el) => el.id).sort();

  const mepStageIds = idsBy(
    (el) =>
      ((el.kind === "run_segment" || el.kind === "run_fitting") && el.id.startsWith("show-hall-")) ||
      (el.kind === "part" && el.id.startsWith("dc-")),
  );

  const classify = (system: string, code: string, elementIds: readonly string[]): Command[] =>
    elementIds.length === 0 ? [] : [{ type: "set_classification", elementIds: [...elementIds], system, code }];

  const concreteIds = idsBy((el) => (el.kind === "slab" && el.id.startsWith("slab-dh-")) || (el.kind === "component" && el.id.startsWith("ftg-dh-")));
  const steelIds = idsBy((el) => (el.kind === "column" && el.id.startsWith("col-dh-")) || (el.kind === "beam" && el.id.startsWith("bm-dh-")));
  const coolingIds = idsBy(
    (el) =>
      (el.kind === "run_segment" && (el.id.startsWith("show-hall-supply") || el.id.startsWith("show-hall-return"))) ||
      (el.kind === "part" && (el.id.startsWith("dc-ch-") || el.id.startsWith("dc-crah-") || el.id.startsWith("dc-cdu-"))),
  );
  const powerGearIds = idsBy(
    (el) =>
      el.kind === "part" &&
      (el.id.startsWith("dc-gen-") || el.id.startsWith("dc-tx-") || el.id.startsWith("dc-swbd-") || el.id.startsWith("dc-ups-") || el.id.startsWith("dc-batt-")),
  );

  const nonModelKinds = new Set(["mep_system", "view", "sheet", "part_type", "element_type", "viewport", "level", "grid"]);
  const buildingBPhaseIds = idsBy(
    (el) =>
      !nonModelKinds.has(el.kind) &&
      (el.id.startsWith("w-dh-") ||
        el.id.startsWith("slab-dh-") ||
        el.id === "deck-dh-roof" ||
        el.id.startsWith("roof-dh-") ||
        el.id.startsWith("col-dh-") ||
        el.id.startsWith("bm-dh-") ||
        el.id.startsWith("ftg-dh-") ||
        el.id.startsWith("d-dh-") ||
        el.id.startsWith("win-dh-") ||
        el.id.startsWith("sp-21") ||
        el.id.startsWith("lt-dc-") ||
        el.id.startsWith("dc-") ||
        el.id.startsWith("show-hall-")),
  );

  const buswayIds = idsBy((el) => el.kind === "run_segment" && el.id.startsWith("show-hall-busway"));
  const crahIds = idsBy((el) => el.kind === "part" && el.id.startsWith("dc-crah-"));

  return [
    // Rename legacy phase-named default work groups to clean scope/building work groups on the Campus Showcase
    // so Work Groups (visibility/lock buckets) never confuse users with Design Phases / 4D Stages.
    { type: "update_group", groupId: "grp-existing", name: "Site & Civil", description: "Campus parcel, parking, utilities, stormwater and E&SC." },
    { type: "update_group", groupId: "grp-new", name: "Building A — Studio", description: "Phase 1 two-story commercial studio and core MEP." },
    { type: "update_group", groupId: "grp-demolition", name: "Building B — Data Hall", description: "Phase 2 Tier III Data Center, 2N power yard and liquid cooling." },
    ...(buildingBPhaseIds.length > 0 ? [{ type: "assign_elements_to_group" as const, ids: buildingBPhaseIds, groupId: "grp-demolition" }] : []),
    ...(buildingBPhaseIds.length > 0 ? [{ type: "set_element_phases" as const, ids: buildingBPhaseIds, phaseCreated: "phase-2-data-center" }] : []),
    ...(["view-3d-hero", "view-3d-realistic-exterior", "view-3d-walkthrough-reception", "view-3d-walkthrough-studio", "view-3d-walkthrough-conference", "view-3d-data-center"]
      .filter((vid) => Boolean(model.elements[vid]))
      .flatMap((viewId): Command[] => [
        { type: "set_view_properties", viewId, props: { phaseId: "phase-2-data-center", phaseFilterId: "pf-complete" } },
        // Refit the 3D crop box after Building B is added and keep the crop cage off so Building B and site context are never clipped.
        { type: "set_3d_crop_box", viewId, fit: "model", enabled: false, show: false },
      ])),
    ...(mepStageIds.length > 0 ? [{ type: "set_construction_stage" as const, elementIds: mepStageIds, stageId: "stage-campus-b-mep" }] : []),
    // CSI MasterFormat 2018 (AACE Class 1/2 Detailed Estimating & Contractor Bids)
    ...classify("firm:csi_2018", "03 30 00", concreteIds),
    ...classify("firm:csi_2018", "05 12 00", steelIds),
    ...classify("firm:csi_2018", "22 30 00", idsBy((el) => el.id === "wh-1" || el.id === "rpz-1")),
    ...classify("firm:csi_2018", "23 74 00", idsBy((el) => el.id === "rtu-1" || el.id === "ef-1")),
    ...classify("firm:csi_2018", "23 64 26", coolingIds),
    ...classify("firm:csi_2018", "26 24 00", powerGearIds),
    ...classify("firm:csi_2018", "26 25 00", buswayIds),
    ...classify("firm:csi_2018", "27 05 36", idsBy((el) => el.kind === "run_segment" && el.id.startsWith("show-hall-tray"))),
    ...classify("firm:csi_2018", "27 11 16", idsBy((el) => el.kind === "part" && (el.id.startsWith("dc-rack-") || el.id.startsWith("dc-mmr-")))),
    // UniFormat II (AACE Class 4 Developer Schematic Pro Forma on the exact same 3D elements!)
    ...classify("firm:uniformat_ii", "A10", concreteIds),
    ...classify("firm:uniformat_ii", "B10", steelIds),
    ...classify("firm:uniformat_ii", "D30", coolingIds),
    ...classify("firm:uniformat_ii", "D50", powerGearIds),
    // Live Construction Admin: Showcase RFI (Q-101) + Approved-as-Noted Submittal with Cut-Sheet Divergence (SUB-26-01)
    ...(buswayIds.length > 0
      ? [
          {
            type: "add_question" as const,
            questions: [
              {
                questionId: "q-campus-busway-clearance",
                type: "question" as const,
                number: "RFI-101",
                text: "Confirm 2N Overhead Busway (10'-4\" AFF) maintains 18\" vertical clearance above Data Hall 01 Cold Aisle Containment top plenum after CRAH coil submittal revision.",
                askOf: "MEP & Structural EOR",
                anchor: { elementIds: buswayIds.slice(0, 4), documentRefs: [{ kind: "sheet" as const, id: "sheet-e152" }, { kind: "view" as const, id: "view-data-hall-electrical" }] },
                blocksIssue: false,
                closeBy: "2026-10-15",
              },
            ],
          },
          {
            type: "add_submittal" as const,
            submittalId: "sub-campus-26-01",
            title: "SUB-26-01 — 4000A 2N Overhead Busway & CRAH Chilled-Water Coil Cut Sheet",
            revision: "Rev 1",
            offeredFor: { elementIds: [...buswayIds.slice(0, 4), ...crahIds.slice(0, 2)], requirementRefs: ["CSI 26 25 00", "CSI 23 64 26"] },
            items: [
              { id: "item-busway", label: "4000A 2N Copper Overhead Busway (UL 857) — Vendor Cut Sheet", externalRefs: [{ provider: "cutsheet", ref: "SUB-26-01-busway-4000A.pdf" }] },
              { id: "item-crah", label: "300 kW Downflow CRAH w/ High-Efficiency Chilled-Water Coil", externalRefs: [{ provider: "cutsheet", ref: "SUB-26-01-crah-300kw.pdf" }] },
            ],
          },
          {
            type: "review_submittal" as const,
            submittalId: "sub-campus-26-01",
            itemId: "item-crah",
            state: "approved_as_noted" as const,
            notes: "Approved as noted: manufacturer top-entry return plenum adds 6 in. height; coordinate overhead busway hanger elevation prior to Phase 2B rough-in.",
            at: "2026-09-20T14:30:00Z",
          },
          {
            type: "record_divergence" as const,
            divergenceId: "div-campus-crah-plenum",
            designBasis: { elementIds: [...crahIds.slice(0, 2), ...buswayIds.slice(0, 2)], requirementRefs: ["CSI 23 64 26 §2.3"] },
            approvedProduct: { label: "Vendor 300 kW CRAH Top-Entry Plenum (+6\" height vs. basis of design)", submittalId: "sub-campus-26-01", itemId: "item-crah" },
            notes: "Approved cut sheet requires 6\" additional top-entry plenum clearance; mechanical/electrical contractor to offset busway trapeze hangers 4\" east in Mechanical Plant & Data Hall 01 entry.",
            responsibleParty: { label: "Mechanical & Electrical Subcontractor (Phase 2B)" },
            responsibilityNote: "Track any hanger/busway fitting cost delta via private Change Order pricing outside the model.",
            at: "2026-09-21T10:00:00Z",
          },
          // Unified Bedrock: Storybook Basis-of-Design Determination stamped from Firm Decision Library,
          // bidirectionally linked to RFI-101, SUB-26-01, Divergence, 4D Stage B-MEP, Evidence & PE-Issued Set!
          {
            type: "record_determination" as const,
            determinationId: "det-campus-busway-basis",
            subject: { kind: "element" as const, id: buswayIds[0]! },
            key: "firm:data_hall.tier3_2n_busway",
            title: "Tier III 2N Overhead Busway Elevation & Clearance Basis",
            value: "10'-4\" AFF / 2N Concurrently Maintainable",
            reasoning: "Maintains >= 18 in clearance above cold-aisle containment and coordinates with approved 300 kW CRAH top-entry plenum (+6 in) on Sheet E-152.",
            publicNote: "Basis of design: 2N 4000A overhead busway at 10'-4\" AFF per Tier III concurrent maintainability; coordinates with SUB-26-01.",
            privateNotes: [
              {
                partyId: "firm:mep-eor",
                text: "Internal EOR QA: confirm trapeze seismic brace Ip=1.5 calculation before sealing IFC revision.",
                updatedBy: "K. Example, PE",
                updatedAt: "2026-09-22T09:15:00Z",
              },
              {
                partyId: "firm:gc",
                text: "Internal GC coordination: pre-fab 4 in offset hanger kits ahead of Phase 2B MEP mobilization.",
                updatedBy: "M. Chen, PM",
                updatedAt: "2026-09-22T11:40:00Z",
              },
            ],
            links: [
              { target: { kind: "question", id: "q-campus-busway-clearance" }, relation: "decided_from", note: "Formal resolution of RFI-101 overhead clearance" },
              { target: { kind: "submittal", id: "sub-campus-26-01" }, relation: "verifies", note: "Verified against SUB-26-01 4000A busway & CRAH cut sheets" },
              { target: { kind: "divergence", id: "div-campus-crah-plenum" }, relation: "diverges_from", note: "Accommodates +6 in CRAH top-entry return plenum" },
              { target: { kind: "construction_stage", id: "stage-campus-b-mep" }, relation: "schedules", note: "Governs Phase 2B MEP rough-in trapeze sequence" },
            ],
            evidence: [
              {
                assetRef: "SUB-26-01-crah-300kw.pdf",
                digest: "sha256:4a9c7d1e8b2f0c5a3e6d9b1f4c7a2e8d5b0f3c6a9e1d4b7f2c5a8e0d3b6f9c12",
                reading: "direct" as const,
                locator: { kind: "pdf_page" as const, page: 4, region: { left: 0.12, top: 0.18, right: 0.88, bottom: 0.62 } },
              },
              {
                assetRef: "Campus-Load-Calc-Rev2.xlsx",
                digest: "sha256:9b3e6f1a4c8d2e7b5a0f3c9d1e4b8a6c2f5d0e3b7a9c1f4e8d2b6a0c5e9f3d14",
                reading: "direct" as const,
                locator: { kind: "worksheet_cells" as const, sheet: "DataHall_Power", range: "C12:F18" },
              },
            ],
            libraryTemplateRef: {
              id: "decision_template:firm:data_hall.tier3_2n_busway",
              revision: 1,
            },
            decidedBy: "K. Example, PE",
            decidedAt: "2026-09-22T09:15:00Z",
            edition: "NFPA 70 (NEC) 2023",
            confidence: "high" as const,
          },
          {
            type: "set_record_notes" as const,
            recordId: "q-campus-busway-clearance",
            publicNote: "Coordinated across Electrical (E-152), Mechanical CRAH submittal (SUB-26-01), and Structural trapeze supports.",
            privateNote: {
              partyId: "firm:mep-eor",
              text: "EOR internal: verify no clash with cable tray DH-01 before issuing Addendum 1.",
              updatedBy: "K. Example, PE",
              updatedAt: "2026-09-22T09:20:00Z",
            },
          },
          {
            type: "attach_record_evidence" as const,
            recordId: "sub-campus-26-01",
            evidence: {
              assetRef: "SUB-26-01-busway-4000A.pdf",
              digest: "sha256:1c4e7a0d3f6b9e2c5a8d1f4b7e0c3a6d9f2b5e8c1a4d7f0b3e6c9a2d5f8b1e34",
              reading: "direct" as const,
              locator: { kind: "pdf_page" as const, page: 2 },
            },
          },
          {
            type: "link_records" as const,
            recordId: "stage-campus-b-mep",
            link: { target: { kind: "submittal", id: "sub-campus-26-01" }, relation: "schedules", note: "Long-lead busway & CRAH procurement gates Phase 2B start" },
          },
          {
            type: "record_issued_artifact" as const,
            artifactId: "issued-campus-dd-rev1",
            artifact: {
              artifactType: "drawing_set" as const,
              title: "Campus Design Development Record Set (Buildings A & B)",
              issueNumber: "DD-REV-1",
              lineageId: "main",
              revision: 1,
              contentDigest: "sha384:a7f3c9e1d4b82056f1c3a8e9b2d4760c5e1f8a3b9d2c4e7f0a1b5c8d3e6f9a2c4b7d0e1f3a5c8b2d4e6f9a1c3e5b7d90",
              sealedBy: "K. Example, PE",
              licenceRef: "VA PE #040201",
              sealedAt: "2026-09-25T16:00:00Z",
              discipline: "electrical",
              elementIds: [...buswayIds.slice(0, 4), ...crahIds.slice(0, 2)],
              publicNote: "Sealed DD record issue incorporating RFI-101 busway basis and SUB-26-01 CRAH plenum coordination.",
              privateNotes: [
                {
                  partyId: "firm:mep-eor",
                  text: "QA sign-off checklist complete; next formal seal scheduled for Permit Set (IFC).",
                  updatedBy: "K. Example, PE",
                  updatedAt: "2026-09-25T16:00:00Z",
                },
              ],
              links: [
                { target: { kind: "determination", id: "det-campus-busway-basis" }, relation: "seals", note: "Seals 2N overhead busway basis in DD record set" },
                { target: { kind: "question", id: "q-campus-busway-clearance" }, relation: "relates_to", note: "Incorporates RFI-101 clearance resolution" },
              ],
            },
          },
          // Campus Codes of Record + Open-Source Example Project Code References (author's own words + citations,
          // demonstrating how local studies and external `kernel.requirements_source` libraries link directly to model elements)
          {
            type: "record_determination" as const,
            determinationId: "det-code-electrical",
            subject: { kind: "model" as const },
            key: "code_of_record.electrical",
            title: "Electrical Code of Record — NFPA 70 (NEC) 2023",
            value: "NFPA 70 (NEC) 2023",
            inputs: [
              { key: "instrument", value: "NFPA 70 (NEC)" },
              { key: "edition", value: "2023" },
              { key: "jurisdiction", value: "US-VA" },
            ],
            reasoning: "Adopted electrical code governing 2N power distribution, overhead busway, and mission-critical equipment clearances.",
            decidedBy: "K. Example, PE",
            decidedAt: "2026-09-01T12:00:00Z",
            edition: "2023",
            confidence: "high" as const,
          },
          {
            type: "record_determination" as const,
            determinationId: "det-code-mechanical",
            subject: { kind: "model" as const },
            key: "code_of_record.mechanical",
            title: "Mechanical & Energy Code of Record — ASHRAE 90.1-2022 / IMC 2021",
            value: "ASHRAE 90.1 2022",
            inputs: [
              { key: "instrument", value: "ASHRAE 90.1" },
              { key: "edition", value: "2022" },
              { key: "jurisdiction", value: "US-VA" },
            ],
            reasoning: "Governs data hall economizer criteria, chilled-water plant efficiency, and CRAH airflow control.",
            decidedBy: "K. Example, PE",
            decidedAt: "2026-09-01T12:00:00Z",
            edition: "2022",
            confidence: "high" as const,
          },
          {
            type: "record_determination" as const,
            determinationId: "det-code-structural",
            subject: { kind: "model" as const },
            key: "code_of_record.structural",
            title: "Structural Code of Record — IBC 2024 / ASCE 7-22",
            value: "IBC 2024",
            inputs: [
              { key: "instrument", value: "IBC" },
              { key: "edition", value: "2024" },
              { key: "jurisdiction", value: "US-VA" },
              { key: "source_reference", value: "Synthetic Showcase Data Hall Code Study record; illustrative only" },
            ],
            reasoning: "Governs steel framing, equipment pads, and nonstructural seismic anchorage (Ip = 1.5) for critical MEP systems.",
            decidedBy: "K. Example, PE",
            decidedAt: "2026-09-01T12:00:00Z",
            edition: "2024",
            confidence: "high" as const,
          },
          {
            type: "record_determination" as const,
            determinationId: "det-code-structural-asce7",
            subject: { kind: "model" as const },
            key: "code_of_record.structural.asce7",
            title: "Structural Code of Record — ASCE 7-22",
            value: "ASCE 7 2022",
            inputs: [
              { key: "instrument", value: "ASCE 7" },
              { key: "edition", value: "2022" },
              { key: "jurisdiction", value: "US-VA" },
              { key: "source_reference", value: "Synthetic Showcase Data Hall Code Study record; illustrative only" },
            ],
            reasoning: "Illustrative Structural Code of Record fixture; not a verified adoption record or an active load standard setting.",
            decidedBy: "K. Example, PE",
            decidedAt: "2026-09-01T12:00:00Z",
            edition: "2022",
            confidence: "high" as const,
          },
          {
            type: "record_determination" as const,
            determinationId: "det-code-structural-aisc360",
            subject: { kind: "model" as const },
            key: "code_of_record.structural.aisc360",
            title: "Structural Code of Record — AISC 360-22",
            value: "AISC 360 2022",
            inputs: [
              { key: "instrument", value: "AISC 360" },
              { key: "edition", value: "2022" },
              { key: "jurisdiction", value: "US-VA" },
              { key: "source_reference", value: "Synthetic Showcase Data Hall Code Study record; illustrative only" },
            ],
            reasoning: "Illustrative Structural Code of Record fixture; not a verified adoption record or an active design standard setting.",
            decidedBy: "K. Example, PE",
            decidedAt: "2026-09-01T12:00:00Z",
            edition: "2022",
            confidence: "high" as const,
          },
          {
            type: "record_determination" as const,
            determinationId: "det-code-structural-aci318",
            subject: { kind: "model" as const },
            key: "code_of_record.structural.aci318",
            title: "Structural Code of Record — ACI 318-19",
            value: "ACI 318 2019",
            inputs: [
              { key: "instrument", value: "ACI 318" },
              { key: "edition", value: "2019" },
              { key: "jurisdiction", value: "US-VA" },
              { key: "source_reference", value: "Synthetic Showcase Data Hall Code Study record; illustrative only" },
            ],
            reasoning: "Illustrative Structural Code of Record fixture; not a verified adoption record or an active design standard setting.",
            decidedBy: "K. Example, PE",
            decidedAt: "2026-09-01T12:00:00Z",
            edition: "2019",
            confidence: "high" as const,
          },
          {
            type: "add_local_rule" as const,
            rule: {
              ruleId: "campus.nec_368_busway_clearance",
              title: "Overhead Feeder Busway Support & Access Clearance",
              summary: "Maintain accessible routing, dedicated support intervals, and vertical clearance above hot/cold aisle containment for 4000A 2N overhead feeder busways.",
              discipline: "electrical",
              citation: { instrument: "NFPA 70 (NEC)", edition: "2023", section: "368.10", adoptedAs: "State Uniform Electrical Code 2023" },
              reads: [],
              produces: [],
              manual: true,
              appliesAt: { anchors: buswayIds.slice(0, 4).map((id) => ({ kind: "element" as const, id })) },
              verification: { status: "verified", by: "K. Example, PE", at: "2026-09-22T09:30:00Z", reason: "Verified against Sheet E-152 busway elevation and SUB-26-01 cut sheets." },
              publicNote: "Project code study linked to Data Hall 01 2N busway runs and RFI-101.",
            },
          },
          {
            type: "link_records" as const,
            recordId: "rule:campus.nec_368_busway_clearance",
            link: { target: { kind: "determination", id: "det-campus-busway-basis" }, relation: "relates_to", note: "Code citation governing 10'-4\" AFF busway elevation" },
          },
          {
            type: "add_local_rule" as const,
            rule: {
              ruleId: "campus.ashrae_90_1_crah_efficiency",
              title: "Computer Room Cooling Plant & Economizer Controls",
              summary: "Verify variable-speed fan modulation, chilled-water reset, and economizer compliance for high-density data hall CRAH units.",
              discipline: "mechanical",
              citation: { instrument: "ASHRAE 90.1", edition: "2022", section: "6.5.1" },
              reads: [],
              produces: [],
              manual: true,
              appliesAt: { anchors: crahIds.slice(0, 2).map((id) => ({ kind: "element" as const, id })) },
              verification: { status: "verified", by: "K. Example, PE", at: "2026-09-22T09:35:00Z", reason: "Confirmed with 300 kW CRAH submittal SUB-26-01." },
              publicNote: "Linked to Building B CRAH cooling gallery and mechanical schedule.",
            },
          },
          {
            type: "link_records" as const,
            recordId: "rule:campus.ashrae_90_1_crah_efficiency",
            link: { target: { kind: "submittal", id: "sub-campus-26-01" }, relation: "verifies", note: "CRAH coil submittal satisfies energy criteria" },
          },
          {
            type: "add_local_rule" as const,
            rule: {
              ruleId: "campus.asce7_ip15_seismic_anchorage",
              title: "Mission-Critical Nonstructural Component Anchorage (Ip = 1.5)",
              summary: "Design overhead busway trapeze supports and critical cooling equipment anchorage for Component Importance Factor Ip = 1.5.",
              discipline: "structural",
              citation: { instrument: "ASCE 7", edition: "2022", section: "13.1.3", adoptedAs: "IBC 2024 §1613" },
              reads: [],
              produces: [],
              manual: true,
              appliesAt: { anchors: [...buswayIds.slice(0, 2), ...crahIds.slice(0, 2)].map((id) => ({ kind: "element" as const, id })) },
              verification: { status: "unverified" },
              publicNote: "Delegated-design anchorage calculations due prior to IFC seal.",
            },
          },
        ]
      : []),
  ];
}
