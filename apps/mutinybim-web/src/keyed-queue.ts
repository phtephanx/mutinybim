/** Run work in order for each key. A failed operation still releases the next one. */
export function keyedQueue() {
  const pending = new Map<string, Promise<void>>();
  return function enqueue<T>(key: string, work: () => Promise<T>): Promise<T> {
    const before = pending.get(key) ?? Promise.resolve();
    const next = before.then(work);
    const settled = next.then(
      () => undefined,
      () => undefined,
    );
    pending.set(key, settled);
    void settled.then(() => {
      if (pending.get(key) === settled) pending.delete(key);
    });
    return next;
  };
}
