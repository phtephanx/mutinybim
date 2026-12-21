import type { ElementId } from "./types";

/** A persistent string map: a chain of small layers over a full root, flattened once the chain is long. */
export class Layered<V> {
  private constructor(
    private readonly own: ReadonlyMap<string, V | null>,
    private readonly parent: Layered<V> | null,
    private readonly depth: number,
  ) {}

  static of<V>(entries: ReadonlyMap<string, V>): Layered<V> {
    return new Layered<V>(entries, null, 0);
  }

  get(key: string): V | undefined {
    for (let layer: Layered<V> | null = this; layer; layer = layer.parent) {
      const v = layer.own.get(key);
      if (v !== undefined) return v === null ? undefined : v;
      if (layer.own.has(key)) return undefined;
    }
    return undefined;
  }

  /** A new map with `delta` applied (null removes). Flattens past 32 layers, so a read is at most 32 lookups and the flatten is amortised over 32 edits. */
  with(delta: ReadonlyMap<string, V | null>): Layered<V> {
    if (delta.size === 0) return this;
    if (this.depth < 32) return new Layered<V>(delta, this, this.depth + 1);
    const flat = new Map<string, V>();
    this.collect(flat);
    for (const [k, v] of delta) {
      if (v === null) flat.delete(k);
      else flat.set(k, v);
    }
    return Layered.of(flat);
  }

  private collect(into: Map<string, V>): void {
    if (this.parent) this.parent.collect(into);
    for (const [k, v] of this.own) {
      if (v === null) into.delete(k);
      else into.set(k, v);
    }
  }
}

/** Copy a list only on its first change, keeping earlier revisions intact. */
export class ListDelta {
  readonly changes = new Map<string, ElementId[] | null>();
  constructor(private readonly base: Layered<readonly ElementId[]>) {}
  private current(key: string): ElementId[] {
    const c = this.changes.get(key);
    if (c !== undefined) return c ?? [];
    return [...(this.base.get(key) ?? [])];
  }
  remove(key: string | null, id: ElementId): void {
    if (key === null) return;
    const next = this.current(key).filter((x) => x !== id);
    this.changes.set(key, next.length === 0 ? null : next);
  }
  add(key: string | null, id: ElementId): void {
    if (key === null) return;
    const next = this.current(key);
    if (!next.includes(id)) next.push(id);
    this.changes.set(key, next);
  }
}
