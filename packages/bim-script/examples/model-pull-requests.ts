/**
 * Inspect model pull requests on a hosted model. The first run lists visible
 * requests. Replace true in reads with one returned id (in quotes) to open
 * its discussion with the discussion step. Choose one optional publication step after reading it.
 * A person confirms the exact post in MutinyBIM. No step approves a review,
 * changes the reviewers, edits the model or merges a branch.
 *
 * The inspect step includes destination merge roles when available. An
 * owner can configure them in Pull requests under Branch rules. The flags
 * describe the rule only. Check the current approvals and access in the editor.
 *
 * Step "conflicts" (with one id in reads, as for the discussion step)
 * answers a request whose blocker says "Resolve the merge conflicts on the
 * branch": it reports each conflicting element (id, record
 * kind, name), the kind of conflict and the conflicting field paths. A short
 * value comes whole (ours: the target, theirs: the branch). A long list, map
 * or text comes as counts with a few added, removed and changed ids, never
 * three full copies. Fix each one with an ordinary edit on the branch, then
 * run the step again. Once nothing conflicts, the request's author or the
 * model owner submits the latest revisions for review.
 */
import { pullRequests, defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { pullRequests: true },
  parameters: {
    step: {
      type: "choice", label: "Step", default: "inspect",
      choices: [
        { value: "inspect", label: "List requests" },
        { value: "discussion", label: "Open one discussion" },
        { value: "conflicts", label: "List what conflicts with the target" },
        { value: "comment", label: "Comment" },
        { value: "reply", label: "Reply to an open thread" },
        { value: "finding", label: "Record a finding on the reviewed revision" },
        { value: "request", label: "Ask for a human review" },
      ],
    },
    text: { type: "text", label: "Message", default: "", maxLength: 400 },
    thread: { type: "text", label: "Thread id for a reply", default: "", maxLength: 64 },
  },
  run(ctx, { step, text, thread }) {
    if (step === "inspect") {
      const rows = pullRequests.list(ctx);
      ctx.report("Model pull requests", rows === null ? "This host has no model review service." :
        rows.map(p => ({ id: p.id, number: p.number, title: p.title, status: p.status, version: p.version, mergePolicy: p.mergePolicy ?? null, blockers: p.blockers })));
      return;
    }
    const pull = pullRequests.get(ctx);
    if (step === "discussion") {
      ctx.report("Review", pull ? { title: pull.title, version: pull.version, checks: pull.checks, commits: pull.commits?.slice(-5), threads: pull.threads.slice(-5) } : "No model review service.");
      return;
    }
    if (step === "conflicts") {
      const conflicts = pullRequests.conflicts(ctx);
      ctx.report("Conflicts", !pull || conflicts === null ? "No model review service." : {
        title: pull.title, branchHead: pull.branchHead, targetHead: pull.mainHead, blockers: pull.blockers,
        total: pull.conflictsCount ?? conflicts.length,
        conflicts: conflicts.map(c => ({
          id: c.elementId, element: c.elementName ?? c.elementKind ?? "", kind: c.kind ?? "", settle: c.words,
          fields: (c.fields ?? []).map(f => f.compact ? { path: f.path, type: f.compact.type, ours: f.compact.ours, theirs: f.compact.theirs }
            : f.withheld ? { path: f.path, withheld: true } : { path: f.path, base: f.base, ours: f.ours, theirs: f.theirs }),
        })),
      });
      return;
    }
    if (!pull?.canComment || !text.trim()) throw new Error("Open a writable review and supply a message.");
    if (step === "comment") pullRequests.comment(ctx, { body: text });
    if (step === "reply") pullRequests.reply(ctx, { threadId: thread, body: text });
    if (step === "finding") pullRequests.finding(ctx, { body: text, anchor: { kind: "revision", id: String(pull.branchHead), revision: pull.branchHead } });
    if (step === "request") pullRequests.requestReview(ctx, { body: text });
  },
});
