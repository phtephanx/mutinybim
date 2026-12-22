import { scheduleV2Schema } from "../commands/views";
import type { ScheduleDefinitionV2 } from "../schedules/definition";
import { libraryRowsOf, type AddonLibraryRows } from "./rows-point";

export interface AddonScheduleTemplate {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly description: string | null;
  readonly addon: string;
  readonly definition: ScheduleDefinitionV2;
}

/** The editor and scripts open the same enabled templates. Validate the
 * stored form here. The schedule engine checks model-specific fields on use. */
export function scheduleTemplatesOf(
  groups: readonly AddonLibraryRows[] = libraryRowsOf(),
  onInvalid?: (addon: string, id: string) => void,
): readonly AddonScheduleTemplate[] {
  const templates: AddonScheduleTemplate[] = [];
  for (const { packId, rows } of groups) {
    for (const row of rows) {
      if (row.section !== "scheduleTemplates") continue;
      const { id, key, name, description, definition } = row.item;
      const parsed = scheduleV2Schema.safeParse(definition);
      if (typeof key !== "string" || typeof name !== "string" || !parsed.success) {
        onInvalid?.(packId, id);
        continue;
      }
      templates.push({ id, key, name, description: typeof description === "string" ? description : null, addon: packId, definition: parsed.data });
    }
  }
  return templates;
}
