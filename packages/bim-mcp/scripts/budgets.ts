import assert from "node:assert/strict";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { REFERENCE_INDEX_LIMIT } from "../src/scripts/example-index";

export const TOOL_TOKEN_CAP = 4_300;

export function indexBudget(answer: object, used = JSON.stringify(answer).length) {
  // Attribute the key and colon to the section. Braces and commas count only in the total.
  const sections = Object.entries(answer).map(([name, value]) => ({
    name, chars: JSON.stringify({ [name]: value }).length - 2,
  })).sort((a, b) => b.chars - a.chars);
  return { used, limit: REFERENCE_INDEX_LIMIT, headroom: REFERENCE_INDEX_LIMIT - 1 - used, sections };
}

export function toolBudget(tools: readonly Tool[]) {
  const used = Math.ceil(JSON.stringify(tools).length / 4);
  const sections = tools.map(tool => ({
    name: tool.name, chars: JSON.stringify(tool).length,
    description: tool.description?.length ?? 0, schema: JSON.stringify(tool.inputSchema).length,
  })).sort((a, b) => b.chars - a.chars);
  return { used, limit: TOOL_TOKEN_CAP, headroom: TOOL_TOKEN_CAP - used, sections };
}

export function largest(sections: readonly { name: string; chars: number }[]) {
  return sections.slice(0, 5).map(s => `${s.name} (${s.chars})`).join(", ");
}

export function assertBudget(label: string, budget: ReturnType<typeof indexBudget>) {
  assert(budget.headroom >= 0,
    `${label} used ${budget.used}, over by ${-budget.headroom}. Largest sections in characters are ${largest(budget.sections)}. Run npm run reference:budget.`);
}
