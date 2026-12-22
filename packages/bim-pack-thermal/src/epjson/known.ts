// SPDX-License-Identifier: Apache-2.0

/** A value the surrounding code has already established, such as a point inside a checked grid. Throws, naming it, if that is ever wrong. */
export function known<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`Energy model: ${what} is missing.`);
  return value;
}
