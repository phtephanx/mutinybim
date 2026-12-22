/**
 * @jest-environment node
 *
 * The Mechanical add-on (round 6, lane M) carries everything the kernel,
 * `bim-calc`, `bim-lint` and `bim-first-party` used to hold for this trade,
 * as rows of the contract's points, and passes the add-on conformance suite.
 * Before the move the package was an empty `export {}`: every count below was
 * zero and there was no `MECHANICAL_PACK` to check.
 */
import {
  AGENT_TOOL_POINT,
  BLOCK_TABLE_POINT,
  CALC_POINT,
  COMMAND_POINT,
  FIELD_PROVIDER_POINT,
  LINT_RULE_POINT,
  NETWORK_ADAPTER_POINT,
  OUTDOOR_AIR_READER_POINT,
  PACK_READ_POINT,
  PRESSURE_TARGET_POINT,
  PROVISION_SET_POINT,
  TAG_STYLE_PRESET_POINT,
  runPackConformance,
  type ExtensionPoint,
} from "@permitzip/bim-pack";
import { CLEARANCE_PURPOSE_POINT, DIAGRAM_GRAPH_POINT, DIAGRAM_LAYOUT_POINT } from "@permitzip/bim-kernel";
import { MECHANICAL_MANIFEST } from "@permitzip/bim-kernel/packs";
import { MECHANICAL_ADDON } from "@permitzip/bim-first-party";
import { MECHANICAL_PACK } from "../src";

function count<T>(point: ExtensionPoint<T>): number {
  return MECHANICAL_PACK.contributions.filter((c) => c.pointId === point.id).reduce((n, c) => n + c.items.length, 0);
}

describe("the Mechanical add-on", () => {
  it("is the kernel's Mechanical manifest, and the one the first-party list installs", () => {
    expect(MECHANICAL_PACK.manifest).toEqual(MECHANICAL_MANIFEST);
    expect(MECHANICAL_ADDON).toBe(MECHANICAL_PACK);
  });

  it("contributes the trade's network adapter, fields, tag presets, commands, tables, outdoor-air engine, pressure targets, calcs and lint rules", () => {
    expect(count(NETWORK_ADAPTER_POINT)).toBe(1);
    // The third: what a control point's row reads from its device and control link. The fourth: what a sequence step's text reads.
    expect(count(FIELD_PROVIDER_POINT)).toBe(4);
    expect(count(TAG_STYLE_PRESET_POINT)).toBe(5);
    // Round 9 A9: `set_terminal_cfm` came with the terminal kind (its stored name unchanged). Round 11 K11: the three
    // round-1 commands' cases for its kinds (`claims`), which are never parsed under their own type.
    // Building Automation's own, `mechanical.create_control_points`, and the sequence's steps and field tests.
    expect(count(COMMAND_POINT)).toBe(10);
    expect(count(BLOCK_TABLE_POINT)).toBe(7);
    expect(count(OUTDOOR_AIR_READER_POINT)).toBe(1);
    expect(count(PRESSURE_TARGET_POINT)).toBe(1);
    expect(count(CALC_POINT)).toBeGreaterThanOrEqual(4);
    // Round 14 M14: the rated-crossing and ceiling-clearance route checks join the four balance rules.
    // #1247: the opposed-takeoff advice on a level duct.
    const lint = MECHANICAL_PACK.contributions.filter((c) => c.pointId === LINT_RULE_POINT.id).flatMap((c) => c.items);
    // Five control point checks: no device, no controller, a terminal used twice, a missing interlock source, a device with no point.
    // Six more: a network object used twice, and the sequence's missing references, missing values, alarms with no value, exhaust over outdoor air and humidity setpoint. One more: an economizer limit the energy model does not share.
    // One energy-code rule identifies missing equipment options.
    expect(lint).toHaveLength(21);
    expect(lint).toContainEqual(expect.objectContaining({ id: "duct-tap-overhang", version: 1, severity: "error" }));
    expect(lint).toContainEqual(expect.objectContaining({ id: "energy-code-option-missing", version: 1, severity: "warning" }));
    // Round 14 M14: air schematic; Wave 3: composable hydronic_schematic and hvac_system_schematic diagrams.
    expect(count(DIAGRAM_GRAPH_POINT)).toBe(8);
    expect(count(DIAGRAM_LAYOUT_POINT)).toBe(8);
    // Declared by lane T: none yet (the duct and airflow tools are generic host tools).
    expect(count(AGENT_TOOL_POINT)).toBe(0);
    // Mechanical airflow clearance purpose (`mechanical.airflow`).
    expect(count(CLEARANCE_PURPOSE_POINT)).toBe(1);
    const reads = MECHANICAL_PACK.contributions.filter((c) => c.pointId === PACK_READ_POINT.id).flatMap((c) => c.items);
    expect(reads.map((row) => (typeof row === "object" && row !== null && "id" in row ? row.id : null))).toEqual([
      "run_performance",
      "mechanical.duct_size",
      "mechanical.thermal_design_day_basis",
      "mechanical.outdoor_air_delivery",
      "mechanical.control_points",
      "mechanical.control_starter_points",
      "mechanical.control_points_list",
      "mechanical.sequence",
      "mechanical.sequence_starter",
      "mechanical.energy_code",
      "mechanical.rtu_controls", "mechanical.rtu_simulation", "mechanical.rtu_drawings",
    ]);
  });

  it("keeps the frozen stored names: command types and block table kinds", () => {
    const rows = MECHANICAL_PACK.contributions.filter((c) => c.pointId === COMMAND_POINT.id).flatMap((c) => c.items);
    const typeOf = (r: unknown) => (typeof r === "object" && r !== null && "type" in r ? r.type : null);
    const claimOf = (r: unknown) => (typeof r === "object" && r !== null && "claims" in r ? r.claims : undefined);
    expect(rows.filter((r) => claimOf(r) === undefined).map(typeOf)).toEqual(["set_run_insulation", "set_pipe_insulation", "mechanical.configure_rtu", "set_terminal_cfm", "mechanical.create_control_points", "mechanical.create_sequence_steps", "mechanical.record_sequence_test"]);
    // The kernel's stored command names stay the kernel's; the add-on claims their cases for its kinds.
    expect(rows.flatMap((r) => (claimOf(r) === undefined ? [] : [claimOf(r)]))).toEqual([
      { command: "slide_branch", kinds: ["tap"] },
      { command: "resize_run", kinds: ["duct_segment"] },
      { command: "move_equipment", kinds: ["equipment"] },
    ]);
    const tables = MECHANICAL_PACK.contributions.filter((c) => c.pointId === BLOCK_TABLE_POINT.id).flatMap((c) => c.items);
    expect(tables.map((t) => (typeof t === "object" && t !== null && "kind" in t ? t.kind : null))).toEqual([
      "ventilation",
      "pressurization",
      "mech.thermal_loads_table",
      "mech.psychrometric_coil_table",
      "mech.building_envelope_table",
      "mech.load_assumptions_table",
      "mech.load_report_table",
    ]);
  });

  it("supplies one energy code as data", () => {
    expect(MECHANICAL_PACK.contributions.filter((c) => c.pointId === PROVISION_SET_POINT.id).flatMap((c) => c.items)).toEqual([expect.objectContaining({ vocabulary: "mechanical.cooling_unit", set: expect.objectContaining({ id: "iecc_2021" }) })]);
  });

  it("passes the add-on conformance suite", () => {
    const r = runPackConformance(MECHANICAL_PACK);
    expect(r.problems).toEqual([]);
    expect(r.ok).toBe(true);
  });
});
