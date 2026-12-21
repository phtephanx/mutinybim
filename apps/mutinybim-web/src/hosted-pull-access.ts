// SPDX-License-Identifier: Apache-2.0
import { parseAgentSubject } from "@permitzip/bim-kernel";
import type { Db } from "./db";

/** Constructed by the authenticated assistant host, never parsed from a model request. */
export interface AgentMergeLogin {
  readonly userId: string;
  readonly actorId: string;
  readonly actorName: string;
  readonly mayComment: boolean;
  readonly current: () => Promise<boolean>;
}

export class MergeRefusal extends Error {
  /** `pullId`: the pull request the refusal is about, for a caller that can read it. */
  constructor(readonly status: number, message: string, readonly pullId?: string) { super(message); }
}

/** What an unexpected merge failure logs: its kind, its words and, for a
 * contract failure, which fields broke. Never request bodies or headers. */
export function errorSummary(err: unknown) {
  if (!(err instanceof Error)) return { name: typeof err, message: String(err).slice(0, 500) };
  const issues = "issues" in err && Array.isArray(err.issues)
    ? (err.issues as { code?: unknown; path?: unknown }[]).slice(0, 5).map(issue => ({
      code: String(issue.code), path: Array.isArray(issue.path) ? issue.path.map(String).join(".") : "",
    }))
    : undefined;
  return {
    name: err.name, message: err.message.slice(0, 500), ...(issues ? { issues } : {}),
    stack: err.stack?.split("\n").slice(1, 6).map(line => line.trim()),
  };
}

export const unavailable = () => new MergeRefusal(404, "This merge isn't available to you.");
export const stale = () => new MergeRefusal(409, "The branch or its parent changed. Refresh the proposal before reviewing it.");

export async function verifiedAgent(db: Db, login: AgentMergeLogin) {
  if (parseAgentSubject(login.actorId)?.personSubject !== login.userId || !await login.current()) throw unavailable();
  return db.userById(login.userId);
}
