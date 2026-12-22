# Local terrain sources

Site context starts offline. With `BIM_LIVE_SITE_CONTEXT=1` the terrain layer
uses [Open-Elevation](https://open-elevation.com/) unless configured otherwise.
It sends the coordinates of the site grid. Two POST batches of 25 and 24 keep
the total at 49 regardless of extent. The public keyless allowance is 500
coordinates per IP per month. The 250 m SRTM surface cannot resolve small
lots. A quota refusal can follow a successful first batch.

With the explicit selector, [Open-Elevation](https://open-elevation.com/#docs)
labels genuine zero readings with the requested dataset. Null or mismatched
dataset IDs withhold terrain. [Older responses](https://github.com/Jorl17/open-elevation/blob/master/docs/api.md)
omit the ID and also use zero for missing ground, so only nonzero legacy
readings count toward coverage. Both built-in land elevation sources reject
samples outside −500 to 9,000 m so numeric fill values cannot become terrain.

For a no-key [GLO-30](https://registry.opendata.aws/copernicus-dem/) trial
use `BIM_LIVE_SITE_CONTEXT=1 BIM_DEM_SOURCE=copernicus-glo30 npm run demo`.
Open site context, select only terrain, then fetch. AWS receives tile names
and byte ranges. The reader uses the primary Float32 DEFLATE/predictor-3
image and nearby posts within each geographic cell. It rechecks the directory
and ETag and caches at most eight decoded blocks in server memory. It neither
writes tiles to disk nor falls back to another provider. Heights use EGM2008.
Check the project elevation datum before comparing levels.

The grid spans the diameter. A centred 7–61 grid targets 30 m spacing and
stops at 3,721 points. At a radius of 25 km the interval is 833.3 m. Sampling
an area more densely than the source can repeat heights. Both live sources
are approximate surface models and may include buildings and vegetation.
Use a survey for design levels. Six seconds cover the complete terrain read.
Missing or unsupported ranges, partial coverage and timeouts withhold the
grid. A response containing simulated layers also stays preview-only.

The handler lives in `packages/bim-site-context`. The hosted web app mounts it
too, with Open-Elevation only. A host can inject a trusted `DemSource` via
`createSiteContextHandler`.
Report finite elevations in metres at the provided batch indices. Respect
the shared abort signal and leave missing indices unset. Supply a source
notice and native resolution. No provider URL is accepted from the browser.

## Data terms

The [Copernicus WorldDEM-30 licence, articles 4 and 6](https://dataspace.copernicus.eu/sites/default/files/media/files/2025-06/copernicus_contributing_mission_data_access_v2_cop_dem_licenses.pdf#page=22)
covers reproduction and adaptation. The software licence does not relicense
terrain. The preview and imported surface carry the adapted-data credit and
liability notice. Retain both when sharing a model, drawing or derivative
and check each export for the notice. IFC carries the notice on the source
element in `MutinyBIM_Source.Notice`. For original data use the
[unmodified-data notice](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM).
No Copernicus pixels ship with the app. Showcase C-001 and the script
`site-dem-grid` use a synthetic 600 m transect.
