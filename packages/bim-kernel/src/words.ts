/**
 * Generated words a person reads, held to a length by construction. Hosts
 * store them under fixed limits, so a long name in a model can never make a
 * generated sentence fail its own contract. Only the words shorten: callers
 * keep the structured values (ids, scopes, counts) complete beside them.
 */

/** "A", "A and B", "A, B and C". */
export function naturalList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** One list of names to put in words. */
export interface WordsList {
  readonly names: readonly string[];
  /** The noun for a count of one and of more ("level", "levels"). */
  readonly one: string;
  readonly many: string;
  /** The list in full, given its names joined in words and how many there are. */
  readonly full: (joined: string, count: number) => string;
}

function counted(list: WordsList, shown: number): string {
  const n = list.names.length;
  const noun = `${n} ${n === 1 ? list.one : list.many}`;
  if (shown <= 0) return noun;
  if (shown >= n) return `${noun} (${naturalList(list.names)})`;
  return `${noun} (${list.names.slice(0, shown).join(", ")}, … and ${n - shown} more)`;
}

/**
 * Lists of names in words, at most `max` characters. The full words when they
 * fit; else each list's exact count with as many leading names as fit, one
 * name dropped at a time from the list showing the most. A name is shown
 * whole or not at all. Empty lists are left out; none at all gives "".
 */
export function boundedList(lists: readonly WordsList[], separator: string, max: number): string {
  const present = lists.filter((l) => l.names.length > 0);
  const full = present.map((l) => l.full(naturalList(l.names), l.names.length)).join(separator);
  if (full.length <= max) return full;
  const shown = present.map((l) => l.names.length);
  const summary = () => present.map((l, i) => counted(l, shown[i]!)).join(separator);
  let words = summary();
  while (words.length > max) {
    let at = -1;
    for (let i = 0; i < shown.length; i++) if (shown[i]! > 0 && (at < 0 || shown[i]! > shown[at]!)) at = i;
    if (at < 0) break;
    shown[at]!--;
    words = summary();
  }
  return boundedWords(words, max);
}

/**
 * Prose of at most `max` characters: unchanged when it fits, else cut at the
 * last space that fits and ended with "…", so no word or id is split.
 */
export function boundedWords(text: string, max: number): string {
  if (text.length <= max) return text;
  const room = text.slice(0, Math.max(0, max - 1));
  if (/^\s/.test(text.slice(room.length))) return `${room.trimEnd()}…`;
  const space = room.search(/\s\S*$/);
  return `${(space > 0 ? room.slice(0, space) : room).trimEnd()}…`;
}
