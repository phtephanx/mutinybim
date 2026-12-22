import type { ElementKindItem, KindRecordRead } from "../../registry/element-kind-point";
import { storedField } from "../index";
import { QUESTION_ANSWERS_FEATURE, QUESTION_ANSWER_KIND, QUESTION_REPLY_KIND, QUESTION_THREADS_FEATURE, readQuestionAnswerBody, readQuestionReplyBody } from "../../questions/records";
import { readDivergenceBody, readSubmittalBody } from "../../submittals/records";
import { DIVERGENCE_KIND, SUBMITTAL_DIVERGENCE_FEATURE, SUBMITTAL_KIND, SUBMITTAL_RECORDS_FEATURE } from "../../submittals/types";
import { IFC_SET_KIND } from "../../import/kept-sets";
import { MESH_FILE_KIND, meshFileInfoOf } from "../../part-model/mesh-file";

/**
 * The record kinds the kernel keeps outside the element union (submittals,
 * divergences, answers, replies and shared imported IFC sets), as kernel rows: never
 * drawn, no shape, no connector ends, sitting nowhere. Each row's `read` is
 * the body reader its domain already uses (tolerant: unknown fields, states
 * and outcomes are kept), so a stored record reads the same through the row
 * as through its domain. Writers stay their domains' (`submittals/`,
 * `questions/`), gated on the feature the row names.
 */

type ReadBody = (raw: unknown) => { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** `read` for a record whose body sits under `field`. */
function bodyAt(field: string, readBody: ReadBody): (record: object) => KindRecordRead {
  return (record) => {
    const result = readBody(storedField(record, field));
    return result.ok ? { ok: true } : { ok: false, reason: result.reason };
  };
}

export const SUBMITTAL_KIND_ROW: ElementKindItem = {
  kind: SUBMITTAL_KIND,
  label: "Submittal",
  nature: "record",
  upgrade: { feature: SUBMITTAL_RECORDS_FEATURE },
  read: bodyAt("submittal", readSubmittalBody),
};

export const DIVERGENCE_KIND_ROW: ElementKindItem = {
  kind: DIVERGENCE_KIND,
  label: "Approved difference",
  nature: "record",
  upgrade: { feature: SUBMITTAL_DIVERGENCE_FEATURE },
  read: bodyAt("divergence", readDivergenceBody),
};

export const QUESTION_ANSWER_KIND_ROW: ElementKindItem = {
  kind: QUESTION_ANSWER_KIND,
  label: "Answer",
  nature: "record",
  upgrade: { feature: QUESTION_ANSWERS_FEATURE },
  read: bodyAt("answer", readQuestionAnswerBody),
};

export const QUESTION_REPLY_KIND_ROW: ElementKindItem = {
  kind: QUESTION_REPLY_KIND,
  label: "Reply",
  nature: "record",
  upgrade: { feature: QUESTION_THREADS_FEATURE },
  read: bodyAt("reply", readQuestionReplyBody),
};

/** One kept IFC property or quantity set shared by several imported elements (`import/kept-sets.ts`). */
function readIfcSet(record: object): KindRecordRead {
  const set = storedField(record, "set");
  const properties = typeof set === "object" && set !== null ? storedField(set, "properties") : undefined;
  return Array.isArray(properties) ? { ok: true } : { ok: false, reason: "a shared imported IFC set has no properties" };
}

/**
 * Written only by an import, which an older peer doesn't land (`import_elements` is server-side). Its gate is the
 * default record step, `kinds:addon_owned`, which every peer of this release advertises; an older peer keeps an
 * unknown record as stored.
 */
export const IFC_SET_KIND_ROW: ElementKindItem = {
  kind: IFC_SET_KIND,
  label: "Shared imported IFC set",
  nature: "record",
  read: readIfcSet,
};

/**
 * A mesh file a part type's shape names (`part-model/mesh-file.ts`): its digest, size and what it measures. The file
 * itself is kept beside the model, never in it. Written only by an import, gated like `ifc_set`.
 */
export const MESH_FILE_KIND_ROW: ElementKindItem = {
  kind: MESH_FILE_KIND,
  label: "Mesh file",
  nature: "record",
  read: (record) => (meshFileInfoOf(record as never) ? { ok: true } : { ok: false, reason: "a mesh file record has no digest" }),
};

export const RECORD_KIND_ROWS: readonly ElementKindItem[] = [SUBMITTAL_KIND_ROW, DIVERGENCE_KIND_ROW, QUESTION_ANSWER_KIND_ROW, QUESTION_REPLY_KIND_ROW, IFC_SET_KIND_ROW, MESH_FILE_KIND_ROW];
