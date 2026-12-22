import {
  isReadonlyArray,
  MATERIAL_BOTTOM_ID_KEY,
  MATERIAL_EXTERIOR_ID_KEY,
  MATERIAL_ID_KEY,
  MATERIAL_INTERIOR_ID_KEY,
  MATERIAL_LAYER_SET_KEY,
  MATERIAL_PATTERNS,
  MATERIAL_TOP_ID_KEY,
  MATERIAL_UV_OFFSET_U_KEY,
  MATERIAL_UV_OFFSET_V_KEY,
  MATERIAL_UV_ROTATION_DEG_KEY,
  MATERIAL_PLANAR_REFLECTION_KEY,
  MATERIAL_PLANAR_REFLECTION_OPACITY_KEY,
  MATERIAL_UV_SCALE_U_KEY,
  MATERIAL_UV_SCALE_V_KEY,
  PROJECT_ASSET_ID_MAX_LENGTH,
  PROJECT_ASSET_ID_PATTERN,
  PROJECT_LAYER_SET_ENTRY_TYPE,
  PROJECT_MATERIAL_ENTRY_TYPE,
  allMaterialLayerSets,
  allMaterials,
  allVisualAssets,
  asElementId,
  assemblyMissingLayerWords,
  assemblyThermalSummary,
  boxOf,
  cameraPoseHeightMm,
  canonicalJson,
  containsPoint,
  dayOfYearFromMonthDay,
  elementsOfKind,
  layerSetThicknessMm,
  listVisualAssets,
  isProjectAssetRef,
  layerSetIn,
  materialIn,
  materialLayerSetOf,
  materialOf,
  projectLayerSetEntrySchema,
  libraryMaterialBody,
  projectAssetProvenance,
  projectLayerSets,
  projectMaterialEntrySchema,
  projectMaterialOf,
  projectMaterials,
  type ProjectAssetProvenance,
  partVisualAssetSchema,
  siteOf,
  siteOriginFromElement,
  SITE_IMAGERY_MAX_URI_CHARS,
  buildSiteImageryDrapeFromGeoBounds,
  buildSiteImageryDrapeFromProjectedBounds,
  demSurfaceProperties,
  ingestDemGridToLocalPoints,
  prepareSiteMassingImport,
  mergeSiteMassing,
  normalizeSiteMassing,
  solarPositionForSite,
  spaceOutlines,
  viewAtmosphereSchema,
  visualAssetOf,
  type Command,
  type DemElevationGrid,
  type Discipline,
  type GeoBoundingBoxWgs84,
  type SiteGeoOrigin,
  type MaterialDef,
  type MaterialLayer,
  type MaterialLayerSet,
  type MaterialPattern,
  type MaterialTextureMaps,
  type ModelState,
  type PartTypeDefinition,
  type PartVisualAsset,
  type Room,
  type SiteContextMassing,
  type SiteImageryDrape,
  type SiteScatterGroup,
  type SiteVisualContext,
  type SurfaceDecal,
  type SurfaceDecalKind,
  type SolarPosition,
  type Space,
  type Vec2,
  STILL_RESOLUTION_PRESETS,
  cameraPathDurationSec,
  cameraPathSchema,
  flythroughSchema,
  flythroughSummary,
  viewCamera3d,
  type Flythrough,
  type FlythroughShot,
  type ViewElement,
  stillRenderSpecSchema,
  type CameraKeyframe,
  type CameraPath,
  type CameraPathEasing,
  type StillRenderBackendId,
  type StillRenderFormat,
  type StillRenderSpec,
  type StillResolutionPreset,
  type View3dCamera,
  type WalkProfile,
  type ViewAtmosphere,
  type ViewLightingPreset,
  type VisualAssetBoundsMm,
  type VisualAssetCatalogKind,
  type VisualAssetDef,
  type VisualAssetFilter,
} from "@permitzip/bim-kernel";
import {
  exportGlb,
  type ExportDetail,
  type ExportScope,
} from "@permitzip/bim-kernel/formats";
import { convert, measure, measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import {
  RENDER_QUALITY_NOTE,
  RENDER_QUALITY_TIER,
  flythroughFrameCount,
  presentationRenderIssue,
  presentationRenderSchema,
  renderAtmosphere,
  renderTargetFor,
  renderWork,
  type PresentationRenderJob,
  type RenderLightInput,
  type RenderStillJob,
} from "./render-job";
import { editElementValues } from "./output";
import { levelOf } from "./levels";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { mayBeScriptContext, onWorking, onWorkingIfAny, sliceOf } from "./working";

/**
 * `rendering`: script-first realistic rendering, PBR materials, visual asset
 * attachment, saved realistic/walkthrough 3D views, and GLB mesh inspection.
 *
 * Every mutation flows through ordinary kernel commands (`set_element_values`,
 * `save_part_types`, `create_view`, `set_3d_view_camera`) so validation,
 * undo, conflict detection, and approval previews stay 100% unified.
 */

/** Element value key overriding which wall face is treated as exterior (`"left"` or `"right"`). */
export const MATERIAL_EXTERIOR_SIDE_KEY = "material.exterior_side";

/** Default walkthrough eye height above the room/space finished floor (1.68 m ≈ 5 ft 6 in). */
const DEFAULT_WALKTHROUGH_EYE_HEIGHT_MM = 1680;
/** Default perspective FOV for architectural realistic views (degrees). */
const DEFAULT_REALISTIC_FOV_DEG = 50;
/** Default perspective FOV for interior eye-level walkthrough views (degrees). */
const DEFAULT_WALKTHROUGH_FOV_DEG = 60;
/** Maximum camera orthoHeightMm accepted by `camera3dSchema`. */
const MAX_CAMERA_MM = 2_000_000;
/** Default base64 character cap so `exportGlbSummary` stays comfortably under `MAX_SCRIPT_REPORT_BYTES` (16 KB). */
const DEFAULT_MAX_GLB_BASE64_CHARS = 12_000;

/** Named 3D atmosphere / time-of-day presets supported by the viewer lighting controller. */
export const LIGHTING_PRESETS = [
  "morning",
  "noon",
  "afternoon",
  "evening",
  "night",
  "night_blackout",
  "night_blackout_90min",
  "no_shadows",
] as const;
export type LightingPreset = (typeof LIGHTING_PRESETS)[number];

/** Plain JSON-serializable summary of a registered `kernel.material` entry including PBR fields. */
export interface RenderingMaterialInfo {
  readonly id: string;
  readonly name: string;
  readonly category?: string;
  readonly color: string;
  readonly roughness?: number;
  readonly metalness?: number;
  readonly opacity?: number;
  readonly pattern?: MaterialPattern;
  readonly ripples?: MaterialDef["ripples"];
  readonly supportsPlacement?: boolean;
  readonly reflectance?: number;
  /** `true`: its colour is only how it looks, not a measured surface (an IFC import's material). */
  readonly displayColorOnly?: true;
  readonly visibleTransmittance?: number;
  readonly clearcoat?: number;
  readonly clearcoatRoughness?: number;
  readonly ior?: number;
  readonly transmission?: number;
  readonly sheen?: number;
  readonly sheenColor?: string;
  readonly emissive?: string;
  readonly emissiveIntensity?: number;
  readonly textures?: MaterialTextureMaps;
  /** Thermal conductivity, W/(m·K): what `building.assemblyThermal` reads for a layer of this material. */
  readonly thermalConductivityWPerMK?: number;
  readonly densityKgPerM3?: number;
  readonly specificHeatJPerKgK?: number;
  /** Solar reflectance, 0 to 1 (a cool-roof figure). */
  readonly solarReflectance?: number;
  /** Thermal emittance, 0 to 1. */
  readonly thermalEmittance?: number;
  /** `true` for a material saved in this model (`rendering.defineMaterial`); absent for an add-on's. */
  readonly project?: true;
}

/**
 * A model's own material for `rendering.defineMaterial(ctx, spec)`: how it renders
 * (colour, roughness, metalness, a procedural pattern and its real-world size)
 * and what the energy and drawing reads use (conductivity or R per inch,
 * density, plan cut hatch). Saved as a record in the model, so it syncs,
 * branches, merges and undoes like any other edit.
 */
export interface ProjectMaterialSpec {
  /** `project.` then lower case letters, digits or underscores: `project.white_stucco`. Saving the same id again changes it. */
  readonly id: string;
  readonly name: string;
  /** Free grouping word shown in pickers: `"finish"`, `"masonry"`, `"roofing"`, … */
  readonly category?: string;
  /** Base colour, `#rrggbb`. */
  readonly color: string;
  /** 0 (polished) to 1 (matte). */
  readonly roughness?: number;
  /** 0 (dielectric) to 1 (metal). */
  readonly metalness?: number;
  /** Above 0 up to 1 (opaque). */
  readonly opacity?: number;
  /** Procedural surface pattern the viewer draws (`"stucco"`, `"stone"`, `"tile"`, `"wood"`, …): see `MATERIAL_PATTERNS`. */
  readonly pattern?: MaterialPattern;
  /** Procedural ripple texture for water surfaces. */
  readonly ripples?: MaterialDef["ripples"];
  /** Set false when the body is a liquid or other non-supporting volume. */
  readonly supportsPlacement?: boolean;
  /** Index of refraction, 1 to 2.5. */
  readonly ior?: number;
  /** Fraction of incident light transmitted, 0 to 1. */
  readonly transmission?: number;
  /** Real-world size of one repeat of the pattern: one length (square) or `{ width, height }`. */
  readonly tile?: Measure | { readonly width: Measure; readonly height?: Measure };
  /** Turn of the pattern on the surface, degrees (-360 to 360). */
  readonly tileRotationDeg?: number;
  /** Strength of the pattern's relief, 0 to 4 (1 as made). */
  readonly relief?: number;
  /** Thermal conductivity, W/(m·K). Give this or `rPerInch`, not both. */
  readonly thermalConductivityWPerMK?: number;
  /** R-value per inch of thickness (h·ft²·°F/Btu per in.), as product data sheets print it. Converted to conductivity. */
  readonly rPerInch?: number;
  readonly densityKgPerM3?: number;
  readonly specificHeatJPerKgK?: number;
  /** Visible reflectance, 0 to 1. */
  readonly reflectance?: number;
  /**
   * `true`: the colour is only how it looks, not a measured surface, as an IFC import marks the materials it makes
   * from its file's colours. Lighting then keeps its standard room values and glass is judged by opacity alone.
   * Saving a material writes only what the spec gives, so leaving this out clears it.
   */
  readonly displayColorOnly?: true;
  /** Solar reflectance, 0 to 1 (cool-roof data). */
  readonly solarReflectance?: number;
  /** Thermal emittance, 0 to 1 (cool-roof data). */
  readonly thermalEmittance?: number;
  readonly clearcoat?: number;
  readonly clearcoatRoughness?: number;
  /** Plan cut fill: `#rrggbb` or a grey level 0 to 1. */
  readonly planCutFill?: string | number;
  /** Plan cut hatch (`MATERIAL_CUT_HATCHES`). */
  readonly planCutHatch?: string;
  /** Elevation surface hatch (`MATERIAL_SURFACE_HATCHES`). */
  readonly surfaceHatch?: string;
  /** Credit, licence (SPDX) and the library item this copies, kept on the record. Never a project's name. */
  readonly provenance?: ProjectAssetProvenance;
}

/** One layer of `rendering.defineLayerSet(ctx, spec)`: exterior (or top) layer first. */
export interface ProjectLayerSpec {
  /** A material id: an add-on's (`rendering.materials(ctx)`) or this model's (`project.…`). */
  readonly material: string;
  /** Layer thickness (a length Measure; 0 for a membrane with no thermal value). */
  readonly thickness: Measure;
  /** `"finish"`, `"structure"`, `"insulation"`, `"air_barrier"`, `"vapor_retarder"`, `"membrane"`, `"substrate"`, `"air_gap"`, or an add-on's `<pack>.<word>`. */
  readonly function?: string;
}

/** A model's own layered assembly for `rendering.defineLayerSet(ctx, spec)`. */
export interface ProjectLayerSetSpec {
  /** `project.` then lower case letters, digits or underscores: `project.stucco_cmu_ci`. Saving the same id again changes it. */
  readonly id: string;
  readonly name: string;
  /** Exterior (or top) layer first. */
  readonly layers: readonly ProjectLayerSpec[];
  /** Credit, licence (SPDX) and the library item this copies, kept on the record. */
  readonly provenance?: ProjectAssetProvenance;
}

/** Options for `rendering.libraryEntry(ctx, id, opts)`. */
export interface LibraryEntryOptions {
  /** `"personal"` (default): the person's own library, in all their projects. `"community"`: a proposal for the open library, reviewed by a maintainer. */
  readonly scope?: "personal" | "community";
  /** Credit line; defaults to the record's provenance author. Required for `"community"`. */
  readonly author?: string;
  /** SPDX licence; defaults to the record's provenance licence. `"community"` takes `"Apache-2.0"` only. */
  readonly license?: string;
  readonly tags?: readonly string[];
}

/** Optional filter for `rendering(ctx).materials(filter)`. */
export interface MaterialFilter {
  /** Restrict to materials with this procedural 3D pattern (`"wood"`, `"glass"`, `"brick"`, …). */
  readonly pattern?: MaterialPattern;
  /** Case-insensitive substring filter over material id, name, category, or pattern. */
  readonly query?: string;
  /** `true`: only self-lit materials (an `emissive` colour; `emissiveIntensity` is how bright they draw). */
  readonly emissive?: boolean;
}

/** Per-face material assignments written by `rendering(ctx).setFaceMaterials(...)`. */
export interface FaceMaterialsSpec {
  /** Core / fallback body material (`values["material.id"]`). */
  readonly primary?: string;
  /** Exterior face finish (`values["material.exterior_id"]`). */
  readonly exterior?: string;
  /** Interior face finish (`values["material.interior_id"]`). */
  readonly interior?: string;
  /** Top finish face for horizontal hosts (`values["material.top_id"]`). */
  readonly top?: string;
  /** Bottom / soffit finish face for horizontal hosts (`values["material.bottom_id"]`). */
  readonly bottom?: string;
  /** Explicit wall exterior face override (`values["material.exterior_side"]`). */
  readonly exteriorSide?: "left" | "right";
}

/** High-fidelity visual glTF/GLB asset descriptor attached to an existing `part_type`. */
export interface VisualAssetSpec {
  /** Asset URI (`https://...`, relative `/...`, or `data:model/gltf-binary|gltf+json;base64,...`). */
  readonly uri: string;
  /** Asset format (`"glb"` or `"gltf"`); inferred from `uri` when omitted (default `"glb"`). */
  readonly format?: "glb" | "gltf";
  /** Optional content digest (`sha384:<hex>`, `sha512:<hex>`, or `sha256:<hex>`). */
  readonly digest?: string;
  /** Uniform scale multiplier applied after converting glTF metres to model millimetres (default 1). */
  readonly scale?: number;
  /** Local offset in model millimetres `[x, y, z]` in the part's own frame. */
  readonly offsetMm?: readonly [number, number, number];
  /** Local Euler rotation in degrees `[rx, ry, rz]` applied in the part's frame. */
  readonly rotationDeg?: readonly [number, number, number];
  /** Hint for whether the rendered visual mesh casts shadows (viewer-side option). */
  readonly castShadow?: boolean;
  /** Hint for whether the rendered visual mesh receives shadows (viewer-side option). */
  readonly receiveShadow?: boolean;
}

/** Saved realistic 3D perspective view specification. */
export interface RealisticViewSpec {
  /** Optional explicit view id; generated deterministically via `ctx.id("view3d")` when omitted. */
  readonly id?: string;
  /** Unique view name shown in the Project Browser. */
  readonly name: string;
  /** Camera eye position `[x, y, z]` as typed length `Measure`s. */
  readonly eye: readonly [Measure, Measure, Measure];
  /** Camera look-at target `[x, y, z]` as typed length `Measure`s. */
  readonly target: readonly [Measure, Measure, Measure];
  /** Perspective vertical field of view in degrees (`5–120°`, default `50°`). */
  readonly fovDeg?: number;
  /** Optional saved lighting preset (`"morning"`, `"noon"`, `"afternoon"`, `"evening"`, `"dusk"`, `"night"`, `"night_blackout"`, `"overcast"`). Persisted on `view.props.atmosphere`. */
  readonly lightingPreset?: ViewLightingPreset;
  /** Optional solar clock time in decimal hours `[0, 24)`. Persisted on `view.props.atmosphere` with `useSolarTime: true`. */
  readonly localTimeHours?: number;
  /** Optional calendar day of year `[1, 366]` (Jan 1 = 1, Jun 21 = 172). Persisted on `view.props.atmosphere`. */
  readonly dayOfYear?: number;
  /** Optional additive exposure offset `[-4, 4]`. Persisted on `view.props.atmosphere`. */
  readonly exposureOffset?: number;
  /** Optional full saved view atmosphere (lighting, solar date/time, HDRI, exposure, emitter overrides, site context). Overrides individual shorthand options when both are supplied. */
  readonly atmosphere?: ViewAtmosphere;
  /** Optional associated level name or id. */
  readonly level?: string;
  /** Optional discipline tag stored on the view (e.g. `"architecture"`, `"mechanical"`). */
  readonly discipline?: string;
}

/** Eye-level walkthrough camera preset centered inside a room or space. */
export interface WalkthroughPresetSpec {
  /** Up to 16 probe heights above the floor. Obstacles between samples may be missed. */
  readonly walkProfile?: { readonly bands: readonly Measure[]; readonly maxStep: Measure };
  /** Optional explicit view id; generated deterministically via `ctx.id("view3d")` when omitted. */
  readonly id?: string;
  /** Target room or space element id. */
  readonly roomId?: string;
  /** Target room/space name or number (case-insensitive; used when `roomId` is omitted). */
  readonly roomName?: string;
  /** Saved view name; defaults to `"Walkthrough - <Room Name>"`. */
  readonly name?: string;
  /** Eye height above the room/space floor (typed length `Measure`; default `1.68 m`). */
  readonly eyeHeight?: Measure;
  /** Horizontal look heading in degrees counter-clockwise from `+X` East (default `0°`). */
  readonly lookDirectionDeg?: number;
  /** Optional saved lighting preset persisted on `view.props.atmosphere`. */
  readonly lightingPreset?: ViewLightingPreset;
  /** Optional solar clock time in decimal hours `[0, 24)`. */
  readonly localTimeHours?: number;
  /** Optional calendar day of year `[1, 366]`. */
  readonly dayOfYear?: number;
  /** Optional additive exposure offset `[-4, 4]`. */
  readonly exposureOffset?: number;
  /** Optional full saved view atmosphere persisted on `view.props.atmosphere`. */
  readonly atmosphere?: ViewAtmosphere;
  /** Perspective vertical field of view in degrees (`5–120°`, default `60°`). */
  readonly fovDeg?: number;
  /** Optional discipline tag stored on the view. */
  readonly discipline?: string;
}

/** Options for `rendering(ctx).exportGlbSummary(opts)`. */
export interface ExportGlbSummaryOptions {
  /** Tessellation detail: `"coarse"`, `"medium"` (default), or `"fine"`. */
  readonly detail?: ExportDetail;
  /** Include base64-encoded GLB bytes in the returned summary (default `true`). */
  readonly includeBase64?: boolean;
  /** Maximum length of `glbBase64` before truncating to stay under script output caps (default `12000`). */
  readonly maxBase64Chars?: number;
  /** Optional subset of element or part-type ids to export (default: whole working model). */
  readonly elementIds?: readonly string[];
  /** Optional level id or name to scope the export. */
  readonly level?: string;
  /** Center the exported mesh horizontally at `(0, 0)` with base at `z = 0`. */
  readonly centerAtOrigin?: boolean;
}

/** Summary of a serialized glTF 2.0 Binary (`.glb`) scene produced from the working model. */
export interface GlbExportSummary {
  readonly bytes: number;
  readonly nodeCount: number;
  readonly materialCount: number;
  readonly triangleCount: number;
  readonly vertexCount: number;
  readonly glbBase64: string;
  readonly truncated: boolean;
}

/** Summary returned when `exportGlbSummary({ includeBase64: false })` omits the base64 payload. */
export interface GlbExportSummaryWithoutBase64 {
  readonly bytes: number;
  readonly nodeCount: number;
  readonly materialCount: number;
  readonly triangleCount: number;
  readonly vertexCount: number;
  readonly truncated: false;
}

/** Union summary returned when `includeBase64` is a dynamic boolean. */
export interface GlbExportSummaryResult {
  readonly bytes: number;
  readonly nodeCount: number;
  readonly materialCount: number;
  readonly triangleCount: number;
  readonly vertexCount: number;
  readonly glbBase64?: string;
  readonly truncated: boolean;
}

/** Plain JSON-serializable summary of a registered `kernel.material_layer_set` assembly. */
export interface RenderingLayerSetInfo {
  readonly id: string;
  readonly name: string;
  readonly totalThicknessMm: number;
  /** Air-film-to-air-film R-value, hr·ft²·°F/Btu. Null when a layer has no thermal conductivity (see `missingThermal`). */
  readonly rImperial: number | null;
  /** U-factor, Btu/(hr·ft²·°F). Null when a layer has no thermal conductivity (see `missingThermal`). */
  readonly uValueImperial: number | null;
  /** True when every layer's material has a thermal conductivity, so R and U are computed from all of them. */
  readonly thermalComplete: boolean;
  /** Each layer that stops the R-value, in words ("layer 3 architecture.concrete has no thermal conductivity"). */
  readonly missingThermal: readonly string[];
  readonly exteriorMaterialId?: string;
  readonly interiorMaterialId?: string;
  readonly layers: readonly MaterialLayer[];
  /** Layer materials with no conductivity: the R-value leaves them out. */
  readonly missingThermalMaterials?: readonly string[];
  /** `true` for a layer set saved in this model (`rendering.defineLayerSet`); absent for an add-on's. */
  readonly project?: true;
}

/** Optional filter for `rendering(ctx).layerSets(filter)`. */
export interface LayerSetFilter {
  /** Case-insensitive substring filter over layer-set id, name, or member material ids. */
  readonly query?: string;
}

/** Compact JSON-serializable summary of a registered `kernel.visual_asset` entry. */
export interface RenderingVisualAssetSummary {
  readonly id: string;
  readonly name: string;
  readonly domain?: string;
  readonly category?: string;
  readonly catalogKind?: VisualAssetCatalogKind;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly format: "glb" | "gltf";
  readonly uriKind: "data" | "url";
  readonly boundsMm?: VisualAssetBoundsMm;
  readonly previewColor?: string;
  readonly materialIds?: readonly string[];
  readonly featured?: boolean;
  readonly license?: string;
  readonly author?: string;
}

/** Full registered `kernel.visual_asset` details returned by `rendering.visualAsset(ctx, id)`. */
export interface RenderingVisualAssetDetail extends RenderingVisualAssetSummary {
  readonly uri: string;
  readonly digest?: string;
}

/** Optional overrides when binding a registered library asset via `rendering.attachLibraryAsset(...)`. */
export interface AttachLibraryAssetOptions {
  readonly scale?: number;
  readonly offsetMm?: readonly [number, number, number];
  readonly rotationDeg?: readonly [number, number, number];
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
}

/** Input for `rendering.solarPosition(ctx, spec)`. */
export interface SolarPositionSpec {
  /** Local standard time in decimal hours (`0–24`, e.g. `14.5` = 2:30 PM). */
  readonly localTimeHours: number;
  /** Day of year (`1–365`, default `172` June 21). Overrides `month`/`day` if supplied. */
  readonly dayOfYear?: number;
  /** Calendar month (`1–12`), used with `day` when `dayOfYear` is omitted. */
  readonly month?: number;
  /** Day of month (`1–31`), used with `month` when `dayOfYear` is omitted. */
  readonly day?: number;
}

/** Typed-unit surrounding context massing block for `rendering.setSiteContext(...)`. */
export interface SiteContextMassingSpec {
  readonly id: string;
  readonly label?: string;
  readonly footprint: readonly { readonly x: Measure; readonly y: Measure }[];
  readonly baseElevation?: Measure;
  readonly height: Measure;
  readonly materialId?: string;
}

/** Typed-unit scatter instance for `rendering.setSiteContext(...)`. */
export interface SiteContextScatterInstanceSpec {
  readonly x: Measure;
  readonly y: Measure;
  /** Optional explicit Z elevation; omitted snaps to the active grading/site surface. */
  readonly z?: Measure;
  readonly rotationDeg?: number;
  readonly scale?: number;
}

/** Typed-unit GPU-instanced site scatter group for `rendering.setSiteContext(...)`. */
export interface SiteContextScatterGroupSpec {
  readonly id: string;
  readonly assetId: string;
  readonly label?: string;
  readonly instances: readonly SiteContextScatterInstanceSpec[];
}

/** Pictures a site drape may point at (the kernel's `set_site_visual_context` rule, raster formats only). */
const SITE_IMAGERY_URI_RE = /^(?:https:\/\/[^\s]+|\/(?!\/)[^\s]+|data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+)$/;

/** Typed-unit aerial/satellite imagery drape for `rendering.setSiteContext(...)`. */
export interface SiteContextImageryDrapeSpec extends SiteImageryCreditSpec {
  readonly uri: string;
  readonly minX: Measure;
  readonly minY: Measure;
  readonly maxX: Measure;
  readonly maxY: Measure;
  readonly opacity?: number;
  /** Counter-clockwise turn of the picture about the centre of its bounds, plan degrees. */
  readonly rotationDeg?: number;
}

/** Credit and source facts carried with site imagery (printed on plans, kept with the model). */
export interface SiteImageryCreditSpec {
  /** Credit line printed on the plan ("USDA NAIP 2019 via USGS US Topo, public domain"). */
  readonly attribution?: string;
  /** Provider id (`usgs.naip`, `county.ortho`, `upload`; a future `google.map_tiles` needs the firm's own key and Google's terms). */
  readonly provider?: string;
  /** When it was flown, ISO 8601 (`2019-11`). */
  readonly capturedOn?: string;
  /** Licence it is used under (`public-domain`, `CC-BY-4.0`). */
  readonly license?: string;
}

/** Input for `rendering.setSiteContext(ctx, spec)`. */
export interface SiteContextSpec {
  /** Pass `null` to clear imagery drape, or a spec object to set it; omit to preserve existing. */
  readonly imageryDrape?: SiteContextImageryDrapeSpec | null;
  /** Replace surrounding massing blocks (omit to preserve existing). */
  readonly surroundingMassing?: readonly SiteContextMassingSpec[];
  /** Replace site scatter groups (omit to preserve existing). */
  readonly scatterGroups?: readonly SiteContextScatterGroupSpec[];
  /** When true, clear omitted fields instead of merging with the current site visualContext (default false = merge). */
  readonly replace?: boolean;
}

/**
 * Strongly-typed script-first rendering API bound to a `ScriptContext`: what
 * `rendering(ctx)` returns, so its functions take no ctx
 * (`rendering(ctx).setSiteContext(spec)`). The namespace form takes ctx first
 * (`rendering.setSiteContext(ctx, spec)`; see `RenderingNamespace`).
 */
export interface RenderingKit {
  /** Lists registered `kernel.material` entries including full PBR & texture metadata. */
  materials(filter?: MaterialFilter): readonly RenderingMaterialInfo[];
  /** Looks up one registered material by id or case-insensitive name/alias (or `null`). */
  material(id: string): RenderingMaterialInfo | null;
  /** Lists registered `kernel.material_layer_set` assemblies with total thickness, R-value, and exterior/interior finish ids. */
  layerSets(filter?: LayerSetFilter): readonly RenderingLayerSetInfo[];
  /** Saves (or changes) a material of this model's own: render look plus thermal data. Returns its id. */
  defineMaterial(spec: ProjectMaterialSpec): string;
  /** Saves (or changes) a layered wall, floor or roof assembly of this model's own. Every layer's material must exist. Returns its id. */
  defineLayerSet(spec: ProjectLayerSetSpec): string;
  /**
   * The library save body for one of this model's materials: the definition, credit and licence, never the
   * project. Nothing is written: a person saves it from the editor's Material panel ("Save to my library"),
   * and a `"community"` body is a proposal a maintainer reviews.
   */
  libraryEntry(id: string, opts?: LibraryEntryOptions): Readonly<Record<string, unknown>>;
  /** Deletes a material of this model's own. Refused while an element, type, part or layer set names it. */
  removeMaterial(id: string): void;
  /** Deletes a layer set of this model's own. Refused while an element or type names it. */
  removeLayerSet(id: string): void;
  /** Validates `materialId` against registered materials and assigns `values["material.id"]`. */
  setMaterial(elementIds: string | readonly string[], materialId: string): void;
  /** Validates `layerSetId` against registered `kernel.material_layer_set` assemblies and assigns (or clears with `null`) `values["material.layer_set"]`. */
  setLayerSet(elementIds: string | readonly string[], layerSetId: string | null): void;
  /** Validates every supplied material id and assigns per-face material keys and/or `material.exterior_side`. */
  setFaceMaterials(elementIds: string | readonly string[], faces: FaceMaterialsSpec): void;
  /** Validates and attaches a glTF/GLB `visualAsset` to an existing `part_type` while preserving all connectors, params, and parametric fallback geometry. */
  attachVisualAsset(partTypeId: string, asset: VisualAssetSpec): void;
  /** Creates a saved realistic perspective 3D view (`visualStyle: "realistic"`) with the specified camera and returns its view id. */
  realisticView(spec: RealisticViewSpec): string;
  /** Computes an eye-level walkthrough camera centered inside a room or space and creates a saved realistic 3D view, returning its view id. */
  walkthroughPreset(spec: WalkthroughPresetSpec): string;
  /** Builds a kernel `ExportMeshScene` and serializes to GLB, omitting base64 when `includeBase64: false`. */
  exportGlbSummary(opts: ExportGlbSummaryOptions & { readonly includeBase64: false }): GlbExportSummaryWithoutBase64;
  /** Builds a kernel `ExportMeshScene` and serializes to GLB, returning byte/node/material counts and capped `glbBase64`. */
  exportGlbSummary(opts?: ExportGlbSummaryOptions & { readonly includeBase64?: true }): GlbExportSummary;
  /** Builds a kernel `ExportMeshScene` and serializes to GLB. */
  exportGlbSummary(opts?: ExportGlbSummaryOptions): GlbExportSummaryResult;
  /** List registered cross-trade 3D visual assets (`VISUAL_ASSET_POINT`), optionally filtered by domain, category, catalogKind, featured, or query. */
  visualAssets(filter?: VisualAssetFilter): readonly RenderingVisualAssetSummary[];
  /** Resolve one registered visual asset by id or name (case-insensitive) including its full GLB/glTF URI. */
  visualAsset(id: string): RenderingVisualAssetDetail | null;
  /** Attach a registered visual asset from `VISUAL_ASSET_POINT` directly to an existing `part_type`. */
  attachLibraryAsset(partTypeId: string, assetId: string, opts?: AttachLibraryAssetOptions): void;
  /** Compute deterministic solar position (altitude, azimuth, sunrise/sunset) for the model's georeferenced `SiteElement`. */
  solarPosition(spec: SolarPositionSpec): SolarPosition;
  /** Author site visual context (terrain-draped imagery, surrounding context massing, GPU-instanced trees/scatter) on the model's `SiteElement`. */
  setSiteContext(spec: SiteContextSpec): SiteVisualContext;
  /** Persist or clear saved 3D lighting, solar time, HDRI environment, exposure, and site-context atmosphere on an existing 3D view. */
  setViewAtmosphere(viewId: string, atmosphere: ViewAtmosphere | null): void;
  /** Validate and build a deterministic high-resolution still render specification (1080p/1440p/4K, PNG/JPEG/WebP/EXR, progressive samples). */
  stillSpec(spec?: StillSpecInput): StillRenderSpec;
  /** Validate and build a smooth multi-keyframe Catmull-Rom `CameraPath` for flythrough previews and video/frame recording. */
  cameraPath(spec: CameraPathSpecInput): CameraPath;
  /** Render a final still on the server from the saved revision (path traced, PNG) and save it as an export file with a download link. */
  renderStill(spec?: RenderStillSpec): RenderJobInfo;
  /** Render a camera path on the server as a ZIP of PNG frames (path traced), saved as an export file with a download link. */
  renderFlythrough(spec: RenderFlythroughSpec): RenderJobInfo;
  /** Save a presentation flythrough (shots, captions, title cards, soundtrack) as a 3D view Render Export lists and exports. Returns the view id. */
  saveFlythrough(spec: FlythroughSpecInput): string;
  /** The model's saved flythroughs, with their shots, captions, title cards and soundtrack. */
  flythroughs(): readonly SavedFlythroughInfo[];
  /** Set or clear per-element texture UV scale, offset, and rotation overrides (`material.uv_*`) to align brick courses, tile joints, or wood grain. */
  setMaterialUv(elementIds: string | readonly string[], uv: MaterialUvInput | null): void;
  /** Ingest a WGS84 GeoJSON `FeatureCollection` of surrounding building footprints into `site.visualContext.surroundingMassing` anchored to the site's georeference. */
  importSiteBuildingsGeoJson(geojson: unknown, opts?: ImportSiteBuildingsGeoJsonOptions): { readonly count: number; readonly ids: readonly string[] };
  /** Convert a georeferenced WGS84 DEM elevation grid into a native `civil.grading_surface` TIN via `civil.build_grading_surface`. */
  importSiteDemGrid(demGrid: DemElevationGrid, opts?: ImportSiteDemGridOptions): { readonly surfaceId: string; readonly pointCount: number };
  /** Anchor a georeferenced aerial/ortho image URI + WGS84 bounding box to `site.visualContext.imageryDrape`. */
  setSiteImageryGeoBounds(spec: SiteImageryGeoBoundsSpec): SiteImageryDrape;
  /** Place or update a projected 3D surface decal (signage, artwork, striping, pavement marking) on `site.visualContext.decals`. */
  addSurfaceDecal(spec: SurfaceDecalInput): SurfaceDecal;
  /** Remove a projected 3D surface decal by id from `site.visualContext.decals` (returns `true` if removed). */
  removeSurfaceDecal(decalId: string): boolean;
  /** Enable or disable real-time planar reflections (`material.planar_reflection` + opacity) on one or more elements (mirrors, water basins, polished floors). */
  setMaterialPlanarReflection(elementIds: string | readonly string[], spec: MaterialPlanarReflectionInput | null): void;
}

export interface MaterialUvInput {
  readonly scaleU?: number;
  readonly scaleV?: number;
  readonly offsetU?: number;
  readonly offsetV?: number;
  readonly rotationDeg?: number;
}

export interface ImportSiteBuildingsGeoJsonOptions {
  /** Override site georeference origin (defaults to `site.location` + `site.trueNorthDeg`). */
  readonly origin?: SiteGeoOrigin;
  /** Default height when GeoJSON properties omit height/levels (default `units.m(9)`). */
  readonly defaultHeight?: Measure;
  /** Assumed floor-to-floor height when only `building:levels` is present (default `units.m(3.6)`). */
  readonly floorHeight?: Measure;
  /** Exclude footprints whose centroid is within this radius of the project origin. */
  readonly excludeRadius?: Measure;
  /** Maximum footprints retained, nearest-first (default 250). */
  readonly maxFootprints?: number;
  /** Optional default material id for ingested massing blocks. */
  readonly defaultMaterialId?: string;
  /** Replace existing `surroundingMassing` instead of merging (default `false`). */
  readonly replace?: boolean;
}

export interface ImportSiteDemGridOptions {
  /** Override site georeference origin (defaults to `site.location` + `site.trueNorthDeg`). */
  readonly origin?: SiteGeoOrigin;
  /** Optional element id (default `"dem-existing-ground"`). */
  readonly id?: string;
  /** Surface display name (default `"Existing Ground (DEM)"`). */
  readonly name?: string;
  /** Surface role (`"existing"` | `"proposed"`, default `"existing"`). */
  readonly role?: "existing" | "proposed";
  /** Maximum samples per axis for untagged grids (default 24). Tagged grids keep every sample. */
  readonly maxGridDim?: number;
}

export interface SiteImageryGeoBoundsSpec extends SiteImageryCreditSpec {
  /**
   * The picture: an `https://` URL (served with CORS so 3D and print can read it), a `/`-relative
   * path, or a `data:image/png|jpeg;base64,...` URI (up to 200 000 characters, about 145 KB).
   */
  readonly uri: string;
  /** A north-up (equirectangular) image's WGS84 bounding box. Give this or `boundsProjected`. */
  readonly boundsWgs84?: GeoBoundingBoxWgs84;
  /**
   * A grid-north-up image's bounding box in the site's projected CRS (State Plane, UTM), in the CRS's
   * linear unit (`unit`, else the site CRS's `linearUnit`, else metres). Placed through the site's
   * shared coordinates, or `projectedOrigin` when the model has none.
   */
  readonly boundsProjected?: {
    readonly minEasting: number;
    readonly minNorthing: number;
    readonly maxEasting: number;
    readonly maxNorthing: number;
    readonly unit?: "m" | "ft" | "ftUS";
  };
  /** The projected CRS coordinates (in `boundsProjected`'s unit) of model (0, 0), when the site's shared coordinates aren't set. */
  readonly projectedOrigin?: { readonly easting: number; readonly northing: number };
  readonly opacity?: number;
  /** Override site georeference origin for `boundsWgs84` (defaults to `site.location` + `site.trueNorthDeg`). */
  readonly origin?: SiteGeoOrigin;
}

export interface SurfaceDecalInput {
  readonly id?: string;
  readonly label?: string;
  /** Image URI (`preset:<slug>`, `https://`, `/...`, or `data:image/...;base64,...`). */
  readonly imageUri: string;
  /** Decal center `[x, y, z]` using `units.*` (or `{ x, y, z }`). */
  readonly position: readonly [Measure, Measure, Measure];
  /** Outward surface normal `[nx, ny, nz]` (normalized automatically). */
  readonly normal: readonly [number, number, number];
  readonly width: Measure;
  readonly height: Measure;
  readonly rotationDeg?: number;
  readonly opacity?: number;
  readonly roughness?: number;
  readonly kind?: SurfaceDecalKind;
}

export interface MaterialPlanarReflectionInput {
  readonly enabled: boolean;
  /** Reflection blend opacity in `[0, 1]` (default `0.45`). */
  readonly opacity?: number;
}

export interface StillSpecInput {
  readonly viewId?: string;
  readonly preset?: StillResolutionPreset;
  readonly width?: number;
  readonly height?: number;
  readonly format?: StillRenderFormat;
  readonly samples?: number;
  readonly backendId?: StillRenderBackendId;
  readonly quality?: number;
  readonly eye?: readonly [Measure, Measure, Measure];
  readonly target?: readonly [Measure, Measure, Measure];
  readonly fovDeg?: number;
  readonly atmosphere?: ViewAtmosphere;
  readonly filename?: string;
}

export interface CameraPathKeyframeInput {
  readonly timeSec: number;
  readonly eye: readonly [Measure, Measure, Measure];
  readonly target: readonly [Measure, Measure, Measure];
  readonly fovDeg?: number;
  readonly easing?: CameraPathEasing;
  readonly label?: string;
  readonly atmosphere?: ViewAtmosphere;
}

export interface CameraPathSpecInput {
  readonly id?: string;
  readonly name: string;
  readonly fps?: number;
  readonly loop?: boolean;
  readonly keyframes: readonly CameraPathKeyframeInput[];
}

/**
 * A final still the server renders (`rendering.renderStill`). Name a saved 3D
 * view, give an eye and target, or pass `rendering.stillSpec(...)`'s result.
 * Light comes from the view, then `atmosphere`, then the light fields.
 */
export interface RenderStillSpec extends RenderLightInput {
  /** A saved 3D view (id or name): its camera, 3D box and light. */
  readonly view?: string;
  /** Same as `view` (the field `stillSpec` returns). */
  readonly viewId?: string;
  readonly preset?: StillResolutionPreset;
  /** Pixels (default 1280 × 720). */
  readonly width?: number;
  readonly height?: number;
  /** Samples per pixel (default 32; more is smoother and slower). */
  readonly samples?: number;
  /** Indirect light bounces (default 2). */
  readonly bounces?: number;
  readonly eye?: readonly [Measure, Measure, Measure];
  readonly target?: readonly [Measure, Measure, Measure];
  /** Camera in model millimetres (the fields `stillSpec` returns). */
  readonly eyeMm?: { readonly x: number; readonly y: number; readonly z: number };
  readonly targetMm?: { readonly x: number; readonly y: number; readonly z: number };
  readonly fovDeg?: number;
  readonly atmosphere?: ViewAtmosphere;
  /** Name on the file row (default: the view's name, or "Still"). */
  readonly label?: string;
  readonly fileName?: string;
  /** Same as `fileName` (the field `stillSpec` returns). */
  readonly filename?: string;
  /** The server writes PNG only. */
  readonly format?: StillRenderFormat;
  /** The server path traces; only `"viewer.pathtracer"` is accepted. */
  readonly backendId?: StillRenderBackendId;
  /** Ignored for PNG (accepted so a `stillSpec` result passes as is). */
  readonly quality?: number;
}

/** A flythrough the server renders as a ZIP of PNG frames (`rendering.renderFlythrough`). */
export interface RenderFlythroughSpec extends RenderLightInput {
  /** The camera path: `rendering.cameraPath(...)`'s result or its spec. */
  readonly path: CameraPath | CameraPathSpecInput;
  /** A saved 3D view (id or name) whose 3D box and light the frames use. */
  readonly view?: string;
  readonly preset?: StillResolutionPreset;
  /** Frame pixels (default 640 × 360). */
  readonly width?: number;
  readonly height?: number;
  /** Samples per pixel per frame (default 4). */
  readonly samples?: number;
  /** Indirect light bounces (default 2). */
  readonly bounces?: number;
  /** Frames per second of the sequence (default 12). */
  readonly fps?: number;
  readonly atmosphere?: ViewAtmosphere;
  readonly label?: string;
  readonly fileName?: string;
}

/** What a queued render will make: its export row's label and target, its size and cost, and its quality tier. */
export interface RenderJobInfo {
  readonly label: string;
  readonly target: "still" | "flythrough";
  /** The saved 3D view it frames, or null. */
  readonly viewId: string | null;
  readonly width: number;
  readonly height: number;
  readonly samples: number;
  readonly bounces: number;
  readonly frames: number;
  readonly fps: number | null;
  readonly durationSec: number | null;
  /** width × height × samples × frames. */
  readonly pixelSamples: number;
  readonly qualityTier: typeof RENDER_QUALITY_TIER;
  readonly note: string;
}

/** One shot of a saved flythrough: a saved 3D view to frame it from, or an explicit eye and target. */
export interface FlythroughShotInput {
  /** A saved 3D view (id or name): its camera frames the shot and its atmosphere lights it. */
  readonly view?: string;
  readonly eye?: readonly [Measure, Measure, Measure];
  readonly target?: readonly [Measure, Measure, Measure];
  readonly fovDeg?: number;
  /** Seconds the camera takes to move here from the previous shot (default 4; ignored on the first shot). */
  readonly travelSec?: number;
  /** Seconds the camera pauses here before moving on (0–60). */
  readonly holdSec?: number;
  /** Caption burned into the video from this shot until the next one (up to 200 characters). */
  readonly caption?: string;
  /** Shot name shown in the editor's storyboard list (default: the view's name). */
  readonly label?: string;
  /** Easing of the move that leaves this shot (default `ease_in_out`). */
  readonly easing?: CameraPathEasing;
  readonly atmosphere?: ViewAtmosphere;
}

/** A full-frame title card played before a shot (`atShot`, default 0) or at the end (`"end"`). */
export interface FlythroughTitleCardInput {
  readonly title: string;
  readonly subtitle?: string;
  /** Seconds on screen (0.5–30, default 3). */
  readonly durationSec?: number;
  readonly atShot?: number | "end";
}

/** A soundtrack the editor mixes under the exported video. The model keeps the address only. */
export interface FlythroughSoundtrackInput {
  /** https:// address or site-relative /path of an audio file the browser can play. */
  readonly uri: string;
  readonly title?: string;
  readonly credit?: string;
  /** 0–1 (default 0.8). */
  readonly volume?: number;
  readonly startOffsetSec?: number;
  readonly fadeInSec?: number;
  readonly fadeOutSec?: number;
}

export interface FlythroughSpecInput {
  /** Saved flythrough (3D view) id. An existing flythrough with this id is replaced. */
  readonly id?: string;
  /** Name in the view browser and in Render Export. */
  readonly name: string;
  /** Frame rate of the exported video (10–60, default 30). */
  readonly fps?: number;
  readonly shots: readonly FlythroughShotInput[];
  readonly titleCards?: readonly FlythroughTitleCardInput[];
  readonly soundtrack?: FlythroughSoundtrackInput | null;
  /** The view's own look between shots that set none. */
  readonly atmosphere?: ViewAtmosphere;
}

/** A saved flythrough as `rendering.flythroughs` reads it back. */
export interface SavedFlythroughInfo {
  readonly id: string;
  readonly name: string;
  readonly fps: number;
  /** Video length, title cards and holds included. */
  readonly durationSec: number;
  readonly atmosphere?: ViewAtmosphere;
  readonly shots: readonly {
    readonly label?: string;
    readonly caption?: string;
    readonly timeSec: number;
    readonly holdSec?: number;
    readonly fovDeg: number;
    readonly easing?: CameraPathEasing;
    readonly atmosphere?: ViewAtmosphere;
    readonly eyeMm: { readonly x: number; readonly y: number; readonly z: number };
    readonly targetMm: { readonly x: number; readonly y: number; readonly z: number };
  }[];
  readonly titleCards: readonly { readonly title: string; readonly subtitle?: string; readonly durationSec: number; readonly atShot: number }[];
  readonly soundtrack?: FlythroughSoundtrackInput;
}

const RENDER_STILL_OPTIONS = knownOptionKeys<RenderStillSpec>({
  view: true,
  viewId: true,
  preset: true,
  width: true,
  height: true,
  samples: true,
  bounces: true,
  eye: true,
  target: true,
  eyeMm: true,
  targetMm: true,
  fovDeg: true,
  atmosphere: true,
  label: true,
  fileName: true,
  filename: true,
  format: true,
  backendId: true,
  quality: true,
  lighting: true,
  timeOfDay: true,
  dayOfYear: true,
  exposure: true,
});
const RENDER_FLYTHROUGH_OPTIONS = knownOptionKeys<RenderFlythroughSpec>({
  path: true,
  view: true,
  preset: true,
  width: true,
  height: true,
  samples: true,
  bounces: true,
  fps: true,
  atmosphere: true,
  label: true,
  fileName: true,
  lighting: true,
  timeOfDay: true,
  dayOfYear: true,
  exposure: true,
});
const MATERIAL_FILTER_OPTIONS = knownOptionKeys<MaterialFilter>({
  pattern: true,
  query: true,
  emissive: true,
});

const LAYER_SET_FILTER_OPTIONS = knownOptionKeys<LayerSetFilter>({
  query: true,
});

const PROJECT_MATERIAL_SPEC_OPTIONS = knownOptionKeys<ProjectMaterialSpec>({
  id: true,
  name: true,
  category: true,
  color: true,
  roughness: true,
  metalness: true,
  opacity: true,
  pattern: true,
  ripples: true,
  supportsPlacement: true,
  ior: true,
  transmission: true,
  tile: true,
  tileRotationDeg: true,
  relief: true,
  thermalConductivityWPerMK: true,
  rPerInch: true,
  densityKgPerM3: true,
  specificHeatJPerKgK: true,
  reflectance: true,
  displayColorOnly: true,
  solarReflectance: true,
  thermalEmittance: true,
  clearcoat: true,
  clearcoatRoughness: true,
  planCutFill: true,
  planCutHatch: true,
  surfaceHatch: true,
  provenance: true,
});

const PROJECT_LAYER_SET_SPEC_OPTIONS = knownOptionKeys<ProjectLayerSetSpec>({
  id: true,
  name: true,
  layers: true,
  provenance: true,
});

const LIBRARY_ENTRY_OPTIONS = knownOptionKeys<LibraryEntryOptions>({
  scope: true,
  author: true,
  license: true,
  tags: true,
});

const PROJECT_LAYER_SPEC_OPTIONS = knownOptionKeys<ProjectLayerSpec>({
  material: true,
  thickness: true,
  function: true,
});

const FACE_MATERIALS_OPTIONS = knownOptionKeys<FaceMaterialsSpec>({
  primary: true,
  exterior: true,
  interior: true,
  top: true,
  bottom: true,
  exteriorSide: true,
});

const VISUAL_ASSET_OPTIONS = knownOptionKeys<VisualAssetSpec>({
  uri: true,
  format: true,
  digest: true,
  scale: true,
  offsetMm: true,
  rotationDeg: true,
  castShadow: true,
  receiveShadow: true,
});

const REALISTIC_VIEW_OPTIONS = knownOptionKeys<RealisticViewSpec>({
  id: true,
  name: true,
  eye: true,
  target: true,
  fovDeg: true,
  lightingPreset: true,
  localTimeHours: true,
  dayOfYear: true,
  exposureOffset: true,
  atmosphere: true,
  level: true,
  discipline: true,
});

const WALK_PROFILE_OPTIONS = knownOptionKeys<NonNullable<WalkthroughPresetSpec["walkProfile"]>>({
  bands: true,
  maxStep: true,
});

const WALKTHROUGH_PRESET_OPTIONS = knownOptionKeys<WalkthroughPresetSpec>({
  walkProfile: true,
  id: true,
  roomId: true,
  roomName: true,
  name: true,
  eyeHeight: true,
  lookDirectionDeg: true,
  lightingPreset: true,
  localTimeHours: true,
  dayOfYear: true,
  exposureOffset: true,
  atmosphere: true,
  fovDeg: true,
  discipline: true,
});

const EXPORT_GLB_OPTIONS = knownOptionKeys<ExportGlbSummaryOptions>({
  detail: true,
  includeBase64: true,
  maxBase64Chars: true,
  elementIds: true,
  level: true,
  centerAtOrigin: true,
});

const FLYTHROUGH_OPTIONS = knownOptionKeys<FlythroughSpecInput>({
  id: true,
  name: true,
  fps: true,
  shots: true,
  titleCards: true,
  soundtrack: true,
  atmosphere: true,
});

const FLYTHROUGH_SHOT_OPTIONS = knownOptionKeys<FlythroughShotInput>({
  view: true,
  eye: true,
  target: true,
  fovDeg: true,
  travelSec: true,
  holdSec: true,
  caption: true,
  label: true,
  easing: true,
  atmosphere: true,
});

const FLYTHROUGH_CARD_OPTIONS = knownOptionKeys<FlythroughTitleCardInput>({
  title: true,
  subtitle: true,
  durationSec: true,
  atShot: true,
});

const FLYTHROUGH_SOUNDTRACK_OPTIONS = knownOptionKeys<FlythroughSoundtrackInput>({
  uri: true,
  title: true,
  credit: true,
  volume: true,
  startOffsetSec: true,
  fadeInSec: true,
  fadeOutSec: true,
});

const DEFAULT_FLYTHROUGH_TRAVEL_SEC = 4;
const DEFAULT_TITLE_CARD_SEC = 3;

const KNOWN_PATTERNS: ReadonlySet<string> = new Set(MATERIAL_PATTERNS);
const KNOWN_DETAILS: ReadonlySet<string> = new Set<ExportDetail>(["coarse", "medium", "fine"]);

function mm(m: Measure, what: string): number {
  if (!m || typeof m !== "object" || m.kind !== "length") {
    throw new ScriptRunError(`${what} must be a length Measure (e.g. units.m(...) or units.ft(...)).`);
  }
  const value = measureIn(m, "mm");
  if (!Number.isFinite(value)) {
    throw new ScriptRunError(`${what} must be a finite length.`);
  }
  return Math.round(value * 1000) / 1000;
}

function tuple3Mm(
  tuple: readonly [Measure, Measure, Measure],
  what: string,
): { readonly x: number; readonly y: number; readonly z: number } {
  if (!Array.isArray(tuple) || tuple.length !== 3) {
    throw new ScriptRunError(`${what} must be a [x, y, z] tuple of three length Measures.`);
  }
  const [mx, my, mz] = tuple;
  return {
    x: mm(mx, `${what}[0] (x)`),
    y: mm(my, `${what}[1] (y)`),
    z: mm(mz, `${what}[2] (z)`),
  };
}

function validFovDeg(fovDeg: number): number {
  if (!Number.isFinite(fovDeg) || fovDeg < 5 || fovDeg > 120) {
    throw new ScriptRunError(`Field of view (${fovDeg}°) must be between 5° and 120°.`);
  }
  return fovDeg;
}

function toMaterialInfo(m: MaterialDef): RenderingMaterialInfo {
  return {
    id: m.id,
    name: m.name,
    ...(m.category !== undefined ? { category: m.category } : {}),
    color: m.color,
    ...(m.roughness !== undefined ? { roughness: m.roughness } : {}),
    ...(m.metalness !== undefined ? { metalness: m.metalness } : {}),
    ...(m.opacity !== undefined ? { opacity: m.opacity } : {}),
    ...(m.pattern !== undefined ? { pattern: m.pattern } : {}),
    ...(m.ripples !== undefined ? { ripples: m.ripples } : {}),
    ...(m.supportsPlacement !== undefined ? { supportsPlacement: m.supportsPlacement } : {}),
    ...(m.reflectance !== undefined ? { reflectance: m.reflectance } : {}),
    ...(m.displayColorOnly === true ? { displayColorOnly: true as const } : {}),
    ...(m.visibleTransmittance !== undefined ? { visibleTransmittance: m.visibleTransmittance } : {}),
    ...(m.clearcoat !== undefined ? { clearcoat: m.clearcoat } : {}),
    ...(m.clearcoatRoughness !== undefined ? { clearcoatRoughness: m.clearcoatRoughness } : {}),
    ...(m.ior !== undefined ? { ior: m.ior } : {}),
    ...(m.transmission !== undefined ? { transmission: m.transmission } : {}),
    ...(m.sheen !== undefined ? { sheen: m.sheen } : {}),
    ...(m.sheenColor !== undefined ? { sheenColor: m.sheenColor } : {}),
    ...(m.emissive !== undefined ? { emissive: m.emissive } : {}),
    ...(m.emissiveIntensity !== undefined ? { emissiveIntensity: m.emissiveIntensity } : {}),
    ...(m.textures !== undefined ? { textures: { ...m.textures } } : {}),
    ...(m.thermalConductivityWPerMK !== undefined ? { thermalConductivityWPerMK: m.thermalConductivityWPerMK } : {}),
    ...(m.densityKgPerM3 !== undefined ? { densityKgPerM3: m.densityKgPerM3 } : {}),
    ...(m.specificHeatJPerKgK !== undefined ? { specificHeatJPerKgK: m.specificHeatJPerKgK } : {}),
    ...(m.solarReflectance !== undefined ? { solarReflectance: m.solarReflectance } : {}),
    ...(m.thermalEmittance !== undefined ? { thermalEmittance: m.thermalEmittance } : {}),
    ...(isProjectAssetRef(m.id) ? { project: true as const } : {}),
  };
}

function normalizeElementIds(elementIds: string | readonly string[], helper: string): string[] {
  const raw = typeof elementIds === "string" ? [elementIds] : [...elementIds];
  const ids = raw.map((id) => (typeof id === "string" ? id.trim() : "")).filter((id) => id.length > 0);
  if (ids.length === 0) {
    throw new ScriptRunError(`${helper} requires at least one non-empty element id.`);
  }
  return ids;
}

/** The add-ons' materials, then the model's own (`project.…`), as the script's working model has them. */
function readRegisteredMaterials(ctx: ScriptContext): readonly MaterialDef[] {
  return onWorkingIfAny(ctx, (model) => [...allMaterials(), ...projectMaterials(model)]) ?? allMaterials();
}

/** A material by id or name: an add-on's, or one saved in the script's working model. */
function lookupMaterial(ctx: ScriptContext, ref: string): MaterialDef | null {
  return onWorkingIfAny(ctx, (model) => materialIn(model.elements, ref)) ?? materialOf(ref);
}

/** The add-ons' layer sets, then the model's own. */
function readLayerSets(ctx: ScriptContext): readonly MaterialLayerSet[] {
  return onWorkingIfAny(ctx, (model) => [...allMaterialLayerSets(), ...projectLayerSets(model)]) ?? allMaterialLayerSets();
}

/** A layer set by id: an add-on's, or one saved in the script's working model. */
function lookupLayerSet(ctx: ScriptContext, ref: string): MaterialLayerSet | null {
  return onWorkingIfAny(ctx, (model) => layerSetIn(model.elements, ref)) ?? materialLayerSetOf(ref);
}

/** The model's records, for a thermal read that should find its own materials. */
function workingElements(ctx: ScriptContext): ModelState["elements"] | undefined {
  return onWorkingIfAny(ctx, (model) => model.elements);
}

function projectIdOf(raw: unknown, what: string, helper: string): string {
  if (typeof raw !== "string" || !PROJECT_ASSET_ID_PATTERN.test(raw.trim()) || raw.trim().length > PROJECT_ASSET_ID_MAX_LENGTH) {
    throw new ScriptRunError(
      `${helper}: a ${what} id is "project." then lower case letters, digits or underscores (at most ${PROJECT_ASSET_ID_MAX_LENGTH} characters), such as "project.white_stucco" (got ${JSON.stringify(raw)}).`,
    );
  }
  return raw.trim();
}

function firstIssue(error: { readonly issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[] }): string {
  const issue = error.issues[0];
  if (!issue) return "is not valid";
  const path = issue.path.map(String).join(".");
  return path ? `${path}: ${issue.message}` : issue.message;
}

/** W/(m·K) from an R-value per inch (h·ft²·°F/Btu per in.), through bim-units. */
function conductivityFromRPerInch(rPerInch: number, helper: string): number {
  if (typeof rPerInch !== "number" || !Number.isFinite(rPerInch) || rPerInch <= 0) {
    throw new ScriptRunError(`${helper}: rPerInch must be a positive number (R per inch of thickness), got ${String(rPerInch)}.`);
  }
  const k = convert(1 / rPerInch, "Btu.in/h.ft2.degF", "W/m.K");
  return Math.round(k * 1e6) / 1e6;
}

function tileTextures(spec: ProjectMaterialSpec, helper: string): MaterialTextureMaps | undefined {
  const out: { tileWidthMm?: number; tileHeightMm?: number; rotationDeg?: number; normalScale?: number } = {};
  if (spec.tile !== undefined) {
    const tile = spec.tile;
    if (tile !== null && typeof tile === "object" && "width" in tile) {
      out.tileWidthMm = mm(tile.width, `${helper} tile.width`);
      out.tileHeightMm = tile.height !== undefined ? mm(tile.height, `${helper} tile.height`) : out.tileWidthMm;
    } else {
      out.tileWidthMm = mm(tile as Measure, `${helper} tile`);
      out.tileHeightMm = out.tileWidthMm;
    }
  }
  if (spec.tileRotationDeg !== undefined) out.rotationDeg = spec.tileRotationDeg;
  if (spec.relief !== undefined) out.normalScale = spec.relief;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The `save_catalog_entry` record for a project material, checked by the kernel's own writer first for a plain message. */
function projectMaterialEntry(spec: ProjectMaterialSpec): Record<string, unknown> {
  const helper = "rendering.defineMaterial";
  if (spec === null || typeof spec !== "object") throw new ScriptRunError(`${helper} takes a spec object: { id, name, color, … }.`);
  assertKnownOptions(spec, PROJECT_MATERIAL_SPEC_OPTIONS, helper);
  const id = projectIdOf(spec.id, "material", helper);
  if (spec.thermalConductivityWPerMK !== undefined && spec.rPerInch !== undefined) {
    throw new ScriptRunError(`${helper} ${id}: give thermalConductivityWPerMK or rPerInch, not both.`);
  }
  const conductivity = spec.rPerInch !== undefined ? conductivityFromRPerInch(spec.rPerInch, `${helper} ${id}`) : spec.thermalConductivityWPerMK;
  const textures = tileTextures(spec, `${helper} ${id}`);
  const entry: Record<string, unknown> = {
    type: PROJECT_MATERIAL_ENTRY_TYPE,
    id,
    name: typeof spec.name === "string" ? spec.name.trim() : spec.name,
    ...(spec.category !== undefined ? { category: spec.category } : {}),
    color: spec.color,
    ...(spec.roughness !== undefined ? { roughness: spec.roughness } : {}),
    ...(spec.metalness !== undefined ? { metalness: spec.metalness } : {}),
    ...(spec.opacity !== undefined ? { opacity: spec.opacity } : {}),
    ...(spec.pattern !== undefined ? { pattern: spec.pattern } : {}),
    ...(spec.ripples !== undefined ? { ripples: spec.ripples } : {}),
    ...(spec.supportsPlacement !== undefined ? { supportsPlacement: spec.supportsPlacement } : {}),
    ...(spec.ior !== undefined ? { ior: spec.ior } : {}),
    ...(spec.transmission !== undefined ? { transmission: spec.transmission } : {}),
    ...(textures ? { textures } : {}),
    ...(spec.planCutFill !== undefined ? { planCutFill: spec.planCutFill } : {}),
    ...(spec.planCutHatch !== undefined ? { planCutHatch: spec.planCutHatch } : {}),
    ...(spec.surfaceHatch !== undefined ? { surfaceHatch: spec.surfaceHatch } : {}),
    ...(conductivity !== undefined ? { thermalConductivityWPerMK: conductivity } : {}),
    ...(spec.densityKgPerM3 !== undefined ? { densityKgPerM3: spec.densityKgPerM3 } : {}),
    ...(spec.specificHeatJPerKgK !== undefined ? { specificHeatJPerKgK: spec.specificHeatJPerKgK } : {}),
    ...(spec.reflectance !== undefined ? { reflectance: spec.reflectance } : {}),
    ...(spec.displayColorOnly === true ? { displayColorOnly: true as const } : {}),
    ...(spec.solarReflectance !== undefined ? { solarReflectance: spec.solarReflectance } : {}),
    ...(spec.thermalEmittance !== undefined ? { thermalEmittance: spec.thermalEmittance } : {}),
    ...(spec.clearcoat !== undefined ? { clearcoat: spec.clearcoat } : {}),
    ...(spec.clearcoatRoughness !== undefined ? { clearcoatRoughness: spec.clearcoatRoughness } : {}),
    ...(spec.provenance !== undefined ? { provenance: spec.provenance } : {}),
  };
  const parsed = projectMaterialEntrySchema.safeParse(entry);
  if (!parsed.success) throw new ScriptRunError(`${helper} ${id}: ${firstIssue(parsed.error)}.`);
  return entry;
}

function suggestMaterials(query: string, catalog: readonly MaterialDef[], limit = 5): readonly string[] {
  const q = query.trim().toLowerCase();
  const tokens = q.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
  const scored = catalog.map((m) => {
    const idLow = m.id.toLowerCase();
    const nameLow = m.name.toLowerCase();
    const catLow = (m.category ?? "").toLowerCase();
    const patLow = (m.pattern ?? "").toLowerCase();
    let score = 0;
    if (q && (idLow.includes(q) || nameLow.includes(q))) score += 10;
    for (const tok of tokens) {
      if (idLow.includes(tok)) score += 4;
      if (nameLow.includes(tok)) score += 3;
      if (catLow.includes(tok) || patLow.includes(tok)) score += 2;
    }
    return { id: m.id, score };
  });
  const matched = scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, limit)
    .map((s) => s.id);
  if (matched.length > 0) return matched;
  return catalog.slice(0, limit).map((m) => m.id);
}

function requireMaterial(ctx: ScriptContext, materialId: string, contextLabel: string): MaterialDef {
  if (typeof materialId !== "string" || materialId.trim().length === 0) {
    throw new ScriptRunError(`${contextLabel}: materialId must be a non-empty string.`);
  }
  const found = lookupMaterial(ctx, materialId);
  if (found) return found;
  const catalog = readRegisteredMaterials(ctx);
  if (catalog.length === 0) {
    throw new ScriptRunError(
      `Unknown material "${materialId}" (${contextLabel}): no materials are registered in the active add-ons.`,
    );
  }
  const suggestions = suggestMaterials(materialId, catalog);
  throw new ScriptRunError(
    `Unknown material "${materialId}" (${contextLabel}). Did you mean ${suggestions.map((s) => `"${s}"`).join(", ")}? Call rendering(ctx).materials() to list all ${catalog.length} registered materials.`,
  );
}

function inferVisualAssetFormat(uri: string, explicit?: "glb" | "gltf"): "glb" | "gltf" {
  if (explicit !== undefined) return explicit;
  const trimmed = uri.trim();
  if (/^data:model\/gltf\+json/i.test(trimmed) || /\.gltf(?:[?#]|$)/i.test(trimmed)) {
    return "gltf";
  }
  return "glb";
}

function resolveLevelName(ctx: ScriptContext, levelRef: string): string {
  const trimmed = levelRef.trim();
  if (!trimmed) throw new ScriptRunError("Level must be a non-empty level name or id.");
  return (
    onWorkingIfAny(ctx, (model) => {
      const direct = model.elements[trimmed];
      if (direct?.kind === "level") return direct.name;
      const lower = trimmed.toLowerCase();
      for (const lv of elementsOfKind(model.elements, "level")) {
        if (lv.name.trim().toLowerCase() === lower) return lv.name;
      }
      return trimmed;
    }) ?? trimmed
  );
}

function polygonInteriorCenter(outline: readonly Vec2[]): Vec2 {
  const n = outline.length;
  if (n === 0) return { x: 0, y: 0 };
  let area2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % n];
    if (!a || !b) continue;
    const cross = a.x * b.y - b.x * a.y;
    area2 += cross;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  let candidate: Vec2;
  if (Math.abs(area2) > 1e-6) {
    candidate = { x: cx / (3 * area2), y: cy / (3 * area2) };
  } else {
    let sx = 0;
    let sy = 0;
    for (const pt of outline) {
      sx += pt.x;
      sy += pt.y;
    }
    candidate = { x: sx / n, y: sy / n };
  }
  if (containsPoint(outline, candidate)) return candidate;

  // Concave polygon fallback: test bounding-box midpoint, then sample horizontal scanlines.
  const b = boxOf(outline);
  const mid: Vec2 = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  if (containsPoint(outline, mid)) return mid;

  let bestPoint: Vec2 = candidate;
  let bestSpan = -1;
  const rows = 7;
  for (let r = 1; r <= rows; r++) {
    const y = b.minY + ((b.maxY - b.minY) * r) / (rows + 1);
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const p1 = outline[i];
      const p2 = outline[(i + 1) % n];
      if (!p1 || !p2) continue;
      if ((p1.y <= y && p2.y > y) || (p2.y <= y && p1.y > y)) {
        const t = (y - p1.y) / (p2.y - p1.y);
        xs.push(p1.x + t * (p2.x - p1.x));
      }
    }
    xs.sort((u, v) => u - v);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = xs[k];
      const x1 = xs[k + 1];
      if (x0 === undefined || x1 === undefined) continue;
      const span = x1 - x0;
      if (span > bestSpan) {
        const probe: Vec2 = { x: (x0 + x1) / 2, y };
        if (containsPoint(outline, probe)) {
          bestSpan = span;
          bestPoint = probe;
        }
      }
    }
  }
  return bestPoint;
}

function levelInfoForRoomOrSpace(
  model: ModelState,
  target: Room | Space,
): { readonly elevationMm: number; readonly levelName?: string } {
  if (target.kind === "space" && target.levelId) {
    const lv = model.elements[target.levelId];
    if (lv?.kind === "level") {
      return { elevationMm: lv.elevationMm, levelName: lv.name };
    }
  }
  const partLevel = target.partition?.level?.trim();
  if (partLevel) {
    const lower = partLevel.toLowerCase();
    for (const lv of elementsOfKind(model.elements, "level")) {
      if (lv.id === partLevel || lv.name.trim().toLowerCase() === lower) {
        return { elevationMm: lv.elevationMm, levelName: lv.name };
      }
    }
    return { elevationMm: 0, levelName: partLevel };
  }
  return { elevationMm: 0 };
}

function roomOrSpaceLabel(target: Room | Space): string {
  const name = target.name.trim();
  const num = target.number.trim();
  if (name && num) return `${num} ${name}`;
  return name || num || target.id;
}

function findRoomOrSpace(
  ctx: ScriptContext,
  model: ModelState,
  roomId?: string,
  roomName?: string,
): Room | Space {
  const slice = sliceOf(ctx);
  const partialHint =
    slice && !slice.complete ? ' Add "room" and/or "space" to reads.kinds and run again.' : "";
  if (roomId !== undefined) {
    const id = roomId.trim();
    const direct = model.elements[id];
    if (!direct) {
      throw new ScriptRunError(`Room or space "${roomId}" was not found in the working model.${partialHint}`);
    }
    if (direct.kind !== "room" && direct.kind !== "space") {
      throw new ScriptRunError(`Element "${roomId}" is a ${direct.kind}, not a room or space.`);
    }
    return direct;
  }

  const wanted = (roomName ?? "").trim().toLowerCase();
  if (!wanted) {
    throw new ScriptRunError("rendering.walkthroughPreset requires either roomId or roomName.");
  }

  const candidates: Array<Room | Space> = [
    ...elementsOfKind(model.elements, "room"),
    ...elementsOfKind(model.elements, "space"),
  ];
  const exact = candidates.filter((el) => {
    const nameLow = el.name.trim().toLowerCase();
    const numLow = el.number.trim().toLowerCase();
    const fullLow = roomOrSpaceLabel(el).toLowerCase();
    return nameLow === wanted || numLow === wanted || fullLow === wanted;
  });
  if (exact.length === 1 && exact[0]) return exact[0];
  if (exact.length > 1) {
    throw new ScriptRunError(
      `${exact.length} rooms/spaces match "${roomName}" (${exact.map((e) => e.id).join(", ")}). Pass roomId to disambiguate.`,
    );
  }

  const partial = candidates.filter((el) => roomOrSpaceLabel(el).toLowerCase().includes(wanted));
  if (partial.length === 1 && partial[0]) return partial[0];
  if (partial.length > 1) {
    throw new ScriptRunError(
      `${partial.length} rooms/spaces partially match "${roomName}" (${partial.map((e) => `${e.id} "${roomOrSpaceLabel(e)}"`).join(", ")}). Pass roomId to disambiguate.`,
    );
  }

  const available = candidates
    .slice(0, 8)
    .map((e) => `${e.id} ("${roomOrSpaceLabel(e)}")`)
    .join(", ");
  throw new ScriptRunError(
    `No room or space named "${roomName}" was found${available ? ` (available: ${available})` : ""}.${partialHint}`,
  );
}

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Pure-JS base64 encoder safe in both Node and restricted script sandboxes. */
function bytesToBase64(bytes: Uint8Array): string {
  const maybeBuffer = (globalThis as { readonly Buffer?: { from(input: Uint8Array): { toString(enc: "base64"): string } } }).Buffer;
  if (maybeBuffer && typeof maybeBuffer.from === "function") {
    return maybeBuffer.from(bytes).toString("base64");
  }
  let out = "";
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = i + 1 < len ? (bytes[i + 1] ?? 0) : 0;
    const b2 = i + 2 < len ? (bytes[i + 2] ?? 0) : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triple >> 18) & 0x3f] ?? "";
    out += BASE64_ALPHABET[(triple >> 12) & 0x3f] ?? "";
    out += i + 1 < len ? (BASE64_ALPHABET[(triple >> 6) & 0x3f] ?? "") : "=";
    out += i + 2 < len ? (BASE64_ALPHABET[triple & 0x3f] ?? "") : "=";
  }
  return out;
}

/**
 * Create a script-first `rendering` kit bound to the active `ScriptContext`.
 *
 * Exposes PBR material inspection, validated primary and per-face material assignment,
 * visual glTF/GLB asset attachment on part types, realistic perspective and room-centered
 * walkthrough 3D views, and GLB mesh export summaries.
 */
function createRenderingKit(ctx: ScriptContext): RenderingKit {
  function materials(filter?: MaterialFilter): readonly RenderingMaterialInfo[] {
    if (filter !== undefined) {
      assertKnownOptions(filter, MATERIAL_FILTER_OPTIONS, "rendering.materials");
      if (filter.pattern !== undefined && !KNOWN_PATTERNS.has(filter.pattern)) {
        throw new ScriptRunError(
          `Unknown material pattern "${String(filter.pattern)}". Use one of ${MATERIAL_PATTERNS.join(", ")}.`,
        );
      }
    }
    const query = filter?.query?.trim().toLowerCase() ?? "";
    const all = readRegisteredMaterials(ctx);
    return all
      .filter((m) => {
        if (filter?.pattern !== undefined && m.pattern !== filter.pattern) return false;
        if (filter?.emissive !== undefined && (m.emissive !== undefined) !== filter.emissive) return false;
        if (query) {
          const hay = `${m.id} ${m.name} ${m.category ?? ""} ${m.pattern ?? ""}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      })
      .map(toMaterialInfo);
  }

  function material(id: string): RenderingMaterialInfo | null {
    const found = lookupMaterial(ctx, id);
    return found ? toMaterialInfo(found) : null;
  }

  function toLayerSetInfo(set: MaterialLayerSet, elements: ModelState["elements"] | undefined): RenderingLayerSetInfo {
    const thermal = assemblyThermalSummary(set, elements ? { elements } : undefined);
    const outer = set.layers[0]?.materialId;
    const inner = set.layers[set.layers.length - 1]?.materialId;
    return {
      id: set.id,
      name: set.name ?? set.id,
      totalThicknessMm: Math.round(layerSetThicknessMm(set) * 100) / 100,
      rImperial: thermal.rImperial === null ? null : Math.round(thermal.rImperial * 100) / 100,
      uValueImperial: thermal.uValueImperial === null ? null : Math.round(thermal.uValueImperial * 1000) / 1000,
      thermalComplete: thermal.complete,
      missingThermal: thermal.missingLayers.map(assemblyMissingLayerWords),
      ...(outer ? { exteriorMaterialId: outer } : {}),
      ...(inner ? { interiorMaterialId: inner } : {}),
      layers: set.layers,
      ...(thermal.missingThermalMaterials.length > 0 ? { missingThermalMaterials: thermal.missingThermalMaterials } : {}),
      ...(isProjectAssetRef(set.id) ? { project: true as const } : {}),
    };
  }

  function layerSets(filter?: LayerSetFilter): readonly RenderingLayerSetInfo[] {
    if (filter !== undefined) {
      assertKnownOptions(filter, LAYER_SET_FILTER_OPTIONS, "rendering.layerSets");
    }
    const query = filter?.query?.trim().toLowerCase() ?? "";
    const list = readLayerSets(ctx);
    const elements = workingElements(ctx);
    const out: RenderingLayerSetInfo[] = [];
    for (const set of list) {
      if (query) {
        const hay = `${set.id} ${set.name ?? ""} ${set.layers.map((l) => l.materialId).join(" ")}`.toLowerCase();
        if (!hay.includes(query)) continue;
      }
      out.push(toLayerSetInfo(set, elements));
    }
    return out;
  }

  function defineMaterial(spec: ProjectMaterialSpec): string {
    const entry = projectMaterialEntry(spec);
    const id = entry.id as string;
    // An add-on's material keeps its id: the kernel refuses the same id in any case, say so before the edit.
    const registered = onWorkingIfAny(ctx, () => materialOf(id)) ?? materialOf(id);
    if (registered && !isProjectAssetRef(registered.id) && registered.id.toLowerCase() === id.toLowerCase()) {
      throw new ScriptRunError(`rendering.defineMaterial: ${id} is an add-on's material; pick another id.`);
    }
    ctx.edit({ type: "save_catalog_entry", entry } as unknown as Command);
    return id;
  }

  function defineLayerSet(spec: ProjectLayerSetSpec): string {
    const helper = "rendering.defineLayerSet";
    if (spec === null || typeof spec !== "object") throw new ScriptRunError(`${helper} takes a spec object: { id, name, layers }.`);
    assertKnownOptions(spec, PROJECT_LAYER_SET_SPEC_OPTIONS, helper);
    const id = projectIdOf(spec.id, "layer set", helper);
    if (!isReadonlyArray(spec.layers) || spec.layers.length === 0) {
      throw new ScriptRunError(`${helper} ${id}: give layers, exterior (or top) first: [{ material, thickness, function }].`);
    }
    const layers = spec.layers.map((layer, i) => {
      const where = `${helper} ${id}, layer ${i + 1}`;
      if (layer === null || typeof layer !== "object") throw new ScriptRunError(`${where}: give { material, thickness, function }.`);
      assertKnownOptions(layer, PROJECT_LAYER_SPEC_OPTIONS, where);
      const material = requireMaterial(ctx, layer.material, where);
      return {
        materialId: material.id,
        thicknessMm: mm(layer.thickness, `${where} thickness`),
        ...(layer.function !== undefined ? { function: layer.function } : {}),
      };
    });
    const entry = {
      type: PROJECT_LAYER_SET_ENTRY_TYPE,
      id,
      name: typeof spec.name === "string" ? spec.name.trim() : spec.name,
      layers,
      ...(spec.provenance !== undefined ? { provenance: spec.provenance } : {}),
    };
    const parsed = projectLayerSetEntrySchema.safeParse(entry);
    if (!parsed.success) throw new ScriptRunError(`${helper} ${id}: ${firstIssue(parsed.error)}.`);
    ctx.edit({ type: "save_catalog_entry", entry } as unknown as Command);
    return id;
  }

  function libraryEntry(id: string, opts?: LibraryEntryOptions): Readonly<Record<string, unknown>> {
    const helper = "rendering.libraryEntry";
    if (opts !== undefined) assertKnownOptions(opts, LIBRARY_ENTRY_OPTIONS, helper);
    const key = projectIdOf(id, "material", helper);
    const scope = opts?.scope ?? "personal";
    if (scope !== "personal" && scope !== "community") {
      throw new ScriptRunError(`${helper}: scope is "personal" or "community" (got ${JSON.stringify(scope)}). Firm libraries are written by the host's library screen.`);
    }
    const found = onWorkingIfAny(ctx, (model) => {
      const def = projectMaterialOf(model.elements, key);
      return def ? { def, provenance: projectAssetProvenance(model.elements, key) } : null;
    });
    if (!found) throw new ScriptRunError(`${helper}: there is no project material ${key} in this model. Save it first with rendering.defineMaterial(ctx, …).`);
    try {
      return libraryMaterialBody(found.def, {
        scope,
        provenance: found.provenance,
        ...(opts?.author !== undefined ? { author: opts.author } : {}),
        ...(opts?.license !== undefined ? { license: opts.license } : {}),
        ...(opts?.tags !== undefined ? { tags: opts.tags } : {}),
      });
    } catch (err) {
      throw new ScriptRunError(`${helper}: ${err instanceof Error ? err.message : String(err)}.`);
    }
  }

  function removeMaterial(id: string): void {
    const key = projectIdOf(id, "material", "rendering.removeMaterial");
    ctx.edit({ type: "delete_catalog_entry", entryType: PROJECT_MATERIAL_ENTRY_TYPE, name: key } as Command);
  }

  function removeLayerSet(id: string): void {
    const key = projectIdOf(id, "layer set", "rendering.removeLayerSet");
    ctx.edit({ type: "delete_catalog_entry", entryType: PROJECT_LAYER_SET_ENTRY_TYPE, name: key } as Command);
  }

  function setMaterial(elementIds: string | readonly string[], materialId: string): void {
    const ids = normalizeElementIds(elementIds, "rendering.setMaterial");
    const resolved = requireMaterial(ctx, materialId, "rendering.setMaterial");
    editElementValues(ctx, ids, { [MATERIAL_ID_KEY]: resolved.id });
  }

  function setLayerSet(elementIds: string | readonly string[], layerSetId: string | null): void {
    const ids = normalizeElementIds(elementIds, "rendering.setLayerSet");
    if (layerSetId === null) {
      editElementValues(ctx, ids, { [MATERIAL_LAYER_SET_KEY]: null });
      return;
    }
    const trimmed = layerSetId.trim();
    if (!trimmed) {
      throw new ScriptRunError("rendering.setLayerSet requires a non-empty layerSetId or null.");
    }
    const found = lookupLayerSet(ctx, trimmed);
    if (!found) {
      const available = readLayerSets(ctx)
        .slice(0, 12)
        .map((s) => s.id)
        .join(", ");
      throw new ScriptRunError(
        `rendering.setLayerSet: unknown layer set "${layerSetId}". Registered layer sets include: ${available || "(none)"}.`,
      );
    }
    editElementValues(ctx, ids, { [MATERIAL_LAYER_SET_KEY]: found.id });
  }

  function setFaceMaterials(elementIds: string | readonly string[], faces: FaceMaterialsSpec): void {
    assertKnownOptions(faces, FACE_MATERIALS_OPTIONS, "rendering.setFaceMaterials");
    const ids = normalizeElementIds(elementIds, "rendering.setFaceMaterials");
    const values: Record<string, string> = {};

    if (faces.primary !== undefined) {
      values[MATERIAL_ID_KEY] = requireMaterial(ctx, faces.primary, "rendering.setFaceMaterials.primary").id;
    }
    if (faces.exterior !== undefined) {
      values[MATERIAL_EXTERIOR_ID_KEY] = requireMaterial(ctx, faces.exterior, "rendering.setFaceMaterials.exterior").id;
    }
    if (faces.interior !== undefined) {
      values[MATERIAL_INTERIOR_ID_KEY] = requireMaterial(ctx, faces.interior, "rendering.setFaceMaterials.interior").id;
    }
    if (faces.top !== undefined) {
      values[MATERIAL_TOP_ID_KEY] = requireMaterial(ctx, faces.top, "rendering.setFaceMaterials.top").id;
    }
    if (faces.bottom !== undefined) {
      values[MATERIAL_BOTTOM_ID_KEY] = requireMaterial(ctx, faces.bottom, "rendering.setFaceMaterials.bottom").id;
    }
    if (faces.exteriorSide !== undefined) {
      if (faces.exteriorSide !== "left" && faces.exteriorSide !== "right") {
        throw new ScriptRunError(
          `rendering.setFaceMaterials.exteriorSide must be "left" or "right" (got "${String(faces.exteriorSide)}").`,
        );
      }
      values[MATERIAL_EXTERIOR_SIDE_KEY] = faces.exteriorSide;
    }

    if (Object.keys(values).length === 0) {
      throw new ScriptRunError(
        "rendering.setFaceMaterials requires at least one of primary, exterior, interior, top, bottom, or exteriorSide.",
      );
    }

    editElementValues(ctx, ids, values);
  }

  function attachVisualAsset(partTypeId: string, asset: VisualAssetSpec): void {
    assertKnownOptions(asset, VISUAL_ASSET_OPTIONS, "rendering.attachVisualAsset");
    const cleanId = typeof partTypeId === "string" ? partTypeId.trim() : "";
    if (!cleanId) {
      throw new ScriptRunError("rendering.attachVisualAsset requires a non-empty partTypeId.");
    }
    if (asset.castShadow !== undefined && typeof asset.castShadow !== "boolean") {
      throw new ScriptRunError("rendering.attachVisualAsset: castShadow must be a boolean.");
    }
    if (asset.receiveShadow !== undefined && typeof asset.receiveShadow !== "boolean") {
      throw new ScriptRunError("rendering.attachVisualAsset: receiveShadow must be a boolean.");
    }

    const candidate = {
      format: inferVisualAssetFormat(asset.uri, asset.format),
      uri: asset.uri,
      ...(asset.digest !== undefined ? { digest: asset.digest } : {}),
      ...(asset.scale !== undefined ? { scale: asset.scale } : {}),
      ...(asset.offsetMm !== undefined ? { offsetMm: [...asset.offsetMm] } : {}),
      ...(asset.rotationDeg !== undefined ? { rotationDeg: [...asset.rotationDeg] } : {}),
    };
    const parsed = partVisualAssetSchema.safeParse(candidate);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = issue && issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      throw new ScriptRunError(
        `Invalid visualAsset for part type "${cleanId}": ${path}${issue?.message ?? "schema validation failed"}`,
      );
    }
    const visualAsset: PartVisualAsset = parsed.data;

    const existing = onWorking(ctx, "rendering.attachVisualAsset", (model) => {
      const el = model.elements[cleanId];
      if (!el) {
        const slice = sliceOf(ctx);
        const hint = slice && !slice.complete ? ' Add "part_type" to reads.kinds or include the id in reads.ids.' : "";
        throw new ScriptRunError(`Part type "${cleanId}" was not found in the working model.${hint}`);
      }
      if (el.kind !== "part_type") {
        throw new ScriptRunError(`Element "${cleanId}" is a ${el.kind}, not a part_type.`);
      }
      return el;
    });

    const updatedDefinition: PartTypeDefinition = {
      ...existing.definition,
      visualAsset,
    };

    ctx.edit({
      type: "save_part_types",
      label: `Attach visual asset to ${existing.definition.typeName}`,
      types: [{ typeId: existing.id, definition: updatedDefinition }],
    });
  }

  function parseViewAtmosphereInput(
    spec: Pick<RealisticViewSpec, "lightingPreset" | "localTimeHours" | "dayOfYear" | "exposureOffset" | "atmosphere">,
    caller: string,
  ): ViewAtmosphere | undefined {
    const hasShorthand =
      spec.lightingPreset !== undefined ||
      spec.localTimeHours !== undefined ||
      spec.dayOfYear !== undefined ||
      spec.exposureOffset !== undefined;
    if (!hasShorthand && spec.atmosphere === undefined) return undefined;
    const raw: ViewAtmosphere = {
      ...(spec.lightingPreset !== undefined ? { lightingPreset: spec.lightingPreset } : {}),
      ...(spec.localTimeHours !== undefined ? { localTimeHours: spec.localTimeHours, useSolarTime: true } : {}),
      ...(spec.dayOfYear !== undefined ? { dayOfYear: spec.dayOfYear, useSolarTime: true } : {}),
      ...(spec.exposureOffset !== undefined ? { exposureOffset: spec.exposureOffset } : {}),
      ...(spec.atmosphere ?? {}),
    };
    const parsed = viewAtmosphereSchema.safeParse(raw);
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join(".") || "atmosphere"}: ${i.message}`).join("; ");
      throw new ScriptRunError(`${caller}: invalid atmosphere settings (${msg}).`);
    }
    return parsed.data;
  }

  function realisticView(spec: RealisticViewSpec): string {
    return savePerspective(spec);
  }

  function savePerspective(spec: RealisticViewSpec, walkProfile?: WalkProfile): string {
    assertKnownOptions(spec, REALISTIC_VIEW_OPTIONS, "rendering.realisticView");
    const cleanName = typeof spec.name === "string" ? spec.name.trim() : "";
    if (!cleanName) {
      throw new ScriptRunError("rendering.realisticView requires a non-empty view name.");
    }
    const atmosphere = parseViewAtmosphereInput(spec, "rendering.realisticView");
    const eye = tuple3Mm(spec.eye, "rendering.realisticView eye");
    const target = tuple3Mm(spec.target, "rendering.realisticView target");
    const dx = target.x - eye.x;
    const dy = target.y - eye.y;
    const dz = target.z - eye.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1) {
      throw new ScriptRunError("rendering.realisticView: camera eye and target must be separated by at least 1 mm.");
    }
    const fovDeg = validFovDeg(spec.fovDeg ?? DEFAULT_REALISTIC_FOV_DEG);
    const up = Math.abs(dz / dist) > 0.999 ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 };
    const orthoHeightMm = Math.min(
      MAX_CAMERA_MM,
      Math.max(1000, Math.round(2 * dist * Math.tan(((fovDeg * Math.PI) / 180) / 2))),
    );
    const camera: View3dCamera = { eye, target, up, fovDeg, orthoHeightMm };

    const viewId = spec.id?.trim() || ctx.id("view3d");
    const resolvedLevel = spec.level !== undefined ? resolveLevelName(ctx, spec.level) : undefined;

    ctx.edit({
      type: "create_view",
      viewId,
      name: cleanName,
      viewType: "three_d",
      props: {
        visualStyle: "realistic",
        projection: "perspective",
        detailLevel: "fine",
        cropView: false,
        showCropBox: false,
        ...(resolvedLevel ? { level: resolvedLevel } : {}),
        ...(spec.discipline ? { discipline: spec.discipline as Discipline } : {}),
        ...(atmosphere ? { atmosphere } : {}),
      },
    });
    ctx.edit({
      type: "set_3d_view_camera",
      viewId,
      camera,
      ...(walkProfile ? { walkProfile } : {}),
      projection: "perspective",
    });

    return viewId;
  }

  function walkthroughPreset(spec: WalkthroughPresetSpec): string {
    assertKnownOptions(spec, WALKTHROUGH_PRESET_OPTIONS, "rendering.walkthroughPreset");
    if (spec.roomId === undefined && spec.roomName === undefined) {
      throw new ScriptRunError("rendering.walkthroughPreset requires either roomId or roomName.");
    }
    const eyeHeightMm =
      spec.eyeHeight !== undefined
        ? mm(spec.eyeHeight, "rendering.walkthroughPreset eyeHeight")
        : DEFAULT_WALKTHROUGH_EYE_HEIGHT_MM;
    if (eyeHeightMm <= 0) {
      throw new ScriptRunError("rendering.walkthroughPreset: eyeHeight must be greater than zero.");
    }
    const lookDirectionDeg = spec.lookDirectionDeg ?? 0;
    if (!Number.isFinite(lookDirectionDeg)) {
      throw new ScriptRunError("rendering.walkthroughPreset: lookDirectionDeg must be a finite number of degrees.");
    }

    const plan = onWorking(ctx, "rendering.walkthroughPreset", (model) => {
      const targetEl = findRoomOrSpace(ctx, model, spec.roomId, spec.roomName);
      const outline: readonly Vec2[] =
        targetEl.kind === "room"
          ? targetEl.outline
          : (spaceOutlines(model.elements, targetEl)[0] ?? []);
      if (outline.length < 3) {
        throw new ScriptRunError(
          `Room/space "${roomOrSpaceLabel(targetEl)}" (${targetEl.id}) has no floor outline polygon to place a walkthrough camera inside.`,
        );
      }
      const center = polygonInteriorCenter(outline);
      const bounds = boxOf(outline);
      const spanMm = Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
      const lookDistMm = Math.max(1500, Math.min(10_000, spanMm * 0.45));
      const { elevationMm, levelName } = levelInfoForRoomOrSpace(model, targetEl);
      const label = roomOrSpaceLabel(targetEl);
      return { center, lookDistMm, elevationMm, levelName, label };
    });

    const eyeZMm = plan.elevationMm + eyeHeightMm;
    const rad = (lookDirectionDeg * Math.PI) / 180;
    const targetXMm = plan.center.x + Math.cos(rad) * plan.lookDistMm;
    const targetYMm = plan.center.y + Math.sin(rad) * plan.lookDistMm;
    const viewName = spec.name?.trim() || `Walkthrough - ${plan.label}`;

    const body = spec.walkProfile;
    if (body !== undefined && (!body || !Array.isArray(body.bands) || body.bands.length > 16)) {
      throw new ScriptRunError("rendering.walkthroughPreset: provide 1 to 16 walkProfile bands.");
    }
    if (body) assertKnownOptions(body, WALK_PROFILE_OPTIONS, "rendering.walkthroughPreset walkProfile");
    const profile = body && {
      eyeHeightMm,
      bandsMm: body.bands.map(h => mm(h, "rendering.walkthroughPreset probe")),
      maxStepMm: mm(body.maxStep, "rendering.walkthroughPreset maxStep"),
    };
    return savePerspective({
      ...(spec.id !== undefined ? { id: spec.id } : {}),
      name: viewName,
      eye: [measure("length", plan.center.x, "mm"), measure("length", plan.center.y, "mm"), measure("length", eyeZMm, "mm")],
      target: [measure("length", targetXMm, "mm"), measure("length", targetYMm, "mm"), measure("length", eyeZMm, "mm")],
      fovDeg: spec.fovDeg ?? DEFAULT_WALKTHROUGH_FOV_DEG,
      ...(spec.lightingPreset !== undefined ? { lightingPreset: spec.lightingPreset } : {}),
      ...(spec.localTimeHours !== undefined ? { localTimeHours: spec.localTimeHours } : {}),
      ...(spec.dayOfYear !== undefined ? { dayOfYear: spec.dayOfYear } : {}),
      ...(spec.exposureOffset !== undefined ? { exposureOffset: spec.exposureOffset } : {}),
      ...(spec.atmosphere !== undefined ? { atmosphere: spec.atmosphere } : {}),
      ...(plan.levelName !== undefined ? { level: plan.levelName } : {}),
      ...(spec.discipline !== undefined ? { discipline: spec.discipline } : {}),
    }, profile);
  }

  function exportGlbSummary(opts: ExportGlbSummaryOptions & { readonly includeBase64: false }): GlbExportSummaryWithoutBase64;
  function exportGlbSummary(opts?: ExportGlbSummaryOptions & { readonly includeBase64?: true }): GlbExportSummary;
  function exportGlbSummary(opts?: ExportGlbSummaryOptions): GlbExportSummaryResult;
  function exportGlbSummary(opts?: ExportGlbSummaryOptions): GlbExportSummaryResult {
    if (opts !== undefined) {
      assertKnownOptions(opts, EXPORT_GLB_OPTIONS, "rendering.exportGlbSummary");
    }
    const detail: ExportDetail = opts?.detail ?? "medium";
    if (!KNOWN_DETAILS.has(detail)) {
      throw new ScriptRunError(
        `rendering.exportGlbSummary: detail must be "coarse", "medium", or "fine" (got "${String(detail)}").`,
      );
    }
    const includeBase64 = opts?.includeBase64 !== false;
    const maxBase64Chars = opts?.maxBase64Chars ?? DEFAULT_MAX_GLB_BASE64_CHARS;
    if (!Number.isFinite(maxBase64Chars) || maxBase64Chars < 0 || !Number.isInteger(maxBase64Chars)) {
      throw new ScriptRunError("rendering.exportGlbSummary: maxBase64Chars must be a non-negative integer.");
    }
    if (opts?.elementIds !== undefined && opts?.level !== undefined) {
      throw new ScriptRunError("rendering.exportGlbSummary: pass either elementIds or level, not both.");
    }

    let scope: ExportScope;
    if (opts?.elementIds !== undefined) {
      const ids = normalizeElementIds(opts.elementIds, "rendering.exportGlbSummary.elementIds");
      scope = { kind: "elements", ids: ids.map(asElementId) };
    } else if (opts?.level !== undefined) {
      scope = { kind: "level", levelId: asElementId(levelOf(ctx, opts.level, "Export level")) };
    } else {
      scope = { kind: "model" };
    }

    return onWorking(ctx, "rendering.exportGlbSummary", (model) => {
      const { bytes: glbBytes, scene } = exportGlb(model, scope, {
        detail,
        ...(opts?.centerAtOrigin !== undefined ? { centerAtOrigin: opts.centerAtOrigin } : {}),
      });
      const baseSummary = {
        bytes: glbBytes.byteLength,
        nodeCount: scene.nodes.length,
        materialCount: scene.materials.length,
        triangleCount: scene.triangleCount,
        vertexCount: scene.vertexCount,
      };
      if (!includeBase64) {
        return { ...baseSummary, truncated: false };
      }
      const fullBase64 = bytesToBase64(glbBytes);
      const truncated = fullBase64.length > maxBase64Chars;
      const glbBase64 = truncated ? fullBase64.slice(0, maxBase64Chars) : fullBase64;
      return {
        ...baseSummary,
        glbBase64,
        truncated,
      };
    });
  }

  function toVisualAssetSummary(def: VisualAssetDef): RenderingVisualAssetSummary {
    return {
      id: def.id,
      name: def.name,
      ...(def.domain !== undefined ? { domain: def.domain } : {}),
      ...(def.category !== undefined ? { category: def.category } : {}),
      ...(def.catalogKind !== undefined ? { catalogKind: def.catalogKind } : {}),
      ...(def.description !== undefined ? { description: def.description } : {}),
      ...(def.tags !== undefined ? { tags: [...def.tags] } : {}),
      format: def.format ?? "glb",
      uriKind: def.uri.startsWith("data:") ? "data" : "url",
      ...(def.boundsMm !== undefined ? { boundsMm: def.boundsMm } : {}),
      ...(def.previewColor !== undefined ? { previewColor: def.previewColor } : {}),
      ...(def.materialIds !== undefined ? { materialIds: [...def.materialIds] } : {}),
      ...(def.featured !== undefined ? { featured: def.featured } : {}),
      ...(def.license !== undefined ? { license: def.license } : {}),
      ...(def.author !== undefined ? { author: def.author } : {}),
    };
  }

  function visualAssets(filter?: VisualAssetFilter): readonly RenderingVisualAssetSummary[] {
    const run = () => {
      const items = filter ? listVisualAssets(filter) : allVisualAssets();
      return items.map(toVisualAssetSummary);
    };
    return onWorkingIfAny(ctx, run) ?? run();
  }

  function visualAsset(id: string): RenderingVisualAssetDetail | null {
    if (typeof id !== "string" || id.trim().length === 0) {
      throw new ScriptRunError("rendering.visualAsset: id must be a non-empty string.");
    }
    const trimmed = id.trim();
    const run = (): RenderingVisualAssetDetail | null => {
      const found = visualAssetOf(trimmed);
      if (!found) return null;
      return {
        ...toVisualAssetSummary(found),
        uri: found.uri,
      };
    };
    return onWorkingIfAny(ctx, run) ?? run();
  }

  function attachLibraryAsset(partTypeId: string, assetId: string, opts?: AttachLibraryAssetOptions): void {
    const asset = visualAsset(assetId);
    if (!asset) {
      throw new ScriptRunError(`rendering.attachLibraryAsset: unknown visual asset "${assetId}". Call rendering.visualAssets(ctx) to browse available assets.`);
    }
    attachVisualAsset(partTypeId, {
      uri: asset.uri,
      format: asset.format,
      ...(opts?.scale !== undefined ? { scale: opts.scale } : {}),
      ...(opts?.offsetMm !== undefined ? { offsetMm: opts.offsetMm } : {}),
      ...(opts?.rotationDeg !== undefined ? { rotationDeg: opts.rotationDeg } : {}),
      ...(opts?.castShadow !== undefined ? { castShadow: opts.castShadow } : {}),
      ...(opts?.receiveShadow !== undefined ? { receiveShadow: opts.receiveShadow } : {}),
    });
  }

  function solarPosition(spec: SolarPositionSpec): SolarPosition {
    if (!spec || typeof spec.localTimeHours !== "number" || !Number.isFinite(spec.localTimeHours)) {
      throw new ScriptRunError("rendering.solarPosition: localTimeHours must be a finite number in [0, 24].");
    }
    const dayOfYear =
      spec.dayOfYear !== undefined
        ? spec.dayOfYear
        : spec.month !== undefined
          ? dayOfYearFromMonthDay(spec.month, spec.day ?? 1)
          : 172;
    return onWorking(ctx, "rendering.solarPosition", (model) =>
      solarPositionForSite(siteOf(model), { localTimeHours: spec.localTimeHours, dayOfYear }),
    );
  }

  function setSiteContext(spec: SiteContextSpec): SiteVisualContext {
    if (!spec || typeof spec !== "object") {
      throw new ScriptRunError("rendering.setSiteContext: spec must be an object.");
    }
    const existing: SiteVisualContext = onWorking(
      ctx,
      "rendering.setSiteContext",
      (model) => siteOf(model).visualContext ?? {},
    );
    const base: SiteVisualContext = spec.replace ? {} : existing;

    let imageryDrape: SiteImageryDrape | undefined = base.imageryDrape;
    if (spec.imageryDrape === null) {
      imageryDrape = undefined;
    } else if (spec.imageryDrape !== undefined) {
      const d = spec.imageryDrape;
      imageryDrape = {
        uri: d.uri,
        boundsMm: {
          minX: measureIn(d.minX, "mm"),
          minY: measureIn(d.minY, "mm"),
          maxX: measureIn(d.maxX, "mm"),
          maxY: measureIn(d.maxY, "mm"),
        },
        ...(d.opacity !== undefined ? { opacity: d.opacity } : {}),
        ...(d.rotationDeg !== undefined && d.rotationDeg !== 0 ? { rotationDeg: d.rotationDeg } : {}),
        ...(d.attribution ? { attribution: d.attribution } : {}),
        ...(d.provider ? { provider: d.provider } : {}),
        ...(d.capturedOn ? { capturedOn: d.capturedOn } : {}),
        ...(d.license ? { license: d.license } : {}),
      };
    }

    let surroundingMassing: SiteContextMassing[] | undefined = base.surroundingMassing
      ? base.surroundingMassing.map((m) => ({ ...m, outline: [...m.outline] }))
      : undefined;
    if (spec.surroundingMassing !== undefined) {
      surroundingMassing = spec.surroundingMassing.map((b) => ({
        id: b.id,
        ...(b.label !== undefined ? { label: b.label } : {}),
        outline: b.footprint.map((pt) => ({
          x: measureIn(pt.x, "mm"),
          y: measureIn(pt.y, "mm"),
        })),
        baseElevationMm: b.baseElevation !== undefined ? measureIn(b.baseElevation, "mm") : 0,
        heightMm: measureIn(b.height, "mm"),
        ...(b.materialId !== undefined ? { materialId: b.materialId } : {}),
      }));
    }

    let scatterGroups: SiteScatterGroup[] | undefined = base.scatterGroups
      ? base.scatterGroups.map((g) => ({ ...g, instances: [...g.instances] }))
      : undefined;
    if (spec.scatterGroups !== undefined) {
      scatterGroups = spec.scatterGroups.map((g) => ({
        id: g.id,
        assetId: g.assetId,
        ...(g.label !== undefined ? { label: g.label } : {}),
        instances: g.instances.map((inst) => ({
          x: measureIn(inst.x, "mm"),
          y: measureIn(inst.y, "mm"),
          ...(inst.z !== undefined ? { z: measureIn(inst.z, "mm") } : {}),
          ...(inst.rotationDeg !== undefined ? { rotationDeg: inst.rotationDeg } : {}),
          ...(inst.scale !== undefined ? { scale: inst.scale } : {}),
        })),
      }));
    }

    const visualContext: SiteVisualContext = {
      ...(imageryDrape !== undefined ? { imageryDrape } : {}),
      ...(surroundingMassing !== undefined ? { surroundingMassing } : {}),
      ...(scatterGroups !== undefined ? { scatterGroups } : {}),
    };
    ctx.edit({
      type: "set_site_visual_context",
      imageryDrape: imageryDrape ?? null,
      surroundingMassing: surroundingMassing
        ? surroundingMassing.map((m) => ({ ...m, outline: [...m.outline] }))
        : null,
      scatterGroups: scatterGroups
        ? scatterGroups.map((g) => ({ ...g, instances: [...g.instances] }))
        : null,
    });
    return visualContext;
  }

  function setViewAtmosphere(viewId: string, atmosphere: ViewAtmosphere | null): void {
    const cleanId = typeof viewId === "string" ? viewId.trim() : "";
    if (!cleanId) {
      throw new ScriptRunError("rendering.setViewAtmosphere requires a non-empty viewId.");
    }
    if (atmosphere === null) {
      ctx.edit({
        type: "set_view_properties",
        viewId: cleanId,
        props: { atmosphere: null },
      });
      return;
    }
    const parsed = viewAtmosphereSchema.safeParse(atmosphere);
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join(".") || "atmosphere"}: ${i.message}`).join("; ");
      throw new ScriptRunError(`rendering.setViewAtmosphere: invalid atmosphere (${msg}).`);
    }
    ctx.edit({
      type: "set_view_properties",
      viewId: cleanId,
      props: { atmosphere: parsed.data },
    });
  }

  function stillSpec(spec: StillSpecInput = {}): StillRenderSpec {
    const presetDims = spec.preset ? STILL_RESOLUTION_PRESETS[spec.preset] : undefined;
    const raw = {
      ...(spec.viewId !== undefined ? { viewId: spec.viewId } : {}),
      width: spec.width ?? presetDims?.width ?? 1920,
      height: spec.height ?? presetDims?.height ?? 1080,
      ...(spec.format !== undefined ? { format: spec.format } : {}),
      ...(spec.samples !== undefined ? { samples: spec.samples } : {}),
      ...(spec.backendId !== undefined ? { backendId: spec.backendId } : {}),
      ...(spec.quality !== undefined ? { quality: spec.quality } : {}),
      ...(spec.eye !== undefined ? { eyeMm: tuple3Mm(spec.eye, "rendering.stillSpec eye") } : {}),
      ...(spec.target !== undefined ? { targetMm: tuple3Mm(spec.target, "rendering.stillSpec target") } : {}),
      ...(spec.fovDeg !== undefined ? { fovDeg: spec.fovDeg } : {}),
      ...(spec.atmosphere !== undefined ? { atmosphere: spec.atmosphere } : {}),
      ...(spec.filename !== undefined ? { filename: spec.filename } : {}),
    };
    const parsed = stillRenderSpecSchema.safeParse(raw);
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join(".") || "stillSpec"}: ${i.message}`).join("; ");
      throw new ScriptRunError(`rendering.stillSpec: invalid still spec (${msg}).`);
    }
    return parsed.data;
  }

  function cameraPath(spec: CameraPathSpecInput): CameraPath {
    const keyframes: CameraKeyframe[] = (spec.keyframes ?? []).map((kf, idx) => ({
      timeSec: kf.timeSec,
      eyeMm: tuple3Mm(kf.eye, `rendering.cameraPath keyframes[${idx}].eye`),
      targetMm: tuple3Mm(kf.target, `rendering.cameraPath keyframes[${idx}].target`),
      fovDeg: kf.fovDeg ?? DEFAULT_REALISTIC_FOV_DEG,
      ...(kf.easing !== undefined ? { easing: kf.easing } : {}),
      ...(kf.label !== undefined ? { label: kf.label } : {}),
      ...(kf.atmosphere !== undefined ? { atmosphere: kf.atmosphere } : {}),
    }));
    const raw = {
      id: spec.id?.trim() || ctx.id("camera_path"),
      name: spec.name,
      fps: spec.fps ?? 30,
      loop: spec.loop ?? false,
      keyframes,
    };
    const parsed = cameraPathSchema.safeParse(raw);
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join(".") || "cameraPath"}: ${i.message}`).join("; ");
      throw new ScriptRunError(`rendering.cameraPath: invalid camera path (${msg}).`);
    }
    return parsed.data;
  }

  function renderView(ref: string | undefined, caller: string): ViewElement | null {
    if (ref === undefined) return null;
    const key = String(ref).trim();
    if (!key) throw new ScriptRunError(`${caller}: view is empty. Name a saved 3D view by id or name, or leave view out.`);
    return onWorking(ctx, caller, (model) => {
      const view = findThreeDView(model, key);
      if (!view) throw new ScriptRunError(`${caller}: no saved 3D view "${key}". Save one with rendering.realisticView or documents.view3d first, or give an eye and target.`);
      return view;
    });
  }

  function renderSize(spec: { readonly preset?: StillResolutionPreset; readonly width?: number; readonly height?: number }, fallback: { readonly width: number; readonly height: number }, caller: string): { width: number; height: number } {
    if (spec.preset !== undefined && !(spec.preset in STILL_RESOLUTION_PRESETS)) {
      throw new ScriptRunError(`${caller}: preset must be one of ${Object.keys(STILL_RESOLUTION_PRESETS).join(", ")}.`);
    }
    const presetDims = spec.preset ? STILL_RESOLUTION_PRESETS[spec.preset] : undefined;
    return { width: spec.width ?? presetDims?.width ?? fallback.width, height: spec.height ?? presetDims?.height ?? fallback.height };
  }

  function queueRender(caller: string, render: PresentationRenderJob, view: ViewElement | null, label: string, fileName: string | undefined): RenderJobInfo {
    const parsed = presentationRenderSchema.safeParse(render);
    if (!parsed.success) {
      throw new ScriptRunError(`${caller}: ${parsed.error.issues.map((i) => `${i.path.join(".") || "render"}: ${i.message}`).join("; ")}.`);
    }
    const job = parsed.data;
    const issue = presentationRenderIssue(job);
    if (issue) throw new ScriptRunError(`${caller}: ${issue}`);
    const target = renderTargetFor(job) as RenderJobInfo["target"];
    ctx.export({
      target,
      scope: view ? { kind: "view", viewId: view.id } : { kind: "model" },
      label,
      ...(fileName ? { fileName } : {}),
      render: job,
    });
    const frames = job.kind === "flythrough" ? flythroughFrameCount(job.path, job.fps) : 1;
    return {
      label,
      target,
      viewId: view?.id ?? null,
      width: job.width,
      height: job.height,
      samples: job.samples,
      bounces: job.bounces,
      frames,
      fps: job.kind === "flythrough" ? job.fps : null,
      durationSec: job.kind === "flythrough" ? cameraPathDurationSec(job.path) : null,
      pixelSamples: renderWork(job),
      qualityTier: RENDER_QUALITY_TIER,
      note: RENDER_QUALITY_NOTE,
    };
  }

  function renderStill(spec: RenderStillSpec = {}): RenderJobInfo {
    const caller = "rendering.renderStill";
    assertKnownOptions(spec, RENDER_STILL_OPTIONS, caller);
    if (spec.format !== undefined && spec.format !== "png") {
      throw new ScriptRunError(`${caller}: the server writes PNG stills; "${spec.format}" comes from the editor's Render Export. Leave format out or set it to "png".`);
    }
    if (spec.backendId !== undefined && spec.backendId !== "viewer.pathtracer") {
      throw new ScriptRunError(`${caller}: the server path traces every still; backendId "${spec.backendId}" is the editor's. Leave backendId out.`);
    }
    if (spec.view !== undefined && spec.viewId !== undefined && spec.view !== spec.viewId) {
      throw new ScriptRunError(`${caller}: give view or viewId, not both.`);
    }
    if ((spec.eye !== undefined || spec.target !== undefined) && (spec.eyeMm !== undefined || spec.targetMm !== undefined)) {
      throw new ScriptRunError(`${caller}: give eye and target as Measures or eyeMm and targetMm, not both.`);
    }
    const view = renderView(spec.view ?? spec.viewId, caller);
    const eye = spec.eye !== undefined ? tuple3Mm(spec.eye, `${caller} eye`) : spec.eyeMm;
    const target = spec.target !== undefined ? tuple3Mm(spec.target, `${caller} target`) : spec.targetMm;
    if ((eye === undefined) !== (target === undefined)) throw new ScriptRunError(`${caller}: give both an eye and a target, or neither.`);
    let camera: RenderStillJob["camera"];
    if (eye && target) {
      if (Math.hypot(target.x - eye.x, target.y - eye.y, target.z - eye.z) < 1) throw new ScriptRunError(`${caller}: the eye and target must be at least 1 mm apart.`);
      const viewCam = view ? onWorking(ctx, caller, (model) => viewCamera3d(model, view)) : null;
      camera = { eyeMm: { ...eye }, targetMm: { ...target }, fovDeg: spec.fovDeg ?? viewCam?.fovDeg ?? DEFAULT_REALISTIC_FOV_DEG };
    } else if (spec.fovDeg !== undefined) {
      if (!view) throw new ScriptRunError(`${caller}: fovDeg changes a camera; name a view or give an eye and target with it.`);
      const viewCam = onWorking(ctx, caller, (model) => viewCamera3d(model, view));
      if (!viewCam) throw new ScriptRunError(`${caller}: 3D view "${view.name}" has no camera yet.`);
      camera = { eyeMm: { ...viewCam.eye }, targetMm: { ...viewCam.target }, fovDeg: spec.fovDeg };
    }
    const atmosphere = renderAtmosphere(spec.atmosphere, spec);
    const size = renderSize(spec, { width: 1280, height: 720 }, caller);
    const label = (spec.label ?? "").trim() || (view ? view.name : "Still");
    return queueRender(caller, {
      kind: "still",
      ...size,
      samples: spec.samples ?? 32,
      bounces: spec.bounces ?? 2,
      ...(camera ? { camera } : {}),
      ...(atmosphere ? { atmosphere } : {}),
    }, view, label, (spec.fileName ?? spec.filename)?.trim() || undefined);
  }

  function renderFlythrough(spec: RenderFlythroughSpec): RenderJobInfo {
    const caller = "rendering.renderFlythrough";
    if (!spec || typeof spec !== "object") throw new ScriptRunError(`${caller} needs { path }: a camera path from rendering.cameraPath.`);
    assertKnownOptions(spec, RENDER_FLYTHROUGH_OPTIONS, caller);
    if (!spec.path || typeof spec.path !== "object") throw new ScriptRunError(`${caller} needs { path }: a camera path from rendering.cameraPath.`);
    const raw = spec.path as { readonly keyframes?: readonly { readonly eyeMm?: unknown }[] };
    const path: CameraPath = Array.isArray(raw.keyframes) && raw.keyframes.every((k) => k && typeof k === "object" && "eyeMm" in k)
      ? (() => {
          const parsed = cameraPathSchema.safeParse(spec.path);
          if (!parsed.success) throw new ScriptRunError(`${caller}: invalid camera path (${parsed.error.issues.map((i) => `${i.path.join(".") || "path"}: ${i.message}`).join("; ")}).`);
          return parsed.data;
        })()
      : cameraPath(spec.path as CameraPathSpecInput);
    const view = renderView(spec.view, caller);
    const atmosphere = renderAtmosphere(spec.atmosphere, spec);
    const size = renderSize(spec, { width: 640, height: 360 }, caller);
    const label = (spec.label ?? "").trim() || path.name;
    return queueRender(caller, {
      kind: "flythrough",
      ...size,
      samples: spec.samples ?? 4,
      bounces: spec.bounces ?? 2,
      fps: spec.fps ?? 12,
      path,
      ...(atmosphere ? { atmosphere } : {}),
    }, view, label, spec.fileName?.trim() || undefined);
  }

  function findThreeDView(model: ModelState, ref: string): ViewElement | null {
    const key = ref.trim();
    const views = elementsOfKind(model.elements, "view").filter((v) => !v.deleted && v.viewType === "three_d");
    return views.find((v) => v.id === key) ?? views.find((v) => v.name.trim().toLowerCase() === key.toLowerCase()) ?? null;
  }

  function saveFlythrough(spec: FlythroughSpecInput): string {
    const caller = "rendering.saveFlythrough";
    assertKnownOptions(spec, FLYTHROUGH_OPTIONS, caller);
    const cleanName = typeof spec.name === "string" ? spec.name.trim() : "";
    if (!cleanName) throw new ScriptRunError(`${caller} requires a non-empty name.`);
    if (!Array.isArray(spec.shots) || spec.shots.length < 2) {
      throw new ScriptRunError(`${caller} needs at least two shots: the camera moves from one to the next.`);
    }
    const viewAtmosphere = spec.atmosphere !== undefined ? parseViewAtmosphereInput({ atmosphere: spec.atmosphere }, caller) : undefined;

    const plan = onWorking(ctx, caller, (model) => {
      const existing = spec.id?.trim() ? (model.elements[spec.id.trim()] as ViewElement | undefined) : undefined;
      if (existing && !existing.deleted && (existing.kind !== "view" || existing.viewType !== "three_d")) {
        throw new ScriptRunError(`${caller}: "${spec.id}" is not a 3D view, so it can't hold a flythrough. Pick another id.`);
      }
      let timeSec = 0;
      const shots: FlythroughShot[] = spec.shots.map((shot, idx) => {
        const where = `${caller} shots[${idx}]`;
        if (!shot || typeof shot !== "object") throw new ScriptRunError(`${where} must be an object.`);
        assertKnownOptions(shot, FLYTHROUGH_SHOT_OPTIONS, where);
        let eyeMm: { x: number; y: number; z: number };
        let targetMm: { x: number; y: number; z: number };
        let fovDeg = shot.fovDeg;
        let atmosphere = shot.atmosphere;
        let label = shot.label;
        if (shot.view !== undefined) {
          if (shot.eye !== undefined || shot.target !== undefined) {
            throw new ScriptRunError(`${where}: give either a saved view or an eye and target, not both.`);
          }
          const view = findThreeDView(model, String(shot.view));
          if (!view) throw new ScriptRunError(`${where}: no saved 3D view "${shot.view}". Save one with rendering.realisticView first, or give an eye and target.`);
          const cam = viewCamera3d(model, view);
          if (!cam) throw new ScriptRunError(`${where}: 3D view "${view.name}" has no camera yet.`);
          eyeMm = { ...cam.eye };
          targetMm = { ...cam.target };
          fovDeg ??= cam.fovDeg;
          atmosphere ??= view.props?.atmosphere;
          label ??= view.name;
        } else {
          if (shot.eye === undefined || shot.target === undefined) {
            throw new ScriptRunError(`${where} needs a saved view or both an eye and a target.`);
          }
          eyeMm = tuple3Mm(shot.eye, `${where}.eye`);
          targetMm = tuple3Mm(shot.target, `${where}.target`);
        }
        if (Math.hypot(targetMm.x - eyeMm.x, targetMm.y - eyeMm.y, targetMm.z - eyeMm.z) < 1) {
          throw new ScriptRunError(`${where}: the camera eye and target must be at least 1 mm apart.`);
        }
        if (idx > 0) {
          const travel = shot.travelSec ?? DEFAULT_FLYTHROUGH_TRAVEL_SEC;
          if (!Number.isFinite(travel) || travel <= 0 || travel > 600) {
            throw new ScriptRunError(`${where}.travelSec must be more than 0 and at most 600 seconds.`);
          }
          timeSec = Math.round((timeSec + travel) * 1000) / 1000;
        }
        return {
          timeSec,
          eyeMm,
          targetMm,
          fovDeg: Math.min(110, Math.max(15, fovDeg ?? DEFAULT_REALISTIC_FOV_DEG)),
          easing: shot.easing ?? "ease_in_out",
          ...(label !== undefined && label.trim() ? { label: label.trim().slice(0, 120) } : {}),
          ...(atmosphere !== undefined ? { atmosphere } : {}),
          ...(shot.holdSec !== undefined ? { holdSec: shot.holdSec } : {}),
          ...(shot.caption !== undefined ? { caption: shot.caption } : {}),
        };
      });
      return { shots, existing: existing && !existing.deleted ? existing : undefined };
    });

    const titleCards = (spec.titleCards ?? []).map((card, idx) => {
      const where = `${caller} titleCards[${idx}]`;
      assertKnownOptions(card, FLYTHROUGH_CARD_OPTIONS, where);
      const atShot = card.atShot === "end" ? plan.shots.length : (card.atShot ?? 0);
      return {
        title: card.title,
        ...(card.subtitle !== undefined ? { subtitle: card.subtitle } : {}),
        durationSec: card.durationSec ?? DEFAULT_TITLE_CARD_SEC,
        atShot,
      };
    });
    if (spec.soundtrack) assertKnownOptions(spec.soundtrack, FLYTHROUGH_SOUNDTRACK_OPTIONS, `${caller} soundtrack`);

    const parsed = flythroughSchema.safeParse({
      fps: spec.fps ?? 30,
      shots: plan.shots,
      ...(titleCards.length > 0 ? { titleCards } : {}),
      ...(spec.soundtrack ? { soundtrack: spec.soundtrack } : {}),
    });
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join(".") || "flythrough"}: ${i.message}`).join("; ");
      throw new ScriptRunError(`${caller}: invalid flythrough (${msg}).`);
    }
    const flythrough: Flythrough = parsed.data;

    // The view opens on the first shot, so the browser and a sheet show the opening frame.
    const first = flythrough.shots[0]!;
    const dist = Math.hypot(first.targetMm.x - first.eyeMm.x, first.targetMm.y - first.eyeMm.y, first.targetMm.z - first.eyeMm.z);
    const camera: View3dCamera = {
      eye: first.eyeMm,
      target: first.targetMm,
      up: Math.abs((first.targetMm.z - first.eyeMm.z) / dist) > 0.999 ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 },
      fovDeg: first.fovDeg,
      orthoHeightMm: Math.min(MAX_CAMERA_MM, Math.max(1000, Math.round(cameraPoseHeightMm(first)))),
    };
    const lookAtmosphere = viewAtmosphere ?? first.atmosphere;

    if (plan.existing) {
      const viewId = plan.existing.id;
      if (plan.existing.name !== cleanName) ctx.edit({ type: "rename_view", viewId, name: cleanName });
      ctx.edit({
        type: "set_view_properties",
        viewId,
        props: { flythrough, ...(lookAtmosphere ? { atmosphere: lookAtmosphere } : {}) },
      });
      ctx.edit({ type: "set_3d_view_camera", viewId, camera, projection: "perspective" });
      return viewId;
    }

    const viewId = spec.id?.trim() || ctx.id("flythrough");
    ctx.edit({
      type: "create_view",
      viewId,
      name: cleanName,
      viewType: "three_d",
      props: {
        visualStyle: "realistic",
        projection: "perspective",
        detailLevel: "fine",
        cropView: false,
        showCropBox: false,
        flythrough,
        ...(lookAtmosphere ? { atmosphere: lookAtmosphere } : {}),
      },
    });
    ctx.edit({ type: "set_3d_view_camera", viewId, camera, projection: "perspective" });
    return viewId;
  }

  function flythroughs(): readonly SavedFlythroughInfo[] {
    return onWorking(ctx, "rendering.flythroughs", (model) =>
      elementsOfKind(model.elements, "view")
        .filter((v) => !v.deleted && v.viewType === "three_d" && v.props?.flythrough)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((v) => {
          const f = v.props!.flythrough!;
          return {
            id: v.id,
            name: v.name,
            fps: f.fps,
            durationSec: Math.round(flythroughSummary(f).durationSec * 1000) / 1000,
            ...(v.props?.atmosphere ? { atmosphere: v.props.atmosphere } : {}),
            shots: f.shots.map((shot) => ({ ...shot })),
            titleCards: (f.titleCards ?? []).map((card) => ({ ...card })),
            ...(f.soundtrack ? { soundtrack: { ...f.soundtrack } } : {}),
          };
        }),
    );
  }

  function setMaterialUv(elementIds: string | readonly string[], uv: MaterialUvInput | null): void {
    const ids = normalizeElementIds(elementIds, "rendering.setMaterialUv");
    if (uv === null) {
      editElementValues(ctx, ids, {
          [MATERIAL_UV_SCALE_U_KEY]: null,
          [MATERIAL_UV_SCALE_V_KEY]: null,
          [MATERIAL_UV_OFFSET_U_KEY]: null,
          [MATERIAL_UV_OFFSET_V_KEY]: null,
          [MATERIAL_UV_ROTATION_DEG_KEY]: null,
        });
      return;
    }
    const patch: Record<string, number> = {};
    if (uv.scaleU !== undefined) {
      if (!Number.isFinite(uv.scaleU) || uv.scaleU < 0.05 || uv.scaleU > 100) {
        throw new ScriptRunError("rendering.setMaterialUv: scaleU must be in [0.05, 100].");
      }
      patch[MATERIAL_UV_SCALE_U_KEY] = uv.scaleU;
    }
    if (uv.scaleV !== undefined) {
      if (!Number.isFinite(uv.scaleV) || uv.scaleV < 0.05 || uv.scaleV > 100) {
        throw new ScriptRunError("rendering.setMaterialUv: scaleV must be in [0.05, 100].");
      }
      patch[MATERIAL_UV_SCALE_V_KEY] = uv.scaleV;
    }
    if (uv.offsetU !== undefined) {
      if (!Number.isFinite(uv.offsetU)) throw new ScriptRunError("rendering.setMaterialUv: offsetU must be finite.");
      patch[MATERIAL_UV_OFFSET_U_KEY] = uv.offsetU;
    }
    if (uv.offsetV !== undefined) {
      if (!Number.isFinite(uv.offsetV)) throw new ScriptRunError("rendering.setMaterialUv: offsetV must be finite.");
      patch[MATERIAL_UV_OFFSET_V_KEY] = uv.offsetV;
    }
    if (uv.rotationDeg !== undefined) {
      if (!Number.isFinite(uv.rotationDeg)) {
        throw new ScriptRunError("rendering.setMaterialUv: rotationDeg must be finite.");
      }
      patch[MATERIAL_UV_ROTATION_DEG_KEY] = uv.rotationDeg;
    }
    if (Object.keys(patch).length === 0) return;
    editElementValues(ctx, ids, patch);
  }

  function resolveGeoOrigin(override?: SiteGeoOrigin, caller = "rendering"): SiteGeoOrigin {
    if (override) return override;
    const origin = onWorking(ctx, caller, (model) => siteOriginFromElement(siteOf(model)));
    if (!origin) {
      throw new ScriptRunError(`${caller}: site.location is not set. Set site latitude/longitude or pass opts.origin.`);
    }
    return origin;
  }

  function importSiteBuildingsGeoJson(
    geojson: unknown,
    opts?: ImportSiteBuildingsGeoJsonOptions,
  ): { readonly count: number; readonly ids: readonly string[] } {
    const origin = resolveGeoOrigin(opts?.origin, "rendering.importSiteBuildingsGeoJson");
    const { massing: ingested, sources } = prepareSiteMassingImport(geojson, origin, {
      source: "manual",
      ...(opts?.defaultHeight ? { defaultHeightMm: measureIn(opts.defaultHeight, "mm") } : {}),
      ...(opts?.floorHeight ? { floorHeightMm: measureIn(opts.floorHeight, "mm") } : {}),
      ...(opts?.excludeRadius ? { excludeRadiusMm: measureIn(opts.excludeRadius, "mm") } : {}),
      ...(opts?.maxFootprints !== undefined ? { maxFootprints: opts.maxFootprints } : {}),
      ...(opts?.defaultMaterialId ? { defaultMaterialId: opts.defaultMaterialId } : {}),
    });
    const existing = onWorking(
      ctx,
      "rendering.importSiteBuildingsGeoJson",
      (model) => siteOf(model).visualContext ?? {},
    );
    const saved = existing.surroundingMassing ?? [];
    const mergedMassing = mergeSiteMassing(opts?.replace ? [] : saved, ingested, sources);
    if (canonicalJson(mergedMassing.map(normalizeSiteMassing)) !== canonicalJson(saved)) {
      ctx.edit({
        type: "set_site_visual_context",
        surroundingMassing: mergedMassing.map((m) => ({ ...m, outline: [...m.outline] })),
      });
    }
    return { count: ingested.length, ids: ingested.map((m) => m.id) };
  }

  function importSiteDemGrid(
    demGrid: DemElevationGrid,
    opts?: ImportSiteDemGridOptions,
  ): { readonly surfaceId: string; readonly pointCount: number } {
    const origin = resolveGeoOrigin(opts?.origin, "rendering.importSiteDemGrid");
    const sampled = ingestDemGridToLocalPoints(demGrid, origin, {
      ...(opts?.maxGridDim !== undefined ? { maxGridDim: opts.maxGridDim } : {}),
    });
    if (sampled.points.length < 3) {
      throw new ScriptRunError("rendering.importSiteDemGrid: DEM grid must produce at least 3 valid elevation points.");
    }
    const surfaceId = opts?.id ?? "dem-existing-ground";
    ctx.edit({
      type: "civil.build_grading_surface",
      id: surfaceId,
      ...demSurfaceProperties(demGrid, opts?.name),
      role: opts?.role ?? "existing",
      featureLineIds: [],
      spotPoints: sampled.points.map((p) => ({
        id: p.id,
        xMm: p.xMm,
        yMm: p.yMm,
        elevationMm: p.elevationMm,
      })),
    } as unknown as Command);
    return { surfaceId, pointCount: sampled.points.length };
  }

  function setSiteImageryGeoBounds(spec: SiteImageryGeoBoundsSpec): SiteImageryDrape {
    const caller = "rendering.setSiteImageryGeoBounds";
    if (!spec || typeof spec.uri !== "string" || spec.uri.trim() === "") throw new ScriptRunError(`${caller}: give the picture's uri.`);
    if (!SITE_IMAGERY_URI_RE.test(spec.uri)) {
      throw new ScriptRunError(`${caller}: the uri must be https://, /-relative or a data:image/png|jpeg|webp;base64 URI (Google Maps/Earth imagery can't be copied in: use the Map Tiles API under the firm's own key and terms, or public-domain imagery such as USDA NAIP).`);
    }
    if (spec.uri.length > SITE_IMAGERY_MAX_URI_CHARS) {
      throw new ScriptRunError(`${caller}: the data URI is ${spec.uri.length} characters; at most ${SITE_IMAGERY_MAX_URI_CHARS} (about 145 KB) sync with the model. Crop or recompress it, or host it at an https URL.`);
    }
    if ((spec.boundsWgs84 === undefined) === (spec.boundsProjected === undefined)) {
      throw new ScriptRunError(`${caller}: give exactly one of boundsWgs84 (north-up lat/lon box) or boundsProjected (grid-north-up box in the site CRS).`);
    }
    const credit = {
      opacity: spec.opacity,
      attribution: spec.attribution,
      provider: spec.provider,
      capturedOn: spec.capturedOn,
      license: spec.license,
    };
    let drape: SiteImageryDrape;
    if (spec.boundsWgs84) {
      const b = spec.boundsWgs84;
      if (!(b.north > b.south) || !(b.east > b.west)) throw new ScriptRunError(`${caller}: boundsWgs84 needs north > south and east > west.`);
      drape = buildSiteImageryDrapeFromGeoBounds(spec.uri, b, resolveGeoOrigin(spec.origin, caller), credit);
    } else {
      const b = spec.boundsProjected!;
      if (!(b.maxEasting > b.minEasting) || !(b.maxNorthing > b.minNorthing)) {
        throw new ScriptRunError(`${caller}: boundsProjected needs maxEasting > minEasting and maxNorthing > minNorthing.`);
      }
      const site = onWorking(ctx, caller, (model) => siteOf(model));
      const unit = b.unit ?? (site.crs?.linearUnit === "ft" || site.crs?.linearUnit === "ftUS" ? site.crs.linearUnit : "m");
      const k = unit === "m" ? 1000 : unit === "ft" ? 304.8 : 1_200_000 / 3937;
      const frame = spec.projectedOrigin
        ? { basePoint: { x: 0, y: 0 }, basePointShared: { eastWest: spec.projectedOrigin.easting * k, northSouth: spec.projectedOrigin.northing * k }, trueNorthDeg: site.trueNorthDeg }
        : site;
      // A box hundreds of km from the model's shared origin means the site's shared coordinates were never set.
      const offKm = Math.hypot((b.minEasting * k - frame.basePointShared.eastWest) / 1e6, (b.minNorthing * k - frame.basePointShared.northSouth) / 1e6);
      if (offKm > 50) {
        throw new ScriptRunError(`${caller}: boundsProjected is ${Math.round(offKm)} km from the model's shared coordinates. Set the project origin's shared coordinates, or pass projectedOrigin: { easting, northing } (the CRS coordinates of model 0,0).`);
      }
      drape = buildSiteImageryDrapeFromProjectedBounds(spec.uri, { ...b, unit }, frame, credit);
    }
    // Only the drape changes; surrounding massing, scatter and decals stay as they are.
    ctx.edit({ type: "set_site_visual_context", imageryDrape: drape });
    return drape;
  }

  function addSurfaceDecal(spec: SurfaceDecalInput): SurfaceDecal {
    const id = spec.id?.trim() || ctx.id("decal");
    const pos = tuple3Mm(spec.position, "rendering.addSurfaceDecal position");
    const widthMm = measureIn(spec.width, "mm");
    const heightMm = measureIn(spec.height, "mm");
    if (!Number.isFinite(widthMm) || !Number.isFinite(heightMm) || widthMm <= 0 || heightMm <= 0) {
      throw new ScriptRunError("rendering.addSurfaceDecal: width and height must be positive.");
    }
    const nx = spec.normal[0];
    const ny = spec.normal[1];
    const nz = spec.normal[2];
    const nLen = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(nLen) || nLen < 1e-6) {
      throw new ScriptRunError("rendering.addSurfaceDecal: normal must be a non-zero vector.");
    }
    const decal: SurfaceDecal = {
      id,
      ...(spec.label !== undefined && spec.label.trim() !== "" ? { label: spec.label.trim() } : {}),
      imageUri: spec.imageUri.trim(),
      positionMm: { x: pos.x, y: pos.y, z: pos.z },
      normal: { x: nx / nLen, y: ny / nLen, z: nz / nLen },
      widthMm,
      heightMm,
      ...(spec.rotationDeg !== undefined ? { rotationDeg: spec.rotationDeg } : {}),
      ...(spec.opacity !== undefined ? { opacity: spec.opacity } : {}),
      ...(spec.roughness !== undefined ? { roughness: spec.roughness } : {}),
      ...(spec.kind !== undefined ? { kind: spec.kind } : {}),
    };
    const existing = onWorking(ctx, "rendering.addSurfaceDecal", (m) => siteOf(m).visualContext?.decals ?? []);
    const merged = [...existing.filter((d) => d.id !== id), decal];
    ctx.edit({
      type: "set_site_visual_context",
      decals: merged.map((d) => ({ ...d, positionMm: { ...d.positionMm }, normal: { ...d.normal } })),
    });
    return decal;
  }

  function removeSurfaceDecal(decalId: string): boolean {
    const target = decalId.trim();
    if (!target) throw new ScriptRunError("rendering.removeSurfaceDecal: decalId must be non-empty.");
    const existing = onWorking(ctx, "rendering.removeSurfaceDecal", (m) => siteOf(m).visualContext?.decals ?? []);
    const next = existing.filter((d) => d.id !== target);
    if (next.length === existing.length) return false;
    ctx.edit({
      type: "set_site_visual_context",
      decals: next.length > 0 ? next.map((d) => ({ ...d, positionMm: { ...d.positionMm }, normal: { ...d.normal } })) : null,
    });
    return true;
  }

  function setMaterialPlanarReflection(
    elementIds: string | readonly string[],
    spec: MaterialPlanarReflectionInput | null,
  ): void {
    const ids = normalizeElementIds(elementIds, "rendering.setMaterialPlanarReflection");
    if (spec === null) {
      editElementValues(ctx, ids, {
          [MATERIAL_PLANAR_REFLECTION_KEY]: null,
          [MATERIAL_PLANAR_REFLECTION_OPACITY_KEY]: null,
        });
      return;
    }
    const values: Record<string, boolean | number> = {
      [MATERIAL_PLANAR_REFLECTION_KEY]: Boolean(spec.enabled),
    };
    if (spec.opacity !== undefined) {
      if (!Number.isFinite(spec.opacity) || spec.opacity < 0 || spec.opacity > 1) {
        throw new ScriptRunError("rendering.setMaterialPlanarReflection: opacity must be in [0, 1].");
      }
      values[MATERIAL_PLANAR_REFLECTION_OPACITY_KEY] = spec.opacity;
    }
    editElementValues(ctx, ids, values);
  }

  return {
    materials,
    material,
    layerSets,
    defineMaterial,
    defineLayerSet,
    libraryEntry,
    removeMaterial,
    removeLayerSet,
    setMaterial,
    setLayerSet,
    setFaceMaterials,
    attachVisualAsset,
    realisticView,
    walkthroughPreset,
    exportGlbSummary,
    visualAssets,
    visualAsset,
    attachLibraryAsset,
    solarPosition,
    setSiteContext,
    setViewAtmosphere,
    stillSpec,
    cameraPath,
    renderStill,
    renderFlythrough,
    saveFlythrough,
    flythroughs,
    setMaterialUv,
    importSiteBuildingsGeoJson,
    importSiteDemGrid,
    setSiteImageryGeoBounds,
    addSurfaceDecal,
    removeSurfaceDecal,
    setMaterialPlanarReflection,
  };
}

export interface RenderingNamespace {
  (ctx: ScriptContext): RenderingKit;
  materials(ctx: ScriptContext, filter?: MaterialFilter): readonly RenderingMaterialInfo[];
  material(ctx: ScriptContext, id: string): RenderingMaterialInfo | null;
  layerSets(ctx: ScriptContext, filter?: LayerSetFilter): readonly RenderingLayerSetInfo[];
  defineMaterial(ctx: ScriptContext, spec: ProjectMaterialSpec): string;
  defineLayerSet(ctx: ScriptContext, spec: ProjectLayerSetSpec): string;
  libraryEntry(ctx: ScriptContext, id: string, opts?: LibraryEntryOptions): Readonly<Record<string, unknown>>;
  removeMaterial(ctx: ScriptContext, id: string): void;
  removeLayerSet(ctx: ScriptContext, id: string): void;
  setMaterial(ctx: ScriptContext, elementIds: string | readonly string[], materialId: string): void;
  setLayerSet(ctx: ScriptContext, elementIds: string | readonly string[], layerSetId: string | null): void;
  setFaceMaterials(ctx: ScriptContext, elementIds: string | readonly string[], faces: FaceMaterialsSpec): void;
  attachVisualAsset(ctx: ScriptContext, partTypeId: string, asset: VisualAssetSpec): void;
  realisticView(ctx: ScriptContext, spec: RealisticViewSpec): string;
  walkthroughPreset(ctx: ScriptContext, spec: WalkthroughPresetSpec): string;
  exportGlbSummary(ctx: ScriptContext, opts: ExportGlbSummaryOptions & { readonly includeBase64: false }): GlbExportSummaryWithoutBase64;
  exportGlbSummary(ctx: ScriptContext, opts?: ExportGlbSummaryOptions & { readonly includeBase64?: true }): GlbExportSummary;
  exportGlbSummary(ctx: ScriptContext, opts?: ExportGlbSummaryOptions): GlbExportSummaryResult;
  visualAssets(ctx: ScriptContext, filter?: VisualAssetFilter): readonly RenderingVisualAssetSummary[];
  visualAsset(ctx: ScriptContext, id: string): RenderingVisualAssetDetail | null;
  attachLibraryAsset(ctx: ScriptContext, partTypeId: string, assetId: string, opts?: AttachLibraryAssetOptions): void;
  solarPosition(ctx: ScriptContext, spec: SolarPositionSpec): SolarPosition;
  setSiteContext(ctx: ScriptContext, spec: SiteContextSpec): SiteVisualContext;
  setViewAtmosphere(ctx: ScriptContext, viewId: string, atmosphere: ViewAtmosphere | null): void;
  stillSpec(ctx: ScriptContext, spec?: StillSpecInput): StillRenderSpec;
  cameraPath(ctx: ScriptContext, spec: CameraPathSpecInput): CameraPath;
  renderStill(ctx: ScriptContext, spec?: RenderStillSpec): RenderJobInfo;
  renderFlythrough(ctx: ScriptContext, spec: RenderFlythroughSpec): RenderJobInfo;
  saveFlythrough(ctx: ScriptContext, spec: FlythroughSpecInput): string;
  flythroughs(ctx: ScriptContext): readonly SavedFlythroughInfo[];
  setMaterialUv(ctx: ScriptContext, elementIds: string | readonly string[], uv: MaterialUvInput | null): void;
  importSiteBuildingsGeoJson(ctx: ScriptContext, geojson: unknown, opts?: ImportSiteBuildingsGeoJsonOptions): { readonly count: number; readonly ids: readonly string[] };
  importSiteDemGrid(ctx: ScriptContext, demGrid: DemElevationGrid, opts?: ImportSiteDemGridOptions): { readonly surfaceId: string; readonly pointCount: number };
  setSiteImageryGeoBounds(ctx: ScriptContext, spec: SiteImageryGeoBoundsSpec): SiteImageryDrape;
  addSurfaceDecal(ctx: ScriptContext, spec: SurfaceDecalInput): SurfaceDecal;
  removeSurfaceDecal(ctx: ScriptContext, decalId: string): boolean;
  setMaterialPlanarReflection(ctx: ScriptContext, elementIds: string | readonly string[], spec: MaterialPlanarReflectionInput | null): void;
}

/**
 * Script-first photorealistic rendering kit.
 *
 * Works both as a standard kit namespace (`rendering.materials(ctx)`,
 * `rendering.setLayerSet(ctx, ...)`, `rendering.setFaceMaterials(ctx, ...)`, `rendering.realisticView(ctx, ...)`)
 * and as a bound factory (`rendering(ctx).materials()`).
 */
export const rendering: RenderingNamespace = Object.assign((ctx: ScriptContext) => {
  if (!mayBeScriptContext(ctx)) throw new ScriptRunError("rendering(ctx): the first argument must be the script context (ctx) your script's run was given. Pass ctx first: rendering(ctx).");
  return createRenderingKit(ctx);
}, {
  materials(ctx: ScriptContext, filter?: MaterialFilter): readonly RenderingMaterialInfo[] {
    return createRenderingKit(ctx).materials(filter);
  },
  material(ctx: ScriptContext, id: string): RenderingMaterialInfo | null {
    return createRenderingKit(ctx).material(id);
  },
  layerSets(ctx: ScriptContext, filter?: LayerSetFilter): readonly RenderingLayerSetInfo[] {
    return createRenderingKit(ctx).layerSets(filter);
  },
  defineMaterial(ctx: ScriptContext, spec: ProjectMaterialSpec): string {
    return createRenderingKit(ctx).defineMaterial(spec);
  },
  defineLayerSet(ctx: ScriptContext, spec: ProjectLayerSetSpec): string {
    return createRenderingKit(ctx).defineLayerSet(spec);
  },
  libraryEntry(ctx: ScriptContext, id: string, opts?: LibraryEntryOptions): Readonly<Record<string, unknown>> {
    return createRenderingKit(ctx).libraryEntry(id, opts);
  },
  removeMaterial(ctx: ScriptContext, id: string): void {
    createRenderingKit(ctx).removeMaterial(id);
  },
  removeLayerSet(ctx: ScriptContext, id: string): void {
    createRenderingKit(ctx).removeLayerSet(id);
  },
  setMaterial(ctx: ScriptContext, elementIds: string | readonly string[], materialId: string): void {
    createRenderingKit(ctx).setMaterial(elementIds, materialId);
  },
  setLayerSet(ctx: ScriptContext, elementIds: string | readonly string[], layerSetId: string | null): void {
    createRenderingKit(ctx).setLayerSet(elementIds, layerSetId);
  },
  setFaceMaterials(ctx: ScriptContext, elementIds: string | readonly string[], faces: FaceMaterialsSpec): void {
    createRenderingKit(ctx).setFaceMaterials(elementIds, faces);
  },
  attachVisualAsset(ctx: ScriptContext, partTypeId: string, asset: VisualAssetSpec): void {
    createRenderingKit(ctx).attachVisualAsset(partTypeId, asset);
  },
  realisticView(ctx: ScriptContext, spec: RealisticViewSpec): string {
    return createRenderingKit(ctx).realisticView(spec);
  },
  walkthroughPreset(ctx: ScriptContext, spec: WalkthroughPresetSpec): string {
    return createRenderingKit(ctx).walkthroughPreset(spec);
  },
  exportGlbSummary(ctx: ScriptContext, opts?: ExportGlbSummaryOptions): GlbExportSummaryResult {
    return createRenderingKit(ctx).exportGlbSummary(opts);
  },
  visualAssets(ctx: ScriptContext, filter?: VisualAssetFilter): readonly RenderingVisualAssetSummary[] {
    return createRenderingKit(ctx).visualAssets(filter);
  },
  visualAsset(ctx: ScriptContext, id: string): RenderingVisualAssetDetail | null {
    return createRenderingKit(ctx).visualAsset(id);
  },
  attachLibraryAsset(ctx: ScriptContext, partTypeId: string, assetId: string, opts?: AttachLibraryAssetOptions): void {
    createRenderingKit(ctx).attachLibraryAsset(partTypeId, assetId, opts);
  },
  solarPosition(ctx: ScriptContext, spec: SolarPositionSpec): SolarPosition {
    return createRenderingKit(ctx).solarPosition(spec);
  },
  setSiteContext(ctx: ScriptContext, spec: SiteContextSpec): SiteVisualContext {
    return createRenderingKit(ctx).setSiteContext(spec);
  },
  setViewAtmosphere(ctx: ScriptContext, viewId: string, atmosphere: ViewAtmosphere | null): void {
    createRenderingKit(ctx).setViewAtmosphere(viewId, atmosphere);
  },
  stillSpec(ctx: ScriptContext, spec?: StillSpecInput): StillRenderSpec {
    return createRenderingKit(ctx).stillSpec(spec);
  },
  cameraPath(ctx: ScriptContext, spec: CameraPathSpecInput): CameraPath {
    return createRenderingKit(ctx).cameraPath(spec);
  },
  renderStill(ctx: ScriptContext, spec?: RenderStillSpec): RenderJobInfo {
    return createRenderingKit(ctx).renderStill(spec);
  },
  renderFlythrough(ctx: ScriptContext, spec: RenderFlythroughSpec): RenderJobInfo {
    return createRenderingKit(ctx).renderFlythrough(spec);
  },
  saveFlythrough(ctx: ScriptContext, spec: FlythroughSpecInput): string {
    return createRenderingKit(ctx).saveFlythrough(spec);
  },
  flythroughs(ctx: ScriptContext): readonly SavedFlythroughInfo[] {
    return createRenderingKit(ctx).flythroughs();
  },
  setMaterialUv(ctx: ScriptContext, elementIds: string | readonly string[], uv: MaterialUvInput | null): void {
    createRenderingKit(ctx).setMaterialUv(elementIds, uv);
  },
  importSiteBuildingsGeoJson(
    ctx: ScriptContext,
    geojson: unknown,
    opts?: ImportSiteBuildingsGeoJsonOptions,
  ): { readonly count: number; readonly ids: readonly string[] } {
    return createRenderingKit(ctx).importSiteBuildingsGeoJson(geojson, opts);
  },
  importSiteDemGrid(
    ctx: ScriptContext,
    demGrid: DemElevationGrid,
    opts?: ImportSiteDemGridOptions,
  ): { readonly surfaceId: string; readonly pointCount: number } {
    return createRenderingKit(ctx).importSiteDemGrid(demGrid, opts);
  },
  setSiteImageryGeoBounds(ctx: ScriptContext, spec: SiteImageryGeoBoundsSpec): SiteImageryDrape {
    return createRenderingKit(ctx).setSiteImageryGeoBounds(spec);
  },
  addSurfaceDecal(ctx: ScriptContext, spec: SurfaceDecalInput): SurfaceDecal {
    return createRenderingKit(ctx).addSurfaceDecal(spec);
  },
  removeSurfaceDecal(ctx: ScriptContext, decalId: string): boolean {
    return createRenderingKit(ctx).removeSurfaceDecal(decalId);
  },
  setMaterialPlanarReflection(
    ctx: ScriptContext,
    elementIds: string | readonly string[],
    spec: MaterialPlanarReflectionInput | null,
  ): void {
    createRenderingKit(ctx).setMaterialPlanarReflection(elementIds, spec);
  },
}) as RenderingNamespace;
