/**
 * @jest-environment node
 *
 * Stacking order and portal wiring for docked sheet comparison overlays (#1496):
 * - Uses TypeScript's TSX AST (not fixed character offsets) so formatting shifts
 *   cannot hide regressions.
 * - Verifies `sheetDiffHost` sits above OrientationControls, Walk overlays,
 *   X-Ray Focus, and the linked-model loading pill, and before ResizableSideRail.
 * - Verifies the three docked review surfaces forward `sheetDiffHost`, the
 *   underlying comparison components call `createPortal(sheetOverlay, overlayHost)`,
 *   and `SheetDiffViewer` restores `pointer-events-auto` inside the
 *   `pointer-events-none` host.
 *
 * Pointer hit-testing (`elementFromPoint`), ordinary clicks, and restored 3D
 * controls are covered by the live Showcase browser checks rather than this
 * static AST test.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  isCallExpression, isJsxAttribute, isJsxOpeningElement, isJsxSelfClosingElement, isJsxSpreadAttribute,
  type JsxAttribute, type JsxOpeningElement, type JsxSelfClosingElement, type Node, type SourceFile,
} from '@typescript/native/ast'
import { API } from '@typescript/native/sync'

const api = new API()
afterAll(() => api.close())

type JsxTag = JsxOpeningElement | JsxSelfClosingElement

function parseEditorFile(rel: string): SourceFile {
  const fullPath = path.resolve(__dirname, '../src/editor', rel)
  return api.createSourceFile(fullPath, readFileSync(fullPath, 'utf8')).sourceFile
}

function walk(node: Node, visit: (node: Node) => void): void {
  visit(node)
  node.forEachChild((child) => walk(child, visit))
}

function findJsxTags(sf: SourceFile, predicate: (tag: JsxTag) => boolean): JsxTag[] {
  const found: JsxTag[] = []
  walk(sf, (node) => {
    if ((isJsxOpeningElement(node) || isJsxSelfClosingElement(node)) && predicate(node)) {
      found.push(node)
    }
  })
  return found
}

function findAttr(tag: JsxTag, name: string): JsxAttribute | undefined {
  for (const prop of tag.attributes.properties) {
    if (isJsxAttribute(prop) && prop.name.getText() === name) return prop
  }
  return undefined
}

function hasSpreadAttr(tag: JsxTag, name: string): boolean {
  for (const prop of tag.attributes.properties) {
    if (isJsxSpreadAttribute(prop) && prop.expression.getText() === name) return true
  }
  return false
}

function attrText(tag: JsxTag, name: string): string {
  const attr = findAttr(tag, name)
  if (!attr?.initializer) return ''
  return attr.initializer.getText()
}

function hasTestId(tag: JsxTag, testId: string): boolean {
  return attrText(tag, 'data-testid') === `"${testId}"`
}

function hasTagName(tag: JsxTag, name: string): boolean {
  return tag.tagName.getText() === name
}

function zIndexOfClassName(tag: JsxTag, label: string): number {
  const className = attrText(tag, 'className')
  const match = /\bz-(\d+)\b/.exec(className)
  if (!match) throw new Error(`Missing Tailwind z-index on ${label}: ${className}`)
  return Number(match[1])
}

function callsCreatePortalWith(sf: SourceFile, firstArg: string, secondArg: string): boolean {
  let matched = false
  walk(sf, (node) => {
    if (!isCallExpression(node)) return
    if (node.expression.getText(sf) !== 'createPortal') return
    if (node.arguments.length < 2) return
    if (node.arguments[0]!.getText(sf) === firstArg && node.arguments[1]!.getText(sf) === secondArg) {
      matched = true
    }
  })
  return matched
}

function expectSingleTag(tags: JsxTag[], label: string): JsxTag {
  if (tags.length !== 1) throw new Error(`Expected exactly 1 <${label}> tag, found ${tags.length}`)
  return tags[0]!
}

describe('sheetDiffHost stacking order over 3D controls (#1496)', () => {
  const surface = parseEditorFile('BuildingModelSurface.tsx')
  const orientation = parseEditorFile('orientation/OrientationControls.tsx')
  const sheetDiffViewer = parseEditorFile('branches/SheetDiffViewer.tsx')
  const visualBranchDiff = parseEditorFile('branches/VisualBranchDiff.tsx')
  const agentProposalQueue = parseEditorFile('proposals/AgentProposalQueue.tsx')
  const publishedModelReview = parseEditorFile('proposals/PublishedModelReview.tsx')

  const hostTag = expectSingleTag(
    findJsxTags(surface, (tag) => attrText(tag, 'ref') === '{setSheetDiffHost}'),
    'sheetDiffHost',
  )
  const hostZ = zIndexOfClassName(hostTag, 'sheetDiffHost')

  it('keeps sheetDiffHost pointer-transparent when empty and above the 3D controls before the side rail', () => {
    expect(attrText(hostTag, 'className')).toContain('pointer-events-none')

    const orientationRoot = expectSingleTag(
      findJsxTags(orientation, (tag) => hasTestId(tag, 'orientation-controls')),
      'orientation-controls',
    )
    const orientationZ = zIndexOfClassName(orientationRoot, 'orientation-controls')

    const overlays: ReadonlyArray<{ name: string; tag: JsxTag; z: number }> = [
      {
        name: 'OrientationControls',
        tag: expectSingleTag(findJsxTags(surface, (tag) => hasTagName(tag, 'OrientationControls')), 'OrientationControls'),
        z: orientationZ,
      },
      ...[
        'walk-drop-capture',
        'walk-drop-hud',
        'focus-isolation-hud',
        'linked-model-loading-pill',
        'walk-controls-hud',
      ].map((testId) => {
        const tag = expectSingleTag(findJsxTags(surface, (t) => hasTestId(t, testId)), testId)
        return { name: testId, tag, z: zIndexOfClassName(tag, testId) }
      }),
    ]

    for (const overlay of overlays) {
      // Must not paint over sheetDiffHost: either strictly lower z-index or same z-index earlier in DOM order.
      expect(hostZ).toBeGreaterThanOrEqual(overlay.z)
      if (hostZ === overlay.z) {
        expect(hostTag.getStart(surface)).toBeGreaterThan(overlay.tag.getStart(surface))
      }
    }

    const railTag = expectSingleTag(
      findJsxTags(surface, (tag) => hasTagName(tag, 'ResizableSideRail')),
      'ResizableSideRail',
    )
    const railZ = zIndexOfClassName(railTag, 'ResizableSideRail')
    expect(railZ).toBeGreaterThanOrEqual(hostZ)
    expect(hostTag.getStart(surface)).toBeLessThan(railTag.getStart(surface))
  })

  it('passes sheetDiffHost to all three docked review surfaces', () => {
    for (const component of ['PublishedModelReviewPanel', 'VisualBranchDiff', 'AgentProposalQueueDrawer']) {
      const tag = expectSingleTag(
        findJsxTags(surface, (t) => hasTagName(t, component)),
        component,
      )
      expect(attrText(tag, 'overlayHost')).toBe('{sheetDiffHost}')
    }
  })

  it('portals SheetDiffViewer into overlayHost and re-enables pointer events on the viewer', () => {
    const publishedDrawer = expectSingleTag(
      findJsxTags(publishedModelReview, (tag) => hasTagName(tag, 'AgentProposalQueueDrawer')),
      'PublishedModelReviewPanel -> AgentProposalQueueDrawer',
    )
    expect(hasSpreadAttr(publishedDrawer, 'props')).toBe(true)

    expect(callsCreatePortalWith(visualBranchDiff, 'sheetOverlay', 'overlayHost')).toBe(true)
    expect(callsCreatePortalWith(agentProposalQueue, 'sheetOverlay', 'overlayHost')).toBe(true)

    const viewerRoot = expectSingleTag(
      findJsxTags(sheetDiffViewer, (tag) => hasTestId(tag, 'sheet-diff-viewer')),
      'sheet-diff-viewer',
    )
    expect(attrText(viewerRoot, 'className')).toContain('pointer-events-auto')
  })
})
