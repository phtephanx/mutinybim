// SPDX-License-Identifier: Apache-2.0
/** Trust and display policy for authoring evidence supplied by a linked-file adapter. */
export interface LinkedAuthoringEvidence {
  readonly applications?: readonly (string | null | undefined)[];
  readonly originatingSystem?: string | null;
}

/** Names exporters write when they don't say: these count as not stated. */
const PLACEHOLDERS = new Set(["name", "unknown", "any", "none", "n/a", "na", "null", "undefined", "default", "application", "test", "test application", "app"]);

const MAX_NAME = 60;

/** Control and format characters (right-to-left overrides, zero-width spaces…) removed, spaces collapsed; placeholders dropped. */
function cleanName(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\p{C}/gu, "").replace(/\s+/g, " ").trim();
  if (!/\p{L}/u.test(text) || PLACEHOLDERS.has(text.toLowerCase())) return null;
  return text;
}

/** A quoted name must fit in full and cannot close its quotation or reveal a path. */
function displayName(name: string): boolean {
  return name.length <= MAX_NAME && !/[“”"<>/\\]|\.ifc(?:zip|xml)?$/iu.test(name);
}

/** A safe application label for display, including labels passed directly by a host. */
export function linkedToolDisplayName(tool: string | null): string | null {
  const name = tool && tool.length <= 255 ? cleanName(tool) : null;
  return name && displayName(name) ? name : null;
}

/**
 * Prefer agreeing application rows to a header hint. A header can only name
 * a program the file adapter recognizes. A conflict is never resolved by a hint.
 */
export function linkedAuthoringTool(
  evidence: LinkedAuthoringEvidence,
  identify: (name: string, source: "application" | "header") => string | null,
): string | null {
  let application: string | null = null;
  for (const raw of evidence.applications ?? []) {
    // Bound work on untrusted metadata before Unicode normalization. Don't
    // silently discard an unreadable row and name a different program instead.
    if (raw && raw.length > 255) return null;
    const name = cleanName(raw);
    if (!name) continue;
    const tool = identify(name, "application") ?? name;
    if (!displayName(tool) || (application && application.toLowerCase() !== tool.toLowerCase())) return null;
    application = tool;
  }
  if (application) return application;
  const raw = evidence.originatingSystem;
  if (!raw || raw.length > 255) return null;
  const system = cleanName(raw);
  if (!system) return null;
  return identify(system, "header");
}
