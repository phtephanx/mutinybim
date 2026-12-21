import { copyOfShowcase } from "@permitzip/bim-first-party/seed";
import type { ModelState } from "@permitzip/bim-kernel";

/** Construct the full campus once per suite, in a hook rather than inside a
 * test's timeout. Each call is a detached copy (copyOfShowcase), so every host
 * has independent records, revisions, approvals and private notes. No mesh,
 * connector or route is omitted. */
export function withShowcaseFixture(): (modelId?: string) => ModelState {
  beforeAll(() => { copyOfShowcase(); });
  return (modelId = "showcase-demo") => copyOfShowcase(modelId);
}
