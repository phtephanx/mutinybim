import { readPartition } from "./element-discipline";
import {
  headlineKindValue,
  noteText,
  blockTableScopeId,
  builtinPartTypes,
  PART_CATEGORY_LABELS,
  ductAirway,
  ductOuterSize,
  insulationLabel,
  formatParam,
  paramValue,
  elementValues,
  elementsById,
  evaluateEquipmentSchedule,
  evaluateRoutingZones,
  partitionKey,
  partitionOf,
  GLOBAL_LEVEL,
  resolveFitting,
  runLabel,
  scaleLabel,
  unitSystemOf,
  sizeLabel,
  systemRules,
  validateModel,
  orphanedMarkups,
  type BimElement,
  type Discipline,
  type ElementKind,
  type ModelState,
  type ParamDef,
  type PartCategory,
  type PartTypeDefinition,
  type Partition,
  type ScheduleRow,
  isLiveElement,
  evidenceOfRecord,
  linksOfRecord,
  publicNoteOf,
  recordValidityOf,
  bagSummary,
  catalogEntryName,
  connectionTypeOf,
  connectionTypeSummary,
  connectionTypeTrade,
  connectionTypeSections,
  loadPointAt,
  loadPointHostState,
  loadPointLabel,
  loadPointQuantities,
  partOpenConnectors,
  anchorWords,
  loadAnchorOf,
  pinnedUse,
  runEndOf,
  spaceBasis,
  linkAdapterId,
  linkServing,
  linksFedFrom,
  serviceLinkName,
  type OpenEndDisposition,
  type ServiceLink,
  ELEMENT_KINDS,
  MATERIAL_ID_KEY,
  editDistance,
  elementClass,
  elementKindTable,
  elementKindsInForce,
  fieldProviderRegistry,
  storedField,
  type FieldDef,
  type FieldValue,
  type Vec2,
} from "@permitzip/bim-kernel";
import { modelPackSet, modelStatePackSet } from "@permitzip/bim-kernel/packs";

/**
 * Compact, plain read models for agents. Every read states the revision it
 * was taken at, so an agent can say exactly what it looked at and pass that
 * revision back as the base of its edit.
 */

const MM_PER_FT = 304.8;
const ft = (mm: number) => Math.round((mm / MM_PER_FT) * 100) / 100;

export interface PinnedAddOnSummary {
  readonly id: string;
  readonly version: string;
  readonly digest?: string;
  readonly tier?: string;
  readonly loaded: boolean;
}

export interface ModelSummary {
  readonly modelId: string;
  readonly revision: number;
  readonly elementCount: number;
  readonly countsByKind: Readonly<Record<string, number>>;
  readonly areas: readonly { readonly level: string; readonly zone: string; readonly discipline: Discipline; readonly elements: number }[];
  readonly systems: readonly { readonly equipmentId: string; readonly mark: string; readonly totalCfm: number }[];
  /** Routed duct and pipe systems (route_run), by id. */
  readonly routedSystems: readonly { readonly id: string; readonly name: string; readonly system: string; readonly carriedIn: string }[];
  readonly openIssues: number;
  /** Add-ons pinned in `model.settings.packs`, with whether each pinned version is loaded in the active pack set. */
  readonly pinned_add_ons: readonly PinnedAddOnSummary[];
}

export function summarizeModel(model: ModelState, coverage: "whole-model" | "visible-slice" = "whole-model"): ModelSummary {
  const countsByKind: Record<string, number> = {};
  const areas = new Map<string, { partition: Partition; elements: number }>();
  const systems: { equipmentId: string; mark: string; totalCfm: number }[] = [];
  const routedSystems: { id: string; name: string; system: string; carriedIn: string }[] = [];
  let liveCount = 0;
  for (const el of elementValues(model.elements)) {
    if (!isLiveElement(el)) continue;
    liveCount += 1;
    if (el.kind === "mep_system") routedSystems.push({ id: el.id, name: el.name, system: systemRules(el.systemKind).label, carriedIn: el.domain });
    countsByKind[el.kind] = (countsByKind[el.kind] ?? 0) + 1;
    const p = readPartition(el);
    const key = partitionKey(p);
    const area = areas.get(key) ?? { partition: p, elements: 0 };
    area.elements += 1;
    areas.set(key, area);
    if (el.kind === "equipment") systems.push({ equipmentId: el.id, mark: el.mark, totalCfm: headlineKindValue(el)?.value ?? 0 });
  }
  const loadedPacks = (modelStatePackSet(model) ?? modelPackSet(model.modelId))?.packs ?? [];
  const pinned_add_ons: PinnedAddOnSummary[] = (model.settings.packs ?? []).map((pin) => ({
    id: pin.id,
    version: pin.version,
    ...(pin.digest !== undefined ? { digest: pin.digest } : {}),
    ...(pin.tier !== undefined ? { tier: pin.tier } : {}),
    loaded: loadedPacks.some((p) => p.manifest.id === pin.id && p.manifest.version === pin.version),
  }));
  return {
    modelId: model.modelId,
    revision: model.revision,
    elementCount: liveCount,
    countsByKind,
    areas: [...areas.values()]
      .map((a) => ({ level: a.partition.level, zone: a.partition.zone, discipline: a.partition.discipline, elements: a.elements }))
      .sort((a, b) => `${a.level}|${a.zone}|${a.discipline}`.localeCompare(`${b.level}|${b.zone}|${b.discipline}`)),
    systems,
    routedSystems,
    openIssues: validateModel(model).length + orphanedMarkups(model, coverage).length,
    pinned_add_ons,
  };
}

export interface ElementQuery {
  /** Kernel kinds (`wall`) or add-on kinds (`architecture.sweep`); `elementKindRefusal` checks them first. */
  readonly kinds?: readonly string[];
  readonly level?: string;
  readonly zone?: string;
  readonly discipline?: Discipline;
  readonly ids?: readonly string[];
  readonly limit?: number;
}

/** One line of facts an agent needs to plan an edit, in feet and CFM. */
export interface ElementRow {
  readonly id: string;
  readonly kind: ElementKind;
  readonly area: string;
  readonly facts: Readonly<Record<string, string | number | boolean>>;
}

function profileText(p: { shape: "rect"; width: number; height: number } | { shape: "round"; diameter: number }): string {
  const inch = (mm: number) => Math.round(mm / 25.4);
  return p.shape === "rect" ? `${inch(p.width)}"x${inch(p.height)}"` : `${inch(p.diameter)}" round`;
}

function partFacts(el: Extract<BimElement, { kind: "part" }>, model: ModelState): Record<string, string | number | boolean> {
  const type = model.elements[el.typeId];
  const level = model.elements[el.levelId];
  const facts: Record<string, string | number | boolean> = {
    mark: el.mark,
    type_id: el.typeId,
    level: level?.kind === "level" ? level.name : el.levelId,
    x_ft: ft(el.position.x),
    y_ft: ft(el.position.y),
    height_above_level_ft: ft(el.offsetMm),
    rotation_deg: el.rotationDeg,
  };
  if (type?.kind !== "part_type") return facts;
  const def = type.definition;
  facts.category = def.category;
  facts.type = `${def.familyName}: ${def.typeName}`;
  for (const c of def.connectors) {
    const link = el.links?.[c.id];
    const served = linkServing(model.elements, el.id, c.id);
    const on = [...(link ? [`connected to ${link.elementId}`] : []), ...(served ? [`served by ${serviceLinkName(model.elements, served)} (${served.id})`] : [])];
    facts[`connector_${c.id}`] = `${c.label} (${c.domain}, ${c.systemKind.replace(/_/g, " ")}): ${on.length > 0 ? on.join("; ") : "free"}`;
  }
  const fed = linksFedFrom(model.elements, el.id);
  if (fed.length > 0) facts.feeds = fed.map((l) => serviceLinkName(model.elements, l)).join(", ");
  for (const p of def.instanceParams) {
    const v = paramValue(def, el.values, p.name);
    if (v !== undefined) facts[p.name] = typeof v === "number" && p.kind === "length" ? formatParam(p, v) : v;
  }
  for (const key of Object.keys(el.values).sort()) {
    if (!key.includes(".") || key in facts) continue;
    const v = el.values[key];
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      facts[key] = v;
    }
  }
  return facts;
}

/**
 * A run piece's own level: the one its heights are measured from and the one
 * connect-into matches a branch against. Its area files it under the floor it
 * physically sits in, so a branch hung under Level 2's floor reads
 * "Level 1|…" at "-1 ft"; without this an agent took that pipe for a Level 1
 * pipe under the Level 1 slab (MutinyBench RJ-03).
 */
function runLevelFacts(el: Extract<BimElement, { kind: "run_segment" | "run_fitting" }>, model: ModelState): { level: string; level_note?: string } {
  const own = model.elements[el.levelId];
  const name = own?.kind === "level" ? own.name : el.levelId;
  const filed = partitionOf(el).level;
  if (filed === name || filed === GLOBAL_LEVEL) return { level: name };
  return { level: name, level_note: `heights are from ${name}'s floor; its area says ${filed} because it sits below ${name}'s floor or above the next one, in ${filed}'s storey` };
}

function factsOf(el: BimElement, model: ModelState): Record<string, string | number | boolean> {
  switch (el.kind) {
    case "part":
      return partFacts(el, model);
    case "level":
      return { name: el.name, elevation_ft: ft(el.elevationMm) };
    case "part_type":
      return { category: el.definition.category, type: `${el.definition.familyName}: ${el.definition.typeName}` };
    case "equipment":
      return { mark: el.mark, type: el.typeName, x_ft: ft(el.position.x), y_ft: ft(el.position.y), total_cfm: headlineKindValue(el)?.value ?? 0 };
    case "duct_segment":
      return {
        size: profileText(el.profile),
        length_ft: ft(Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y)),
        flow_cfm: headlineKindValue(el)?.value ?? 0,
        system: el.systemClass,
      };
    case "tap":
      return { host: el.hostId, s_ft: ft(el.s), size: profileText(el.profile) };
    case "elbow":
      return { size: profileText(el.profile) };
    case "terminal":
      return { mark: el.mark, type: el.typeName, cfm: headlineKindValue(el)?.value ?? 0, anchored: el.anchored, x_ft: ft(el.position.x), y_ft: ft(el.position.y) };
    case "riser_segment":
      return { riser: el.riserId, size: profileText(el.profile), service: el.service };
    case "dimension":
      return { from: el.aId, to: el.bId, value_ft: ft(el.valueMm) };
    case "mep_system":
      return {
        name: el.name,
        system: systemRules(el.systemKind).label,
        carried_in: el.domain,
        ...(el.design?.insulation ? { default_insulation: insulationLabel(el.design.insulation) } : {}),
        ...(el.design?.sizing?.frictionInPer100Ft !== undefined ? { sizing_friction_in_per_100ft: el.design.sizing.frictionInPer100Ft } : {}),
        ...(el.design?.sizing?.maxVelocityFpm !== undefined ? { sizing_max_velocity_fpm: el.design.sizing.maxVelocityFpm } : {}),
        ...(el.design?.sizing?.maxAspectRatio !== undefined ? { sizing_max_aspect_ratio: el.design.sizing.maxAspectRatio } : {}),
      };
    case "run_segment": {
      const system = model.elements[el.systemId];
      const unit = system?.kind === "mep_system" ? systemRules(system.systemKind).flowUnit : "";
      return {
        what: runLabel(model.elements, el),
        size: sizeLabel(el.size),
        ...(el.insulation
          ? { insulation: insulationLabel(el.insulation), inside_size: sizeLabel(ductAirway(el.size, el.insulation)), outside_size: sizeLabel(ductOuterSize(el.size, el.insulation)) }
          : {}),
        system: el.systemId,
        ...runLevelFacts(el, model),
        from_ft: `${ft(el.start.x)}, ${ft(el.start.y)} at ${ft(el.start.z)} ft`,
        to_ft: `${ft(el.end.x)}, ${ft(el.end.y)} at ${ft(el.end.z)} ft`,
        length_ft: ft(Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y, el.end.z - el.start.z)),
        flow: unit ? `${el.flow} ${unit}` : el.flow,
        start: el.links.start ? `connected to ${el.links.start.elementId}` : openEnd(model, el.id, "start"),
        end: el.links.end ? `connected to ${el.links.end.elementId}` : openEnd(model, el.id, "end"),
        branches: el.branches.join(", "),
      };
    }
    case "run_fitting": {
      const system = model.elements[el.systemId];
      const resolved = resolveFitting(system?.kind === "mep_system" ? system : null, el);
      return {
        what: runLabel(model.elements, el),
        type: resolved ? `${resolved.family.name}${resolved.defaulted ? " (system default)" : ""}` : el.fittingType,
        ...(resolved ? { type_id: resolved.family.id } : {}),
        ...(resolved && Object.keys(resolved.params).length > 0 ? { type_params: Object.entries(resolved.params).map(([k, v]) => `${k} ${v}`).join(", ") } : {}),
        ...(el.coefficientOverride ? { engineer_c: `${el.coefficientOverride.c} (${el.coefficientOverride.role}, ${el.coefficientOverride.by})` } : {}),
        ...(el.insulation ? { insulation: insulationLabel(el.insulation) } : {}),
        system: el.systemId,
        ...runLevelFacts(el, model),
        x_ft: ft(el.position.x),
        y_ft: ft(el.position.y),
        height_ft: ft(el.position.z),
        ...(el.host ? { trunk: el.host.segmentId, s_ft: ft(el.host.s) } : {}),
        ports: el.ports.map((p) => `${p.id} ${sizeLabel(p.size)}: ${p.link ? `connected to ${p.link.elementId}` : "open"}`).join("; "),
      };
    }
    case "tag":
      return { text: el.text, target: el.targetId };
    case "viewport": {
      const sheet = model.elements[el.sheetId];
      const view = model.elements[el.viewId];
      return {
        sheet: sheet?.kind === "sheet" ? `${sheet.number} (${sheet.id})` : el.sheetId,
        view: view?.kind === "view" ? `${view.name} (${view.id})` : el.viewId,
        scale: scaleLabel(el.scale, unitSystemOf(model)),
        title: el.title ?? "with_line",
        ...(el.northArrow !== undefined ? { north_arrow: el.northArrow } : {}),
      };
    }
    case "load_point": {
      const ct = el.connectionType ? connectionTypeOf(model.elements, el.connectionType) : null;
      return {
        what: loadPointLabel(model.elements, el),
        on: runEndOf(el) ? `${runEndOf(el)?.elementId} ${runEndOf(el)?.port}` : anchorWords(loadAnchorOf(el), (id) => id),
        connection_type: el.connectionType || "none",
        loads: bagSummary(loadPointQuantities(model.elements, el)),
        ...(Object.keys(el.values).length > 0 ? { own_values: bagSummary(el.values) } : {}),
        ...(el.mark ? { mark: el.mark } : {}),
        ...(el.attachedPartId ? { fixture: el.attachedPartId } : {}),
        ...(el.schematic ? { schematic: true } : {}),
        ...(ct ? {} : el.connectionType ? { missing_type: true } : {}),
        ...(loadPointHostState(model.elements, el) !== "ok" ? { host: loadPointHostState(model.elements, el) } : {}),
      };
    }
    case "space": {
      const level = el.levelId ? model.elements[el.levelId] : undefined;
      const basis = spaceBasis(model.elements, el);
      const use = pinnedUse(el);
      return {
        number: el.number,
        name: el.name,
        ...(level?.kind === "level" ? { level: level.name } : el.levelId ? { level: el.levelId } : {}),
        ...(basis.areaM2 !== null ? { area_ft2: Math.round(basis.areaM2 * 10.7639104167) } : {}),
        ...(basis.occupants !== null
          ? { occupants: basis.occupants, occupants_from: basis.occupantsBasis === "typed" ? "typed" : "use default" }
          : {}),
        ...(use ? { use: use.name, use_id: use.useId } : {}),
      };
    }
    case "organization": {
      if (el.entry.type === "tag_style") {
        return {
          entry_type: "tag_style",
          name: el.entry.name,
          lines: el.entry.lines.join(" / "),
          box: el.entry.box,
          ...(el.entry.orientation ? { orientation: el.entry.orientation } : {}),
          ...(el.entry.units ? { units: el.entry.units } : {}),
          leader: el.entry.leader,
          ...(el.entry.appliesTo?.length ? { applies_to: el.entry.appliesTo.join(", ") } : {}),
          ...(el.entry.defaultFor.length ? { default_for: el.entry.defaultFor.join(", ") } : {}),
        };
      }
      if (el.entry.type === "text_style") {
        return {
          entry_type: "text_style",
          name: el.entry.name,
          text_size_mm: el.entry.textSizeMm,
          background: el.entry.background,
          ...(el.entry.defaultFor.length ? { default_for: el.entry.defaultFor.join(", ") } : {}),
        };
      }
      if (el.entry.type === "group") {
        return {
          entry_type: "group",
          name: el.entry.name,
          locked: el.entry.locked,
          order: el.entry.order,
          ...(el.entry.description ? { description: el.entry.description } : {}),
        };
      }
      if (el.entry.type === "phase") {
        return {
          entry_type: "phase",
          name: el.entry.name,
          order: el.entry.order,
        };
      }
      if (el.entry.type === "phase_filter") {
        return {
          entry_type: "phase_filter",
          name: el.entry.name,
          order: el.entry.order,
        };
      }
      return { entry_type: el.entry.type };
    }
    case "drawing_item": {
      // Owner coordinates are paper mm on sheets and model mm in views.
      // Keep the query compact; scripts can read full paragraphs by item id.
      const anchor = el.points[0];
      const sheet = el.shape === "markup" ? model.elements[el.ownerId] : undefined;
      const table = el.block?.table;
      const scopeId = table && "scope" in table ? blockTableScopeId(table) : null;
      const text = el.note ? noteText(el.note.paragraphs) : el.text ?? el.block?.template;
      const preview = text?.slice(0, 160).replace(/[\uD800-\uDBFF]$/, "");
      return {
        shape: el.shape,
        owner_id: el.ownerId,
        ...(sheet?.kind === "sheet" && !sheet.deleted ? { sheet_number: sheet.number, sheet_title: sheet.title } : {}),
        ...(el.shape === "markup" && el.markup ? { markup_tool: el.markup.tool, markup_status: el.markup.status } : {}),
        ...(anchor && { anchor_x_mm: anchor.x, anchor_y_mm: anchor.y }),
        ...(preview !== undefined && { text: preview, text_truncated: preview !== text }),
        ...(table && { table_kind: table.kind }),
        ...(table && "scope" in table && { table_scope: table.scope.kind }),
        ...(scopeId !== null && { table_scope_id: scopeId }),
        ...(el.fill && { fill_pattern: el.fill.pattern, masking: el.fill.masking === true }),
        ...(el.tag && { tagged_element_id: el.tag.elementId }),
      };
    }
    case "sheet":
      return {
        number: el.number,
        title: el.title,
        ...(el.groupId ? { group_id: el.groupId } : {}),
      };
    case "construction_stage": {
      const pubNote = publicNoteOf(el);
      const linksCount = linksOfRecord(el).length;
      const evCount = evidenceOfRecord(el).length;
      return {
        name: el.stage.name,
        order: el.stage.order,
        stage_kind: el.stage.kind ?? "task",
        ...(el.stage.phaseId ? { phase_id: el.stage.phaseId } : {}),
        ...(el.stage.plannedStart ? { planned_start: el.stage.plannedStart } : {}),
        ...(el.stage.plannedFinish ? { planned_finish: el.stage.plannedFinish } : {}),
        ...(el.stage.baselineStart ? { baseline_start: el.stage.baselineStart } : {}),
        ...(el.stage.baselineFinish ? { baseline_finish: el.stage.baselineFinish } : {}),
        ...(el.stage.percentComplete !== undefined ? { percent_complete: el.stage.percentComplete } : {}),
        ...(el.stage.dependencies?.length ? { dependencies: el.stage.dependencies.map((d) => `${d.predecessorId}:${d.type}${d.lagDays ? `${d.lagDays > 0 ? "+" : ""}${d.lagDays}d` : ""}`).join(", ") } : {}),
        ...(el.stage.segments?.length ? { split_segments: el.stage.segments.length } : {}),
        ...(pubNote ? { public_note: pubNote.slice(0, 180) } : {}),
        ...(linksCount > 0 ? { links_count: linksCount } : {}),
        ...(evCount > 0 ? { evidence_count: evCount } : {}),
      };
    }
    case "question": {
      const pubNote = publicNoteOf(el);
      const linksCount = linksOfRecord(el).length;
      const evCount = evidenceOfRecord(el).length;
      return {
        number: el.number,
        status: el.status,
        question_type: el.type,
        ask_of: el.askOf,
        blocks_issue: Boolean(el.blocksIssue),
        ...(el.closeBy ? { close_by: el.closeBy } : {}),
        text: el.text.slice(0, 180),
        ...(pubNote ? { public_note: pubNote.slice(0, 180) } : {}),
        ...(linksCount > 0 ? { links_count: linksCount } : {}),
        ...(evCount > 0 ? { evidence_count: evCount } : {}),
      };
    }
    case "determination": {
      const det = el.determination;
      const pubNote = publicNoteOf(el);
      const linksCount = linksOfRecord(el).length;
      const evCount = evidenceOfRecord(el).length;
      const val = recordValidityOf(model, el.id);
      return {
        key: det.key,
        ...(det.title ? { title: det.title } : {}),
        value: typeof det.value === "string" || typeof det.value === "number" || typeof det.value === "boolean" ? det.value : String(det.value),
        status: det.status,
        subject: det.subject.id ? `${det.subject.kind}:${det.subject.id}` : det.subject.kind,
        decided_by: det.decidedBy,
        ...(det.edition ? { edition: det.edition } : {}),
        ...(pubNote ? { public_note: pubNote.slice(0, 180) } : {}),
        ...(det.libraryTemplateRef ? { library_template: `${det.libraryTemplateRef.id}@v${det.libraryTemplateRef.revision}` } : {}),
        ...(linksCount > 0 ? { links_count: linksCount } : {}),
        ...(evCount > 0 ? { evidence_count: evCount } : {}),
        ...(val ? { validity: val.state } : {}),
      };
    }
    case "rule": {
      const rule = el.rule;
      const pubNote = publicNoteOf(el);
      const linksCount = linksOfRecord(el).length;
      const evCount = evidenceOfRecord(el).length;
      const anchorIds = (rule.appliesAt?.anchors ?? []).map((a) => (a.id ? `${a.kind}:${a.id}` : a.kind));
      return {
        rule_id: rule.ruleId,
        title: rule.title,
        discipline: rule.discipline,
        citation: `${rule.citation.instrument} ${rule.citation.edition} §${rule.citation.section}`,
        verification: rule.verification.status,
        ...(rule.sourceRef ? { source_provider: `${rule.sourceRef.provider}:${rule.sourceRef.ref}` } : {}),
        ...(anchorIds.length > 0 ? { anchors: anchorIds.slice(0, 6).join(", ") } : {}),
        summary: rule.summary.slice(0, 180),
        ...(pubNote ? { public_note: pubNote.slice(0, 180) } : {}),
        ...(linksCount > 0 ? { links_count: linksCount } : {}),
        ...(evCount > 0 ? { evidence_count: evCount } : {}),
      };
    }
    case "issued_artifact": {
      const art = el.artifact;
      const pubNote = publicNoteOf(el);
      const linksCount = linksOfRecord(el).length;
      const evCount = evidenceOfRecord(el).length;
      const val = recordValidityOf(model, el.id);
      return {
        issue_number: art.issueNumber,
        artifact_type: art.artifactType,
        title: art.title,
        lineage_id: art.lineageId,
        revision: art.revision,
        sealed_by: art.sealedBy,
        ...(art.licenceRef ? { licence_ref: art.licenceRef } : {}),
        sealed_at: art.sealedAt,
        ...(art.discipline ? { discipline: art.discipline } : {}),
        content_digest: `${art.contentDigest.slice(0, 20)}…`,
        ...(pubNote ? { public_note: pubNote.slice(0, 180) } : {}),
        ...(linksCount > 0 ? { links_count: linksCount } : {}),
        ...(evCount > 0 ? { evidence_count: evCount } : {}),
        ...(val ? { validity: val.state } : {}),
      };
    }
    case "service_link":
      return { ...serviceLinkFacts(model, el), member_ids: el.members.map((m) => m.elementId).join(", ") };
    case "service_catalog":
      return el.entry.type === "connection_type"
        ? { what: `connection type ${el.entry.designator}`, trade: connectionTypeTrade(el.entry), description: el.entry.description, loads: bagSummary(el.entry.quantities ?? {}), ...(typeof el.entry.loadVa === "number" && el.entry.loadVa > 0 ? { electrical: connectionTypeSummary(el.entry) } : {}), ...multiTradeSections(el.entry) }
        : { what: el.entry.type.replace(/_/g, " "), name: catalogEntryName(el.entry) };
    default: {
      // Submittal and divergence records sit outside the core BimElement union.
      const rec = el as unknown as Record<string, unknown>;
      if (rec.kind === "submittal" && typeof rec.submittal === "object" && rec.submittal !== null) {
        const sub = rec.submittal as {
          readonly title?: string;
          readonly revision?: string;
          readonly items?: readonly { readonly review?: { readonly state?: string } }[];
          readonly review?: { readonly state?: string };
        };
        const itemReviewState = sub.items?.find((i) => i.review?.state && i.review.state !== "pending")?.review?.state;
        const effectiveState = sub.review?.state && sub.review.state !== "pending" ? sub.review.state : (itemReviewState ?? sub.review?.state);
        const pubNote = publicNoteOf(el);
        const linksCount = linksOfRecord(el).length;
        const evCount = evidenceOfRecord(el).length;
        return {
          ...(sub.title ? { title: sub.title } : {}),
          ...(sub.revision ? { revision: sub.revision } : {}),
          item_count: sub.items?.length ?? 0,
          ...(effectiveState ? { review_state: effectiveState } : {}),
          ...(pubNote ? { public_note: pubNote.slice(0, 180) } : {}),
          ...(linksCount > 0 ? { links_count: linksCount } : {}),
          ...(evCount > 0 ? { evidence_count: evCount } : {}),
        };
      }
      if (rec.kind === "divergence" && typeof rec.divergence === "object" && rec.divergence !== null) {
        const div = rec.divergence as { readonly approvedProduct?: { readonly label?: string; readonly submittalId?: string }; readonly notes?: string; readonly responsibleParty?: { readonly label?: string } };
        const pubNote = publicNoteOf(el);
        const linksCount = linksOfRecord(el).length;
        const evCount = evidenceOfRecord(el).length;
        return {
          ...(div.approvedProduct?.label ? { approved_product: div.approvedProduct.label } : {}),
          ...(div.approvedProduct?.submittalId ? { submittal_id: div.approvedProduct.submittalId } : {}),
          ...(div.responsibleParty?.label ? { responsible_party: div.responsibleParty.label } : {}),
          ...(div.notes ? { notes: div.notes.slice(0, 180) } : {}),
          ...(pubNote ? { public_note: pubNote.slice(0, 180) } : {}),
          ...(linksCount > 0 ? { links_count: linksCount } : {}),
          ...(evCount > 0 ? { evidence_count: evCount } : {}),
        };
      }
      return addOnRecordFacts(el, model);
    }
  }
}

/** Base fields a row says another way (mark, level, what), or that only a schedule wants (a count, a group, the room it sits in). */
const ROW_SKIPPED_FIELDS: ReadonlySet<string> = new Set(["mark", "level", "family", "count", "group_id", "room"]);
/** The most characters a text fact copies from a stored or read value. */
const ROW_TEXT_MAX = 120;
const FT2_PER_M2 = 10.7639104167;

const samePoint = (a: Vec2 | undefined, b: Vec2 | undefined): boolean => a !== undefined && b !== undefined && a.x === b.x && a.y === b.y;
const snakeCase = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
const clipText = (text: string): string => (text.length > ROW_TEXT_MAX ? `${text.slice(0, ROW_TEXT_MAX - 1)}…` : text);

/** One class field's value as a row fact (lengths in feet, areas in square feet), under its own name; null when it reads nothing. */
function fieldFact(field: FieldDef, value: FieldValue): readonly [string, string | number | boolean] | null {
  if (value === null || value === undefined) return null;
  const name = field.path.split(".").pop() ?? field.path;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    if (field.kind === "length" && field.unit === "mm") return [`${name.replace(/_mm$/, "")}_ft`, ft(value)];
    if (field.kind === "area" && field.unit === "m2") return [`${name.replace(/_m2$/, "")}_ft2`, Math.round(value * FT2_PER_M2 * 10) / 10];
    const n = Math.round(value * 1000) / 1000;
    return [name, field.unit && field.valueType === "quantity" ? `${n} ${field.unit}` : n];
  }
  if (typeof value === "boolean") return [name, value];
  if (typeof value === "string") return value.trim() === "" ? null : [name, clipText(value)];
  return value.length === 0 ? null : [name, clipText(value.join(", "))];
}

/**
 * A record of an add-on's kind as a row: what it is (its kind row's label),
 * its class, mark, level and material, how many corners its plan path or
 * outline turns (and whether it closes on itself), how many each other point
 * list it keeps has (a sweep's section), and the values its class's fields
 * read: the same fields a schedule's columns read (a sweep's length, a
 * railing's height and posts). Stored text is never copied whole. Empty for
 * a kind no add-on here registers: the record is still listed, as stored.
 */
function addOnRecordFacts(el: BimElement, model: ModelState): Record<string, string | number | boolean> {
  const row = elementKindTable().row(el.kind);
  if (!row) return {};
  const facts: Record<string, string | number | boolean> = { what: row.label };
  const classId = elementClass(model.elements, el);
  if (classId) facts.class = classId;
  const values = storedField(el, "values");
  const own = typeof values === "object" && values !== null && !Array.isArray(values) ? (values as Readonly<Record<string, unknown>>) : {};
  const mark = storedField(el, "mark") ?? own.mark;
  if (typeof mark === "string" && mark.trim() !== "") facts.mark = clipText(mark);
  const levelId = storedField(el, "levelId");
  if (typeof levelId === "string") {
    const level = model.elements[levelId];
    facts.level = level?.kind === "level" ? level.name : levelId;
  }
  const material = own[MATERIAL_ID_KEY];
  if (typeof material === "string" && material !== "") facts.material = clipText(material);
  const plan = row.shape?.points?.(el) ?? [];
  if (plan.length > 1) {
    const closed = plan.length > 2 && samePoint(plan[0], plan[plan.length - 1]);
    facts.corners = closed ? plan.length - 1 : plan.length;
    if (closed) facts.closed = true;
  }
  for (const f of row.shape?.fields ?? []) {
    if (f.form !== "points" || f.name === "points") continue;
    const list = storedField(el, f.name);
    if (Array.isArray(list) && list.length > 0 && list !== plan) facts[`${snakeCase(f.name)}_corners`] = list.length;
  }
  if (classId) {
    const ctx = { elements: model.elements, unitSystem: unitSystemOf(model) };
    for (const field of fieldProviderRegistry().fieldsFor(classId)) {
      if (!field.read || ROW_SKIPPED_FIELDS.has(field.path)) continue;
      const fact = fieldFact(field, field.read(el, ctx));
      // A parameter that repeats a field already read under its plain name (`architecture.railing_style`) says nothing new.
      if (fact && !(fact[0] in facts)) facts[fact[0]] = fact[1];
    }
  }
  return facts;
}

/** Record kinds the reads list beside the element kinds (stored outside the element union). */
const RECORD_KINDS = ["submittal", "divergence"] as const;

const kindTail = (kind: string): string => kind.slice(kind.lastIndexOf(".") + 1);

/** Kinds close to `wanted`: a small edit away, the same name in another namespace (`sweep` → `architecture.sweep`), or a name it begins (`duct` → `duct_segment`), nearest first. */
function closeKinds(wanted: string, known: readonly string[]): string[] {
  const w = wanted.toLowerCase();
  const reach = Math.max(1, Math.min(3, Math.floor(w.length / 4)));
  const tail = kindTail(w);
  return known
    .map((k) => {
      const lower = k.toLowerCase();
      const whole = editDistance(w, lower, { adjacentSwaps: true });
      const named = tail.length >= 4 ? editDistance(tail, kindTail(lower), { adjacentSwaps: true }) : Infinity;
      const begins = tail.length >= 3 && kindTail(lower).startsWith(tail);
      return { k, d: whole <= reach ? whole : named <= 1 ? named + 0.5 : begins ? 2.5 : Infinity };
    })
    .filter((c) => c.d !== Infinity)
    .sort((a, b) => a.d - b.d || a.k.localeCompare(b.k))
    .slice(0, 5)
    .map((c) => c.k);
}

/**
 * Null when every kind in `kinds` is one the query can read: a kernel kind,
 * a kind an add-on registers (in the host's set or the model's own), a record
 * kind, or a kind the model stores (an add-on not loaded here). Otherwise the
 * refusal in words, naming the close kinds for each one it can't find.
 */
export function elementKindRefusal(model: ModelState, kinds: readonly string[]): string | null {
  const modelSet = modelStatePackSet(model) ?? modelPackSet(model.modelId);
  const known = new Set<string>([...ELEMENT_KINDS, ...RECORD_KINDS, ...elementKindsInForce(), ...(modelSet ? elementKindsInForce(modelSet) : [])]);
  if (kinds.every((k) => known.has(k))) return null;
  for (const el of elementValues(model.elements)) known.add(el.kind);
  const missing = [...new Set(kinds.filter((k) => !known.has(k)))];
  if (missing.length === 0) return null;
  const pool = [...known];
  const words = missing.map((k) => {
    const near = closeKinds(k, pool);
    return `No element kind ${k}.${near.length > 0 ? ` Close: ${near.join(", ")}.` : ""}`;
  });
  return `${words.join(" ")} bim_model_summary counts the model's kinds (countsByKind).`;
}

/**
 * A served-from link (what feeds what: a source, the positions it takes there,
 * the members it serves) as an agent reads it, members by count. The add-on
 * that owns the link can say more in its own words (bim-mcp merges that in).
 */
export function serviceLinkFacts(model: Pick<ModelState, "elements">, link: ServiceLink): { readonly name: string; readonly trade: string; readonly role: string; readonly source: string; readonly positions?: string; readonly members: number; readonly description?: string } {
  const source = model.elements[link.source.elementId];
  return {
    name: serviceLinkName(model.elements, link),
    trade: linkAdapterId(link),
    role: link.role,
    source: source?.kind === "part" && source.mark ? `${source.mark} (${source.id})` : link.source.elementId,
    ...(link.source.positions.length > 0 ? { positions: [...link.source.positions].sort((a, b) => a - b).join(", ") } : {}),
    members: link.members.length,
    ...(link.description ? { description: link.description } : {}),
  };
}

/** A connection type that serves several trades (the fryer), read per trade: "Electrical: 120 V, 1 pole, 1,800 VA; Gas: 80 MBH; Drainage: 1 DFU". */
function multiTradeSections(entry: Parameters<typeof connectionTypeSections>[0]): { by_trade?: string } {
  const sections = connectionTypeSections(entry);
  if (sections.length < 2) return {};
  return { by_trade: sections.map((s) => `${s.label}: ${s.summary}`).join("; ") };
}

/** "open", or "open, load point K01-2 (Hand sink)" when a load point sits on that end. */
function openEnd(model: ModelState, segmentId: string, end: "start" | "end"): string {
  const lp = loadPointAt(model.elements, segmentId, end);
  return lp ? `open, ${loadPointLabel(model.elements, lp).replace(/^Load point/, "load point")} (${lp.id})` : "open";
}

export function queryElements(model: ModelState, query: ElementQuery): { readonly revision: number; readonly total: number; readonly rows: readonly ElementRow[] } {
  const kinds = query.kinds ? new Set<string>(query.kinds) : null;
  const candidates = query.ids ? elementsById(model.elements, new Set(query.ids)) : elementValues(model.elements);
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 500);
  const matches: ElementRow[] = [];
  let total = 0;
  for (const el of candidates) {
    if (!isLiveElement(el)) continue;
    if (kinds && !kinds.has(el.kind)) continue;
    const p = readPartition(el);
    if (query.level && p.level !== query.level) continue;
    if (query.zone && p.zone !== query.zone) continue;
    if (query.discipline && p.discipline !== query.discipline) continue;
    total += 1;
    if (matches.length < limit) matches.push({ id: el.id, kind: el.kind, area: partitionKey(p), facts: factsOf(el, model) });
  }
  return { revision: model.revision, total, rows: matches };
}

export interface NetworkOpenConnector {
  readonly port: string;
  readonly label: string;
  readonly domain: string;
  readonly systemKind: string | null;
  readonly disposition: OpenEndDisposition | null;
}

export interface NetworkInspection {
  readonly revision: number;
  readonly element: ElementRow;
  readonly connectedTo: readonly ElementRow[];
  /** From this element up to its equipment, nearest first (empty if it is not on a network). */
  readonly pathToEquipment: readonly ElementRow[];
  /** Open (unconnected) connectors on a placed part, including intentionally open dispositions; omitted for non-part elements. */
  readonly openConnectors?: readonly NetworkOpenConnector[];
}

export function inspectNetwork(model: ModelState, elementId: string): NetworkInspection | null {
  const el = model.elements[elementId];
  if (!isLiveElement(el)) return null;
  const neighbors = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    const list = neighbors.get(a) ?? [];
    list.push(b);
    neighbors.set(a, list);
  };
  for (const c of model.connections) {
    link(c.a.elementId, c.b.elementId);
    link(c.b.elementId, c.a.elementId);
  }
  // Taps are hosted, not connected: treat the host as a neighbour too. Routed runs keep their links on the elements.
  for (const other of elementValues(model.elements)) {
    if (other.kind === "tap") {
      link(other.id, other.hostId);
      link(other.hostId, other.id);
    }
    if (other.kind === "run_segment") {
      for (const l of [other.links.start, other.links.end]) if (l) link(other.id, l.elementId);
      for (const b of other.branches) link(other.id, b);
    }
    if (other.kind === "run_fitting") {
      for (const p of other.ports) if (p.link) link(other.id, p.link.elementId);
      if (other.host) link(other.id, other.host.segmentId);
    }
    if (other.kind === "part") for (const l of Object.values(other.links ?? {})) link(other.id, l.elementId);
  }
  const row = (id: string): ElementRow | null => {
    const found = model.elements[id];
    return found ? { id: found.id, kind: found.kind, area: partitionKey(readPartition(found)), facts: factsOf(found, model) } : null;
  };
  const connectedTo = [...new Set(neighbors.get(elementId) ?? [])].map(row).filter((r): r is ElementRow => r !== null);

  // Shortest path to the nearest equipment.
  const prev = new Map<string, string | null>([[elementId, null]]);
  const queue = [elementId];
  const isEquipment = (id: string): boolean => {
    const x = model.elements[id];
    if (x?.kind === "equipment") return true;
    if (x?.kind !== "part") return false;
    const t = model.elements[x.typeId];
    return t?.kind === "part_type" && (t.definition.category === "mechanical_equipment" || t.definition.category === "electrical_equipment");
  };
  let found: string | null = isEquipment(elementId) ? elementId : null;
  while (queue.length > 0 && !found) {
    const id = queue.shift() as string;
    for (const next of neighbors.get(id) ?? []) {
      if (prev.has(next)) continue;
      prev.set(next, id);
      if (isEquipment(next)) {
        found = next;
        break;
      }
      queue.push(next);
    }
  }
  const path: ElementRow[] = [];
  for (let id: string | null | undefined = found; id; id = prev.get(id)) {
    const r = row(id);
    if (r) path.unshift(r);
  }
  const self = row(elementId) as ElementRow;
  const openConnectors: readonly NetworkOpenConnector[] | undefined =
    el.kind === "part"
      ? partOpenConnectors(model.elements, el, { includeIntentional: true }).map((c) => ({
          port: c.port,
          label: c.label,
          domain: c.domain,
          systemKind: c.systemKind,
          disposition: c.disposition,
        }))
      : undefined;
  return {
    revision: model.revision,
    element: self,
    connectedTo,
    pathToEquipment: found ? path : [],
    ...(openConnectors !== undefined ? { openConnectors } : {}),
  };
}

export function validationIssues(model: ModelState, limit = 50, coverage: "whole-model" | "visible-slice" = "whole-model"): {
  readonly revision: number;
  readonly scope: "model_invariants";
  readonly note: string;
  readonly total: number;
  readonly issues: readonly { readonly code: string; readonly message: string; readonly elementIds: readonly string[] }[];
} {
  const invariantIssues = [...validateModel(model), ...orphanedMarkups(model, coverage)];
  const routingZoneReport = evaluateRoutingZones(model);
  const issues: readonly { readonly code: string; readonly message: string; readonly elementIds: readonly string[] }[] =
    routingZoneReport.violations.length === 0
      ? invariantIssues
      : [
          ...invariantIssues,
          ...routingZoneReport.violations.map((v) => ({
            code: v.code,
            message: v.message,
            elementIds: [...v.elementIds],
          })),
        ];
  return {
    revision: model.revision,
    scope: "model_invariants",
    note: (coverage === "visible-slice" ? "Markup owners not checked on a partial model. " : "") + 'Covers broken links, invalid geometry/values, and active routing-zone policy rules; unconnected part connectors and open run ends are checked via checks.openEnds(ctx) or checks.clashes(ctx, { ruleset: "issue" }).',
    total: issues.length,
    issues: issues.slice(0, Math.max(1, Math.min(limit, 500))),
  };
}

export function airDeviceSchedule(model: ModelState): { readonly revision: number; readonly rows: readonly ScheduleRow[] } {
  return { revision: model.revision, rows: evaluateEquipmentSchedule(model) };
}

export interface PartTypeListing {
  readonly id: string;
  readonly category: PartCategory;
  readonly categoryLabel: string;
  readonly family: string;
  readonly type: string;
  /** Already in this model (placing it needs only the id); otherwise send its definition with place_part. */
  readonly inModel: boolean;
  readonly source: PartTypeDefinition["source"]["kind"];
  readonly typeValues: Readonly<Record<string, string | number | boolean>>;
  readonly instanceParameters: readonly { readonly name: string; readonly label: string; readonly kind: ParamDef["kind"]; readonly unit?: string; readonly choices?: readonly string[]; readonly default?: string | number | boolean }[];
  readonly connectors: readonly string[];
}

function listing(id: string, def: PartTypeDefinition, inModel: boolean): PartTypeListing {
  return {
    id,
    category: def.category,
    categoryLabel: PART_CATEGORY_LABELS[def.category],
    family: def.familyName,
    type: def.typeName,
    inModel,
    source: def.source.kind,
    typeValues: Object.fromEntries(def.typeParams.flatMap((p) => {
      const v = def.typeValues[p.name] ?? p.default;
      return v === undefined ? [] : [[p.name, typeof v === "number" ? formatParam(p, v) : v]];
    })),
    instanceParameters: def.instanceParams.map((p) => ({
      name: p.name,
      label: p.label,
      kind: p.kind,
      ...(p.unit && p.unit !== "none" ? { unit: p.unit } : {}),
      ...(p.choices ? { choices: p.choices } : {}),
      ...(p.default !== undefined ? { default: p.default } : {}),
    })),
    connectors: def.connectors.map((c) => `${c.id}: ${c.label} (${c.domain}, ${c.systemKind.replace(/_/g, " ")}${c.intake ? `, with a ${c.intake}` : ""})`),
  };
}

/** Part types an agent can place: the model's own, then the starter library's not yet in the model. */
export function listPartTypes(model: ModelState, query: { readonly category?: PartCategory; readonly search?: string; readonly limit?: number } = {}): { readonly revision: number; readonly total: number; readonly types: readonly PartTypeListing[] } {
  const inModel: PartTypeListing[] = [];
  const seen = new Set<string>();
  for (const el of elementValues(model.elements)) {
    if (el.kind !== "part_type") continue;
    seen.add(el.id);
    inModel.push(listing(el.id, el.definition, true));
  }
  const library = builtinPartTypes().filter((t) => !seen.has(t.id)).map((t) => listing(t.id, t.definition, false));
  const needle = query.search?.trim().toLowerCase() ?? "";
  const all = [...inModel, ...library].filter(
    (t) => (!query.category || t.category === query.category) && (needle === "" || `${t.family} ${t.type} ${t.categoryLabel}`.toLowerCase().includes(needle)),
  );
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  return { revision: model.revision, total: all.length, types: all.slice(0, limit) };
}

/** Levels in the model, lowest first. */
interface MountingPlaneRead {
  readonly id: string;
  readonly name: string;
  readonly height_above_level_ft: number;
  readonly corner1_ft: { readonly x: number; readonly y: number };
  readonly corner2_ft: { readonly x: number; readonly y: number };
}

export function listLevels(model: ModelState): {
  readonly revision: number;
  readonly levels: readonly { readonly id: string; readonly name: string; readonly elevation_ft: number; readonly mounting_planes?: readonly MountingPlaneRead[] }[];
} {
  const all = elementValues(model.elements);
  const planes = all.filter((el): el is Extract<BimElement, { kind: "mounting_plane" }> => el.kind === "mounting_plane");
  const levels = all
    .filter((el): el is Extract<BimElement, { kind: "level" }> => el.kind === "level")
    .sort((a, b) => a.elevationMm - b.elevationMm)
    .map((l) => {
      const own: MountingPlaneRead[] = planes
        .filter((p) => p.levelId === l.id)
        .map((p) => ({ id: p.id, name: p.name, height_above_level_ft: ft(p.heightMm), corner1_ft: { x: ft(p.min.x), y: ft(p.min.y) }, corner2_ft: { x: ft(p.max.x), y: ft(p.max.y) } }));
      return { id: l.id, name: l.name, elevation_ft: ft(l.elevationMm), ...(own.length > 0 ? { mounting_planes: own } : {}) };
    });
  return { revision: model.revision, levels };
}
