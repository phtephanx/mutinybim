// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import {
  asElementId, canonicalBytes, draftElements, sha384Digest, finish, guard, isLiveElement, refuse, TrackedReader,
  type BimElement, type ElementKindItem, type ModelElementBase, type ModelState,
} from "@permitzip/bim-kernel";
import type { PackCommandDef } from "@permitzip/bim-pack/runtime";
import type { PadAssemblyDetail } from "./pad-assembly";

/**
 * The stored calculation of one pad footing assembly: the engineer's full
 * input (loads and their source, materials, soil, geometry, overrides and
 * locks, code configuration), the method version, the result summary
 * (status, governing check, every check's demand and capacity, unsupported
 * and missing items) and the elements it was run for. It lives in the model
 * as its own element, so it saves, reopens, merges and undoes with the model;
 * the footing keeps only short digests that point at it.
 *
 * One record per footing; saving again replaces it.
 */

export const PAD_CALC_RECORD = "struct.pad_calc_record";
export const SAVE_PAD_CALC = "struct.save_pad_calc";
export const DELETE_PAD_CALC = "struct.delete_pad_calc";

/** The largest stored record, as canonical JSON. */
export const PAD_CALC_RECORD_MAX_BYTES = 256 * 1024;

const id = z.string().trim().min(1).max(200);
const json = z.record(z.string(), z.unknown());
const checkRow = z
  .object({
    key: z.string().max(200),
    label: z.string().max(400),
    group: z.string().max(40),
    set: z.string().max(80).nullable(),
    demand: z.number().nullable(),
    capacity: z.number().nullable(),
    unit: z.string().max(40),
    utilisation: z.number().nullable(),
    status: z.string().max(40),
    methods: z.array(z.string().max(80)).max(20),
  })
  .strict();

const fields = {
  id,
  footingId: id,
  columnId: id.optional(),
  anchorAssemblyId: id.optional(),
  calcId: z.string().max(120),
  calcVersion: z.string().max(40),
  /** The methodology and code configuration the run used, as a sentence. */
  methodology: z.string().max(400),
  input: json,
  /** sha384 of the canonical input. */
  inputFingerprint: z.string().max(200),
  /** The run's own fingerprint, as stored on the footing. */
  resultFingerprint: z.string().max(200),
  /** sha384 of the geometry the result was applied to. */
  geometryDigest: z.string().max(200).nullable(),
  status: z.string().max(40),
  governing: z.string().max(400).nullable(),
  checks: z.array(checkRow).max(400),
  failures: z.array(z.string().max(400)).max(200),
  missing: z.array(z.string().max(400)).max(200),
  unsupported: z.array(z.string().max(600)).max(200),
  unverified: z.array(z.string().max(600)).max(200),
  /** The applied design sizes, as the calc reported them. */
  design: json,
  /** ISO time of the run, and the revision label the engineer gave. */
  savedAt: z.string().max(40),
  revision: z.string().max(40),
  /** The model revision the run read, if known. */
  modelRevision: z.string().max(200).nullable(),
};

const saveCommand = z.object({ type: z.literal(SAVE_PAD_CALC), ...fields }).strict();
const deleteCommand = z.object({ type: z.literal(DELETE_PAD_CALC), id }).strict();
const record = z.object({ kind: z.literal(PAD_CALC_RECORD), ...fields });
export type PadCalcRecord = z.output<typeof record>;
export type SavePadCalcCommand = z.input<typeof saveCommand>;

/** The record as the model stores it. Its kind is the pack's, outside the kernel's element union. */
export interface PadCalcRecordElement extends ModelElementBase, Omit<PadCalcRecord, "id"> {
  readonly kind: typeof PAD_CALC_RECORD;
}

/** A stored record as a model element, once its fields parse as a pad calc record. */
const storedElement = z.custom<BimElement>((v) => typeof v === "object" && v !== null && record.safeParse(v).success && typeof Reflect.get(v, "id") === "string", { message: "not a pad calc record" });

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** A JSON copy: no undefined fields, no shared references. */
function plainObject(v: unknown): Record<string, unknown> {
  const copy: unknown = JSON.parse(JSON.stringify(v ?? {}));
  return isRecord(copy) ? copy : {};
}

export function readPadCalcRecord(el: object): PadCalcRecord | null {
  const result = record.safeParse(el);
  return result.success ? result.data : null;
}

/** The live record stored for a footing, if any. */
export function padCalcRecordFor(model: Pick<ModelState, "elements">, footingId: string): PadCalcRecord | null {
  for (const el of Object.values(model.elements)) {
    if (String(el.kind) !== PAD_CALC_RECORD || !isLiveElement(el)) continue;
    const r = readPadCalcRecord(el);
    if (r && r.footingId === footingId) return r;
  }
  return null;
}

/** The record id used for a footing's calc. */
export const padCalcRecordId = (footingId: string): string => `${footingId}--pad-calc`;

export const PAD_CALC_RECORD_ROW: ElementKindItem = {
  kind: PAD_CALC_RECORD,
  label: "Pad footing assembly calculation",
  nature: "intent",
  upgrade: { newForOlderPeers: true },
  read: (el) => (readPadCalcRecord(el) ? { ok: true } : { ok: false, reason: "Store a footing id, the calc input and its result." }),
};

export const SAVE_PAD_CALC_COMMAND: PackCommandDef = {
  type: SAVE_PAD_CALC,
  schema: saveCommand,
  execute(model, input) {
    return guard(() => {
      const parsed = saveCommand.safeParse(input);
      if (!parsed.success) refuse("invalid_value", `The pad calc record is not valid: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}.`);
      const { type: _type, ...data } = parsed.data;
      if (JSON.stringify(data).length > PAD_CALC_RECORD_MAX_BYTES) refuse("invalid_value", `The pad calc record is larger than ${PAD_CALC_RECORD_MAX_BYTES / 1024} KiB.`);
      const reader = new TrackedReader(model);
      const footing = reader.get(asElementId(data.footingId));
      if (!isLiveElement(footing)) refuse("element_not_found", "Choose an existing footing.", [asElementId(data.footingId)]);
      const key = asElementId(data.id);
      const existing = reader.find(key);
      const other = padCalcRecordFor(model, data.footingId);
      if (other && other.id !== data.id) refuse("already_exists", `Footing ${data.footingId} already has pad calc record ${other.id}; save to that id.`, [asElementId(other.id)]);
      const working = draftElements(model.elements);
      const base = existing && isLiveElement(existing) ? { id: existing.id, version: existing.version, authoredRev: existing.authoredRev } : { id: key, version: 0, authoredRev: {} };
      const { id: _id, ...fields } = data;
      const stored: PadCalcRecordElement = {
        ...base,
        kind: PAD_CALC_RECORD,
        ...fields,
        ...(footing.partition && { partition: footing.partition }),
      };
      working[key] = storedElement.parse(stored);
      return finish(reader, working, [key], [], () => [], {
        summary: [`${existing ? "Updated" : "Saved"} the pad footing assembly calculation for footing ${data.footingId} (${data.status}).`],
      });
    });
  },
};

export const DELETE_PAD_CALC_COMMAND: PackCommandDef = {
  type: DELETE_PAD_CALC,
  schema: deleteCommand,
  execute(model, input) {
    return guard(() => {
      const parsed = deleteCommand.safeParse(input);
      if (!parsed.success) refuse("invalid_value", "Name the pad calc record to remove.");
      const reader = new TrackedReader(model);
      const key = asElementId(parsed.data.id);
      const el = reader.get(key);
      if (!isLiveElement(el) || String(el.kind) !== PAD_CALC_RECORD) refuse("element_not_found", "Choose an existing pad calc record.", [key]);
      const working = draftElements(model.elements);
      delete working[key];
      return finish(reader, working, [], [], () => [], { removedIds: [key], summary: [`Removed pad calc record ${parsed.data.id}.`] });
    });
  },
};

const finite = (v: number): number | null => (Number.isFinite(v) ? v : null);

/** The methodology and code configuration of a run, as the record and the report state it. */
export function padMethodologyOf(detail: Pick<PadAssemblyDetail, "input" | "calcVersion">): string {
  const code = detail.input.code;
  const section = code.critical_section === "column_face" ? "moment and shear sections at the column face (Tekla)" : "moment and shear sections halfway to the plate edge (ACI 318-19 13.2.7)";
  const size = code.size_effect ? "λs applied (Tekla)" : "λs neglected (ACI 318-19 13.2.6.2)";
  return `struct.pad_footing_assembly ${detail.calcVersion}: Tekla Structural Designer 2026 (US) pad base and base plate methodology; ACI 318-19, AISC 360-22, AISC Design Guide 1 3rd ed.; ${section}; ${size}; LRFD strength sets, service sets for soil.`;
}

/**
 * The save_pad_calc command for a run applied to a footing: the full input,
 * the result summary and the element links. `savedAt` is passed in so the
 * caller decides the clock (scripts and tests pass a fixed time).
 */
export function padCalcRecordCommand(
  detail: PadAssemblyDetail,
  at: { readonly footingId: string; readonly columnId?: string | null; readonly anchorAssemblyId?: string | null; readonly geometryDigest?: string | null; readonly savedAt: string; readonly modelRevision?: string | null; readonly recordId?: string },
): SavePadCalcCommand {
  const input = plainObject(detail.input);
  return {
    type: SAVE_PAD_CALC,
    id: at.recordId ?? padCalcRecordId(at.footingId),
    footingId: at.footingId,
    ...(at.columnId ? { columnId: at.columnId } : {}),
    ...(at.anchorAssemblyId ? { anchorAssemblyId: at.anchorAssemblyId } : {}),
    calcId: "struct.pad_footing_assembly",
    calcVersion: detail.calcVersion,
    methodology: padMethodologyOf(detail),
    input,
    inputFingerprint: sha384Digest(canonicalBytes(input)),
    resultFingerprint: detail.fingerprint,
    geometryDigest: at.geometryDigest ?? null,
    status: detail.status,
    governing: detail.governing ? `${detail.governing.label} (${detail.governing.utilisation.toFixed(3)})` : null,
    checks: detail.checks.map((c) => ({ key: c.key, label: c.label, group: c.group, set: c.set, demand: finite(c.demand), capacity: finite(c.capacity), unit: c.unit, utilisation: finite(c.utilisation), status: c.status, methods: c.methods.map((m) => m.id) })),
    failures: [...detail.failures],
    missing: [...detail.missing],
    unsupported: [...detail.unsupported],
    unverified: [...detail.unverified.map((u) => `${u.method}: ${u.toConfirm}`), ...detail.unverifiedInputs],
    design: detail.design ? plainObject(detail.design) : {},
    savedAt: at.savedAt,
    revision: detail.revision,
    modelRevision: at.modelRevision ?? null,
  };
}
