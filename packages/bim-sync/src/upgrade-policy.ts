import { withUpgradePolicy, withoutUpgrades, type Command, type UpgradePolicy } from "@permitzip/bim-kernel";

/**
 * Decide one command with record upgrades on edit (product decision 6):
 * gated steps run when `policy` says the peers read their shape. Undo
 * restores stored records exactly, so it never upgrades; the next edit does.
 * The sequencer (what is stored) and the client (its prediction) both decide through this.
 */
export function decideWithUpgrades<T>(command: Command, policy: UpgradePolicy, decide: () => T): T {
  // Restore the exact stored shape on undo. Readability still depends on the
  // current peers, which may have changed since the original edit.
  return withUpgradePolicy(policy, command.type === "undo" ? () => withoutUpgrades(decide) : decide);
}
