// SPDX-License-Identifier: Apache-2.0
import { builtinFormTemplate, type Command, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { rtuDrawingCommands } from "@permitzip/bim-pack-mechanical";
import { signal } from "./showcase-coordination";

function device(sensor: boolean): PartTypeDefinition {
  const name = sensor ? "Room temperature, CO2 and RH" : "Unit controller";
  const w = sensor ? 120 : 400;
  // A wall host places the cabinet's back face at local Y = 0.
  const y = sensor ? 0 : w / 4;
  return {
    familyName: "Showcase controls", typeName: name, category: "mechanical_equipment",
    typeParams: [], typeValues: {}, instanceParams: [],
    connectors: [
      { ...signal("out", "Signal out", [w / 2, y, 50], [1, 0, 0]), role: "source", flowDirection: "out" },
      ...(sensor ? [] : [{ ...signal("in", "Room input", [-w / 2, y, 50], [-1, 0, 0]), role: "load" as const, flowDirection: "in" as const }]),
    ],
    geometry: [{ kind: "box", center: [0, y, w / 2], size: [w, w / 2, w] }],
    symbol: [{ kind: "rect", center: [0, y], size: [w, w / 2] }],
    tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "1" },
    sections: [{ id: sensor ? "room" : "ddc", name, role: sensor ? "sensor" : "controls", order: 0,
      ...(sensor ? { params: { zone_temperature: true, zone_co2: true, zone_humidity: true } } : {}) }],
    schematic: { mode: "auto" },
  };
}

/** Example terminations are design intent for this model, independent of the equipment vendor. */
export function showcaseAutomation(): Command[] {
  const discipline = "mechanical.automation";
  return [
    { type: "save_part_types", types: [
      { typeId: "showcase:ddc@1", definition: device(false) },
      { typeId: "showcase:room-sensor@1", definition: device(true) },
    ] },
    { type: "place_part", partId: "ddc-1", typeId: "showcase:ddc@1", levelId: "L2", position: { x: 0, y: 0 },
      host: { kind: "wall_face", elementId: "w-l2-para-e", stationMm: 2743, side: 1 }, offsetMm: 400, mark: "DDC-1" },
    { type: "place_part", partId: "zts-1", typeId: "showcase:room-sensor@1", levelId: "L1", position: { x: 14500, y: 5800 }, offsetMm: 1400, mark: "ZTS-1" },
    { type: "create_service_link", linkId: "bas-01-room", adapter: "mechanical", sourceId: "zts-1", sourcePort: "out",
      members: [{ elementId: "ddc-1", connector: "in" }], description: "Zone temperature, CO2 and humidity",
      design: { mechanical: { kind: "signal", service: "electrical.controls", label: "ZT / CO2 / RH" } } },
    { type: "create_service_link", linkId: "bas-02-unit", adapter: "mechanical", sourceId: "ddc-1", sourcePort: "out",
      members: [{ elementId: "rtu-1", connector: "bas" }], description: "Unit control interface",
      design: { mechanical: { kind: "control", service: "electrical.controls", label: "DDC" } } },
    { type: "create_service_link", linkId: "bas-03-exhaust", adapter: "mechanical", sourceId: "ddc-1", sourcePort: "out",
      members: [{ elementId: "ef-1", connector: "bas" }], description: "Exhaust fan start and airflow proof",
      design: { mechanical: { kind: "control", service: "electrical.controls", label: "EF START / PROOF" } } },
    // The terminals and objects are on the unit's control points (showcase-sequence.ts), not in this record.
    { type: "mechanical.configure_rtu", equipmentId: "rtu-1", controllerId: "ddc-1",
      changes: { network: "BAS-01", fanProof: "differential-pressure", exhaustId: "ef-1", sensorId: "zts-1", spaceId: "sp-104", bacnet: { deviceId: 1001 } } },
    { type: "create_view", viewId: "view-bas-rtu", name: "RTU-1 Controls Schematic", viewType: "detail",
      props: { discipline, diagram: { kind: "hvac_system_schematic", hints: { systemScope: "rtu-1", showControls: true, showInternalSections: true } } } },
    ...([
      ["points", "RTU-1 Control Points", "mechanical.rtu_points"],
      ["air", "RTU-1 Airflow by Space", "mechanical.rtu_spaces"],
      ["proof", "RTU-1 Fan Proof Checks", "mechanical.rtu_proof"],
      ["sequence", "RTU-1 Sequence of Operation", "mechanical.rtu_sequence"],
      ["bacnet", "RTU-1 BACnet Points and Trends", "mechanical.rtu_bacnet"],
      ["alarms", "RTU-1 Alarms", "mechanical.rtu_alarms"],
      ["commissioning", "RTU-1 Commissioning", "mechanical.rtu_commissioning"],
    ] as const).map(([key, name, kind]): Command => ({
      type: "create_view", viewId: "view-bas-" + key, name, viewType: "schedule",
      props: { discipline, formSchedule: { kind, elementId: "rtu-1", template: builtinFormTemplate(kind),
        textSizeMm: ["points", "air", "proof"].includes(key) ? 2.7 : 3.5, graphics: { headerFill: "light", zebraStripe: true } } },
    })),
    ...rtuDrawingCommands("rtu-1", "RTU-1"),
  ];
}
