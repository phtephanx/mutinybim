// SPDX-License-Identifier: Apache-2.0

import { measureIn, type Measure } from "@permitzip/bim-units";
import { SCHOOL_LIGHTING_2020, SPACE_USE_RATE_TARGETS } from "./space-uses";
import { densityLoads, derivedDemandProfileProblems, isDerivedDemandProfile, validateDemandProfile, type DemandProfile, type StoredDemandProfile } from "@permitzip/bim-calc";
import { demandProfileItemKeyIssues, type DemandProfileItem } from "./items/demand-profile";

/**
 * Demand-profile validation over `@permitzip/bim-calc`, so a library bundle's
 * `demand_profile` items are checked by the evaluator that will run them.
 * Kept out of the package index — mirroring `@permitzip/bim-library/bim-formula`
 * — so the core of `@permitzip/bim-library` stays free of runtime engine
 * dependencies and light on first-chunk browser imports.
 */

/** Plain-words problems with a stored demand profile (whole or derived); empty when valid. */
export function bimDemandProfileCheck(profile: Readonly<Record<string, unknown>>): string[] {
  if (isDerivedDemandProfile(profile as unknown as StoredDemandProfile)) {
    return derivedDemandProfileProblems(profile).map((problem) => `${problem}.`);
  }
  return validateDemandProfile(profile as unknown as DemandProfile);
}

/**
 * What is wrong with a `demand_profile` library item, in words; none when it
 * can be used. A derived profile's base is resolved where it is used (the base
 * may be a code profile an add-on registers), so only its shape is checked here.
 */
export function demandProfileItemIssues(item: DemandProfileItem): string[] {
  return [...demandProfileItemKeyIssues(item), ...bimDemandProfileCheck(item.profile).map((problem) => `its profile: ${problem}`)];
}

/** Independent US customary school/university area minimum. No demand or connected-load edits. */
export function schoolLightingMinimum2020(area: Measure) {
  if (area?.kind !== "area" || !Number.isFinite(area.value) || area.value <= 0) {
    throw new Error("Give a positive floor area for the school lighting check.");
  }
  const { lines } = densityLoads(SCHOOL_LIGHTING_2020, SPACE_USE_RATE_TARGETS, { areaM2: measureIn(area, "m2"), occupants: null });
  const lighting = lines[0];
  if (!lighting || !Number.isFinite(lighting.value)) throw new Error("Check the school floor area and lighting rate.");
  return {
    areaFt2: measureIn(area, "ft2"),
    vaPerFt2: SCHOOL_LIGHTING_2020.rates[0].value,
    minimumVa: lighting.value,
    continuousIncluded: true,
    citation: lighting.source,
    verified: SCHOOL_LIGHTING_2020.rates[0].cite.verified,
  };
}
