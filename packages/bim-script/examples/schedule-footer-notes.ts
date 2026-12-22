// SPDX-License-Identifier: Apache-2.0
/**
 * Edit a list schedule's footer notes incrementally (#1334).
 *
 * Uses `documents.editSchedule` with `set_footer_notes`, `patch_footer_note`,
 * and `remove_footer_note` instead of rewriting the whole `scheduleV2` object
 * through `set_view_properties`.
 *
 * Run it: `npm run example -- schedule-footer-notes`.
 */
import { defineScript, documents, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["level", "view", "sheet", "viewport"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Create a list schedule and update its footer notes with edit_schedule steps." });
    const scheduleId = documents.schedule(ctx, {
      id: "sched-condensate-footer",
      name: "Condensate Stack Schedule",
      classes: ["mep.pipe"],
      columns: ["system", "mark"],
      footerNotes: ["Initial note."],
    });
    const sheetId = documents.sheet(ctx, { number: "P-601", name: "Plumbing Schedules" });
    documents.place(ctx, sheetId, scheduleId, { x: units.mm(200), y: units.mm(300) });

    // Replace the list, patch one note in place, and remove a superseded note in one undo step.
    documents.editSchedule(ctx, scheduleId, [
      {
        op: "set_footer_notes",
        notes: [
          "Route condensate drains to floor sink per IPC 314.2.",
          "Preliminary riser sizes; confirm with equipment submittal.",
          "Temporary coordination note — delete before issue.",
        ],
      },
      {
        op: "patch_footer_note",
        index: 1,
        replace: [{ old: "Preliminary", new: "Confirmed" }],
      },
      {
        op: "remove_footer_note",
        index: 2,
      },
    ]);

    const view = ctx.model.find(scheduleId);
    const props = view?.kind === "view" ? (view.props as { scheduleV2?: { footerNotes?: readonly string[] } } | undefined) : undefined;
    const footerNotes = props?.scheduleV2?.footerNotes ?? [];
    ctx.report("Footer notes", [...footerNotes]);
    ctx.label(`Condensate Stack Schedule footer notes updated (${footerNotes.length} notes)`);
  },
});
