// SPDX-License-Identifier: Apache-2.0

/** Every frame is drawn this long after the last sign of change. */
const ACTIVE_MS = 2_000;
/** After that the view is still drawn this often, so a change nobody announced still shows up. */
const IDLE_EVERY_MS = 250;
/** Where one drawing is slow, the rest between two is this many times what it took: the page keeps five sixths of its time. */
const REST_PER_DRAW = 5;
/** But never longer than this. */
const IDLE_AT_MOST_MS = 3_000;
const INPUT = ["pointerdown", "pointermove", "pointerup", "wheel", "keydown", "keyup", "touchmove", "focus"] as const;

/**
 * Draws a view that nothing changes a few times a second instead of sixty.
 *
 * Drawing walks every object of the model on the page's only thread, so an
 * untouched 3D view of a large model kept that thread busy all the time.
 * Opening a branch had to share it, and on a slow computer the branch then
 * arrived too slowly to be opened at all.
 */
export class IdlePace {
  private activeAt = Number.NEGATIVE_INFINITY;
  private drawnAt = Number.NEGATIVE_INFINITY;
  private restMs = IDLE_EVERY_MS;
  private readonly onInput = () => this.wake();

  constructor(private readonly page?: EventTarget, private readonly now: () => number = () => performance.now()) {
    // Anywhere on the page: a panel beside the view changes what it shows.
    for (const type of INPUT) page?.addEventListener(type, this.onInput, { capture: true, passive: true });
  }

  /** Something changed, or is about to: every frame counts again. */
  wake(): void { this.activeAt = this.now(); }

  /** Whether this frame is drawn. `changed`: this frame is known to differ from the last one. */
  draws(changed: boolean): boolean {
    const now = this.now();
    if (changed) this.activeAt = now;
    if (now - this.activeAt >= ACTIVE_MS && now - this.drawnAt < this.restMs) return false;
    this.drawnAt = now;
    return true;
  }

  /** The frame `draws` allowed is on screen: what it took sets how long an idle view rests. */
  drew(): void {
    const now = this.now();
    this.restMs = Math.min(IDLE_AT_MOST_MS, Math.max(IDLE_EVERY_MS, (now - this.drawnAt) * REST_PER_DRAW));
    this.drawnAt = now;
  }

  dispose(): void {
    for (const type of INPUT) this.page?.removeEventListener(type, this.onInput, { capture: true });
  }
}

/**
 * Calls `changed` whenever a method of `type` is called, and once more when
 * the promise it returned settles, unless `reads` names the method. A method
 * nobody listed counts as a change: forgetting one costs a few drawings,
 * never a stale picture.
 */
export function announceCalls<T extends object>(type: { readonly prototype: T }, reads: ReadonlySet<string>, changed: (on: T) => void): void {
  for (const [name, { value, ...rest }] of Object.entries(Object.getOwnPropertyDescriptors(type.prototype))) {
    if (name === "constructor" || typeof value !== "function" || reads.has(name)) continue;
    const method = value as (this: T, ...args: unknown[]) => unknown;
    Object.defineProperty(type.prototype, name, { ...rest, value(this: T, ...args: unknown[]) {
      changed(this);
      const answer = method.apply(this, args);
      if (answer instanceof Promise) {
        const settled = () => changed(this);
        answer.then(settled, settled);
      }
      return answer;
    } });
  }
}
