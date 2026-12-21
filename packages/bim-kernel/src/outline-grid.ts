// SPDX-License-Identifier: Apache-2.0
import type { Vec2 } from "./types";

/** Very broad outlines (a whole roof, a paper background) stay in a separate list. */
const MAX_CELLS = 256;

function cellKey(i: number, j: number): number {
  return i * 1_000_003 + j;
}

/** An outline index in model or paper coordinates. Items keep insertion order within each bucket. */
export class OutlineGrid<T extends { readonly outline: readonly Vec2[] }> {
  private readonly cells = new Map<number, number[]>();
  private readonly wide: number[] = [];
  private readonly items: T[] = [];

  constructor(
    private readonly cellSize: number,
    private readonly contains: (outline: readonly Vec2[], at: Vec2) => boolean,
    items?: Iterable<T>,
  ) {
    if (items) for (const item of items) this.add(item);
  }

  add(item: T): void {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of item.outline) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
    if (!Number.isFinite(x0)) return;
    const i0 = Math.floor(x0 / this.cellSize), i1 = Math.floor(x1 / this.cellSize);
    const j0 = Math.floor(y0 / this.cellSize), j1 = Math.floor(y1 / this.cellSize);
    const id = this.items.push(item) - 1;
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > MAX_CELLS || ![i0, i1, j0, j1].every(Number.isSafeInteger)) {
      this.wide.push(id);
      return;
    }
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const k = cellKey(i, j);
        const list = this.cells.get(k);
        if (list) list.push(id);
        else this.cells.set(k, [id]);
      }
    }
  }

  private bucket(p: Vec2): readonly number[] {
    return this.cells.get(cellKey(Math.floor(p.x / this.cellSize), Math.floor(p.y / this.cellSize))) ?? [];
  }

  /** Preserve surface lookup order: nearby surfaces first, then broad surfaces. */
  at(p: Vec2): T[] {
    const out: T[] = [];
    for (const list of [this.bucket(p), this.wide]) {
      for (const id of list) {
        const item = this.items[id]!;
        if (this.contains(item.outline, p)) out.push(item);
      }
    }
    return out;
  }

  /** For opaque paint, merge the two lists newest first and stop at the first covering outline. */
  lastAt(p: Vec2): T | undefined {
    const local = this.bucket(p);
    let i = local.length - 1, j = this.wide.length - 1;
    while (i >= 0 || j >= 0) {
      const id = j < 0 || (i >= 0 && local[i]! > this.wide[j]!) ? local[i--]! : this.wide[j--]!;
      const item = this.items[id]!;
      if (this.contains(item.outline, p)) return item;
    }
    return undefined;
  }
}
