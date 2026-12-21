// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import {
  asElementId, draftElements, finish, guard, isLiveElement, refuse, surfaceFaceRow, TrackedReader,
  type BimElement, type ElementKindItem,
} from "@permitzip/bim-kernel";
import type { PackCommandDef } from "@permitzip/bim-pack/runtime";

export const COLUMN_HEAD_CONTACT = "struct.column_head_contact";
export const CREATE_COLUMN_HEAD_CONTACT = "struct.create_column_head_contact";

const id = z.string().trim().min(1).max(200);
const fields = { id, columnId: id, targetId: id, clearanceMm: z.number().finite().nonnegative().optional() };
const command = z.object({ type: z.literal(CREATE_COLUMN_HEAD_CONTACT), ...fields }).strict();
// Remember which kind must be present in a partial read before declaring a target missing.
const record = z.object({ kind: z.literal(COLUMN_HEAD_CONTACT), ...fields, targetKind: id });
export type ColumnHeadContact = z.output<typeof record>;

export function readColumnHeadContact(el: object): ColumnHeadContact | null {
  const result = record.safeParse(el);
  return result.success ? result.data : null;
}

export const COLUMN_HEAD_CONTACT_ROW: ElementKindItem = {
  kind: COLUMN_HEAD_CONTACT,
  label: "Contact across a column head",
  nature: "intent",
  upgrade: { newForOlderPeers: true },
  read: el => readColumnHeadContact(el) ? { ok: true } :
    { ok: false, reason: "Name the column and the underside intended to cover its head." },
};

export function acceptsUnderside(kind: string): boolean {
  return kind === "beam" || kind === "slab" || surfaceFaceRow(kind)?.role === "roof";
}

export const COLUMN_HEAD_CONTACT_COMMAND: PackCommandDef = {
  type: CREATE_COLUMN_HEAD_CONTACT,
  schema: command,
  execute(model, input) {
    return guard(() => {
      const parsed = command.safeParse(input);
      if (!parsed.success) refuse("invalid_value", "Name a column and an underside. Use zero or a positive clearance in millimetres.");
      const { id, columnId, targetId, clearanceMm } = parsed.data;
      const reader = new TrackedReader(model);
      const key = asElementId(id);
      if (reader.find(key)) refuse("already_exists", "Choose another contact ID.", [key]);
      const column = reader.get(asElementId(columnId));
      if (!isLiveElement(column)) refuse("element_not_found", "Choose an existing column.");
      if (column.kind !== "column") refuse("wrong_kind", "Choose a column for the lower member.", [column.id]);
      const target = reader.get(asElementId(targetId));
      if (!isLiveElement(target)) refuse("element_not_found", "Choose an existing upper member.");
      if (!acceptsUnderside(target.kind)) refuse("wrong_kind", "Choose a beam, roof or flat slab above this column.", [target.id]);
      const working = draftElements(model.elements);
      working[key] = {
        kind: COLUMN_HEAD_CONTACT, id: key, version: 0, authoredRev: {},
        columnId, targetId, targetKind: target.kind,
        ...(clearanceMm !== undefined && { clearanceMm }),
        ...(column.partition && { partition: column.partition }),
      } as unknown as BimElement;
      return finish(reader, working, [key], [], () => [], {
        summary: [`Marked the head of column ${columnId} for a contact check against ${targetId}.`],
      });
    });
  },
};
