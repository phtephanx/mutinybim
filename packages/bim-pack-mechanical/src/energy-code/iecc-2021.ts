// SPDX-License-Identifier: Apache-2.0
import type { ProvisionSet } from "@permitzip/bim-calc";

/**
 * 2021 IECC Commercial Provisions, Section C403, as data. Nothing in MutinyBIM
 * knows these numbers except this file: another edition, another code or a
 * place's amendments is another set like it, from an add-on or saved in a
 * model by a script.
 *
 * Numbers only; the wording is ours. Read on 2026-12-22 from the 2021 IECC
 * chapter 4 published without amendments at up.codes (Department of Defense
 * adoption), compared with the Wisconsin and Denver publications of the same
 * edition, and the efficiency rows from 65,000 Btu/h up with 10 CFR 431.97
 * Table 1. Efficiency rows are for equipment made from January 1, 2023.
 *
 * A licensed reviewer confirms each value against the edition the authority
 * having jurisdiction adopted, with its local amendments.
 */

type Row = ProvisionSet["tables"][number]["rows"][number];
const NR = "none";
const columns = (...names: string[]): { name: string }[] => names.map((name) => ({ name }));

/** The same cells for several climate zones. The code's zones 7 and 8 have no moisture letter; sites state one. */
const zones = (list: string, ...cells: Row): Row[] => list.split(" ").flatMap((z) => (z === "7" || z === "8" ? [z, `${z}A`, `${z}B`, `${z}C`] : [z])).map((z) => [z, ...cells]);

/** Percent of outdoor air at full design airflow where each column of the energy recovery tables starts. */
const OUTDOOR_AIR_COLUMNS = [10, 20, 30, 40, 50, 60, 70, 80].map((at) => ({ name: `from_${at}`, at, unit: "cfm" }));

const exception = (id: string, section: string, label: string, releases: string[]): ProvisionSet["exceptions"][number] => ({ id, label, section, releases });

const NO_ELECTRIC_CAP = "This code sets no size limit on electric resistance heat; state and local amendments often do.";

export const IECC_2021: ProvisionSet = {
  schema: 1,
  id: "iecc_2021",
  label: "IECC 2021 C403",
  version: "1",
  instrument: "IECC",
  edition: "2021",
  source: "2021 IECC chapter 4 [CE], published without amendments at up.codes (Department of Defense adoption), read 2026-12-22 and compared with the Wisconsin and Denver publications and 10 CFR 431.97 Table 1",

  parameters: [
    { name: "economizer_from", label: "economizer limit for one fan system", value: 54_000, unit: "Btu/h", section: "C403.5 item 2" },
    { name: "economizer_from_group_r", label: "economizer limit for one fan system in Group R", value: 270_000, unit: "Btu/h", section: "C403.5 item 3" },
    { name: "building_share", label: "share of the building's cooling allowed without economizers", value: 20, unit: "%", section: "C403.5" },
    { name: "building_without", label: "cooling allowed without economizers", value: 300_000, unit: "Btu/h", section: "C403.5" },
    { name: "building_without_group_r", label: "cooling allowed without economizers in Group R", value: 1_500_000, unit: "Btu/h", section: "C403.5" },
    { name: "high_limit_enthalpy", label: "enthalpy shutoff", value: 28, unit: "Btu/lb", section: "Table C403.5.3.3" },
    { name: "high_limit_dry_bulb_with_enthalpy", label: "dry-bulb shutoff beside an enthalpy control", value: 75, unit: "degF", section: "Table C403.5.3.3" },
    { name: "dense_room_area", label: "room area", value: 500, unit: "ft2", section: "C403.7.1" },
    { name: "dense_room_people", label: "people per 1,000 ft²", value: 15, section: "C403.7.1" },
    { name: "dcv_outdoor_air", label: "outdoor air that brings a dense room in", value: 3_000, unit: "cfm", section: "C403.7.1" },
    { name: "dcv_multi_zone_exempt_below", label: "outdoor air below which a multiple-zone system is excepted", value: 750, unit: "cfm", section: "C403.7.1 exception 3" },
    { name: "recovery_ratio", label: "least enthalpy recovery ratio", value: 50, unit: "%", section: "C403.7.4.2" },
    { name: "recovery_hours", label: "hours a year where Table C403.7.4.2(2) takes over", value: 8_000, section: "C403.7.4.2" },
    { name: "damper_motorized", label: "motorized damper leakage", value: 4, unit: "cfm/ft2", section: "C403.7.7" },
    { name: "damper_gravity", label: "gravity damper leakage", value: 20, unit: "cfm/ft2", section: "C403.7.7" },
    { name: "damper_gravity_small", label: "small gravity damper leakage", value: 40, unit: "cfm/ft2", section: "C403.7.7" },
    { name: "damper_small_below", label: "small damper dimension", value: 24, unit: "in", section: "C403.7.7" },
    { name: "gravity_below_stories", label: "stories below which gravity dampers are allowed", value: 3, section: "C403.7.7 exception" },
    { name: "gravity_exhaust", label: "exhaust air at which gravity dampers are allowed", value: 300, unit: "cfm", section: "C403.7.7 exception" },
    { name: "fan_power_above", label: "fan system motors above which the limit applies", value: 5, unit: "hp", section: "C403.8.1" },
    { name: "fan_hp_constant", label: "nameplate hp per cfm, constant volume", value: 0.0011, section: "Table C403.8.1(1)" },
    { name: "fan_hp_variable", label: "nameplate hp per cfm, variable volume", value: 0.0015, section: "Table C403.8.1(1)" },
    { name: "fan_bhp_constant", label: "brake hp per cfm, constant volume", value: 0.00094, section: "Table C403.8.1(1)" },
    { name: "fan_bhp_variable", label: "brake hp per cfm, variable volume", value: 0.0013, section: "Table C403.8.1(1)" },
    { name: "fan_adjustment_divisor", label: "pressure adjustment divisor", value: 4131, section: "Table C403.8.1(1)" },
    { name: "fan_deduction_unstated", label: "pressure deduction when the heat isn't stated, in. w.c.", value: 0.3, section: "Table C403.8.1(2)" },
    { name: "fan_control_from", label: "cooling at which a unit's fan must slow", value: 65_000, unit: "Btu/h", section: "C403.8.6.1" },
    { name: "fan_low_speed", label: "low speed", value: 66, unit: "%", section: "Table C403.8.6.1" },
    { name: "fan_low_power", label: "power at low speed", value: 40, unit: "%", section: "Table C403.8.6.1" },
    // The publications compared print the first heat pump row as "< 66,000"; the next row starts at 65,000.
    { name: "small_unit_below", label: "size below which units are rated in SEER2", value: 65_000, unit: "Btu/h", section: "Tables C403.3.2(1) and (2)" },
  ],

  tables: [
    {
      name: "zones",
      label: "The climate zone table",
      key: { match: "exact" },
      section: "C403.5 exception 1, Tables C403.5(2) and C403.5.3.3, C403.7.7",
      // Excepted from economizers; how far above the minimum efficiency excepts a unit; the highest fixed dry-bulb shutoff; whether differential dry bulb and gravity dampers are allowed.
      columns: [{ name: "economizer_exempt" }, { name: "efficiency_credit", unit: "%" }, { name: "dry_bulb", unit: "degF" }, { name: "differential_allowed" }, { name: "gravity_damper" }],
      rows: [
        ...zones("0A 1A", true, NR, 65, false, true),
        ...zones("0B 1B", true, NR, 75, true, true),
        ...zones("2A", false, 10, 65, false, true),
        ...zones("2B", false, 10, 75, true, true),
        ...zones("3A", false, 15, 65, false, true),
        ...zones("3B", false, 15, 75, true, true),
        ...zones("3C", false, NR, 75, true, true),
        ...zones("4A", false, 20, 65, false, false),
        ...zones("4B", false, 20, 75, true, false),
        ...zones("4C 5B 5C 6B 7 8", false, NR, 75, true, false),
        ...zones("5A 6A", false, NR, 70, true, false),
      ],
    },
    {
      name: "recovery_short",
      label: "Table C403.7.4.2(1)",
      section: "Table C403.7.4.2(1)",
      key: { match: "exact" },
      across: { unit: "%", match: "floor" },
      columns: OUTDOOR_AIR_COLUMNS,
      // Limits under 200 cfm are printed "greater than"; the others "at or above".
      rows: [
        ...zones("3B 3C 4B 4C 5B", NR, NR, NR, NR, NR, NR, NR, NR),
        ...zones("0B 1B 2B 5C", NR, NR, NR, NR, 26_000, 12_000, 5_000, 4_000),
        // The second cell is printed "26,5000" in both publications compared; read as 26,500.
        ...zones("6B", 28_000, 26_500, 11_000, 5_500, 4_500, 3_500, 2_500, 1_500),
        ...zones("0A 1A 2A 3A 4A 5A 6A", 26_000, 16_000, 5_500, 4_500, 3_500, 2_000, 1_000, 120),
        ...zones("7 8", 4_500, 4_000, 2_500, 1_000, 140, 120, 100, 80),
      ],
    },
    {
      name: "recovery_long",
      label: "Table C403.7.4.2(2)",
      section: "Table C403.7.4.2(2)",
      key: { match: "exact" },
      across: { unit: "%", match: "floor" },
      columns: OUTDOOR_AIR_COLUMNS,
      rows: [
        ...zones("3C", NR, NR, NR, NR, NR, NR, NR, NR),
        ...zones("0B 1B 2B 3B 4C 5C", NR, 19_500, 9_000, 5_000, 4_000, 3_000, 1_500, 120),
        ...zones("0A 1A 2A 3A 4B 5B", 2_500, 2_000, 1_000, 500, 140, 120, 100, 80),
        ...zones("4A 5A 6A 6B 7 8", 200, 130, 100, 80, 70, 60, 50, 40),
      ],
    },
    {
      name: "fan_deduction",
      label: "The heat deductions of Table C403.8.1(2)",
      section: "Table C403.8.1(2)",
      key: { match: "exact" },
      columns: columns("in_wc"),
      rows: [["none", 0.3], ["electric_resistance", 0.2], ["gas", 0], ["heat_pump", 0], ["hot_water", 0]],
    },
    {
      // Which efficiency table a class reads, and its minimums below 65,000 Btu/h (three-phase; single-phase units sold in the US follow 10 CFR 430).
      name: "classes",
      label: "The table of equipment classes",
      section: "Tables C403.3.2(1), (2) and (4)",
      key: { match: "exact" },
      columns: columns("cooling", "heating", "seer2", "hspf2"),
      rows: [
        ["split_air_conditioner", "ac", "no", 13.4, NR],
        ["packaged_air_conditioner", "ac", "no", 13.4, NR],
        ["split_heat_pump", "hp", "hp", 14.3, 7.5],
        ["packaged_heat_pump", "hp", "hp", 13.4, 6.7],
        ["ptac", "pt", "no", NR, NR],
        ["pthp", "pt", "pt", NR, NR],
        ["other", "no", "no", NR, NR],
      ],
    },
    {
      name: "ac",
      label: "Table C403.3.2(1)",
      section: "Table C403.3.2(1)",
      key: { unit: "Btu/h", match: "floor" },
      columns: columns("eer_electric", "eer_other", "ieer_electric", "ieer_other"),
      rows: [[65_000, 11.2, 11.0, 14.8, 14.6], [135_000, 11.0, 10.8, 14.2, 14.0], [240_000, 10.0, 9.8, 13.2, 13.0], [760_000, 9.7, 9.5, 12.5, 12.3]],
    },
    {
      name: "hp",
      label: "Table C403.3.2(2)",
      section: "Table C403.3.2(2)",
      key: { unit: "Btu/h", match: "floor" },
      columns: columns("eer_electric", "eer_other", "ieer_electric", "ieer_other", "cop47", "cop17"),
      rows: [[65_000, 11.0, 10.8, 14.1, 13.9, 3.4, 2.25], [135_000, 10.6, 10.4, 13.5, 13.3, 3.3, 2.05], [240_000, 9.5, 9.3, 12.5, 12.3, 3.2, 2.05]],
    },
  ],
  facts: [],

  derived: [
    // Economizers
    { name: "economizer_from", label: "economizer limit", value: 'if({project.occupancy} = "group_r", {param.economizer_from_group_r}, {param.economizer_from})', unit: "Btu/h" },
    { name: "zone_exempt", cell: { table: "zones", row: "{project.climate_zone}", column: "economizer_exempt" } },
    { name: "efficiency_credit", cell: { table: "zones", row: "{project.climate_zone}", column: "efficiency_credit" } },
    { name: "beats_minimum", label: "efficiency far enough above the minimum", value: 'if({derived.class_cooling} = "pt", {unit.eer} >= {derived.min_eer} * (1 + {derived.efficiency_credit}), if({derived.small}, {unit.seer2} >= {derived.min_seer2} * (1 + {derived.efficiency_credit}), {unit.ieer} >= {derived.min_ieer} * (1 + {derived.efficiency_credit})))' },
    { name: "air_economizer", label: "an air economizer required or fitted", value: 'not ({stated.unit.economizer} and {unit.economizer} = "water") and (({stated.unit.economizer} and {unit.economizer} = "air") or {result.economizer} = "required")' },
    { name: "dry_bulb_limit", cell: { table: "zones", row: "{project.climate_zone}", column: "dry_bulb" } },
    { name: "differential_allowed", cell: { table: "zones", row: "{project.climate_zone}", column: "differential_allowed" } },
    // Ventilation
    { name: "dense_room", label: "rooms over 500 ft² with 15 or more people per 1,000 ft²", any: { in: "rooms", when: "{room.area} > {param.dense_room_area} and {room.people_per_1000_ft2} >= {param.dense_room_people}" } },
    { name: "outdoor_air_system", value: '{unit.economizer} = "air" or ({result.economizer} = "required" and not {stated.unit.economizer}) or {unit.modulating_outdoor_damper} or {unit.outdoor_cfm} > {param.dcv_outdoor_air}' },
    { name: "outdoor_share", label: "outdoor air share", value: "{unit.outdoor_cfm} / {unit.supply_airflow_cfm}", unit: "%" },
    { name: "recovery_short", label: "limit under 8,000 h/yr", cell: { table: "recovery_short", row: "{project.climate_zone}", across: "{derived.outdoor_share}" } },
    { name: "recovery_long", label: "limit at 8,000 h/yr or more", cell: { table: "recovery_long", row: "{project.climate_zone}", across: "{derived.outdoor_share}" } },
    { name: "needs_short", value: "not {none.recovery_short} and ({unit.supply_airflow_cfm} > {derived.recovery_short} or ({unit.supply_airflow_cfm} = {derived.recovery_short} and {derived.recovery_short} >= 200 cfm))" },
    { name: "needs_long", value: "not {none.recovery_long} and {unit.supply_airflow_cfm} >= {derived.recovery_long}" },
    { name: "needs_recovery", value: "({project.ventilation_hours_per_year} < {param.recovery_hours} and {derived.needs_short}) or ({project.ventilation_hours_per_year} >= {param.recovery_hours} and {derived.needs_long}) or ({derived.needs_short} and {derived.needs_long})" },
    // Dampers
    { name: "gravity_zone", cell: { table: "zones", row: "{project.climate_zone}", column: "gravity_damper" } },
    { name: "gravity_allowed", value: "{project.stories_above_grade} < {param.gravity_below_stories} or {derived.gravity_zone} or {unit.exhaust_air_cfm} <= {param.gravity_exhaust}" },
    // Fans
    { name: "fan_adjustment", label: "pressure adjustment", value: "if({stated.unit.fan_pressure_adjustment_hp}, {unit.fan_pressure_adjustment_hp}, -(coalesce(lookup(fan_deduction.in_wc, {unit.heating_type}), {param.fan_deduction_unstated}) * ({unit.supply_airflow_cfm} / 1 cfm) / {param.fan_adjustment_divisor}) * 1 hp)", unit: "hp" },
    { name: "max_hp_constant", value: "{param.fan_hp_constant} * ({unit.supply_airflow_cfm} / 1 cfm) * 1 hp", unit: "hp" },
    { name: "max_hp_variable", value: "{param.fan_hp_variable} * ({unit.supply_airflow_cfm} / 1 cfm) * 1 hp", unit: "hp" },
    { name: "max_bhp_constant", value: "{param.fan_bhp_constant} * ({unit.supply_airflow_cfm} / 1 cfm) * 1 hp + {derived.fan_adjustment}", unit: "hp" },
    { name: "max_bhp_variable", value: "{param.fan_bhp_variable} * ({unit.supply_airflow_cfm} / 1 cfm) * 1 hp + {derived.fan_adjustment}", unit: "hp" },
    // Single-zone variable volume takes the constant volume limit.
    { name: "variable_volume", value: '{claim.fan_power.pressure_relationship} or {unit.fan_volume_control} = "multiple_zone_variable"' },
    { name: "fan_power_met", value: "{unit.fan_system_motor_hp} <= {derived.max_hp_constant} or {unit.fan_system_bhp} <= {derived.max_bhp_constant} or ({derived.variable_volume} and ({unit.fan_system_motor_hp} <= {derived.max_hp_variable} or {unit.fan_system_bhp} <= {derived.max_bhp_variable}))" },
    // Efficiency
    { name: "class_cooling", cell: { table: "classes", row: "{unit.equipment_class}", column: "cooling" } },
    { name: "class_heating", cell: { table: "classes", row: "{unit.equipment_class}", column: "heating" } },
    { name: "small", value: "{unit.cooling_capacity_btuh} < {param.small_unit_below}" },
    { name: "electric_or_no_heat", value: '{unit.heating_type} = "electric_resistance" or {unit.heating_type} = "none" or {unit.heating_type} = "heat_pump"' },
    { name: "min_seer2", label: "least SEER2", cell: { table: "classes", row: "{unit.equipment_class}", column: "seer2" } },
    { name: "min_hspf2", label: "least HSPF2", cell: { table: "classes", row: "{unit.equipment_class}", column: "hspf2" } },
    {
      name: "min_eer",
      label: "least EER",
      value: 'if({derived.class_cooling} = "pt", if({unit.cooling_capacity_btuh} < 7000 Btu/h, 11.9, if({unit.cooling_capacity_btuh} > 15000 Btu/h, 9.5, 14 - 0.3 * ({unit.cooling_capacity_btuh} / 1000 Btu/h))), if({derived.class_cooling} = "hp", if({derived.electric_or_no_heat}, lookup(hp.eer_electric, {unit.cooling_capacity_btuh}), lookup(hp.eer_other, {unit.cooling_capacity_btuh})), if({derived.electric_or_no_heat}, lookup(ac.eer_electric, {unit.cooling_capacity_btuh}), lookup(ac.eer_other, {unit.cooling_capacity_btuh}))))',
    },
    { name: "min_ieer", label: "least IEER", value: 'if({derived.class_cooling} = "hp", if({derived.electric_or_no_heat}, lookup(hp.ieer_electric, {unit.cooling_capacity_btuh}), lookup(hp.ieer_other, {unit.cooling_capacity_btuh})), if({derived.electric_or_no_heat}, lookup(ac.ieer_electric, {unit.cooling_capacity_btuh}), lookup(ac.ieer_other, {unit.cooling_capacity_btuh})))' },
    { name: "min_cop47", label: "least COP at 47 °F", value: 'if({derived.class_heating} = "pt", if({unit.cooling_capacity_btuh} < 7000 Btu/h, 3.3, if({unit.cooling_capacity_btuh} > 15000 Btu/h, 2.9, 3.7 - 0.052 * ({unit.cooling_capacity_btuh} / 1000 Btu/h))), lookup(hp.cop47, {unit.cooling_capacity_btuh}))' },
    { name: "min_cop17", label: "least COP at 17 °F", value: "lookup(hp.cop17, {unit.cooling_capacity_btuh})" },
    { name: "cooling_met", value: 'if({derived.class_cooling} = "pt", {unit.eer} >= {derived.min_eer}, if({derived.small}, {unit.seer2} >= {derived.min_seer2}, {unit.eer} >= {derived.min_eer} and {unit.ieer} >= {derived.min_ieer}))' },
    { name: "heating_met", value: 'if({derived.class_heating} = "pt", {unit.cop47} >= {derived.min_cop47}, if({derived.small}, {unit.hspf2} >= {derived.min_hspf2}, {unit.cop47} >= {derived.min_cop47} and {unit.cop17} >= {derived.min_cop17}))' },
    // Over the building
    { name: "fan_cooling", label: "fan cooling in this check", sum: { of: "{unit.cooling_capacity_btuh}" } },
    { name: "without_economizer", label: "without economizers", sum: { of: "{unit.cooling_capacity_btuh}", when: '{unit.economizer} = "none"' } },
    { name: "building_fixed", value: 'if({project.occupancy} = "group_r", {param.building_without_group_r}, {param.building_without})', unit: "Btu/h" },
    { name: "building_limit", label: "limit", value: "if({param.building_share} * {derived.fan_cooling} > {derived.building_fixed}, {param.building_share} * {derived.fan_cooling}, {derived.building_fixed})", unit: "Btu/h" },
  ],

  exceptions: [
    exception("economizer:process_humidity", "C403.5 exception 2", "more than 25% of the supply air serves spaces humidified above 35 °F dew point for a process", ["economizer"]),
    exception("economizer:under_20_hours", "C403.5 exception 3", "the system is expected to run under 20 hours a week", ["economizer"]),
    exception("economizer:open_refrigerated_cases", "C403.5 exception 4", "supermarket area with open refrigerated casework", ["economizer"]),
    exception("economizer:heat_recovery", "C403.5 exception 6", "heat recovery to C403.10.5", ["economizer"]),
    exception("economizer:vrf_with_doas", "C403.5 exception 7", "VRF with a dedicated outdoor air system", ["economizer"]),
    exception("demand_control_ventilation:no_zone_ddc", "C403.7.1 exception 2", "multiple-zone system without zone DDC reporting to a central panel", ["demand_control_ventilation"]),
    exception("demand_control_ventilation:makeup_air", "C403.7.1 exception 4", "more than 75% of the space's outdoor air makes up exhaust", ["demand_control_ventilation"]),
    exception("demand_control_ventilation:exempt_space_use", "C403.7.1 exception 5", "a space use the section exempts", ["demand_control_ventilation"]),
    exception("energy_recovery:prohibited_by_imc", "C403.7.4.2", "energy recovery is prohibited by the mechanical code", ["energy_recovery"]),
    exception("energy_recovery:lab_fume_hoods", "C403.7.4.2", "laboratory fume hood system meeting the exception", ["energy_recovery"]),
    exception("energy_recovery:heated_only_below_60", "C403.7.4.2", "spaces not cooled and heated to under 60 °F", ["energy_recovery"]),
    exception("energy_recovery:recovered_or_solar_heat", "C403.7.4.2", "more than 60% of outdoor air heating is site-recovered or solar", ["energy_recovery"]),
    exception("energy_recovery:small_exhaust", "C403.7.4.2", "the largest exhaust outlet is under 75% of the design outdoor air", ["energy_recovery"]),
    exception("energy_recovery:under_20_hours", "C403.7.4.2", "the system is expected to run under 20 hours a week", ["energy_recovery"]),
    exception("energy_recovery:hazardous_exhaust", "C403.7.4.2", "toxic, flammable, paint or corrosive exhaust", ["energy_recovery"]),
    exception("energy_recovery:grease_hoods", "C403.7.4.2", "commercial kitchen grease hood exhaust", ["energy_recovery"]),
    exception("energy_recovery:heating_ratio", "C403.7.4.2", "heating energy recovery in climate zones 0, 1 and 2", ["energy_recovery"]),
    exception("energy_recovery:cooling_ratio", "C403.7.4.2", "cooling energy recovery in climate zones 3C, 4C, 5B, 5C, 6B, 7 and 8", ["energy_recovery"]),
    exception("energy_recovery:dehumidification", "C403.7.4.2", "dehumidification with energy recovery in series with the coil", ["energy_recovery"]),
    exception("fan_power:pressure_relationship", "C403.8.1 exception 1", "hospital, vivarium or laboratory airflow control: takes the variable volume limit", []),
    exception("off_hours:continuous", "C403.4.2 exception 1", "the zones run continuously", ["setback", "automatic_start"]),
    exception("off_hours:small_load", "C403.4.2 exception 2", "6,800 Btu/h or less with a manual shutoff in reach", ["setback", "automatic_start"]),
  ],

  provisions: [
    {
      id: "minimum_cooling_efficiency",
      label: "Minimum cooling efficiency",
      section: "C403.3.2, Tables C403.3.2(1), (2) and (4)",
      cases: [
        { when: '{derived.class_cooling} = "no"', then: "unknown", reason: "This check doesn't hold the C403.3.2 row for this equipment class. Look it up." },
        { when: '{derived.class_cooling} = "pt" and {unit.cooling_capacity_btuh} > 0 Btu/h', then: "required", reason: "Packaged terminal unit: least EER {derived.min_eer}, equipment made from January 1, 2023." },
        { when: '{derived.small} and {derived.class_cooling} <> "no"', then: "required", reason: "Least SEER2 {derived.min_seer2}, equipment made from January 1, 2023." },
        { when: '{unit.cooling_capacity_btuh} > 0 Btu/h and {derived.class_cooling} <> "no" and ({derived.electric_or_no_heat} or not {derived.electric_or_no_heat})', then: "required", reason: "Least EER {derived.min_eer} and IEER {derived.min_ieer}, equipment made from January 1, 2023." },
        { then: "unknown" },
      ],
      provided: "{derived.cooling_met}",
      inputs: ["unit.cooling_capacity_btuh", "unit.equipment_class", "unit.heating_type", "unit.seer2", "unit.eer", "unit.ieer"],
    },
    {
      id: "minimum_heating_efficiency",
      label: "Minimum heating efficiency",
      section: "C403.3.2, Tables C403.3.2(2) and (4)",
      cases: [
        { when: '{unit.heating_type} = "none" or {unit.heating_type} = "electric_resistance"', then: "not_required", reason: "C403.3.2 sets no heating efficiency for this kind of heat." },
        { when: '{unit.heating_type} = "hot_water"', then: "not_required", reason: "The boiler or heat pump that makes the hot water is checked, not this coil." },
        { when: '{unit.heating_type} = "gas"', then: "required", section: "C403.3.2, Table C403.3.2(5)", reason: "Warm-air furnaces: 81% thermal efficiency from January 1, 2023 in the published table, whose size rows for gas read the same for small and large furnaces. Compare the furnace's own rating (AFUE or thermal efficiency) by hand." },
        { when: '{derived.class_heating} = "no"', then: "unknown", reason: "This check doesn't hold a heating minimum for this equipment class. Look it up." },
        { when: '{derived.class_heating} = "pt" and {unit.cooling_capacity_btuh} > 0 Btu/h', then: "required", reason: "Packaged terminal heat pump: least COP {derived.min_cop47} at 47 °F." },
        { when: '{derived.class_heating} = "hp" and {derived.small}', then: "required", reason: "Least HSPF2 {derived.min_hspf2}." },
        { when: '{derived.class_heating} = "hp" and {unit.cooling_capacity_btuh} > 0 Btu/h', then: "required", reason: "Least COP {derived.min_cop47} at 47 °F and {derived.min_cop17} at 17 °F." },
        { then: "unknown" },
      ],
      provided: [
        { when: '{unit.heating_type} = "gas"', then: "unknown", reason: "This check doesn't settle a furnace." },
        { when: "{derived.heating_met}", then: "yes" },
        { when: "not {derived.heating_met}", then: "no" },
        { then: "unknown" },
      ],
      inputs: ["unit.heating_type", "unit.equipment_class", "unit.cooling_capacity_btuh", "unit.hspf2", "unit.cop47", "unit.cop17", "unit.afue"],
    },
    {
      id: "economizer",
      label: "Air economizer",
      warn: true,
      section: "C403.5",
      cases: [
        { when: "{unit.cooling_capacity_btuh} < {derived.economizer_from} or {unit.cooling_at_most} < {derived.economizer_from}", then: "not_required", reason: "Below {derived.economizer_from} for one fan system. The building's total cooling without economizers is limited too: see the building result." },
        { when: "{derived.zone_exempt}", then: "not_required", section: "C403.5 exception 1", reason: "Exception 1: fan systems without chilled water in climate zone {project.climate_zone}." },
        { when: "{derived.beats_minimum}", then: "not_required", must_show: true, section: "C403.5 exception 5, Table C403.5(2)", reason: "Exception 5: the rated efficiency is at least {derived.efficiency_credit} above the minimum. The table says EER or IPLV; confirm the rating the reviewer accepts." },
        { then: "required", reason: "At or above {derived.economizer_from} for one fan system, climate zone {project.climate_zone}. No exception is stated." },
      ],
      provided: '{unit.economizer} <> "none"',
      open: "The limit is {derived.economizer_from} for one fan system, and some climate zones are excepted.",
      inputs: ["unit.cooling_capacity_btuh", "project.climate_zone", "unit.economizer"],
    },
    {
      id: "economizer_high_limit",
      label: "Economizer high-limit shutoff",
      section: "C403.5.3.3, Table C403.5.3.3",
      cases: [
        { when: "not {derived.air_economizer}", then: "not_required", reason: "No air economizer is required or fitted." },
        { when: "not {stated.project.climate_zone}", then: "required", reason: "The dry-bulb setting, and whether a differential dry bulb is allowed, depend on the climate zone. An enthalpy control also needs {param.high_limit_dry_bulb_with_enthalpy} or lower, and a fixed one {param.high_limit_enthalpy} or lower, adjusted for altitude." },
        { then: "required", reason: "Climate zone {project.climate_zone}: fixed dry bulb shuts off at {derived.dry_bulb_limit} or lower; differential dry bulb allowed: {derived.differential_allowed}; an enthalpy control also needs {param.high_limit_dry_bulb_with_enthalpy} or lower, and a fixed one {param.high_limit_enthalpy} or lower, adjusted for altitude." },
      ],
      provided: 'if({unit.economizer_high_limit} = "differential_dry_bulb", {derived.differential_allowed}, if({unit.economizer_high_limit} = "fixed_dry_bulb", {unit.economizer_high_limit_f} <= {derived.dry_bulb_limit}, {unit.economizer_high_limit_f} <= {param.high_limit_dry_bulb_with_enthalpy} and ({unit.economizer_high_limit} <> "fixed_enthalpy_fixed_dry_bulb" or {unit.economizer_high_limit_btu_lb} <= {param.high_limit_enthalpy})))',
      open: "It follows the economizer.",
      inputs: ["unit.economizer_high_limit", "unit.economizer_high_limit_f", "unit.economizer_high_limit_btu_lb", "project.climate_zone"],
    },
    {
      id: "economizer_relief",
      label: "Economizer relief air",
      short: "relief air",
      warn: true,
      section: "C403.5.3.4",
      cases: [
        { when: "not {derived.air_economizer}", then: "not_required", reason: "No air economizer is required or fitted." },
        { then: "required", reason: "An air economizer must be able to relieve the extra outdoor air, with the outlet placed so it isn't drawn back in. Relief capacity isn't checked here." },
      ],
      provided: '{unit.economizer_relief} <> "none"',
      open: "It follows the economizer.",
      inputs: ["unit.economizer_relief"],
    },
    {
      id: "economizer_fault_detection",
      label: "Economizer fault detection",
      section: "C403.5.5",
      cases: [
        { when: "not {derived.air_economizer}", then: "not_required", reason: "No air economizer is required or fitted." },
        { then: "required", reason: "Air-cooled unitary direct-expansion units with an air economizer need fault detection and diagnostics." },
      ],
      provided: "{unit.economizer_fault_detection}",
      open: "It follows the economizer.",
      inputs: ["unit.economizer_fault_detection"],
    },
    {
      id: "demand_control_ventilation",
      label: "Demand control ventilation",
      warn: true,
      section: "C403.7.1",
      cases: [
        { when: "{unit.energy_recovery_ratio_pct} >= {param.recovery_ratio}", then: "not_required", must_show: true, reason: "Exception 1: energy recovery at a {unit.energy_recovery_ratio_pct} enthalpy recovery ratio." },
        { when: '{unit.system_zoning} = "multiple_zone" and {unit.outdoor_cfm} < {param.dcv_multi_zone_exempt_below}', then: "not_required", must_show: true, reason: "Exception 3: a multiple-zone system under {param.dcv_multi_zone_exempt_below} of outdoor air." },
        { when: '{unit.system_zoning} = "single_zone" and {result.economizer} = "required"', then: "required", reason: "A single-zone system that must have an economizer." },
        { when: "{derived.dense_room} and {derived.outdoor_air_system}", then: "required", reason: "Serves a room over {param.dense_room_area} with {param.dense_room_people} or more people per 1,000 ft², on a system with an economizer, a modulating outdoor damper or more than {param.dcv_outdoor_air} of outdoor air." },
        { then: "not_required", reason: "Not a single-zone system that must have an economizer, and no dense room over {param.dense_room_area} on a system with an economizer, a modulating outdoor damper or more than {param.dcv_outdoor_air} of outdoor air." },
      ],
      provided: "{unit.demand_control_ventilation}",
      inputs: ["unit.system_zoning", "unit.outdoor_cfm", "derived.dense_room"],
    },
    {
      id: "energy_recovery",
      label: "Energy recovery",
      warn: true,
      section: "C403.7.4.2, Tables C403.7.4.2(1) and (2)",
      cases: [
        { when: "{unit.outdoor_cfm} = 0 cfm", then: "not_required", reason: "The unit brings in no outdoor air." },
        { when: "{unit.outdoor_cfm} > {unit.supply_airflow_cfm}", then: "unknown", reason: "The outdoor airflow is more than the supply airflow. Check both." },
        { when: "{derived.outdoor_share} < 10 %", then: "not_required", reason: "Under 10% outdoor air at full design airflow, below both tables." },
        { when: '{derived.needs_recovery} and {project.climate_zone} = "6B" and {derived.outdoor_share} >= 20 % and {derived.outdoor_share} < 30 % and {project.ventilation_hours_per_year} < {param.recovery_hours}', then: "required", reason: 'Supply air is at or past {derived.recovery_short}, a cell printed "26,5000" and read as 26,500: confirm it. The recovery ratio must be at least {param.recovery_ratio}.' },
        { when: "{derived.needs_recovery}", then: "required", reason: "At {derived.outdoor_share} outdoor air in climate zone {project.climate_zone}, the supply air limit is {derived.recovery_short} under 8,000 h/yr of ventilation and {derived.recovery_long} from there. The recovery ratio must be at least {param.recovery_ratio}, with bypass or controls for the economizer." },
        { then: "not_required", reason: "At {derived.outdoor_share} outdoor air in climate zone {project.climate_zone}, the supply air limit is {derived.recovery_short} under 8,000 h/yr of ventilation and {derived.recovery_long} from there." },
      ],
      provided: "{unit.energy_recovery_ratio_pct} >= {param.recovery_ratio}",
      inputs: ["unit.supply_airflow_cfm", "unit.outdoor_cfm", "project.climate_zone", "project.ventilation_hours_per_year", "unit.energy_recovery_ratio_pct"],
    },
    {
      id: "outdoor_damper",
      label: "Outdoor air damper leakage",
      section: "C403.7.7",
      cases: [
        { when: '{unit.outdoor_cfm} = 0 cfm and not ({stated.unit.economizer} and {unit.economizer} = "air")', then: "not_required", reason: "The unit brings in no outdoor air." },
        { then: "required", reason: "An outdoor air intake needs a Class I motorized damper leaking no more than {param.damper_motorized} at 1 in. w.g., labeled to AMCA 500D, that closes when the spaces aren't in use." },
      ],
      provided: "{unit.outdoor_damper_motorized} and {unit.outdoor_damper_leakage_cfm_ft2} <= {param.damper_motorized}",
      open: "Give 0 if the unit has no outdoor air intake.",
      inputs: ["unit.outdoor_cfm", "unit.outdoor_damper_motorized", "unit.outdoor_damper_leakage_cfm_ft2"],
    },
    {
      id: "exhaust_damper",
      label: "Exhaust and relief damper leakage",
      section: "C403.7.7 and its exception",
      cases: [
        { when: '{unit.exhaust_air_cfm} > 0 cfm or ({stated.unit.economizer_relief} and {unit.economizer_relief} <> "none") or {derived.air_economizer}', then: "required", reason: "A motorized damper may leak {param.damper_motorized} at 1 in. w.g. A gravity damper is allowed only under {param.gravity_below_stories} stories above grade, in climate zones 0 to 3, or at {param.gravity_exhaust} or less, and may leak {param.damper_gravity}, or {param.damper_gravity_small} when either dimension is under {param.damper_small_below}." },
        { then: "not_required", reason: "The unit has no exhaust or relief opening." },
      ],
      provided: "if({unit.exhaust_damper_motorized}, {unit.exhaust_damper_leakage_cfm_ft2} <= {param.damper_motorized}, {derived.gravity_allowed} and ({unit.exhaust_damper_leakage_cfm_ft2} <= {param.damper_gravity} or ({unit.exhaust_damper_leakage_cfm_ft2} <= {param.damper_gravity_small} and {unit.exhaust_damper_min_dimension_in} < {param.damper_small_below})))",
      open: "Give 0 exhaust if it has no such opening.",
      inputs: ["unit.exhaust_air_cfm", "unit.exhaust_damper_motorized", "unit.exhaust_damper_leakage_cfm_ft2", "project.stories_above_grade"],
    },
    {
      id: "fan_power",
      label: "Fan power limit",
      section: "C403.8.1, Table C403.8.1(1)",
      cases: [
        { when: "{unit.fan_system_motor_hp} <= {param.fan_power_above}", then: "not_required", reason: "{param.fan_power_above} or less of fan system motors." },
        { then: "required", reason: "Over {param.fan_power_above}. Limits: constant volume {derived.max_hp_constant} nameplate or {derived.max_bhp_constant} brake; variable volume {derived.max_hp_variable} or {derived.max_bhp_variable}. Either one passes. The brake figures include a {derived.fan_adjustment} pressure adjustment." },
      ],
      provided: [
        { when: "{derived.fan_power_met}", then: "yes" },
        { when: "not {derived.fan_power_met} and {stated.unit.fan_system_bhp} and {stated.unit.fan_pressure_adjustment_hp}", then: "no" },
        { when: "not {derived.fan_power_met}", then: "unknown", reason: "Over the nameplate limit. State the fan brake horsepower (fan_system_bhp) and the pressure adjustment with any credits (fan_pressure_adjustment_hp)." },
        { then: "unknown" },
      ],
      open: "Count every fan in the system: supply, return, relief, exhaust and terminal. The limit applies above {param.fan_power_above}.",
      inputs: ["unit.fan_system_motor_hp", "unit.fan_system_bhp", "unit.supply_airflow_cfm", "unit.fan_volume_control"],
    },
    {
      id: "fan_control",
      label: "Supply fan speed control",
      short: "two-speed fan",
      warn: true,
      section: "C403.8.6.1, Table C403.8.6.1",
      cases: [
        { when: "{unit.cooling_capacity_btuh} < {param.fan_control_from} or {unit.cooling_at_most} < {param.fan_control_from}", then: "not_required", reason: "Direct-expansion cooling below {param.fan_control_from}." },
        { then: "required", reason: "Direct-expansion cooling at or above {param.fan_control_from}: a fan with two or more stages, low speed at {param.fan_low_speed} or less using {param.fan_low_power} power or less. A unit that modulates to supply air temperature has a tighter limit (50% speed, 30% power): check it by hand." },
      ],
      provided: "{unit.fan_low_speed_pct} <= {param.fan_low_speed} and {unit.fan_low_power_pct} <= {param.fan_low_power}",
      open: "The limit is {param.fan_control_from}.",
      inputs: ["unit.cooling_capacity_btuh", "unit.fan_low_speed_pct", "unit.fan_low_power_pct"],
    },
    {
      id: "setback",
      label: "Off-hour setback",
      section: "C403.4.2, C403.4.2.1 and C403.4.2.2",
      cases: [{ then: "required", reason: "Each zone needs setback to 55 °F heating and 85 °F cooling, on a time clock or programmable control with seven daily schedules." }],
      provided: "{unit.setback_control}",
    },
    {
      id: "automatic_start",
      label: "Automatic (optimum) start",
      section: "C403.4.2.3",
      cases: [{ then: "required", reason: "Each HVAC system needs controls that adjust its daily start time. The code calls this automatic start; it has no capacity limit below which it drops out." }],
      provided: "{unit.automatic_start}",
    },
    {
      id: "electric_heat",
      label: "Electric resistance heat",
      section: "C403.4.1.1",
      cases: [
        { when: '{unit.heating_type} = "heat_pump" and {unit.supplemental_heat_kw} > 0 kW', then: "required", reason: `Supplementary heat may run only when the compressor can't hold the setting, in defrost, or when the compressor or thermostat fails. ${NO_ELECTRIC_CAP}` },
        { when: '{unit.heating_type} = "electric_resistance" and {unit.system_zoning} <> "single_zone"', then: "unknown", section: "C403, C403.6.1", reason: `${NO_ELECTRIC_CAP} Reheat on a multiple-zone system is limited by C403.6.1, which this check doesn't read.` },
        { when: '{unit.heating_type} = "electric_resistance"', then: "not_required", section: "C403", reason: `${NO_ELECTRIC_CAP} Confirm the local amendments.` },
        { when: 'coalesce({unit.heating_type}, "") = ""', then: "unknown", reason: "State the heating type (heating_type)." },
        { then: "not_required", reason: "The unit has no electric resistance heat." },
      ],
      provided: "{unit.supplemental_heat_lockout}",
      inputs: ["unit.heating_type", "unit.supplemental_heat_kw", "unit.supplemental_heat_lockout"],
    },
  ],

  overall: [
    {
      id: "building_economizer",
      label: "Building cooling without economizers",
      section: "C403.5",
      warn: true,
      cases: [{ then: "required", reason: "{least.without_economizer} of {least.fan_cooling} is stated without economizers. The limit is the greater of {derived.building_fixed} and {param.building_share} of the total. It covers the units in this check: include every fan cooling unit in the building." }],
      provided: [
        { when: "{most.without_economizer} <= {derived.building_limit}", then: "yes" },
        { when: "{least.without_economizer} > {derived.building_limit}", then: "no" },
        { then: "unknown" },
      ],
      inputs: ["least.fan_cooling", "least.without_economizer", "derived.building_limit"],
    },
  ],

  not_checked: [
    "compressor staging with an economizer (Table C403.5.1)",
    "duct and pipe insulation and sealing (C403.11)",
    "terminal reheat (C403.6)",
    "chilled water, hydronic and refrigeration systems",
    "kitchen and garage exhaust",
    "commissioning (C408) and the additional efficiency credits (C406)",
  ],
};
