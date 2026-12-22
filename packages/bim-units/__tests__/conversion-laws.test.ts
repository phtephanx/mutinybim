import assert from "node:assert/strict";
import {
  convert,
  KIND_IDS,
  measure,
  measureIn,
  qty,
  sameDimension,
  STANDARD_GRAVITY,
  to,
  UNITS,
  unitsFor,
  UnitError,
  type Kind,
  type UnitCode,
} from "@permitzip/bim-units";

function assertNear(actual: number, expected: number, name: string): void {
  // Affine conversions need an absolute allowance around zero because the
  // intermediate Kelvin offset is not zero. Large values need a relative one.
  const allowed = 2e-12 + 5e-14 * Math.abs(expected);
  assert(Number.isFinite(actual) && Math.abs(actual - expected) <= allowed,
    `${name}: expected ${expected}, received ${actual} (absolute error limit ${allowed})`);
}

it("a pound of mass at standard gravity exerts one pound-force", () => {
  assert.equal(STANDARD_GRAVITY, 9.80665);
  assert.equal(convert(1, "lbf", "N"), 4.4482216152605);
  assertNear(qty("mass", 1, "lb") * STANDARD_GRAVITY, qty("force", 1, "lbf"), "lb at standard gravity");
});

function assertUnitError(run: () => unknown, code: UnitError["code"]): void {
  assert.throws(run, (error: unknown) => error instanceof UnitError && error.code === code);
}

function exercise<K extends Kind>(kind: K, samples: readonly number[]): number {
  const units = unitsFor(kind);
  let observations = 0;
  assert(units.length > 0, kind + " has no unit to exercise");
  for (const from of units) for (const dest of units) {
    for (const value of samples) {
      const row = `${kind}: ${value} ${from} → ${dest}`;
      const canonical = qty(kind, value, from);
      const target = to(canonical, dest);
      const recovered = to(qty(kind, target, dest), from);
      assertNear(recovered, value, row + " and back");
      assertNear(convert(value, from, dest), target, row + " via the untyped conversion");
      assertNear(measureIn(measure(kind, value, from), dest), target, row + " via a tagged measure");
      observations++;
    }
  }
  return observations;
}

function seededSamples(): number[] {
  let bits = 0x9e3779b9;
  return Array.from({ length: 64 }, (_, i) => {
    bits ^= bits << 13;
    bits ^= bits >>> 17;
    bits ^= bits << 5;
    const magnitude = 10 ** ((i % 13) - 6);
    return ((bits >>> 0) / 0x80000000 - 1) * magnitude;
  });
}

it("round-trips deterministic typed samples through every registered unit pair within a kind", () => {
  const samples = [0, -0, -273.15, 32, 1e-9, -1e-9, 1, -1, 1e6, -1e6, ...seededSamples()];
  const observations = KIND_IDS.reduce((sum, kind) => sum + exercise(kind, samples), 0);
  assert(observations > samples.length * KIND_IDS.length, "exercise nonidentity conversions as well as identity");
});

it("checks independent length, power and volume anchors rather than only invertibility", () => {
  // International foot and US liquid gallon definitions, and the SI kilo prefix,
  // expressed without reading the conversion factors from the production registry.
  // https://www.nist.gov/pml/special-publication-811/nist-guide-si-appendix-b-conversion-factors/nist-guide-si-appendix-b8
  const metresPerFoot = 0.3048;
  const metresPerInch = 0.0254;
  assertNear(to(qty("length", 17.25, "ft"), "mm"), 17.25 * metresPerFoot * 1000, "international foot");
  assertNear(to(qty("area", 4, "ft2"), "mm2"), 4 * (metresPerFoot * 1000) ** 2, "square international foot");
  assertNear(to(qty("volume", 2, "gal"), "L"), 2 * 231 * metresPerInch ** 3 * 1000, "US liquid gallon");
  assertNear(to(qty("power_real", 1.25, "kW"), "W"), 1250, "kilowatt");
  assertNear(to(qty("power_apparent", 1.25, "kVA"), "VA"), 1250, "kilovolt-ampere");
});

it("distinguishes an affine temperature from a temperature difference using independent equations", () => {
  // https://www.nist.gov/pml/owm/si-units-temperature
  for (const f of [-459.67, -40, 0, 32, 69.8, 212, 1000]) {
    const c = (f - 32) / 1.8;
    const absolute = qty("temperature", f, "degF");
    const delta = qty("temperature_delta", f, "delta_degF");
    assertNear(to(absolute, "degC"), c, f + " °F → °C");
    assertNear(to(absolute, "K"), c + 273.15, f + " °F → K");
    assertNear(to(qty("temperature", c + 273.15, "K"), "degF"), f, f + " °F via Kelvin and back");
    assertNear(to(delta, "delta_degC"), f / 1.8, f + " Δ°F → Δ°C");
    assertNear(to(delta, "K"), f / 1.8, f + " Δ°F → Kelvin difference");
  }
  // The K code is shared. Choosing it must not discard the runtime quantity kind.
  assertUnitError(() => measureIn(measure("temperature", 300, "K"), "delta_degF"), "unit_not_in_kind");
  assertUnitError(() => measureIn(measure("temperature_delta", 30, "K"), "degF"), "unit_not_in_kind");
});

it("rejects known same-dimension but incompatible units in both directions", () => {
  const incompatible = [
    ["W", "VA"],
    ["kW", "kVA"],
    ["VA", "var"],
    ["J", "N.m"],
    ["WSFU", "DFU"],
    ["degF", "delta_degF"],
    ["degC", "delta_degC"],
  ] as const satisfies readonly (readonly [UnitCode, UnitCode])[];

  for (const [a, b] of incompatible) {
    assert(sameDimension(UNITS[a].dimension, UNITS[b].dimension), `${a} and ${b} must use the same dimension for this control`);
    assertUnitError(() => convert(1, a, b), "kind_mismatch");
    assertUnitError(() => convert(1, b, a), "kind_mismatch");
  }
  assertUnitError(() => convert(1, "W", "ft"), "dimension_mismatch");
  assertUnitError(() => measureIn(measure("power_apparent", 1250, "VA"), "W"), "unit_not_in_kind");
});