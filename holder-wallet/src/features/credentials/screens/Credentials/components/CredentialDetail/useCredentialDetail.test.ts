// What a licence card shows, from each form a licence is kept in, and its standing checked again
// when the holder opens it.
import { act, renderHook } from '@testing-library/react-native'
import { base64url } from 'jose'
import { currentStoredStatus } from '@infrastructure/openid/checkRevocation'
import { markItemStatus } from '@infrastructure/persistence/keychain'
import { credentialTypeName } from '@shared/utils/labels'
import useCredentialDetail from './useCredentialDetail'

jest.mock('@infrastructure/openid/checkRevocation', () => ({ currentStoredStatus: jest.fn(async () => undefined) }))
jest.mock('@infrastructure/persistence/keychain', () => ({ markItemStatus: jest.fn(async () => undefined) }))

const TYPES = ['VerifiableCredential', 'VerifiableAttestation', 'CybersecurityManagerLicence']
const vc = {
  type: TYPES,
  issuer: 'did:ebsi:zTi',
  issuanceDate: '2026-01-01T00:00:00Z',
  expirationDate: '2099-01-01T00:00:00Z',
  credentialSubject: { licenceNumber: 'SK-CSM-1' },
}
const LICENCE = [credentialTypeName('CybersecurityManagerLicence')]
const jwtOf = (payload: object) =>
  `${base64url.encode(JSON.stringify({ alg: 'ES256' }))}.${base64url.encode(JSON.stringify(payload))}.c2ln`
const detail = (props: Record<string, any>) =>
  renderHook((current: Record<string, any>) => useCredentialDetail({ issuer: 'did:ebsi:zTi', ...current } as any), {
    initialProps: props,
  })

describe("a licence card's details", () => {
  it('reads a licence kept as a JWT, an SD-JWT, JSON or an object', () => {
    for (const credential of [jwtOf({ vc }), `${jwtOf({ vc })}~`, JSON.stringify({ data: vc }), { payload: { vc } }]) {
      const { result } = detail({ credential })
      expect(result.current.reference).toBe('SK-CSM-1')
      expect(result.current.displayCredentialType).toEqual(LICENCE)
      expect(result.current.trustedFramework).toBe('Ebsi')
      expect(result.current.isExpired).toBe(false)
    }
  })

  it('shows nothing it cannot read, and logs why', () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = detail({ credential: '{not json', issuer: 'did:unknown:x' })
    expect(error).toHaveBeenCalledTimes(1)
    error.mockRestore()
    expect(result.current.credential).toBeNull()
    expect(result.current.displayCredentialType).toHaveLength(1)
    expect(result.current.displayCredentialType).not.toEqual(LICENCE)
    expect(result.current.reference).toBeUndefined()
    expect(result.current.formattedIssueDate).toBe('NOT_AVAILABLE')
    expect(result.current.formattedExpDate).toBe('NEVER')
    expect(result.current.trustedFramework).toBe('Unknown')
  })

  it('names the framework of the issuer however the licence gives it', () => {
    const named = (issuer: unknown) => detail({ credential: { ...vc, issuer } }).result.current.trustedFramework
    expect(named({ id: 'did:ala:quor:epic:x' })).toMatch(/^Alastria epic$/i)
    expect(named(undefined)).toBe('Ebsi')
  })

  it('needs the holder’s attention for a licence past its date', () => {
    const { result } = detail({
      credential: {
        ...vc,
        type: 'CybersecurityManagerLicence',
        expirationDate: undefined,
        validUntil: '2001-01-01T00:00:00Z',
      },
    })
    expect(result.current.isExpired).toBe(true)
    expect(result.current.needsAttention).toBe(true)
    expect(result.current.displayCredentialType).toEqual(LICENCE)
  })

  it('reads a registration number as the reference, and nothing that is not one', () => {
    const reference = (credentialSubject: unknown) =>
      detail({ credential: { ...vc, credentialSubject } }).result.current.reference
    expect(reference({ registrationNumber: 42 })).toBe('42')
    expect(reference({ licenceNumber: '', registrationNumber: { no: 1 } })).toBeUndefined()
    expect(reference('subject')).toBeUndefined()
  })
})

describe('opening a licence card', () => {
  beforeEach(() => jest.clearAllMocks())

  it('checks its standing again and keeps what it found', async () => {
    ;(currentStoredStatus as jest.Mock).mockResolvedValueOnce('Suspended')
    const timestamp = new Date()
    const { result } = detail({ credential: jwtOf({ vc }), status: 'Valid', timestamp })
    await act(async () => result.current.handlePress())
    expect(markItemStatus).toHaveBeenCalledWith(timestamp, 'credential', 'Suspended')
    expect(result.current.currentStatus).toBe('Suspended')
    expect(result.current.needsAttention).toBe(true)
    expect(result.current.loading).toBe(false)
    // Closing it asks nothing.
    await act(async () => result.current.handlePress())
    expect(result.current.expanded).toBe(false)
    expect(currentStoredStatus).toHaveBeenCalledTimes(1)
  })

  it('does not ask again about a revoked licence, and shows what it had when the check fails', async () => {
    const revoked = detail({ credential: jwtOf({ vc }), status: 'Revoked' })
    await act(async () => revoked.result.current.handlePress())
    expect(currentStoredStatus).not.toHaveBeenCalled()
    ;(currentStoredStatus as jest.Mock).mockRejectedValueOnce(new Error('offline'))
    const { result, rerender } = detail({ credential: jwtOf({ vc }), status: 'Valid' })
    await act(async () => result.current.handlePress())
    expect(result.current.currentStatus).toBe('Valid')
    expect(result.current.loading).toBe(false)
    // A new status from the list replaces it.
    rerender({ credential: jwtOf({ vc }), status: 'Revoked' })
    expect(result.current.currentStatus).toBe('Revoked')
  })
})
