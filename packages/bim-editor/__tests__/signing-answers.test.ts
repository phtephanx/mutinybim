import { renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import type { EditorDataAnswer, EditorSigningPort } from '@permitzip/bim-editor-host'
import { checkTotpCodeFrom, fetchSignoffEntriesFrom, fetchSigningKeysFrom, secureLatestEntryFrom, secureOutcomeWords } from '../src/contracts/bim/signing/client'
import type { SignoffEntriesResponse } from '../src/contracts/bim/signing/api'
import { attachSchema } from '../src/contracts/bim/signing/schemas'
import { SIGNING_WORDS } from '../src/contracts/bim/signing/words'
import { useAssuranceOffer } from '../src/editor/signing/useAssuranceOffer'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { createLocalDataHost, jsonAnswer } from '../src/host/local-data'

const UNREADABLE = "this page can't read the app's answer. Reload the page and check before you try again."

const ENTRY = {
  id: 'e1', seq: 7, projectId: 'p', baseModelId: 'demo', recordKind: 'merge_approved', subjectId: 's', actorUserId: 'u', payload: { note: 'ok' },
  prevHash: '', recordHash: 'ab', createdAt: '2026-12-21T00:00:00.000Z', signatureEnvelope: null, verifiedAt: null, verification: null, signableByViewer: true,
}
const LOG = { entries: [ENTRY], attachWindowMinutes: 10, keyLogs: [] } satisfies SignoffEntriesResponse

function port(answers: Partial<Record<keyof EditorSigningPort, () => Promise<EditorDataAnswer>>>): EditorSigningPort {
  const local = createLocalDataHost().signing
  if (!local) throw new Error('the local host has no signing port')
  return { ...local, ...answers }
}

let logged: jest.SpyInstance
beforeEach(() => {
  logged = jest.spyOn(console, 'error').mockImplementation(() => {})
})

describe('answers about signing are read before a decision is called signed or verified', () => {
  const verify = (attached: unknown) =>
    secureLatestEntryFrom(port({ entries: async () => jsonAnswer(LOG), attachVerification: async () => jsonAnswer(attached) }), 'p', 's', { method: 'code', grantId: 'g' })

  it('says "verified" for a real receipt', async () => {
    expect(secureOutcomeWords(await verify({ id: 'e1', seq: 7, signerKeyId: null }))).toBe('Verified with a one-time code (entry 7; not a digital signature).')
  })

  it.each([
    [{}], [null], [{ id: 'e1', seq: '7', signerKeyId: null }], ['<html>'],
    [{ id: 'another', seq: 7, signerKeyId: null }],
    [{ id: 'e1', seq: 8, signerKeyId: null }],
    [{ id: 'e1', seq: 7, signerKeyId: 'key' }],
  ])('never says "verified" for %j', async (attached) => {
    const out = await verify(attached)
    expect(out.level).toBe('recorded')
    expect(secureOutcomeWords(out)).toBe(`Recorded, not verified: Couldn't attach the verification: ${UNREADABLE}`)
  })

  it.each([{ projectId: 'other' }, { subjectId: 'other' }])('refuses a log containing an unrelated entry %j before attaching', async (scope) => {
    const entries = async () => jsonAnswer({ ...LOG, entries: [ENTRY, { ...ENTRY, ...scope }] })
    const attachVerification = jest.fn()
    const result = await secureLatestEntryFrom(port({ entries, attachVerification }), 'p', 's', { method: 'code', grantId: 'g' })
    expect(result.level).toBe('recorded')
    expect(attachVerification).not.toHaveBeenCalled()
  })

  it('requires a matching passkey receipt with a key', () => {
    const receipt = attachSchema(ENTRY, 'passkey')
    const response = { id: 'e1', seq: 7, signerKeyId: 'key' }
    expect(receipt.safeParse(response).success).toBe(true)
    for (const mismatch of [{ signerKeyId: null }, { signerKeyId: ' ' }, { seq: 8 }, { id: 'another' }]) {
      expect(receipt.safeParse({ ...response, ...mismatch }).success).toBe(false)
    }
  })

  it('names the wrong field in the console', async () => {
    await expect(fetchSignoffEntriesFrom(port({ entries: async () => jsonAnswer({ ...LOG, entries: [{ ...ENTRY, recordHash: undefined }] }) }), 'p', 's')).rejects.toThrow(`Couldn't load the sign-off entries: ${UNREADABLE}`)
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('unexpected answer'), [expect.objectContaining({ path: ['entries', 0, 'recordHash'] })])
  })

  it('keeps fields a newer server adds', async () => {
    const newer = { ...LOG, entries: [{ ...ENTRY, addedLater: 'x' }], alsoLater: 1 }
    await expect(fetchSignoffEntriesFrom(port({ entries: async () => jsonAnswer(newer) }), 'p', 's')).resolves.toEqual(newer)
  })

  it.each([400, 429])('a wrong code (%i) is an answer in words, not a failure', async (status) => {
    const refused = { ok: false, reason: 'That code is wrong.', locked: false }
    await expect(checkTotpCodeFrom(port({ checkTotp: async () => jsonAnswer(refused, status) }), '000000')).resolves.toEqual(refused)
  })

  it('a code accepted without its grant is refused', async () => {
    await expect(checkTotpCodeFrom(port({ checkTotp: async () => jsonAnswer({ ok: true }) }), '000000')).rejects.toThrow(UNREADABLE)
  })

  it("keeps the server's own words for a refusal, and says when there was no answer", async () => {
    await expect(fetchSigningKeysFrom(port({ keys: async () => jsonAnswer({ error: 'Sign in again.' }, 401) }))).rejects.toThrow('Sign in again.')
    await expect(fetchSigningKeysFrom(port({ keys: async () => jsonAnswer('<html>', 502) }))).rejects.toThrow("Couldn't load your signing keys (error 502).")
    await expect(fetchSigningKeysFrom(port({ keys: async () => { throw new TypeError('Failed to fetch') } }))).rejects.toThrow("Couldn't reach the app to load your signing keys.")
  })
})

it('the standalone app offers no signing in plain words', async () => {
  const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
  const wrapper = ({ children }: { children: ReactNode }) => createElement(EditorHostProvider, { host, children })
  const { result } = renderHook(() => useAssuranceOffer(true), { wrapper })
  await waitFor(() => expect(result.current).toEqual({ state: 'unavailable', reason: SIGNING_WORDS.noFactor }))
  expect(logged).not.toHaveBeenCalled()
  const signing = host.data.signing
  await expect(fetchSignoffEntriesFrom(signing, 'p', 's')).resolves.toMatchObject({ entries: [] })
  await expect(checkTotpCodeFrom(signing, '000000')).resolves.toMatchObject({ ok: false, reason: expect.stringContaining('Local standalone preview') })
})
