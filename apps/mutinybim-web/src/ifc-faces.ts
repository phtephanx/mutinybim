// SPDX-License-Identifier: Apache-2.0
/** Complete world-mm faces of a small occurrence. Never use a truncated
 * mesh to rule out a crossing. Oversize elements keep their review bounds. */
export class OccurrenceFaces {
  private readonly xyz: number[] = [];
  private complete = true;

  constructor(private readonly budget: number) {}

  add(positions?: Float64Array, indices?: ArrayLike<number>): void {
    if (!this.complete) return;
    const count = indices?.length ?? (positions?.length ?? 0) / 3;
    if (!positions || positions.length % 3 || !count || count % 3 || this.xyz.length + count * 3 > this.budget) {
      this.complete = false;
      return;
    }
    for (let i = 0; i < count; i++) {
      const n = indices ? indices[i]! : i;
      if (!Number.isInteger(n) || n < 0 || n * 3 + 2 >= positions.length) {
        this.complete = false;
        return;
      }
      const offset = this.xyz.length;
      for (let j = 0; j < 3; j++) {
        const value = positions[n * 3 + j]!;
        if (!Number.isFinite(value)) { this.complete = false; return; }
        this.xyz[offset + j] = value;
      }
    }
  }

  get trianglesMm(): readonly number[] | undefined {
    return this.complete && this.xyz.length ? this.xyz : undefined;
  }
}
