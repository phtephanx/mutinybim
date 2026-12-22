// SPDX-License-Identifier: Apache-2.0
export type DemLocation = { readonly latitude: number; readonly longitude: number };

/** Server-side provider. Indices are local to one batch. Report only supported samples. */
export interface DemSource {
  readonly id: string;
  readonly provider: string;
  readonly resolutionM: number;
  readonly surface: "DSM" | "DTM";
  readonly notice: string;
  readonly maxDimension: number;
  readonly batchSize: number;
  read(batch: {
    locations: readonly DemLocation[];
    fetchImpl: typeof fetch;
    signal: AbortSignal;
    accept(index: number, elevationM: number): void;
  }): Promise<void | "quota" | "denied">;
}

/** Land DSM bounds in metres. Reject finite raster fill values (e.g. -32768)
 * without imposing terrestrial limits on other injected sources. */
export function isLandElevationM(value: unknown): boolean {
  return typeof value === "number" && value >= -500 && value <= 9000;
}

/** The fields of parsed JSON, or none if it isn't an object. Check each one before use. */
function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? { ...value } : {};
}

// https://open-elevation.com/ • 500 coordinates per IP per month without a key.
// Keep the old total. Our 25-point POST limit is local, not a provider promise.
export const openElevation: DemSource = {
  id: "open-elevation", provider: "Open-Elevation SRTM", resolutionM: 250, surface: "DSM",
  notice: "Open-Elevation SRTM ≈250 m, approximate, not survey. Keyless allowance 500 coordinates/month/IP.",
  maxDimension: 7, batchSize: 25,
  async read({ locations, fetchImpl, signal, accept }) {
    const response = await fetchImpl("https://api.open-elevation.com/api/v1/lookup", {
      method: "POST", signal, headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ locations, dataset: "srtm-250m" }),
    });
    if (response.status === 429) return "quota";
    if (response.status === 401 || response.status === 403) return "denied";
    if (!response.ok) return;
    const { results } = fieldsOf(await response.json());
    if (!Array.isArray(results) || results.length > locations.length) return;
    // With a dataset selector, null marks missing data and a tagged zero is real.
    // Legacy servers omit the tag and return zero for missing ground.
    for (const item of results) {
      const { latitude, longitude, elevation, dataset } = fieldsOf(item);
      if (typeof latitude !== "number" || typeof longitude !== "number" || typeof elevation !== "number" || !isLandElevationM(elevation)) continue;
      if (dataset === undefined ? elevation === 0 : dataset !== "srtm-250m") continue;
      const index = locations.findIndex(p => Math.abs(latitude - p.latitude) <= 1e-6 && Math.abs(longitude - p.longitude) <= 1e-6);
      if (index >= 0) accept(index, elevation);
    }
    return undefined;
  },
};
