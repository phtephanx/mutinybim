// SPDX-License-Identifier: Apache-2.0
import { instanceValueIssues, type ParamValue, type PartTypeDefinition } from "@permitzip/bim-kernel";

/** The air terminal parameters `PartBuilder.terminalParams` declares (the built-in terminals' names). */
const TERMINAL_PARAMS = new Set(["airflow", "room"]);

/**
 * Why `equipment.place` can't give a part of `def` these values, in the
 * script's words, or null when the kernel takes them (or refuses them for a
 * reason it says itself, such as a type parameter). The kernel refuses a name
 * the type doesn't declare; this says what the type takes and how to declare
 * the name, with the air terminal parameters (`airflow`, `room`) named.
 */
export function placeValueRefusal(def: PartTypeDefinition, typeId: string, values: Readonly<Record<string, ParamValue>>): string | null {
  const missing = instanceValueIssues(def, values).find((issue) => issue.code === "unknown_instance_parameter");
  if (!missing) return null;
  const name = missing.field;
  const takes = def.instanceParams.filter((p) => !p.formula).map((p) => p.name);
  const what = `${def.familyName} ${def.typeName} (${typeId})`;
  const head = `equipment.place: ${what} has no parameter "${name}"; ${takes.length > 0 ? `it takes ${takes.join(", ")}` : "it takes no values per placement"}.`;
  if (def.category === "air_terminal" && TERMINAL_PARAMS.has(name)) {
    return (
      `${head} The built-in air terminals (builtin:supply-diffuser-12@1, builtin:sidewall-register-10x6@1, builtin:wall-cap-4@1 and the rest) have airflow and room. ` +
      `For a part drawn with parts.part, call part.terminalParams({ airflow: 100 }) before part.build(): it declares airflow (CFM) and room and makes the duct neck carry the airflow; then save the type again. ` +
      (name === "airflow"
        ? `Or keep this type and give the design airflow as values: { "mechanical.airflow": 120 }, or with mechanical.connectDiffusers({ from: [{ part, cfm: 120 }], into }). `
        : "") +
      `The air-terminals-and-wall-caps example does this.`
    );
  }
  return `${head} Declare it on the part with part.instanceParam("${name}", { kind, label }) before part.build(), then save the type again.`;
}
