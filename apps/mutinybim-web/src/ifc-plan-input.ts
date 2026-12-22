// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { linkedGlobalIdSchema, MAX_REFERENCE_HIDDEN_ELEMENTS } from "@permitzip/bim-kernel";

const mm = z.number().min(-1e8).max(1e8);
const level = z.string().min(1).max(240);
export const planRequest = z.object({
  kind: z.literal("plan"), level, levelElevationMm: mm.optional(), cutHeightMm: mm,
  topAboveLevelMm: mm.optional(), lowestAboveLevelMm: mm.optional(),
  lookingUp: z.boolean().optional(), underlayBelow: z.boolean().optional(),
  hiddenLines: z.boolean().optional(), minObjectMm: mm.nonnegative().optional(),
  detailLevel: z.enum(["coarse", "medium", "fine"]).optional(),
  linkedStoreys: z.record(z.string().max(128), level).optional(),
  excludeReferenceIds: z.array(z.string().max(128)).max(64).optional(),
  hiddenElements: z.record(z.string().max(128), z.array(linkedGlobalIdSchema).max(MAX_REFERENCE_HIDDEN_ELEMENTS))
    .refine(r => Object.keys(r).length <= 64, "At most 64 linked models.").optional(),
}).strict();
export const cutInput = z.looseObject({
  id: z.string(), label: z.string(), discipline: z.string(),
  placement: z.array(z.array(z.number()).length(4)).length(4).nullable(),
  cut: planRequest,
});
export type CutInput = z.infer<typeof cutInput>;
