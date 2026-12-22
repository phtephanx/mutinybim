/**
 * The 3D model view: linked IFC references drawn by That Open Fragments,
 * authored MEP drawn as kernel-generated three.js solids on top, one camera
 * rig for 3D orbit and a top-down plan cut, a section box, level isolation,
 * discipline visibility and picking.
 */
import * as THREE from "three";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import type { HighlightLook } from "./adaptive-ink";
import CameraControls from "camera-controls";
import { FragmentsModels, type FragmentsModel } from "@thatopen/fragments";
import { asElementId, cameraPoseHeightMm, type BimElement, DEFAULT_SITE, elementEntries, isIdentityMaterialUvTransform, MATERIAL_ID_KEY, recordsOfKinds, partBaseMm, partClearances, partFloorMm, partSweep, placeClearance, resolveElementMaterialUvTransform, resolveElementPlanarReflection, siteOf, type Aabb3, type CameraPath, type CropBox3d, type CropFace, type Flythrough, type DisplayContext, type ElementId, type ModelState, type ParamValue, type PartInstance, type PartTypeElement, type PlacedClearance, type Point3, type RouteJoin, type SampledCameraPose, type StillRenderSpec, type View3dCamera, type ViewAtmosphere, findLevelByName, normalizeLevelName, samePoint } from "@permitzip/bim-kernel";
import { atmosphereStateFromView, viewAtmosphereFromState } from "./view-atmosphere-sync";
import { announceCalls, IdlePace } from "./idle-pace";
import { captureViewerStill, type StillCaptureProgress, type StillCaptureResult } from "./still-capture";
import { recordCameraFlythrough, type FlythroughFrame, type FlythroughHost, type FlythroughProgress, type FlythroughResult } from "./camera-path";
import { recordFlythroughStoryboard, type FlythroughStoryboardResult } from "./flythrough-storyboard";
import { PlanarReflectionController } from "./planar-reflections";
import { SurfaceDecalRenderer } from "./surface-decals";
import {
  DEFAULT_ATMOSPHERE_STATE,
  kelvinToHex,
  synthesizeSolarSceneConfig,
  type AtmosphereState,
  type SiteContextVisibility,
} from "./atmosphere-controller";
import { SiteContextRenderer } from "./site-context";
import {
  applyInteriorEnclosureLighting,
  detectCameraInteriorEnclosure,
  type CameraEnclosureState,
} from "./enclosed-interior";
import { liveDisplayOf, liveViewRangeExcludes, type CategoryView } from "./live-display";
import { livePlanSymbols, symbolPositions, type LivePlanText } from "./live-plan-graphics";
import { buildVectorUnderlayBatches, mountVectorUnderlays } from "./vector-underlays";
import { buildScalarHeatmapGroup, type ScalarHeatmapOverlay } from "./scalar-heatmap";
import { SceneLightingController, SCENE_LIGHTING_PRESETS, type SceneLightEmitter, type SceneLightingPreset } from "./scene-lighting";
import { buildPbrMaterial } from "./pbr-textures";
import { bandedHorizontalResolver, GameWalkController, type BandedHorizontalOptions } from "./game-walk";
import { renderBackendFactory, type RenderBackend, type RenderBackendProgress } from "./render-backend";
import type { RenderStyleDef } from "./render-style-point";
import type { VisualAssetDecoderConfig, VisualAssetManager } from "./visual-assets";
import type { PhysicalSkyController, SunCsmController } from "./realistic-pipeline";
import { updateDeviceGpuProfile, type DeviceResourceBudgets } from "./device-profile";
import { PlanFootprintGrid } from "./plan-near-miss";
import { kernelToScene, MM, sceneToKernel, type Mat4Rows, type Vec3Tuple } from "./coords";
import { placeReference } from "./reference-placement";
import { robustCore } from "./framing";
import { solidsTopMm } from "./live-view";
import { DEFAULT_ELEVATIONS, elementSolids, modelSolids, routeJoinSolids, type ElevationRules, type RenderGroup, type Solid } from "./native-geometry";
import { DrawMeshes } from "./draw-meshes";
import { batchMeshSolids, batchOwnerAt, type MeshBatch } from "./mesh-batches";
import { applyCeilingGridUVs, applyMaterialUvTransform, buildStudioEnvironment, cleanEdgesGeometry, disposeEnvironmentTexture, ensureBoxUVs, inflateAlongNormals } from "./procedural-textures";
import { isProjectAssetRef, materialFingerprint, materialIn, parseHexColor } from "@permitzip/bim-kernel";
import { readAuthoringTool, readReferenceItem, type ReferenceItemProperties } from "./item-properties";
import { nearestTurn, type Orientation, type PlanRectMm } from "./orientation";
import { screenBoxes, type ScreenRect } from "./box-select";
import {
  ARROW_PX,
  buildArrows,
  buildDepthAwareAxisLines,
  chooseOrbitPivot,
  gizmoHandleAt,
  gizmoScreen,
  metresPerPixel,
  planUpVector,
  pointOnScreen,
  updateDepthAwareAxisLines,
  type GizmoHandle,
  type GizmoScreen,
} from "./origin-gizmo";
import { ViewerPalette, type ViewerColors } from "./viewer-colors";
import { matchCamera, orthoZoomFor, type Projection, type ViewCamera } from "./projection";
import { makeCameraControls, pinOrbitPoint, zoomFloorFor, type PointZoomControls, type ZoomAnchorQuery } from "./navigation";
import { cameraRouteGuide } from "./camera-route-guide";
import { releaseWalkOnBlur, WALK_SPEED_SCALE_MAX, WALK_SPEED_SCALE_MIN, WALK_SPEED_WHEEL_LOG_STEP, WalkMotion } from "./walk";
import { walkKeyOf } from "./walk-keys";
import { NORMAL_REFERENCE_TONE, baseMaterials, overlayMaterial, referenceMayWinPick, sameReferenceTone, setReferencePlanFaces, toneMaterial, type ReferenceTone } from "./reference-tone";
import { NO_REPLACED, replacedGlobalIds, replacedItems, sameReplaced, type ReplacedBySource } from "./reference-replaced";
import { NO_INSETS, planFit, type FrameInsets } from "./plan-fit";
import { CropBoxOutline, cropBoxScenePlanes, faceDragOffsetMm, gripsOnScreen, keptByPlanes, type GripOnScreen } from "./crop-box";
import { CropCaps } from "./crop-caps";
import { facingRay, SurfacePicker, toSurfaceHit, type SceneSurfaceHit, type SurfaceHit, type SurfaceQuery } from "./surface-pick";
import { solidRotation } from "./solid-pose";
import { nativeHiddenByLinked } from "./hover-occlusion";
import { uniquePlanPicks } from "./overlap-picks";

export type ViewMode = "3d" | "plan";

/**
 * Exclusive owner of 3D camera navigation (keyboard walk, floor-walk,
 * route-follow, waypoint flyover, or a host-provided mode). Claiming a new
 * mode calls `stop()` on the previous owner so two navigation modes never
 * compete for camera controls, Escape, or projection.
 */
export interface CameraModeClaim {
  readonly id: string;
  readonly stop: () => void;
}

/** A frame longer than this (seconds) counts as one this long for a walk step. */
const WALK_MAX_FRAME_SECONDS = 0.1;
/** A walk moves on the ground plane: the world's up. */
const WALK_UP = new THREE.Vector3(0, 1, 0);

/** A material Fragments makes reaches a mesh within a few frames of being made. */
const REFERENCE_MATERIAL_WATCH_FRAMES = 30;

interface LoadedEntry {
  readonly model: FragmentsModel;
  readonly info: LoadedReference;
  readonly hiddenIds: number[];
  /** Items of the IFC categories the open view hides. */
  toneHiddenIds: number[];
  readonly categoryIds: Map<string, number[]>;
  /** Undoes the importer's recentring (the file's own base point), so a new placement can be applied without reloading. */
  readonly toIfc: THREE.Matrix4;
  /** True when tone paint/category hides were deferred while the reference was hidden. */
  dirtyTone?: boolean;
  /** Items the open model has its own converted element for, and their parts (`reference-replaced.ts`), sorted. */
  replacedIds?: number[];
  /** Every version of this link (absent: the host didn't say), so a converted element hides only in the link it came from. */
  readonly versionIds?: readonly string[];
  /** The program that wrote the file, read once on first ask (`readAuthoringTool`). */
  authoringTool?: Promise<string | null>;
}
export type ReferenceDiscipline = "architecture" | "mep";

export interface ReferenceSpec {
  readonly id: string;
  readonly label: string;
  readonly discipline: ReferenceDiscipline;
  readonly bytes: ArrayBuffer;
  /** Link -> host placement as recorded by the exporter (IFC axes, metres, row-major). */
  readonly ifcPlacement?: Mat4Rows;
  /** Every version of this link; a converted element remembers the version it came from (`reference-replaced.ts`). */
  readonly versionIds?: readonly string[];
}

export interface LoadedReference {
  readonly id: string;
  readonly label: string;
  readonly discipline: ReferenceDiscipline;
  readonly loadMs: number;
  readonly levels: readonly { readonly name: string; readonly localIds: readonly number[] }[];
}

export type Pick =
  | { readonly source: "native"; readonly elementId: ElementId; readonly point: THREE.Vector3 }
  | { readonly source: "reference"; readonly referenceId: string; readonly localId: number; readonly point: THREE.Vector3 }
  | { readonly source: "marker"; readonly referenceId: string; readonly markerId: string; readonly point: THREE.Vector3 };
type NativeHit = Extract<Pick, { source: "native" }> & { readonly distance: number };

/**
 * A symbol for an element a reference's IFC left out (a receptacle has no 3D
 * body), drawn at the location Revit records. Same screen size at any zoom.
 */
export interface MarkerSpec {
  readonly id: string;
  /** Scene metres (already through the reference's placement). */
  readonly position: Vec3Tuple;
  /** Storey name, for level isolation; null shows on every level. */
  readonly level: string | null;
}

export interface ViewerStats {
  readonly fps: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly geometries: number;
  readonly textures: number;
}

export interface ViewerOptions {
  /** URL of the Fragments worker (bundled with the app; never fetched from a CDN). */
  readonly workerUrl: string;
  /** Trusted decoder base URLs for compressed GLB assets, including site scatter. */
  readonly visualAssetDecoderConfig?: VisualAssetDecoderConfig;
  readonly elevations?: ElevationRules;
  /** Called after every rendered frame where stats changed meaningfully. */
  readonly onStats?: (stats: ViewerStats) => void;
  /** On-screen colors from the host's theme; missing slots use neutral defaults. */
  readonly colors?: Partial<ViewerColors>;
}

const GROUP_STYLE: Record<RenderGroup, { color: number; roughness: number; metalness: number; opacity?: number }> = {
  duct: { color: 0x2f7fd8, roughness: 0.45, metalness: 0.35 },
  duct_fitting: { color: 0x2569b8, roughness: 0.45, metalness: 0.35 },
  terminal: { color: 0xe9eef5, roughness: 0.6, metalness: 0.1 },
  equipment: { color: 0xb8c2cc, roughness: 0.24, metalness: 0.82 },
  pipe: { color: 0x2ea86b, roughness: 0.4, metalness: 0.3 },
  electrical: { color: 0xd9a21b, roughness: 0.5, metalness: 0.2 },
  sprinkler: { color: 0xd8463b, roughness: 0.45, metalness: 0.3 },
  wall: { color: 0xdedbd5, roughness: 0.9, metalness: 0 },
  slab: { color: 0xc9c6c0, roughness: 0.95, metalness: 0 },
  structure: { color: 0x9aa3ab, roughness: 0.8, metalness: 0.1 },
  riser: { color: 0x7a5bd8, roughness: 0.45, metalness: 0.3 },
  furnishing: { color: 0xb59a7a, roughness: 0.85, metalness: 0 },
  insulation: { color: 0xe8d9a8, roughness: 0.95, metalness: 0, opacity: 0.35 },
  mounting_plane: { color: 0x8fb3d9, roughness: 0.9, metalness: 0, opacity: 0.25 },
  filler: { color: 0x3c3a37, roughness: 0.42, metalness: 0.32 },
  glazing: { color: 0x7ba9c4, roughness: 0.06, metalness: 0.28, opacity: 0.36 },
};

/** Plan symbols sit this far under the cut, so the cut never clips them. */
const PLAN_SYMBOL_BELOW_CUT_MM = 50;
/** Drawn after the model, so a swing over a floor reads like the printed plan. */
const PLAN_SYMBOL_RENDER_ORDER = 10;
/** A plan with no saved view draws its symbols as a 1:100 plan would. */
const DEFAULT_PLAN_SYMBOL_SCALE = 100;

const PICK_TOLERANCE_PX: readonly (readonly [number, number])[] = [[0, 0], [-4, 0], [4, 0], [0, -4], [0, 4], [-8, 0], [8, 0], [0, -8], [0, 8]];
/** In plan, a footprint this close to the pointer still picks when every ray missed (the rays' own reach). */
const PICK_NEAR_MISS_PX = 8;
/** Above this many solids, authored elements are instanced (no outlines) to keep frame time flat. */
const INSTANCE_THRESHOLD = 4000;
/** Marker size as a fraction of the view's height (sizeAttenuation off). */
const MARKER_SCREEN_SIZE = 0.028;
const MARKER_PICK_SLACK_M = 0.5;

/** A device symbol: a filled circle with two short bars (the plan mark for a receptacle or box). */
function markerTexture(fill: string, outline: string): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't draw the fixture symbols (no 2D canvas).");
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = outline;
  ctx.stroke();
  ctx.lineWidth = 5;
  for (const x of [size * 0.4, size * 0.6]) {
    ctx.beginPath();
    ctx.moveTo(x, size * 0.3);
    ctx.lineTo(x, size * 0.7);
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Canvas pixels per text cap height: enough for a crisp tag at plan zoom. */
const PLAN_TEXT_PX = 48;

/** One line of plan text (a home-run tag, a mark) as a sprite texture, in `color`. */
/** A highlight over an object of this shape (see `HighlightLook`). Takes over `geometry`. */
function outlineOf(geometry: THREE.BufferGeometry, look: HighlightLook): THREE.Object3D {
  const mark = new THREE.Mesh(geometry, look.passes[0]);
  mark.renderOrder = look.orderOf(0);
  look.passes.slice(1).forEach((material, i) => {
    const pass = new THREE.Mesh(geometry, material);
    pass.renderOrder = look.orderOf(i + 1);
    mark.add(pass);
  });
  const hard = cleanEdgesGeometry(geometry, 30);
  if (hard.getAttribute("position").count > 0) {
    const edges = new LineSegments2(new LineSegmentsGeometry(), look.edges);
    edges.geometry.setPositions(hard.getAttribute("position").array as Float32Array);
    edges.renderOrder = look.orderOf(1);
    mark.add(edges);
  }
  hard.dispose();
  // A pick goes to the object, never to its highlight.
  mark.traverse((o) => { o.raycast = () => undefined; });
  return mark;
}

function planTextTexture(text: string, color: string): { texture: THREE.CanvasTexture; aspect: number } {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't draw the plan's tags (no 2D canvas).");
  const font = `${PLAN_TEXT_PX}px sans-serif`;
  ctx.font = font;
  const width = Math.max(1, Math.ceil(ctx.measureText(text).width));
  canvas.width = width;
  canvas.height = Math.ceil(PLAN_TEXT_PX * 1.3);
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.fillText(text, 0, canvas.height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { texture, aspect: canvas.width / canvas.height };
}

interface NativeEntry {
  readonly object: THREE.Object3D;
  readonly solids: readonly Solid[];
  readonly elementId: ElementId;
  /** One mesh for many elements (walls per level): `elementId` is only its first; picks read the triangle's owner. */
  readonly batch?: { readonly owners: MeshBatch["owners"]; readonly triangleOwner: MeshBatch["triangleOwner"] };
}

interface NativeInstanceSlot {
  readonly object: THREE.InstancedMesh;
  readonly index: number;
}

/** A drawing view's visual style, as the live model shows it. */
export type ViewerVisualStyle = "wireframe" | "hidden_line" | "shaded" | "shaded_edges" | "realistic";

/** A plan camera as the viewer holds it: the point it looks at (scene metres), the view's half-height and its zoom. */
export interface PlanCameraState {
  readonly targetX: number;
  readonly targetZ: number;
  readonly halfHeight: number;
  readonly zoom: number;
}

/** Render groups drawn see-through over the model: a solid element under the pointer wins the pick over them. */
export const SEE_THROUGH_PICK_GROUPS: ReadonlySet<string> = new Set(["mounting_plane"]);

/**
 * The pick under a pointer with a few pixels of tolerance: the first solid hit
 * over the tolerance offsets, else a solid near miss (plan), else the first
 * see-through hit (a mounting plane over the work is picked only when nothing
 * solid is under the pointer).
 */
export function pickPreferringSolid<P>(
  offsets: readonly (readonly [number, number])[],
  exact: (dx: number, dy: number) => { readonly solid: P | null; readonly seeThrough: P | null } | null,
  nearSolid: () => P | null,
): P | null {
  let seeThrough: P | null = null;
  for (const [dx, dy] of offsets) {
    const hit = exact(dx, dy);
    if (hit?.solid) return hit.solid;
    seeThrough ??= hit?.seeThrough ?? null;
  }
  return nearSolid() ?? seeThrough;
}

/** From one ray's hits, nearest first: the nearest solid one, and the nearest see-through one before it. */
export function choosePickHits<P>(hits: readonly { readonly pick: P; readonly seeThrough: boolean }[]): { readonly solid: P | null; readonly seeThrough: P | null } {
  return { solid: hits.find((h) => !h.seeThrough)?.pick ?? null, seeThrough: hits.find((h) => h.seeThrough)?.pick ?? null };
}

/**
 * Probe the active WebGL GPU renderer, software-fallback status, and max texture size
 * so both the 3D viewer and 2D sheet rasterizer automatically adapt to the host machine.
 */
function probeWebGLGpu(renderer: THREE.WebGLRenderer): {
  readonly renderer: string | null;
  readonly isSoftwareGpu: boolean;
  readonly maxTextureSize: number | null;
} {
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const unmasked = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? "") : "";
    const basic = String(gl.getParameter(gl.RENDERER) ?? "");
    const combined = `${unmasked} ${basic}`.trim();
    const maxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
    return {
      renderer: combined || null,
      isSoftwareGpu: /swiftshader|llvmpipe|software|basic render driver|mesa offscreen/i.test(combined),
      maxTextureSize: Number.isFinite(maxTex) && maxTex > 0 ? maxTex : null,
    };
  } catch {
    return { renderer: null, isSoftwareGpu: false, maxTextureSize: null };
  }
}

/**
 * Serializes `FragmentsModels` worker teardown across viewer instances so
 * branch switches and reloads never overlap two ~400-600 MB worker heaps.
 */
let pendingFragmentsDispose: Promise<void> = Promise.resolve();

const NO_HOSTED: readonly object[] = [];

/** The doors and windows in each wall of `view`, by the wall's id. */
function hostedOpenings(view: ModelState): Map<string, object[]> {
  const out = new Map<string, object[]>();
  for (const [, el] of elementEntries(view.elements)) {
    if (el.kind !== "opening" || ("deleted" in el && el.deleted)) continue;
    const list = out.get(el.hostId);
    if (list) list.push(el);
    else out.set(el.hostId, [el]);
  }
  return out;
}

export class ModelViewer3D {
  readonly scene = new THREE.Scene();
  readonly renderer: THREE.WebGLRenderer;
  private readonly perspective: THREE.PerspectiveCamera;
  private readonly ortho: THREE.OrthographicCamera;
  /** The 3D view's parallel camera (plan keeps its own straight-down one). */
  private readonly orthoView: THREE.OrthographicCamera;
  private sunLight: THREE.DirectionalLight | null = null;
  private lightingController: SceneLightingController | null = null;
  private readonly lightEmitterRoot = new THREE.Group();
  private readonly lightFocusScratch = new THREE.Vector3();
  private shadowsEnabled = true;
  private renderQuality: "draft" | "standard" | "high" = "standard";
  private readonly deviceBudgets: DeviceResourceBudgets;
  private studioEnv: THREE.Texture | null = null;
  /** Lazily loaded physical sky + post-process / progressive studio render backends (`realistic` style). */
  private realisticStyle: RenderStyleDef | null = null;
  private customRenderBackendId: string | null = null;
  private progressiveStudioOn = false;
  private activeBackend: RenderBackend | null = null;
  private activeBackendId: string | null = null;
  private physicalSky: PhysicalSkyController | null = null;
  private sunCsm: SunCsmController | null = null;
  private readonly csmSunDirScratch = new THREE.Vector3();
  private realisticModulePromise: Promise<typeof import("./realistic-pipeline")> | null = null;
  private pathTracerModulePromise: Promise<typeof import("./pathtracer-backend")> | null = null;
  private visualAssetManager: VisualAssetManager | null = null;
  private visualAssetModulePromise: Promise<typeof import("./visual-assets")> | null = null;
  private readonly visualAssetRoot = new THREE.Group();
  private readonly visualFallbackMeshes = new Map<ElementId, THREE.Object3D[]>();
  private readonly siteContextRenderer = new SiteContextRenderer({
    onNeedsRender: () => {
      this.patchSceneMaterialsForCsm();
      this.activeBackend?.resetAccumulation();
      this.renderDirty = true;
    },
  });
  private readonly surfaceDecalRenderer = new SurfaceDecalRenderer({
    onNeedsRender: () => {
      this.activeBackend?.resetAccumulation();
      this.renderDirty = true;
    },
  });
  private readonly planarReflectionController = new PlanarReflectionController();
  private atmosphere: AtmosphereState = { ...DEFAULT_ATMOSPHERE_STATE };
  private lastCameraEnclosure: CameraEnclosureState = { enclosed: false, windowless: false, spaceId: null, spaceName: null };
  private lastEnclosureCheckPos: [number, number, number] = [Number.NaN, Number.NaN, Number.NaN];
  private readonly atmosphereListeners = new Set<(state: AtmosphereState) => void>();
  private readonly lastRenderedCamPos = new THREE.Vector3(Infinity, Infinity, Infinity);
  private readonly lastRenderedCamQuat = new THREE.Quaternion();
  private lastRenderedZoom = Number.NaN;
  private renderDirty = true;
  /** Something the picture shows may have changed since the last drawing (`announceCalls` below). */
  private redrawAsked = true;
  private readonly pace = new IdlePace(typeof window === "undefined" ? undefined : window);
  /** Grounded first-person walkthrough controller (gravity, stair-stepping, wall collision, pointer lock). */
  private gameWalk = new GameWalkController();
  private gameWalkOn = false;
  private pendingTeleport: { readonly eye: THREE.Vector3; readonly target: THREE.Vector3 } | null = null;
  private releaseGameWalkMode: (() => void) | null = null;
  private readonly gameWalkListeners = new Set<(active: boolean) => void>();
  private paused = false;
  private contextLost = false;
  private readonly onContextLostHandler: (e: Event) => void;
  private readonly onContextRestoredHandler: () => void;
  private readonly onVisibilityChangeHandler: () => void;
  private projection: Projection = "perspective";
  /** Where the 3D view was looking when plan took over (a projection switch in plan frames about it). */
  private readonly last3dTarget = new THREE.Vector3();
  private controls: PointZoomControls;
  /** Walking (`setWalk`): whether the mode holds, the keys held for it and the speed they have eased to. */
  private walkOn = false;
  private readonly walk = new WalkMotion();
  /** A key held when the window loses focus never comes up: nothing keeps walking. */
  private readonly stopWalkOnBlur = releaseWalkOnBlur(this.walk, window);
  private readonly walkListeners = new Set<(walking: boolean) => void>();
  private readonly walkSpeedListeners = new Set<(scale: number) => void>();
  private readonly walkStep = new THREE.Vector3();
  private readonly walkForward = new THREE.Vector3();
  private readonly walkRight = new THREE.Vector3();
  /** Exclusive owner of 3D camera navigation (walk mode, floor-walk, flyover, or host mode). */
  private activeCameraMode: CameraModeClaim | null = null;
  private readonly cameraModeListeners = new Set<(mode: string | null) => void>();
  private releaseWalkMode: (() => void) | null = null;
  /** A completed click or a wheel zoom chose the orbit point (the controls' target); false: it follows the middle of the model. */
  private orbitPointPinned = false;
  private zoomFloor = 1;
  /** The last linked-model hit along the wheel's pointer ray (Fragments casts rays asynchronously), and the ray of the last miss. */
  private linkedAnchor: THREE.Vector3 | null = null;
  private linkedMiss: THREE.Ray | null = null;
  private linkedCast: Promise<void> | null = null;
  private readonly anchorRaycaster = new THREE.Raycaster();
  private readonly fragments: FragmentsModels;
  private readonly elevations: ElevationRules;
  private readonly references = new Map<string, LoadedEntry>();
  /** Per linked model id, how the open view draws it (kept across reloads and versions). */
  private readonly referenceTones = new Map<string, ReferenceTone>();
  /** Linked models switched off in this tab only. */
  private readonly sessionHiddenReferences = new Set<string>();
  /** Linked elements the open model has converted, by the version they came from (`reference-replaced.ts`). */
  private replaced: ReplacedBySource = NO_REPLACED;
  /** Whether a converted element on a level the view leaves out has a body, by its record (those are not among the drawn solids). */
  private bodyOffLevel = new WeakMap<object, { readonly hosted: readonly object[]; readonly has: boolean }>();
  /** Hides for `replacedGlobalIds`, one after another, so a quick run of edits can't leave an older set applied. */
  private replacedQueue: Promise<void> = Promise.resolve();
  /** Frames left to look for meshes using materials Fragments just made (a tile streaming in), so toned models tone them too. */
  private referenceMaterialFrames = 0;
  private readonly nativeRoot = new THREE.Group();
  /** Placement / move preview: drawn over the model, never picked. */
  private readonly ghostRoot = new THREE.Group();
  private readonly positionPreviewRoot = new THREE.Group();
  private readonly nativePickRoots = [this.nativeRoot, this.positionPreviewRoot];
  /** Full travel bounds for the selected part, visible only in this viewer. */
  private readonly travelGhostRoot = new THREE.Group();
  private travelGhostMaterial: THREE.MeshBasicMaterial | null = null;
  private travelGhostSelection: { readonly partId: ElementId; readonly typeId: ElementId } | null = null;
  private positionPreview: { part: PartInstance; pose: { values: Record<string, ParamValue>; positionId?: string }; restore: Array<() => void> } | null = null;
  private readonly redlineBeforeRoot = new THREE.Group();
  private readonly redlineAfterRoot = new THREE.Group();
  /** Hover pre-highlight and group selection, over the model; never picked. */
  private readonly highlightRoot = new THREE.Group();
  private readonly xrayRoot = new THREE.Group();
  private xrayId: string | null = null;
  private groundShadowPlane: THREE.Mesh | null = null;
  private walkDropMarker: THREE.Group | null = null;
  /** While routing: the face the route would join (an open end, a tap location). Over the model; never picked. */
  private readonly joinRoot = new THREE.Group();
  private readonly groupRoot = new THREE.Group();
  /** A selected element drawn inside a batch, as its own body over the batch; never picked. */
  private readonly selectedRoot = new THREE.Group();
  /** The outline of the picked object in a linked model. */
  private readonly referencePickRoot = new THREE.Group();
  /** Elements drawn inside a batch (joined walls or sloped beams per level). */
  private batchedIds = new Set<string>();
  private selectedOverlayShown = false;
  /** Plan only: the plan symbols the printed drawing draws (a door's swing, a window's lines), over the cut; never picked. */
  private readonly planSymbolRoot = new THREE.Group();
  private readonly cadUnderlayRoot = new THREE.Group();
  /** Trade-agnostic 3D false-color scalar heatmap overlay (e.g. illuminance, coverage); never picked. */
  private readonly scalarHeatmapRoot = new THREE.Group();
  /** Plan text textures by colour and text, LRU-bounded and freed on dispose. */
  private readonly planTextTextures = new Map<string, { texture: THREE.CanvasTexture; aspect: number }>();
  private solidsById = new Map<string, Solid[]>();
  /** Plan footprints by grid cell, for the near-miss pick. A draw marks them stale; they catch up when idle, or at the next near miss. */
  private readonly planFootprints = new PlanFootprintGrid();
  private planFootprintsStale = true;
  private planFootprintsIdle: { readonly id: number; readonly idle: boolean } | null = null;
  private lastSolids: Solid[] = [];
  private highlightIds: ReadonlySet<string> | null = null;
  private groupIds: ReadonlySet<string> | null = null;
  private readonly focusSavedMaterials = new Map<THREE.Material, { readonly transparent: boolean; readonly opacity: number; readonly depthWrite: boolean }>();
  private readonly referenceRoot = new THREE.Group();
  private readonly markerRoot = new THREE.Group();
  private readonly palette: ViewerPalette;
  /** The origin marker's arrows, in the theme's axis colors. */
  private readonly origin: THREE.Group;
  /** Depth-aware 3D dashed axis lines (crisp in front of the building, softly dimmed behind it). */
  private readonly originAxes: THREE.Group;
  /** The project origin (base point), scene metres: the orbit point when none is chosen and nothing is loaded or drawn. */
  private readonly projectOrigin = new THREE.Vector3();
  private referencesBoxCache: Promise<THREE.Box3> | null = null;
  /** Degrees clockwise from plan north that points up in plan (the true north angle for a true-north plan). */
  private planUpDeg = 0;
  /** Per reference: its marker group and each marker's true position (plan view lowers them under the cut). */
  private readonly markers = new Map<string, { group: THREE.Group; items: { sprite: THREE.Sprite; spec: MarkerSpec }[] }>();
  private markerMaterials: { normal: THREE.SpriteMaterial; selected: THREE.SpriteMaterial } | null = null;
  private isolatedLevel: string | null = null;
  private authoredLevels: ReadonlySet<string> | null = null;
  private lastAuthored: { readonly accepted: ModelState; readonly view: ModelState } | null = null;
  private nativeEntries: NativeEntry[] = [];
  /** Native objects owned by each id, rebuilt with `nativeEntries` on every authored draw. */
  private readonly nativeEntriesByElement = new Map<ElementId, NativeEntry[]>();
  private readonly instanceLookup = new Map<THREE.InstancedMesh, ElementId[]>();
  /** Instance matrices for one id, so private previews never walk unrelated slots. */
  private readonly instanceSlotsByElement = new Map<ElementId, NativeInstanceSlot[]>();
  private readonly materials = new Map<string, { group: RenderGroup; tint?: number; material: THREE.MeshStandardMaterial }>();
  private readonly hiddenGroups = new Set<RenderGroup>();
  /** Phase, phase filter and group settings of what is open (null: everything shows). */
  private displayContext: DisplayContext | null = null;
  private categoryView: CategoryView | null = null;
  /** Elements the open view's groups or phase filter hide (not drawn, not picked, not box-selected). */
  private hiddenElements: ReadonlySet<string> = new Set();
  private readonly toneMaterials = new Map<string, { group: RenderGroup; tint?: number; tone: "halftone" | "dashed"; material: THREE.MeshStandardMaterial }>();
  private dashedEdge: THREE.LineDashedMaterial | null = null;
  private readonly raycaster = new THREE.Raycaster();
  private lastFrameMs = 0;
  private mode: ViewMode = "3d";
  private visualStyle: ViewerVisualStyle = "shaded_edges";
  private sectionPlanes: THREE.Plane[] = [];
  private cutPlane: THREE.Plane | null = null;
  /** The open 3D view's crop box (kernel mm), its planes while cropping, and its outline (drawn unclipped, over the model). */
  private cropBox: CropBox3d | null = null;
  private cropBoxPlanes: THREE.Plane[] = [];
  private cropCaps: CropCaps | null = null;
  private assetCapsDirty = false;
  private readonly overlayScene = new THREE.Scene();
  private readonly cropOutline: CropBoxOutline;
  private readonly cameraListeners = new Set<() => void>();
  private readonly resizeListeners = new Set<() => void>();
  private readonly cameraSettledListeners = new Set<() => void>();
  private fovDirty = false;
  private readonly pointerClaims = new Set<symbol>();
  private selected: Pick | null = null;
  private frameCount = 0;
  private fpsWindow: number[] = [];
  private disposed = false;
  private resizeObserver: ResizeObserver;
  /** Canvas edges covered by panels drawn over it; a plan fit keeps clear of them. */
  private frameInsets: FrameInsets = NO_INSETS;
  /** The plan rectangle last framed, while nobody has panned or zoomed since: it is re-fitted when the canvas or its insets change. */
  private planFitted: { readonly box: THREE.Box3; readonly center: THREE.Vector3; readonly followInsets: boolean } | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly options: ViewerOptions,
  ) {
    this.elevations = options.elevations ?? DEFAULT_ELEVATIONS;
    this.palette = new ViewerPalette(options.colors);
    this.origin = buildArrows(this.palette.axes);
    this.originAxes = buildDepthAwareAxisLines(this.palette.axes);
    this.originAxes.visible = false;
    this.cropOutline = new CropBoxOutline(this.palette.css("selectionOutline"));
    this.overlayScene.add(this.cropOutline.object);
    // Standard hardware 24-bit depth buffer (logarithmicDepthBuffer writes gl_FragDepth, which disables hardware gl.polygonOffset and early-Z culling).
    // Capture Chrome's real webglcontextcreationerror message so a browser-level GPU lockout (GL_VENDOR = Disabled / BindToCurrentSequence)
    // is reported clearly without hammering Chrome's GPU process with repeated doomed retries.
    let creationErrorDetail = "";
    const makeRenderer = (attrs: THREE.WebGLRendererParameters): THREE.WebGLRenderer => {
      const canvas = document.createElement("canvas");
      const onCreationErr = (e: Event) => {
        const msg = (e as { statusMessage?: string }).statusMessage;
        if (typeof msg === "string" && msg.trim()) creationErrorDetail = msg.trim();
      };
      canvas.addEventListener("webglcontextcreationerror", onCreationErr);
      try {
        return new THREE.WebGLRenderer({ canvas, ...attrs });
      } finally {
        canvas.removeEventListener("webglcontextcreationerror", onCreationErr);
      }
    };
    const isBrowserGpuDisabled = (detail: string) =>
      /GL_VENDOR\s*=\s*Disabled|GL_RENDERER\s*=\s*Disabled|BindToCurrentSequence failed|hardware acceleration/i.test(detail);
    try {
      this.renderer = makeRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    } catch (firstErr) {
      if (isBrowserGpuDisabled(creationErrorDetail)) {
        throw new Error(
          `Your browser has disabled GPU/WebGL for this session (${creationErrorDetail}). Fully quit and reopen Chrome (Cmd+Q), and make sure "Use graphics acceleration when available" is enabled in Chrome Settings -> System.`,
        );
      }
      try {
        this.renderer = makeRenderer({ antialias: false, alpha: false, powerPreference: "default" });
      } catch {
        if (isBrowserGpuDisabled(creationErrorDetail)) {
          throw new Error(
            `Your browser has disabled GPU/WebGL for this session (${creationErrorDetail}). Fully quit and reopen Chrome (Cmd+Q), and make sure "Use graphics acceleration when available" is enabled in Chrome Settings -> System.`,
          );
        }
        throw firstErr;
      }
    }
    const canvasEl = this.renderer.domElement;
    this.onContextLostHandler = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
      this.syncAnimationLoop();
    };
    this.onContextRestoredHandler = () => {
      this.contextLost = false;
      if (!this.disposed) {
        this.renderer.shadowMap.needsUpdate = true;
        this.syncAnimationLoop();
      }
    };
    this.onVisibilityChangeHandler = () => {
      this.syncAnimationLoop();
    };
    canvasEl.addEventListener("webglcontextlost", this.onContextLostHandler);
    canvasEl.addEventListener("webglcontextrestored", this.onContextRestoredHandler);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.onVisibilityChangeHandler);
    }
    const gpu = probeWebGLGpu(this.renderer);
    const softwareGpu = gpu.isSoftwareGpu;
    this.deviceBudgets = updateDeviceGpuProfile(gpu);
    if (softwareGpu) {
      this.renderQuality = "draft";
    }
    this.renderer.setPixelRatio(softwareGpu ? 1 : Math.min(window.devicePixelRatio || 1, this.deviceBudgets.viewer3dMaxDpr));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = softwareGpu ? 1.0 : 1.05;
    this.renderer.shadowMap.enabled = !softwareGpu;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // Shadows only change when geometry, visibility, clipping, sun, or quality change — never on mouse hover/orbit.
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = !softwareGpu;
    this.renderer.localClippingEnabled = false;
    // Counted per frame, across the model pass and the crop box outline pass.
    this.renderer.info.autoReset = false;
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.outline = "none";
    container.appendChild(this.renderer.domElement);

    this.scene.background = this.palette.background;
    if (!softwareGpu) {
      const env = buildStudioEnvironment(this.renderer);
      if (env) {
        this.studioEnv = env;
        this.scene.environment = env;
        this.scene.environmentIntensity = 0.65;
      }
    }
    // Low ambient + a strong key light with soft shadows so walls, openings and floors read with real depth.
    const hemi = new THREE.HemisphereLight(0xf6f8fc, 0x7d8794, softwareGpu ? 0.95 : 0.85);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff6ea, softwareGpu ? 2.3 : 2.2);
    sun.position.set(60, 100, 35);
    sun.castShadow = !softwareGpu;
    const shadowSize = this.deviceBudgets.viewer3dShadowMapSize;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 300;
    const sc = 45;
    sun.shadow.camera.left = -sc;
    sun.shadow.camera.right = sc;
    sun.shadow.camera.top = sc;
    sun.shadow.camera.bottom = -sc;
    sun.shadow.bias = -0.0002;
    sun.shadow.normalBias = 0.04;
    this.sunLight = sun;
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.5);
    fill.position.set(-50, 30, -40);
    this.scene.add(fill);
    this.lightEmitterRoot.name = "light-emitter-root";
    this.lightingController = new SceneLightingController(
      this.renderer,
      this.scene,
      hemi,
      sun,
      fill,
      this.lightEmitterRoot,
      this.studioEnv,
      this.palette.background,
    );
    // Subtle matte architectural ground shadow catcher positioned below the lowest slab (FrontSide only, never visible from underneath).
    const groundShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400),
      new THREE.ShadowMaterial({ opacity: 0.14, side: THREE.FrontSide }),
    );
    groundShadow.rotation.x = -Math.PI / 2;
    groundShadow.position.y = -0.3;
    groundShadow.receiveShadow = true;
    groundShadow.visible = !softwareGpu;
    groundShadow.name = "architectural-ground-shadow";
    this.groundShadowPlane = groundShadow;
    this.scene.add(groundShadow);
    this.visualAssetRoot.name = "visual-asset-root";
    this.scene.add(this.referenceRoot, this.nativeRoot, this.visualAssetRoot, this.siteContextRenderer.group, this.surfaceDecalRenderer.group, this.planarReflectionController.group, this.markerRoot, this.ghostRoot, this.positionPreviewRoot, this.travelGhostRoot, this.redlineBeforeRoot, this.redlineAfterRoot, this.groupRoot, this.highlightRoot, this.xrayRoot, this.joinRoot, this.planSymbolRoot, this.cadUnderlayRoot, this.scalarHeatmapRoot, this.lightEmitterRoot, this.selectedRoot, this.referencePickRoot, this.originAxes, this.origin);

    const { width, height } = this.size();
    this.perspective = new THREE.PerspectiveCamera(45, width / height, 0.15, 3000);
    this.perspective.position.set(40, 30, 40);
    this.ortho = new THREE.OrthographicCamera(-50, 50, 50, -50, -1000, 1000);
    // A parallel view has no "behind the eye": the near plane sits far back so orbiting close never clips the model.
    this.orthoView = new THREE.OrthographicCamera(-50, 50, 50, -50, -5000, 5000);
    this.controls = this.makeControls(this.perspective);

    this.fragments = new FragmentsModels(options.workerUrl);
    this.fragments.settings.autoCoordinate = false;
    this.fragments.models.materials.list.onItemSet.add(({ value: material }) => {
      this.referenceMaterialFrames = REFERENCE_MATERIAL_WATCH_FRAMES;
      if (this.mode === "plan") setReferencePlanFaces(material, true);
      if (!("isLodMaterial" in material && material.isLodMaterial)) {
        material.polygonOffset = true;
        material.polygonOffsetUnits = 1;
        material.polygonOffsetFactor = 1;
      }
    });

    this.resizeObserver = new ResizeObserver(() => this.onContainerResize());
    this.resizeObserver.observe(container);
    this.syncAnimationLoop();
  }

  private size(): { width: number; height: number } {
    return { width: Math.max(1, this.container.clientWidth), height: Math.max(1, this.container.clientHeight) };
  }

  private makeControls(camera: THREE.PerspectiveCamera | THREE.OrthographicCamera): PointZoomControls {
    const controls = makeCameraControls(camera, this.renderer.domElement);
    // Plan, 3D and projection changes make fresh controls; a walk holds across them.
    controls.walking = this.walkOn;
    controls.zoomFloor = this.zoomFloor;
    controls.zoomAnchor = this.zoomAnchorAt;
    controls.onPassThrough = () => this.emitPassThrough(true);
    controls.onZoomExtents = () => void this.frame().catch((err: unknown) => console.error("[ModelViewer3D] zoom extents failed", err));
    // The pace wheel while walking: each notch is a step in log terms (about 1.26, up or down).
    controls.onWalkSpeed = (direction) => this.setWalkSpeed(Math.pow(10, Math.log10(this.walk.speedScale) + direction * WALK_SPEED_WHEEL_LOG_STEP));
    // Fresh controls (plan / 3D / projection / plan-up) start with nothing to step back out of.
    this.emitPassThrough(false);
    controls.onZoomAnchor = () => {
      // The point zoomed into is the 3D orbit point from now on; the middle of the model no longer claims it.
      if (this.mode !== "plan") this.orbitPointPinned = true;
    };
    controls.addEventListener("update", () => {
      void this.fragments.update();
      this.syncCameraEnclosureLighting(false);
      for (const listener of this.cameraListeners) listener();
    });
    // "sleep": the first frame with no movement after moving (a zoom or orbit has eased out, or an instant move landed).
    controls.addEventListener("sleep", () => {
      this.pendingTeleport = null;
      this.syncCameraEnclosureLighting(true);
      if (this.cameraMode() === "camera-tools") return;
      for (const listener of this.cameraSettledListeners) listener();
    });
    controls.addEventListener("controlstart", () => {
      this.pendingTeleport = null;
    });
    return controls;
  }

  private camera(): ViewCamera {
    return this.mode === "plan" ? this.ortho : this.camera3d();
  }

  private camera3d(): ViewCamera {
    return this.projection === "orthographic" ? this.orthoView : this.perspective;
  }

  /** The canvas changed size: a plan nobody has moved since it was framed is framed again for the new size. */
  private onContainerResize() {
    const held = this.planFitHolds() ? this.planFitted : null;
    this.resize();
    if (held) void this.applyPlanFit(held.box, false, held.followInsets).catch((err: unknown) => console.error("[ModelViewer3D] re-framing the plan after a resize failed", err));
  }

  private resize() {
    const { width, height } = this.size();
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = `${width}px`;
    this.renderer.domElement.style.height = `${height}px`;
    this.perspective.aspect = width / height;
    this.perspective.updateProjectionMatrix();
    const half = (this.ortho.top - this.ortho.bottom) / 2;
    this.ortho.left = -half * (width / height);
    this.ortho.right = half * (width / height);
    this.ortho.updateProjectionMatrix();
    const viewHalf = (this.orthoView.top - this.orthoView.bottom) / 2;
    this.orthoView.left = -viewHalf * (width / height);
    this.orthoView.right = viewHalf * (width / height);
    this.orthoView.updateProjectionMatrix();
    this.activeBackend?.resize(width, height, this.renderer.getPixelRatio());
    for (const listener of this.resizeListeners) listener();
    this.renderDirty = true;
    void this.fragments.update(true);
  }

  /**
   * Pause or resume the 3D WebGL render loop (e.g. while 2D plans, sheets, or schedules cover the canvas)
   * so background surfaces consume 0% GPU without sacrificing any 3D render quality when visible.
   */
  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      this.releaseCameraMode();
      this.walk.stop();
    }
    this.syncAnimationLoop();
  }

  private nextFrameDelta(): number {
    const now = performance.now();
    const dt = this.lastFrameMs > 0 ? Math.min(0.25, Math.max(0, (now - this.lastFrameMs) / 1000)) : 0;
    this.lastFrameMs = now;
    return dt;
  }

  private syncAnimationLoop(): void {
    const hidden = typeof document !== "undefined" && document.hidden;
    if (hidden) this.walk.releaseAll();
    if (this.disposed || this.paused || this.contextLost || hidden) {
      this.renderer.setAnimationLoop(null);
    } else {
      this.lastFrameMs = performance.now();
      this.pace.wake();
      this.renderer.setAnimationLoop(() => this.tick());
    }
  }

  private tick() {
    if (this.disposed || this.paused || this.contextLost) return;
    // Cached assets can replace many fallback bodies between frames. Refresh
    // once before either render backend sees the newly visible assets.
    if (this.assetCapsDirty) this.syncCropCaps();
    const delta = this.nextFrameDelta();
    if (this.gameWalkOn) {
      if (this.gameWalk.step(delta)) this.renderDirty = true;
    } else {
      this.stepWalk(delta);
      this.controls.update(delta);
    }
    const cam = this.camera();
    const camMoved =
      cam.position.distanceToSquared(this.lastRenderedCamPos) > 1e-8 ||
      Math.abs(cam.quaternion.dot(this.lastRenderedCamQuat)) < 0.9999995 ||
      cam.zoom !== this.lastRenderedZoom;
    const realisticFrame = this.mode === "3d" && this.visualStyle === "realistic" && this.activeBackend && this.realisticStyle;
    // A realistic view gets better with every frame, walking never rests, and a new link is toned over several frames.
    const changing = this.renderDirty || this.redrawAsked || camMoved || Boolean(realisticFrame) || this.gameWalkOn || this.referenceMaterialFrames > 0;
    this.redrawAsked = false;
    if (!this.pace.draws(changing)) return;
    if (camMoved) {
      this.lastRenderedCamPos.copy(cam.position);
      this.lastRenderedCamQuat.copy(cam.quaternion);
      this.lastRenderedZoom = cam.zoom;
    }
    this.renderer.info.reset();
    const { width, height: hPx } = this.size();
    if (this.origin.visible) this.origin.scale.setScalar(ARROW_PX * metresPerPixel(cam, this.origin.position, hPx));
    const show3dAxes = this.origin.visible && this.mode === "3d";
    this.originAxes.visible = show3dAxes;
    if (show3dAxes) {
      this.originAxes.position.copy(this.origin.position);
      updateDepthAwareAxisLines(this.originAxes, cam, this.origin.position, hPx);
    }
    if (this.mode === "3d" && this.lightingController) {
      if (this.gameWalkOn) {
        cam.getWorldDirection(this.lightFocusScratch).multiplyScalar(4).add(cam.position);
      } else {
        this.controls.getTarget(this.lightFocusScratch);
      }
      this.lightingController.updateCameraFocus(cam, this.lightFocusScratch);
    }
    this.toneNewReferenceMaterials();
    const frameDirty = this.renderDirty || camMoved;
    this.renderDirty = false;
    // Before any pass draws the scene (reflections included): CSM re-suppresses the sun if a re-apply this frame lit it.
    if (realisticFrame && this.sunCsm?.isActive()) {
      this.sunCsm.update();
    }
    if (this.mode === "3d" && cam instanceof THREE.PerspectiveCamera && this.planarReflectionController.activePlaneCount() > 0) {
      this.planarReflectionController.render(this.renderer, this.scene, cam);
    }
    let handled = false;
    if (realisticFrame && this.activeBackend && this.realisticStyle) {
      handled = this.activeBackend.render({
        renderer: this.renderer,
        scene: this.scene,
        camera: cam,
        width,
        height: hPx,
        pixelRatio: this.renderer.getPixelRatio(),
        style: this.realisticStyle,
        quality: this.renderQuality,
        dirty: frameDirty,
      });
    }
    if (!handled) {
      this.renderer.render(this.scene, cam);
    }
    if (this.cropOutline.object.visible) {
      // The outline sits exactly on the clipping planes; draw it in its own pass with clipping off.
      const planes = this.renderer.clippingPlanes;
      this.renderer.clippingPlanes = [];
      this.renderer.autoClear = false;
      this.renderer.render(this.overlayScene, cam);
      this.renderer.autoClear = true;
      this.renderer.clippingPlanes = planes;
    }
    this.pace.drew();
    this.fpsWindow.push(delta);
    if (this.fpsWindow.length > 60) this.fpsWindow.shift();
    if (++this.frameCount % 30 === 0 && this.options.onStats) this.options.onStats(this.stats());
  }

  /** For what draws into `scene` itself: it changed, so draw it. */
  requestRedraw(): void { this.redrawAsked = true; }

  stats(): ViewerStats {
    const avg = this.fpsWindow.reduce((a, b) => a + b, 0) / Math.max(1, this.fpsWindow.length);
    const info = this.renderer.info;
    return {
      fps: avg > 0 ? Math.round(1 / avg) : 0,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
    };
  }

  // ---------------------------------------------------------------- references

  async addReference(spec: ReferenceSpec): Promise<LoadedReference> {
    // Wait for any previous viewer's FragmentsModels worker to finish tearing down so branch switches
    // and reloads never overlap two ~400-600 MB worker heaps in the same Chromium renderer process.
    await pendingFragmentsDispose;
    if (this.disposed) throw new DOMException("Viewer disposed", "AbortError");
    const t0 = performance.now();
    const model = await this.fragments.load(spec.bytes, { modelId: spec.id, camera: this.camera() });
    // The importer recentres each file on its own base point; undo that so every
    // reference sits in its true IFC coordinates, then apply the link placement.
    const [cx = 0, cy = 0, cz = 0] = await model.getCoordinates();
    const toIfc = new THREE.Matrix4().makeTranslation(-cx, -cy, -cz);
    placeReference(model.object, spec.ifcPlacement, toIfc);
    this.referenceRoot.add(model.object);
    this.gameWalk?.invalidateColliders();
    this.styleReferences(model.object);
    // Lets Fragments skip clipped geometry when streaming and when picking.
    model.getClippingPlanesEvent = () => this.renderer.clippingPlanes;
    // Its pieces arrive from a worker long after the camera has stopped.
    for (const event of [model.tiles.onItemSet, model.tiles.onItemUpdated, model.tiles.onItemDeleted, model.onViewUpdated]) event.add(() => this.requestRedraw());
    // Rooms and annotation are bookkeeping, not geometry anyone wants to look at.
    const hidden = await model.getItemsOfCategories([/^IFCSPACE$/, /^IFCANNOTATION$/, /^IFCOPENINGELEMENT$/]);
    const hiddenIds = Object.values(hidden).flat();
    const levels = await storeyItems(model);
    const info = { id: spec.id, label: spec.label, discipline: spec.discipline, loadMs: 0, levels } satisfies LoadedReference;
    const entry: LoadedEntry = { model, info, hiddenIds, toneHiddenIds: [], categoryIds: new Map(), dirtyTone: false, toIfc, ...(spec.versionIds ? { versionIds: [...spec.versionIds] } : {}) };
    // A replacement arrives after the view has already isolated its storey or plan.
    if (this.isolatedLevel !== null || this.mode === "plan") await this.applyReferenceVisibility(entry);
    else if (hiddenIds.length > 0) await model.setVisible(hiddenIds, false);
    await this.fragments.update(true);
    this.gameWalk?.invalidateColliders();
    info.loadMs = Math.round(performance.now() - t0);
    this.references.set(spec.id, entry);
    // A new link can make a GlobalId ambiguous in the others, so every link is matched again.
    await this.queueReplaced();
    this.referencesBoxCache = null;
    if (this.referenceTones.has(spec.id) || this.sessionHiddenReferences.has(spec.id)) await this.applyReferenceTone(spec.id, entry);
    void this.refreshOrbitFallback();
    this.invalidateShadows();
    return info;
  }

  /** Take a reference out of the view and free its memory (unlink, or before loading a different version). */
  async removeReference(id: string): Promise<void> {
    const ref = this.references.get(id);
    if (!ref) return;
    if (this.selected?.source === "reference" && this.selected.referenceId === id) {
      this.clearReferencePick();
      this.selected = null;
    }
    this.references.delete(id);
    void this.queueReplaced();
    this.setMarkers(id, []);
    this.referenceRoot.remove(ref.model.object);
    this.gameWalk?.invalidateColliders();
    this.referencesBoxCache = null;
    await this.fragments.disposeModel(id);
    await this.fragments.update(true);
    this.invalidateShadows();
    await this.refreshOrbitFallback();
  }

  hasReference(id: string): boolean {
    return this.references.has(id);
  }

  /**
   * Move a loaded reference to a new link placement without loading its file
   * again (the person moved it with Adjust position). Its tone, hidden state,
   * level isolation and selection stay; boxes, picking, clipping and streaming
   * read the new placement from here on. False when it isn't loaded.
   */
  async setReferencePlacement(id: string, ifcPlacement: Mat4Rows | undefined): Promise<boolean> {
    const entry = this.references.get(id);
    if (!entry) return false;
    placeReference(entry.model.object, ifcPlacement, entry.toIfc);
    this.syncReferencePick(entry);
    this.referencesBoxCache = null;
    this.gameWalk?.invalidateColliders();
    await this.fragments.update(true);
    this.invalidateShadows();
    await this.refreshOrbitFallback();
    return true;
  }

  setReferenceVisible(id: string, visible: boolean) {
    if (visible) this.sessionHiddenReferences.delete(id);
    else this.sessionHiddenReferences.add(id);
    this.showReference(id);
    if (visible) {
      const entry = this.references.get(id);
      if (entry?.dirtyTone && this.referenceToneOf(id).visible) {
        void this.applyReferenceTone(id, entry);
      }
    }
  }

  private referenceShown(id: string): boolean {
    return !this.sessionHiddenReferences.has(id) && (this.referenceTones.get(id) ?? NORMAL_REFERENCE_TONE).visible;
  }

  private showReference(id: string) {
    const visible = this.referenceShown(id);
    const ref = this.references.get(id);
    if (ref && this.setWalkColliderVisible(ref.model.object, visible)) {
      this.invalidateShadows();
      this.referencesBoxCache = null;
      void this.refreshOrbitFallback();
    }
    if (ref) this.syncReferencePick(ref);
    const marks = this.markers.get(id);
    if (marks) marks.group.visible = visible;
  }

  /**
   * How a linked model draws in the open view: halftone grey, see-through,
   * an underlay, hidden, or with some IFC categories off or toned
   * (`reference-tone.ts`). Set before or after it loads; a new version keeps it.
   */
  async setReferenceTone(id: string, tone: ReferenceTone): Promise<void> {
    const entry = this.references.get(id);
    if (sameReferenceTone(this.referenceTones.get(id) ?? NORMAL_REFERENCE_TONE, tone) && !(entry?.dirtyTone && tone.visible)) return;
    this.referenceTones.set(id, tone);
    if (entry) await this.applyReferenceTone(id, entry);
  }

  referenceToneOf(id: string): ReferenceTone {
    return this.referenceTones.get(id) ?? NORMAL_REFERENCE_TONE;
  }

  private async categoryItems(entry: LoadedEntry, category: string): Promise<number[]> {
    const cached = entry.categoryIds.get(category);
    if (cached) return cached;
    const found = await entry.model.getItemsOfCategories([new RegExp(`^${category}$`)]);
    const ids = Object.values(found).flat();
    entry.categoryIds.set(category, ids);
    return ids;
  }

  private async applyReferenceTone(id: string, entry: LoadedEntry): Promise<void> {
    const tone = this.referenceToneOf(id);
    this.showReference(id);
    if (!tone.visible) {
      entry.dirtyTone = true;
      return;
    }
    entry.dirtyTone = false;
    const hidden: number[] = [];
    for (const o of tone.overrides) if (!o.visible) hidden.push(...(await this.categoryItems(entry, o.category)));
    // Elements the view hides one by one, by GlobalId; the rest of their category stays.
    if (tone.hiddenGlobalIds.length > 0) {
      for (const localId of await entry.model.getLocalIdsByGuids([...tone.hiddenGlobalIds])) if (typeof localId === "number") hidden.push(localId);
    }
    // The user may have restored the element or replaced the link during lookup.
    if (this.references.get(id) !== entry || this.referenceToneOf(id) !== tone) return;
    const hiddenChanged = hidden.length !== entry.toneHiddenIds.length || hidden.some((v, i) => v !== entry.toneHiddenIds[i]);
    entry.toneHiddenIds = hidden;
    await this.paintReference(id, entry);
    if (hiddenChanged) await this.applyReferenceVisibility(entry);
    await this.fragments.update(true);
    if (hiddenChanged) this.gameWalk?.invalidateColliders();
  }

  /** The whole-model tone on its own materials, category exceptions as opaque overlays, then the selection on top. */
  private async paintReference(id: string, entry: LoadedEntry): Promise<void> {
    const { model } = entry;
    const tone = this.referenceToneOf(id);
    for (const m of baseMaterials(model.object)) toneMaterial(m, tone.base);
    await model.resetHighlight();
    for (const o of tone.overrides) {
      if (!o.visible || !o.overlay) continue;
      const ids = await this.categoryItems(entry, o.category);
      if (ids.length === 0) continue;
      const overlay = overlayMaterial(o.overlay);
      if (overlay) await model.highlight(ids, overlay);
      else await model.setOpacity(ids, 1);
    }
    const pick = this.selected;
    if (pick?.source === "reference" && pick.referenceId === id) {
      await this.outlineReferencePick(entry, pick.localId);
    }
  }

  /** Outlines a picked object of a linked model. At full strength it shows in a faded model; its colors stay its own. */
  private async outlineReferencePick(entry: LoadedEntry, localId: number): Promise<void> {
    const { model } = entry;
    await model.setOpacity([localId], 1);
    const meshes = (await model.getItemsGeometry([localId])).flat();
    const pick = this.selected;
    if (this.disposed || pick?.source !== "reference" || pick.localId !== localId || this.references.get(pick.referenceId) !== entry) return;
    this.clearReferencePick();
    for (const { positions, indices, transform } of meshes) {
      if (!positions || !indices) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3));
      geometry.setIndex(Array.from(indices));
      const outline = outlineOf(geometry, this.palette.selected);
      outline.applyMatrix4(transform);
      this.referencePickRoot.add(outline);
    }
    await this.refreshReferencePick(entry);
  }

  /** Keep the overlay in the link's local coordinates as its placement and visibility change. */
  private syncReferencePick(entry: LoadedEntry): void {
    const pick = this.selected;
    if (pick?.source !== "reference" || this.references.get(pick.referenceId) !== entry) return;
    const root = this.referencePickRoot;
    entry.model.object.updateWorldMatrix(true, false);
    root.matrixAutoUpdate = false;
    root.matrix.copy(entry.model.object.matrixWorld);
    root.matrixWorldNeedsUpdate = true;
    root.visible = entry.model.object.visible && this.pickedItemVisible;
    this.renderDirty = true;
  }

  private pickedItemVisible = false;
  private async refreshReferencePick(entry: LoadedEntry): Promise<void> {
    const pick = this.selected;
    if (pick?.source !== "reference" || this.references.get(pick.referenceId) !== entry) return;
    const [visible] = await entry.model.getVisible([pick.localId]);
    if (this.disposed || this.selected !== pick || this.references.get(pick.referenceId) !== entry) return;
    this.pickedItemVisible = visible === true;
    this.syncReferencePick(entry);
  }

  private clearReferencePick(): void {
    this.pickedItemVisible = false;
    this.referencePickRoot.visible = false;
    for (const child of [...this.referencePickRoot.children]) {
      this.referencePickRoot.remove(child);
      disposeObject(child);
    }
  }

  /** Tiles stream in with materials Fragments makes as it goes; toned models tone them too. */
  private toneNewReferenceMaterials() {
    if (this.referenceMaterialFrames === 0) return;
    this.referenceMaterialFrames -= 1;
    for (const [id, { model }] of this.references) {
      const base = this.referenceToneOf(id).base;
      if (base) for (const m of baseMaterials(model.object)) toneMaterial(m, base);
    }
  }

  // ---------------------------------------------------------------- markers

  private markerMaterial(): { normal: THREE.SpriteMaterial; selected: THREE.SpriteMaterial } {
    if (!this.markerMaterials) {
      // sizeAttenuation off: the symbol keeps its screen size whether the view shows a room or the whole site.
      const outline = this.palette.css("edges");
      const make = (fill: string) => new THREE.SpriteMaterial({ map: markerTexture(fill, outline), sizeAttenuation: false, depthTest: true, transparent: true });
      // The fixture symbol fill is a drawing convention; selection and outline follow the theme.
      this.markerMaterials = { normal: make("#f5c542"), selected: make(this.palette.css("selection")) };
    }
    return this.markerMaterials;
  }

  /** Replace a reference's markers (an empty list removes them). They follow the reference's visibility. */
  setMarkers(referenceId: string, specs: readonly MarkerSpec[]) {
    const previous = this.markers.get(referenceId);
    if (previous) this.markerRoot.remove(previous.group);
    this.markers.delete(referenceId);
    if (specs.length === 0) return;
    const group = new THREE.Group();
    group.visible = this.references.get(referenceId)?.model.object.visible ?? true;
    const { normal, selected } = this.markerMaterial();
    const pick = this.selected;
    const items = specs.map((spec) => {
      const sprite = new THREE.Sprite(pick?.source === "marker" && pick.referenceId === referenceId && pick.markerId === spec.id ? selected : normal);
      sprite.scale.set(MARKER_SCREEN_SIZE, MARKER_SCREEN_SIZE, 1);
      sprite.userData.markerId = spec.id;
      sprite.userData.referenceId = referenceId;
      group.add(sprite);
      return { sprite, spec };
    });
    this.markers.set(referenceId, { group, items });
    this.markerRoot.add(group);
    this.placeMarkers();
  }

  /** True positions in 3D; in plan, just under the cut so a switch at 48" isn't cut away with the walls above it. */
  private placeMarkers() {
    const cut = this.cutPlane ? this.cutPlane.constant - 0.05 : null;
    for (const { items } of this.markers.values()) {
      for (const { sprite, spec } of items) {
        const [x, y, z] = spec.position;
        sprite.position.set(x, cut === null ? y : Math.min(y, cut), z);
        sprite.visible = this.isolatedLevel === null || spec.level === null || normalizeLevelName(spec.level) === normalizeLevelName(this.isolatedLevel);
      }
    }
  }

  /** Show only the given storey names on every reference (null shows all). */
  async isolateLevel(levelName: string | null) {
    this.isolatedLevel = levelName;
    this.placeMarkers();
    for (const entry of this.references.values()) await this.applyReferenceVisibility(entry, false);
    if (this.mode === "plan") await this.setPlanCategoriesVisible(false);
    await this.fragments.update(true);
    this.gameWalk?.invalidateColliders();
  }

  /** The isolated level, bookkeeping categories, the view's hidden linked categories and (in plan) roofs and slabs. */
  private async applyReferenceVisibility(entry: LoadedEntry, withPlanCategories = true): Promise<void> {
    const { model, info, hiddenIds, toneHiddenIds } = entry;
    // A view on the model's "Level 1" shows the linked storey "LEVEL 1" (and the reverse).
    const keep = this.isolatedLevel === null ? undefined : findLevelByName(info.levels, this.isolatedLevel);
    // A file without a storey of that name stays whole rather than vanishing.
    if (!keep) {
      await model.resetVisible();
    } else {
      await model.setVisible(undefined, false);
      await model.setVisible([...keep.localIds], true);
    }
    if (hiddenIds.length > 0) await model.setVisible(hiddenIds, false);
    if (toneHiddenIds.length > 0) await model.setVisible(toneHiddenIds, false);
    if (entry.replacedIds?.length) await model.setVisible(entry.replacedIds, false);
    if (withPlanCategories && this.mode === "plan") await this.planCategoriesOf(entry, false);
    else await this.refreshReferencePick(entry);
  }

  /**
   * Hide the linked elements the open model has its own converted element
   * for, in the link each came from, with their parts; show again the ones it
   * no longer has. Called with each model the viewer draws; nothing happens
   * while the set is the same.
   */
  setReplacedReferenceItems(bySource: ReplacedBySource): Promise<void> {
    if (sameReplaced(bySource, this.replaced ?? NO_REPLACED)) return this.replacedQueue ?? Promise.resolve();
    this.replaced = bySource;
    return this.queueReplaced();
  }

  /** Match every loaded link again, after the ones already asked for (a quick run of models ends on the last). */
  private queueReplaced(): Promise<void> {
    const queue = (this.replacedQueue ?? Promise.resolve())
      .then(() => this.applyReplaced())
      .catch((err: unknown) => console.error("[viewer] hiding converted linked elements failed", err));
    this.replacedQueue = queue;
    return queue;
  }

  private async applyReplaced(): Promise<void> {
    for (;;) {
      if (this.disposed) return;
      const wanted = this.replaced ?? NO_REPLACED;
      const entries = [...this.references.values()];
      if (wanted.size === 0 && entries.every((e) => !e.replacedIds?.length)) return;
      const items = await replacedItems(wanted, entries.map((entry) => ({
        key: entry,
        referenceId: entry.info.id,
        ...(entry.versionIds ? { versionIds: entry.versionIds } : {}),
        lookup: async (globalIds: string[]) => {
          const found = await entry.model.getLocalIdsByGuids(globalIds);
          const out = new Map<string, number>();
          found.forEach((id, i) => {
            const g = globalIds[i];
            if (typeof id === "number" && g !== undefined) out.set(g, id);
          });
          return out;
        },
      })));
      // The model or the links moved on while Fragments looked: match again.
      if (wanted !== (this.replaced ?? NO_REPLACED) || entries.some((e) => this.references.get(e.info.id) !== e) || entries.length !== this.references.size) continue;
      let changed = false;
      for (const entry of entries) {
        const ids = (items.get(entry) ?? []).sort((x, y) => x - y);
        const before = entry.replacedIds ?? [];
        if (ids.length === before.length && ids.every((id, i) => id === before[i])) continue;
        entry.replacedIds = ids;
        changed = true;
        await this.applyReferenceVisibility(entry);
      }
      if (!changed || this.disposed) return;
      this.referencesBoxCache = null;
      await this.fragments.update(true);
      this.gameWalk?.invalidateColliders();
      this.invalidateShadows();
      return;
    }
  }

  /** Whether a converted element draws a body, whatever the view filters (levels, groups, phases). */
  private convertedHasBody(el: BimElement, view: ModelState, levels: ReadonlySet<string> | null, hostedIn: () => ReadonlyMap<string, readonly object[]>): boolean {
    if (this.solidsById?.has(el.id)) return true;
    // Every element's solids are in `solidsById` unless the view keeps to some levels.
    if (levels === null) return false;
    // Off the shown levels the answer is kept per record, and read again when the doors and windows in it change
    // (a window can fill a wall). Other things a body reads from the model (its type, its neighbours' joins)
    // trim it rather than take it away, so they don't renew the answer.
    const cache = this.bodyOffLevel ?? (this.bodyOffLevel = new WeakMap());
    const hosted = hostedIn().get(el.id) ?? NO_HOSTED;
    const kept = cache.get(el);
    if (kept && kept.hosted.length === hosted.length && kept.hosted.every((o, i) => o === hosted[i])) return kept.has;
    const has = elementSolids(el, this.elevations, view).length > 0;
    cache.set(el, { hosted, has });
    return has;
  }

  /** Everything the linked IFC knows about one element: instance and type property sets, quantities, systems, ports. */
  async referenceProperties(referenceId: string, localId: number): Promise<ReferenceItemProperties> {
    const ref = this.references.get(referenceId);
    if (!ref) throw new Error(`Linked model ${referenceId} is not loaded`);
    return readReferenceItem((ids, config) => ref.model.getItemsData(ids, config), localId);
  }

  /** The program that wrote a linked file, as the file names it; null when it doesn't say or the link isn't loaded. */
  referenceAuthoringTool(referenceId: string): Promise<string | null> {
    const ref = this.references.get(referenceId);
    if (!ref) return Promise.resolve(null);
    ref.authoringTool ??= readAuthoringTool(ref.model).catch((err: unknown) => {
      console.warn("[Viewer] reading the linked file's authoring program failed", { referenceId, err });
      return null;
    });
    return ref.authoringTool;
  }

  // ---------------------------------------------------------------- authored

  /**
   * Draw the authored model. Elements that differ between the accepted model
   * and the local view (edits not yet accepted by the server) use the
   * provisional style.
   */
  setAuthored(accepted: ModelState, view: ModelState = accepted, levels: ReadonlySet<string> | null = this.authoredLevels) {
    const preview = this.positionPreview;
    const previousView = this.lastAuthored?.view;
    const travelGhostSelection = this.travelGhostSelection;
    this.clearTravelGhost();
    this.clearPositionPreview(false);
    this.lastAuthored = { accepted, view };
    const disposed = new Set<THREE.BufferGeometry>();
    for (const entry of this.nativeEntries) {
      this.nativeRoot.remove(entry.object);
      disposeObject(entry.object, disposed);
    }
    if (this.visualAssetRoot) {
      for (const child of [...this.visualAssetRoot.children]) {
        this.visualAssetRoot.remove(child);
      }
    }
    this.visualFallbackMeshes?.clear();
    if (this.siteContextRenderer) {
      if (this.visualAssetManager) {
        this.siteContextRenderer.setAssetManager(this.visualAssetManager);
      } else if (siteOf(view).visualContext?.scatterGroups?.length) {
        void this.loadVisualAssetModule().then((mod) => {
          if (this.disposed) return;
          this.ensureVisualAssetManager(mod);
        }).catch(() => {
          // Fallback instanced scatter remains visible if visual asset module fails to load.
        });
      }
      this.siteContextRenderer.sync(view);
    }
    this.surfaceDecalRenderer?.sync(siteOf(view).visualContext?.decals);
    this.gameWalk?.invalidateColliders();
    this.renderDirty = true;
    this.nativeEntries = [];
    this.nativeEntriesByElement.clear();
    this.instanceLookup.clear();
    this.instanceSlotsByElement.clear();
    this.batchedIds = new Set();

    const solids = modelSolids(view, this.elevations, levels ?? undefined);
    this.lastSolids = solids;
    // Keep the ground shadow catcher cleanly below the lowest foundation slab in any model.
    if (this.groundShadowPlane && solids.length > 0) {
      let lowestY = Infinity;
      for (const s of solids) {
        const y = s.center[1] - s.size[1] / 2;
        if (y < lowestY) lowestY = y;
      }
      if (Number.isFinite(lowestY)) this.groundShadowPlane.position.y = lowestY - 0.015;
    }
    this.solidsById = new Map();
    for (const s of solids) {
      const list = this.solidsById.get(s.elementId);
      if (list) list.push(s);
      else this.solidsById.set(s.elementId, [s]);
    }
    // After the solids: a converted element hides its linked copy only when it draws a body.
    const bodyLevels = levels ?? null;
    let hosted: Map<string, object[]> | null = null;
    const hostedIn = () => (hosted ??= hostedOpenings(view));
    void this.setReplacedReferenceItems(replacedGlobalIds(view, (el) => this.convertedHasBody(el, view, bodyLevels, hostedIn)));
    this.markPlanFootprintsStale();
    this.drawHighlight();
    this.drawOverlay(this.groupRoot, this.groupIds, this.palette.groupSelected);
    if (this.xrayId) this.setXrayOverlay(this.xrayId);
    const provisional = new Set<ElementId>();
    for (const [id, el] of elementEntries(view.elements)) if (accepted.elements[id] !== el) provisional.add(el.id);
    const tones = this.resolveDisplay(view);
    const skip = (s: Solid) => this.hiddenGroups.has(s.group) || this.hiddenElements.has(s.elementId);
    const materialFor = (s: Solid) => {
      const tone = tones.get(s.elementId);
      return tone ? this.toneMaterial(s.group, tone, s.tint) : this.material(s.group, s.tint, s.materialId, this.waterDepthM(s));
    };

    const selectedId = this.selected?.source === "native" ? this.selected.elementId : null;
    const drawOverlaySelected = selectedId !== null && !provisional.has(selectedId);
    this.drawOverlay(this.selectedRoot, drawOverlaySelected ? new Set([selectedId]) : null, this.palette.selected);
    this.selectedOverlayShown = drawOverlaySelected;
    const needsIndividualSolid = (s: Solid) => {
      const el = view.elements[s.elementId];
      if (!el) return false;
      return !isIdentityMaterialUvTransform(resolveElementMaterialUvTransform(view, el)) || resolveElementPlanarReflection(view, el).enabled;
    };
    // Sloped beams used to instance as boxes. Batch their plumb-ended meshes like
    // joined walls, keeping the same threshold for the remaining primitives.
    let batchedBeams = 0;
    const { batches, rest } = batchMeshSolids(solids, (s) => {
      const el = view.elements[s.elementId];
      const beam = s.group === "structure" && el?.kind === "beam" && solids.length > INSTANCE_THRESHOLD;
      if (!beam && s.group !== "wall") return null;
      if (s.tint !== undefined || provisional.has(s.elementId) || tones.has(s.elementId) || needsIndividualSolid(s) || skip(s)) return null;
      if (beam) batchedBeams++;
      return `${el?.partition?.level ?? ""}:${s.group}:${s.materialId ?? ""}`;
    });
    const instance = rest.length + batchedBeams > INSTANCE_THRESHOLD;
    for (const b of batches) this.drawBatch(b, b.group === "wall" || !instance);

    const meshes = new DrawMeshes();
    if (instance) {
      this.drawInstanced(rest.filter((s) => !provisional.has(s.elementId) && !skip(s) && s.shape !== "mesh" && !needsIndividualSolid(s)), (s) => tones.get(s.elementId) ?? "normal", materialFor);
      for (const s of rest) if ((s.shape === "mesh" || needsIndividualSolid(s)) && !provisional.has(s.elementId) && !skip(s)) this.drawSolid(s, materialFor(s), true, tones.get(s.elementId) === "dashed", meshes);
      for (const s of rest) if (provisional.has(s.elementId) && !skip(s)) this.drawSolid(s, this.palette.provisional, false);
    } else {
      for (const s of rest) {
        if (skip(s)) continue;
        this.drawSolid(s, provisional.has(s.elementId) ? this.palette.provisional : materialFor(s), true, tones.get(s.elementId) === "dashed", meshes);
      }
    }
    if (preview && view.elements[preview.part.id] === preview.part && view.elements[preview.part.typeId] === previousView?.elements[preview.part.typeId]) {
      this.setPositionPreview(preview.part.id, preview.pose);
    }
    // Only the work that changed since the last draw lifts the cut. The whole model's box did, so any
    // edit (or a redraw for a selection) lifted the Top-down plan's cut above the roof, and the roof
    // covered the plan. The first draw changes nothing: the plan sets its own cut as it opens.
    if (this.mode === "plan" && this.cutPlane && previousView) {
      const changedSolids = solids.filter(({ elementId }) => {
        const element = view.elements[elementId];
        if (previousView.elements[elementId] !== element) return true;
        // A shared part_type or element_type can change an instance's body while retaining its instance record.
        if (element && "typeId" in element && typeof element.typeId === "string") {
          return previousView.elements[element.typeId] !== view.elements[element.typeId];
        }
        return false;
      });
      const topMm = solidsTopMm(changedSolids);
      if (topMm !== null) this.keepInPlanCut(topMm * MM);
    }
    this.drawPlanSymbols();
    this.drawCadUnderlays();
    this.applyTerrainVisibility();
    this.syncCropCaps();
    if (this.planarReflectionController) {
      this.planarReflectionController.syncFromRoot(this.nativeRoot);
    }
    this.sync3dLayerVisibility();
    this.invalidateShadows();
    if (travelGhostSelection) {
      const travelPart = view.elements[travelGhostSelection.partId];
      const travelType = travelPart?.kind === "part" ? view.elements[travelPart.typeId] : undefined;
      if (travelPart?.kind !== "part" || travelPart.typeId !== travelGhostSelection.typeId || travelType?.kind !== "part_type") {
        this.travelGhostSelection = null;
      } else {
        this.refreshTravelGhost(view);
      }
    }
    // Previews (a drag, a route being drawn) leave the orbit point alone; it follows the model once the edit lands.
    if (view === accepted) void this.refreshOrbitFallback();
  }

  /**
   * Group and phase display for the open view: hidden elements are not drawn
   * or picked, halftone ones draw see-through, dashed (demolished) ones draw
   * faint with dashed edges. Takes effect on the next setAuthored.
   */
  setDisplayContext(ctx: DisplayContext | null) {
    this.displayContext = ctx;
  }

  /** The open view whose Visibility/Graphics switches the live model follows; null for the free model. Takes effect on the next setAuthored. */
  setCategoryView(view: CategoryView | null) {
    this.categoryView = view;
  }

  /** Ids the current display hides (for tests and the status line). */
  hiddenElementCount(): number {
    return this.hiddenElements.size;
  }

  private resolveDisplay(view: ModelState): Map<string, "halftone" | "dashed"> {
    const tones = new Map<string, "halftone" | "dashed">();
    const hidden = new Set<string>();
    const resolve = liveDisplayOf(view, this.displayContext, this.categoryView);
    // The plan shows what its sheet shows: the same view range test.
    const outsideRange = liveViewRangeExcludes(view, this.categoryView, this.mode === "plan");
    if (outsideRange) {
      for (const id of this.solidsById.keys()) {
        const el = view.elements[id];
        if (el && outsideRange(el)) hidden.add(id);
      }
    }
    if (resolve) {
      for (const id of this.solidsById.keys()) {
        const el = view.elements[id];
        if (!el || hidden.has(id)) continue;
        const d = resolve(el);
        if (!d.visible) hidden.add(id);
        else if (d.dashed) tones.set(id, "dashed");
        else if (d.halftone) tones.set(id, "halftone");
      }
    }
    this.hiddenElements = hidden;
    return tones;
  }

  private toneMaterial(group: RenderGroup, tone: "halftone" | "dashed", tint?: number): THREE.MeshStandardMaterial {
    const key = `${group}:${tone}:${tint ?? ""}`;
    let entry = this.toneMaterials.get(key);
    if (!entry) {
      const style = GROUP_STYLE[group];
      const material = new THREE.MeshStandardMaterial({ color: tint ?? style.color, roughness: style.roughness, metalness: style.metalness, transparent: true, opacity: tone === "halftone" ? 0.35 : 0.15, depthWrite: false });
      entry = { group, tone, material, ...(tint !== undefined ? { tint } : {}) };
      this.styleToneMaterial(entry);
      this.toneMaterials.set(key, entry);
    }
    return entry.material;
  }

  private styleToneMaterial(entry: { group: RenderGroup; tint?: number; material: THREE.MeshStandardMaterial }) {
    entry.material.wireframe = this.visualStyle === "wireframe";
    entry.material.color.set(this.visualStyle === "hidden_line" ? 0xffffff : (entry.tint ?? GROUP_STYLE[entry.group].color));
    entry.material.needsUpdate = true;
  }

  private dashedEdgeMaterial(): THREE.LineDashedMaterial {
    if (!this.dashedEdge) this.dashedEdge = this.palette.adaptInk(new THREE.LineDashedMaterial({ color: this.palette.edge.color, dashSize: 0.12, gapSize: 0.08, transparent: true }));
    return this.dashedEdge;
  }

  /**
   * Draw only the authored work on these partition levels (a plan's levels,
   * resolved by the kernel's `viewLevelNames`); null draws every level.
   */
  setAuthoredLevels(levels: ReadonlySet<string> | null) {
    const same = levels === this.authoredLevels || (levels !== null && this.authoredLevels !== null && levels.size === this.authoredLevels.size && [...levels].every((l) => this.authoredLevels?.has(l)));
    if (same) return;
    this.authoredLevels = levels;
    if (this.lastAuthored) this.setAuthored(this.lastAuthored.accepted, this.lastAuthored.view);
  }

  /**
   * Show a live preview (a part being placed or moved) without redrawing the
   * model, so preview cost does not grow with model size. null clears it.
   */
  setGhost(solids: readonly Solid[] | null) {
    for (const child of [...this.ghostRoot.children]) {
      this.ghostRoot.remove(child);
      disposeObject(child);
    }
    if (!solids) return;
    for (const s of solids) {
      const geometry = solidGeometry(s);
      const mesh = new THREE.Mesh(geometry, this.palette.provisional);
      placeSolid(mesh, s);
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 30), this.palette.edge));
      this.ghostRoot.add(mesh);
    }
    const ghost = new THREE.Box3().setFromObject(this.ghostRoot);
    if (!ghost.isEmpty()) this.keepInPlanCut(ghost.max.y);
  }

  /** Show every declared travel as its complete kernel-proven envelope. */
  setTravelGhost(partId: string, enabled: boolean): string | null {
    this.clearTravelGhost();
    if (!enabled) {
      this.travelGhostSelection = null;
      return null;
    }
    this.travelGhostSelection = null;
    const model = this.lastAuthored?.view;
    const part = model?.elements[partId];
    if (!model || part?.kind !== "part" || part.planned !== undefined) return "Select a placed part to show its travel.";
    const type = model.elements[part.typeId];
    if (type?.kind !== "part_type") return "This part has no loaded type definition for its travel.";
    this.travelGhostSelection = { partId: part.id, typeId: type.id };
    const refusal = this.drawTravelGhost(model, part, type, false);
    if (refusal) this.travelGhostSelection = null;
    return refusal;
  }

  private drawTravelGhost(model: ModelState, part: PartInstance, type: PartTypeElement, keepHidden: boolean): string | null {
    const partSolids = this.solidsById.get(part.id) ?? [];
    const hidden = this.hiddenElements.has(part.id) ||
      Boolean(this.authoredLevels && !this.authoredLevels.has(part.partition?.level ?? "L1")) ||
      partSolids.length === 0 || partSolids.every((solid) => this.hiddenGroups.has(solid.group));
    if (hidden) return keepHidden ? null : "This part is hidden in the current view.";
    const travels = type.definition.positions?.filter((position) => position.role === "travel" && position.sweep) ?? [];
    if (travels.length === 0) return "This part type has no named travel to show.";

    const envelopes = partClearances(model, part);
    const staged: THREE.Mesh[] = [];
    try {
      for (const travel of travels) {
        const sweep = travel.sweep!;
        const result = partSweep(type.definition, part.values, sweep);
        if ("refusedAt" in result) {
          const why = result.unloaded ? "the part geometry is not loaded" : result.why;
          throw new Error(`${travel.name} cannot be shown across its full travel because ${why}.`);
        }
        if (result.uncertified && !result.reach) throw new Error(`${travel.name} has no guaranteed full-travel envelope because ${result.uncertified}.`);
        const envelope = envelopes.find((candidate) => candidate.id === `${travel.id}.swept`);
        if (!envelope) throw new Error(`${travel.name} has no full-travel envelope in the current model.`);
        const placed = envelope.uncertified
          ? placeClearance(
              { ...envelope, min: envelope.reach!.min, max: envelope.reach!.max },
              part,
              partBaseMm(model, part),
              partFloorMm(model, part),
            )
          : envelope;
        const geometry = travelEnvelopeGeometry(placed);
        const mesh = new THREE.Mesh(geometry, this.travelMaterial());
        mesh.renderOrder = 11;
        mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 1), this.palette.edge));
        staged.push(mesh);
      }
      for (const mesh of staged) this.travelGhostRoot.add(mesh);
      return null;
    } catch (error) {
      for (const mesh of staged) disposeObject(mesh);
      return error instanceof Error ? error.message : "The part's full-travel envelope could not be shown.";
    }
  }

  /** True while the viewer has an active local travel-envelope request. */
  hasTravelGhost(): boolean {
    return this.travelGhostSelection !== null;
  }

  private refreshTravelGhost(model: ModelState): void {
    const selection = this.travelGhostSelection;
    if (!selection) return;
    const part = model.elements[selection.partId];
    const type = part?.kind === "part" ? model.elements[part.typeId] : undefined;
    if (part?.kind !== "part" || part.typeId !== selection.typeId || type?.kind !== "part_type") {
      this.travelGhostSelection = null;
      return;
    }
    const refusal = this.drawTravelGhost(model, part, type, true);
    if (refusal) this.travelGhostSelection = null;
  }

  private travelMaterial(): THREE.MeshBasicMaterial {
    if (!this.travelGhostMaterial) {
      this.travelGhostMaterial = new THREE.MeshBasicMaterial({
        color: this.palette.hover.color,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    }
    this.travelGhostMaterial.color.copy(this.palette.hover.color);
    return this.travelGhostMaterial;
  }

  private clearTravelGhost(): void {
    for (const child of [...this.travelGhostRoot.children]) {
      this.travelGhostRoot.remove(child);
      disposeObject(child);
    }
  }

  /** Display a private pose of the selected part. Only Set submits a model command. */
  setPositionPreview(partId: string, pose: { values: Record<string, ParamValue>; positionId?: string } | null): string | null {
    if (!pose) {
      if (this.positionPreview?.part.id === partId) this.clearPositionPreview();
      return null;
    }
    const view = this.lastAuthored?.view;
    const part = view?.elements[partId];
    if (!view || part?.kind !== "part") return null;
    try {
      const posed = { ...part, ...pose, values: { ...part.values, ...pose.values } };
      const solids = elementSolids(posed, this.elevations, view);
      if (!this.positionPreview || this.positionPreview.part !== part) {
        this.clearPositionPreview(false);
        this.positionPreview = { part, pose, restore: this.hidePartForPreview(part.id) };
        this.syncCropCaps();
      }
      this.positionPreview.pose = pose;
      this.clearPoseMeshes();
      // Without a visible original (hidden group, level or phase) there is nothing to replace.
      if (!this.positionPreview.restore.length) return null;
      for (const solid of solids) {
        if (this.hiddenGroups.has(solid.group)) continue;
        const geometry = solidGeometry(solid);
        // The moved copy keeps its own surface; only the outline says it is selected.
        const mesh = new THREE.Mesh(geometry, this.material(solid.group, solid.tint, solid.materialId));
        placeSolid(mesh, solid);
        mesh.userData.elementId = part.id;
        mesh.userData.positionPreview = true;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.add(outlineOf(geometry, this.palette.selected));
        this.positionPreviewRoot.add(mesh);
      }
      this.invalidateShadows();
      return null;
    } catch (error) {
      this.clearPositionPreview();
      return error instanceof Error ? error.message : "This position could not be drawn.";
    }
  }

  /** Find the saved objects once per scrub, including every primitive in a shared instance batch. */
  private hidePartForPreview(id: ElementId): Array<() => void> {
    const restore: Array<() => void> = [];
    for (const { object, batch } of this.nativeEntriesByElement.get(id) ?? []) {
      if (!object.visible || batch || object instanceof THREE.InstancedMesh) continue;
      object.visible = false;
      restore.push(() => { object.visible = true; });
    }
    for (const { object, index } of this.instanceSlotsByElement.get(id) ?? []) {
      if (!object.visible) continue;
      const matrix = new THREE.Matrix4();
      object.getMatrixAt(index, matrix);
      object.setMatrixAt(index, new THREE.Matrix4().makeScale(0, 0, 0));
      object.instanceMatrix.needsUpdate = true;
      restore.push(() => {
        object.setMatrixAt(index, matrix);
        object.instanceMatrix.needsUpdate = true;
      });
    }
    return restore;
  }

  private clearPoseMeshes(): void {
    disposeObject(this.positionPreviewRoot);
    this.positionPreviewRoot.clear();
  }

  private clearPositionPreview(refreshCaps = true): void {
    if (!this.positionPreview) return;
    for (const restore of this.positionPreview.restore) restore();
    this.positionPreview = null;
    this.clearPoseMeshes();
    if (refreshCaps) this.syncCropCaps();
    this.invalidateShadows();
  }


  /** Draw historical outlines & translucent ghosts outside live batches, picking, extents and placement previews. */
  setRedlineComparison(sides: { readonly before: readonly Solid[]; readonly after: readonly Solid[] } | null): void {
    for (const [root, solids, lineMat, fillMat, order] of [
      [this.redlineBeforeRoot, sides?.before, this.palette.redlineBefore, this.palette.redlineBeforeFill, 20],
      [this.redlineAfterRoot, sides?.after, this.palette.redlineAfter, this.palette.redlineAfterFill, 21],
    ] as const) {
      disposeObject(root);
      root.clear();
      for (const solid of solids ?? []) {
        const body = solidGeometry(solid);
        const mesh = new THREE.Mesh(body, fillMat);
        placeSolid(mesh, solid);
        mesh.userData.redlineElementId = solid.elementId;
        mesh.renderOrder = order - 2;
        root.add(mesh);
        const line = new THREE.LineSegments(new THREE.EdgesGeometry(body, 30), lineMat);
        placeSolid(line, solid);
        line.computeLineDistances();
        line.renderOrder = order;
        root.add(line);
      }
    }
  }

  /** Fit both sides of the displayed comparison, including additions outside the saved model.
   * A partial overlay cannot confirm a request to review every proposed part. */
  async frameRedlineComparison(proposedIds: readonly string[]): Promise<boolean> {
    const canvas = this.renderer.domElement;
    const ready = () => canvas.isConnected && canvas.clientWidth > 0 && canvas.clientHeight > 0 && !this.renderer.getContext().isContextLost();
    if (!ready() || !proposedIds.length) return false;
    const missing = new Set(proposedIds);
    for (const child of this.redlineAfterRoot.children) {
      const id: unknown = child.userData.redlineElementId;
      if (typeof id === "string") missing.delete(id);
    }
    if (missing.size) return false;
    const box = new THREE.Box3().setFromObject(this.redlineAfterRoot).expandByObject(this.redlineBeforeRoot);
    if (box.isEmpty() || ![...box.min.toArray(), ...box.max.toArray()].every(Number.isFinite)) return false;
    await this.frame(box.expandByScalar(1.5), false);
    return ready();
  }

  /** Showing another side only changes outline visibility, not model geometry or the camera. */
  setRedlineComparisonSide(side: "both" | "before" | "after"): void {
    this.redlineBeforeRoot.visible = side !== "after";
    this.redlineAfterRoot.visible = side !== "before";
  }

  /**
   * Pre-highlight what the pointer would select (the piece, or its run, branch
   * or system after Tab). Cost follows the highlighted pieces, not the model.
   */
  setHighlight(ids: ReadonlySet<string> | null) {
    this.highlightIds = ids && ids.size > 0 ? ids : null;
    this.drawHighlight();
  }

  /**
   * The hover overlay, minus what is already selected: a selected run, branch
   * or system (or piece) keeps the selection colour while the pointer is on it,
   * so it is plain what a click selected.
   */
  private drawHighlight() {
    const ids = this.highlightIds;
    const selected = this.selected?.source === "native" ? this.selected.elementId : null;
    const shown = ids ? new Set([...ids].filter((id) => id !== selected && !this.groupIds?.has(id))) : null;
    this.drawOverlay(this.highlightRoot, shown && shown.size > 0 ? shown : null, this.palette.hover);
  }

  /** While routing, mark the face the route would join: an open end to continue, or where a tap would be cut. null clears it. */
  setRouteJoin(model: ModelState | null, join: RouteJoin | null, levelElevationMm = 0) {
    for (const child of [...this.joinRoot.children]) {
      this.joinRoot.remove(child);
      disposeObject(child);
    }
    if (!model || !join) return;
    for (const s of routeJoinSolids(model, join, levelElevationMm)) {
      const geometry = solidGeometry(s);
      const mesh = outlineOf(geometry, this.palette.hover);
      placeSolid(mesh, s);
      this.joinRoot.add(mesh);
    }
  }

  /** Reveal one visible object through occluders. Keep picking, selection, and model materials intact. */
  setXrayOverlay(id: string | null): void {
    this.xrayId = id;
    this.drawOverlay(this.xrayRoot, id ? new Set([id]) : null, this.palette.xray);
    this.renderDirty = true;
  }

  /** Show a selected group (a run, branch, system or box selection). null clears it. */
  setGroupSelection(ids: ReadonlySet<string> | null) {
    this.groupIds = ids && ids.size > 0 ? ids : null;
    this.drawOverlay(this.groupRoot, this.groupIds, this.palette.groupSelected);
    this.drawHighlight();
  }

  /**
   * Focus/X-ray isolate a set of elements: softly ghosts all non-focused model
   * and linked geometry (`opacity: 0.14`, `depthWrite: false`) while keeping
   * the focused elements brightly highlighted and outlined on top. Pass `null`
   * to restore normal shading losslessly.
   */
  setFocusIsolation(ids: ReadonlySet<string> | null) {
    const next = ids && ids.size > 0 ? new Set(ids) : null;
    const dimMat = (mat: THREE.Material) => {
      if (!("opacity" in mat) || typeof mat.opacity !== "number") return;
      if (!this.focusSavedMaterials.has(mat)) {
        this.focusSavedMaterials.set(mat, {
          transparent: Boolean(mat.transparent),
          opacity: mat.opacity,
          depthWrite: Boolean(mat.depthWrite),
        });
      }
      mat.transparent = true;
      mat.opacity = 0.14;
      mat.depthWrite = false;
      mat.needsUpdate = true;
    };
    const restoreAll = () => {
      for (const [mat, saved] of this.focusSavedMaterials.entries()) {
        mat.transparent = saved.transparent;
        mat.opacity = saved.opacity;
        mat.depthWrite = saved.depthWrite;
        mat.needsUpdate = true;
      }
      this.focusSavedMaterials.clear();
    };
    if (!next) {
      restoreAll();
      this.palette.edge.visible = this.visualStyle === "hidden_line" || this.visualStyle === "shaded_edges";
      this.syncCropCaps();
      return;
    }
    for (const entry of this.materials.values()) dimMat(entry.material);
    for (const entry of this.toneMaterials.values()) dimMat(entry.material);
    this.referenceRoot.traverse((o) => {
      if (!isMesh(o)) return;
      for (const mat of Array.isArray(o.material) ? o.material : [o.material]) {
        if (mat) dimMat(mat);
      }
    });
    this.palette.edge.visible = true;
    this.syncCropCaps();
    this.setGroupSelection(next);
  }

  /** Smoothly frame the 3D camera around the given authored element ids (padded for context). Returns true if any solid matched. */
  async frameElements(ids: readonly string[], animate = true): Promise<boolean> {
    const box = new THREE.Box3();
    const tmp = new THREE.Box3();
    for (const id of ids) {
      for (const s of this.solidsById.get(id) ?? []) {
        const geo = solidGeometry(s);
        const mesh = new THREE.Mesh(geo);
        placeSolid(mesh, s);
        mesh.updateMatrixWorld(true);
        tmp.setFromObject(mesh);
        if (!tmp.isEmpty()) box.union(tmp);
        geo.dispose();
      }
    }
    if (box.isEmpty()) return false;
    box.expandByScalar(1.5);
    await this.frame(box, animate);
    return true;
  }

  private drawOverlay(root: THREE.Group, ids: ReadonlySet<string> | null, look: HighlightLook) {
    for (const child of [...root.children]) {
      root.remove(child);
      disposeObject(child);
    }
    if (!ids) return;
    for (const id of ids) {
      if (this.hiddenElements.has(id)) continue;
      for (const s of this.solidsById.get(id) ?? []) {
        if (this.hiddenGroups.has(s.group)) continue;
        const rawGeo = solidGeometry(s);
        // Push overlay geometry 2.2 mm outward along face normals so hover/selection never z-fights with batched meshes.
        const geometry = inflateAlongNormals(rawGeo, 0.0022);
        rawGeo.dispose();
        const mesh = outlineOf(geometry, look);
        placeSolid(mesh, s);
        root.add(mesh);
      }
    }
  }

  /** Each authored element's box on screen, in client pixels (for window / crossing selection). */
  authoredScreenBoxes(): Map<string, ScreenRect> {
    const camera = this.camera();
    camera.updateMatrixWorld();
    const rect = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector3();
    const planes = this.renderer.clippingPlanes;
    const solids = planes.length === 0 ? this.lastSolids : this.lastSolids.filter((s) => keptByPlanes(planes, v.set(s.center[0], s.center[1], s.center[2])));
    return screenBoxes(solids.filter((s) => !this.hiddenGroups.has(s.group) && !this.hiddenElements.has(s.elementId)), (x, y, z) => {
      v.set(x, y, z).project(camera);
      if (v.z > 1 || v.z < -1) return null;
      return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
    });
  }

  /** One authored element's box on screen, in client pixels, read from its own solids only; null when it isn't drawn. */
  elementScreenBox(elementId: string): ScreenRect | null {
    if (this.hiddenElements.has(elementId)) return null;
    const camera = this.camera();
    camera.updateMatrixWorld();
    const rect = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector3();
    const planes = this.renderer.clippingPlanes;
    const solids = (this.solidsById.get(elementId) ?? []).filter((s) => !this.hiddenGroups.has(s.group) && (planes.length === 0 || keptByPlanes(planes, v.set(s.center[0], s.center[1], s.center[2]))));
    if (solids.length === 0) return null;
    const boxes = screenBoxes(solids, (x, y, z) => {
      v.set(x, y, z).project(camera);
      if (v.z > 1 || v.z < -1) return null;
      return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
    });
    return boxes.get(elementId) ?? null;
  }

  /** In plan, the cut never hides new work: raise it above what was just drawn (its top, scene metres). */
  private keepInPlanCut(workTopM: number) {
    if (this.mode !== "plan" || !this.cutPlane) return;
    const top = workTopM + 0.3;
    if (top <= this.cutPlane.constant) return;
    this.cutPlane.constant = top;
    this.applyClipping();
  }

  setGroupVisible(group: RenderGroup, visible: boolean) {
    if (visible) this.hiddenGroups.delete(group);
    else this.hiddenGroups.add(group);
    const model = this.lastAuthored?.view;
    if (model && this.travelGhostSelection) {
      this.clearTravelGhost();
      this.refreshTravelGhost(model);
    }
  }

  /** Use each water body's depth for transmission, including on instanced rectangular slabs. */
  private waterDepthM(s: Solid): number | undefined {
    return this.visualStyle === "realistic" && s.group === "slab" && s.materialId && materialIn(this.lastAuthored?.view.elements, s.materialId)?.pattern === "water" ? s.size[1] : undefined;
  }

  /**
   * One material per group, system colour, physical mode, and material id (so
   * instancing & wall batching still share materials). An add-on's material
   * resolves by id; a model's own project material (a catalog record) is read
   * from the drawn model and keyed by its definition too, so editing it redraws.
   */
  private material(group: RenderGroup, tint?: number, materialId?: string, depthM?: number): THREE.MeshStandardMaterial {
    const physical = this.visualStyle === "realistic";
    const matDef = materialIn(this.lastAuthored?.view.elements, materialId);
    const own = matDef && isProjectAssetRef(matDef.id) ? matDef : null;
    const key = `${group}:${tint ?? ""}:${materialId ?? ""}:${physical ? "p" : "s"}:${depthM ?? ""}${own ? `:${materialFingerprint(own)}` : ""}`;
    let entry = this.materials.get(key);
    if (!entry) {
      const style = GROUP_STYLE[group];
      const matColor = matDef ? (parseHexColor(matDef.color) ?? style.color) : style.color;
      const color = tint ?? matColor;
      const roughness = matDef?.roughness ?? style.roughness;
      const metalness = matDef?.metalness ?? style.metalness;
      const opacity = matDef?.opacity ?? style.opacity;
      const mat = buildPbrMaterial({
        group,
        color,
        roughness,
        metalness,
        ...(opacity !== undefined ? { opacity } : {}),
        ...(matDef ? { matDef } : {}),
        ...(materialId ? { materialId } : {}),
        physical,
        ...(depthM !== undefined ? { depthM } : {}),
        doubleSide: group === "duct" || group === "duct_fitting" || group === "pipe" || group === "insulation",
        // Push coplanar slab edges and roof/column faces subtly behind exterior wall cladding so flush wall-to-slab/parapet joints never z-fight.
        ...(group === "slab"
          ? { polygonOffset: { factor: 2, units: 2 } }
          : group === "structure"
            ? { polygonOffset: { factor: 1, units: 1 } }
            : {}),
        onTextureLoaded: () => {
          this.renderDirty = true;
        },
      });
      entry = { group, material: mat, ...(tint !== undefined ? { tint } : matDef ? { tint: color } : {}) };
      this.styleMaterial(entry);
      this.materials.set(key, entry);
    }
    return entry.material;
  }

  /**
   * How the model draws, as a drawing view sets it: wireframe (triangle
   * edges only), hidden line (white surfaces with their edges, so nearer
   * surfaces hide what is behind), shaded (colour, no edges) or shaded with
   * edges (the default). Linked models follow wireframe; their colours stay.
   */
  /** Applies new theme colors in place (selection, edges, backgrounds, axes, fixture symbols). */
  setColors(colors: Partial<ViewerColors>) {
    this.palette.apply(colors);
    this.cropOutline.setColor(this.palette.css("selectionOutline"));
    // Swap the arrows' mesh, keeping the group's position, scale and visibility.
    for (const child of [...this.origin.children]) {
      this.origin.remove(child);
      disposeObject(child);
      if (child instanceof THREE.Mesh && child.material instanceof THREE.Material) child.material.dispose();
    }
    for (const child of [...buildArrows(this.palette.axes).children]) this.origin.add(child);
    for (const child of [...this.originAxes.children]) {
      this.originAxes.remove(child);
      disposeObject(child);
    }
    for (const child of [...buildDepthAwareAxisLines(this.palette.axes).children]) this.originAxes.add(child);
    if (this.markerMaterials) {
      // Sprites keep their material; only the drawn symbol changes.
      const outline = this.palette.css("edges");
      const fills: [THREE.SpriteMaterial, string][] = [[this.markerMaterials.normal, "#f5c542"], [this.markerMaterials.selected, this.palette.css("selection")]];
      for (const [material, fill] of fills) {
        material.map?.dispose();
        material.map = markerTexture(fill, outline);
        material.needsUpdate = true;
      }
    }
  }

  get colors(): ViewerColors {
    return this.palette.colors;
  }

  private setWalkColliderVisible(object: THREE.Object3D, visible: boolean): boolean {
    if (object.visible === visible) return false;
    object.visible = visible;
    this.gameWalk?.invalidateColliders();
    return true;
  }

  setVisualStyle(style: ViewerVisualStyle) {
    if (style === this.visualStyle) return;
    const wasRealistic = this.visualStyle === "realistic";
    this.visualStyle = style;
    const nowRealistic = style === "realistic";
    for (const entry of this.materials.values()) this.styleMaterial(entry);
    for (const entry of this.toneMaterials.values()) this.styleToneMaterial(entry);
    this.palette.edge.visible = style === "hidden_line" || style === "shaded_edges";
    this.styleReferences(this.referenceRoot);
    const showVisualAssets = style !== "wireframe" && style !== "hidden_line";
    this.visualAssetRoot.visible = showVisualAssets;
    for (const fallbacks of this.visualFallbackMeshes.values()) {
      for (const obj of fallbacks) this.setWalkColliderVisible(obj, !showVisualAssets);
    }
    this.renderDirty = true;
    if (wasRealistic !== nowRealistic && this.lastAuthored) {
      this.setAuthored(this.lastAuthored.accepted, this.lastAuthored.view);
    } else this.syncCropCaps();
    this.syncRealisticPipeline();
  }

  getVisualStyle(): ViewerVisualStyle {
    return this.visualStyle;
  }

  /** Apply a custom `RenderStyleDef` (from `viewer.render_style` or host) for realistic mode; `null` reverts to built-in `DEFAULT_REALISTIC_RENDER_STYLE`. */
  setRenderStyle(style: RenderStyleDef | null): void {
    this.realisticStyle = style;
    this.renderDirty = true;
    if (style?.progressiveStudio !== undefined) {
      this.progressiveStudioOn = Boolean(style.progressiveStudio);
    }
    this.syncRealisticPipeline();
  }

  getRenderStyle(): RenderStyleDef | null {
    return this.realisticStyle;
  }

  /** Select a pluggable `RenderBackend` registered via `registerRenderBackend(id, factory)`, or `null` for built-in realistic/studio backends. */
  setRenderBackend(backendId: string | null): void {
    if (this.customRenderBackendId === backendId) return;
    this.customRenderBackendId = backendId;
    this.renderDirty = true;
    this.syncRealisticPipeline();
  }

  /** Toggle progressive Halton-jittered multi-sample studio refinement while the camera rests in `"realistic"` style. */
  setProgressiveStudio(enabled: boolean): void {
    if (this.progressiveStudioOn === enabled) return;
    this.progressiveStudioOn = enabled;
    this.renderDirty = true;
    this.syncRealisticPipeline();
  }

  progressiveStudio(): boolean {
    return this.progressiveStudioOn;
  }

  /** Current progressive accumulation status (`samples`, `targetSamples`, `converged`). */
  renderProgress(): RenderBackendProgress {
    return this.activeBackend?.progress() ?? { samples: 0, targetSamples: 0, converged: true };
  }

  /** Export the live 3D model (native geometry + mounted visual GLB assets) to a clean binary `.glb` for Blender / Unreal Engine / USD pipelines. */
  async exportGlb(): Promise<Uint8Array> {
    const mod = await this.loadRealisticModule();
    return mod.exportThreeSceneToGlb(this.scene);
  }

  /** Apply an interpolated camera pose (eyeMm, targetMm, fovDeg, and optional atmosphere) immediately for flythrough preview. */
  async previewCameraPose(pose: SampledCameraPose): Promise<void> {
    if (this.disposed) return;
    if (this.mode !== "3d") this.setMode("3d");
    const cam: View3dCamera = {
      eye: pose.eyeMm,
      target: pose.targetMm,
      up: { x: 0, y: 0, z: 1 },
      fovDeg: pose.fovDeg,
      orthoHeightMm: cameraPoseHeightMm(pose),
    };
    await this.setCamera3d(cam, false);
    if (pose.atmosphere) {
      this.setAtmosphere(atmosphereStateFromView(pose.atmosphere));
    }
    this.renderDirty = true;
  }

  /**
   * Render and encode a deterministic high-resolution still image (PNG, JPEG, WebP, or 16-bit HDR EXR)
   * using either realtime PBR or progressive studio/path-traced multi-sample accumulation.
   */
  async captureStill(
    spec: Partial<StillRenderSpec>,
    opts?: { readonly onProgress?: (p: StillCaptureProgress) => void; readonly signal?: AbortSignal },
  ): Promise<StillCaptureResult> {
    const mod = await this.loadRealisticModule();
    if (!this.realisticStyle) {
      this.realisticStyle = mod.DEFAULT_REALISTIC_RENDER_STYLE;
    }
    const prevStyle = this.visualStyle;
    const prevMode = this.mode;
    const prevAtmosphere = this.atmosphere;
    if (this.mode !== "3d") this.setMode("3d");
    if (this.visualStyle !== "realistic") this.setVisualStyle("realistic");

    const applyBackendAsync = async (backendId: string | null) => {
      const targetId = backendId ?? "viewer.realistic";
      if (targetId === "viewer.pathtracer") {
        await this.loadPathTracerModule();
      }
      this.customRenderBackendId = backendId;
      this.activeBackend?.dispose();
      const factory = renderBackendFactory(targetId);
      this.activeBackend = factory
        ? factory(this.renderer, this.scene)
        : targetId === "viewer.studio"
          ? new mod.StudioAccumulationBackend(this.renderer, this.scene)
          : new mod.RealisticPostProcessBackend(this.renderer, this.scene);
      this.activeBackendId = targetId;
      const { width, height } = this.size();
      this.activeBackend.resize(width, height, this.renderer.getPixelRatio());
    };

    try {
      return await captureViewerStill(
        {
          renderer: this.renderer,
          scene: this.scene,
          camera: this.camera(),
          getSize: () => {
            const { width, height } = this.size();
            return { width, height, pixelRatio: this.renderer.getPixelRatio() };
          },
          setSize: (width, height, pixelRatio = 1) => {
            this.renderer.setPixelRatio(pixelRatio);
            this.renderer.setSize(width, height, false);
            const cam = this.camera();
            if (cam instanceof THREE.PerspectiveCamera) {
              cam.aspect = width / Math.max(1, height);
              cam.updateProjectionMatrix();
            }
            this.activeBackend?.resize(width, height, pixelRatio);
          },
          renderSingleFrame: (frameOpts) => {
            const cam = this.camera();
            const sz = this.renderer.getSize(new THREE.Vector2());
            const style = this.resolveEffectiveRealisticStyle(this.realisticStyle ?? mod.DEFAULT_REALISTIC_RENDER_STYLE);
            if (this.sunCsm?.isActive()) this.sunCsm.update();
            const handled = this.activeBackend?.render({
              renderer: this.renderer,
              scene: this.scene,
              camera: cam,
              width: sz.x,
              height: sz.y,
              pixelRatio: this.renderer.getPixelRatio(),
              style,
              quality: "high",
              dirty: frameOpts?.dirty ?? false,
            });
            if (!handled) {
              this.renderer.render(this.scene, cam);
            }
          },
          getBackendId: () => this.customRenderBackendId,
          applyBackend: applyBackendAsync,
          setBackendTargetSamples: (samples) => {
            const b = this.activeBackend as { setTargetSamples?: (n: number) => void } | null;
            b?.setTargetSamples?.(samples);
          },
          resetAccumulation: () => {
            this.activeBackend?.resetAccumulation();
          },
          getCameraPose: () => {
            const c = this.camera3dState();
            return c ? { eyeMm: c.eye, targetMm: c.target, fovDeg: c.fovDeg } : null;
          },
          applyCameraPose: async (pose) => {
            const cur = this.camera3dState();
            await this.setCamera3d(
              {
                eye: pose.eyeMm,
                target: pose.targetMm,
                up: { x: 0, y: 0, z: 1 },
                fovDeg: pose.fovDeg ?? cur?.fovDeg ?? 45,
                orthoHeightMm: cur?.orthoHeightMm ?? 12_000,
              },
              false,
            );
          },
          getAtmosphere: () => viewAtmosphereFromState(this.atmosphere),
          applyAtmosphere: (atm: ViewAtmosphere | undefined) => {
            if (atm) this.setAtmosphere(atmosphereStateFromView(atm));
          },
        },
        spec,
        opts,
      );
    } finally {
      this.setAtmosphere(prevAtmosphere);
      if (prevStyle !== this.visualStyle) this.setVisualStyle(prevStyle);
      if (prevMode !== this.mode) this.setMode(prevMode);
      const { width, height } = this.size();
      this.renderer.setSize(width, height, false);
      this.activeBackend?.resize(width, height, this.renderer.getPixelRatio());
      this.renderDirty = true;
    }
  }

  /** Record a smooth multi-keyframe camera flythrough as WebM video or PNG frame sequence. */
  async recordFlythrough(
    path: CameraPath,
    opts?: {
      readonly mode?: "auto" | "video" | "frames";
      readonly width?: number;
      readonly height?: number;
      readonly onProgress?: (p: FlythroughProgress) => void;
      readonly signal?: AbortSignal;
      /** PNG frames mode: take each frame as it renders instead of keeping all of them in the result. */
      readonly onFrame?: (frame: FlythroughFrame) => void | Promise<void>;
    },
  ): Promise<FlythroughResult> {
    return this.withFlythroughHost((host) => recordCameraFlythrough(host, path, opts));
  }

  /**
   * Record a saved presentation flythrough (`ViewProps.flythrough`): camera
   * moves and holds, captions and title cards burned into every frame, and the
   * soundtrack mixed into the WebM when it loads (`soundtrackProblem` says why not).
   */
  async recordFlythroughStoryboard(
    flythrough: Flythrough,
    opts?: {
      readonly mode?: "auto" | "video" | "frames";
      readonly width?: number;
      readonly height?: number;
      readonly onProgress?: (p: FlythroughProgress) => void;
      readonly signal?: AbortSignal;
      readonly soundtrackBaseUrl?: string;
      /** PNG frames mode: take each frame as it renders instead of keeping all of them in the result. */
      readonly onFrame?: (frame: FlythroughFrame) => void | Promise<void>;
    },
  ): Promise<FlythroughStoryboardResult> {
    return this.withFlythroughHost((host) => recordFlythroughStoryboard(host, flythrough, opts));
  }

  private async withFlythroughHost<T>(record: (host: FlythroughHost) => Promise<T>): Promise<T> {
    const prevAtmosphere = this.atmosphere;
    const prevMode = this.mode;
    if (this.mode !== "3d") this.setMode("3d");
    try {
      return await record(
        {
          getCanvas: () => this.renderer.domElement,
          getSize: () => {
            const { width, height } = this.size();
            return { width, height, pixelRatio: this.renderer.getPixelRatio() };
          },
          setSize: (width, height, pixelRatio) => {
            if (pixelRatio !== undefined) this.renderer.setPixelRatio(pixelRatio);
            this.renderer.setSize(width, height, false);
            const cam = this.camera();
            if (cam instanceof THREE.PerspectiveCamera) {
              cam.aspect = width / Math.max(1, height);
              cam.updateProjectionMatrix();
            }
            this.activeBackend?.resize(width, height, this.renderer.getPixelRatio());
          },
          getCameraPose: () => {
            const c = this.camera3dState();
            return c ? { eyeMm: c.eye, targetMm: c.target, fovDeg: c.fovDeg } : null;
          },
          applyCameraPose: async (pose) => {
            await this.previewCameraPose(pose);
          },
          getAtmosphere: () => viewAtmosphereFromState(this.atmosphere),
          applyAtmosphere: (atm) => {
            if (atm) this.setAtmosphere(atmosphereStateFromView(atm));
          },
          renderFrame: () => {
            const cam = this.camera();
            const sz = this.renderer.getSize(new THREE.Vector2());
            if (this.mode === "3d" && this.visualStyle === "realistic" && this.activeBackend && this.realisticStyle) {
              if (this.sunCsm?.isActive()) this.sunCsm.update();
              const handled = this.activeBackend.render({
                renderer: this.renderer,
                scene: this.scene,
                camera: cam,
                width: sz.x,
                height: sz.y,
                pixelRatio: this.renderer.getPixelRatio(),
                style: this.resolveEffectiveRealisticStyle(this.realisticStyle),
                quality: this.renderQuality,
                dirty: true,
              });
              if (handled) return;
            }
            this.renderer.render(this.scene, cam);
          },
        },
      );
    } finally {
      this.setAtmosphere(prevAtmosphere);
      if (prevMode !== this.mode) this.setMode(prevMode);
      const { width, height } = this.size();
      this.renderer.setSize(width, height, false);
      this.activeBackend?.resize(width, height, this.renderer.getPixelRatio());
      this.renderDirty = true;
    }
  }

  private loadRealisticModule(): Promise<typeof import("./realistic-pipeline")> {
    if (!this.realisticModulePromise) {
      this.realisticModulePromise = import("./realistic-pipeline").catch((err: unknown) => {
        // Kept, one dropped download would fail every later export and render until a reload.
        this.realisticModulePromise = null;
        throw err;
      });
    }
    return this.realisticModulePromise;
  }

  private loadPathTracerModule(): Promise<typeof import("./pathtracer-backend")> {
    if (!this.pathTracerModulePromise) {
      this.pathTracerModulePromise = import("./pathtracer-backend");
    }
    return this.pathTracerModulePromise;
  }

  private ensureVisualAssetManager(mod: typeof import("./visual-assets")): VisualAssetManager {
    if (!this.visualAssetManager) {
      this.visualAssetManager = new mod.VisualAssetManager();
      this.visualAssetManager.configureDecoders(this.renderer, this.options.visualAssetDecoderConfig);
      this.siteContextRenderer?.setAssetManager(this.visualAssetManager);
    }
    return this.visualAssetManager;
  }

  private loadVisualAssetModule(): Promise<typeof import("./visual-assets")> {
    if (!this.visualAssetModulePromise) {
      this.visualAssetModulePromise = import("./visual-assets");
    }
    return this.visualAssetModulePromise;
  }

  /**
   * The one place the viewer turns the single sun's shadow on or off. While
   * cascaded shadow maps carry the sun, only the cascade lights may cast
   * directional shadows (three's CSM shader sizes `CSM_cascades` by the
   * cascade count), so the sun stays shadowless until CSM lets go of it.
   */
  private setSunCastShadow(on: boolean): void {
    if (!this.sunLight) return;
    this.sunLight.castShadow = on && !(this.sunCsm?.isActive() ?? false);
  }

  private patchSceneMaterialsForCsm(): void {
    const csm = this.sunCsm;
    if (!csm || !csm.isActive()) return;
    for (const entry of this.materials.values()) csm.setupMaterial(entry.material);
    this.visualAssetRoot.traverse((obj) => {
      if (!isMesh(obj)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) csm.setupMaterial(m);
    });
    this.siteContextRenderer?.group.traverse((obj) => {
      if (!isMesh(obj)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) csm.setupMaterial(m);
    });
  }

  private resolveEffectiveRealisticStyle(base: RenderStyleDef): RenderStyleDef {
    const atm = this.atmosphere;
    let environment = base.environment;
    let environmentMapUri = base.environmentMapUri;
    if (atm.hdriMode === "auto") {
      environment = "sky";
      environmentMapUri = undefined;
    } else if (atm.hdriMode === "studio") {
      environment = "hdri";
      environmentMapUri = "preset:studio";
    } else if (atm.hdriMode === "overcast") {
      environment = "hdri";
      environmentMapUri = "preset:overcast";
    } else if (atm.hdriMode === "golden_hour") {
      environment = "hdri";
      environmentMapUri = "preset:golden_hour";
    } else if (atm.hdriMode === "custom" && atm.hdriUri) {
      environment = "hdri";
      environmentMapUri = atm.hdriUri;
    }
    return {
      ...base,
      environment,
      environmentMapUri,
      ...(atm.hdriMode !== "auto" || atm.hdriIntensity !== 1 ? { environmentIntensity: atm.hdriIntensity } : {}),
      ...(atm.hdriRotationDeg !== 0 ? { environmentRotationDeg: atm.hdriRotationDeg } : {}),
      environmentAsBackground: atm.hdriAsBackground,
      shadows: {
        ...base.shadows,
        maxSpotShadows: atm.interiorSpotShadows === false ? 0 : (base.shadows?.maxSpotShadows ?? (this.renderQuality === "high" ? 3 : 2)),
      },
    };
  }

  /** Mode gates the parent groups. Each site layer keeps its own visibility choice. */
  private sync3dLayerVisibility(): void {
    const show = this.mode === "3d";
    if (this.siteContextRenderer) this.siteContextRenderer.group.visible = show;
    if (this.surfaceDecalRenderer) this.surfaceDecalRenderer.group.visible = show;
    if (this.planarReflectionController) this.planarReflectionController.group.visible = show;
  }

  private syncRealisticPipeline(): void {
    const active = this.mode === "3d" && this.visualStyle === "realistic" && !this.disposed;
    this.sync3dLayerVisibility();
    if (!active) {
      const hadCsm = this.sunCsm?.isActive() ?? false;
      if (this.sunCsm) {
        this.sunCsm.dispose();
        this.sunCsm = null;
      }
      this.lightingController?.setSunDrivenByCsm(false);
      if (this.physicalSky || hadCsm) {
        this.physicalSky?.setVisible(false);
        this.applyCurrentAtmosphereLighting();
      }
      this.lightingController?.setRealisticOptions({ maxSpotShadows: 0, iesProjection: false, directionalShadowCount: 1 });
      this.activeBackend?.resetAccumulation();
      return;
    }
    void this.loadRealisticModule().then(async (mod) => {
      if (this.disposed || this.mode !== "3d" || this.visualStyle !== "realistic") return;
      if (!this.realisticStyle) {
        this.realisticStyle = mod.DEFAULT_REALISTIC_RENDER_STYLE;
      }
      const style = this.resolveEffectiveRealisticStyle(this.realisticStyle);
      const desiredId = this.customRenderBackendId ?? (this.progressiveStudioOn || style.progressiveStudio ? "viewer.studio" : "viewer.realistic");
      if (desiredId === "viewer.pathtracer" && !renderBackendFactory(desiredId)) {
        await this.loadPathTracerModule();
        if (this.disposed || this.mode !== "3d" || this.visualStyle !== "realistic") return;
      }
      if (this.activeBackendId !== desiredId || !this.activeBackend) {
        this.activeBackend?.dispose();
        const factory = renderBackendFactory(desiredId);
        this.activeBackend = factory
          ? factory(this.renderer, this.scene)
          : desiredId === "viewer.studio"
            ? new mod.StudioAccumulationBackend(this.renderer, this.scene)
            : new mod.RealisticPostProcessBackend(this.renderer, this.scene);
        this.activeBackendId = desiredId;
        const { width, height } = this.size();
        this.activeBackend.resize(width, height, this.renderer.getPixelRatio());
      }
      if (!this.physicalSky) {
        this.physicalSky = new mod.PhysicalSkyController();
      }
      const cfg = this.lightingController?.getConfig() ?? SCENE_LIGHTING_PRESETS.noon;
      this.physicalSky.sync(this.renderer, this.scene, cfg, style, () => {
        if (this.disposed) return;
        this.activeBackend?.resetAccumulation();
        this.renderDirty = true;
      });

      const maxTextures = this.renderer.capabilities?.maxTextures ?? 16;
      const csmCfg = mod.resolveCsmConfig({
        enabled: style.shadows?.csm !== false && this.shadowsEnabled && cfg.sunShadows && cfg.sunIntensity > 0.05,
        cascades: style.shadows?.csmCascades,
        maxFarM: style.shadows?.csmMaxFarM,
        quality: this.renderQuality,
        isPerspective: this.projection === "perspective",
        maxTextures,
      });

      let csmActive = false;
      if (csmCfg.active) {
        if (!this.sunCsm) this.sunCsm = new mod.SunCsmController();
        const az = (cfg.sunAzimuthDeg * Math.PI) / 180;
        const el = (Math.max(4, Math.min(85, cfg.sunElevationDeg)) * Math.PI) / 180;
        const horiz = Math.cos(el);
        this.csmSunDirScratch.set(Math.cos(az) * horiz, Math.sin(el), Math.sin(az) * horiz).normalize();
        csmActive = this.sunCsm.sync({
          scene: this.scene,
          camera: this.perspective,
          sunDirection: this.csmSunDirScratch,
          sunColorHex: cfg.sunColorHex,
          sunIntensity: cfg.sunIntensity,
          cascades: csmCfg.cascades,
          maxFarM: csmCfg.maxFarM,
          shadowMapSize: csmCfg.shadowMapSize,
          enabled: true,
          replacesLights: this.sunLight ? [this.sunLight] : [],
        });
        // The cascades carry the sun: no re-apply may give the single sun its shadow back.
        this.lightingController?.setSunDrivenByCsm(csmActive);
        if (csmActive) {
          this.patchSceneMaterialsForCsm();
        }
      } else if (this.sunCsm) {
        this.sunCsm.dispose();
        this.sunCsm = null;
        this.lightingController?.setSunDrivenByCsm(false);
        if (this.sunLight) {
          this.sunLight.intensity = cfg.sunIntensity;
          this.sunLight.castShadow = this.shadowsEnabled && cfg.sunShadows && this.renderQuality !== "draft";
        }
      }

      this.lightingController?.setRealisticOptions({
        maxTextures,
        directionalShadowCount: csmActive ? (this.sunCsm?.cascadeCount() ?? csmCfg.cascades) : 1,
        maxSpotShadows: this.renderQuality === "draft" ? 0 : (style.shadows?.maxSpotShadows ?? (this.renderQuality === "high" ? 3 : 2)),
        iesProjection: style.shadows?.iesProjection ?? true,
        maxIesSpotMaps: this.renderQuality === "draft" ? 0 : 2,
      });
      this.activeBackend.resetAccumulation();
      this.renderDirty = true;
    }).catch((err: unknown) => {
      console.error("[ModelViewer3D] failed to initialize realistic pipeline", err);
    });
  }

  private styleMaterial(entry: { group: RenderGroup; tint?: number; material: THREE.MeshStandardMaterial }) {
    const m = entry.material;
    m.wireframe = this.visualStyle === "wireframe";
    const surfaceColor = typeof m.userData.surfaceColor === "number" ? m.userData.surfaceColor : undefined;
    m.color.set(this.visualStyle === "hidden_line" || m.map ? 0xffffff : (surfaceColor ?? entry.tint ?? GROUP_STYLE[entry.group].color));
    m.needsUpdate = true;
  }

  private styleReferences(root: THREE.Object3D) {
    const wire = this.visualStyle === "wireframe";
    root.traverse((o) => {
      if (!isMesh(o)) return;
      for (const mat of Array.isArray(o.material) ? o.material : [o.material]) {
        if ("wireframe" in mat && typeof mat.wireframe === "boolean" && mat.wireframe !== wire) {
          mat.wireframe = wire;
          mat.needsUpdate = true;
        }
      }
    });
  }

  private drawSolid(s: Solid, material: THREE.Material, outline: boolean, dashedEdges = false, meshes?: DrawMeshes) {
    const modelEl = this.lastAuthored?.view.elements[s.elementId];
    const uv = modelEl && this.lastAuthored ? resolveElementMaterialUvTransform(this.lastAuthored.view, modelEl) : undefined;
    // Grid UVs depend on placement and transformed textures are edited in place.
    const shared = s.shape === "mesh" && s.mesh && modelEl?.kind !== "ceiling" && (!uv || isIdentityMaterialUvTransform(uv))
      ? meshes?.body(s.mesh, () => solidGeometry(s))
      : undefined;
    const geometry = shared ?? solidGeometry(s);
    if (modelEl?.kind === "ceiling") {
      const grid = modelEl.grid ?? { spacingXMm: 1219.2, spacingYMm: 609.6 };
      // Mesh vertices are local to `s.center` (Three.js metres where kernelX = x*1000, kernelY = -z*1000);
      // convert the kernel world grid origin into mesh-local mm so 3D tile joints match the RCP and snapped devices.
      const localOrigin = {
        x: (grid.origin?.x ?? 0) - s.center[0] * 1000,
        y: (grid.origin?.y ?? 0) + s.center[2] * 1000,
      };
      applyCeilingGridUVs(geometry, { ...grid, origin: localOrigin });
    } else {
      ensureBoxUVs(geometry);
    }
    if (uv && !isIdentityMaterialUvTransform(uv)) applyMaterialUvTransform(geometry, uv);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = s.group !== "glazing" && s.group !== "mounting_plane";
    mesh.receiveShadow = true;
    placeSolid(mesh, s);
    mesh.userData.elementId = s.elementId;
    if (s.materialId !== undefined) mesh.userData.materialId = s.materialId;
    if (modelEl && this.lastAuthored?.view) {
      const refl = resolveElementPlanarReflection(this.lastAuthored.view, modelEl);
      if (refl.enabled) {
        mesh.userData.planarReflection = true;
        mesh.userData.planarReflectionOpacity = refl.opacity;
      }
    }
    if (dashedEdges) {
      const edges = new THREE.LineSegments(cleanEdgesGeometry(geometry, 30), this.dashedEdgeMaterial());
      edges.computeLineDistances();
      mesh.add(edges);
    } else if (outline) {
      const edges = shared && meshes ? meshes.outline(shared) : cleanEdgesGeometry(geometry, 30);
      mesh.add(new THREE.LineSegments(edges, this.palette.edge));
    }
    this.nativeRoot.add(mesh);
    const entry = { object: mesh, elementId: s.elementId, solids: [s] };
    this.nativeEntries.push(entry);
    this.indexNativeEntry(s.elementId, entry);

    if (s.visualAsset && s.visualAnchor) {
      const asset = s.visualAsset;
      const anchor = s.visualAnchor;
      void this.loadVisualAssetModule().then((mod) => {
        if (this.disposed || mesh.parent !== this.nativeRoot) return;
        const manager = this.ensureVisualAssetManager(mod);
        const directVals = modelEl && "values" in modelEl ? (modelEl.values as Readonly<Record<string, unknown>> | undefined) : undefined;
        const hasInstanceMatOverride = typeof directVals?.[MATERIAL_ID_KEY] === "string" || typeof directVals?.material_id === "string";
        manager.mount(
          this.visualAssetRoot,
          s.elementId,
          asset,
          { position: anchor.position, yawRad: anchor.yaw },
          () => {
            if (this.disposed || mesh.parent !== this.nativeRoot) return;
            // Only a mounted asset can replace the native solids. Remember every sibling
            // even in wireframe so switching back to shaded hides the whole fallback.
            const fallbacks = this.nativeEntriesByElement.get(s.elementId)?.map(({ object }) => object) ?? [mesh];
            this.visualFallbackMeshes.set(s.elementId, fallbacks);
            const showAsset = this.visualStyle !== "wireframe" && this.visualStyle !== "hidden_line";
            this.visualAssetRoot.visible = showAsset;
            if (showAsset) {
              for (const object of fallbacks) {
                if (this.cropCaps && object.visible) this.assetCapsDirty = true;
                this.setWalkColliderVisible(object, false);
              }
              this.patchSceneMaterialsForCsm();
            }
            this.renderDirty = true;
          },
          hasInstanceMatOverride ? material : undefined,
        );
      }).catch((err: unknown) => {
        console.error("[ModelViewer3D] failed to load visual asset", asset.uri, err);
      });
    }
  }

  private indexNativeEntry(elementId: ElementId, entry: NativeEntry): void {
    const entries = this.nativeEntriesByElement.get(elementId);
    if (entries) entries.push(entry);
    else this.nativeEntriesByElement.set(elementId, [entry]);
  }

  /** One draw per level and material. Large beam sets omit edges like the instanced boxes. */
  private drawBatch(b: MeshBatch, outline = true) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(b.positions, 3));
    geometry.setIndex(new THREE.BufferAttribute(b.indices, 1));
    geometry.computeVertexNormals();
    ensureBoxUVs(geometry);
    const mesh = new THREE.Mesh(geometry, this.material(b.group, undefined, b.materialId));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.group = b.group;
    if (outline) mesh.add(new THREE.LineSegments(cleanEdgesGeometry(geometry, 30), this.palette.edge));
    this.nativeRoot.add(mesh);
    const first = b.owners[0];
    if (first !== undefined) this.nativeEntries.push({ object: mesh, elementId: first, batch: b, solids: b.solids });
    for (const id of b.owners) this.batchedIds.add(id);
  }

  /** The element a native hit belongs to: an instance's, a batch triangle's owner, or the mesh's own. */
  private hitElementId(h: THREE.Intersection): string | null {
    if (isInstancedMesh(h.object)) return this.instanceLookup.get(h.object)?.[h.instanceId ?? -1] ?? null;
    if (h.object.userData.positionPreview === true) {
      const previewId: unknown = h.object.userData.elementId;
      return typeof previewId === "string" ? previewId : null;
    }
    const batch = this.batchOf(h.object);
    if (batch) return batchOwnerAt(batch, h.faceIndex);
    const id: unknown = h.object.userData.elementId;
    return typeof id === "string" ? id : null;
  }

  private batchOf(object: THREE.Object3D): NativeEntry["batch"] | null {
    for (const entry of this.nativeEntries) if (entry.object === object) return entry.batch ?? null;
    return null;
  }

  private drawInstanced(solids: Solid[], toneOf: (s: Solid) => string, materialFor: (s: Solid) => THREE.Material) {
    const byKey = new Map<string, Solid[]>();
    for (const s of solids) {
      const key = `${s.group}:${s.shape}:${toneOf(s)}:${s.tint ?? ""}:${s.materialId ?? ""}:${this.waterDepthM(s) ?? ""}`;
      const list = byKey.get(key) ?? [];
      list.push(s);
      byKey.set(key, list);
    }
    const dummy = new THREE.Object3D();
    for (const list of byKey.values()) {
      const first = list[0]!;
      const shape = first.shape;
      const unit = shape === "box" ? new THREE.BoxGeometry(1, 1, 1) : new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
      const mesh = new THREE.InstancedMesh(unit, materialFor(first), list.length);
      list.forEach((s, i) => {
        placeSolid(dummy, s);
        dummy.scale.set(shape === "box" ? s.size[0] : s.size[1], shape === "box" ? s.size[1] : s.size[0], shape === "box" ? s.size[2] : s.size[1]);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
      const owners = list.map((s) => s.elementId);
      this.instanceLookup.set(mesh, owners);
      this.nativeRoot.add(mesh);
      const entry = { object: mesh, elementId: list[0]!.elementId, solids: list };
      this.nativeEntries.push(entry);
      list.forEach((solid, index) => {
        const slots = this.instanceSlotsByElement.get(solid.elementId);
        const slot = { object: mesh, index };
        if (slots) slots.push(slot);
        else this.instanceSlotsByElement.set(solid.elementId, [slot]);
      });
    }
  }

  // ---------------------------------------------------------------- views

  /**
   * Plan looks straight down with everything above `cutElevationMm` removed.
   * For MEP the default cut sits just above the new ductwork so it is in the drawing.
   */
  setMode(mode: ViewMode, cutElevationMm?: number) {
    if (mode === this.mode) return;
    // Nothing to walk or drive in plan: any active 3D camera mode ends at once.
    if (mode === "plan") {
      this.releaseCameraMode();
      this.walk.stop();
    }
    const target = new THREE.Vector3();
    this.controls.getTarget(target);
    const enabled = this.controls.enabled;
    this.controls.dispose();
    this.mode = mode;
    // Include cached materials on tiles currently outside the camera frustum.
    for (const material of this.fragments.models.materials.list.values()) setReferencePlanFaces(material, mode === "plan");
    // Switching between whole-model views can reuse every authored draw.
    this.sync3dLayerVisibility();
    if (mode === "plan") {
      this.last3dTarget.copy(target);
      const work = this.authoredBox();
      const defaultCutM = this.defaultPlanCutM(work);
      const cutM = cutElevationMm !== undefined ? cutElevationMm * MM : defaultCutM;
      this.cutPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), cutM);
      this.setSunCastShadow(false);
      if (this.groundShadowPlane) this.groundShadowPlane.visible = false;
      this.lightingController?.apply(this.lightingController.getPreset(), {
        is3d: false,
        shadowsEnabled: false,
        renderQuality: this.renderQuality,
        customBackground: true,
      });
      this.scene.background = this.palette.planBackground;
      void this.setPlanCategoriesVisible(false);
      this.ortho.position.set(target.x, 200, target.z);
      this.ortho.up.copy(planUpVector(this.planUpDeg));
      this.ortho.lookAt(target.x, 0, target.z);
      this.controls = this.makeControls(this.ortho);
      const eye = this.planEye(target);
      void this.controls.setLookAt(eye.x, 200, eye.z, target.x, 0, target.z, false);
      this.controls.mouseButtons.left = CameraControls.ACTION.TRUCK;
      this.controls.touches.one = CameraControls.ACTION.TOUCH_TRUCK;
      this.controls.minPolarAngle = 0;
      this.controls.maxPolarAngle = 0;
      this.carryControlState(enabled);
    } else {
      this.cutPlane = null;
      const shadowsActive = this.shadowsEnabled && this.renderQuality !== "draft";
      this.setSunCastShadow(shadowsActive);
      if (this.groundShadowPlane) this.groundShadowPlane.visible = shadowsActive;
      this.scene.background = this.palette.background;
      if (this.lightingController) {
        this.lightingController.apply(this.lightingController.getPreset(), {
          is3d: true,
          shadowsEnabled: this.shadowsEnabled,
          renderQuality: this.renderQuality,
        });
      }
      void this.setPlanCategoriesVisible(true);
      const camera = this.camera3d();
      // An orbit point a click or a zoom chose survives a trip to plan: the 3D camera comes back as it was, orbiting that point.
      const eye = camera.position.clone();
      const ahead = eye.clone().addScaledVector(camera.getWorldDirection(new THREE.Vector3()), Math.max(eye.distanceTo(this.last3dTarget), 0.01));
      this.controls = this.makeControls(camera);
      if (this.orbitPointPinned) {
        void this.controls.setLookAt(eye.x, eye.y, eye.z, ahead.x, ahead.y, ahead.z, false);
        this.controls.update(0);
        camera.updateMatrixWorld();
        pinOrbitPoint(this.controls, this.last3dTarget);
      } else {
        void this.controls.setTarget(target.x, target.y, target.z, false);
      }
      this.carryControlState(enabled);
      void this.refreshOrbitFallback();
    }
    this.applyClipping();
    this.syncCropCaps();
    this.placeMarkers();
    this.drawPlanSymbols();
    this.drawCadUnderlays();
    for (const { model } of this.references.values()) model.useCamera(this.camera());
    void this.fragments.update(true);
  }

  /**
   * The live plan's symbol layer (`livePlanSymbols`): the plan graphics the
   * printed drawing draws for the records on the plan's levels, as lines just
   * under the cut, drawn over the model. Cleared outside plan.
   */
  private drawPlanSymbols() {
    for (const child of [...this.planSymbolRoot.children]) {
      this.planSymbolRoot.remove(child);
      if (isLineSegments(child)) child.geometry.dispose();
      // The text textures stay in `planTextTextures` (the same tags come back on the next redraw).
      if (child instanceof THREE.Sprite) child.material.dispose();
    }
    // The counts ride on the canvas so a browser check can see the plan's symbols (a door's swing, a circuit's home-run tag) without reading pixels.
    this.renderer.domElement.dataset.planSymbols = "0";
    this.renderer.domElement.dataset.planTexts = "";
    if (this.mode !== "plan" || !this.cutPlane || !this.lastAuthored) return;
    const props = this.categoryView?.props;
    const symbols = livePlanSymbols(this.lastAuthored.view, {
      levelId: props?.level ?? "",
      scale: props?.scale ?? DEFAULT_PLAN_SYMBOL_SCALE,
      detail: props?.detailLevel ?? "medium",
      levels: this.authoredLevels,
      hasBody: (id) => this.solidsById.has(id),
      hidden: (id) => this.hiddenElements.has(id),
      ...(this.categoryView ? { view: this.categoryView } : {}),
    });
    const elevationMm = this.cutPlane.constant / MM - PLAN_SYMBOL_BELOW_CUT_MM;
    this.drawPlanTexts(symbols.texts, props?.scale ?? DEFAULT_PLAN_SYMBOL_SCALE, elevationMm);
    if (symbols.segments.length === 0) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(symbolPositions(symbols.segments, elevationMm), 3));
    const lines = new THREE.LineSegments(geometry, this.palette.planLine);
    lines.renderOrder = PLAN_SYMBOL_RENDER_ORDER;
    lines.userData.planSymbols = symbols.segments.length;
    this.planSymbolRoot.add(lines);
    this.renderer.domElement.dataset.planSymbols = String(symbols.segments.length);
  }

  /** The live plan's texts (home-run tags, marks) as sprites at their printed size for the plan's scale, level, in the theme's edge colour. */
  private drawPlanTexts(texts: readonly LivePlanText[], scale: number, elevationMm: number) {
    if (texts.length === 0) return;
    const color = `#${this.palette.edge.color.getHexString()}`;
    for (const t of texts) {
      const key = `${color}|${t.text}`;
      let made = this.planTextTextures.get(key);
      if (made) {
        this.planTextTextures.delete(key);
        this.planTextTextures.set(key, made);
      } else {
        made = planTextTexture(t.text, color);
        this.planTextTextures.set(key, made);
        const maxTextures = this.deviceBudgets.viewer3dPlanTextTexturesMax;
        while (this.planTextTextures.size > maxTextures) {
          const oldest = this.planTextTextures.keys().next();
          if (oldest.done) break;
          const evicted = this.planTextTextures.get(oldest.value);
          this.planTextTextures.delete(oldest.value);
          evicted?.texture.dispose();
        }
      }
      const { texture, aspect } = made;
      const sprite = new THREE.Sprite(this.palette.adaptInk(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true })));
      const heightM = t.heightMm * scale * MM * 1.3;
      sprite.scale.set(heightM * aspect, heightM, 1);
      sprite.center.set(0, 0.5);
      const [x, y, z] = kernelToScene(t.at.x, t.at.y, elevationMm);
      sprite.position.set(x, y, z);
      sprite.renderOrder = PLAN_SYMBOL_RENDER_ORDER;
      sprite.userData.planText = t.text;
      this.planSymbolRoot.add(sprite);
    }
    this.renderer.domElement.dataset.planTexts = texts.map((t) => t.text).join("|");
  }

  /** How many plan symbol segments the live plan draws now (for tests and the status line). */
  planSymbolCount(): number {
    let n = 0;
    for (const child of this.planSymbolRoot.children) if (typeof child.userData.planSymbols === "number") n += child.userData.planSymbols;
    return n;
  }

  /**
   * 3D-placed vector CAD/PDF underlays (floor plans on levels, vertical
   * elevations/sections on reference planes or section view planes, or any 3D plane).
   * Drawn as one vertex-colored `LineSegments` batch per underlay.
   */
  private drawCadUnderlays() {
    if (!this.lastAuthored) {
      mountVectorUnderlays(this.cadUnderlayRoot, [], PLAN_SYMBOL_RENDER_ORDER + 1);
      this.renderer.domElement.dataset.cadUnderlays = "0";
      this.renderer.domElement.dataset.cadUnderlaySegments = "0";
      return;
    }
    const batches = buildVectorUnderlayBatches(this.lastAuthored.view.elements, {
      mode: this.mode,
      activeViewId: this.categoryView?.id ?? null,
      inkColorHex: `#${this.palette.edge.color.getHexString()}`,
      hidden: (id) => this.hiddenElements.has(id),
    });
    const total = mountVectorUnderlays(this.cadUnderlayRoot, batches, PLAN_SYMBOL_RENDER_ORDER + 1, (material) => this.palette.adaptInk(material));
    this.renderer.domElement.dataset.cadUnderlays = String(batches.length);
    this.renderer.domElement.dataset.cadUnderlaySegments = String(total);
  }

  /** Number of 3D vector CAD/PDF underlay segments currently mounted in the viewer. */
  cadUnderlaySegmentCount(): number {
    let n = 0;
    for (const child of this.cadUnderlayRoot.children) if (typeof child.userData.cadSegments === "number") n += child.userData.cadSegments;
    return n;
  }

  /** Floors, roofs and ceilings would paint over the plan; hide them while looking down. */
  private async setPlanCategoriesVisible(visible: boolean) {
    for (const entry of this.references.values()) await this.planCategoriesOf(entry, visible);
    await this.fragments.update(true);
    this.gameWalk?.invalidateColliders();
  }

  private async planCategoriesOf(entry: LoadedEntry, visible: boolean) {
    const items = await entry.model.getItemsOfCategories([/^IFCSLAB$/, /^IFCROOF$/, /^IFCCOVERING$/, /^IFCSITE$/]);
    const ids = Object.values(items).flat();
    if (ids.length > 0) await entry.model.setVisible(ids, visible);
    // Back in 3D, slabs return, but not the ones the view hides by category or the model has converted.
    if (visible && entry.toneHiddenIds.length > 0) await entry.model.setVisible(entry.toneHiddenIds, false);
    if (visible && entry.replacedIds?.length) await entry.model.setVisible(entry.replacedIds, false);
    await this.refreshReferencePick(entry);
  }

  getMode(): ViewMode {
    return this.mode;
  }

  /**
   * Perspective or orthographic (parallel) for the 3D view. The picture stays
   * put: the plane through the orbit point keeps its size on screen, and the
   * orbit point (the point a click set, else the middle of the model) stays the pivot.
   * In plan it is remembered for the next 3D view.
   */
  setProjection(projection: Projection) {
    if (projection === this.projection) return;
    if (projection === "orthographic") {
      this.releaseCameraMode();
      this.walk.stop();
      // Releasing playback may have already restored the requested projection.
      if (projection === this.projection) return;
    }
    const from = this.camera3d();
    this.projection = projection;
    const to = this.camera3d();
    const { width, height } = this.size();
    const pivot = new THREE.Vector3();
    this.controls.getTarget(pivot);
    if (this.mode === "plan") {
      // Plan's controls drive the plan camera; carry the 3D camera across about the point it last looked at.
      matchCamera(from, to, this.last3dTarget, width / height);
      return;
    }
    const enabled = this.controls.enabled;
    const centre = matchCamera(from, to, pivot, width / height);
    this.controls.dispose();
    this.controls = this.makeControls(to);
    this.carryControlState(enabled);
    void this.controls.setLookAt(to.position.x, to.position.y, to.position.z, centre.x, centre.y, centre.z, false);
    this.controls.update(0);
    to.updateMatrixWorld();
    this.controls.setOrbitPoint(pivot.x, pivot.y, pivot.z);
    this.controls.update(0);
    for (const { model } of this.references.values()) model.useCamera(to);
    void this.fragments.update(true);
    this.syncRealisticPipeline();
    for (const listener of this.cameraListeners) listener();
  }

  getProjection(): Projection {
    return this.projection;
  }

  /**
   * Lens angle of the perspective camera, degrees (clamped to 5..120, the range a
   * saved 3D camera may store). Felt at once in perspective; an orthographic view
   * keeps its framing, and the angle applies again on the switch back.
   * Pass `{ settle: false }` while dragging a slider and `{ settle: true }` (default)
   * when the gesture finishes so camera memory saves once without per-tick churn.
   */
  setFovDeg(fovDeg: number, options?: { readonly settle?: boolean }) {
    const clamped = Math.min(120, Math.max(5, fovDeg));
    const changed = Math.abs(this.perspective.fov - clamped) > 1e-6;
    if (changed) {
      this.perspective.fov = clamped;
      this.perspective.updateProjectionMatrix();
      this.fovDirty = true;
      void this.fragments.update(true);
      for (const listener of this.cameraListeners) listener();
    }
    if (options?.settle !== false && this.fovDirty) {
      this.fovDirty = false;
      for (const listener of this.cameraSettledListeners) listener();
    }
  }

  /** The perspective camera's lens angle, degrees. */
  getFovDeg(): number {
    return this.perspective.fov;
  }

  /** Visible vertical span of the orthographic 3D camera, mm. */
  getOrthoHeightMm(): number {
    return (this.orthoView.top - this.orthoView.bottom) / Math.max(1e-6, this.orthoView.zoom) / MM;
  }

  /** Look from `eye` at `target`; a parallel view zooms to frame what a perspective eye there would see. */
  private async lookFrom(eye: THREE.Vector3, target: THREE.Vector3, animate: boolean) {
    const camera = this.camera();
    const moving = this.controls.setLookAt(eye.x, eye.y, eye.z, target.x, target.y, target.z, animate);
    if (this.mode === "plan" || !(camera instanceof THREE.OrthographicCamera)) return moving;
    await Promise.all([moving, this.controls.zoomTo(orthoZoomFor(camera, eye.distanceTo(target), this.perspective.fov), animate)]);
  }

  /** Move the plan cut plane (mm above project zero). Only while looking down in plan. */
  /** Default Live Plan cut height (metres): 1.5 m above the lowest above-grade floor so buried civil utilities/footings never pull the cut underground and slice away the building. */
  private defaultPlanCutM(work: THREE.Box3): number {
    if (work.isEmpty()) return 1.5;
    const baseM = work.max.y > 0.5 ? Math.max(0, work.min.y) : work.min.y;
    return baseM + 1.5;
  }

  /**
   * The whole-model plan's cut: just above the lowest above-grade floor, as a fresh plan
   * opens, so a cut left by a saved plan view (or deep buried utilities) never hides
   * the building in "All levels, looking down".
   */
  resetPlanCut() {
    if (this.mode !== "plan" || !this.cutPlane) return;
    const work = this.authoredBox();
    this.setPlanCut(this.defaultPlanCutM(work) / MM);
  }

  /** Mark the cached directional shadow map dirty so the next frame refreshes it once. */
  private invalidateShadows() {
    if (this.renderer?.shadowMap) this.renderer.shadowMap.needsUpdate = true;
  }

  /** Set the 3D directional sun angle in degrees (`azimuthDeg`: 0 = East, 90 = South, 180 = West; `elevationDeg`: 5..85). */
  setSun(azimuthDeg: number, elevationDeg: number) {
    if (!this.sunLight) return;
    const az = (azimuthDeg * Math.PI) / 180;
    const el = (Math.max(5, Math.min(85, elevationDeg)) * Math.PI) / 180;
    const dist = 120;
    const horiz = Math.cos(el) * dist;
    this.sunLight.position.set(Math.cos(az) * horiz, Math.sin(el) * dist, Math.sin(az) * horiz);
    this.invalidateShadows();
  }

  /** Turn 3D sun shadows on or off (always off in 2D plan mode and Draft quality). */
  setShadows(enabled: boolean) {
    this.shadowsEnabled = enabled;
    const active = this.mode === "3d" && enabled && this.renderQuality !== "draft";
    this.setSunCastShadow(active);
    if (this.groundShadowPlane) this.groundShadowPlane.visible = active;
    this.syncRealisticPipeline();
    this.invalidateShadows();
  }

  /** Switch 3D visual rendering quality (`draft` = fast matte, `standard` = balanced PBR + shadows, `high` = crisp 4K shadow map + rich studio exposure). */
  setRenderQuality(quality: "draft" | "standard" | "high") {
    this.renderQuality = quality;
    const shadowsActive = this.mode === "3d" && this.shadowsEnabled && quality !== "draft";
    if (quality === "draft") {
      this.renderer.toneMappingExposure = 1.0;
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1));
      this.renderer.shadowMap.enabled = false;
      this.scene.environment = null;
      this.setSunCastShadow(false);
      if (this.groundShadowPlane) this.groundShadowPlane.visible = false;
    } else if (quality === "high") {
      this.renderer.toneMappingExposure = 1.12;
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.shadowMap.enabled = true;
      if (!this.studioEnv) this.studioEnv = buildStudioEnvironment(this.renderer);
      if (this.studioEnv) {
        this.scene.environment = this.studioEnv;
        this.scene.environmentIntensity = 0.65;
      }
      if (this.sunLight) {
        this.sunLight.shadow.mapSize.set(4096, 4096);
        this.sunLight.shadow.map?.dispose();
        this.sunLight.shadow.map = null;
        this.setSunCastShadow(shadowsActive);
      }
      if (this.groundShadowPlane) this.groundShadowPlane.visible = shadowsActive;
    } else {
      this.renderer.toneMappingExposure = 1.05;
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.deviceBudgets.viewer3dMaxDpr));
      this.renderer.shadowMap.enabled = true;
      if (!this.studioEnv) this.studioEnv = buildStudioEnvironment(this.renderer);
      if (this.studioEnv) {
        this.scene.environment = this.studioEnv;
        this.scene.environmentIntensity = 0.65;
      }
      if (this.sunLight) {
        const shadowSize = this.deviceBudgets.viewer3dShadowMapSize;
        this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
        this.sunLight.shadow.map?.dispose();
        this.sunLight.shadow.map = null;
        this.setSunCastShadow(shadowsActive);
      }
      if (this.groundShadowPlane) this.groundShadowPlane.visible = shadowsActive;
    }
    if (this.lightingController) {
      this.lightingController.apply(this.lightingController.getPreset(), {
        is3d: this.mode === "3d",
        shadowsEnabled: this.shadowsEnabled,
        renderQuality: quality,
      });
    }
    this.syncRealisticPipeline();
    this.invalidateShadows();
  }

  getRenderQuality(): "draft" | "standard" | "high" {
    return this.renderQuality;
  }

  /** Switch 3D time-of-day & atmosphere (`morning`, `noon`, `afternoon`, `evening`, `night`, `night_blackout`, `no_shadows`). */
  setLightingPreset(preset: SceneLightingPreset) {
    this.atmosphere = { ...this.atmosphere, useSolarTime: false, preset };
    if (!this.lightingController) return;
    const cfg = this.applyCurrentAtmosphereLighting();
    if (!cfg) return;
    this.shadowsEnabled = cfg.sunShadows;
    if (this.groundShadowPlane) this.groundShadowPlane.visible = this.mode === "3d" && cfg.sunShadows;
    this.syncRealisticPipeline();
    this.invalidateShadows();
    for (const fn of this.atmosphereListeners) fn(this.atmosphere);
  }

  getLightingPreset(): SceneLightingPreset {
    return this.lightingController?.getPreset() ?? "noon";
  }

  /** Apply continuous solar time-of-day, HDRI environment, luminaire dimmer/CCT, hero shadows, and site context visibility. */
  setAtmosphere(patch: Partial<AtmosphereState>): AtmosphereState {
    const next: AtmosphereState = {
      ...this.atmosphere,
      ...patch,
      siteContext: patch.siteContext
        ? { ...this.atmosphere.siteContext, ...patch.siteContext }
        : this.atmosphere.siteContext,
    };
    // Walk includes site massing, but imagery and scatter are visual only.
    if (next.siteContext.massing !== this.atmosphere.siteContext.massing) this.gameWalk.invalidateColliders();
    this.atmosphere = next;
    this.siteContextRenderer?.setVisibility(next.siteContext);
    this.applyTerrainVisibility();
    this.lightingController?.setEmitterOverrides(
      {
        dimmer: next.emitterDimmer,
        colorHex: next.emitterColorTempK != null ? kelvinToHex(next.emitterColorTempK) : null,
      },
      this.mode === "3d",
      this.renderQuality,
    );
    const cfg = this.applyCurrentAtmosphereLighting();
    if (cfg) {
      this.shadowsEnabled = cfg.sunShadows;
      if (this.groundShadowPlane) this.groundShadowPlane.visible = this.mode === "3d" && cfg.sunShadows && next.siteContext.terrain;
    }
    this.syncRealisticPipeline();
    this.invalidateShadows();
    this.renderDirty = true;
    for (const fn of this.atmosphereListeners) fn(this.atmosphere);
    return this.atmosphere;
  }

  /** Toggle 3D visibility of graded terrain (`civil.grading_surface`) meshes via indexed kind lookup. */
  private applyTerrainVisibility(): void {
    const view = this.lastAuthored?.view;
    if (!view) return;
    const showTerrain = this.atmosphere?.siteContext.terrain ?? true;
    for (const surf of recordsOfKinds(view.elements, ["civil.grading_surface"])) {
      const entries = this.nativeEntriesByElement.get(surf.id);
      if (!entries) continue;
      for (const entry of entries) {
        this.setWalkColliderVisible(entry.object, showTerrain);
      }
    }
    if (this.groundShadowPlane) {
      this.groundShadowPlane.visible = this.mode === "3d" && this.shadowsEnabled && showTerrain;
    }
  }

  getAtmosphere(): AtmosphereState {
    return this.atmosphere;
  }

  onAtmosphereChange(listener: (state: AtmosphereState) => void): () => void {
    this.atmosphereListeners.add(listener);
    return () => {
      this.atmosphereListeners.delete(listener);
    };
  }

  setSiteContextVisibility(visibility: Partial<SiteContextVisibility>): void {
    this.setAtmosphere({
      siteContext: { ...this.atmosphere.siteContext, ...visibility },
    });
  }

  /** Current camera enclosure state (used to stabilize lighting inside windowless rooms). */
  getCameraEnclosure(): CameraEnclosureState {
    return this.lastCameraEnclosure;
  }

  private syncCameraEnclosureLighting(force: boolean): void {
    if (this.mode !== "3d" || !this.lastAuthored?.view || !this.lightingController) return;
    const pos = this.perspective.position;
    if (!force && Number.isFinite(this.lastEnclosureCheckPos[0])) {
      const dx = pos.x - this.lastEnclosureCheckPos[0];
      const dy = pos.y - this.lastEnclosureCheckPos[1];
      const dz = pos.z - this.lastEnclosureCheckPos[2];
      if (dx * dx + dy * dy + dz * dz < 0.0625) return; // < 0.25 m
    }
    this.lastEnclosureCheckPos = [pos.x, pos.y, pos.z];
    const next = detectCameraInteriorEnclosure(this.lastAuthored.view, [pos.x, pos.y, pos.z]);
    const prev = this.lastCameraEnclosure;
    if (next.enclosed === prev.enclosed && next.windowless === prev.windowless && next.spaceId === prev.spaceId) {
      return;
    }
    this.lastCameraEnclosure = next;
    this.applyCurrentAtmosphereLighting();
    this.syncRealisticPipeline();
    this.renderDirty = true;
  }

  private applyCurrentAtmosphereLighting() {
    if (!this.lightingController) return null;
    const view = this.lastAuthored?.view;
    const pos = this.perspective.position;
    this.lastEnclosureCheckPos = [pos.x, pos.y, pos.z];
    this.lastCameraEnclosure = this.mode === "3d" && view
      ? detectCameraInteriorEnclosure(view, [pos.x, pos.y, pos.z])
      : { enclosed: false, windowless: false, spaceId: null, spaceName: null };

    const baseCfg = this.atmosphere.useSolarTime
      ? synthesizeSolarSceneConfig(
          view ? siteOf(view) : DEFAULT_SITE,
          this.atmosphere.localTimeHours,
          this.atmosphere.dayOfYear,
          {
            emitterDimmer: this.atmosphere.emitterDimmer,
            emitterColorTempK: this.atmosphere.emitterColorTempK,
          },
        ).config
      : SCENE_LIGHTING_PRESETS[this.atmosphere.preset];

    const effectiveCfg = applyInteriorEnclosureLighting(baseCfg, this.lastCameraEnclosure);
    const shadowsEnabled = this.atmosphere.useSolarTime
      ? effectiveCfg.sunShadows
      : this.atmosphere.preset !== "no_shadows";
    return this.lightingController.applyCustomConfig(effectiveCfg, {
      is3d: this.mode === "3d",
      shadowsEnabled,
      renderQuality: this.renderQuality,
    });
  }

  /** Set physical 3D light emitters rendered when the lighting preset illuminates active fixtures (evening/night/blackout). */
  setLightEmitters(emitters: readonly SceneLightEmitter[]) {
    this.lightingController?.setEmitters(emitters, this.mode === "3d", this.renderQuality);
  }

  setPlanCut(elevationMm: number) {
    if (this.mode !== "plan" || !this.cutPlane) return;
    this.cutPlane.constant = elevationMm * MM;
    this.applyClipping();
    this.placeMarkers();
    this.drawPlanSymbols();
  }

  /**
   * A vertical section along a plan cut line (kernel mm): keep what lies on the
   * looked-at side of the line, up to `depthMm` beyond it and between its ends,
   * and look at it straight on from behind the cut. Null removes it.
   */
  async setVerticalSection(cut: { start: { x: number; y: number }; end: { x: number; y: number }; direction: 1 | -1; depthMm: number; eyeElevationMm: number } | null) {
    if (!cut) {
      this.sectionPlanes = [];
      this.applyClipping();
      return;
    }
    if (this.mode === "plan") this.setMode("3d");
    const dx = cut.end.x - cut.start.x;
    const dy = cut.end.y - cut.start.y;
    const len = Math.hypot(dx, dy);
    if (len === 0) return;
    const ax = { x: dx / len, y: dy / len };
    const look = { x: -ax.y * cut.direction, y: ax.x * cut.direction };
    const toScene = (v: { x: number; y: number }) => new THREE.Vector3(v.x, 0, -v.y);
    const n = toScene(look).normalize();
    const a = toScene(ax).normalize();
    const p0 = new THREE.Vector3(cut.start.x * MM, 0, -cut.start.y * MM);
    const depth = cut.depthMm * MM;
    const along = len * MM;
    this.sectionPlanes = [
      new THREE.Plane(n.clone(), -n.dot(p0)),
      new THREE.Plane(n.clone().negate(), n.dot(p0) + depth),
      new THREE.Plane(a.clone(), -a.dot(p0)),
      new THREE.Plane(a.clone().negate(), a.dot(p0) + along),
    ];
    this.applyClipping();
    const mid = p0.clone().add(a.clone().multiplyScalar(along / 2));
    mid.y = cut.eyeElevationMm * MM;
    const back = Math.max(along, 12) * 0.9;
    const eye = mid.clone().sub(n.clone().multiplyScalar(back));
    const target = mid.clone().add(n.clone().multiplyScalar(depth / 2));
    await this.lookFrom(eye, target, true);
  }

  /** Floor elevation (mm) of a storey, from the bottoms of its elements (10th percentile); null when no reference has it. */
  async levelElevationMm(levelName: string): Promise<number | null> {
    const bottoms: number[] = [];
    for (const { model, info } of this.references.values()) {
      const level = findLevelByName(info.levels, levelName);
      if (!level || level.localIds.length === 0) continue;
      const ids = level.localIds.length > 4000 ? level.localIds.filter((_, i) => i % Math.ceil(level.localIds.length / 4000) === 0) : level.localIds;
      for (const box of await model.getBoxes([...ids])) if (!box.isEmpty()) bottoms.push(box.min.y);
    }
    if (bottoms.length === 0) return null;
    bottoms.sort((x, y) => x - y);
    return Math.round((bottoms[Math.floor(bottoms.length * 0.1)] ?? 0) / MM);
  }

  /** Pixel position, relative to the canvas's top-left, of a kernel plan point at an elevation (overlays drawn over the canvas). */
  canvasPointOf(x: number, y: number, elevationMm: number): { x: number; y: number } | null {
    const p = new THREE.Vector3(x * MM, elevationMm * MM, -y * MM).project(this.camera());
    if (p.z < -1 || p.z > 1) return null;
    const { width, height } = this.size();
    return { x: ((p.x + 1) / 2) * width, y: ((1 - p.y) / 2) * height };
  }

  /** Frame a plan rectangle given in kernel millimetres (a view's crop region). `animate: false` opens a view already framed, so its crop grips are where they stay. */
  async framePlanRect(min: { x: number; y: number }, max: { x: number; y: number }, opts: { readonly animate?: boolean } = {}) {
    const scene = await this.sceneBox();
    const box = new THREE.Box3(new THREE.Vector3(min.x * MM, scene.isEmpty() ? 0 : scene.min.y, -max.y * MM), new THREE.Vector3(max.x * MM, scene.isEmpty() ? 3 : scene.max.y, -min.y * MM));
    await this.frame(box, opts.animate ?? true);
  }

  /** The work area (authored work plus `marginM` around it, else the whole scene) as a kernel plan rectangle in mm; null when nothing is loaded. */
  async workRectMm(marginM = 30): Promise<{ min: { x: number; y: number }; max: { x: number; y: number } } | null> {
    const box = await this.workBox(marginM);
    if (box.isEmpty()) return null;
    return { min: { x: Math.round(box.min.x / MM), y: Math.round(-box.max.z / MM) }, max: { x: Math.round(box.max.x / MM), y: Math.round(-box.min.z / MM) } };
  }

  /** Called whenever the camera moves (overlays follow it). Returns an unsubscribe. */
  onCameraChange(listener: () => void): () => void {
    this.cameraListeners.add(listener);
    return () => this.cameraListeners.delete(listener);
  }

  /** Overlay coordinates change on camera motion and canvas resize. Resizing alone does not move or settle the camera. */
  onProjectionChange(listener: () => void): () => void {
    const repaint = () => listener();
    const off = this.onCameraChange(repaint);
    this.resizeListeners.add(repaint);
    return () => {
      this.resizeListeners.delete(repaint);
      off();
    };
  }

  /** Hear when the camera has stopped moving (every change ends with one). */
  onCameraSettled(listener: () => void): () => void {
    this.cameraSettledListeners.add(listener);
    return () => this.cameraSettledListeners.delete(listener);
  }

  /**
   * Claim exclusive ownership of 3D camera navigation (walk mode, floor-walk,
   * route-follow, waypoint flyover, or a host-defined mode). Any previously
   * active mode is stopped first via its `onStop` callback. Returns an
   * idempotent release function.
   */
  claimCameraMode(id: string, onStop: () => void): () => void {
    this.releaseCameraMode();
    const release = () => {
      if (this.activeCameraMode !== claim) return;
      this.activeCameraMode = null;
      this.notifyCameraMode(null);
    };
    const claim: CameraModeClaim = {
      id,
      stop: () => {
        if (this.activeCameraMode !== claim) return;
        this.activeCameraMode = null;
        this.notifyCameraMode(null);
        onStop();
      },
    };
    this.activeCameraMode = claim;
    this.notifyCameraMode(id);
    return release;
  }

  /** The id of the currently active exclusive 3D camera navigation mode, or null for default orbit. */
  cameraMode(): string | null {
    return this.activeCameraMode?.id ?? null;
  }

  /** Stop whichever exclusive 3D camera navigation mode is currently active, if any. */
  releaseCameraMode(): void {
    this.activeCameraMode?.stop();
  }

  /** Hear when the active exclusive 3D camera navigation mode changes. Returns an unsubscribe. */
  onCameraModeChange(listener: (mode: string | null) => void): () => void {
    this.cameraModeListeners.add(listener);
    return () => this.cameraModeListeners.delete(listener);
  }

  private notifyCameraMode(mode: string | null): void {
    if (!this.cameraModeListeners) return;
    for (const listener of this.cameraModeListeners) listener(mode);
  }

  private finishWalk(): void {
    if (!this.walkOn) return;
    this.walkOn = false;
    this.releaseWalkMode = null;
    this.controls.walking = false;
    this.walk.releaseAll();
    for (const listener of this.walkListeners) listener(false);
  }

  /**
   * Walk the model with the keyboard: W A S D move the eye on the ground
   * plane, the way the view faces; E and Q raise and lower it. While walking,
   * a drag turns the view where the eye stands. It is a mode the host turns on
   * and off (its Walk button, a key) and reports the keys for (`walkKey`):
   * the letters are the host's own shortcuts the rest of the time. There is
   * nothing to walk in plan or orthographic projection, where it stays off.
   */
  setWalk(on: boolean): void {
    const next = on && this.mode === "3d" && this.projection === "perspective" && !this.paused && !this.disposed;
    if (next === this.walkOn) return;
    if (next) {
      this.releaseCameraMode();
      if (this.projection !== "perspective") return;
      this.releaseWalkMode = this.claimCameraMode("walk", () => this.finishWalk());
      this.walkOn = true;
      this.controls.walking = true;
      for (const listener of this.walkListeners) listener(true);
      return;
    }
    const release = this.releaseWalkMode;
    this.finishWalk();
    release?.();
  }

  walking(): boolean {
    return this.walkOn;
  }

  /**
   * A key went down or came up (`code` is `KeyboardEvent.code`). True for one
   * of the walk keys, which the host then keeps from its own shortcuts. Only
   * held while the walk is on, so the host turns the walk on first.
   */
  walkKey(code: string, down: boolean): boolean {
    const key = walkKeyOf(code);
    if (!key) return false;
    if (!this.walkOn) return true;
    if (down) this.walk.hold(key);
    else this.walk.release(key);
    return true;
  }

  /** Hear when a walk starts or stops. Returns an unsubscribe. */
  onWalkChange(listener: (walking: boolean) => void): () => void {
    this.walkListeners.add(listener);
    return () => this.walkListeners.delete(listener);
  }

  /**
   * The walk's pace as a multiple of the distance-led speed (`walkSpeedFor`):
   * 0.1 to 10, 1 by default. The scroll wheel with the right button held and
   * the host's slider set it; it outlasts the walk itself.
   */
  setWalkSpeed(scale: number): void {
    if (!Number.isFinite(scale)) return;
    const next = THREE.MathUtils.clamp(scale, WALK_SPEED_SCALE_MIN, WALK_SPEED_SCALE_MAX);
    if (next === this.walk.speedScale) return;
    this.walk.speedScale = next;
    this.gameWalk?.setSpeedScale(next);
    for (const listener of this.walkSpeedListeners) listener(next);
  }

  /** The walk's pace multiplier (1 = the distance-led speed). */
  walkSpeed(): number {
    return this.walk.speedScale;
  }

  /** Hear when the walk's pace changes. Returns an unsubscribe. */
  onWalkSpeedChange(listener: (scale: number) => void): () => void {
    this.walkSpeedListeners.add(listener);
    return () => this.walkSpeedListeners.delete(listener);
  }

  private finishGameWalk(): void {
    if (!this.gameWalkOn) return;
    this.gameWalkOn = false;
    this.releaseGameWalkMode = null;
    this.gameWalk.stop();
    // Sync orbit controls smoothly to wherever the eye ended up so exiting never snaps back.
    const eye = this.perspective.position;
    const forward = new THREE.Vector3();
    this.perspective.getWorldDirection(forward);
    const target = eye.clone().addScaledVector(forward, 3.0);
    this.controls.enabled = true;
    void this.controls.setLookAt(eye.x, eye.y, eye.z, target.x, target.y, target.z, false);
    for (const listener of this.gameWalkListeners) listener(false);
  }

  /** Change the body used on the next walk. Omit the profile to restore the standing controller. */
  setGameWalkProfile(profile?: BandedHorizontalOptions & { readonly eyeHeightM: number }): void {
    const next = new GameWalkController(profile && {
      eyeHeightM: profile.eyeHeightM,
      maxStepUpM: profile.maxStepMm / 1000,
      resolveHorizontal: bandedHorizontalResolver(profile),
    });
    this.setGameWalk(false);
    this.gameWalk = next;
  }

  /**
   * Toggle grounded first-person architectural walkthrough mode (gravity,
   * floor & stair stepping, wall collision slide, pointer-lock mouse look,
   * WASD/Arrows movement, Shift sprint, C crouch, Esc to release).
   */
  setGameWalk(on: boolean): void {
    const next = on && this.mode === "3d" && !this.paused && !this.disposed;
    if (next === this.gameWalkOn) return;
    if (next) {
      if (this.projection !== "perspective") this.setProjection("perspective");
      if (this.pendingTeleport) {
        const { eye, target } = this.pendingTeleport;
        this.pendingTeleport = null;
        // A walk drop or saved view can replace the destination without firing controlstart or sleep.
        const end = new THREE.Vector3();
        if (this.controls.getTarget(end, true).equals(target) && this.controls.getPosition(end, true).distanceTo(eye) < 1e-6) {
          void this.controls.setFocalOffset(0, 0, 0, false);
          void this.controls.setLookAt(eye.x, eye.y, eye.z, target.x, target.y, target.z, false);
          this.controls.update(0);
        }
      }
      this.releaseCameraMode();
      this.releaseGameWalkMode = this.claimCameraMode("game-walk", () => this.finishGameWalk());
      this.gameWalkOn = true;
      this.controls.enabled = false;
      this.gameWalk.setSpeedScale(this.walk.speedScale);
      this.gameWalk.start(
        this.perspective,
        this.renderer.domElement,
        () => [this.nativeRoot, this.referenceRoot, this.siteContextRenderer.massingGroup],
        () => {
          const rel = this.releaseGameWalkMode;
          this.finishGameWalk();
          rel?.();
        },
        (direction) => this.setWalkSpeed(Math.pow(10, Math.log10(this.walk.speedScale) + direction * WALK_SPEED_WHEEL_LOG_STEP)),
      );
      this.renderDirty = true;
      for (const listener of this.gameWalkListeners) listener(true);
      return;
    }
    const rel = this.releaseGameWalkMode;
    this.finishGameWalk();
    rel?.();
  }

  gameWalking(): boolean {
    return this.gameWalkOn;
  }

  onGameWalkChange(listener: (active: boolean) => void): () => void {
    this.gameWalkListeners.add(listener);
    return () => this.gameWalkListeners.delete(listener);
  }

  /**
   * Drop the 3D perspective camera directly to an interior/exterior vantage point
   * in kernel millimetres (e.g. a room eye-level walkthrough spawn).
   */
  teleportCamera(
    xMm: number,
    yMm: number,
    zMm: number,
    yawDeg = 0,
    pitchDeg = 0,
  ): void {
    if (this.mode !== "3d") return;
    const [sx, sy, sz] = kernelToScene(xMm, yMm, zMm);
    const yawRad = (yawDeg * Math.PI) / 180;
    const pitchRad = THREE.MathUtils.clamp((pitchDeg * Math.PI) / 180, -1.4, 1.4);
    const dx = -Math.sin(yawRad) * Math.cos(pitchRad);
    const dy = Math.sin(pitchRad);
    const dz = -Math.cos(yawRad) * Math.cos(pitchRad);
    if (this.gameWalkOn) {
      this.pendingTeleport = null;
      this.perspective.position.set(sx, sy, sz);
      this.perspective.lookAt(sx + dx, sy + dy, sz + dz);
      this.gameWalk.resetFromCamera();
    } else {
      const target = new THREE.Vector3(sx + dx * 4, sy + dy * 4, sz + dz * 4);
      this.pendingTeleport = { eye: new THREE.Vector3(sx, sy, sz), target };
      // An off-centre orbit pin leaves a focal offset that setLookAt alone would preserve.
      void this.controls.setFocalOffset(0, 0, 0, true);
      void this.controls.setLookAt(sx, sy, sz, target.x, target.y, target.z, true);
    }
    this.renderDirty = true;
  }

  /**
   * True when the active 3D camera is high above the ground floor (aerial / bird's-eye)
   * or in orthographic mode, so clicking Walk should invite the user to drop in on a
   * floor/room rather than leaving them floating in the sky.
   */
  isCameraAerial(): boolean {
    if (this.mode !== "3d") return true;
    if (this.projection === "orthographic") return true;
    const box = this.authoredBox();
    const minY = box && !box.isEmpty() ? box.min.y : 0;
    const cam = this.perspective.position;
    if (cam.y - minY > 4.2) return true;
    if (box && !box.isEmpty()) {
      const margin = 6;
      if (
        cam.x < box.min.x - margin ||
        cam.x > box.max.x + margin ||
        cam.z < box.min.z - margin ||
        cam.z > box.max.z + margin
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Raycast a client pointer position onto walkable geometry (floors, slabs, stairs,
   * ground) to pick a Street-View style drop-in point in scene metres.
   */
  pickWalkDropPoint(clientX: number, clientY: number): { readonly x: number; readonly y: number; readonly z: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera());
    const hits = rc.intersectObjects([this.nativeRoot, this.referenceRoot], true);
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i]!;
      if (!h.object.visible || h.object.userData?.nonPickable) continue;
      // Prefer upward-facing walkable surfaces; fall back to first solid hit if clicking a side wall.
      if (h.face) {
        const normal = h.face.normal.clone().transformDirection(h.object.matrixWorld);
        if (normal.y < 0.35 && i + 1 < hits.length) continue;
      }
      return { x: h.point.x, y: h.point.y, z: h.point.z };
    }
    if (hits.length > 0 && hits[0]) {
      const p = hits[0].point;
      return { x: p.x, y: p.y, z: p.z };
    }
    return null;
  }

  /** Show or hide a 3D Street-View target ring + standing-height beacon on the floor under the cursor. */
  setWalkDropPreview(point: { readonly x: number; readonly y: number; readonly z: number } | null): void {
    if (!point) {
      if (this.walkDropMarker) {
        this.walkDropMarker.visible = false;
        this.renderDirty = true;
      }
      return;
    }
    if (!this.walkDropMarker) {
      const group = new THREE.Group();
      group.name = "walk-drop-marker";
      group.userData.nonPickable = true;
      const ringGeo = new THREE.RingGeometry(0.28, 0.44, 32);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.92,
        depthTest: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.renderOrder = 25;
      ring.userData.nonPickable = true;
      const stemGeo = new THREE.CylinderGeometry(0.035, 0.035, 1.65, 12);
      stemGeo.translate(0, 0.825, 0);
      const stemMat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.72,
        depthTest: false,
      });
      const stem = new THREE.Mesh(stemGeo, stemMat);
      stem.renderOrder = 25;
      stem.userData.nonPickable = true;
      const headGeo = new THREE.SphereGeometry(0.14, 16, 12);
      headGeo.translate(0, 1.68, 0);
      const head = new THREE.Mesh(headGeo, ringMat);
      head.renderOrder = 25;
      head.userData.nonPickable = true;
      group.add(ring, stem, head);
      this.scene.add(group);
      this.walkDropMarker = group;
    }
    this.walkDropMarker.position.set(point.x, point.y + 0.03, point.z);
    this.walkDropMarker.visible = true;
    this.renderDirty = true;
  }

  /**
   * Drop the user straight into first-person Game Walk at `point` (scene metres,
   * floor elevation), looking horizontally toward `lookTarget` or the building center.
   */
  dropIntoGameWalk(
    point: { readonly x: number; readonly y: number; readonly z: number },
    lookTarget?: { readonly x: number; readonly y: number; readonly z: number },
  ): void {
    this.setWalkDropPreview(null);
    if (this.mode !== "3d") return;
    if (this.projection !== "perspective") this.setProjection("perspective");
    const eyeY = point.y + 1.68;
    let tx = lookTarget?.x;
    let tz = lookTarget?.z;
    if (tx === undefined || tz === undefined) {
      const box = this.authoredBox();
      if (box && !box.isEmpty()) {
        const c = box.getCenter(new THREE.Vector3());
        if (Math.hypot(c.x - point.x, c.z - point.z) > 1.0) {
          tx = c.x;
          tz = c.z;
        }
      }
    }
    if (tx === undefined || tz === undefined) {
      tx = point.x;
      tz = point.z - 4.0;
    }
    this.perspective.position.set(point.x, eyeY, point.z);
    this.perspective.lookAt(tx, eyeY, tz);
    this.perspective.updateMatrixWorld();
    void this.controls.setLookAt(point.x, eyeY, point.z, tx, eyeY, tz, false);
    this.setGameWalk(true);
  }

  /** One frame of a walk, before the controls update: how far the held keys carry the eye and the orbit point together. */
  private stepWalk(delta: number) {
    // Navigation is off (an overlay is dragging a grip): the eye holds, keys held or not.
    if (!this.controls.enabled || !Number.isFinite(delta) || delta <= 0) return;
    // No walk on and no speed left to ease out.
    if (!this.walkOn && this.walk.resting) return;
    // A long frame (the tab was away, a stall) is one short step, not a leap.
    const step = Math.min(delta, WALK_MAX_FRAME_SECONDS);
    // The camera never rolls (its up is the world's up), so its screen-right lies on the ground plane, and facing is screen-up on that plane.
    this.walkRight.set(1, 0, 0).applyQuaternion(this.camera().quaternion).setY(0);
    if (this.walkRight.lengthSq() <= 1e-12) return;
    this.walkRight.normalize();
    this.walkForward.crossVectors(WALK_UP, this.walkRight);
    const by = this.walk.step(step, this.walkForward, this.walkRight, this.controls.distance, this.walkStep);
    this.controls.walkBy(by);
  }

  /** Clip to a view's plan crop box (kernel mm), at every height. Null removes it. */
  setPlanCrop(crop: { min: { x: number; y: number }; max: { x: number; y: number } } | null) {
    this.sectionPlanes = crop
      ? [
          new THREE.Plane(new THREE.Vector3(1, 0, 0), -crop.min.x * MM),
          new THREE.Plane(new THREE.Vector3(-1, 0, 0), crop.max.x * MM),
          new THREE.Plane(new THREE.Vector3(0, 0, -1), -crop.min.y * MM),
          new THREE.Plane(new THREE.Vector3(0, 0, 1), crop.max.y * MM),
        ]
      : [];
    this.applyClipping();
  }

  /** Clip everything outside the box (scene metres). Null removes the section. */
  setSectionBox(box: THREE.Box3 | null) {
    this.sectionPlanes = box
      ? [
          new THREE.Plane(new THREE.Vector3(1, 0, 0), -box.min.x),
          new THREE.Plane(new THREE.Vector3(-1, 0, 0), box.max.x),
          new THREE.Plane(new THREE.Vector3(0, 1, 0), -box.min.y),
          new THREE.Plane(new THREE.Vector3(0, -1, 0), box.max.y),
          new THREE.Plane(new THREE.Vector3(0, 0, 1), -box.min.z),
          new THREE.Plane(new THREE.Vector3(0, 0, -1), box.max.z),
        ]
      : [];
    this.applyClipping();
  }

  private applyClipping() {
    this.renderer.clippingPlanes = [...(this.cutPlane ? [this.cutPlane] : []), ...this.sectionPlanes, ...this.cropBoxPlanes];
    this.invalidateShadows();
    void this.fragments.update(true);
  }

  /** Draw the cut in the same lit scene, outside the authored and pickable roots. */
  private syncCropCaps() {
    this.assetCapsDirty = false;
    if (this.disposed || this.mode !== "3d" || !this.cropBoxPlanes?.length || this.visualStyle === "wireframe" || !this.nativeEntries.length) {
      this.cropCaps?.dispose();
      this.cropCaps = null;
      return;
    }
    if (this.cropCaps?.draws !== this.nativeEntries) {
      this.cropCaps?.dispose();
      this.cropCaps = new CropCaps(this.nativeEntries);
      this.scene.add(this.cropCaps.root);
    }
    this.cropCaps.update(this.cropBoxPlanes);
    this.renderDirty = true;
  }

  /**
   * The 3D crop box (kernel mm): `crop` clips everything outside it (linked
   * models, authored work, previews; picking skips what is clipped away),
   * `show` draws its outline and lets `cropGrips` report its face grips.
   * Null removes both.
   */
  setCropBox(box: CropBox3d | null, opts: { readonly crop: boolean; readonly show: boolean } = { crop: true, show: true }) {
    this.cropBox = box;
    // 3 mm outward render epsilon prevents GPU clipping-plane z-shredding on model faces lying flush on the crop box boundary.
    const planes = box && opts.crop ? cropBoxScenePlanes(box, 3) : [];
    const changed = planes.length !== this.cropBoxPlanes.length || planes.some((plane, i) => !plane.equals(this.cropBoxPlanes[i]!));
    this.cropBoxPlanes = planes;
    this.cropOutline.set(box && opts.show ? box : null);
    this.applyClipping();
    if (changed) this.syncCropCaps();
    for (const listener of this.cameraListeners) listener();
  }

  /** The crop box's face grips on the canvas (px from its top-left); null when the box is hidden or in plan. */
  cropGrips(): GripOnScreen[] | null {
    if (!this.cropBox || !this.cropOutline.object.visible || this.mode === "plan") return null;
    const { width, height } = this.size();
    return gripsOnScreen(this.cropBox, this.camera(), width, height);
  }

  /** How far (mm, outward) a face grip dragged to this pointer moves the face of `box` (the shown box by default); null when the pointer looks straight along the face's normal. */
  cropFaceOffsetAt(face: CropFace, clientX: number, clientY: number, box: CropBox3d | null = this.cropBox): number | null {
    if (!box) return null;
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera());
    return faceDragOffsetMm(box, face, this.raycaster.ray);
  }

  /** Everything loaded and drawn (linked models included), kernel mm; null when nothing is. */
  async sceneExtentMm(): Promise<Aabb3 | null> {
    const box = await this.sceneBox();
    if (box.isEmpty()) return null;
    return { min: { x: box.min.x / MM, y: -box.max.z / MM, z: box.min.y / MM }, max: { x: box.max.x / MM, y: -box.min.z / MM, z: box.max.y / MM } };
  }

  /** The 3D camera as a saved 3D view stores it (kernel mm). Null in plan. */
  camera3dState(): View3dCamera | null {
    if (this.mode === "plan") return null;
    const camera = this.camera3d();
    camera.updateMatrixWorld();
    const target = new THREE.Vector3();
    this.controls.getTarget(target);
    // An off-centre orbit pin moves `controls.getTarget()` to the pivot while keeping the picture
    // still via a focal offset. Project onto the camera's true viewing axis so saving and restoring
    // (with the focal offset cleared) preserves the exact viewing direction on the first round trip.
    const dist = Math.max(camera.position.distanceTo(target), 0.01);
    const ahead = camera.position.clone().addScaledVector(camera.getWorldDirection(new THREE.Vector3()), dist);
    const k = (v: THREE.Vector3) => ({ x: v.x / MM, y: -v.z / MM, z: v.y / MM });
    const ortho = this.orthoView;
    return { eye: k(camera.position), target: k(ahead), up: { x: 0, y: 0, z: 1 }, fovDeg: this.perspective.fov, orthoHeightMm: (ortho.top - ortho.bottom) / ortho.zoom / MM };
  }

  /** Drive the live camera in kernel mm. Ordinary camera updates stream fragments during playback. */
  beginCameraMotion(route?: readonly Point3[], onStop?: () => void) {
    if (this.disposed || this.paused || this.mode === "plan" || this.pointerClaimed() || !this.controls.enabled) return null;
    this.releaseCameraMode();
    this.walk.stop();
    const previous = this.projection;
    this.setProjection("perspective");
    const controls = this.controls;
    controls.stop();
    controls.clearFallbackPivot();
    controls.clearPassThrough();
    this.emitPassThrough(false);
    void controls.setFocalOffset(0, 0, 0, false);
    const releasePointer = this.claimPointer("Camera tools");
    const guide = route?.length ? cameraRouteGuide(this.scene, route, this.palette.css("selection")) : null;
    let lastPose: { eye: Point3; target: Point3 } | null = null;
    let active = true;
    const finish = () => {
      if (!active) return;
      active = false;
      guide?.dispose();
      releasePointer();
      if (this.disposed || this.controls !== controls) return;
      this.setProjection(previous);
      for (const listener of this.cameraSettledListeners) listener();
    };
    const releaseMode = this.claimCameraMode("camera-tools", () => {
      finish();
      onStop?.();
    });
    return {
      look: ({ eye, target }: { eye: Point3; target: Point3 }) => {
        if (!active) return false;
        if (lastPose && samePoint(eye, lastPose.eye, 0) && samePoint(target, lastPose.target, 0)) return true;
        lastPose = { eye, target };
        guide?.move(target);
        this.orbitPointPinned = true;
        void controls.setLookAt(...kernelToScene(eye.x, eye.y, eye.z), ...kernelToScene(target.x, target.y, target.z), false);
        controls.update(0);
        return true;
      },
      release: () => {
        releaseMode();
        finish();
      },
    };
  }

  /** Where the plan camera looks and how far it is zoomed; null outside plan. `setPlanCamera` puts it back. */
  planCameraState(): PlanCameraState | null {
    if (this.mode !== "plan") return null;
    const target = this.controls.getTarget(new THREE.Vector3(), true);
    return { targetX: target.x, targetZ: target.z, halfHeight: this.ortho.top, zoom: this.ortho.zoom };
  }

  /** Look at the plan exactly as `planCameraState` read it: same centre, same zoom. */
  async setPlanCamera(state: PlanCameraState) {
    if (this.mode !== "plan") this.setMode("plan");
    this.planFitted = null;
    this.ortho.top = state.halfHeight;
    this.ortho.bottom = -state.halfHeight;
    this.resize();
    const center = new THREE.Vector3(state.targetX, 0, state.targetZ);
    const eye = this.planEye(center);
    await this.controls.setLookAt(eye.x, 200, eye.z, center.x, 0, center.z, false);
    await this.controls.zoomTo(state.zoom, false);
    await this.fragments.update(true);
  }

  /** Look from a saved 3D view's camera (kernel mm). The projection is set separately (`setProjection`). */
  async setCamera3d(camera: View3dCamera, animate = false) {
    if (this.mode === "plan") this.setMode("3d");
    const s = (q: View3dCamera["eye"]) => new THREE.Vector3(q.x * MM, q.z * MM, -q.y * MM);
    const eye = s(camera.eye);
    const target = s(camera.target);
    const clampedFov = Math.min(120, Math.max(5, camera.fovDeg));
    const fovChanged = Math.abs(this.perspective.fov - clampedFov) > 1e-6;
    if (fovChanged) {
      this.perspective.fov = clampedFov;
      this.perspective.updateProjectionMatrix();
      this.fovDirty = false;
    }
    const moving = this.controls.setLookAt(eye.x, eye.y, eye.z, target.x, target.y, target.z, animate);
    const cam = this.camera3d();
    if (cam instanceof THREE.OrthographicCamera) {
      await Promise.all([moving, this.controls.zoomTo((cam.top - cam.bottom) / Math.max(1e-6, camera.orthoHeightMm * MM), animate)]);
    } else await moving;
    // The plan conversion may have left a focal offset behind (a pinned orbit point kept its
    // screen place): setLookAt does not clear one, so the restored view would aim off its
    // target and read as a small turn. Clear it and let it apply before re-pinning, because
    // setOrbitPoint keeps the point where it currently sits on screen. The saved camera is
    // the truth; the pin follows it.
    void this.controls.setFocalOffset(0, 0, 0, false);
    this.controls.update(0);
    if (this.orbitPointPinned) {
      pinOrbitPoint(this.controls, target);
      this.controls.update(0);
    }
    if (fovChanged) {
      for (const listener of this.cameraListeners) listener();
      for (const listener of this.cameraSettledListeners) listener();
    }
    await this.fragments.update(true);
  }

  /** Bounding box of everything visible (references + authored), scene metres. */
  async sceneBox(): Promise<THREE.Box3> {
    const box = (await this.referencesBox()).clone();
    box.union(new THREE.Box3().setFromObject(this.nativeRoot));
    return box;
  }

  /** The visible references' combined box (outliers trimmed), cached until a reference is added, removed, shown or hidden. */
  private referencesBox(): Promise<THREE.Box3> {
    if (this.referencesBoxCache) return this.referencesBoxCache;
    const measuring = (async () => {
      const box = new THREE.Box3();
      const items: THREE.Box3[] = [];
      for (const { model } of this.references.values()) {
        if (!model.object.visible) continue;
        // Boxes come back in world space (the model's placement already applied).
        items.push(...(await model.getBoxes()));
      }
      for (const b of robustCore(items)) box.union(b);
      return box;
    })();
    this.referencesBoxCache = measuring;
    // A failure isn't an answer: the next caller measures again.
    measuring.catch(() => {
      if (this.referencesBoxCache === measuring) this.referencesBoxCache = null;
    });
    return measuring;
  }

  /**
   * Until a click or a wheel zoom chooses the orbit point, orbit about the
   * middle of the model (the project origin until something is loaded or
   * drawn). Moves the orbit point only; the camera stays where it is. Also
   * sizes the zoom floor to the model.
   */
  private async refreshOrbitFallback() {
    if (this.disposed) return;
    const box = await this.sceneBox();
    if (this.disposed) return;
    this.zoomFloor = zoomFloorFor(box);
    this.controls.zoomFloor = this.zoomFloor;
    // Checked after the boxes load: the view may have gone to plan, had a point set or closed meanwhile.
    if (!this.orbitsAboutModel()) return;
    this.controls.requestFallbackPivot(chooseOrbitPivot(null, box, this.projectOrigin));
  }

  private orbitsAboutModel(): boolean {
    return this.mode !== "plan" && !this.orbitPointPinned && !this.disposed;
  }

  /**
   * Set the 3D orbit point (a completed click's surface hit, scene metres), or
   * null to go back to the middle of the model. Only the orbit target changes;
   * the camera does not move. Ignored in plan. The wheel sets it too: each
   * zoom makes the point it zoomed toward the orbit point.
   */
  setOrbitPoint(point: Vec3Tuple | null) {
    if (this.mode === "plan" || this.disposed) return;
    if (point) {
      this.orbitPointPinned = true;
      this.controls.clearFallbackPivot();
      pinOrbitPoint(this.controls, new THREE.Vector3(...point));
    } else {
      this.orbitPointPinned = false;
      void this.refreshOrbitFallback();
    }
    for (const listener of this.cameraListeners) listener();
  }

  /** True once a click or a zoom has chosen the orbit point (until it is reset). */
  hasOrbitPoint(): boolean {
    return this.orbitPointPinned;
  }

  /** Where the orbit point is on the canvas (px from its top-left); null in plan or when it is behind the camera. */
  orbitPointScreen(): { x: number; y: number } | null {
    if (this.mode === "plan") return null;
    return this.screenPointOf(this.orbitPoint());
  }

  /** A mouse or touch orbit is turning the 3D view right now (the orbit point's marker shows only then). */
  orbiting(): boolean {
    return this.mode !== "plan" && this.controls.orbiting;
  }

  /**
   * The wheel's question: the nearest visible, unclipped surface along the
   * pointer's ray. Authored solids answer at once. Linked models cast rays
   * asynchronously, so they answer from the last cast while its hit still
   * lies on the ray (zooming toward the pointer keeps it there), and a new
   * cast starts for the next notch when it does not.
   */
  private readonly zoomAnchorAt = (query: ZoomAnchorQuery): THREE.Vector3 | null => {
    const native = this.nativeAlong(query.ray);
    const linked = this.linkedAlong(query);
    if (!native || !linked) return native ?? linked;
    const from = query.ray.origin;
    return native.distanceToSquared(from) <= linked.distanceToSquared(from) ? native : linked;
  };

  private nativeAlong(ray: THREE.Ray): THREE.Vector3 | null {
    this.anchorRaycaster.ray.copy(ray);
    const planes = this.renderer.clippingPlanes;
    for (const h of this.anchorRaycaster.intersectObjects(this.nativeRoot.children, true)) {
      if (!(h.object instanceof THREE.Mesh || h.object instanceof THREE.InstancedMesh)) continue;
      if (!shownInScene(h.object) || !keptByPlanes(planes, h.point)) continue;
      return h.point.clone();
    }
    return null;
  }

  private linkedAlong(query: ZoomAnchorQuery): THREE.Vector3 | null {
    if (this.references.size === 0) return null;
    const hit = this.linkedAnchor && liesOnRay(query.ray, this.linkedAnchor) ? this.linkedAnchor : null;
    const missedHere = this.linkedMiss !== null && sameRay(this.linkedMiss, query.ray);
    if (!hit && !missedHere) this.castLinked(query);
    return hit;
  }

  private castLinked(query: ZoomAnchorQuery) {
    if (this.linkedCast) return;
    const { camera } = query;
    const ray = query.ray.clone();
    const mouse = new THREE.Vector2(query.clientX, query.clientY);
    this.linkedCast = (async () => {
      let best: { point: THREE.Vector3; distance: number } | null = null;
      for (const { model } of this.references.values()) {
        if (!model.object.visible) continue;
        const result = await model.raycast({ camera, mouse, dom: this.renderer.domElement });
        if (result && (!best || result.distance < best.distance)) best = { point: result.point.clone(), distance: result.distance };
      }
      if (this.disposed) return;
      this.linkedAnchor = best?.point ?? null;
      this.linkedMiss = best ? null : ray;
    })()
      .catch((err: unknown) => console.error("[ModelViewer3D] wheel zoom ray cast on a linked model failed; zooming toward the orbit plane", err))
      .finally(() => {
        this.linkedCast = null;
      });
  }

  /** Bounding box of the authored (editable) model, scene metres; empty when there is none. */
  authoredBox(): THREE.Box3 {
    return new THREE.Box3().setFromObject(this.nativeRoot);
  }

  /** The authored work plus `marginM` of its surroundings, or the whole scene when nothing is authored. */
  async workBox(marginM = 30): Promise<THREE.Box3> {
    const work = this.authoredBox();
    const scene = await this.sceneBox();
    if (work.isEmpty()) return scene;
    const box = work.clone().expandByVector(new THREE.Vector3(marginM, 0, marginM));
    box.min.y = scene.min.y;
    box.max.y = scene.max.y;
    return box;
  }

  /**
   * `followInsets: false`: a panel opening over the canvas later leaves the camera where it is. The whole
   * model's plan opens framed, and selecting in it opens Properties: re-framing for that panel moved the
   * drawing between a click and the drag after it, so the drag landed beside what was just selected.
   */
  async frame(box?: THREE.Box3, animate = true, opts: { readonly followInsets?: boolean } = {}) {
    this.controls.clearPassThrough();
    this.emitPassThrough(false);
    const found = box ?? (await this.sceneBox());
    // Nothing linked or drawn yet: frame a room-sized area at the origin so a first part is visible when placed.
    const target = found.isEmpty() ? new THREE.Box3(new THREE.Vector3(-10, 0, -10), new THREE.Vector3(10, 3, 10)) : found;
    if (this.mode === "plan") {
      await this.applyPlanFit(target, animate, opts.followInsets ?? true);
    } else {
      this.planFitted = null;
      // fitToBox snaps to an axis-aligned face; keep a three-quarter view instead.
      await this.controls.rotateTo(Math.PI * 0.8, Math.PI / 3.6, false);
      await this.controls.fitToSphere(target.getBoundingSphere(new THREE.Sphere()), animate);
    }
    await this.fragments.update(true);
  }

  /** Fit a plan rectangle to the uncovered canvas and remember it until someone pans or zooms. */
  private async applyPlanFit(box: THREE.Box3, animate: boolean, followInsets: boolean) {
    const fit = planFit({ minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z }, this.planUpDeg, this.size(), this.frameInsets);
    this.ortho.top = fit.half;
    this.ortho.bottom = -fit.half;
    const center = new THREE.Vector3(fit.center.x, 0, fit.center.z);
    this.planFitted = { box: box.clone(), center, followInsets };
    this.resize();
    const eye = this.planEye(center);
    await this.controls.setLookAt(eye.x, 200, eye.z, center.x, 0, center.z, animate);
    await this.controls.zoomTo(1, animate);
  }

  /** The last plan fit still stands: the camera sits where it put it, at zoom 1. */
  private planFitHolds(): boolean {
    if (this.mode !== "plan" || !this.planFitted) return false;
    const target = this.controls.getTarget(new THREE.Vector3(), true);
    return Math.abs(this.ortho.zoom - 1) < 1e-3 && Math.hypot(target.x - this.planFitted.center.x, target.z - this.planFitted.center.z) < 1e-3;
  }

  /**
   * Canvas edges (px) covered by panels drawn over it. A plan that was just
   * framed is framed again into the part still visible, so a crop box never
   * opens with a side (and its grip) under the properties panel.
   */
  setFrameInsets(insets: FrameInsets) {
    const same = insets.left === this.frameInsets.left && insets.right === this.frameInsets.right && insets.top === this.frameInsets.top && insets.bottom === this.frameInsets.bottom;
    if (same) return;
    const refit = this.planFitHolds() && this.planFitted?.followInsets === true;
    this.frameInsets = insets;
    if (refit && this.planFitted) void this.applyPlanFit(this.planFitted.box, false, true).catch((err: unknown) => console.error("[ModelViewer3D] re-framing the plan for the panel failed", err));
  }

  async lookAtPoint(point: THREE.Vector3, distance: number) {
    await this.lookFrom(new THREE.Vector3(point.x + distance * 0.7, point.y + distance * 0.6, point.z + distance * 0.7), point, true);
  }

  // ---------------------------------------------------------------- orientation

  /** The 3D camera's angles (see orientation.ts); null while looking down in plan, where there is nothing to turn. */
  orientation(): Orientation | null {
    if (this.mode === "plan") return null;
    return { azimuth: this.controls.azimuthAngle, polar: this.controls.polarAngle };
  }

  /** Turn the camera to look from an orientation, the short way round, about the current orbit point (the point a click set, else the middle of the model). */
  async orientTo(target: Orientation) {
    if (this.mode === "plan") return;
    await this.controls.rotateTo(nearestTurn(this.controls.azimuthAngle, target.azimuth), target.polar, true);
  }

  /** Orbit by an angle (dragging the axis navigator). Free: it never settles on a preset view. */
  orbitBy(azimuth: number, polar: number) {
    if (this.mode === "plan" || !this.controls.enabled) return;
    void this.controls.rotate(azimuth, polar, true);
  }

  /** Everything visible, as a kernel plan rectangle in mm; null when nothing is loaded or drawn. */
  async sceneRectMm(): Promise<PlanRectMm | null> {
    const box = await this.sceneBox();
    if (box.isEmpty()) return null;
    return { min: { x: Math.round(box.min.x / MM), y: Math.round(-box.max.z / MM) }, max: { x: Math.round(box.max.x / MM), y: Math.round(-box.min.z / MM) } };
  }

  // ---------------------------------------------------------------- origin and orientation

  /**
   * Put the origin marker at a scene point and show or hide it. Its arrows are
   * drawn here; the overlay draws the axis lines and label from `originGizmoScreen`.
   */
  setOriginGizmo(position: Vec3Tuple, visible: boolean) {
    this.origin.position.set(...position);
    this.origin.visible = visible;
    this.originAxes.position.set(...position);
    this.originAxes.visible = visible && this.mode === "3d";
    for (const listener of this.cameraListeners) listener();
  }

  /** True when the 3D viewport renders depth-aware origin axis lines (dimmed behind building geometry). */
  usesDepthAwareOriginAxes(): boolean {
    return this.mode === "3d";
  }

  /** Where the origin marker and its axis lines are on the canvas (px from its top-left); null while hidden. */
  originGizmoScreen(): GizmoScreen | null {
    if (!this.origin.visible) return null;
    const { width, height } = this.size();
    return gizmoScreen(this.camera(), this.origin.position, width, height);
  }

  /** The marker handle under a client point: the point (move in plan), an arrow (move along it), or null. */
  originHandleAt(clientX: number, clientY: number): GizmoHandle | null {
    const screen = this.originGizmoScreen();
    if (!screen) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    return gizmoHandleAt(screen, { x: clientX - rect.left, y: clientY - rect.top });
  }

  /** Where a scene point (metres) is on the canvas (px from its top-left); null when it's behind the camera. */
  screenPointOf(position: Vec3Tuple): { x: number; y: number } | null {
    const { width, height } = this.size();
    return pointOnScreen(this.camera(), new THREE.Vector3(...position), width, height);
  }

  /** Where a scene point (metres) is in page (client) pixels; null when it's behind the camera. */
  clientPointOf(position: Vec3Tuple): { x: number; y: number } | null {
    const p = this.screenPointOf(position);
    if (!p) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: rect.left + p.x, y: rect.top + p.y };
  }

  /** The project origin (scene metres): what the 3D view orbits around while no orbit point is chosen and nothing is loaded or drawn. */
  setProjectOrigin(position: Vec3Tuple) {
    this.projectOrigin.set(...position);
    void this.refreshOrbitFallback();
  }

  /** What the 3D view orbits about now: the point the last click or wheel zoom chose, else the middle of the model. */
  orbitPoint(): Vec3Tuple {
    // setOrbitPoint moves the controls' target onto the point without moving the camera.
    const out = new THREE.Vector3();
    this.controls.getTarget(out);
    return [out.x, out.y, out.z];
  }

  /**
   * Which way is up in plan: degrees clockwise from plan north (0 = plan north
   * up; the true north angle puts true north up). Turns the open plan in place.
   */
  setPlanUp(deg: number) {
    if (deg === this.planUpDeg) return;
    this.planUpDeg = deg;
    if (this.mode !== "plan") return;
    const target = new THREE.Vector3();
    this.controls.getTarget(target);
    const enabled = this.controls.enabled;
    this.controls.dispose();
    this.ortho.up.copy(planUpVector(deg));
    this.controls = this.makeControls(this.ortho);
    const eye = this.planEye(target);
    void this.controls.setLookAt(eye.x, 200, eye.z, target.x, 0, target.z, false);
    this.controls.mouseButtons.left = CameraControls.ACTION.TRUCK;
    this.controls.touches.one = CameraControls.ACTION.TOUCH_TRUCK;
    this.controls.minPolarAngle = 0;
    this.controls.maxPolarAngle = 0;
    this.carryControlState(enabled);
    for (const { model } of this.references.values()) model.useCamera(this.camera());
    for (const listener of this.cameraListeners) listener();
  }

  getPlanUp(): number {
    return this.planUpDeg;
  }

  /** A hair below the target on screen, so a straight-down camera knows which way is up. */
  private planEye(target: THREE.Vector3): THREE.Vector3 {
    return target.clone().addScaledVector(planUpVector(this.planUpDeg), -0.0001);
  }

  // ---------------------------------------------------------------- picking

  private ndc(clientX: number, clientY: number): THREE.Vector2 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  }

  /**
   * Synchronous hit test against authored elements only. Pointer-down uses it so a
   * drag on ductwork can stop the camera before the camera starts moving.
   */
  pickNative(clientX: number, clientY: number, accept?: (elementId: string) => boolean): (Pick & { source: "native"; distance: number }) | null {
    // An 8" branch is a few pixels wide in plan; forgive a near miss.
    return pickPreferringSolid(
      PICK_TOLERANCE_PX,
      (dx, dy) => this.pickNativeExact(clientX + dx, clientY + dy, accept),
      () => (this.mode === "plan" ? this.pickPlanNearMiss(clientX, clientY, (id) => !this.isSeeThroughPick(id) && (!accept || accept(id))) : null),
    );
  }

  /** Drawn see-through over the model, so it loses a pick to anything solid under the pointer. */
  private isSeeThroughPick(elementId: string): boolean {
    const group = this.solidsById.get(elementId)?.[0]?.group;
    return group !== undefined && SEE_THROUGH_PICK_GROUPS.has(group);
  }

  /** A draw changed the solids: bring the footprint grid up to date when the page is idle, never inside the draw. */
  private markPlanFootprintsStale() {
    this.planFootprintsStale = true;
    if (this.planFootprintsIdle !== null || typeof window === "undefined") return;
    const run = () => {
      this.planFootprintsIdle = null;
      this.syncPlanFootprints();
    };
    this.planFootprintsIdle = typeof window.requestIdleCallback === "function" ? { id: window.requestIdleCallback(run, { timeout: 500 }), idle: true } : { id: window.setTimeout(run, 0), idle: false };
  }

  private syncPlanFootprints() {
    if (!this.planFootprintsStale) return;
    this.planFootprints.sync(this.solidsById);
    this.planFootprintsStale = false;
  }

  /** Plan: what lies between the tolerance rays (a receptacle under a pixel at a far zoom), by its footprint. */
  private pickPlanNearMiss(clientX: number, clientY: number, accept?: (elementId: string) => boolean): (Pick & { source: "native"; distance: number }) | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0) return null;
    this.syncPlanFootprints();
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.ortho);
    const at = this.raycaster.ray.origin;
    const metresPerPx = (this.ortho.right - this.ortho.left) / this.ortho.zoom / rect.width;
    const planes = this.renderer.clippingPlanes;
    const v = new THREE.Vector3();
    const { hit } = this.planFootprints.nearMiss(
      { x: at.x, z: at.z },
      metresPerPx * PICK_NEAR_MISS_PX,
      (s) => !this.hiddenElements.has(s.elementId) && !this.hiddenGroups.has(s.group) && keptByPlanes(planes, v.set(s.center[0], s.center[1], s.center[2])) && (!accept || accept(s.elementId)),
    );
    if (!hit) return null;
    const point = new THREE.Vector3(at.x, hit.center[1], at.z);
    return { source: "native", elementId: asElementId(hit.elementId), point, distance: this.ortho.position.distanceTo(point) };
  }


  /**
   * `pickNative`, unless a linked model's surface is in front of it (from the
   * linked models' last cast on this ray): what hover names and a drag grabs
   * is what the person sees under the pointer.
   */
  pickNativeInFront(clientX: number, clientY: number, accept?: (elementId: string) => boolean): (Pick & { source: "native"; distance: number }) | null {
    const native = this.pickNative(clientX, clientY, accept);
    if (!native || this.references.size === 0) return native;
    const front = this.surfacePicker.pick(this.surfaceQuery(clientX, clientY));
    return nativeHiddenByLinked(front, native.distance, (id) => this.referenceToneOf(id)) ? null : native;
  }

  /**
   * Other exact, visible native hits under this plan point. Asked by Tab or by
   * a click confirming a cycle, never on an ordinary pointer move. Reuses
   * the native scene's ray intersection and linked-surface occlusion.
   */
  pickPlanOverlaps(clientX: number, clientY: number, accept: (id: string) => boolean): readonly NativeHit[] {
    if (this.mode !== "plan") return [];
    const front = this.references.size === 0 ? null : this.surfacePicker.pick(this.surfaceQuery(clientX, clientY));
    const picks = [];
    for (const hit of this.nativeHits(clientX, clientY, accept)) {
      if (!hit.seeThrough && !nativeHiddenByLinked(front, hit.pick.distance, (id) => this.referenceToneOf(id))) picks.push(hit.pick);
    }
    return uniquePlanPicks(picks);
  }

  private *nativeHits(clientX: number, clientY: number, accept?: (elementId: string) => boolean): Iterable<{ readonly pick: NativeHit; readonly seeThrough: boolean }> {
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera());
    const planes = this.renderer.clippingPlanes;
    const previewPartId = this.positionPreview?.part.id ?? null;
    for (const h of this.raycaster.intersectObjects(this.nativePickRoots, true)) {
      if (!keptByPlanes(planes, h.point)) continue;
      if (!(h.object instanceof THREE.Mesh || h.object instanceof THREE.InstancedMesh)) continue;
      const id = this.hitElementId(h);
      if (typeof id !== "string" || (accept && !accept(id))) continue;
      // The saved meshes keep their id while a private pose is drawn. Only the
      // replacement's own ray hits are valid for that id until the preview clears.
      if (id === previewPartId && h.object.userData.positionPreview !== true) continue;
      const seeThrough = this.isSeeThroughPick(id);
      yield { pick: { source: "native", elementId: asElementId(id), point: h.point, distance: h.distance }, seeThrough };
    }
  }

  /** `accept` skips hits it rejects (a live preview's own pieces, for example) and looks behind them. */
  private pickNativeExact(clientX: number, clientY: number, accept?: (elementId: string) => boolean): { readonly solid: NativeHit | null; readonly seeThrough: NativeHit | null } | null {
    let seeThrough: NativeHit | null = null;
    for (const hit of this.nativeHits(clientX, clientY, accept)) {
      if (!hit.seeThrough) return { solid: hit.pick, seeThrough };
      seeThrough ??= hit.pick;
    }
    return seeThrough !== null ? { solid: null, seeThrough } : null;
  }

  async pick(clientX: number, clientY: number): Promise<Pick | null> {
    // Fragments converts client pixels itself (screenToCast); it does not take NDC.
    const mouse = new THREE.Vector2(clientX, clientY);
    const native = this.pickNative(clientX, clientY);
    let best: Pick | null = native ? { source: "native", elementId: native.elementId, point: native.point } : null;
    let bestDistance = native?.distance ?? Infinity;
    for (const [referenceId, { model }] of this.references) {
      if (!model.object.visible) continue;
      // Our own element under the pointer beats a halftone or see-through linked model, even nearer.
      if (!referenceMayWinPick(this.referenceToneOf(referenceId), native !== null)) continue;
      const result = await model.raycast({ camera: this.camera(), mouse, dom: this.renderer.domElement });
      if (result && result.distance < bestDistance) {
        best = { source: "reference", referenceId, localId: result.localId, point: result.point };
        bestDistance = result.distance;
      }
    }
    // A symbol is drawn on top of what it sits in (a receptacle on a wall): it wins a near tie.
    const marker = this.pickMarker(clientX, clientY);
    if (marker && marker.distance <= bestDistance + MARKER_PICK_SLACK_M) best = marker.pick;
    return best;
  }

  private pickMarker(clientX: number, clientY: number): { pick: Pick & { source: "marker" }; distance: number } | null {
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera());
    const visible = [...this.markers.values()].filter((m) => m.group.visible).map((m) => m.group);
    const planes = this.renderer.clippingPlanes;
    for (const h of this.raycaster.intersectObjects(visible, true)) {
      if (!(h.object instanceof THREE.Sprite) || !h.object.visible) continue;
      if (!keptByPlanes(planes, h.point)) continue;
      const { markerId, referenceId } = h.object.userData;
      if (typeof markerId === "string" && typeof referenceId === "string") {
        return { pick: { source: "marker", referenceId, markerId, point: h.point }, distance: h.distance };
      }
    }
    return null;
  }

  /**
   * The pointer's nearest point on the vertical line through plan (x, y), and
   * how far from that line the pointer is on screen: routing snaps to vertical
   * when the pointer comes near the last point's vertical line.
   */
  verticalPointAt(clientX: number, clientY: number, x: number, y: number): { elevationMm: number; pixelDistance: number } | null {
    if (this.mode === "plan") return null;
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera());
    const ray = this.raycaster.ray;
    const [sx, , sz] = [x * MM, 0, -y * MM];
    // Closest points between the ray and the vertical line (sx, t, sz).
    const u = ray.direction;
    const w0 = new THREE.Vector3(ray.origin.x - sx, ray.origin.y, ray.origin.z - sz);
    const b = u.y;
    const d = u.dot(w0);
    const e = w0.y;
    const denom = 1 - b * b;
    if (denom < 1e-6) return null;
    const t = (b * e - d) / denom;
    if (t < 0) return null;
    const lineY = (e - b * d) / denom;
    const onLine = new THREE.Vector3(sx, lineY, sz);
    const rect = this.renderer.domElement.getBoundingClientRect();
    const p = onLine.clone().project(this.camera());
    const px = rect.left + ((p.x + 1) / 2) * rect.width;
    const py = rect.top + ((1 - p.y) / 2) * rect.height;
    return { elevationMm: lineY / MM, pixelDistance: Math.hypot(px - clientX, py - clientY) };
  }

  /**
   * The nearest visible, unclipped surface under the pointer (authored work
   * and linked models; the crop box, plan cut and section planes apply),
   * in kernel mm. Linked models answer from their last cast along this ray;
   * `onSurfaceHit` fires when a newer one lands. Never hits the ghost, the
   * hover highlight or the route-join marker.
   */
  pickSurface(clientX: number, clientY: number, accept?: (elementId: string) => boolean): SurfaceHit | null {
    const hit = this.surfacePicker.pick(this.surfaceQuery(clientX, clientY), accept);
    return hit ? toSurfaceHit(hit) : null;
  }

  /** `pickSurface`, waiting for the linked models (for a click that came before its hover cast landed). */
  async pickSurfaceAsync(clientX: number, clientY: number, accept?: (elementId: string) => boolean): Promise<SurfaceHit | null> {
    const hit = await this.surfacePicker.pickAsync(this.surfaceQuery(clientX, clientY), accept);
    return hit ? toSurfaceHit(hit) : null;
  }

  /** Told true when a wheel zoom carried the eye through the surface it zoomed toward, false once that no longer applies. */
  onPassThroughChange(listener: (passed: boolean) => void): () => void {
    this.passThroughListeners.add(listener);
    return () => this.passThroughListeners.delete(listener);
  }

  /** Put the eye back where it was just before it went through a surface (the person asked). False when there is nothing to step out of. */
  stepBackOut(): boolean {
    const stepped = this.controls.stepBackOut();
    this.emitPassThrough(false);
    return stepped;
  }

  /** The person dismissed the "zoomed through" notice: keep the view, forget the way back. */
  dismissPassThrough() {
    this.controls.clearPassThrough();
    this.emitPassThrough(false);
  }

  private readonly passThroughListeners = new Set<(passed: boolean) => void>();

  private emitPassThrough(passed: boolean) {
    for (const listener of this.passThroughListeners) listener(passed);
  }

  /** The surface under this pixel is known now (nothing linked is shown, or its cast on this ray landed): a click can act at once. */
  surfaceSettledAt(clientX: number, clientY: number): boolean {
    return this.surfacePicker.settled(this.surfaceQuery(clientX, clientY));
  }

  /** Told when a linked-model surface cast lands: re-run the preview at the last pointer. */
  onSurfaceHit(listener: () => void): () => void {
    this.surfaceListeners.add(listener);
    return () => this.surfaceListeners.delete(listener);
  }

  private surfaceQuery(clientX: number, clientY: number): SurfaceQuery {
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera());
    return { ray: this.raycaster.ray.clone(), clientX, clientY };
  }

  private readonly surfaceListeners = new Set<() => void>();
  private readonly surfacePicker = new SurfacePicker(
    (ray, accept) => this.nativeSurfaceAlong(ray, accept),
    (query) => this.linkedSurfaceAlong(query),
    () => {
      for (const listener of this.surfaceListeners) listener();
    },
    () => [...this.references.values()].some(({ model }) => model.object.visible),
  );

  private nativeSurfaceAlong(ray: THREE.Ray, accept?: (elementId: string) => boolean): SceneSurfaceHit | null {
    this.anchorRaycaster.ray.copy(ray);
    const planes = this.renderer.clippingPlanes;
    const targets = this.visualAssetRoot.visible && this.visualAssetRoot.children.length > 0
      ? [...this.nativeRoot.children, ...this.visualAssetRoot.children]
      : this.nativeRoot.children;
    for (const h of this.anchorRaycaster.intersectObjects(targets, true)) {
      if (!(h.object instanceof THREE.Mesh || h.object instanceof THREE.InstancedMesh)) continue;
      if (!shownInScene(h.object) || !keptByPlanes(planes, h.point)) continue;
      const id = this.hitElementId(h);
      if (typeof id === "string" && accept && !accept(id)) continue;
      let normal: THREE.Vector3 | null = null;
      if (h.face) {
        const world = new THREE.Matrix4().copy(h.object.matrixWorld);
        if (h.object instanceof THREE.InstancedMesh && h.instanceId !== undefined) {
          const instance = new THREE.Matrix4();
          h.object.getMatrixAt(h.instanceId, instance);
          world.multiply(instance);
        }
        normal = facingRay(h.face.normal.clone().applyMatrix3(new THREE.Matrix3().getNormalMatrix(world)), ray);
      }
      return { point: h.point.clone(), normal, distance: h.distance, elementId: typeof id === "string" ? id : null, linked: null };
    }
    return null;
  }

  private async linkedSurfaceAlong(query: SurfaceQuery): Promise<SceneSurfaceHit | null> {
    if (this.references.size === 0) return null;
    const camera = this.camera();
    const mouse = new THREE.Vector2(query.clientX, query.clientY);
    let best: SceneSurfaceHit | null = null;
    for (const [referenceId, { model }] of this.references) {
      if (!model.object.visible) continue;
      const result = await model.raycast({ camera, mouse, dom: this.renderer.domElement });
      if (!result || (best && result.distance >= best.distance)) continue;
      best = { point: result.point.clone(), normal: result.normal ? facingRay(result.normal, query.ray) : null, distance: result.distance, elementId: null, linked: { referenceId, localId: result.localId } };
    }
    return best;
  }

  /** How far below level the camera looks, degrees: 0 looking level, 90 straight down (and in plan). */
  viewPitchDeg(): number {
    if (this.mode === "plan") return 90;
    const dir = this.camera().getWorldDirection(new THREE.Vector3());
    return (Math.asin(Math.min(1, Math.max(-1, -dir.y))) * 180) / Math.PI;
  }

  /**
   * Where the cursor meets the upright plane through a model point that faces
   * the camera (kernel mm; z above project zero). From a low view this is how a
   * drag follows the pointer both sideways and up and down. Null looking
   * straight down or when the ray runs along the plane.
   */
  facingPointAt(clientX: number, clientY: number, x: number, y: number, elevationMm: number): { x: number; y: number; z: number } | null {
    const camera = this.camera();
    const facing = camera.getWorldDirection(new THREE.Vector3()).setY(0);
    if (facing.lengthSq() < 1e-8) return null;
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), camera);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(facing.normalize(), new THREE.Vector3(...kernelToScene(x, y, elevationMm)));
    const point = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    return point ? { ...sceneToKernel(point), z: point.y / MM } : null;
  }

  /** Where the cursor meets the horizontal plane at `elevationMm`, in kernel plan millimetres. */
  planPointAt(clientX: number, clientY: number, elevationMm: number): { x: number; y: number } | null {
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera());
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -elevationMm * MM);
    const point = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    return point ? sceneToKernel(point) : null;
  }

  /** A file owns both its fragment ids and its device marker ids. */
  get selectedReferenceId(): string | null {
    const pick = this.selected;
    return pick && pick.source !== "native" ? pick.referenceId : null;
  }

  async select(pick: Pick | null) {
    const before = this.selected?.source === "reference" ? this.selected.referenceId : null;
    this.selected = pick;
    this.clearReferencePick();
    // Only the linked models losing or gaining the highlight repaint; the rest keep their tone untouched.
    const touched = new Set([before, pick?.source === "reference" ? pick.referenceId : null].filter((id): id is string => id !== null));
    for (const id of touched) {
      const entry = this.references.get(id);
      if (entry) await this.paintReference(id, entry);
      // A newer pick may have repainted while the linked worker answered.
      if (this.selected !== pick) return;
    }
    if (this.markerMaterials) {
      const { normal, selected } = this.markerMaterials;
      for (const [referenceId, { items }] of this.markers) {
        for (const { sprite, spec } of items) {
          sprite.material = pick?.source === "marker" && pick.referenceId === referenceId && pick.markerId === spec.id ? selected : normal;
        }
      }
    }
    // Draw selection uniformly as an outline on `selectedRoot`, never a tint,
    // so every element (individual, batched wall, or instanced) keeps its real PBR material
    // visible live while editing materials/UVs, and deselection never strips `materialId`.
    const nextSelectedId = pick?.source === "native" ? pick.elementId : null;
    if (nextSelectedId !== null || this.selectedOverlayShown) {
      this.drawOverlay(this.selectedRoot, nextSelectedId ? new Set([nextSelectedId]) : null, this.palette.selected);
      this.selectedOverlayShown = nextSelectedId !== null;
    }
    if (this.highlightIds) this.drawHighlight();
    this.syncCropCaps();
    this.renderDirty = true;
    // Selecting does not move the orbit point: a completed click (setOrbitPoint) or a wheel zoom sets it.
    await this.fragments.update(true);
  }

  /** Select an authored element by id (a pick made in a plan or section drawing); null clears. */
  async selectElement(elementId: ElementId | null) {
    await this.select(elementId ? { source: "native", elementId, point: new THREE.Vector3() } : null);
  }

  /** The selected thing's box in kernel millimetres (see `pickBoxMm`); null when nothing is selected or it can't be measured. */
  async selectedBoxMm(): Promise<Aabb3 | null> {
    return this.selected ? this.pickBoxMm(this.selected) : null;
  }

  /** The picked thing's bounding box in kernel millimetres (plan x / y, z = absolute elevation); null when it can't be measured. */
  async pickBoxMm(pick: Pick): Promise<{ min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } | null> {
    const box = new THREE.Box3();
    if (pick.source === "native") {
      for (const entry of this.nativeEntries) {
        if (entry.elementId === pick.elementId && !entry.batch && !(entry.object instanceof THREE.InstancedMesh)) box.expandByObject(entry.object);
      }
      // A batched element contributes only its own solids, built in world axes.
      if (this.batchedIds.has(pick.elementId)) {
        const v = new THREE.Vector3();
        for (const s of this.solidsById.get(pick.elementId) ?? []) {
          const p = s.mesh?.positions;
          if (!p) continue;
          for (let i = 0; i < p.length; i += 3) box.expandByPoint(v.set((p[i] ?? 0) + s.center[0], (p[i + 1] ?? 0) + s.center[1], (p[i + 2] ?? 0) + s.center[2]));
        }
      }
    } else if (pick.source === "reference") {
      const ref = this.references.get(pick.referenceId);
      if (ref) box.copy(await ref.model.getMergedBox([pick.localId]));
    }
    if (box.isEmpty()) return null;
    // Scene: x east, y up, z south (metres); kernel: x east, y north, z up (mm).
    return { min: { x: box.min.x / MM, y: -box.max.z / MM, z: box.min.y / MM }, max: { x: box.max.x / MM, y: -box.min.z / MM, z: box.max.y / MM } };
  }

  /** Turn camera navigation (buttons and wheel) off or on, e.g. while an overlay drags a grip. */
  setNavigationEnabled(enabled: boolean) {
    this.controls.enabled = enabled;
  }

  /**
   * An edit takes the pointer (`owner` names it: a duct drag, a route stroke, a
   * box). Until every claim is released, mouse buttons and touches do not move
   * the camera and the orbit point stays put; the wheel still zooms. Survives
   * switching between plan and 3D. Returns the release (safe to call twice).
   */
  claimPointer(owner: string): () => void {
    const token = Symbol(owner);
    this.pointerClaims.add(token);
    this.controls.setPointerBlocked(true);
    return () => {
      if (!this.pointerClaims.delete(token)) return;
      if (this.pointerClaims.size === 0) this.controls.setPointerBlocked(false);
    };
  }

  /** True while an edit owns the pointer. */
  pointerClaimed(): boolean {
    return this.pointerClaims.size > 0;
  }

  /** New controls (plan / 3D / projection / plan-up) start free; carry the switch and the claims across. */
  private carryControlState(enabled: boolean) {
    this.controls.enabled = enabled;
    this.controls.setPointerBlocked(this.pointerClaims.size > 0);
  }

  /** Display or clear a trade-agnostic 3D false-color scalar heatmap overlay over floors/workplanes. */
  setScalarHeatmap(overlay: ScalarHeatmapOverlay | null): void {
    disposeObject(this.scalarHeatmapRoot);
    this.scalarHeatmapRoot.clear();
    if (!overlay || overlay.cells.length === 0) return;
    this.scalarHeatmapRoot.add(buildScalarHeatmapGroup(overlay));
  }

  dispose() {
    if (this.planFootprintsIdle) {
      if (this.planFootprintsIdle.idle) window.cancelIdleCallback(this.planFootprintsIdle.id);
      else window.clearTimeout(this.planFootprintsIdle.id);
      this.planFootprintsIdle = null;
    }
    this.disposed = true;
    this.assetCapsDirty = false;
    this.cropCaps?.dispose();
    this.cropCaps = null;
    this.releaseCameraMode();
    this.cameraModeListeners.clear();
    this.stopWalkOnBlur();
    this.walkListeners.clear();
    this.walkSpeedListeners.clear();
    this.surfacePicker.dispose();
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    const disposed = new Set<THREE.BufferGeometry>();
    for (const entry of this.nativeEntries) disposeObject(entry.object, disposed);
    disposeObject(this.ghostRoot);
    this.clearPositionPreview();
    this.clearTravelGhost();
    this.travelGhostMaterial?.dispose();
    this.travelGhostMaterial = null;
    disposeObject(this.redlineBeforeRoot);
    disposeObject(this.redlineAfterRoot);
    disposeObject(this.joinRoot);
    disposeObject(this.planSymbolRoot);
    disposeObject(this.cadUnderlayRoot);
    disposeObject(this.scalarHeatmapRoot);
    this.lightingController?.dispose();
    disposeObject(this.selectedRoot);
    disposeObject(this.referencePickRoot);
    disposeObject(this.xrayRoot);
    for (const { texture } of this.planTextTextures.values()) texture.dispose();
    this.planTextTextures.clear();
    disposeObject(this.originAxes);
    disposeObject(this.origin);
    this.cropOutline.dispose();
    if (this.markerMaterials) {
      for (const m of [this.markerMaterials.normal, this.markerMaterials.selected]) {
        m.map?.dispose();
        m.dispose();
      }
    }
    this.gameWalk.dispose();
    this.activeBackend?.dispose();
    this.activeBackend = null;
    this.sunCsm?.dispose();
    this.sunCsm = null;
    this.physicalSky?.dispose();
    this.physicalSky = null;
    this.visualAssetManager?.dispose();
    this.visualAssetManager = null;
    this.visualFallbackMeshes.clear();
    this.siteContextRenderer?.dispose();
    this.surfaceDecalRenderer?.dispose();
    this.planarReflectionController?.dispose();
    this.atmosphereListeners.clear();
    for (const entry of this.materials.values()) entry.material.dispose();
    this.materials.clear();
    for (const entry of this.toneMaterials.values()) entry.material.dispose();
    this.toneMaterials.clear();
    this.dashedEdge?.dispose();
    disposeEnvironmentTexture(this.studioEnv);
    this.studioEnv = null;
    this.sunLight?.shadow.map?.dispose();
    this.palette.dispose();
    pendingFragmentsDispose = pendingFragmentsDispose
      .then(() => this.fragments.dispose())
      .catch(() => undefined);
    const canvasEl = this.renderer.domElement;
    this.pace.dispose();
    canvasEl.removeEventListener("webglcontextlost", this.onContextLostHandler);
    canvasEl.removeEventListener("webglcontextrestored", this.onContextRestoredHandler);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisibilityChangeHandler);
    }
    this.renderer.dispose();
    // Avoid calling forceContextLoss() on routine unmount/HMR — synchronous WEBGL_lose_context trips
    // macOS Chrome ANGLE/Metal GPU process crashes. Shrink the detached backing store cleanly instead.
    canvasEl.width = 0;
    canvasEl.height = 0;
    canvasEl.remove();
  }
}

/** Box and cylinder solids are unit primitives; fittings carry their own sheet-metal triangles. */
function solidGeometry(s: Solid): THREE.BufferGeometry {
  if (s.shape === "mesh" && s.mesh) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(s.mesh.positions, 3));
    if (s.mesh.uvs && s.mesh.uvs.length === (s.mesh.positions.length / 3) * 2) {
      g.setAttribute("uv", new THREE.BufferAttribute(s.mesh.uvs.slice(), 2));
    }
    g.setIndex(new THREE.BufferAttribute(s.mesh.indices, 1));
    g.computeVertexNormals();
    return g;
  }
  return s.shape === "box" ? new THREE.BoxGeometry(s.size[0], s.size[1], s.size[2]) : new THREE.CylinderGeometry(s.size[1] / 2, s.size[1] / 2, s.size[0], 24);
}

function placeSolid(object: THREE.Object3D, s: Solid) {
  object.position.set(s.center[0], s.center[1], s.center[2]);
  object.userData.group = s.group;
  if (s.tint !== undefined) object.userData.tint = s.tint;
  const [rx, ry, rz] = solidRotation(s);
  object.rotation.set(rx, ry, rz, "YXZ");
}

// Three generic constructors narrow to untyped materials and buffers with a
// bare instanceof check. Keep the library's default types at traversal boundaries.
function isMesh(object: THREE.Object3D): object is THREE.Mesh {
  return object instanceof THREE.Mesh;
}

function isInstancedMesh(object: THREE.Object3D): object is THREE.InstancedMesh {
  return object instanceof THREE.InstancedMesh;
}

function isLineSegments(object: THREE.Object3D): object is THREE.LineSegments {
  return object instanceof THREE.LineSegments;
}

function disposeObject(object: THREE.Object3D, disposed?: Set<THREE.BufferGeometry>) {
  object.traverse((child) => {
    if ((!isMesh(child) && !isLineSegments(child)) || disposed?.has(child.geometry)) return;
    disposed?.add(child.geometry);
    child.geometry.dispose();
  });
}

function travelEnvelopeGeometry(envelope: PlacedClearance): THREE.BufferGeometry {
  const lower = envelope.corners.map((point) => kernelToScene(point.x, point.y, envelope.bottomMm));
  const upper = envelope.corners.map((point) => kernelToScene(point.x, point.y, envelope.topMm));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([...lower, ...upper].flatMap((point) => [...point]), 3));
  geometry.setIndex([
    0, 2, 1, 0, 3, 2,
    4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4,
    1, 2, 6, 1, 6, 5,
    2, 3, 7, 2, 7, 6,
    3, 0, 4, 3, 4, 7,
  ]);
  geometry.computeVertexNormals();
  return geometry;
}

async function storeyItems(model: FragmentsModel): Promise<{ name: string; localIds: number[] }[]> {
  const tree = await model.getSpatialStructure();
  const storeys: { localId: number; children: SpatialNode[] }[] = [];
  // The tree alternates category groups (category set, no id) and items (id, no category).
  const walk = (node: SpatialNode) => {
    if (node.category === "IFCBUILDINGSTOREY") {
      for (const item of node.children ?? []) if (item.localId !== null) storeys.push({ localId: item.localId, children: item.children ?? [] });
      return;
    }
    for (const c of node.children ?? []) walk(c);
  };
  walk(tree);
  if (storeys.length === 0) return [];
  const names = await model.getItemsData(
    storeys.map((s) => s.localId),
    { attributesDefault: false, attributes: ["Name"] },
  );
  return storeys.map((s, i) => {
    const ids: number[] = [];
    const collect = (n: SpatialNode) => {
      if (n.localId !== null) ids.push(n.localId);
      for (const c of n.children ?? []) collect(c);
    };
    for (const c of s.children) collect(c);
    return { name: attributeText(names[i], "Name") ?? `Level ${i + 1}`, localIds: ids };
  });
}

interface SpatialNode {
  readonly category: string | null;
  readonly localId: number | null;
  readonly children?: SpatialNode[];
}

function attributeText(item: unknown, key: string): string | null {
  if (typeof item !== "object" || item === null || !(key in item)) return null;
  const attr: unknown = Reflect.get(item, key);
  if (typeof attr === "object" && attr !== null && "value" in attr) {
    const v: unknown = Reflect.get(attr, "value");
    return v === null || v === undefined ? null : String(v);
  }
  return null;
}

/** Drawn: the object and every parent up to the scene are visible. */
function shownInScene(object: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/** What only reads the viewer, or runs inside every frame. A call to anything else draws the picture again. */
export const READS: ReadonlySet<string> = new Set([
  "requestRedraw", "tick", "nextFrameDelta", "stepWalk", "toneNewReferenceMaterials", "size", "camera", "camera3d", "stats",
  "hasReference", "referenceShown", "referenceToneOf", "categoryItems", "referenceProperties", "hiddenElementCount", "hasTravelGhost",
  "authoredScreenBoxes", "elementScreenBox", "getVisualStyle", "getRenderStyle", "progressiveStudio", "renderProgress", "exportGlb",
  "hitElementId", "batchOf", "planSymbolCount", "cadUnderlaySegmentCount", "getMode", "getProjection", "getFovDeg", "getOrthoHeightMm",
  "getRenderQuality", "getLightingPreset", "getAtmosphere", "getCameraEnclosure", "levelElevationMm", "canvasPointOf", "workRectMm",
  "onAtmosphereChange", "onCameraChange", "onCameraSettled", "onCameraModeChange", "onWalkChange", "onWalkSpeedChange", "onGameWalkChange",
  "onPassThroughChange", "onSurfaceHit", "cameraMode", "walking", "walkSpeed", "gameWalking", "isCameraAerial", "pickWalkDropPoint",
  "cropGrips", "sceneExtentMm", "camera3dState", "planCameraState", "sceneBox", "referencesBox", "orbitsAboutModel", "hasOrbitPoint",
  "orbitPointScreen", "orbiting", "nativeAlong", "linkedAlong", "castLinked", "authoredBox", "workBox", "planFitHolds", "orientation",
  "sceneRectMm", "usesDepthAwareOriginAxes", "originGizmoScreen", "originHandleAt", "screenPointOf", "clientPointOf", "orbitPoint",
  "getPlanUp", "planEye", "ndc", "pickNative", "isSeeThroughPick", "markPlanFootprintsStale", "syncPlanFootprints", "pickPlanNearMiss",
  "pickNativeInFront", "pickPlanOverlaps", "pickNativeExact", "pick", "pickMarker", "verticalPointAt", "pickSurface", "pickSurfaceAsync",
  "surfaceSettledAt", "surfaceQuery", "nativeSurfaceAlong", "linkedSurfaceAlong", "viewPitchDeg", "facingPointAt", "planPointAt",
  "selectedBoxMm", "pickBoxMm", "pointerClaimed",
]);
announceCalls(ModelViewer3D, READS, viewer => viewer.requestRedraw());

/** `point` is ahead on `ray` (within about a pixel's angle): a cached hit still under the pointer. */
function liesOnRay(ray: THREE.Ray, point: THREE.Vector3): boolean {
  const along = point.clone().sub(ray.origin).dot(ray.direction);
  return along > 0 && ray.distanceToPoint(point) <= Math.max(1e-3, along * 2e-3);
}

/** Two pointer rays along the same line (a zoom toward the pointer moves the eye along its own ray). */
function sameRay(a: THREE.Ray, b: THREE.Ray): boolean {
  return a.direction.angleTo(b.direction) < 1e-4 && a.distanceToPoint(b.origin) < 1e-3;
}
