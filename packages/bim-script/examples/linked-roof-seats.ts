// SPDX-License-Identifier: Apache-2.0
// Inspect stated supports, including the native unit on Showcase M-201.
// A face at a seat checks the local top only. Inspect curb bearing separately.
import { checks, defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "report",
  reads: { all: true, linked: true },
  parameters: {},
  run(ctx) {
    const hosts = ctx.model.ofKind("part").map(p => ({ id: p.id, kind: (p.host as { kind?: string } | undefined)?.kind }))
      .filter(p => p.kind === "linked" || p.kind === "slab");
    const linked = ctx.model.linkedModels().filter(m => m.source === "host" && m.elementCount > 0);
    ctx.report("Support review", {
      scope: linked.length ? "Check bounds-only links in section." : "No linked geometry loaded. Linked seats remain unverified.",
      hosts: hosts.slice(0, 20).map(p => [p.id, p.kind]),
      totalHosts: hosts.length,
    });
    if (!hosts.length) return;
    const findings = checks.clashes(ctx, {
      onlyRules: ["floating-equipment"], ids: hosts.map(p => p.id), involving: true, includeLinked: true,
    });
    ctx.report("Seat warnings", { total: findings.length, first: findings.slice(0, 20).map(f => f.message) });
  },
});
