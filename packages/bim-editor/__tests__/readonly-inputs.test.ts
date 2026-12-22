/** @jest-environment node */
import { isReadonlyArray } from '@permitzip/bim-kernel'
import { proposalReview, type ProposalEvidence } from '../src/contracts/bim/merge/model'

test('checking a proposal array keeps the host contract on each row', () => {
  const parts: ProposalEvidence['parts'] = Object.freeze([{ waiting: null, approvers: [{ state: 'approved' as const }] }])
  if (!isReadonlyArray(parts)) throw new Error('Expected an array')
  // @ts-expect-error A misspelled field must not compile after checking the array.
  parts.map(part => part.approver)
  expect(proposalReview({ conflicts: [], parts })).toBe('approved')
  expect(proposalReview({ conflicts: [], parts: [{ waiting: null, approvers: [] }] })).toBe('pending')
})

test('checking a list from an unknown source does not give its entries a shape', () => {
  const input: unknown = [{ label: 'Level 1' }]
  if (!isReadonlyArray(input)) throw new Error('Expected an array')
  // @ts-expect-error An entry needs its own check before reading a field.
  input.map(entry => entry.label)
  expect(isReadonlyArray({ length: 1, 0: 'Level 1' })).toBe(false)
})
