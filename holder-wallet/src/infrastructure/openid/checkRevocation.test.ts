// A held licence's standing: from its record on the licence registry (a registry
// licence), or from StatusList2021 lists (an older one); and what the wallet stores
// of it. An unreadable answer is "unknown", never "revoked".
import { gzipSync } from 'zlib'
import { base64url } from 'jose'
import {
  readLicenceStatus,
  recordDiffers,
  statusKeyOfCredential,
  trustLedgerEntry,
  UntrustedRegistry,
} from '@infrastructure/ledger'
import { getEthAddressFromExtenderPublicKey } from '@infrastructure/crypto/legacyCrypto'
import { getCredentialsList, markItemStatus } from '@infrastructure/persistence/keychain'
import {
  checkCredentialStatus,
  checkLicenceStatus,
  checkRevocationStatus,
  currentStoredStatus,
  refreshStoredStatuses,
} from './checkRevocation'

jest.mock('@infrastructure/ledger', () => ({
  ...jest.requireActual('@infrastructure/ledger'),
  trustLedgerEntry: jest.fn(),
  readLicenceStatus: jest.fn(),
  recordDiffers: jest.fn(() => []),
  statusKeyOfCredential: jest.fn(() => '0x' + 'ab'.repeat(32)),
}))
jest.mock('@infrastructure/exchange/verify', () => ({ issuerTaoOf: jest.fn(async () => 'did:ebsi:zTao') }))
jest.mock('@infrastructure/crypto/legacyCrypto', () => ({
  ...jest.requireActual('@infrastructure/crypto/legacyCrypto'),
  getEthAddressFromExtenderPublicKey: jest.fn(() => ''),
}))
jest.mock('@infrastructure/persistence/keychain', () => ({
  getCredentialsList: jest.fn(async () => []),
  markItemStatus: jest.fn(async () => undefined),
}))

const fetchMock = jest.fn()
;(global as any).fetch = fetchMock
const read = readLicenceStatus as jest.Mock
const trust = trustLedgerEntry as jest.Mock

const ISSUER = 'did:ebsi:zIssuer'
const LIST = 'https://issuer.example/status/1'
const segment = (value: unknown) => base64url.encode(JSON.stringify(value))
const jwt = (payload: unknown) => `${segment({ alg: 'ES256', typ: 'JWT' })}.${segment(payload)}.c2ln`

/** A gzip'd bitstring of 16 bits with these set, as StatusList2021 encodes it. */
const encodedList = (...set: number[]) => {
  const bytes = Buffer.alloc(2)
  for (const index of set) bytes[Math.floor(index / 8)] |= 0x80 >> (index % 8)
  return gzipSync(Uint8Array.from(bytes)).toString('base64')
}

const statusList = (subject: Record<string, unknown> = {}, vc: Record<string, unknown> = {}) =>
  jwt({
    vc: {
      issuer: ISSUER,
      validFrom: '2020-01-01T00:00:00Z',
      validUntil: '2099-01-01T00:00:00Z',
      credentialSubject: { statusPurpose: 'revocation', encodedList: encodedList(3), ...subject },
      ...vc,
    },
  })

const entry = (overrides: Record<string, unknown> = {}) => ({
  type: 'StatusList2021Entry',
  statusPurpose: 'revocation',
  statusListIndex: '3',
  statusListCredential: LIST,
  ...overrides,
})

const serving = (body: string, status = 200) => fetchMock.mockResolvedValue({ status, text: async () => body })
const check = (status: unknown) => checkCredentialStatus({ issuer: ISSUER, credentialStatus: status })

beforeEach(() => {
  jest.clearAllMocks()
  serving(statusList())
})

describe('StatusList2021 entries', () => {
  it('counts a credential without status entries as valid', async () => {
    await expect(checkCredentialStatus({ issuer: ISSUER })).resolves.toEqual({ valid: true, state: 'valid' })
  })

  it('reads a set bit as revoked or suspended by the entry’s purpose, and a clear one as valid', async () => {
    await expect(check(entry())).resolves.toEqual({ valid: false, state: 'revoked' })
    serving(statusList({ statusPurpose: 'suspension' }))
    await expect(check(entry({ statusPurpose: 'suspension' }))).resolves.toEqual({ valid: false, state: 'suspended' })
    await expect(check(entry({ statusPurpose: 'suspension', statusListIndex: '4' }))).resolves.toEqual({
      valid: true,
      state: 'valid',
    })
    expect(fetchMock).toHaveBeenCalledWith(LIST, expect.objectContaining({ cache: 'no-store' }))
  })

  it('accepts a list sent as a JSON string', async () => {
    serving(`"${statusList()}"\n`)
    await expect(check(entry())).resolves.toEqual({ valid: false, state: 'revoked' })
  })

  it('reports the most severe of several entries, and downloads a shared list once', async () => {
    const cache = new Map()
    serving(statusList({ statusPurpose: undefined }))
    const vc = {
      issuer: ISSUER,
      credentialStatus: [
        entry({ statusPurpose: 'suspension', statusListIndex: '1' }),
        entry({ statusListIndex: '3' }),
        entry({ type: 'BitstringStatusListEntry' }),
      ],
    }
    await expect(checkCredentialStatus(vc, undefined, cache)).resolves.toEqual({ valid: false, state: 'revoked' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    [
      'an entry of another type',
      entry({ type: 'BitstringStatusListEntry' }),
      undefined,
      /Unsupported credential status/,
    ],
    ['another purpose', entry({ statusPurpose: 'message' }), undefined, /Unsupported status purpose/],
    ['no list', entry({ statusListCredential: undefined }), undefined, /missing statusListCredential/],
    ['an unreachable list', entry(), 'offline', /offline/],
    ['a refused download', entry(), [404], /HTTP 404/],
    ['a list that is no JWT', entry(), ['not a jwt'], /could not be decoded/],
    ['a list without a VC', entry(), [jwt({ sub: 'x' })], /no VC payload/],
    ['another issuer’s list', entry(), [statusList({}, { issuer: 'did:ebsi:zOther' })], /issuer does not match/],
    ['a list not valid yet', entry(), [statusList({}, { validFrom: '2099-01-01T00:00:00Z' })], /not yet valid/],
    ['an expired list', entry(), [statusList({}, { validUntil: '2020-01-02T00:00:00Z' })], /expired/],
    ['a list of another purpose', entry(), [statusList({ statusPurpose: 'suspension' })], /declares purpose/],
    ['a list without bits', entry(), [statusList({ encodedList: undefined })], /no encodedList/],
    ['a list that is not gzip', entry(), [statusList({ encodedList: 'AAAA' })], /could not be decoded/],
    ['an index past the list', entry({ statusListIndex: '16' }), undefined, /out of range/],
    ['a negative index', entry({ statusListIndex: '-1' }), undefined, /out of range/],
  ])('reports %s as unknown', async (_name, status, served, error) => {
    if (served === 'offline') fetchMock.mockRejectedValue(new Error('offline'))
    else if (Array.isArray(served)) {
      if (typeof served[0] === 'number') serving('', served[0])
      else serving(served[0] as string)
    }
    await expect(check(status)).resolves.toEqual({
      valid: false,
      state: 'unknown',
      error: expect.stringMatching(error),
    })
  })

  it('takes issuanceDate and expirationDate as the list’s window, and ignores dates it cannot read', async () => {
    serving(statusList({}, { validFrom: undefined, issuanceDate: 'soon', validUntil: undefined, expirationDate: 'x' }))
    await expect(check(entry())).resolves.toEqual({ valid: false, state: 'revoked' })
  })
})

describe('a registry licence’s record', () => {
  const vc = {
    issuer: ISSUER,
    credentialStatus: { type: 'PlrLedgerStatusEntry', contract: '0x' + 'cc'.repeat(20), chainId: 1337 },
  }
  const record = (overrides: Record<string, unknown> = {}) => ({
    standing: 'valid',
    issuerAccreditation: 'accredited',
    valid: true,
    ...overrides,
  })

  it('is valid only when the record is the licence’s own, valid, and its TI accredited', async () => {
    read.mockResolvedValue(record())
    await expect(checkLicenceStatus(vc, undefined, undefined, 'token')).resolves.toEqual({
      valid: true,
      state: 'valid',
    })
    expect(trust).toHaveBeenCalledWith(vc.credentialStatus, 'did:ebsi:zTao', undefined)
  })

  it.each([
    [{ standing: 'revoked' }, { valid: false, state: 'revoked' }],
    [{ standing: 'suspended' }, { valid: false, state: 'suspended' }],
    [{ standing: 'none' }, expect.objectContaining({ state: 'unknown', error: 'Not recorded yet' })],
    [{ issuerAccreditation: 'not_accredited' }, expect.objectContaining({ error: expect.stringMatching(/no longer/) })],
    [{ issuerAccreditation: 'unknown' }, expect.objectContaining({ error: expect.stringMatching(/could not be/) })],
    [{ valid: false }, expect.objectContaining({ error: expect.stringMatching(/does not count it as valid/) })],
  ])('reads %j', async (overrides, expected) => {
    read.mockResolvedValue(record(overrides))
    await expect(checkLicenceStatus(vc, undefined, undefined, 'token')).resolves.toEqual(expected)
  })

  it('does not trust a record that is not the licence’s own', async () => {
    read.mockResolvedValue(record())
    ;(recordDiffers as jest.Mock).mockReturnValueOnce(['hash', 'validUntil'])
    await expect(checkLicenceStatus(vc, undefined, undefined, 'token')).resolves.toEqual(
      expect.objectContaining({ state: 'unknown', error: "The record is not the licence's own (hash, validUntil)" }),
    )
  })

  it('knows nothing when the registry is untrusted, unreachable, or the record cannot be found', async () => {
    trust.mockRejectedValueOnce(new UntrustedRegistry('Another registry'))
    await expect(checkLicenceStatus(vc, undefined, undefined, 'token')).resolves.toEqual(
      expect.objectContaining({ error: 'Another registry' }),
    )
    trust.mockRejectedValueOnce(new Error('timeout'))
    await expect(checkLicenceStatus(vc, undefined, undefined, 'token')).resolves.toEqual(
      expect.objectContaining({ error: 'The licence registry could not be checked' }),
    )
    await expect(checkLicenceStatus(vc)).resolves.toEqual(
      expect.objectContaining({ error: 'The licence has no record key' }),
    )
    ;(statusKeyOfCredential as jest.Mock).mockReturnValueOnce(undefined)
    await expect(checkLicenceStatus(vc, undefined, undefined, 'token')).resolves.toEqual(
      expect.objectContaining({ error: 'The licence has no record key' }),
    )
    read.mockRejectedValueOnce(new Error('rpc down'))
    await expect(checkLicenceStatus(vc, undefined, undefined, 'token')).resolves.toEqual(
      expect.objectContaining({ error: 'rpc down' }),
    )
    read.mockRejectedValueOnce({})
    await expect(checkLicenceStatus(vc, undefined, undefined, 'token')).resolves.toEqual(
      expect.objectContaining({ error: 'The ledger could not be read' }),
    )
  })

  it('falls back to status lists for a licence without a registry entry', async () => {
    await expect(checkLicenceStatus({ issuer: ISSUER, credentialStatus: entry() })).resolves.toEqual({
      valid: false,
      state: 'revoked',
    })
  })
})

describe('checkRevocationStatus', () => {
  const token = (issuer: string, credentialStatus?: unknown) => jwt({ iss: issuer, vc: { issuer, credentialStatus } })

  it('checks an EBSI or did:key licence, and refuses a DID method it does not know', async () => {
    await expect(checkRevocationStatus(`${token('did:ebsi:zIssuer', entry())}~disclosure~`)).resolves.toEqual({
      valid: false,
      state: 'revoked',
    })
    await expect(checkRevocationStatus(token('did:web:issuer.example'))).rejects.toThrow('ERROR_UNKNOWN_FRAMEWORK')
  })

  it('needs an owner to check a legacy Alastria credential', async () => {
    await expect(checkRevocationStatus(token('did:epic:zIssuer'))).resolves.toBeUndefined()
    expect(getEthAddressFromExtenderPublicKey).toHaveBeenCalledWith('did:epic:zIssuer')
  })
})

describe('the status the wallet stores', () => {
  const token = (credentialStatus?: unknown) => jwt({ iss: ISSUER, vc: { issuer: ISSUER, credentialStatus } })

  it('stores what was established, and nothing when it was not', async () => {
    await expect(currentStoredStatus(token(entry()))).resolves.toBe('Revoked')
    serving(statusList({ statusPurpose: 'suspension' }))
    await expect(currentStoredStatus(token(entry({ statusPurpose: 'suspension' })))).resolves.toBe('Suspended')
    await expect(currentStoredStatus(token())).resolves.toBe('Active')
    serving('', 503)
    await expect(currentStoredStatus(token(entry()))).resolves.toBeUndefined()
    await expect(currentStoredStatus('not a token')).resolves.toBeUndefined()
  })

  it('gives up after its time limit', async () => {
    fetchMock.mockImplementation(() => new Promise(() => undefined))
    const pending = currentStoredStatus(token(entry()), 1000)
    jest.advanceTimersByTime(1000)
    await expect(pending).resolves.toBeUndefined()
  })

  it('runs one refresh at a time, and another after it when asked', async () => {
    ;(getCredentialsList as jest.Mock).mockResolvedValue([
      { credential: token(entry()), status: 'Active', timestamp: new Date(1) },
      { credential: token(), status: 'Revoked', timestamp: new Date(2) },
      { credential: { header: {} }, status: 'Active', timestamp: new Date(3) },
    ])
    const first = refreshStoredStatuses()
    expect(refreshStoredStatuses()).toBe(first)
    const again = refreshStoredStatuses({ forceAfterCurrent: true })
    await expect(first).resolves.toEqual({ checked: 1, unchecked: 0 })
    await expect(again).resolves.toEqual({ checked: 1, unchecked: 0 })
    expect(getCredentialsList).toHaveBeenCalledTimes(2)
    expect(markItemStatus).toHaveBeenCalledWith(new Date(1), 'credential', 'Revoked')
  })

  it('runs the next refresh also when the current one failed', async () => {
    ;(getCredentialsList as jest.Mock).mockRejectedValueOnce(new Error('locked')).mockResolvedValueOnce([])
    const first = refreshStoredStatuses()
    const again = refreshStoredStatuses({ forceAfterCurrent: true })
    await expect(first).rejects.toThrow('locked')
    await expect(again).resolves.toEqual({ checked: 0, unchecked: 0 })
  })
})
