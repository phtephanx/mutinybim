/**
 * @jest-environment node
 *
 * Sheet M-301: the winter heating duty of 201 Conference and the heat pump
 * input it needs, worked at seed time by mech.space_heating_load and
 * mech.heat_pump_electrical from the Showcase's own envelope, infiltration,
 * outdoor air and winter design day (mech.building_envelope_summary).
 */
import type { CalcRun } from "@permitzip/bim-calc";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { HEATING_DUTY_SPACE, showcaseHeatingDuty, showcaseHeatingDutyNote } from "../src/seed/showcase-heating-duty";

const model = createShowcaseDemoModel();
const note = JSON.stringify(model.elements["note-m301-heating-duty"]);

const value = (run: CalcRun, key: string) => Number(run.values.find((v) => v.key === key)?.value);

describe("Showcase M-301: winter heating duty from the model", () => {
  it("includes 88 square feet of windows once alongside the net walls and roof, then adds the fan once", () => {
    const { heat, power } = showcaseHeatingDuty(model);
    // Independent check of room 201. Net walls + roof + glazing at the winter dry bulb.
    const delta = 21.1 - (-10);
    // The roof's type declares architecture.roof_standing_seam_r30, whose layers give its U (within 5 % of the
    // authored 0.17): films 0.17 + 2 mm metal/50 + 220 mm batt/0.038 + 120 mm slab/1.7 + 19 mm oak/0.18,
    // which the envelope report carries to three places (0.163).
    const roofU = Math.round(1000 / (0.17 + 0.002 / 50 + 0.22 / 0.038 + 0.12 / 1.7 + 0.019 / 0.18)) / 1000;
    const opaque = (13.331962 * 0.22 + 19.650686 * 0.23 + 35.60004 * roofU) * delta;
    const windows = 8.172176 * 1.98 * delta; // M-303 rounds this to 88 ft².
    expect(windows).toBeCloseTo(503, 0);
    expect(value(heat, "envelope_w")).toBeCloseTo(opaque + windows, 2);
    // 22.993 cfm leakage gets no recovery. ERV acts only on balanced ventilation.
    const wattsPerCfm = (100730 / (287.05 * 263.15)) * 1006 * 0.00047194745 * delta;
    const total = opaque + windows + wattsPerCfm * (22.993 + 117.174 * (1 - 0.7 * 0.75));
    expect(value(heat, "heating_w")).toBeCloseTo(total, 0);
    expect(value(power, "electrical_kw")).toBeCloseTo((total / 3 + 90) / 1000, 3);
    expect(note).toContain("WINTER ALTERNATE, 201 CONFERENCE");
    expect(note).toContain("Snapshot at model creation");
    expect(note).toContain(`${Math.round(total).toLocaleString("en-US")} W`);
    expect(note).toContain(`${((total / 3 + 90) / 1000).toFixed(3)} kW`);
  });

  it("follows the model: more leakage in 201 Conference raises the printed duty", () => {
    const sp = model.elements[HEATING_DUTY_SPACE];
    if (sp?.kind !== "space") throw new Error("missing 201 Conference");
    const leaky = { ...model, elements: { ...model.elements, [HEATING_DUTY_SPACE]: { ...sp, values: { ...sp.values, "mechanical.infiltration_ach": 0.6 } } } };
    const before = showcaseHeatingDuty(model);
    const after = showcaseHeatingDuty(leaky);
    const w = (d: typeof before) => Number(d.heat.values.find((v) => v.key === "heating_w")?.value);
    // Twice the leakage adds the same 453 W again; nothing else moves.
    expect(w(after) - w(before)).toBeCloseTo(453, -1);
    expect(JSON.stringify(showcaseHeatingDutyNote(leaky))).toContain(`${Math.round(w(after)).toLocaleString("en-US")} W`);
    const seeded = showcaseHeatingDutyNote(model);
    if (seeded.type !== "create_text_note") throw new Error("expected a text note");
    const item = model.elements["note-m301-heating-duty"];
    if (item?.kind !== "drawing_item") throw new Error("missing M-301 heating note");
    expect(item.note?.paragraphs).toEqual(seeded.paragraphs);
  });
});
