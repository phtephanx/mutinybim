/**
 * A route's `fittings` as a script writes them, for refusals that suggest one:
 * `fittings: { elbow_round: { family: "example.turn" } }`. A choice
 * is always an object with its family (and parameters when they matter), never
 * the family's id alone, so the words can be pasted into a route as they are.
 */
export interface FittingChoiceWords {
  readonly slot: string;
  readonly family: string;
  readonly params?: Readonly<Record<string, number | string>>;
}

/** Extension keys need not be identifiers. Keep them literal in the suggested edit. */
function keyWords(key: string): string {
  if (key === "__proto__") return '["__proto__"]';
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

function valueWords(v: number | string): string {
  return typeof v === "string" ? JSON.stringify(v) : String(v);
}

/** `{ family: "example.turn", params: { r_over_w: 1 } }`. */
function fittingChoiceWords(choice: Omit<FittingChoiceWords, "slot">): string {
  const params = choice.params && Object.keys(choice.params).length > 0
    ? `, params: { ${Object.entries(choice.params).map(([k, v]) => `${keyWords(k)}: ${valueWords(v)}`).join(", ")} }`
    : "";
  return `{ family: ${JSON.stringify(choice.family)}${params} }`;
}

export function fittingSlotWords(choice: FittingChoiceWords): string {
  return `${keyWords(choice.slot)}: ${fittingChoiceWords(choice)}`;
}

/** `fittings: { elbow_round: { family: "example.turn" }, elbow_rect: { … } }`. */
export function routeFittingsWords(choices: readonly FittingChoiceWords[]): string {
  return `fittings: { ${choices.map(fittingSlotWords).join(", ")} }`;
}
