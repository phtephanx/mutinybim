// SPDX-License-Identifier: Apache-2.0
import { createSiteContextHandler, openElevation, type SiteContextHandlerOptions } from "@permitzip/bim-site-context";
import { copernicusGlo30 } from "./copernicus-dem";

/**
 * The shared `POST /api/site-context` handler with the dev server's one
 * addition: `BIM_DEM_SOURCE=copernicus-glo30` reads live terrain from
 * Copernicus GLO-30 instead of Open-Elevation (DEM.md).
 */
export function createLocalSiteContextHandler(options: SiteContextHandlerOptions = {}) {
  const demSource = options.demSource ??
    (process.env.BIM_DEM_SOURCE === "copernicus-glo30" ? copernicusGlo30() : openElevation);
  return createSiteContextHandler({ ...options, demSource });
}
