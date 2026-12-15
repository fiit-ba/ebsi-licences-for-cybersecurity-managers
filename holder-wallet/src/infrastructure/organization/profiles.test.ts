// The two profiles on one device - the licence holder's wallet and the organization's -
// which one opens, the organization's PIN and history, and the back office's refusals.
import axios from 'axios'
import * as Keychain from 'react-native-keychain'
import LocalStorageService, { STORAGE_KEYS } from '@infrastructure/storage'
import {
  OrgSession,
  activeProfile,
  addOrganizationLog,
  anyProfileExists,
  checkOrganizationPin,
  checkStanding,
  createOrganizationProfile,
  currentOrganization,
  deleteOrganizationProfile,
  hasOrganizationProfile,
  issueLicence,
  licenceScheme,
  openProfile,
  organizationLogs,
  pendingOrganization,
  profileExists,
  register,
  restoreOrganization,
  setActiveProfile,
  setPendingOrganization,
  signIn,
} from './OrganizationService'
import { readOrganizationProfile, writeOrganizationProfile } from './organizationProfile.repository'
import { equalPinHashes } from './organizationPin.adapter'

let mockKeychain: Record<string, string> = {}
jest.mock('react-native-keychain', () => ({
  getGenericPassword: jest.fn(async ({ service }: { service: string }) =>
    mockKeychain[service] ? { username: 'u', password: mockKeychain[service] } : false,
  ),
  setGenericPassword: jest.fn(async (_username: string, password: string, { service }: { service: string }) => {
    mockKeychain[service] = password
    return { service }
  }),
  resetGenericPassword: jest.fn(async ({ service }: { service: string }) => {
    delete mockKeychain[service]
    return true
  }),
}))
jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn(), get: jest.fn() } }))
jest.mock('@infrastructure/config/Backoffice', () => ({
  TIMEOUT_MS: 1000,
  backofficeUrl: () => 'http://backoffice.test',
}))

const NOW = new Date('2026-12-15T10:00:00.000Z').getTime()
const mocked = axios as unknown as { post: jest.Mock; get: jest.Mock }
const token = () => {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${part({ alg: 'HS256' })}.${part({ exp: Math.floor(NOW / 1000) + 900 })}.signature`
}
const refused = (status: number, data?: object) => ({ response: { status, data } })
const caught = (promise: Promise<unknown>): Promise<any> => promise.catch((error) => error)

const signsIn = (me: Record<string, unknown> | null) => {
  mocked.post.mockResolvedValueOnce({ data: { access: token() } })
  mocked.get.mockResolvedValueOnce({ data: me })
}
const ISSUER = { username: 'certorg', roles: ['plr_issuer'], organization: 'CertOrg' }

/** The organization's profile on this device, created with PIN 1357, and signed in. */
const withProfile = async () => {
  signsIn(ISSUER)
  setPendingOrganization(await signIn('certorg', 'secret'))
  await createOrganizationProfile('1357')
}

beforeEach(async () => {
  mockKeychain = {}
  mocked.post.mockReset()
  mocked.get.mockReset()
  jest.setSystemTime(NOW)
  await LocalStorageService.clearAll()
  await deleteOrganizationProfile()
  await setActiveProfile('holder')
})

describe('which profile opens', () => {
  it('opens the holder’s wallet when there is no organization’s profile', async () => {
    await LocalStorageService.storeData('plr.profile', 'organization')
    expect(await restoreOrganization()).toBeNull()
    expect(activeProfile()).toBe('holder')
    expect(await anyProfileExists()).toBe(false)
  })

  it('opens the organization’s profile it was left on', async () => {
    await withProfile()
    await restoreOrganization()
    expect(activeProfile()).toBe('organization')
    expect(currentOrganization()).toEqual(expect.objectContaining({ username: 'certorg', organization: 'CertOrg' }))
  })

  it('opens the organization’s profile when there is no holder’s wallet', async () => {
    await withProfile()
    await setActiveProfile('holder')
    expect(OrgSession.token()).toBeNull()
    await restoreOrganization()
    expect(activeProfile()).toBe('organization')
  })

  it('opens the holder’s wallet when both exist and it was left on it', async () => {
    await withProfile()
    await LocalStorageService.storeBool(STORAGE_KEYS.IS_WALLET_CREATED, true)
    await setActiveProfile('holder')
    await restoreOrganization()
    expect(activeProfile()).toBe('holder')
    expect(currentOrganization()).toBeNull()
    expect(await anyProfileExists()).toBe(true)
  })

  it('reads an unreadable keychain or setting as nothing stored', async () => {
    await withProfile()
    jest.mocked(Keychain.getGenericPassword).mockRejectedValueOnce(new Error('locked'))
    const getData = jest.spyOn(LocalStorageService, 'getData').mockRejectedValueOnce(new Error('busy'))
    expect(await restoreOrganization()).toBeNull()
    expect(hasOrganizationProfile()).toBe(false)
    getData.mockRestore()
  })

  it('switches only to a profile that exists', async () => {
    expect(await openProfile('organization')).toBe(false)
    expect(await profileExists('holder')).toBe(false)
    await LocalStorageService.storeBool(STORAGE_KEYS.IS_WALLET_CREATED, true)
    expect(await openProfile('holder')).toBe(true)
    await withProfile()
    expect(await openProfile('organization')).toBe(true)
    expect(activeProfile()).toBe('organization')
  })
})

describe('the organization’s profile', () => {
  it('is created only after signing in', async () => {
    setPendingOrganization(null)
    expect(pendingOrganization()).toBeNull()
    await expect(createOrganizationProfile('1357')).rejects.toMatchObject({ key: 'ERROR_SIGNED_OUT' })
  })

  it('unlocks with its own PIN', async () => {
    expect(checkOrganizationPin('1357')).toBe(false)
    await withProfile()
    expect(checkOrganizationPin('1357')).toBe(true)
    expect(checkOrganizationPin('1358')).toBe(false)
    expect(checkOrganizationPin('')).toBe(false)
  })

  it('keeps its own history, newest first and at most 500 entries', async () => {
    await addOrganizationLog({ id: 'nothing', actionType: 'Credential added', issuer: 'i', date: new Date() })
    expect(organizationLogs()).toEqual([])
    await withProfile()
    for (let i = 0; i < 502; i++) {
      await addOrganizationLog({ id: `log-${i}`, actionType: 'Credential added', issuer: 'i', date: new Date() })
    }
    const logs = organizationLogs()
    expect(logs).toHaveLength(500)
    expect(logs[0].id).toBe('log-501')
  })

  it('is deleted with its session, and the holder’s wallet opens', async () => {
    await withProfile()
    expect(activeProfile()).toBe('organization')
    await deleteOrganizationProfile()
    expect(activeProfile()).toBe('holder')
    expect(hasOrganizationProfile()).toBe(false)
    expect(OrgSession.token()).toBeNull()
  })

  it('is stored in the keychain, which may refuse it', async () => {
    expect(await readOrganizationProfile()).toBeNull()
    jest.mocked(Keychain.setGenericPassword).mockResolvedValueOnce(false)
    await expect(writeOrganizationProfile({ username: 'x' } as any)).rejects.toThrow('ERROR_KEYCHAIN')
  })

  it('compares PIN hashes in full', () => {
    expect(equalPinHashes('abcd', 'abcd')).toBe(true)
    expect(equalPinHashes('abcd', 'abce')).toBe(false)
    expect(equalPinHashes('abcd', 'abc')).toBe(false)
  })
})

describe('signing in', () => {
  it('names the organization by its account when the back office gives no name', async () => {
    signsIn({ username: 'certorg', roles: ['plr_issuer'] })
    expect(await signIn('certorg', 'secret')).toEqual(
      expect.objectContaining({ username: 'certorg', organization: 'certorg', revoked: null }),
    )
    signsIn({ roles: ['plr_issuer'], accredited_until: null })
    expect(await signIn('typed', 'secret')).toEqual(
      expect.objectContaining({ username: 'typed', accreditedUntil: null, accreditationEnded: false }),
    )
  })

  it('refuses an account that may not issue', async () => {
    signsIn({ username: 'certorg', roles: [] })
    expect((await caught(signIn('certorg', 'secret'))).key).toBe('ERROR_NOT_ISSUER')
    signsIn(null)
    expect((await caught(signIn('certorg', 'secret'))).key).toBe('ERROR_NOT_ISSUER')
  })

  it('refuses wrong credentials, and passes on anything else', async () => {
    mocked.post.mockRejectedValueOnce(refused(401))
    expect((await caught(signIn('certorg', 'wrong'))).key).toBe('ERROR_CREDENTIALS')
    const offline = new Error('Network Error')
    mocked.post.mockRejectedValueOnce(offline)
    expect(await caught(signIn('certorg', 'secret'))).toBe(offline)
  })

  it('keeps a refresh it could not store from failing the sign-in', async () => {
    await withProfile()
    jest.mocked(Keychain.setGenericPassword).mockRejectedValueOnce(new Error('locked'))
    signsIn({ ...ISSUER, organization: 'CertOrg 2' })
    expect((await signIn('certorg', 'secret')).organization).toBe('CertOrg 2')
  })
})

describe('the standing of a signed-in organization', () => {
  it('is checked only while signed in', async () => {
    await checkStanding()
    expect(mocked.get).not.toHaveBeenCalled()
  })

  it('locks the profile the back office says was revoked', async () => {
    await withProfile()
    mocked.get.mockResolvedValueOnce({
      data: { ...ISSUER, revoked: { revoked_at: '2026-12-01', own: false } },
    })
    await expect(checkStanding()).rejects.toMatchObject({ key: 'ERROR_ACCREDITATION_REVOKED', byTao: true })
    expect(OrgSession.token()).toBeNull()
  })

  it('signs out on an expired token, and leaves an unreachable back office for later', async () => {
    await withProfile()
    mocked.get.mockRejectedValueOnce(new Error('Network Error'))
    await checkStanding()
    expect(OrgSession.token()).not.toBeNull()
    mocked.get.mockResolvedValueOnce({ data: ISSUER })
    await checkStanding()
    mocked.get.mockRejectedValueOnce(refused(403, { code: 'token_not_valid' }))
    await expect(checkStanding()).rejects.toMatchObject({ key: 'ERROR_SIGNED_OUT' })
    expect(OrgSession.token()).toBeNull()
  })
})

describe('registering', () => {
  it('registers a TI with its invitation', async () => {
    mocked.post.mockResolvedValueOnce({ data: {} })
    await register('ABCD-EFGH', 'certorg', 'secret')
    expect(mocked.post).toHaveBeenCalledWith(
      'http://backoffice.test/organizations/v1/registrations/',
      { invitation: 'ABCD-EFGH', username: 'certorg', password: 'secret', kind: 'ti' },
      { timeout: 1000 },
    )
  })

  it.each([
    [refused(400, { reason: 'InvalidInvitation' }), { key: 'ERROR_INVALID_INVITATION' }],
    [refused(400, { reason: 'WrongKind' }), { key: 'ERROR_WRONG_KIND' }],
    [refused(400, { reason: 'UsernameTaken' }), { key: 'ERROR_USERNAME_TAKEN' }],
    [
      refused(400, { reason: 'WeakPassword', codes: ['TOO_SHORT'] }),
      { key: 'ERROR_WEAK_PASSWORD', codes: ['TOO_SHORT'] },
    ],
    [
      refused(400, { reason: 'InvalidFields', fields: ['username'] }),
      { key: 'ERROR_INVALID_FIELDS', fields: ['username'] },
    ],
    [refused(429), { key: 'ERROR_TOO_MANY' }],
  ])('names the refusal %#', async (error, expected) => {
    mocked.post.mockRejectedValueOnce(error)
    expect(await caught(register('x', 'certorg', 'secret'))).toMatchObject(expected)
  })

  it('passes on anything else', async () => {
    const offline = new Error('Network Error')
    mocked.post.mockRejectedValueOnce(offline)
    expect(await caught(register('x', 'certorg', 'secret'))).toBe(offline)
  })
})

describe('the licence scheme', () => {
  it('needs a session', async () => {
    OrgSession.clear()
    expect((await caught(licenceScheme())).key).toBe('ERROR_SIGNED_OUT')
    expect((await caught(issueLicence('spis', {}, 'Licence'))).key).toBe('ERROR_SIGNED_OUT')
  })

  it('reads the schemas, and the one scheme of an older back office', async () => {
    await withProfile()
    const schemas = [{ credential_type: 'Licence', name: { sk: 'L', en: 'L' }, version: 2, fields: [] }]
    mocked.get.mockResolvedValueOnce({
      data: { organization: 'CertOrg', schemas, accredited_until: '2027-01-01', accreditation_ended: false },
    })
    expect(await licenceScheme()).toEqual({
      organization: 'CertOrg',
      schemas,
      accreditedUntil: '2027-01-01',
      accreditationEnded: false,
    })
    mocked.get.mockResolvedValueOnce({ data: { organization: 'CertOrg', credential_type: 'Licence', fields: ['f'] } })
    expect(await licenceScheme()).toEqual({
      organization: 'CertOrg',
      schemas: [{ credential_type: 'Licence', name: { sk: '', en: '' }, version: 1, fields: ['f'] }],
    })
  })

  it('signs out when the back office no longer takes the token', async () => {
    await withProfile()
    mocked.get.mockRejectedValueOnce(refused(401))
    expect((await caught(licenceScheme())).key).toBe('ERROR_SIGNED_OUT')
  })

  it('passes on any other failure', async () => {
    await withProfile()
    const offline = new Error('Network Error')
    mocked.get.mockRejectedValueOnce(offline)
    expect(await caught(licenceScheme())).toBe(offline)
  })
})

describe('issuing a licence', () => {
  it('returns the offer for the holder’s wallet', async () => {
    await withProfile()
    mocked.post.mockResolvedValueOnce({
      data: { offer_uri: 'openid://x', qr: 'qr', pin: '1234', offer_expires_at: 'soon', credential_id: 'c-1' },
    })
    expect(await issueLicence('spis-1', { holderName: 'X' }, 'Licence')).toEqual({
      offerUri: 'openid://x',
      qr: 'qr',
      pin: '1234',
      expiresAt: 'soon',
      credentialId: 'c-1',
    })
  })

  it.each([
    [
      refused(400, { reason: 'InvalidClaims', missing: ['a'], invalid: ['b'] }),
      { key: 'ERROR_INVALID_CLAIMS', missing: ['a'], invalid: ['b'] },
    ],
    [refused(403, { reason: 'AccreditationExpired' }), { key: 'ERROR_ACCREDITATION_EXPIRED', until: null }],
    [refused(403, { reason: 'NotATI' }), { key: 'ERROR_NOT_TI' }],
    [refused(403, { reason: 'SchemaNotAccredited' }), { key: 'ERROR_SCHEMA_NOT_ACCREDITED' }],
    [refused(403, { reason: 'RoleRequired' }), { key: 'ERROR_NOT_ISSUER' }],
    [refused(403, { reason: 'NotAccredited' }), { key: 'ERROR_NOT_ACCREDITED' }],
    [refused(409, { reason: 'NotOnboarded' }), { key: 'ERROR_NOT_ONBOARDED' }],
    [refused(400, { detail: 'bad' }), { key: 'ERROR_ISSUE_INVALID' }],
  ])('names the refusal %#', async (error, expected) => {
    await withProfile()
    mocked.post.mockRejectedValueOnce(error)
    expect(await caught(issueLicence('spis-1', {}, 'Licence'))).toMatchObject(expected)
  })

  it('passes on anything else', async () => {
    await withProfile()
    const failure = refused(500)
    mocked.post.mockRejectedValueOnce(failure)
    expect(await caught(issueLicence('spis-1', {}, 'Licence'))).toBe(failure)
  })
})
