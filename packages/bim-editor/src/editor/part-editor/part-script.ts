import { MAX_SCRIPT_SOURCE_CHARS } from '@permitzip/bim-library'
import { isSolidProgramModel, partTypeDefinitionSchema, partTypeIssues, partConnectorServiceProblems, sizeNameCollision, type PartTypeDefinition as Definition } from '@permitzip/bim-kernel'
import { editableInPartEditor } from './draft'

// The wrapper is deliberately constant. The browser reads only the JSON
// between the two exact delimiters. The kit runner executes exported files.
const before = `import { defineScript, type ScriptContext } from "@permitzip/bim-script";

// Edit this JSON definition. Lengths are in millimetres.
const definition: Parameters<ScriptContext["parts"]["define"]>[1] = `
const after = `;

export default defineScript({
  kind: "part",
  reads: {},
  parameters: {},
  run(ctx) {
    ctx.parts.define("part", definition);
  }
});`

export function partScript(def: Definition): string | null {
  const pretty = before + JSON.stringify(def, null, 2) + after
  if (pretty.length <= MAX_SCRIPT_SOURCE_CHARS) return pretty
  const compact = before + JSON.stringify(def) + after
  return compact.length <= MAX_SCRIPT_SOURCE_CHARS ? compact : null
}

export function isCustomProgram(text: string) {
  const source = text.trim().replaceAll('\r\n', '\n')
  return source !== '' && !source.startsWith('{') && !(source.startsWith(before) && source.endsWith(after))
}

export const fileLimit = 4 * 1024 * 1024
export type Convert = (d: Definition) => Definition | string

// Zod strips unrecognized keys. Refuse a newer schema instead of silently
// losing features on import. Check nested objects as well as the top level.
function checkFields(raw: unknown, parsed: unknown, path = '') {
  if (!raw || typeof raw !== 'object') return
  for (const [key, value] of Object.entries(raw)) {
    if (!parsed || typeof parsed !== 'object' || !Object.hasOwn(parsed, key)) {
      throw new Error('Unrecognized field ' + path + key + '. Check the file version.')
    }
    checkFields(value, (parsed as Record<string, unknown>)[key], path + key + '.')
  }
}

function readSource(text: string): unknown {
  if (text.length > fileLimit) throw new Error('Choose a part file under 4 MB.')
  const source = text.trim().replaceAll('\r\n', '\n')
  const literal = source.startsWith(before) && source.endsWith(after) ? source.slice(before.length, -after.length) : source
  if (!literal.trimStart().startsWith('{')) throw new Error('Open an exported part script or its JSON definition. Run other scripts with the MutinyBIM script runner.')
  try {
    return JSON.parse(literal, (key, value: unknown) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') throw new Error('Invalid key')
      return value
    })
  } catch {
    throw new Error('Check the JSON for missing quotes, brackets or commas. Only the part definition can change.')
  }
}

// The command-line runner writes the output itself. A host can wrap the
// same output in {ok: true, output}. Neither form is executable here.
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function runnerTypes(value: unknown) {
  const output = record(value) && value.ok === true ? value.output : value
  if (!record(output) || output.kind !== 'part_types') return
  if (!Array.isArray(output.types) || !output.types.length || output.types.length > 200) {
    throw new Error('Choose runner output with 1 to 200 part types.')
  }
  return output.types.map((row: unknown) => {
    if (!record(row) || typeof row.typeId !== 'string' || !row.typeId.trim() || !record(row.definition)) {
      throw new Error('Each part in the runner output needs a type ID and definition.')
    }
    const { familyName, typeName } = row.definition
    const label = [familyName, typeName, row.typeId].filter(v => typeof v === 'string').join(' · ')
    return { label, definition: row.definition }
  })
}

export function runnerTypeLabels(text: string) {
  return runnerTypes(readSource(text))?.map(row => row.label) ?? []
}

function decode(text: string, index: number) {
  const payload = readSource(text)
  const types = runnerTypes(payload)
  const raw = types ? types[index]?.definition : payload
  const result = partTypeDefinitionSchema.safeParse(raw)
  if (!result.success) {
    const issue = result.error.issues[0]!
    throw new Error(issue.path.join(' · ') + ' — ' + issue.message)
  }
  checkFields(raw, result.data)
  return result.data
}

export function reviewPartScript(text: string, current: Definition, convert?: Convert, index = 0) {
  if (current.source.kind === 'script') throw new Error('Open an editable copy to change this script-owned part.')
  let next = decode(text, index)
  const blank = current.source.kind === 'builtin' && current.source.libraryVersion === 'part-editor' &&
    !!current.model && !current.model.features.length && !current.model.sketches.length && !current.geometry.length
  const copy = next.source.kind === 'script' || !!(blank && next.model && isSolidProgramModel(next.model) && !editableInPartEditor(next))
  if (!blank && JSON.stringify(partTypeDefinitionSchema.shape.source.parse(current.source)) !== JSON.stringify(next.source)) {
    throw new Error('This file comes from a different source. Open it in a new, empty part to keep the current source intact.')
  }
  if (next.visualAsset?.uri && next.visualAsset.uri !== current.visualAsset?.uri) {
    throw new Error('Attach the new 3D asset separately. Imported files cannot load a different asset.')
  }
  if (copy) next = { ...next, source: current.source }
  const converted = !!current.model && !next.model
  if (converted && convert) {
    const result = convert(next)
    if (typeof result === 'string') throw new Error(result)
    next = result
  }
  if (!!next.model !== !!current.model) throw new Error('Open this file in ' + (next.model ? 'a new modeled part.' : 'the catalog part editor.'))
  if (current.model && next.model) {
    const collision = sizeNameCollision(next.model.types)
    if (collision) throw new Error(collision)
    // The kit produces one size with no table rows. Expose that size in
    // Parameters immediately, just as opening an editable library copy does.
    const types = copy && !next.model.types.length ? [{ name: next.typeName, values: { ...next.typeValues } }] : next.model.types
    next = { ...next, model: { ...next.model, id: current.model.id, types } }
    if (!editableInPartEditor(next)) throw new Error('Use the script runner to edit this kind of model.')
  }
  const issue = partTypeIssues(next)[0] ?? partConnectorServiceProblems(next)[0]
  if (issue) throw new Error(issue.message)
  return { next, copy, converted }
}
