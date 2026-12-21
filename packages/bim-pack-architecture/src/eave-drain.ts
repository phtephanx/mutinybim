// SPDX-License-Identifier: Apache-2.0
import {
  add, asElementId, commandIssueMessage, commandSchema, connectorRunFit, distance, dot, executeCommand, isEditBatchCommand, isPumpedEndpoint,
  partConnector, partOpenConnectors, perp, pipeMaterialOf, portInfoIn, runEndIsOpen,
  sameSize, scale, signedPolygonArea, sub, unit, type EditBatchCommand, type ModelState,
  type PartTypeDefinition, type PipeMaterial, type RunSize, type Vec2,
} from "@permitzip/bim-kernel";
import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import { asRoof, roofFacets } from "./kinds";

export interface EaveDrainSpec {
  readonly id: string;
  readonly roof: string;
  /** Zero-based native facet and outer roof outline edge, in stored order. */
  readonly facetIndex: number;
  readonly edgeIndex: number;
  /** Plan station on the eave. The outlet axis is half a gutter width outboard. */
  readonly outlet: { readonly x: Measure; readonly y: Measure };
  readonly gutter: { readonly width: Measure; readonly depth: Measure; readonly thickness: Measure };
  readonly pipe: { readonly nominal: Measure; readonly material: PipeMaterial };
  readonly systemId: string;
  readonly termination:
    | { readonly kind: "connect"; readonly elementId: string; readonly port: string }
    | { readonly kind: "open"; readonly drop: Measure };
}

export interface EaveDrainResult {
  readonly gutterId: string;
  readonly typeId: string;
  readonly outlet: { readonly elementId: string; readonly port: "out" };
  readonly downpipeIds: readonly string[];
  readonly systemId: string;
  /** The selected edge, as saved, from its first corner to its second. */
  readonly eave: { readonly start: { readonly x: Measure; readonly y: Measure }; readonly end: { readonly x: Measure; readonly y: Measure } };
  /** Where the gutter's rim centre was designed: outside the edge, and above the underside of the eave. */
  readonly rim: { readonly outward: Measure; readonly above: Measure };
  readonly termination:
    | { readonly kind: "connected"; readonly elementId: string; readonly port: string }
    | { readonly kind: "intentionally_open"; readonly elementId: string; readonly port: "end" };
}

const EPS = 0.001; // Native plan storage resolution in mm.

function mm(value: Measure, what: string): number {
  if (value?.kind !== "length" || !Number.isFinite(value.value)) throw new Error(`Give ${what} as a length.`);
  return Math.round(measureIn(value, "mm") * 1000) / 1000;
}

/** One physical channel with end plates and an integral round drain. Local origin is the outlet. */
function gutterType(left: number, right: number, width: number, depth: number, t: number, diameter: number): PartTypeDefinition {
  const x = (right - left) / 2, length = left + right, half = width / 2, r = diameter / 2;
  const geometry: PartTypeDefinition["geometry"] = [];
  for (const sign of [-1, 1]) {
    // Split the bottom through the opening. The two semicircles leave the bore clear.
    const arc = Array.from({ length: 17 }, (_, i): [number, number] =>
      [r * Math.cos(i * Math.PI / 16), sign * r * Math.sin(i * Math.PI / 16)]);
    geometry.push(
      { kind: "extrusion", z: 0, height: t, profile: [[-left, 0], [-left, sign * half], [right, sign * half], [right, 0], ...arc] },
      { kind: "box", center: [x, sign * (half - t / 2), (depth + t) / 2], size: [length, t, depth - t] },
      { kind: "box", center: [x + sign * (length - t) / 2, 0, (depth + t) / 2], size: [t, width - 2 * t, depth - t] },
    );
  }
  return {
    familyName: "Eave gutter", typeName: `Rectangular ${width} × ${depth} mm, ${diameter} mm outlet`,
    category: "plumbing_fixture", source: { kind: "script" }, tagFields: ["mark"],
    typeParams: [], typeValues: {},
    instanceParams: [
      { name: "roof_id", kind: "text", label: "Roof" },
      { name: "facet_index", kind: "number", label: "Roof facet" },
      { name: "edge_index", kind: "number", label: "Eave edge" },
      { name: "outlet_station", kind: "length", label: "Outlet from edge start" },
      { name: "termination_intent", kind: "text", label: "Downpipe termination as designed" },
    ],
    geometry,
    symbol: [{ kind: "rect", center: [x, 0], size: [length, width] }, { kind: "circle", center: [0, 0], radius: r }],
    connectors: [{
      id: "out", label: "Gutter outlet", domain: "pipe", systemKind: "storm", shape: "round", diameter,
      flowDirection: "out", position: [0, 0, 0], direction: [0, 0, -1],
    }],
  };
}

function selectedEave(model: ModelState, spec: EaveDrainSpec) {
  const el = model.elements[spec.roof];
  const roof = el && asRoof(el);
  if (!roof || model.elements[roof.levelId]?.kind !== "level") throw new Error("Select a native roof and include its level in the script reads.");
  const { outline } = roof, area = signedPolygonArea(outline);
  const a = outline[spec.edgeIndex], b = outline[(spec.edgeIndex + 1) % outline.length];
  if (!Number.isInteger(spec.edgeIndex) || !a || !b || distance(a, b) <= EPS || !area) {
    throw new Error("Select one nonzero outer roof edge by its zero-based edgeIndex.");
  }
  const facets = roofFacets(roof);
  const matches = facets.filter(f => f.outline.some((p, i) => {
    const q = f.outline[(i + 1) % f.outline.length];
    return q && ((distance(a, p) <= EPS && distance(b, q) <= EPS) || (distance(a, q) <= EPS && distance(b, p) <= EPS));
  }));
  const facet = facets[spec.facetIndex];
  if (!Number.isInteger(spec.facetIndex) || !facet || matches.length !== 1 || matches[0] !== facet) {
    throw new Error("Choose one facetIndex and one full outer edge belonging only to that facet.");
  }
  const axis = unit(sub(b, a)), inward = scale(perp(axis), Math.sign(area));
  const rise = (p: Vec2) => dot(sub(p, facet.low), facet.rise);
  if (Math.abs(rise(a) - rise(b)) > EPS || dot(inward, facet.rise) <= 0 || Math.abs(rise(a)) > EPS) {
    throw new Error("Choose a level low eave where the roof rises inward from the edge.");
  }
  const point = { x: mm(spec.outlet?.x, "outlet x"), y: mm(spec.outlet?.y, "outlet y") };
  const station = dot(sub(point, a), axis), length = distance(a, b);
  const projected = add(a, scale(axis, station));
  if (station < 0 || station > length || distance(point, projected) > EPS) {
    throw new Error("The outlet is off the selected eave. Place it on that edge between its two ends.");
  }
  return { roof, a, b, axis, inward, station, length, projected };
}

/** A straight drop only. Never let the router bridge a mismatch with an unrequested transition. */
function terminationOf(model: ModelState, spec: EaveDrainSpec, levelId: string, position: Vec2, offsetMm: number, size: RunSize) {
  const end = spec.termination;
  if (end?.kind === "open" && !("elementId" in end || "port" in end)) {
    const drop = mm(end.drop, "the open drop");
    if (drop <= 0) throw new Error("Give a positive drop below the gutter outlet for an open termination.");
    return { elevationMm: offsetMm - drop };
  }
  if (end?.kind !== "connect" || !end.elementId || !end.port || "drop" in end) {
    throw new Error("Select one storm inlet by elementId and port, or explicitly request an open drop.");
  }
  const target = model.elements[end.elementId];
  const info = portInfoIn(model.elements, { elementId: asElementId(end.elementId), port: end.port }, levelId);
  if (!info || (target?.kind !== "part" && target?.kind !== "run_segment") || model.elements[target.levelId]?.kind !== "level") {
    throw new Error("Select a placed storm inlet or a storm pipe end and include its type and level in the script reads.");
  }
  if (info.link) throw new Error("The selected storm port is already connected. Select a free inlet.");
  const to = target.kind === "part"
    ? { kind: "part" as const, partId: target.id, connectorId: end.port }
    : { kind: "run_end" as const, elementId: target.id, port: end.port };
  if (target.kind === "part") {
    const type = model.elements[target.typeId];
    const c = type?.kind === "part_type" && partConnector(target, type, end.port)?.connector;
    if (!c || c.domain !== "pipe" || c.systemKind !== "storm" || c.shape !== "round" ||
        c.flowDirection === "out" || c.role === "source" || connectorRunFit(c, size) !== "direct") {
      throw new Error("Select a compatible round storm inlet matching the pipe size and material.");
    }
    if (!partOpenConnectors(model.elements, target).some(p => p.port === end.port)) {
      throw new Error("Choose a free storm inlet on a placed part. This port is unavailable or intentionally reserved.");
    }
  } else if (!runEndIsOpen(model.elements, { elementId: target.id, port: end.port })) {
    throw new Error("Choose a free storm pipe end without a load point.");
  } else if (target.domain !== "pipe" || target.systemId !== spec.systemId || target.size.shape !== "pipe" ||
             pipeMaterialOf(target.size).id !== spec.pipe.material || !sameSize(target.size, size)) {
    throw new Error("Choose an end on the same storm system with the same pipe size and material.");
  }
  if (isPumpedEndpoint(model.elements, to) || info.direction.z !== 1 || info.direction.x !== 0 || info.direction.y !== 0 ||
      distance(info.position, position) > EPS || info.position.z >= offsetMm) {
    throw new Error("This straight gravity drop needs an upward-facing storm inlet directly below the outlet, half a gutter width outside the eave.");
  }
  return { to };
}

/** Preview the same native edits in the script and the synthetic Showcase seed. */
export function planEaveDrain(model: ModelState, spec: EaveDrainSpec): { batch: EditBatchCommand; result: EaveDrainResult } {
  const { roof, a, b, axis, inward, station, length, projected } = selectedEave(model, spec);
  const width = mm(spec.gutter?.width, "gutter width"), depth = mm(spec.gutter?.depth, "gutter depth");
  const t = mm(spec.gutter?.thickness, "gutter wall thickness"), diameter = mm(spec.pipe?.nominal, "pipe nominal diameter");
  if (t <= 0 || depth <= t || diameter <= 0 || width <= diameter + 2 * t || Math.min(station, length - station) <= diameter / 2 + t) {
    throw new Error("Give positive dimensions and leave room for the round outlet between the gutter walls and end plates.");
  }
  const gutterId = `${spec.id}-gutter`, typeId = `${gutterId}-type`;
  if (model.elements[typeId]) throw new Error("Choose a fresh drainage id. Its gutter type already exists.");
  const system = model.elements[spec.systemId];
  if (system && (system.kind !== "mep_system" || system.domain !== "pipe" || system.systemKind !== "storm")) {
    throw new Error("Select a storm pipe system or give a new systemId.");
  }
  const size: RunSize = { shape: "pipe", nominalMm: diameter, material: spec.pipe.material };
  const position = sub(projected, scale(inward, width / 2));
  const offsetMm = roof.baseOffsetMm + roof.thicknessMm - depth;
  const end = terminationOf(model, spec, roof.levelId, position, offsetMm, size);
  const outlet = { elementId: gutterId, port: "out" } as const;
  const batch: EditBatchCommand = { type: "batch_edits", commands: [
    {
      type: "place_part", partId: gutterId, typeId, levelId: roof.levelId,
      partType: gutterType(station, length - station, width, depth, t, diameter),
      position, offsetMm, rotationDeg: Math.atan2(axis.y, axis.x) * 180 / Math.PI,
      values: { roof_id: roof.id, facet_index: spec.facetIndex, edge_index: spec.edgeIndex,
        outlet_station: station, termination_intent: spec.termination.kind === "open" ? "intentionally_open" : "connect" },
    },
    {
      type: "route_run", idPrefix: spec.id, levelId: roof.levelId, domain: "pipe", size,
      system: { id: spec.systemId, kind: "storm" }, pumped: false, points: [],
      from: { kind: "part", partId: gutterId, connectorId: outlet.port }, ...end,
    },
  ] };
  // Validate both steps before recording either, even if a script catches the refusal.
  const parsed = commandSchema.safeParse(batch);
  if (!parsed.success) throw new Error(commandIssueMessage(parsed.error, batch));
  if (!isEditBatchCommand(parsed.data)) throw new Error("Expected an eave drainage edit batch.");
  const trial = executeCommand(model, parsed.data);
  if (!trial.ok) throw new Error(trial.error.message);

  // The router can split a plumb leg at each storey. Follow its actual links to the last piece.
  const downpipeIds: string[] = [];
  let link = portInfoIn(trial.model.elements, { elementId: asElementId(gutterId), port: outlet.port }, null)?.link;
  while (link && !model.elements[link.elementId] && link.port === "start") {
    const piece = trial.model.elements[link.elementId];
    if (piece?.kind !== "run_segment" || piece.start.z <= piece.end.z) throw new Error("The requested drop must run straight down.");
    downpipeIds.push(piece.id);
    link = piece.links.end;
  }
  const last = downpipeIds.at(-1), target = spec.termination;
  if (!last || (target.kind === "open" ? link : link?.elementId !== target.elementId || link.port !== target.port)) {
    throw new Error("The downpipe did not reach the requested termination.");
  }
  const termination: EaveDrainResult["termination"] = target.kind === "open"
    ? { kind: "intentionally_open", elementId: last, port: "end" }
    : { kind: "connected", elementId: target.elementId, port: target.port };
  const inMm = (value: number) => measure("length", value, "mm");
  return { batch: parsed.data, result: {
    gutterId, typeId, outlet, downpipeIds, systemId: spec.systemId,
    eave: { start: { x: inMm(a.x), y: inMm(a.y) }, end: { x: inMm(b.x), y: inMm(b.y) } },
    rim: { outward: inMm(width / 2), above: inMm(roof.thicknessMm) }, termination,
  } };
}
