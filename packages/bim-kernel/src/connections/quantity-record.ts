import type { NetworkQuantities } from "./adapter";

/** Pack quantity names are data. Every absent key must read as undefined, including "constructor". */
export function quantityRecord(initial?: NetworkQuantities): Record<string, number> {
  const record = Object.create(null) as Record<string, number>;
  if (initial) Object.assign(record, initial);
  return record;
}
