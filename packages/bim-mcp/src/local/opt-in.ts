import { installOptInPacks } from "@permitzip/bim-editor/contracts/building-model/installed-packs";
import { FIRST_PARTY_ADDONS } from "@permitzip/bim-first-party";
import { OPT_IN_ADDONS_ENV, checkOptInList, optInAddOnNames, optInProbeEntry, type OptInProbeEntry, type Pack } from "@permitzip/bim-kernel/packs";

/** The packages `MUTINYBIM_OPT_IN_ADDONS` lists, loaded and checked; none when it lists none. Throws in plain words on a bad list. */
export async function loadLocalOptInAddOns(): Promise<readonly Pack[]> {
  const names = optInAddOnNames(process.env);
  if (!names.length) return [];
  const entries: OptInProbeEntry[] = [];
  const packs: Pack[] = [];
  for (const name of names) {
    try {
      const loaded: unknown = await import(name);
      const addOnPack = typeof loaded === "object" && loaded !== null && "addOnPack" in loaded ? loaded.addOnPack : undefined;
      const entry = optInProbeEntry(name, { addOnPack });
      entries.push(entry);
      // The kernel checks the export shape here and the full list before any pack is installed.
      if (entry.hasPack) packs.push(addOnPack as Pack);
    } catch (err) {
      entries.push({ package: name, loadError: err instanceof Error ? err.message : String(err) });
    }
  }
  const { problems } = checkOptInList({ firstPartyIds: FIRST_PARTY_ADDONS.map((p) => p.manifest.id), entries });
  if (problems.length) throw new Error(`Cannot start with ${OPT_IN_ADDONS_ENV}: ${problems.join("; ")}. Correct the listed packages and restart.`);
  return packs;
}

/** Only the local hosts (the CLI, the dev server) load packages. The editor contract takes the resulting pack objects. */
export async function installLocalOptInAddOns(): Promise<(() => void) | undefined> {
  const packs = await loadLocalOptInAddOns();
  if (!packs.length) return;
  // Available to models that pin them, through the binder only: never the host's installed list, so no tool is added.
  return installOptInPacks(packs);
}
