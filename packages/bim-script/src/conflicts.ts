import { questionsIn, type BimElement, type ModelState, type Question } from "@permitzip/bim-kernel";

/**
 * Document conflicts as questions (idea #246, first step): "source A says
 * this, source B says that, the model follows A", written as one `question`
 * element per conflict, pinned to the elements it affects, with both sources
 * kept on the question. The set of them is the request-for-information list,
 * printed as a table.
 *
 * The two sources live in the question's `externalRefs`, the field the kernel
 * keeps for a workflow's own references: `conflict.a` / `conflict.a.says`,
 * `conflict.b` / `conflict.b.says`, `conflict.about` and, when the model
 * follows one of them, `conflict.follows` ("a" or "b"). No kernel field is
 * added, so older peers keep them untouched.
 */

export interface ConflictSource {
  /** The document, in words: "A-101 door plan", "Hardware schedule, rev 2". */
  readonly source: string;
  /** What it says: "Door 104 is 3'-0\" wide". */
  readonly says: string;
}

export interface ConflictSpec {
  /** The question's id; absent: a new one. A conflict already recorded under this id is reported, not written again. */
  readonly id?: string;
  /** The question's number ("RFI-7"); absent: the next "Q-n". */
  readonly number?: string;
  /** What the sources disagree about, short: "Door 104 width". */
  readonly about: string;
  readonly a: ConflictSource;
  readonly b: ConflictSource;
  /** Which source the model follows until it is answered; absent: neither. */
  readonly follows?: "a" | "b";
  /** Who answers it ("architect", "owner's rep"). */
  readonly askOf: string;
  /** The elements it affects (the question's members). */
  readonly elementIds: readonly string[];
}

export interface ConflictRow {
  readonly questionId: string;
  readonly number: string;
  readonly about: string;
  readonly a: ConflictSource;
  readonly b: ConflictSource;
  readonly follows: "a" | "b" | null;
  readonly askOf: string;
  readonly status: string;
  readonly elementIds: readonly string[];
  /** The elements in words (mark, number or name; the id when it has none; an explicit unavailable label when the read omits it). */
  readonly elements: readonly string[];
}

export interface ConflictTable {
  readonly rows: readonly ConflictRow[];
  /** The rows as a plain-text table, one line per conflict. */
  readonly text: string;
}

export const CONFLICT_REF = {
  about: "conflict.about",
  a: "conflict.a",
  aSays: "conflict.a.says",
  b: "conflict.b",
  bSays: "conflict.b.says",
  follows: "conflict.follows",
} as const;

const REF_MAX = 400;
const TEXT_MAX = 1000;

function checkText(what: string, value: string, max: number): string {
  const t = value.trim();
  if (t === "") throw new Error(`Say ${what}; it is empty.`);
  if (t.length > max) throw new Error(`${what[0]!.toUpperCase()}${what.slice(1)} is ${t.length} characters; keep it to ${max}.`);
  return t;
}

/** The externalRefs that carry one conflict's two sources. */
export function conflictRefs(spec: ConflictSpec): { readonly provider: string; readonly ref: string }[] {
  if (spec.follows !== undefined && spec.follows !== "a" && spec.follows !== "b") throw new Error("Choose source a or b, or leave follows unset.");
  return [
    { provider: CONFLICT_REF.about, ref: checkText("what the sources disagree about", spec.about, REF_MAX) },
    { provider: CONFLICT_REF.a, ref: checkText("source A", spec.a.source, REF_MAX) },
    { provider: CONFLICT_REF.aSays, ref: checkText("what source A says", spec.a.says, REF_MAX) },
    { provider: CONFLICT_REF.b, ref: checkText("source B", spec.b.source, REF_MAX) },
    { provider: CONFLICT_REF.bSays, ref: checkText("what source B says", spec.b.says, REF_MAX) },
    ...(spec.follows ? [{ provider: CONFLICT_REF.follows, ref: spec.follows }] : []),
  ];
}

/** The question's text: both sides, which one the model follows, and the question. */
export function conflictQuestionText(spec: ConflictSpec): string {
  const follows = spec.follows === "a" ? spec.a.source : spec.follows === "b" ? spec.b.source : null;
  const text = `${spec.about.trim()}: ${spec.a.source.trim()} says ${spec.a.says.trim()}; ${spec.b.source.trim()} says ${spec.b.says.trim()}. ${follows ? `The model follows ${follows} until this is answered.` : "The model follows neither yet."} Which governs?`;
  return checkText("the conflict", text, TEXT_MAX);
}

function refOf(q: Question, provider: string): string | undefined {
  return q.externalRefs?.find((r) => r.provider === provider)?.ref;
}

/** A question that records a document conflict, read back; null for any other question. */
export function conflictOf(q: Question): Omit<ConflictRow, "elements"> | null {
  const a = refOf(q, CONFLICT_REF.a), aSays = refOf(q, CONFLICT_REF.aSays), b = refOf(q, CONFLICT_REF.b), bSays = refOf(q, CONFLICT_REF.bSays);
  if (a === undefined || aSays === undefined || b === undefined || bSays === undefined) return null;
  const f = refOf(q, CONFLICT_REF.follows);
  return {
    questionId: q.id,
    number: q.number,
    about: refOf(q, CONFLICT_REF.about) ?? "",
    a: { source: a, says: aSays },
    b: { source: b, says: bSays },
    follows: f === "a" || f === "b" ? f : null,
    askOf: q.askOf,
    status: q.status,
    elementIds: q.anchor.elementIds,
  };
}

function words(el: BimElement | undefined, id: string): string {
  if (!el) return `${id} (not in this read)`;
  if ("deleted" in el && el.deleted) return `${id} (deleted)`;
  const r = el as unknown as { readonly mark?: unknown; readonly number?: unknown; readonly name?: unknown };
  for (const v of [r.mark, r.number, r.name]) if (typeof v === "string" && v.trim() !== "") return v.trim();
  return id;
}

const NATURAL = new Intl.Collator("en", { numeric: true });
const cell = (s: string) => s.replace(/\|/g, "/").replace(/\s+/g, " ").trim();

/** Every conflict question in the model, as rows and as a plain-text table. */
export function conflictTable(model: Pick<ModelState, "elements">): ConflictTable {
  const rows: ConflictRow[] = [];
  for (const q of questionsIn(model.elements)) {
    const c = conflictOf(q);
    if (!c) continue;
    rows.push({ ...c, elements: c.elementIds.map((id) => words(model.elements[id], id)) });
  }
  rows.sort((x, y) => NATURAL.compare(x.number, y.number) || (x.questionId < y.questionId ? -1 : 1));
  const head = ["#", "About", "Source A says", "Source B says", "Model follows", "Elements", "Ask of", "Status"];
  const lines = rows.map((r) => [
    r.number,
    r.about,
    `${r.a.source}: ${r.a.says}`,
    `${r.b.source}: ${r.b.says}`,
    r.follows === "a" ? `A (${r.a.source})` : r.follows === "b" ? `B (${r.b.source})` : "neither yet",
    r.elements.join(", "),
    r.askOf,
    r.status,
  ].map(cell));
  const table = [head, head.map(() => "---"), ...lines].map((cols) => `| ${cols.join(" | ")} |`).join("\n");
  return { rows, text: rows.length === 0 ? "No document conflicts are recorded." : table };
}
