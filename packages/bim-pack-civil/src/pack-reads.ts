import { qty, to } from "@permitzip/bim-units";
import {
  evaluateCrossingClearances,
  evaluateRunCoverDepth,
  findRunCrossings,
  resolveServiceHandoffs,
  siteOf,
  type ModelState,
  type PackReadDef,
} from "@permitzip/bim-pack/runtime";
import { inletOverloadFindings, slopeFindings } from "./checks";
import { unitSystemOf } from "@permitzip/bim-kernel";
import { CIVIL_STORM_SERVICE } from "./ids";
import { readFeatureLines, resolveFeatureLinePoints } from "./feature-lines";
import { generateGradingAnnotations } from "./grading-annotations";
import { civilElevationReferenceOf } from "./vertical-datum";
import { evaluateGradingChecks } from "./grading-checks";
import { solveStormHydraulics } from "./hec22";
import { exportLandXmlPipeNetworks } from "./landxml-networks";
import { solveStormNetwork, stormOptionsIn } from "./network";
import { gradingSurfaceStats, readGradingSurfaces } from "./surfaces";
import { analyzeSiteUtilities, resolveGradingSurfaceEvaluator } from "./utility-checks";
import { evaluateSiteStatistics } from "./site-zoning";
import { evaluateEscPlan } from "./esc";
import { evaluateLandscaping } from "./landscaping";
import { CIVIL_SITE_CONSTRAINTS_READ, CIVIL_SITE_EVIDENCE_PINS_READ } from "./site-constraints";
import { readTerrainWallContact, TERRAIN_WALL_CONTACT_KIND } from "./terrain-wall-intent";
import { evaluateTerrainWallContact, terrainWallReadIssue } from "./wall-terrain-checks";

/**
 * Pure model reads contributed by the Civil add-on (`PACK_READ_POINT`),
 * callable from any bim-script via `ctx.read("civil.storm_network", ...)`
 * or `ctx.read("civil.grading_surfaces")`.
 */

function readOptionalId(input: unknown): string | null {
  if (typeof input !== "object" || input === null) return null;
  const id = (input as { elementId?: unknown }).elementId;
  return typeof id === "string" && id.trim() !== "" ? id.trim() : null;
}

function round(n: number, digits = 3): number {
  const k = 10 ** digits;
  return Math.round(n * k) / k;
}

function traceDownstream(startId: string, downstream: ReadonlyMap<string, string | null>): readonly string[] {
  const path: string[] = [];
  const seen = new Set<string>();
  let cur: string | null | undefined = startId;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    path.push(cur);
    cur = downstream.get(cur);
  }
  return path;
}

function collectUpstream(startId: string, upstream: ReadonlyMap<string, readonly string[]>): readonly string[] {
  const out: string[] = [];
  const seen = new Set<string>([startId]);
  const queue = [...(upstream.get(startId) ?? [])];
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    if (!cur || seen.has(cur)) continue;
    seen.add(cur);
    out.push(cur);
    for (const next of upstream.get(cur) ?? []) queue.push(next);
  }
  return out;
}

export const CIVIL_STORM_NETWORK_READ: PackReadDef = {
  id: "civil.storm_network",
  label: "Civil storm network (follow the water: structures, catchments, pipes, runoff & findings)",
  run(model: ModelState, input: unknown) {
    const solved = solveStormNetwork(model.elements, stormOptionsIn(unitSystemOf(model)));
    const findings = [...inletOverloadFindings(solved), ...slopeFindings(solved)];
    const structureNames = new Map(solved.site.structures.map((s) => [s.id, s.name] as const));
    const focusId = readOptionalId(input);

    const structures = solved.site.structures.map((s) => {
      const surfaceCfs = solved.surfaceRunoff.get(s.id);
      const totalCfs = solved.totalRunoff.get(s.id);
      const next = solved.downstream.get(s.id);
      return {
        id: s.id,
        name: s.name,
        classId: s.classId,
        rim_ft: s.rim === null ? null : round(to(s.rim, "ft"), 2),
        invert_ft: s.invert === null ? null : round(to(s.invert, "ft"), 2),
        inlet_capacity_cfs: s.capacity === null ? null : round(to(s.capacity, "cfs"), 2),
        surface_runoff_cfs: surfaceCfs === undefined ? null : round(to(surfaceCfs, "cfs"), 3),
        total_runoff_cfs: totalCfs === undefined ? null : round(to(totalCfs, "cfs"), 3),
        downstreamId: next ?? null,
        downstreamName: next ? (structureNames.get(next) ?? next) : null,
      };
    });

    const catchments = solved.site.catchments.map((c) => {
      const q = solved.catchmentRunoff.get(c.id);
      return {
        id: c.id,
        name: c.name,
        area_ft2: round(to(c.area, "ft2"), 1),
        area_ac: round(to(c.area, "acre"), 4),
        c: c.c,
        cFrom: c.cFrom,
        drainsToId: c.drainsTo,
        drainsToName: c.drainsTo ? (structureNames.get(c.drainsTo) ?? c.drainsTo) : null,
        runoff_cfs: q === undefined ? null : round(to(q, "cfs"), 3),
      };
    });

    const pipes = solved.pipes.map((p) => {
      const rawPipe = solved.site.pipes.find((sp) => sp.id === (solved.runs.segmentOf.get(p.id) ?? p.id));
      return {
        id: p.id,
        fromId: p.from,
        fromName: structureNames.get(p.from) ?? p.from,
        toId: p.to,
        toName: structureNames.get(p.to) ?? p.to,
        diameter_in: rawPipe?.diameter ? round(to(rawPipe.diameter, "in"), 1) : null,
        material: rawPipe?.material ?? null,
        length_ft: round(to(p.length, "ft"), 2),
        slope_pct: p.gravity?.slope === null || p.gravity?.slope === undefined ? null : round(p.gravity.slope * 100, 3),
        meetsMinSlope: p.gravity ? p.gravity.status !== "too_flat" : null,
        flow_cfs: p.flow === null ? null : round(to(p.flow, "cfs"), 3),
        capacity_cfs: p.capacity === null ? null : round(to(p.capacity, "cfs"), 3),
      };
    });

    const focus = focusId
      ? (() => {
          const catchment = solved.site.catchments.find((c) => c.id === focusId);
          const startNode = catchment?.drainsTo ?? (solved.downstream.has(focusId) ? focusId : null);
          const downstreamIds = startNode ? traceDownstream(startNode, solved.downstream) : [];
          const upstreamIds = startNode ? collectUpstream(startNode, solved.upstream) : [];
          const upstreamSet = new Set([startNode, ...upstreamIds].filter((v): v is string => v !== null));
          const contributingCatchmentIds = solved.site.catchments
            .filter((c) => c.drainsTo !== null && upstreamSet.has(c.drainsTo))
            .map((c) => c.id);
          return {
            elementId: focusId,
            upstreamStructureIds: upstreamIds,
            downstreamPathIds: downstreamIds,
            contributingCatchmentIds,
          };
        })()
      : null;

    return {
      design_intensity_in_per_h: solved.intensity === null ? null : round(to(solved.intensity, "in/h"), 2),
      min_slope_pct: round(to(solved.minSlope, "%"), 2),
      outfallIds: solved.outfalls,
      structures,
      catchments,
      pipes,
      findings: findings.map((f) => ({ rule: f.rule, severity: f.severity, elementIds: f.elementIds, message: f.message })),
      problems: solved.problems,
      ...(focus ? { focus } : {}),
    };
  },
};

export const CIVIL_GRADING_SURFACES_READ: PackReadDef = {
  id: "civil.grading_surfaces",
  label: "Civil LandXML grading TIN surfaces (metadata, bounds, plan area)",
  run(model: ModelState) {
    const { surfaces, problems } = readGradingSurfaces(model.elements);
    return {
      surfaces: surfaces.map((s) => {
        const stats = gradingSurfaceStats(s);
        return {
          id: s.id,
          name: s.name,
          role: s.role,
          linearUnit: s.linearUnit,
          sourceLinearUnit: s.sourceLinearUnit,
          points: s.points.length,
          faces: s.faces.length,
          plan_area_ft2: stats ? round(stats.planAreaM2 * 10.763910416709722, 1) : 0,
          min_elevation_ft: stats ? round(stats.minElevationMm / 304.8, 2) : null,
          max_elevation_ft: stats ? round(stats.maxElevationMm / 304.8, 2) : null,
        };
      }),
      problems,
    };
  },
};

export const CIVIL_SITE_DIAGNOSTICS_READ: PackReadDef = {
  id: "civil.site_diagnostics",
  label: "Civil site CRS, terrain cover depth along runs, 3D utility crossings, and cross-service handoffs",
  run(model: ModelState, input: unknown) {
    const opts = typeof input === "object" && input !== null ? (input as { minCoverFt?: unknown; minVerticalClearanceIn?: unknown; minHorizontalClearanceFt?: unknown }) : {};
    const minCoverFt = typeof opts.minCoverFt === "number" && Number.isFinite(opts.minCoverFt) ? opts.minCoverFt : 2.5;
    const minVerticalIn = typeof opts.minVerticalClearanceIn === "number" && Number.isFinite(opts.minVerticalClearanceIn) ? opts.minVerticalClearanceIn : 18;
    const minHorizontalFt = typeof opts.minHorizontalClearanceFt === "number" && Number.isFinite(opts.minHorizontalClearanceFt) ? opts.minHorizontalClearanceFt : 10;

    const site = siteOf(model);
    const ground = resolveGradingSurfaceEvaluator(model.elements);
    const surfaceElevationAt = ground.elevationAt ?? (() => null);

    const solved = solveStormNetwork(model.elements);
    const coverChecks = solved.site.pipes.map((p) => {
      const seg = model.elements[p.id];
      if (!seg || seg.kind !== "run_segment") return null;
      const surfaceProfile = ground.profileAlong?.(seg.start, seg.end);
      const res = evaluateRunCoverDepth(seg, surfaceElevationAt, {
        ...(surfaceProfile ? { surfaceProfile } : {}),
        minCoverMm: to(qty("length", minCoverFt, "ft"), "mm"),
      });
      return {
        segmentId: p.id,
        length_ft: round(res.lengthMm / 304.8, 2),
        min_cover_ft: res.minCoverMm === null ? null : round(res.minCoverMm / 304.8, 2),
        max_cover_ft: res.maxCoverMm === null ? null : round(res.maxCoverMm / 304.8, 2),
        min_trench_ft: res.minTrenchDepthMm === null ? null : round(res.minTrenchDepthMm / 304.8, 2),
        max_trench_ft: res.maxTrenchDepthMm === null ? null : round(res.maxTrenchDepthMm / 304.8, 2),
        ground_missing_ft: round(res.uncoveredLengthMm / 304.8, 2),
        meets_min_cover: res.meetsMinCover,
      };
    }).filter((row): row is NonNullable<typeof row> => row !== null);

    const minVerticalMm = to(qty("length", minVerticalIn, "in"), "mm");
    const minHorizontalMm = to(qty("length", minHorizontalFt, "ft"), "mm");
    const crossings = findRunCrossings(model.elements, {
      systemKindsA: [CIVIL_STORM_SERVICE],
      includeSameSystem: false,
      minHorizontalClearanceMm: minHorizontalMm,
    });
    const violations = evaluateCrossingClearances(crossings, { minVerticalMm, minHorizontalMm });
    const handoffs = resolveServiceHandoffs(model.elements);

    return {
      crs: site.crs ?? null,
      proposed_surface_ids: ground.proposedIds,
      min_cover_threshold_ft: minCoverFt,
      cover_checks: coverChecks,
      crossings: crossings.map((c) => ({
        kind: c.kind,
        segmentAId: c.segmentAId,
        segmentBId: c.segmentBId,
        systemKindA: c.systemKindA,
        systemKindB: c.systemKindB,
        station_a_ft: round(c.stationAMm / 304.8, 2),
        vertical_clearance_in: round(c.verticalClearanceMm / 25.4, 2),
        horizontal_clearance_ft: round(c.horizontalClearanceMm / 304.8, 2),
        above: c.above,
      })),
      crossing_violations: violations.map((v) => ({
        kind: v.kind,
        segmentAId: v.crossing.segmentAId,
        segmentBId: v.crossing.segmentBId,
        message: v.message,
      })),
      handoffs: handoffs.map((h) => ({
        linkId: h.linkId,
        fromElementId: h.fromElementId,
        fromSystemKind: h.fromSystemKind,
        toElementId: h.toElementId,
        toSystemKind: h.toSystemKind,
      })),
    };
  },
};

export const CIVIL_STORM_HYDRAULICS_READ: PackReadDef = {
  id: "civil.storm_hydraulics",
  label: "FHWA HEC-22 storm pipe capacity (Tc/IDF/CA) and HGL/EGL backwater results",
  run(model: ModelState, input: unknown) {
    const opts = typeof input === "object" && input !== null ? (input as { returnPeriodYr?: unknown; useIdf?: unknown; tailwaterElevFt?: unknown; minFreeboardFt?: unknown }) : {};
    const returnPeriodYr = typeof opts.returnPeriodYr === "number" && Number.isFinite(opts.returnPeriodYr) ? opts.returnPeriodYr : 10;
    const useIdf = typeof opts.useIdf === "boolean" ? opts.useIdf : true;
    const tailwaterElevFt = typeof opts.tailwaterElevFt === "number" && Number.isFinite(opts.tailwaterElevFt) ? opts.tailwaterElevFt : undefined;
    const minFreeboardFt = typeof opts.minFreeboardFt === "number" && Number.isFinite(opts.minFreeboardFt) ? opts.minFreeboardFt : undefined;
    const solved = solveStormHydraulics(model.elements, {
      returnPeriodYr,
      useIdf,
      units: unitSystemOf(model),
      ...(tailwaterElevFt !== undefined ? { tailwaterElevFt } : {}),
      ...(minFreeboardFt !== undefined ? { minFreeboardFt } : {}),
    });
    return {
      return_period_yr: solved.returnPeriodYr,
      use_idf: solved.useIdf,
      pipe_capacity: solved.pipeCapacity.map((r) => ({
        pipeId: r.pipeId,
        from: r.fromName,
        to: r.toName,
        inc_ac: round(r.incAc, 4),
        total_ac: round(r.totalAc, 4),
        c: round(r.c, 2),
        incr_ca: round(r.incrCa, 4),
        accum_ca: round(r.accumCa, 4),
        inlet_time_min: round(r.inletTimeMin, 2),
        intensity_in_per_hr: round(r.intensityInPerHr, 2),
        incr_q_cfs: round(r.incrQ, 3),
        accum_q_cfs: round(r.accumQ, 3),
        inv_upper_ft: round(r.invUpperFt, 2),
        inv_lower_ft: round(r.invLowerFt, 2),
        length_ft: round(r.lengthFt, 2),
        slope_pct: round(r.slopePct, 2),
        diam_in: round(r.diamIn, 1),
        vel_fps: round(r.velFps, 2),
        cap_cfs: round(r.capCfs, 2),
        pipe_time_min: round(r.pipeTimeMin, 2),
        surcharged: r.surcharged,
      })),
      hgl: solved.hgl.map((r) => ({
        pipeId: r.pipeId,
        structId: r.structName,
        diam_in: round(r.diamIn, 1),
        q_cfs: round(r.qCfs, 3),
        length_ft: round(r.lengthFt, 2),
        vel_fps: round(r.velFps, 2),
        dn_ft: round(r.dnFt, 2),
        dc_ft: round(r.dcFt, 2),
        vel_head_ft: round(r.velHeadFt, 3),
        egl_out_ft: round(r.eglOutFt, 2),
        hgl_out_ft: round(r.hglOutFt, 2),
        sf_ft_per_ft: round(r.sfFtPerFt, 5),
        pipe_loss_ft: round(r.pipeLossFt, 3),
        egl_in_ft: round(r.eglInFt, 2),
        hgl_in_ft: round(r.hglInFt, 2),
        ea_ft: round(r.eaFt, 3),
        egl_adj_ft: round(r.eglAdjFt, 2),
        us_toc_ft: r.usTocFt === null ? null : round(r.usTocFt, 2),
        surface_elev_ft: r.surfaceElevFt === null ? null : round(r.surfaceElevFt, 2),
        freeboard_ft: r.freeboardFt === null ? null : round(r.freeboardFt, 2),
        surcharged: r.surcharged,
      })),
      structures: solved.structures.map((s) => ({
        id: s.id,
        name: s.name,
        classId: s.classId,
        tc_min: round(s.tcMin, 2),
        intensity_in_per_hr: round(s.intensityInPerHr, 2),
        accum_q_cfs: round(s.accumQ, 3),
        hgl_ft: s.hglFt === null ? null : round(s.hglFt, 2),
        egl_ft: s.eglFt === null ? null : round(s.eglFt, 2),
        freeboard_ft: s.freeboardFt === null ? null : round(s.freeboardFt, 2),
      })),
      problems: solved.problems,
    };
  },
};

export const CIVIL_GRADING_DIAGNOSTICS_READ: PackReadDef = {
  id: "civil.grading_diagnostics",
  label: "Civil feature lines, live grading spot/slope annotations, and ADA/drainage slope findings",
  run(model: ModelState, input: unknown) {
    const opts = typeof input === "object" && input !== null ? (input as { surfaceId?: unknown; elevations?: unknown }) : {};
    const surfaceId = typeof opts.surfaceId === "string" && opts.surfaceId.trim() ? opts.surfaceId.trim() : undefined;
    const { featureLines, problems } = readFeatureLines(model.elements);
    const findings = evaluateGradingChecks(model.elements, { units: unitSystemOf(model) });
    const annotations = generateGradingAnnotations(model.elements, {
      units: unitSystemOf(model),
      elevations: civilElevationReferenceOf(opts.elevations),
      ...(surfaceId ? { surfaceId } : {}),
    });
    return {
      feature_lines: featureLines.map((fl) => {
        const pts = resolveFeatureLinePoints(fl, model.elements);
        const zs = pts.map((p) => p.elevationMm);
        return {
          id: fl.id,
          name: fl.name,
          role: fl.role,
          closed: fl.closed,
          vertex_count: fl.vertices.length,
          min_elev_ft: zs.length > 0 ? round(Math.min(...zs) / 304.8, 2) : null,
          max_elev_ft: zs.length > 0 ? round(Math.max(...zs) / 304.8, 2) : null,
        };
      }),
      spot_count: annotations.spots.length,
      /** The vertical datum spot labels print in, or null for project elevations. */
      elevation_datum: annotations.datum,
      spot_units: unitSystemOf(model) === "metric" ? "m" : "ft",
      feature_line_elevations: "project",
      spot_labels: annotations.spots.slice(0, 200).map((spot) => spot.label),
      slope_arrow_count: annotations.slopeArrows.length,
      findings: findings.map((f) => ({
        rule: f.rule,
        severity: f.severity,
        elementIds: f.elementIds,
        message: f.message,
      })),
      problems,
    };
  },
};

export const CIVIL_SITE_UTILITIES_READ: PackReadDef = {
  id: "civil.site_utilities",
  label: "Civil site utilities (water, fire main, sanitary, dry utilities): pipes, appurtenances, cover, separation, handoffs, and quantity takeoffs",
  run(model: ModelState, input: unknown) {
    const opts = typeof input === "object" && input !== null
      ? (input as { minWaterCoverFt?: unknown; minSanitaryCoverFt?: unknown; minHorizontalSeparationFt?: unknown; minVerticalSeparationIn?: unknown })
      : {};
    const analysis = analyzeSiteUtilities(model, {
      units: unitSystemOf(model),
      ...(typeof opts.minWaterCoverFt === "number" && Number.isFinite(opts.minWaterCoverFt) ? { minWaterCoverFt: opts.minWaterCoverFt } : {}),
      ...(typeof opts.minSanitaryCoverFt === "number" && Number.isFinite(opts.minSanitaryCoverFt) ? { minSanitaryCoverFt: opts.minSanitaryCoverFt } : {}),
      ...(typeof opts.minHorizontalSeparationFt === "number" && Number.isFinite(opts.minHorizontalSeparationFt) ? { minHorizontalSeparationMm: opts.minHorizontalSeparationFt * 304.8 } : {}),
      ...(typeof opts.minVerticalSeparationIn === "number" && Number.isFinite(opts.minVerticalSeparationIn) ? { minVerticalSeparationMm: opts.minVerticalSeparationIn * 25.4 } : {}),
    });
    return {
      surfaceId: analysis.surfaceId,
      surfaceRole: analysis.surfaceRole,
      pipes: analysis.pipes.map((p) => ({
        segmentId: p.segmentId,
        serviceKind: p.serviceKind,
        diameter_in: round(p.diameterIn, 2),
        length_ft: round(p.lengthFt, 2),
        materialId: p.materialId,
        slope_pct: round(p.slopePct, 2),
        min_cover_ft: p.minCoverFt === null ? null : round(p.minCoverFt, 2),
        max_trench_ft: p.maxTrenchDepthFt === null ? null : round(p.maxTrenchDepthFt, 2),
        ground_missing_ft: p.groundMissingFt === null ? null : round(p.groundMissingFt, 2),
        meets_min_cover: p.meetsMinCover,
        velocity_fps: p.velocityFps === null ? null : round(p.velocityFps, 2),
      })),
      structures: analysis.structures.map((s) => ({
        elementId: s.elementId,
        classId: s.classId,
        mark: s.mark,
        rim_ft: s.rimElevationFt === null ? null : round(s.rimElevationFt, 2),
        invert_ft: s.invertElevationFt === null ? null : round(s.invertElevationFt, 2),
        surface_ft: s.surfaceElevationFt === null ? null : round(s.surfaceElevationFt, 2),
      })),
      crossings: analysis.crossings.map((c) => ({
        kind: c.crossing.kind,
        segmentAId: c.crossing.segmentAId,
        segmentBId: c.crossing.segmentBId,
        systemKindA: c.crossing.systemKindA,
        systemKindB: c.crossing.systemKindB,
        horizontal_clearance_ft: round(c.horizontalClearanceFt, 2),
        vertical_clearance_in: round(c.verticalClearanceIn, 2),
        sewer_above_water: c.sewerAboveWater,
        compliant: c.compliant,
        message: c.message,
      })),
      cover_issues: analysis.coverIssues.map((ci) => ({
        segmentId: ci.segmentId,
        serviceKind: ci.serviceKind,
        min_cover_ft: round(ci.minCoverFt, 2),
        required_cover_ft: round(ci.requiredCoverFt, 2),
        shortfall_ft: round(ci.shortfallFt, 2),
      })),
      handoffs: analysis.handoffs.map((h) => ({
        linkId: h.linkId,
        fromElementId: h.fromElementId,
        fromSystemKind: h.fromSystemKind,
        toElementId: h.toElementId,
        toSystemKind: h.toSystemKind,
      })),
      quantities: {
        total_pipe_length_ft: round(analysis.quantities.totalPipeLengthFt, 1),
        total_structure_count: analysis.quantities.totalStructureCount,
        pipes: analysis.quantities.pipes.map((row) => ({
          serviceKind: row.serviceKind,
          diameter_in: round(row.diameterIn, 2),
          materialId: row.materialId,
          segments: row.segmentCount,
          total_length_ft: round(row.totalLengthFt, 1),
        })),
        structures: analysis.quantities.structures.map((row) => ({
          classId: row.classId,
          count: row.count,
        })),
      },
    };
  },
};

export const CIVIL_EXPORT_LANDXML_READ: PackReadDef = {
  id: "civil.export_landxml",
  label: "Export civil pipe networks, structures, grading TIN surfaces, and alignments to LandXML 1.2 XML",
  run(model: ModelState, input: unknown) {
    const opts = typeof input === "object" && input !== null
      ? (input as { linearUnit?: unknown; includeSurfaces?: unknown; includeAlignments?: unknown; projectName?: unknown })
      : {};
    const linearUnit = opts.linearUnit === "meter" ? "meter" : "foot";
    const exported = exportLandXmlPipeNetworks(model.elements, {
      linearUnit,
      ...(typeof opts.includeSurfaces === "boolean" ? { includeSurfaces: opts.includeSurfaces } : {}),
      ...(typeof opts.includeAlignments === "boolean" ? { includeAlignments: opts.includeAlignments } : {}),
      ...(typeof opts.projectName === "string" && opts.projectName.trim() ? { projectName: opts.projectName.trim() } : {}),
    });
    return {
      linearUnit,
      networkCount: exported.networkCount,
      structureCount: exported.structureCount,
      pipeCount: exported.pipeCount,
      surfaceCount: exported.surfaceCount,
      alignmentCount: exported.alignmentCount,
      xml: exported.xml,
    };
  },
};

export const CIVIL_SITE_COMPLIANCE_READ: PackReadDef = {
  id: "civil.site_compliance",
  label: "Live commercial site compliance summary (zoning/FAR/open-space/parking/ADA/ITE trips, phased E&SC takeoffs, and landscaping)",
  run(model: ModelState, input: unknown) {
    const opts = typeof input === "object" && input !== null
      ? (input as { stageId?: unknown; iteLandUseCode?: unknown })
      : {};
    const stageId = typeof opts.stageId === "string" && opts.stageId.trim() ? opts.stageId.trim() : undefined;
    const iteLandUseCode = typeof opts.iteLandUseCode === "string" && opts.iteLandUseCode.trim() ? opts.iteLandUseCode.trim() : undefined;
    return {
      siteStatistics: evaluateSiteStatistics(model, iteLandUseCode ? { iteLandUseCode } : {}),
      esc: evaluateEscPlan(model, stageId ? { stageId } : {}),
      landscaping: evaluateLandscaping(model),
    };
  },
};

export const CIVIL_ESC_SUMMARY_READ: PackReadDef = {
  id: "civil.esc_summary",
  label: "Phased Erosion & Sediment Control (E&SC) BMP quantities, USDA soils summary, and inlet/perimeter checks",
  run(model: ModelState, input: unknown) {
    const opts = typeof input === "object" && input !== null ? (input as { stageId?: unknown }) : {};
    const stageId = typeof opts.stageId === "string" && opts.stageId.trim() ? opts.stageId.trim() : undefined;
    return evaluateEscPlan(model, stageId ? { stageId } : {});
  },
};

const CIVIL_TERRAIN_WALL_FINDINGS_READ: PackReadDef = {
  id: "civil.terrain_wall_findings",
  label: "Terrain contact and design grade along a named wall face",
  run(model, input, scope) {
    const { id, toleranceMm } = (input ?? {}) as { id?: unknown; toleranceMm?: unknown };
    const unavailable = (reason: string) => ({ status: "unavailable", reason });
    if (typeof id !== "string" || typeof toleranceMm !== "number" || !Number.isFinite(toleranceMm) || toleranceMm < 0) {
      return unavailable("Provide a contact ID and a finite, nonnegative tolerance in millimetres.");
    }
    const record = model.elements[id];
    const contact = record && readTerrainWallContact(record);
    if (!contact) return unavailable(`Cannot read contact "${id}". Include its ID or "${TERRAIN_WALL_CONTACT_KIND}" in the script's reads.`);

    const issue = scope && terrainWallReadIssue(model, contact, scope);
    if (issue) return unavailable(issue);
    return { status: "checked", findings: evaluateTerrainWallContact(model, contact, toleranceMm) };
  },
};

export const CIVIL_PACK_READS: readonly PackReadDef[] = [
  CIVIL_TERRAIN_WALL_FINDINGS_READ,
  CIVIL_STORM_NETWORK_READ,
  CIVIL_GRADING_SURFACES_READ,
  CIVIL_SITE_DIAGNOSTICS_READ,
  CIVIL_SITE_CONSTRAINTS_READ,
  CIVIL_SITE_EVIDENCE_PINS_READ,
  CIVIL_STORM_HYDRAULICS_READ,
  CIVIL_GRADING_DIAGNOSTICS_READ,
  CIVIL_SITE_UTILITIES_READ,
  CIVIL_EXPORT_LANDXML_READ,
  CIVIL_SITE_COMPLIANCE_READ,
  CIVIL_ESC_SUMMARY_READ,
];
