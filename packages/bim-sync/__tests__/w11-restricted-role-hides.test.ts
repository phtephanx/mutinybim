/**
 * @jest-environment node
 *
 * Round 11 W11 (D1): a purpose that restricts reading (shop drawings,
 * submittals, operations records) hides the copy from the design's readers
 * who aren't named on it: they can't open it, it isn't in their copy list or
 * their branch list, and they can't copy it. Naming them shows it.
 *
 * Fails on round 10's code: every branch was listed to, and opened by,
 * everyone who reads its base.
 */
import { LINEAGE_RIGHTS_WORDS } from "../src/lineages";
import { admit, avery, BASE, expectLineage, riley, sam, startCopies } from "./support/w11-copies";

describe("w11-restricted-role-hides", () => {
  it("a shop copy is invisible to readers who aren't named, until they are", async () => {
    const env = await startCopies();
    const samOnDesign = await admit(env, sam, BASE);
    const shop = expectLineage(await samOnDesign.ask({ type: "lineage_create", name: "Acme shop drawings", role: "shop" }), "lineage_saved").lineage;
    const proposal = expectLineage(await samOnDesign.ask({ type: "lineage_create", name: "Open option", role: "proposal" }), "lineage_saved").lineage;
    const shopId = `${BASE}~${shop.id}`;

    await expect(admit(env, riley, shopId)).rejects.toThrow(LINEAGE_RIGHTS_WORDS.noRead);
    const rileyOnDesign = await admit(env, riley, BASE);
    expect(expectLineage(await rileyOnDesign.ask({ type: "lineage_list" }), "lineages").lineages.map((l) => l.id)).toEqual(["main", proposal.id]);
    expect(expectLineage(await rileyOnDesign.ask({ type: "lineage_create", name: "Peek", role: "proposal", from: shop.id }), "request_refused").reason).toBe(LINEAGE_RIGHTS_WORDS.noRead);
    const compared = expectLineage(await rileyOnDesign.ask({ type: "lineage_compare", a: "main", b: shop.id }), "request_refused");
    expect(compared.reason).toBe(LINEAGE_RIGHTS_WORDS.noRead);

    env.copies.grant(BASE, shop.id, riley.id, "read");
    const rileyNamed = await admit(env, riley, shopId);
    expect(rileyNamed.principal.canWrite).toBe(false);
    expect(expectLineage(await rileyNamed.ask({ type: "lineage_list" }), "lineages").lineages.map((l) => l.id)).toEqual(["main", shop.id, proposal.id]);
  });

  it("branch_list on a per-copy connection leaves out copies the person can't read", async () => {
    const env = await startCopies();
    const samOnDesign = await admit(env, sam, BASE);
    const shop = expectLineage(await samOnDesign.ask({ type: "lineage_create", name: "Acme shop", role: "shop" }), "lineage_saved").lineage;
    const rileyOnDesign = await admit(env, riley, BASE);
    const listed = await rileyOnDesign.client.request({ type: "branch_list" });
    expect(listed.type).toBe("branches");
    if (listed.type === "branches") expect(listed.branches.map((b) => b.branchId)).not.toContain(shop.id);
    const samListed = await samOnDesign.client.request({ type: "branch_list" });
    if (samListed.type === "branches") expect(samListed.branches.map((b) => b.branchId)).toContain(shop.id);
  });

  it("lists a branch started on another branch for an editor without revealing a private parent", async () => {
    const env = await startCopies();
    env.members.set(BASE, sam.id, "editor");
    const main = await admit(env, sam, BASE);
    const parent = await main.client.request({ type: "branch_create", name: "Terraces" });
    if (parent.type !== "branch_saved") throw new Error("Expected parent");
    const editor = await admit(env, sam, parent.branch.modelId);
    const child = await editor.client.request({ type: "branch_create", name: "Upper floor" });
    if (child.type !== "branch_saved") throw new Error("Expected child");
    expect(child.branch.parentBranchId).toBe(parent.branch.branchId);
    const duplicate = await editor.client.request({ type: "branch_create", name: "Upper floor" });
    expect(duplicate.type).toBe("request_refused");
    const option = expectLineage(await editor.ask({ type: "lineage_create", name: "Balconies", role: "private_option" }), "lineage_saved").lineage;
    const legacy = await main.ask({ type: "branch_list" });
    expect(legacy).toMatchObject({ type: "branches", branches: [parent.branch] });
    const privateCopy = expectLineage(await main.ask({ type: "lineage_create", name: "Private study", role: "private_option" }), "lineage_saved").lineage;
    const privatePage = await admit(env, sam, `${BASE}~${privateCopy.id}`);
    const hidden = await privatePage.client.request({ type: "branch_create", name: "Private detail" });
    if (hidden.type !== "branch_saved") throw new Error("Expected private child");
    env.copies.grant(BASE, hidden.branch.branchId, avery.id, "read");
    const other = await admit(env, avery, BASE);
    const history = await other.client.request({
      type: "history_log",
      lanes: [{ branchId: child.branch.branchId }, { branchId: hidden.branch.branchId }],
    });
    if (history.type !== "history_log_result") throw new Error("Expected history");
    expect(history.branchCommits).toEqual({ [child.branch.branchId]: [] });
    for (const page of [main, editor, other]) {
      const list = await page.client.request({ type: "branch_list" });
      if (list.type !== "branches") throw new Error("Expected branches");
      expect(list.branches).toContainEqual(child.branch);
      expect(list.branches).toContainEqual(parent.branch);
      const nestedOption = list.branches.find((b) => b.branchId === option.id);
      if (page !== other) expect(nestedOption).toMatchObject({ parentBranchId: parent.branch.branchId });
      if (page === other) {
        expect(nestedOption).toBeUndefined();
        expect(list.branches.map(b => b.branchId)).not.toContain(privateCopy.id);
        expect(list.branches.map(b => b.branchId)).not.toContain(hidden.branch.branchId);
      }
    }
  });
});
