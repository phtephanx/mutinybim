/**
 * `@permitzip/bim-pack-mechanical`: the Mechanical add-on and everything it
 * moved out of the kernel and `@permitzip/bim-calc` in round 6 (air networks,
 * duct insulation commands and sizing, outdoor air, pressurization and makeup
 * air). The stored shapes every host reads (insulation, insulation commands,
 * table specs, the outdoor-air reader and pressure-target contracts) stay in
 * the kernel.
 */
export * from "./pack";
export * from "./automation/controls";
export * from "./automation/review";
export * from "./automation/drawing-set";
export { unitEnergyReport, type UnitEnergyGroup, type UnitEnergyReport, type UnitEnergyRow } from "./automation/drawing-energy";
export { rtuOperation, simulateRtu } from "./automation/sequence";
export { MECHANICAL_LINKED_PLAN_DISPLAY } from "./linked-plan-display";
export { MECHANICAL_LINKED_REFERENCE } from "./linked-reference";
export * from "./kinds";
export * from "./air-terminal-flow";
export * from "./legacy-commands";
export * from "./measure";
export * from "./agent-tools";
export * from "./balance/makeup-air";
export * from "./balance/pressurization";
export * from "./blocks/ventilation-table";
export * from "./blocks/pressurization-table";
export * from "./blocks/thermal-loads-table";
export * from "./blocks/envelope-assumptions-tables";
export * from "./connections/adapter";
export * from "./connections/tree";
export * from "./connections/translate";
export * from "./fields/mechanical";
export * from "./fields/pressurization";
export * from "./fields/thermal";
export * from "./fields/ventilation";
export * from "./routing/duct-design-commands";
export * from "./routing/duct-sizing";
export * from "./calc/acoustics";
export * from "./calc/mechanical/plugins";
export * from "./calc/mechanical/makeup-air";
export * from "./calc/mechanical/pressurization";
export * from "./calc/ventilation";
export * from "./calc/psychrometrics";
export * from "./energy-code";
export { energyCodeOptionRule } from "./lint/energy-code";
export * from "./lint/balance";
export { MECHANICAL_END_TYPES } from "./connections/end-types";
export { evaluateUnitCoolingLoad, unitsServingSpaces, type UnitCoolingCheck } from "./calc/unit-cooling";
export { mechanicalStarterTypes, supersededMechanicalStarterTypes } from "./library/mechanical";
// Plain data for host screens (tab ids, labels, slots); a host imports `ADDON_UI` under its own name.
export { ADDON_UI } from "./ui";
export * from "./kind-shapes";
export * from "./routing/pressure";
export * from "./routing/part-pressure";
export * from "./types";
export { MECHANICAL_SERVICE_ROWS } from "./services/rows";
export { MECHANICAL_AIR_LOAD_SECTION } from "./facets/air";
// Round 13 M13: rated-wall and ceiling route rules; kitchen equipment heat per space.
export * from "./constraints/rated-crossings";
export * from "./heat-gain/kitchen";
// Round 14 M14: route checks on the Checklist, kitchen heat on the room, top / bottom taps.
export * from "./lint/route-crossings";
export * from "./lint/opposed-takeoffs";
export * from "./facets/heat-gain-row";
export * from "./connections/taps-faces";
export * from "./diagrams/air-schematic";
export * from "./diagrams/hydronic-schematic";
export * from "./diagrams/hvac-system-schematic";
export * from "./diagrams/schematic-glyphs";
export * from "./diagrams/hvac-plan-overlay";
export * from "./connections/couplings";
// Control points: records the schematic tags, the points list schedule and the checks all read.
export * from "./controls/points";
export * from "./controls/resolve";
export * from "./controls/starter";
export { CONTROL_POINT_FIELD_PROVIDER } from "./controls/fields";
export { controlPointRules } from "./controls/lint";
export { CONTROL_POINTS_LIST } from "./schedules/control-points";
// Sequence of operation: one record per step, read by sheets BA-102 and BA-103, the checks and the scripts.
export { SEQUENCE_FIELD_PROVIDER } from "./sequence/fields";
export * from "./sequence/steps";
export { sequenceIndexOf, type ResolvedStep, type SequenceIndex, type SequenceProblem, type SequenceProblemKind } from "./sequence/resolve";
export { sequenceProgramOf, type ProgramTest, type SequenceProgram, type TestStatus } from "./sequence/program";
export { starterSequenceOf, type StarterSequence, type StarterStep } from "./sequence/starter";
export { airBalanceOf, type AirBalance, type BalanceRow } from "./sequence/balance";
export { SEQUENCE_TEST_KIND } from "./sequence/results";
export { RECORD_SEQUENCE_TEST } from "./sequence/record-test";
export { fieldLogCsv } from "./sequence/field-log";
export { type AlarmRow } from "./sequence/checks";
export { sequenceRules } from "./sequence/lint";
export { MECHANICAL_DESIGN_LIMIT_DEFAULTS, DUCT_CEILING_CLEARANCE_LIMIT_ID } from "./design-limits";
// Round 15 M15: Connect › To duct, Size ducts on a whole air system, equipment and air device schedules.
export * from "./connect/terminals";
export * from "./units/unit-description";
export * from "./routing/size-system";
export * from "./schedules/templates";
export * from "./fields/vendor";
export * from "./detail-symbols";
export { MECHANICAL_DETAIL_ASSEMBLIES } from "./annotation/detail-assemblies";
export * from "./loads/thermal-channels";
export * from "./blocks/thermal-loads-table";
export * from "./blocks/load-report-table";
export * from "./calc/load-report";
export { thermalDesignDayLoadsCalc, THERMAL_DESIGN_DAY_CALCS, type DesignDayLoadsDetail, type DesignDaySpaceLoadRow } from "./calc/thermal-loads-plugin";
export { MECHANICAL_MATERIAL, MECHANICAL_MATERIALS } from "./materials";
