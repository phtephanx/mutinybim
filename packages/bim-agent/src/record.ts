// SPDX-License-Identifier: Apache-2.0

/** Only JSON objects can carry tool fields or agent metadata. */
export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
