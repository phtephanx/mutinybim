import { createHash } from "node:crypto";
import {
  buildSheetSceneFor, canonicalJson, elementsOfKind, modelSetupOf, resolveModelSetup, scheduleV2Paper, sheetViewportOverhangs,
  sheetViewports, takeoffWithContributors, type ModelState,
} from "@permitzip/bim-kernel";
import { installedFirstPartyPacks, withPackSet } from "@permitzip/bim-kernel/packs";
import { modelPrintOptions, renderSheetPdf } from "@permitzip/bim-sheets";
import { artifactZip, staticWorkbook } from "./workbook";

export class QuantityPackageError extends Error {}

const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const asJson = (data: unknown) => new TextEncoder().encode(canonicalJson(data) + "\n");

/**
 * An estimating handoff, not issuance. The normal sheet and schedule paths
 * read one saved model. The printed rows define workbook scope; the native
 * takeoff engine supplies exact values before display rounding.
 */
interface QuantityPackageSelection {
  readonly sheet: string;
  readonly viewId: string;
}

interface QuantityPackageSnapshot {
  readonly revision: number;
  readonly snapshotSha256?: string;
}

type QuantityPackageOptions = QuantityPackageSelection & QuantityPackageSnapshot;
const MAX_QUANTITY_PACKAGE_SHEETS = 12;

/** Explicit, local file selection. Never infer a schedule from a similarly named sheet. */
export function readQuantityPackageSelection(bytes: Uint8Array): readonly QuantityPackageSelection[] {
  const message = 'Use a JSON array with 1 to 12 explicit {"sheet":"number or id","schedule":"view id"} records.';
  if (!bytes.length || bytes.length > 65536) throw new QuantityPackageError(message);
  let source: string;
  let value: unknown;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    value = JSON.parse(source);
  }
  catch { throw new QuantityPackageError(message); }
  if (!Array.isArray(value) || !value.length || value.length > MAX_QUANTITY_PACKAGE_SHEETS) throw new QuantityPackageError(message);
  const text = (input: unknown): input is string => typeof input === "string" && Boolean(input.trim()) && input.length <= 200;
  const pairs = value.map((item: unknown) => {
    if (!item || typeof item !== "object" || Object.keys(item).length !== 2 ||
        !("sheet" in item) || !text(item.sheet) || !("schedule" in item) || !text(item.schedule)) throw new QuantityPackageError(message);
    return { sheet: item.sheet, viewId: item.schedule };
  });
  // JSON.parse keeps only the last occurrence. Each validated pair has two string fields,
  // so any extra member separator outside a string means a field was overwritten.
  let quoted = false;
  let members = 0;
  for (let i = 0; i < source.length; i++) {
    if (quoted && source[i] === "\\") i++;
    else if (source[i] === '"') quoted = !quoted;
    else if (!quoted && source[i] === ":") members++;
  }
  if (members !== pairs.length * 2) throw new QuantityPackageError("Name sheet and schedule exactly once per selection.");
  return pairs;
}

function quantityPackageIdentity(model: ModelState, options: QuantityPackageSnapshot) {
  if (model.revision !== options.revision) {
    throw new QuantityPackageError(`The saved model is revision ${model.revision}, not requested revision ${options.revision}.`);
  }
  const snapshotSha256 = digest(canonicalJson(model));
  if (options.snapshotSha256 !== undefined && snapshotSha256 !== options.snapshotSha256) {
    throw new QuantityPackageError("The saved model contents do not match the requested snapshot hash.");
  }
  return { modelId: model.modelId, revision: model.revision, snapshotSha256 };
}

function prepareQuantityPackage(model: ModelState, options: QuantityPackageSelection, identity: ReturnType<typeof quantityPackageIdentity>,
  native?: ReturnType<typeof takeoffWithContributors>) {
  const sheets = elementsOfKind(model.elements, "sheet").filter((sheet) => !sheet.deleted);
  const match = sheets.find((sheet) => sheet.id === options.sheet);
  const numbered = match ? [match] : sheets.filter((sheet) => sheet.number === options.sheet);
  const sheet = numbered[0];
  if (!sheet || numbered.length !== 1) throw new QuantityPackageError("Name exactly one saved sheet by id or unique number.");
  const placed = sheetViewports(model, sheet).filter(({ view }) => view.id === options.viewId);
  const selected = placed[0];
  if (!selected || placed.length !== 1 || selected.view.viewType !== "schedule") {
    throw new QuantityPackageError("Name a schedule view placed exactly once on the selected sheet.");
  }
  const { view, viewport } = selected;
  const def = view.props?.scheduleV2;
  if (view.props?.schedule || view.props?.formSchedule || def?.presentation.kind !== "list" ||
      def.source.kind !== "classes" || def.source.scope?.links ||
      !def.columns.some((column) => column.kind === "field" && column.path.startsWith("qto.") && column.total)) {
    throw new QuantityPackageError("The selected view must be a native class list takeoff with a totalled quantity column and no linked models.");
  }
  const paper = scheduleV2Paper(model, def);
  if (paper.kind !== "list") throw new QuantityPackageError("The selected schedule is not a printable list.");
  const table = paper.table.evaluated;
  const members = new Set(table.elementIds.flatMap((ids, i) => (table.rowStyles?.[i] ?? "item") === "item" ? ids : []));
  const printedKeys = new Set(table.columnKeys?.filter((key): key is string => key !== null && key.startsWith("qto.")));
  if (members.size === 0) throw new QuantityPackageError("No measured rows are printable in that schedule.");
  if (sheetViewportOverhangs(model, sheet.id).some((item) => item.viewportId === viewport.id)) {
    throw new QuantityPackageError("The takeoff schedule runs off the drawing area. Fit it on the sheet before exporting.");
  }
  const counted = new Set<string>();
  const excluded = new Set<string>();
  const omittedMeasures = new Set<string>();
  const lines = (native ?? takeoffWithContributors(model.elements)).flatMap((line) => {
    const contributors = line.contributors.filter(({ elementId }) => {
      if (members.has(elementId)) return true;
      excluded.add(elementId);
      return false;
    });
    if (contributors.length === 0) return [];
    if (!printedKeys.has(line.measure.key)) {
      omittedMeasures.add(line.measure.key);
      return [];
    }
    contributors.forEach(({ elementId }) => counted.add(elementId));
    const value = contributors.reduce((sum, item) => sum + item.value, 0);
    return [{
      label: line.group.label, group: line.group.key, size: line.sizeGroup ?? "", stageId: line.stageId ?? "", typeId: line.typeId ?? "",
      measure: line.measure.key, kind: line.measure.kind, unit: line.measure.unit, basis: line.measure.from, value, contributors,
    }];
  });
  if (counted.size === 0) throw new QuantityPackageError("The selected schedule rows are not backed by native takeoff measurements.");
  const scope = {
    sheetId: sheet.id, sheetNumber: sheet.number, viewId: view.id, viewportId: viewport.id,
    measuredElementIds: [...counted].sort(), scheduledButUnmeasuredIds: [...members].filter((id) => !counted.has(id)).sort(),
    measuredElementsOutsideSchedule: excluded.size,
    measuresNotPrinted: [...omittedMeasures].sort(),
    referenceMeasurementsExcluded: elementsOfKind(model.elements, "drawing_underlay")
      .reduce((n, item) => n + (item.referenceMeasurements?.length ?? 0), 0),
    excludes: ["Non-model reference measurements", "Procurement-only entries and pricing", "Native measurements outside the selected schedule"],
    drawingScope: "Whole selected sheet, including any other placed views. Workbook scope is not a drawing visibility filter.",
  };
  const scene = buildSheetSceneFor(model, sheet.id, { projectName: model.modelId, projectNumber: "", firmName: "" });
  // A picture kept in the model prints from its own bytes; any other needs its host.
  if (scene.images?.some((im) => !im.uri?.startsWith("data:"))) throw new QuantityPackageError("The sheet needs host-supplied image bytes. Print on that host instead of exporting an incomplete drawing.");
  return { identity, scope, lines, table, scene, sheet, view, print: modelPrintOptions(model) };
}

function quantityPackagePacks(model: ModelState) {
  const resolved = resolveModelSetup(modelSetupOf(model), installedFirstPartyPacks());
  if (resolved.missing.length || resolved.firmProblems.length) {
    throw new QuantityPackageError("The saved model needs add-ons or setup this CLI cannot load. Export from a host that can open the same setup.");
  }
  return resolved.set;
}

async function renderQuantityPair({ identity, scope, lines, table, scene, sheet, print }: ReturnType<typeof prepareQuantityPackage>) {
  const { bytes: pdf } = await renderSheetPdf(scene, {
    title: `${sheet.number} ${sheet.title}`, modelRevision: identity.revision, snapshotSha256: identity.snapshotSha256, renderer: "mutiny quantity package",
  }, undefined, null, print);
  const workbook = staticWorkbook([
    { name: "Snapshot", cells: [
      ["Model", identity.modelId], ["Revision", identity.revision], ["Snapshot SHA-256", identity.snapshotSha256],
      ["Sheet", scope.sheetNumber], ["Schedule view", scope.viewId], ["Measured elements", scope.measuredElementIds.length],
      ["Measured elements outside schedule", scope.measuredElementsOutsideSchedule],
      ["Reference measurements excluded", scope.referenceMeasurementsExcluded],
      ["Drawing scope", scope.drawingScope], ...scope.excludes.map((note) => ["Excluded", note]),
    ] },
    { name: "As printed", cells: [table.headings, ...table.rows] },
    { name: "Native quantities", cells: [
      ["Line", "Group", "Group key", "Size", "Stage", "Type", "Measure", "Kind", "Unit", "Value", "Measured from"],
      ...lines.map((line, i) => [i + 1, line.label, line.group, line.size, line.stageId, line.typeId, line.measure, line.kind, line.unit, line.value, line.basis]),
    ] },
    { name: "Contributors", cells: [
      ["Line", "Model element ID", "Unit", "Value"],
      ...lines.flatMap((line, i) => line.contributors.map(({ elementId, value }) => [i + 1, elementId, line.unit, value])),
    ] },
  ]);
  const report = asJson({
    schema: "mutiny.quantity-package-report/1", identity, scope, lines,
    printedSchedule: { heading: table.title, cells: [table.headings, ...table.rows] },
  });
  return { "quantities.xlsx": workbook, "drawing.pdf": pdf, "report.json": report };
}

function artifactHashes(outputs: Readonly<Record<string, Uint8Array>>) {
  return Object.entries(outputs).map(([name, bytes]) => ({ name, length: bytes.byteLength, sha256: digest(bytes) }));
}

export async function makeQuantityPackage(model: ModelState, options: QuantityPackageOptions) {
  const packs = quantityPackagePacks(model);
  const identity = quantityPackageIdentity(model, options);
  const prepared = withPackSet(packs, () => prepareQuantityPackage(model, options, identity));
  const outputs = await renderQuantityPair(prepared);
  const receipt = {
    schema: "mutiny.quantity-package-receipt/1", identity,
    scope: { sheet: prepared.sheet.number, view: prepared.view.id, measuredElements: prepared.scope.measuredElementIds.length },
    outputs: artifactHashes(outputs),
  };
  return { bytes: artifactZip({ ...outputs, "receipt.json": asJson(receipt) }), receipt };
}

/** All selected pairs use one exact saved snapshot, and a bad pair prevents the whole archive. */
export async function makeQuantityPackageSet(model: ModelState, options: QuantityPackageSnapshot & { readonly selections: readonly QuantityPackageSelection[] }) {
  if (!options.selections.length || options.selections.length > MAX_QUANTITY_PACKAGE_SHEETS)
    throw new QuantityPackageError("Select between one and twelve exact sheet/schedule pairs.");
  const identity = quantityPackageIdentity(model, options);
  const packs = quantityPackagePacks(model);
  const prepared = withPackSet(packs, () => {
    const native = takeoffWithContributors(model.elements);
    return options.selections.map((selection, i) => {
      try { return prepareQuantityPackage(model, selection, identity, native); }
      catch (error) {
        if (!(error instanceof QuantityPackageError)) throw error;
        throw new QuantityPackageError(`Selection ${i + 1} (${selection.sheet}): ${error.message}`);
      }
    });
  });
  if (new Set(prepared.map(({ sheet }) => sheet.id)).size !== prepared.length)
    throw new QuantityPackageError("Select each saved sheet only once, even when the same sheet is named by number and by ID.");
  const outputs: Record<string, Uint8Array> = {};
  const scope = [];
  for (const [i, pair] of prepared.entries()) {
    const folder = `sheets/${String(i + 1).padStart(2, "0")}`;
    const rendered = await renderQuantityPair(pair);
    for (const [name, bytes] of Object.entries(rendered)) outputs[`${folder}/${name}`] = bytes;
    scope.push({ ...pair.scope, folder });
  }
  const receipt = {
    schema: "mutiny.quantity-package-set-receipt/1", identity, scope,
    aggregation: "none; each sheet's workbook preserves only its own printed schedule",
    outputs: artifactHashes(outputs),
  };
  return { bytes: artifactZip({ ...outputs, "receipt.json": asJson(receipt) }), receipt };
}
