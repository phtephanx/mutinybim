import * as THREE from "three";
import { isMesh } from "./scene-objects";
import { VIEW_LIGHT_ENVIRONMENTS, type PhotometricDistribution } from "@permitzip/bim-kernel";
import { MM, kernelToScene } from "./coords";
import { buildMoodEnvironment, disposeEnvironmentTexture } from "./procedural-textures";
import { buildIesSpotTexture, buildIesSpotTexture2d } from "./ies-cookie";

/**
 * Trade-agnostic 3D atmosphere, time-of-day sky/sun presets, and physical
 * real-time light emitter rendering for `ModelViewer3D`.
 *
 * Keeps `bim-viewer-3d` free of trade vocabulary: callers supply generic
 * `SceneLightEmitter` descriptors (position, aim direction, candela, beam
 * cone, aperture size, color temperature, blackout participation) and switch
 * between `morning`, `noon`, `afternoon`, `evening`, `night`, `night_blackout`,
 * and `no_shadows`.
 */

export type SceneLightingPreset =
  | "morning"
  | "noon"
  | "afternoon"
  | "evening"
  | "night"
  | "night_blackout"
  | "night_blackout_90min"
  | "no_shadows";

export interface SceneLightEmitter {
  readonly id: string;
  /** Emitter world position in kernel mm `[x, y, z]` (exact diffuser face center). */
  readonly positionMm: readonly [number, number, number];
  /** Unit aim direction in kernel coordinates `[dx, dy, dz]` (e.g. `[0, 0, -1]` straight down). */
  readonly direction: readonly [number, number, number];
  /** Peak intensity in candela along the primary beam (`0` for signage-only emitters). */
  readonly intensityCandela: number;
  /** Delivered flux in lumens (used for spotlight prioritization). */
  readonly lumens: number;
  /** Emitted light tint as 24-bit RGB hex (e.g. `0xfff1dc` warm white, `0xff2828` exit sign). */
  readonly colorHex: number;
  /** Full cone angle in degrees (clamped to `[24, 156]`). */
  readonly beamAngleDeg: number;
  /** Cone edge softness in `[0, 1]`. */
  readonly penumbra: number;
  /** Attenuation reach in kernel mm. */
  readonly rangeMm: number;
  /** Optional host storey floor elevation in kernel mm (used to place mid-room diffuse bounce cleanly below the ceiling). */
  readonly floorElevationMm?: number;
  /** Luminous diffuser dimensions `[localXMm, localYMm]` aligned with the host part's local X (length) and Y (width) axes. */
  readonly apertureMm: readonly [number, number];
  /** Diffuser silhouette shape. */
  readonly apertureShape?: "rect" | "round";
  /** Diffuser plane orientation: horizontal bottom lens (default) or vertical front/back sign faces (`signHeightMm` in `apertureMm[1]`). */
  readonly diffuserPlane?: "horizontal" | "vertical_double_face";
  /** Housing thickness along local Y (mm) used to place vertical double-face signs flush on front & back faces. */
  readonly signDepthMm?: number;
  /** Plan yaw rotation in degrees (matches kernel part rotation). */
  readonly rotationDeg?: number;
  /** Mount geometry hint. */
  readonly mountKind?: "ceiling" | "wall" | "pendant" | "pole" | "bollard";
  /** Role controlling when the emitter activates (`standard` = normal + optional blackout, `emergency_only` = blackout only, `sign` = always-lit luminous legend without floodlight). */
  readonly emitterRole?: "standard" | "emergency_only" | "sign";
  /** True when this emitter illuminates during normal evening/night presets (defaults true except `emergency_only`). */
  readonly activeInNormal?: boolean;
  /** True when this emitter remains powered during `night_blackout` / `night_blackout_90min` mode. */
  readonly activeInBlackout?: boolean;
  /** Relative intensity scale `[0..1]` during initial blackout (`night_blackout`), e.g. `emergency_lumens / normal_lumens`. */
  readonly blackoutScale?: number;
  /** Relative intensity scale `[0..1]` at 90-minute end-of-discharge (`night_blackout_90min`). */
  readonly blackout90MinScale?: number;
  /** Optional normalized vertical IES candela curve samples from 0° nadir to 90° for spotlight projection. */
  readonly candelaCurve?: readonly number[];
  /** Optional full 2D (azimuth × elevation) IES photometric candela distribution for asymmetric / bilateral spotlight projection. */
  readonly photometricDistribution?: PhotometricDistribution;
}

export interface ScenePresetConfig {
  readonly preset: SceneLightingPreset;
  readonly label: string;
  readonly mood: "day" | "evening" | "night";
  readonly backgroundHex: number;
  readonly envIntensity: number;
  readonly hemiSkyHex: number;
  readonly hemiGroundHex: number;
  readonly hemiIntensity: number;
  readonly sunAzimuthDeg: number;
  readonly sunElevationDeg: number;
  readonly sunColorHex: number;
  readonly sunIntensity: number;
  readonly sunShadows: boolean;
  readonly fillColorHex: number;
  readonly fillIntensity: number;
  readonly exposure: number;
  /** Master emitter brightness factor (`0` = off, `1` = full night/evening illumination). */
  readonly emitterFactor: number;
  /** Subtle volumetric cone opacity (`0` in daytime). */
  readonly beamConeOpacity: number;
  /** When true, only `activeInBlackout` emitters remain illuminated. */
  readonly blackoutOnly: boolean;
  /** When true (with `blackoutOnly`), applies 90-minute end-of-discharge battery derate (`blackout90MinScale`). */
  readonly blackout90Min?: boolean;
}

export const SCENE_LIGHTING_PRESETS: Readonly<Record<SceneLightingPreset, ScenePresetConfig>> = {
  morning: {
    preset: "morning",
    label: "Morning",
    mood: "day",
    ...VIEW_LIGHT_ENVIRONMENTS.morning,
    sunShadows: true,
    fillColorHex: 0xdce7ff,
    fillIntensity: 0.45,
    emitterFactor: 0.72,
    beamConeOpacity: 0,
    blackoutOnly: false,
  },
  noon: {
    preset: "noon",
    label: "Noon",
    mood: "day",
    ...VIEW_LIGHT_ENVIRONMENTS.noon,
    sunShadows: true,
    fillColorHex: 0xdfe8ff,
    fillIntensity: 0.5,
    emitterFactor: 0.7,
    beamConeOpacity: 0,
    blackoutOnly: false,
  },
  afternoon: {
    preset: "afternoon",
    label: "Afternoon",
    mood: "day",
    ...VIEW_LIGHT_ENVIRONMENTS.afternoon,
    sunShadows: true,
    fillColorHex: 0xc9d7f0,
    fillIntensity: 0.4,
    emitterFactor: 0.82,
    beamConeOpacity: 0,
    blackoutOnly: false,
  },
  evening: {
    preset: "evening",
    label: "Evening",
    mood: "evening",
    ...VIEW_LIGHT_ENVIRONMENTS.evening,
    sunShadows: true,
    fillColorHex: 0x4b648c,
    fillIntensity: 0.24,
    emitterFactor: 1.0,
    beamConeOpacity: 0,
    blackoutOnly: false,
  },
  night: {
    preset: "night",
    label: "Night",
    mood: "night",
    ...VIEW_LIGHT_ENVIRONMENTS.night,
    sunShadows: true,
    fillColorHex: 0x354b70,
    fillIntensity: 0.24,
    emitterFactor: 1.0,
    beamConeOpacity: 0,
    blackoutOnly: false,
  },
  night_blackout: {
    preset: "night_blackout",
    label: "Blackout",
    mood: "night",
    ...VIEW_LIGHT_ENVIRONMENTS.night_blackout,
    sunShadows: true,
    fillColorHex: 0x152036,
    fillIntensity: 0.06,
    emitterFactor: 1.0,
    beamConeOpacity: 0,
    blackoutOnly: true,
    blackout90Min: false,
  },
  night_blackout_90min: {
    preset: "night_blackout_90min",
    label: "Blackout 90m",
    mood: "night",
    backgroundHex: 0x060a13,
    envIntensity: 0.06,
    hemiSkyHex: 0x162136,
    hemiGroundHex: 0x080b12,
    hemiIntensity: 0.08,
    sunAzimuthDeg: 210,
    sunElevationDeg: 48,
    sunColorHex: 0x5c7399,
    sunIntensity: 0.11,
    sunShadows: true,
    fillColorHex: 0x111a2b,
    fillIntensity: 0.05,
    exposure: 1.05,
    emitterFactor: 1.0,
    beamConeOpacity: 0,
    blackoutOnly: true,
    blackout90Min: true,
  },
  no_shadows: {
    preset: "no_shadows",
    label: "No shadows",
    mood: "day",
    ...VIEW_LIGHT_ENVIRONMENTS.noon,
    sunShadows: false,
    fillColorHex: 0xdfe8ff,
    fillIntensity: 0.5,
    emitterFactor: 0.0,
    beamConeOpacity: 0,
    blackoutOnly: false,
  },
};

/**
 * Per-frame forward-PBR SpotLight pool budget by render quality & lighting mood.
 * Because Three.js evaluates every active SpotLight per screen pixel in the PBR
 * fragment shader, keeping the pool tight (8–24) and dynamically assigning the
 * frustum-visible fixtures closest to the camera focus delivers 100% full-quality
 * illumination on every fixture you look at or zoom into while cutting GPU fill
 * cost 4×–8× with zero shader recompilations while orbiting/zooming.
 */
function spotPoolBudget(renderQuality: "draft" | "standard" | "high", mood: "day" | "evening" | "night"): number {
  if (mood === "day") {
    return renderQuality === "draft" ? 0 : renderQuality === "high" ? 14 : 8;
  }
  return renderQuality === "draft" ? 6 : renderQuality === "high" ? 24 : 12;
}

/**
 * Bounded floor-to-ceiling inter-reflection bounce SpotLight pool simulating
 * diffuse room cavity bounce in evening/night/blackout presets (disabled in
 * day/draft). Each bounce light sits just above the finished floor aiming
 * straight up (`74°` soft cone) — mirroring real diffuse light bouncing off
 * the illuminated floor back onto ceilings, upper walls, piping, and vertical
 * equipment faces without leaking onto ground slab undersides or exterior walls.
 */
function bouncePoolBudget(renderQuality: "draft" | "standard" | "high", mood: "day" | "evening" | "night"): number {
  if (mood === "day" || renderQuality === "draft") return 0;
  return renderQuality === "high" ? 10 : 6;
}

interface PrecomputedSpotCandidate {
  readonly id: string;
  readonly isWall: boolean;
  readonly isExterior: boolean;
  readonly effectiveLumens: number;
  readonly colorHex: number;
  readonly intensity: number;
  readonly distanceM: number;
  readonly beamAngleDeg: number;
  readonly halfAngleRad: number;
  readonly penumbra: number;
  readonly candelaCurve?: readonly number[];
  readonly photometricDistribution?: PhotometricDistribution;
  readonly pos: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  /** Bounding sphere center (midway down light cone) & radius for accurate camera frustum culling. */
  readonly boundCenter: readonly [number, number, number];
  readonly boundRadius: number;
  /** Optional floor-to-ceiling diffuse bounce candidate (interior ceiling/pendant luminaires only). */
  readonly bouncePos?: readonly [number, number, number];
  readonly bounceTarget?: readonly [number, number, number];
  readonly bounceIntensity?: number;
  readonly bounceDistanceM?: number;
}

/** Dispose every mesh/geometry/material/light inside `group` and clear its children. */
export function clearEmitterGroup(group: THREE.Group): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  group.traverse((obj) => {
    if (isMesh(obj)) {
      geometries.add(obj.geometry);
      if (Array.isArray(obj.material)) obj.material.forEach((m) => materials.add(m));
      else materials.add(obj.material);
    } else if (obj instanceof THREE.Light && "shadow" in obj && obj.shadow && typeof obj.shadow === "object" && "map" in obj.shadow) {
      const sh = obj.shadow as { map?: { dispose(): void } | null };
      sh.map?.dispose();
    }
  });
  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
  group.clear();
}

interface ActiveEmitterItem {
  readonly emitter: SceneLightEmitter;
  readonly scale: number;
  readonly effectiveLumens: number;
  readonly effectiveCandela: number;
}

/**
 * Select up to `maxCount` spatially well-distributed emitters prioritized by
 * effective lumen output so large multi-storey models stay smoothly lit across
 * every zone while respecting WebGL shader uniform limits.
 */
function selectDynamicSpotlights(items: readonly ActiveEmitterItem[], maxCount: number): ActiveEmitterItem[] {
  if (items.length <= maxCount) return [...items];
  // Prioritize exterior luminaires (poles, bollards, wall sconces) first (few in count, high site impact), then brightest ceiling fixtures
  const sorted = [...items].sort((a, b) => {
    const aw = a.emitter.mountKind === "wall" || a.emitter.mountKind === "pole" || a.emitter.mountKind === "bollard" ? 1 : 0;
    const bw = b.emitter.mountKind === "wall" || b.emitter.mountKind === "pole" || b.emitter.mountKind === "bollard" ? 1 : 0;
    if (aw !== bw) return bw - aw;
    return b.effectiveLumens - a.effectiveLumens;
  });
  const picked: ActiveEmitterItem[] = [];
  const pickedSet = new Set<string>();
  // Pass 1: greedy farthest-first spatial coverage across floors/rooms (2.5 m min spacing)
  const minSpacingMm = 2500;
  for (const item of sorted) {
    if (picked.length >= maxCount) break;
    const [x, y, z] = item.emitter.positionMm;
    const tooClose = picked.some((p) => {
      const [px, py, pz] = p.emitter.positionMm;
      return Math.abs(z - pz) < 1800 && Math.hypot(x - px, y - py) < minSpacingMm;
    });
    if (!tooClose) {
      picked.push(item);
      pickedSet.add(item.emitter.id);
    }
  }
  // Pass 2: fill any remaining slots by brightness
  for (const item of sorted) {
    if (picked.length >= maxCount) break;
    if (!pickedSet.has(item.emitter.id)) {
      picked.push(item);
      pickedSet.add(item.emitter.id);
    }
  }
  return picked;
}

/** Precompute resolved active illuminating candidates (positions, targets, density-normalized intensities & frustum bounds). */
function prepareActiveEmitters(
  emitters: readonly SceneLightEmitter[],
  config: ScenePresetConfig,
): { readonly active: ActiveEmitterItem[]; readonly spotCandidates: PrecomputedSpotCandidate[] } {
  const active: ActiveEmitterItem[] = [];
  for (const em of emitters) {
    const role = em.emitterRole ?? "standard";
    if (config.blackoutOnly) {
      if (!em.activeInBlackout) continue;
    } else {
      const normalOn = em.activeInNormal ?? role !== "emergency_only";
      if (!normalOn) continue;
      // Dusk-to-dawn photocell behavior: exterior sconces, site light poles & bollards switch OFF during bright daylight while interior fixtures stay ON
      if (config.mood === "day" && role === "standard" && (em.mountKind === "wall" || em.mountKind === "pole" || em.mountKind === "bollard")) continue;
    }
    const modeScale = config.blackoutOnly
      ? config.blackout90Min
        ? (em.blackout90MinScale ?? (em.blackoutScale ?? 0.35) * 0.6)
        : (em.blackoutScale ?? 0.35)
      : 1.0;
    // Normal-view visibility floors would brighten a low or discharged emergency source.
    if (config.blackoutOnly && role !== "sign" && !(modeScale > 0)) continue;
    const scale = modeScale * config.emitterFactor;
    const effectiveLumens = role === "sign" ? 0 : Math.max(config.blackoutOnly ? 0 : 10, em.lumens * scale);
    const effectiveCandela = role === "sign" ? 0 : Math.max(config.blackoutOnly ? 0 : 5, em.intensityCandela * scale);
    active.push({ emitter: em, scale, effectiveLumens, effectiveCandela });
  }

  const illuminating = active.filter((a) => a.emitter.emitterRole !== "sign" && a.effectiveCandela > 0);
  const tmpPos = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();
  const spotCandidates: PrecomputedSpotCandidate[] = [];

  for (let i = 0; i < illuminating.length; i++) {
    const item = illuminating[i]!;
    const em = item.emitter;
    const [sx, sy, sz] = kernelToScene(em.positionMm[0], em.positionMm[1], em.positionMm[2]);
    tmpPos.set(sx, sy, sz);
    tmpDir.set(em.direction[0], em.direction[2], -em.direction[1]);
    if (tmpDir.lengthSq() < 1e-6) tmpDir.set(0, -1, 0);
    tmpDir.normalize();

    const isWall = em.mountKind === "wall";
    const isPole = em.mountKind === "pole";
    const isBollard = em.mountKind === "bollard";
    const isExterior = isWall || isPole || isBollard;
    // Gently normalize overlapping dense fixture grids on the same storey so paired/grouped fixtures stay balanced
    // without stacking into pure-white floor clipping, while exterior sconces/poles/bollards keep full punch.
    let nearbySameStorey = 0;
    if (!isExterior) {
      const [ex, ey, ez] = em.positionMm;
      for (let j = 0; j < illuminating.length; j++) {
        if (i === j) continue;
        const other = illuminating[j]!.emitter;
        if (other.mountKind === "wall" || other.mountKind === "pole" || other.mountKind === "bollard") continue;
        const [ox, oy, oz] = other.positionMm;
        if (Math.abs(ez - oz) < 1400 && Math.hypot(ex - ox, ey - oy) < 3200) nearbySameStorey++;
      }
    }
    const densityAtten = isExterior ? 1.0 : 1 / Math.sqrt(1 + nearbySameStorey * 0.55);

    const gain = isPole ? 0.042 : isBollard ? 0.028 : isWall ? 0.019 : 0.0105;
    const maxCap = isPole ? 42 : isBollard ? 14 : isWall ? 18 : 11.5;
    const intensity = Math.max(config.blackoutOnly ? 0 : 0.45, Math.min(maxCap, item.effectiveCandela * gain) * densityAtten);
    // Exterior 18 ft site poles need ~15–20 m reach to wash parking stalls beneath them; interior
    // ceiling fixtures stay bounded (~1.65x mounting height) so Three.js attenuation stops cleanly at the floor.
    const distanceM = isPole
      ? Math.max(10.0, Math.min(24.0, em.rangeMm * MM))
      : isBollard
        ? Math.max(3.0, Math.min(6.0, em.rangeMm * MM))
        : isWall
          ? Math.max(3.2, Math.min(6.0, em.rangeMm * MM))
          : Math.max(3.8, Math.min(6.4, em.rangeMm * MM));
    // IES `beamAngleDeg` is the 50%-intensity FWHM angle, whereas Three.js `SpotLight.angle` is the
    // 0%-intensity field cutoff. Convert interior ceiling FWHM -> outer field half-angle (`* 0.72`,
    // clamped at `82°`) with soft `penumbra ~0.90` so Lambertian 120° troffers approximate cos(theta)
    // smoothly across upper walls & equipment tops without hard spotlight rings.
    // Exterior wall sconces & full-cutoff poles stay dark-sky bounded (`<= 70°` half-angle) so roof soffits/sky stay clean.
    const halfAngleDeg = isPole
      ? Math.max(52, Math.min(72, em.beamAngleDeg * 0.62))
      : isBollard
        ? 68
        : isWall
          ? Math.max(24, Math.min(50, em.beamAngleDeg * 0.5))
          : Math.max(28, Math.min(82, em.beamAngleDeg * 0.72));
    const halfAngleRad = (halfAngleDeg * Math.PI) / 180;
    const penumbra = isWall
      ? Math.max(0.65, Math.min(0.95, em.penumbra + 0.18))
      : isPole || isBollard
        ? 0.85
        : Math.max(0.84, Math.min(0.96, em.penumbra + 0.25));

    const launchOffsetM = isWall ? 0.08 : isPole ? 0.12 : 0.04;
    const px = sx + tmpDir.x * launchOffsetM;
    const py = sy + tmpDir.y * launchOffsetM;
    const pz = sz + tmpDir.z * launchOffsetM;
    const tx = px + tmpDir.x * 3;
    const ty = py + tmpDir.y * 3;
    const tz = pz + tmpDir.z * 3;

    // Bounding sphere centered halfway along the cone with generous radius covering the full illuminated cone
    const halfReach = distanceM * 0.5;
    const bx = px + tmpDir.x * halfReach;
    const by = py + tmpDir.y * halfReach;
    const bz = pz + tmpDir.z * halfReach;
    const boundRadius = Math.max(halfReach, Math.sin(halfAngleRad) * distanceM) + 0.5;

    // Floor-to-ceiling diffuse inter-reflection bounce (interior ceiling/pendant only): placed
    // just above the finished floor (`floorY + 0.40 m`) aiming straight up (`74°` soft cone) to
    // replicate real Lambertian light bouncing off the floor onto walls, vertical equipment faces,
    // piping, and ceilings with zero under-slab or exterior-soffit bleed.
    let bouncePos: readonly [number, number, number] | undefined;
    let bounceTarget: readonly [number, number, number] | undefined;
    let bounceIntensity: number | undefined;
    let bounceDistanceM: number | undefined;
    if (!isExterior && (config.mood !== "day" || config.emitterFactor >= 0.85)) {
      const floorY = em.floorElevationMm !== undefined ? em.floorElevationMm * MM : Math.max(0, sy - 2.8);
      const mountH = Math.max(1.8, sy - floorY);
      const bounceY = floorY + 0.4;
      const moodBounce = config.mood === "night" ? 1.0 : config.mood === "evening" ? 0.72 : 0.65;
      bouncePos = [sx, bounceY, sz];
      bounceTarget = [sx, bounceY + 3, sz];
      bounceIntensity = Math.min(4.2, Math.max(config.blackoutOnly ? 0 : 0.35, (item.effectiveLumens / 1150) * 1.65 * densityAtten * moodBounce));
      bounceDistanceM = Math.min(4.8, Math.max(3.1, mountH * 1.42));
    }

    spotCandidates.push({
      id: em.id,
      isWall,
      isExterior,
      effectiveLumens: item.effectiveLumens,
      colorHex: em.colorHex,
      intensity,
      distanceM,
      beamAngleDeg: em.beamAngleDeg,
      halfAngleRad,
      penumbra,
      ...(em.candelaCurve ? { candelaCurve: em.candelaCurve } : {}),
      ...(em.photometricDistribution ? { photometricDistribution: em.photometricDistribution } : {}),
      pos: [px, py, pz],
      target: [tx, ty, tz],
      boundCenter: [bx, by, bz],
      boundRadius,
      ...(bouncePos !== undefined ? { bouncePos, bounceTarget, bounceIntensity, bounceDistanceM } : {}),
    });
  }

  return { active, spotCandidates };
}

function buildDiffuserMeshes(root: THREE.Group, active: readonly ActiveEmitterItem[]): void {
  const roundGeo = new THREE.CircleGeometry(0.5, 20);
  const rectGeo = new THREE.PlaneGeometry(1, 1);
  const diffuserMatCache = new Map<string, THREE.MeshBasicMaterial>();

  const diffuserMatOf = (colorHex: number, brightness: number): THREE.MeshBasicMaterial => {
    const bucket = Math.round(Math.max(0.35, Math.min(1.0, brightness)) * 10);
    const key = `${colorHex}:${bucket}`;
    let mat = diffuserMatCache.get(key);
    if (!mat) {
      const col = new THREE.Color(colorHex).multiplyScalar(bucket / 10);
      mat = new THREE.MeshBasicMaterial({
        color: col,
        side: THREE.DoubleSide,
        toneMapped: true,
      });
      diffuserMatCache.set(key, mat);
    }
    return mat;
  };

  for (const item of active) {
    const em = item.emitter;
    const [sx, sy, sz] = kernelToScene(em.positionMm[0], em.positionMm[1], em.positionMm[2]);
    const wM = Math.max(0.05, em.apertureMm[0] * MM);
    const lM = Math.max(0.05, em.apertureMm[1] * MM);
    const yawRad = ((em.rotationDeg ?? 0) * Math.PI) / 180;
    const lensBrightness = em.emitterRole === "sign" ? 0.92 : 0.45 + 0.55 * Math.min(1, item.scale);
    const mat = diffuserMatOf(em.colorHex, lensBrightness);

    if (em.diffuserPlane === "vertical_double_face") {
      const halfDepthM = Math.max(0.015, (em.signDepthMm ?? 52) * 0.5 * MM) + 0.003;
      const signGroup = new THREE.Group();
      signGroup.position.set(sx, sy, sz);
      signGroup.rotation.y = yawRad;

      const front = new THREE.Mesh(rectGeo, mat);
      front.position.set(0, 0, -halfDepthM);
      front.scale.set(wM, lM, 1);
      front.renderOrder = 2;
      front.userData.nonPickable = true;
      signGroup.add(front);

      const back = new THREE.Mesh(rectGeo, mat);
      back.position.set(0, 0, halfDepthM);
      back.scale.set(wM, lM, 1);
      back.renderOrder = 2;
      back.userData.nonPickable = true;
      signGroup.add(back);

      root.add(signGroup);
      continue;
    }

    const isRound = em.apertureShape === "round";
    const diffuser = new THREE.Mesh(isRound ? roundGeo : rectGeo, mat);
    diffuser.position.set(sx, sy, sz);
    diffuser.rotation.order = "YXZ";
    diffuser.rotation.x = Math.PI / 2;
    diffuser.rotation.y = yawRad;
    diffuser.scale.set(wM, lM, 1);
    diffuser.renderOrder = 2;
    diffuser.userData.nonPickable = true;
    root.add(diffuser);
  }
}

const IES_COOKIE_CACHE = new Map<string, THREE.DataTexture>();

function iesCookieFor(cand: PrecomputedSpotCandidate): THREE.DataTexture {
  const beamBucket = Math.round(cand.beamAngleDeg / 10) * 10;
  const penBucket = Math.round(cand.penumbra * 10);
  const dist = cand.photometricDistribution;
  const distSig = dist
    ? `2d:${dist.symmetry}:${Math.round(dist.yawOffsetDeg ?? 0)}:${dist.horizontalAnglesDeg.length}x${dist.verticalAnglesDeg.length}:${Math.round(dist.peakCandela)}:${dist.candelaGrid
        .slice(0, 4)
        .map((row) => row.slice(0, 6).map((v) => Math.round((v / Math.max(1e-6, dist.peakCandela)) * 100)).join(","))
        .join(";")}`
    : "";
  const curveSig = !dist && cand.candelaCurve ? cand.candelaCurve.map((v) => Math.round(v * 100)).join(",") : "";
  const key = `${beamBucket}:${penBucket}:${distSig || curveSig}`;
  let tex = IES_COOKIE_CACHE.get(key);
  if (!tex) {
    tex = dist
      ? buildIesSpotTexture2d(beamBucket, penBucket / 10, dist)
      : buildIesSpotTexture(beamBucket, penBucket / 10, cand.candelaCurve);
    IES_COOKIE_CACHE.set(key, tex);
    if (IES_COOKIE_CACHE.size > 32) {
      const oldest = IES_COOKIE_CACHE.keys().next();
      if (!oldest.done) {
        IES_COOKIE_CACHE.get(oldest.value)?.dispose();
        IES_COOKIE_CACHE.delete(oldest.value);
      }
    }
  }
  return tex;
}

function applyCandidateToSpot(
  spot: THREE.SpotLight,
  cand: PrecomputedSpotCandidate,
  iesProjection = false,
): void {
  spot.color.setHex(cand.colorHex);
  spot.intensity = cand.intensity;
  spot.distance = cand.distanceM;
  spot.angle = cand.halfAngleRad;
  spot.penumbra = cand.penumbra;
  spot.position.set(cand.pos[0], cand.pos[1], cand.pos[2]);
  spot.target.position.set(cand.target[0], cand.target[1], cand.target[2]);
  spot.target.updateMatrixWorld();
  spot.map = iesProjection ? iesCookieFor(cand) : null;
}

const BOUNCE_HALF_ANGLE_RAD = (74 * Math.PI) / 180;

function applyCandidateToBounce(spot: THREE.SpotLight, cand: PrecomputedSpotCandidate | null): void {
  if (!cand || !cand.bouncePos || !cand.bounceTarget || cand.bounceIntensity === undefined || cand.bounceDistanceM === undefined) {
    spot.intensity = 0;
    return;
  }
  spot.color.setHex(cand.colorHex);
  spot.intensity = cand.bounceIntensity;
  spot.distance = cand.bounceDistanceM;
  spot.angle = BOUNCE_HALF_ANGLE_RAD;
  spot.penumbra = 1.0;
  spot.position.set(cand.bouncePos[0], cand.bouncePos[1], cand.bouncePos[2]);
  spot.target.position.set(cand.bounceTarget[0], cand.bounceTarget[1], cand.bounceTarget[2]);
  spot.target.updateMatrixWorld();
}

/**
 * Populate `root` with physically-sized luminous diffusers for every active
 * luminaire plus a bounded `SpotLight` set calibrated to IES candela & beam cone
 * and bounded floor-to-ceiling interior bounce lights in evening/night presets.
 */
export function buildSceneLightEmitterGroup(
  emitters: readonly SceneLightEmitter[],
  config: ScenePresetConfig,
  options?: { readonly renderQuality?: "draft" | "standard" | "high" },
): THREE.Group {
  const root = new THREE.Group();
  root.name = "scene-light-emitters";
  if (emitters.length === 0 || config.emitterFactor <= 0.001) return root;

  const { active, spotCandidates } = prepareActiveEmitters(emitters, config);
  if (active.length === 0) return root;

  buildDiffuserMeshes(root, active);

  const quality = options?.renderQuality ?? "standard";
  const maxSpots = spotPoolBudget(quality, config.mood);
  const pickedIds = new Set(
    selectDynamicSpotlights(
      active.filter((a) => a.emitter.emitterRole !== "sign" && a.effectiveCandela > 0),
      maxSpots,
    ).map((a) => a.emitter.id),
  );
  for (const cand of spotCandidates) {
    if (!pickedIds.has(cand.id)) continue;
    const spot = new THREE.SpotLight(cand.colorHex, cand.intensity, cand.distanceM, cand.halfAngleRad, cand.penumbra, 1.4);
    spot.castShadow = false;
    spot.name = "direct-emitter";
    applyCandidateToSpot(spot, cand);
    root.add(spot);
    root.add(spot.target);
  }

  const maxBounce = bouncePoolBudget(quality, config.mood);
  if (maxBounce > 0) {
    const bounceCands = spotCandidates.filter((c) => c.bouncePos !== undefined);
    const chosen: PrecomputedSpotCandidate[] = [];
    for (const c of bounceCands) {
      if (chosen.length >= maxBounce) break;
      const bp = c.bouncePos!;
      const tooClose = chosen.some((o) => {
        const ob = o.bouncePos!;
        return Math.abs(bp[1] - ob[1]) < 1.8 && Math.hypot(bp[0] - ob[0], bp[2] - ob[2]) < 1.75;
      });
      if (!tooClose) chosen.push(c);
    }
    for (const cand of chosen) {
      const bounce = new THREE.SpotLight(
        cand.colorHex,
        cand.bounceIntensity ?? 0,
        cand.bounceDistanceM ?? 3.8,
        BOUNCE_HALF_ANGLE_RAD,
        1.0,
        1.25,
      );
      bounce.castShadow = false;
      bounce.name = "interior-bounce";
      applyCandidateToBounce(bounce, cand);
      root.add(bounce);
      root.add(bounce.target);
    }
  }

  return root;
}

/**
 * Stateful environment + lighting preset controller owned by `ModelViewer3D`.
 * Caches PMREM environments per mood (`day` | `evening` | `night`) so toggling
 * Morning -> Evening -> Night -> Blackout is instantaneous with zero shader stalls.
 */
/**
 * Reserve fragment texture image units for base PBR maps + PMREM envMap +
 * directional sun shadow + transmission/clearcoat so spotlight shadow maps and
 * IES projection maps can NEVER exceed WebGL's `MAX_TEXTURE_IMAGE_UNITS` (16 on
 * Apple Silicon / Chrome ANGLE).
 */
export const RESERVED_BASE_FRAGMENT_TEXTURES = 10;

export function computeSpotTextureBudget(opts: {
  readonly maxTextures?: number;
  readonly directionalShadowCount?: number;
  readonly requestedSpotShadows?: number;
  readonly iesProjection?: boolean;
  readonly requestedIesMaps?: number;
}): { readonly maxSpotShadows: number; readonly maxIesSpotMaps: number } {
  const maxTex = Math.max(8, Math.floor(opts.maxTextures ?? 16));
  // RESERVED_BASE_FRAGMENT_TEXTURES already includes 1 directional sun shadow map; extra CSM cascades consume 1 sampler each.
  const extraDirShadows = Math.max(0, Math.round(opts.directionalShadowCount ?? 1) - 1);
  const available = Math.max(0, maxTex - RESERVED_BASE_FRAGMENT_TEXTURES - extraDirShadows);
  const wantShadows = Math.max(0, Math.min(4, Math.round(opts.requestedSpotShadows ?? 0)));
  const wantIes = opts.iesProjection ? Math.max(0, Math.min(3, Math.round(opts.requestedIesMaps ?? 2))) : 0;

  // Split available sampler budget conservatively: prioritize shadows first, then closest hero IES cookies.
  const maxSpotShadows = Math.min(wantShadows, Math.max(0, available - Math.min(wantIes, 1)));
  const remaining = Math.max(0, available - maxSpotShadows);
  const maxIesSpotMaps = Math.min(wantIes, remaining);
  return { maxSpotShadows, maxIesSpotMaps };
}

export class SceneLightingController {
  private preset: SceneLightingPreset = "noon";
  private customConfig: ScenePresetConfig | null = null;
  private emitterDimmer = 1.0;
  private emitterColorHexOverride: number | null = null;
  private emitters: readonly SceneLightEmitter[] = [];
  private maxSpotShadows = 0;
  private maxIesSpotMaps = 0;
  private iesProjection = false;
  /** True while cascaded shadow maps carry the sun: the single sun light stays dark and shadowless. */
  private sunDrivenByCsm = false;
  /** What the applied preset asks of the single sun; restored when CSM lets go of it. */
  private sunWantsShadow = false;
  private sunWantsIntensity = 0;
  private readonly envCache = new Map<"day" | "evening" | "night", THREE.Texture | null>();
  /** Fixed-size pre-allocated SpotLight pool reassigned in-place by camera frustum + focus proximity (zero shader recompiles on orbit/zoom). */
  private spotPool: THREE.SpotLight[] = [];
  /** Fixed-size pre-allocated floor-to-ceiling upward bounce SpotLight pool for evening/night/blackout interior inter-reflection (zero allocations on orbit/zoom). */
  private bouncePool: THREE.SpotLight[] = [];
  private spotCandidates: PrecomputedSpotCandidate[] = [];
  private scoredIndices: Array<{ idx: number; score: number }> = [];
  private bounceChosen: PrecomputedSpotCandidate[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly projScreenMatrix = new THREE.Matrix4();
  private readonly boundSphere = new THREE.Sphere();
  private readonly lastCamPos = new THREE.Vector3(Infinity, Infinity, Infinity);
  private readonly lastCamTarget = new THREE.Vector3(Infinity, Infinity, Infinity);
  private readonly lastCamDir = new THREE.Vector3();
  private readonly scratchDir = new THREE.Vector3();
  private readonly scratchFocus = new THREE.Vector3();

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly hemiLight: THREE.HemisphereLight,
    private readonly sunLight: THREE.DirectionalLight,
    private readonly fillLight: THREE.DirectionalLight,
    private readonly emitterRoot: THREE.Group,
    private readonly defaultDayEnv: THREE.Texture | null,
    private readonly dayBackground: THREE.Color,
  ) {
    this.envCache.set("day", defaultDayEnv);
    this.sunWantsShadow = sunLight.castShadow;
    this.sunWantsIntensity = sunLight.intensity;
  }

  getPreset(): SceneLightingPreset {
    return this.preset;
  }

  getConfig(): ScenePresetConfig {
    return this.customConfig ?? SCENE_LIGHTING_PRESETS[this.preset];
  }

  /** Set live luminaire dimmer (`0..2`) and optional Kelvin color override (`0xRRGGBB` or `null` for fixture default). */
  setEmitterOverrides(
    opts: { readonly dimmer?: number; readonly colorHex?: number | null },
    is3d: boolean,
    renderQuality: "draft" | "standard" | "high",
  ): void {
    const nextDimmer = opts.dimmer !== undefined ? Math.max(0, Math.min(2, opts.dimmer)) : this.emitterDimmer;
    const nextColor = opts.colorHex !== undefined ? opts.colorHex : this.emitterColorHexOverride;
    if (nextDimmer === this.emitterDimmer && nextColor === this.emitterColorHexOverride) return;
    this.emitterDimmer = nextDimmer;
    this.emitterColorHexOverride = nextColor;
    this.rebuildEmitters(is3d, renderQuality);
  }

  setEmitters(emitters: readonly SceneLightEmitter[], is3d: boolean, renderQuality: "draft" | "standard" | "high"): void {
    this.emitters = emitters;
    this.rebuildEmitters(is3d, renderQuality);
  }

  apply(
    preset: SceneLightingPreset,
    options: {
      readonly is3d: boolean;
      readonly shadowsEnabled: boolean;
      readonly renderQuality: "draft" | "standard" | "high";
      readonly customBackground?: boolean;
    },
  ): ScenePresetConfig {
    this.preset = preset;
    this.customConfig = null;
    const cfg = SCENE_LIGHTING_PRESETS[preset];
    return this.applyResolvedConfig(cfg, options);
  }

  /** Apply a continuously synthesized solar/atmosphere lighting configuration (e.g. from `synthesizeSolarSceneConfig`). */
  applyCustomConfig(
    cfg: ScenePresetConfig,
    options: {
      readonly is3d: boolean;
      readonly shadowsEnabled: boolean;
      readonly renderQuality: "draft" | "standard" | "high";
      readonly customBackground?: boolean;
    },
  ): ScenePresetConfig {
    this.customConfig = cfg;
    return this.applyResolvedConfig(cfg, options);
  }

  private applyResolvedConfig(
    cfg: ScenePresetConfig,
    options: {
      readonly is3d: boolean;
      readonly shadowsEnabled: boolean;
      readonly renderQuality: "draft" | "standard" | "high";
      readonly customBackground?: boolean;
    },
  ): ScenePresetConfig {
    // 2D plan views always stay crisp bright daylight regardless of 3D night/evening mode
    const active = options.is3d ? cfg : SCENE_LIGHTING_PRESETS.noon;

    // 1. Background & PMREM environment (Draft omits PMREM IBL for software WebGL / fast matte navigation)
    if (!options.is3d || active.mood === "day") {
      if (!options.customBackground) {
        this.scene.background = options.is3d ? new THREE.Color(active.backgroundHex) : this.dayBackground;
      }
      if (options.renderQuality === "draft") {
        this.scene.environment = null;
      } else {
        let dayEnv = this.envCache.get("day");
        if (!dayEnv) {
          dayEnv = this.defaultDayEnv ?? buildMoodEnvironment(this.renderer, "day");
          this.envCache.set("day", dayEnv);
        }
        this.scene.environment = dayEnv;
        this.scene.environmentIntensity = active.envIntensity;
      }
    } else {
      this.scene.background = new THREE.Color(active.backgroundHex);
      if (options.renderQuality === "draft") {
        this.scene.environment = null;
      } else {
        let moodEnv = this.envCache.get(active.mood);
        if (moodEnv === undefined) {
          moodEnv = buildMoodEnvironment(this.renderer, active.mood);
          this.envCache.set(active.mood, moodEnv);
        }
        this.scene.environment = moodEnv;
        this.scene.environmentIntensity = active.envIntensity;
      }
    }

    // 2. Hemisphere, directional sun/moon, and sky fill
    this.hemiLight.color.setHex(active.hemiSkyHex);
    this.hemiLight.groundColor.setHex(active.hemiGroundHex);
    this.hemiLight.intensity = active.hemiIntensity;

    const az = (active.sunAzimuthDeg * Math.PI) / 180;
    const el = (Math.max(4, Math.min(85, active.sunElevationDeg)) * Math.PI) / 180;
    const dist = 120;
    const horiz = Math.cos(el) * dist;
    this.sunLight.position.set(Math.cos(az) * horiz, Math.sin(el) * dist, Math.sin(az) * horiz);
    this.sunLight.color.setHex(active.sunColorHex);
    this.sunWantsIntensity = active.sunIntensity;
    this.sunWantsShadow = options.is3d && options.shadowsEnabled && active.sunShadows && options.renderQuality !== "draft";
    this.applySunState();

    this.fillLight.color.setHex(active.fillColorHex);
    this.fillLight.intensity = active.fillIntensity;

    // 3. Tone mapping exposure scaled cleanly by render quality
    const qBoost = options.renderQuality === "high" ? 0.05 : options.renderQuality === "draft" ? -0.04 : 0;
    this.renderer.toneMappingExposure = active.exposure + qBoost;

    // 4. Rebuild physical emitters (all glowing diffusers + fixed-size camera-frustum SpotLight pool)
    this.rebuildEmitters(options.is3d, options.renderQuality);

    return cfg;
  }

  /**
   * Hand the sun to cascaded shadow maps (`true`) or take it back (`false`).
   *
   * Three's CSM shader indexes its `CSM_cascades[CSM_CASCADES]` array once per
   * shadow-casting directional light, so a sun that still casts beside the
   * cascades fails every CSM material's compile ("array index out of range").
   * While driven by CSM, every preset, solar or enclosure re-apply keeps the
   * sun dark and shadowless; on release it gets what the current preset asks.
   */
  setSunDrivenByCsm(driven: boolean): void {
    if (this.sunDrivenByCsm === driven) return;
    this.sunDrivenByCsm = driven;
    this.applySunState();
  }

  isSunDrivenByCsm(): boolean {
    return this.sunDrivenByCsm;
  }

  private applySunState(): void {
    if (this.sunDrivenByCsm) {
      this.sunLight.castShadow = false;
      this.sunLight.intensity = 0;
    } else {
      this.sunLight.castShadow = this.sunWantsShadow;
      this.sunLight.intensity = this.sunWantsIntensity;
    }
  }

  /** Enable/disable realistic-mode interior spotlight shadows and IES photometric projection cookies within WebGL's texture unit budget. */
  setRealisticOptions(opts: {
    readonly maxSpotShadows?: number;
    readonly iesProjection?: boolean;
    readonly maxIesSpotMaps?: number;
    readonly maxTextures?: number;
    readonly directionalShadowCount?: number;
  }): void {
    const budget = computeSpotTextureBudget({
      maxTextures: opts.maxTextures,
      directionalShadowCount: opts.directionalShadowCount,
      requestedSpotShadows: opts.maxSpotShadows,
      iesProjection: opts.iesProjection,
      requestedIesMaps: opts.maxIesSpotMaps,
    });
    const nextShadows = budget.maxSpotShadows;
    const nextIesMaps = budget.maxIesSpotMaps;
    const nextIes = nextIesMaps > 0;
    if (nextShadows === this.maxSpotShadows && nextIesMaps === this.maxIesSpotMaps && nextIes === this.iesProjection) return;
    this.maxSpotShadows = nextShadows;
    this.maxIesSpotMaps = nextIesMaps;
    this.iesProjection = nextIes;
    for (let i = 0; i < this.spotPool.length; i++) {
      const spot = this.spotPool[i]!;
      const enableShadow = i < this.maxSpotShadows;
      spot.castShadow = enableShadow;
      if (enableShadow) {
        spot.shadow.mapSize.set(512, 512);
        spot.shadow.bias = -0.0005;
        spot.shadow.normalBias = 0.03;
        spot.shadow.camera.near = 0.25;
      }
      const cand = this.spotCandidates[this.scoredIndices[i]?.idx ?? i];
      if (cand) applyCandidateToSpot(spot, cand, i < this.maxIesSpotMaps);
      else spot.map = null;
    }
  }

  rebuildEmitters(is3d: boolean, renderQuality: "draft" | "standard" | "high"): void {
    clearEmitterGroup(this.emitterRoot);
    this.spotPool = [];
    this.bouncePool = [];
    this.spotCandidates = [];
    this.scoredIndices = [];
    this.bounceChosen = [];
    this.lastCamPos.set(Infinity, Infinity, Infinity);
    if (!is3d) return;

    const baseCfg = this.getConfig();
    const minFactor = this.emitterColorHexOverride !== null && this.emitterDimmer > 0 ? 0.95 : 0;
    const effectiveFactor = Math.max(0, Math.max(baseCfg.emitterFactor, minFactor) * this.emitterDimmer);
    if (effectiveFactor <= 0.001 || this.emitters.length === 0) return;

    const cfg: ScenePresetConfig =
      effectiveFactor === baseCfg.emitterFactor ? baseCfg : { ...baseCfg, emitterFactor: effectiveFactor };
    const effectiveEmitters =
      this.emitterColorHexOverride === null
        ? this.emitters
        : this.emitters.map((e) => (e.emitterRole === "sign" ? e : { ...e, colorHex: this.emitterColorHexOverride! }));

    const { active, spotCandidates } = prepareActiveEmitters(effectiveEmitters, cfg);
    if (active.length === 0) return;

    const group = new THREE.Group();
    group.name = "scene-light-emitters";
    buildDiffuserMeshes(group, active);

    const poolMood: "day" | "evening" | "night" = cfg.mood === "day" && cfg.emitterFactor >= 0.85 ? "evening" : cfg.mood;
    const poolSize = Math.min(spotCandidates.length, spotPoolBudget(renderQuality, poolMood));
    this.spotCandidates = spotCandidates;
    this.scoredIndices = spotCandidates.map((_, idx) => ({ idx, score: 0 }));

    // Initial spatial selection until first camera tick focuses the pool on the live frustum
    const initial = selectDynamicSpotlights(
      active.filter((a) => a.emitter.emitterRole !== "sign" && a.effectiveCandela > 0),
      poolSize,
    );
    const byId = new Map(spotCandidates.map((c) => [c.id, c]));
    for (let i = 0; i < poolSize; i++) {
      const cand = byId.get(initial[i]?.emitter.id ?? "") ?? spotCandidates[i]!;
      const spot = new THREE.SpotLight(cand.colorHex, cand.intensity, cand.distanceM, cand.halfAngleRad, cand.penumbra, 1.4);
      const enableShadow = i < this.maxSpotShadows && renderQuality !== "draft";
      spot.castShadow = enableShadow;
      if (enableShadow) {
        spot.shadow.mapSize.set(512, 512);
        spot.shadow.bias = -0.0005;
        spot.shadow.normalBias = 0.03;
        spot.shadow.camera.near = 0.25;
      }
      spot.name = "direct-emitter";
      applyCandidateToSpot(spot, cand, i < this.maxIesSpotMaps);
      group.add(spot);
      group.add(spot.target);
      this.spotPool.push(spot);
    }

    // Bounded floor-to-ceiling diffuse bounce pool (evening/night/blackout interior rooms only)
    const bounceCands = spotCandidates.filter((c) => c.bouncePos !== undefined);
    const bounceSize = Math.min(bounceCands.length, bouncePoolBudget(renderQuality, poolMood));
    const initialBounce: PrecomputedSpotCandidate[] = [];
    for (const c of bounceCands) {
      if (initialBounce.length >= bounceSize) break;
      const bp = c.bouncePos!;
      const tooClose = initialBounce.some((o) => {
        const ob = o.bouncePos!;
        return Math.abs(bp[1] - ob[1]) < 1.8 && Math.hypot(bp[0] - ob[0], bp[2] - ob[2]) < 1.75;
      });
      if (!tooClose) initialBounce.push(c);
    }
    for (let i = 0; i < bounceSize; i++) {
      const cand = initialBounce[i] ?? null;
      const bounce = new THREE.SpotLight(
        cand?.colorHex ?? 0xfff0d9,
        cand?.bounceIntensity ?? 0,
        cand?.bounceDistanceM ?? 3.8,
        BOUNCE_HALF_ANGLE_RAD,
        1.0,
        1.25,
      );
      bounce.castShadow = false;
      bounce.name = "interior-bounce";
      applyCandidateToBounce(bounce, cand);
      group.add(bounce);
      group.add(bounce.target);
      this.bouncePool.push(bounce);
    }

    this.emitterRoot.add(group);
  }

  /**
   * Reassign the pre-allocated SpotLight and mid-room bounce pools in-place to
   * the fixtures visible inside the current camera frustum and closest to the
   * orbit focus. Runs in < 0.03 ms with zero allocations and zero WebGL shader
   * recompilations; skips work entirely whenever the camera has not moved.
   */
  updateCameraFocus(camera: THREE.Camera, orbitTarget: THREE.Vector3): void {
    const poolLen = this.spotPool.length;
    const bounceLen = this.bouncePool.length;
    const candLen = this.spotCandidates.length;
    if ((poolLen === 0 && bounceLen === 0) || candLen === 0) return;
    if (candLen <= poolLen && candLen <= bounceLen) return;

    camera.getWorldDirection(this.scratchDir);
    const posMovedSq = camera.position.distanceToSquared(this.lastCamPos);
    const tgtMovedSq = orbitTarget.distanceToSquared(this.lastCamTarget);
    const dirDot = this.scratchDir.dot(this.lastCamDir);
    if (posMovedSq < 0.04 && tgtMovedSq < 0.04 && dirDot > 0.9994) return;

    this.lastCamPos.copy(camera.position);
    this.lastCamTarget.copy(orbitTarget);
    this.lastCamDir.copy(this.scratchDir);

    this.projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreenMatrix);

    // Focus point blends orbit target & camera position so zooming close to a wall prioritizes fixtures right in front of you
    const camToTargetDist = camera.position.distanceTo(orbitTarget);
    const zoomedOut = camToTargetDist > 12;
    this.scratchFocus.copy(orbitTarget).lerp(camera.position, zoomedOut ? 0.25 : 0.45);
    const fx = this.scratchFocus.x;
    const fy = this.scratchFocus.y;
    const fz = this.scratchFocus.z;

    for (let i = 0; i < candLen; i++) {
      const c = this.spotCandidates[i]!;
      this.boundSphere.center.set(c.boundCenter[0], c.boundCenter[1], c.boundCenter[2]);
      this.boundSphere.radius = c.boundRadius;
      const inFrustum = this.frustum.intersectsSphere(this.boundSphere);
      const dx = c.pos[0] - fx;
      const dy = c.pos[1] - fy;
      const dz = c.pos[2] - fz;
      const dist = Math.hypot(dx, dy, dz);
      // Off-screen lights get pushed behind all visible lights; exterior poles, bollards & sconces keep priority when zoomed out on site
      let score = dist + (inFrustum ? 0 : 1000);
      if (zoomedOut && c.isExterior && inFrustum) score *= 0.35;
      const slot = this.scoredIndices[i]!;
      slot.idx = i;
      slot.score = score;
    }

    this.scoredIndices.sort((a, b) => a.score - b.score);

    const activeSpots = Math.min(poolLen, candLen);
    for (let i = 0; i < activeSpots; i++) {
      const cand = this.spotCandidates[this.scoredIndices[i]!.idx]!;
      applyCandidateToSpot(this.spotPool[i]!, cand, i < this.maxIesSpotMaps);
    }

    if (bounceLen > 0) {
      this.bounceChosen.length = 0;
      for (let i = 0; i < candLen && this.bounceChosen.length < bounceLen; i++) {
        const cand = this.spotCandidates[this.scoredIndices[i]!.idx]!;
        if (!cand.bouncePos) continue;
        const bp = cand.bouncePos;
        let tooClose = false;
        for (let j = 0; j < this.bounceChosen.length; j++) {
          const ob = this.bounceChosen[j]!.bouncePos!;
          if (Math.abs(bp[1] - ob[1]) < 1.8 && Math.hypot(bp[0] - ob[0], bp[2] - ob[2]) < 1.75) {
            tooClose = true;
            break;
          }
        }
        if (!tooClose) this.bounceChosen.push(cand);
      }
      for (let i = 0; i < bounceLen; i++) {
        applyCandidateToBounce(this.bouncePool[i]!, this.bounceChosen[i] ?? null);
      }
    }
  }

  dispose(): void {
    clearEmitterGroup(this.emitterRoot);
    this.spotPool = [];
    this.bouncePool = [];
    this.spotCandidates = [];
    this.scoredIndices = [];
    this.bounceChosen = [];
    for (const [mood, tex] of this.envCache) {
      if (mood !== "day" && tex) disposeEnvironmentTexture(tex);
    }
    this.envCache.clear();
  }
}
