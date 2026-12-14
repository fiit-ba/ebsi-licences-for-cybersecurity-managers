// Withdrawing a presentation: the verifier is told with the nonce it was answered for, and only
// what it holds no more is withdrawn in the wallet.
let mockStoredData: Record<string, unknown> = {}

jest.mock('react-native-keychain', () => ({
  getGenericPassword: jest.fn(async () => ({ username: 'VaccinesData', password: JSON.stringify(mockStoredData) })),
  setGenericPassword: jest.fn(async (_username: string, password: string) => {
    mockStoredData = JSON.parse(password)
    return { service: 'test' }
  }),
}))
jest.mock('@infrastructure/openid/openid.client', () => ({
  ...jest.requireActual('@infrastructure/openid/openid.client'),
  postPresentationWithdrawal: jest.fn(),
}))

import { getActionLogs, getPresentationList, savePresentation } from '@infrastructure/persistence/keychain'
import { postPresentationWithdrawal } from '@infrastructure/openid/openid.client'
import OpenIdService from '@infrastructure/openid/OpenIdService'
import { withdrawalUriOf } from '@infrastructure/openid/openid.validator'
import { issuePresentation } from './issuePresentation'
import { withdrawPresentations } from './withdrawPresentations'

const posted = postPresentationWithdrawal as jest.Mock
const URI = 'https://verifier.example/auth/withdraw_presentation'

const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
const jwt = (payload: unknown) => `${part({ alg: 'ES256', typ: 'JWT' })}.${part(payload)}.signature`
/** Keep a presentation made for `nonce` and give the id the list selects it by. */
const keep = async (id: string, nonce?: string, uri?: string) => {
  jest.advanceTimersByTime(1000)
  const licence = jwt({ vc: { type: ['VerifiableCredential', 'CybersecurityManagerLicence'] } })
  await savePresentation(jwt({ aud: 'did:ebsi:zV', nonce, vp: { id, verifiableCredential: [licence] } }), uri)
  return String((await getPresentationList()).find((presentation) => presentation.id === id)!.timestamp)
}
const left = async () => (await getPresentationList()).map(({ id }) => id).sort()

describe('withdrawing presentations', () => {
  beforeEach(() => {
    mockStoredData = {}
    posted.mockReset().mockResolvedValue({ status: 200, data: {} })
  })

  it('tells the verifier with the nonce, then marks it', async () => {
    const one = await keep('one', 'nonce-1', URI)
    await keep('two', 'nonce-2', URI)
    expect(await withdrawPresentations([one])).toEqual({ withdrawn: [one], removed: [], failed: [] })
    expect(posted.mock.calls).toEqual([[URI, 'nonce=nonce-1']])
    expect(await left()).toEqual(['two'])
    expect((await getActionLogs()).filter(({ actionType }) => actionType === 'Presentation revoked')).toHaveLength(1)
  })

  it('withdraws the whole answer at once, as the verifier does', async () => {
    const one = await keep('one', 'nonce-1', URI)
    const two = await keep('two', 'nonce-1', URI)
    expect((await withdrawPresentations([two])).withdrawn.sort()).toEqual([one, two])
    expect(posted).toHaveBeenCalledTimes(1)
    expect(await left()).toEqual([])
  })

  it('takes a verifier that knows no such presentation for one that holds nothing', async () => {
    posted.mockResolvedValue({ status: 404, data: { error: 'unknown_presentation' } })
    const one = await keep('one', 'nonce-1', URI)
    expect((await withdrawPresentations([one])).withdrawn).toEqual([one])
  })

  it.each([
    ['cannot be reached', () => Promise.reject(new Error('Network Error'))],
    ['fails', async () => ({ status: 503, data: {} })],
    ['has no such address', async () => ({ status: 404, data: 'Not Found' })],
  ])('removes from this phone a presentation whose verifier %s', async (_, answer) => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const one = await keep('one', 'nonce-1', URI)
    const two = await keep('two', 'nonce-2', URI)
    posted.mockImplementationOnce(answer)
    const done = await withdrawPresentations([one, two])
    expect(done.failed).toEqual([])
    expect([...done.withdrawn, ...done.removed].sort()).toEqual([one, two])
    expect(done.removed).toHaveLength(1)
    expect(await left()).toHaveLength(0)
    expect((await getActionLogs()).filter(({ actionType }) => actionType === 'Presentation removed')).toHaveLength(1)
    warn.mockRestore()
  })

  it('removes from this phone a presentation a verifier takes no withdrawal of, without asking it', async () => {
    const one = await keep('one', 'nonce-1')
    const two = await keep('two', undefined, URI)
    const done = await withdrawPresentations([one, two])
    expect(done).toMatchObject({ withdrawn: [], failed: [] })
    expect(done.removed.sort()).toEqual([one, two])
    expect(posted).not.toHaveBeenCalled()
    expect(await left()).toEqual([])
  })
})

describe('the address for a withdrawal', () => {
  const of = (presentation_withdrawal_uri: unknown) =>
    withdrawalUriOf({
      response_uri: 'https://verifier.example/auth/direct_post',
      presentation_withdrawal_uri: presentation_withdrawal_uri as string,
    })

  it('is taken only at the origin the presentation goes to', () => {
    expect(of(URI)).toBe(URI)
    for (const other of [
      undefined,
      { uri: URI },
      '/auth/withdraw_presentation',
      'https://other.example/withdraw',
      'http://verifier.example/auth/withdraw_presentation',
      'https://verifier.example:8443/withdraw',
      'https://verifier.example@other.example/withdraw',
      'https://',
    ])
      expect(of(other)).toBeUndefined()
  })

  it('decides what the holder is told before sharing', async () => {
    const request = {
      client_id: 'decentralized_identifier:did:ebsi:zVerifier',
      nonce: 'n-1',
      response_uri: 'https://verifier.example/auth/direct_post',
      dcql_query: { credentials: [{ id: 'q' }] },
    }
    jest.spyOn(OpenIdService, 'sendPresentationError').mockResolvedValue(true)
    for (const [uri, withdrawable] of [
      [URI, true],
      ['https://other.example/withdraw', false],
      [undefined, false],
    ] as const) {
      const asked = jest.spyOn(OpenIdService, 'getPresentationRequest')
      asked.mockResolvedValue({ ...request, presentation_withdrawal_uri: uri } as any)
      const showModal = jest.fn((props: any) => props.onCancel())
      await expect(issuePresentation('openid4vp://?x', { t: (key: string) => key, showModal })).rejects.toThrow()
      expect(showModal.mock.calls[0][0].modalProps.withdrawable).toBe(withdrawable)
    }
  })
})
