import { KIT_EXAMPLE_SOURCES } from "./examples.generated";

/** Both the catalogue and the function reference require a runnable source. */
export function kitExampleSource(name: string): string {
  const source = KIT_EXAMPLE_SOURCES[name];
  if (typeof source !== "string" || !source) throw new Error("Missing BIMScript example: " + name + ". Run node packages/bim-script/scripts/write-examples.mjs.");
  return source;
}
