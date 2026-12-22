// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * One unit, an east room and a west room, worked by hand.
 *
 *                      10 AM      3 PM
 *   East, sensible    5,000 W    2,000 W
 *   West, sensible    1,500 W    5,200 W
 *   Latent, each        500 W      500 W
 *   Outdoor air, per m³/s: 6,000 W sensible at 10 AM and 13,000 W at 3 PM, 15,000 W latent at both
 *
 *   Outdoor air 0.2 m³/s. Fan 0.8 m³/s × 250 Pa ÷ 0.5 = 400 W.
 *   10 AM: 6,500 + 1,200 + 400 = 8,100 sensible, 1,000 + 3,000 = 4,000 latent: 12,100 W
 *    3 PM: 7,200 + 2,600 + 400 = 10,200 sensible, 4,000 latent: 14,200 W, the peak
 *   The rooms' own peaks add to 5,500 + 5,700 = 11,200 W, but the rooms never pass 8,200 W together.
 *
 *   With a wheel that takes 70 % of the sensible and 60 % of the latent off the outdoor air:
 *    3 PM: 7,200 + 780 + 400 = 8,380 sensible, 1,000 + 1,200 = 2,200 latent: 10,580 W
 */
import { DEFAULT_SUPPLY_FAN, supplyFanHeatW, unitCoolingPeak, type RoomCoolingHour } from "../src/solver/unit-peak";

const hour = (at: number, roomSensibleW: number, conditionId = "july"): RoomCoolingHour => ({
  conditionId, hour: at, roomSensibleW, roomLatentW: 500,
  outdoorAirSensibleJPerM3: at === 10 ? 6000 : 13_000, outdoorAirLatentJPerM3: 15_000,
});
const EAST = { supplyAirflowM3PerS: 0.4, coolingHours: [hour(10, 5000), hour(15, 2000)] };
const WEST = { supplyAirflowM3PerS: 0.4, coolingHours: [hour(10, 1500), hour(15, 5200)] };
const FAN = supplyFanHeatW(0.8, 250, 0.5);

describe("a unit's cooling load at its own peak hour", () => {
  it("adds every room at the same hour, then the outdoor air and the fan", () => {
    expect(FAN).toBe(400);
    const peak = unitCoolingPeak({ rooms: [EAST, WEST], outdoorAirM3PerS: 0.2, fanHeatW: FAN });
    expect(peak).toMatchObject({ conditionId: "july", hour: 15, roomSensibleW: 7200, roomLatentW: 1000, fanHeatW: 400 });
    expect(peak?.outdoorAirSensibleW).toBeCloseTo(2600, 6);
    expect(peak?.outdoorAirLatentW).toBeCloseTo(3000, 6);
    expect(peak?.totalW).toBeCloseTo(14_200, 6);
  });

  it("takes energy recovery off the outdoor air only", () => {
    const peak = unitCoolingPeak({ rooms: [EAST, WEST], outdoorAirM3PerS: 0.2, fanHeatW: FAN, recovery: { sensible: 0.7, latent: 0.6 } });
    expect(peak?.sensibleW).toBeCloseTo(8380, 6);
    expect(peak?.latentW).toBeCloseTo(2200, 6);
    expect(peak?.totalW).toBeCloseTo(10_580, 6);
  });

  it("never adds hours from two design days", () => {
    const august = { ...WEST, coolingHours: [hour(15, 5200, "august")] };
    const peak = unitCoolingPeak({ rooms: [EAST, august], outdoorAirM3PerS: 0, fanHeatW: 0 });
    // Neither design day has every room. A single-room maximum is not a unit peak.
    expect(peak).toBeNull();
  });

  it("refuses partial and duplicate hours, unknown return flow, and invalid recovery", () => {
    const unit = { rooms: [EAST, WEST], outdoorAirM3PerS: 0.2, fanHeatW: FAN };
    for (const coolingHours of [[], [hour(10, 500)], [hour(10, 500), hour(10, 500)]]) {
      expect(unitCoolingPeak({ ...unit, rooms: [EAST, { ...WEST, coolingHours }] })).toBeNull();
    }
    expect(unitCoolingPeak({ ...unit, rooms: [{ ...EAST, supplyAirflowM3PerS: 0 }] })).toBeNull();
    expect(unitCoolingPeak({ ...unit, recovery: { sensible: 1.1, latent: 0.6 } })).toBeNull();
    expect(unitCoolingPeak({ ...unit, fanHeatW: NaN })).toBeNull();
  });

  it("counts an entered load in full at every hour, on top of the worked load or instead of it", () => {
    const enteredLoad = { sensibleW: 1000, latentW: 200 };
    const total = (enteredOnly: boolean) => unitCoolingPeak({ rooms: [EAST, { ...WEST, enteredLoad, enteredOnly }], outdoorAirM3PerS: 0, fanHeatW: 0 });
    expect(total(false)).toMatchObject({ hour: 15, totalW: 7200 + 1000 + 1200 });
    // East's morning is the peak once the west room is a flat 1,200 W.
    expect(total(true)).toMatchObject({ hour: 10, totalW: 5500 + 1200 });
  });

  it("has no peak without a worked hour, and assumes the export's fan", () => {
    expect(unitCoolingPeak({ rooms: [], outdoorAirM3PerS: 1, fanHeatW: 100 })).toBeNull();
    expect(DEFAULT_SUPPLY_FAN).toEqual({ pressureRisePa: 600, totalEfficiency: 0.62 });
  });
});
