/**
 * How catalog record names compare: trimmed, single spaces, upper case
 * ("f225 " is F225). A leaf module, so readers outside `catalog/` (project
 * materials, `materials/project.ts`) can derive a record's id without
 * loading the catalog's rows.
 */
export function catalogKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toUpperCase();
}
