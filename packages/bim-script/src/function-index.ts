/** One sorted snapshot for exact names and bounded browsing. */
export function indexNames<T extends { readonly name: string }>(entries: readonly T[]) {
  const rows = entries.map(entry => ({ key: entry.name.toLowerCase(), entry }));
  rows.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

  function lowerBound(key: string): number {
    let low = 0;
    let high = rows.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      const row = rows[mid];
      if (!row) throw new Error("Missing row in sorted name index");
      if (row.key < key) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  return {
    find(name: string): T | undefined {
      const key = name.trim().toLowerCase();
      const row = rows[lowerBound(key)];
      return row?.key === key ? row.entry : undefined;
    },
    /** O(log n + page size) even for a late offset. Only names cross the discovery boundary. */
    list(prefix: string, offset = 0) {
      if (!Number.isSafeInteger(offset) || offset < 0) throw new RangeError("Expected a nonnegative integer offset");
      const key = prefix.trim().toLowerCase();
      const start = lowerBound(key) + offset;
      const names: string[] = [];
      for (let i = start; i < start + 32; i++) {
        const row = rows[i];
        if (!row?.key.startsWith(key)) break;
        names.push(row.entry.name);
      }
      const more = rows[start + names.length]?.key.startsWith(key);
      return { names, next: more ? offset + names.length : null };
    },
  };
}
