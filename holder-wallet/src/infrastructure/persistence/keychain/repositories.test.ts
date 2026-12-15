// The wallet kept in the keychain: its credentials, pending issuances, identity keys and
// DIDs, history, presentations, and starting over after a reinstall.
import * as Keychain from 'react-native-keychain'
import OpenIdService from '@infrastructure/openid/OpenIdService'
import LocalStorageService, { STORAGE_KEYS } from '@infrastructure/storage'
import { walletChanged } from '@infrastructure/backup/changes'
import { encryptData } from '@infrastructure/crypto/legacyCrypto'
import { SessionPin } from '@infrastructure/security/SessionPin'
import { licenceToken } from '@shared/testing/licences'
import { deleteWalletEntry, readWallet, writeWallet } from './keychain.adapter'
import {
  checkAndLogExpiredCredentials,
  checkIfAppWasReinstalled,
  checkPin,
  deleteAllKeychainData,
  deleteHolderWallet,
  getActionLogs,
  getCredentialsList,
  getDid,
  getDidList,
  getJWKKeys,
  getPresentationList,
  getPrivateKey,
  getSignatureKeys,
  markItemAsRevoked,
  markItemStatus,
  removePresentations,
  resolveKeychainDeferredCredentials,
  revokePresentations,
  saveCredential,
  saveDeferredCredential,
  saveDID,
  saveJWKKeys,
  savePresentation,
  saveSignatureKeys,
} from '.'
import type { KeyChainData } from './keychain.types'

let mockStored: string | null = null
jest.mock('react-native-keychain', () => ({
  getGenericPassword: jest.fn(async () => (mockStored === null ? false : { username: 'u', password: mockStored })),
  setGenericPassword: jest.fn(async (_username: string, password: string) => {
    mockStored = password
    return { service: 'test' }
  }),
  resetGenericPassword: jest.fn(async () => {
    mockStored = null
    return true
  }),
}))
jest.mock('@infrastructure/backup/changes', () => ({ walletChanged: jest.fn() }))
jest.mock('@infrastructure/openid/OpenIdService', () => ({
  __esModule: true,
  default: { getDeferredCredentialRequest: jest.fn() },
}))

const stored = () => JSON.parse(mockStored!) as KeyChainData
const store = (wallet: Partial<KeyChainData>) => {
  mockStored = JSON.stringify(wallet)
}
const jwt = (payload: Record<string, unknown>) => {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${part({ alg: 'ES256', typ: 'JWT' })}.${part(payload)}.signature`
}
const quiet = (method: 'error' | 'warn' | 'info') => jest.spyOn(console, method).mockImplementation(() => undefined)

beforeEach(() => {
  mockStored = null
  jest.clearAllMocks()
  jest.setSystemTime(new Date('2026-12-15T10:00:00.000Z'))
})

describe('the keychain entry', () => {
  it('is written, read and deleted, and every write is reported for backup', async () => {
    expect(await readWallet()).toBeNull()
    await writeWallet({ credentials: [] } as KeyChainData)
    expect(await readWallet()).toEqual({ credentials: [] })
    expect(walletChanged).toHaveBeenCalledTimes(1)
    await deleteWalletEntry()
    expect(await readWallet()).toBeNull()
  })

  it('reads an entry it cannot parse as no wallet', async () => {
    mockStored = '{broken'
    expect(await readWallet()).toBeNull()
  })

  it('reports a write the keychain refused', async () => {
    const error = quiet('error')
    jest.mocked(Keychain.setGenericPassword).mockRejectedValueOnce(new Error('locked'))
    await expect(writeWallet({} as KeyChainData)).rejects.toThrow('ERROR_KEYCHAIN')
    expect(walletChanged).not.toHaveBeenCalled()
    error.mockRestore()
  })
})

describe('credentials', () => {
  const token = licenceToken()

  it('saves a credential once by its id, with its history entry', async () => {
    store({})
    await saveCredential(token, 'credential', { issuerUri: 'https://backoffice.example' })
    await saveCredential(token, 'credential')
    const wallet = stored()
    expect(wallet.credentials).toHaveLength(1)
    expect(wallet.credentials![0]).toEqual(expect.objectContaining({ credential: token, status: 'Active' }))
    expect(wallet.actionLogs!.map(({ actionType }) => actionType)).toEqual(['Credential added', 'Credential added'])
  })

  it('refuses a credential with no wallet or no content', async () => {
    const error = quiet('error')
    await expect(saveCredential(token, 'credential')).rejects.toBe('No keychain stored')
    store({})
    await expect(saveCredential('', 'credential')).rejects.toThrow('Credential is undefined')
    expect(error).toHaveBeenCalledTimes(2)
    error.mockRestore()
  })

  it('reads a JSON credential, a wrapped one and a LACChain one', async () => {
    store({})
    await saveCredential(
      JSON.stringify({ vc: { id: 'json', issuer: { id: 'did:ebsi:x' }, issuanceDate: 'd' } }),
      'credential',
    )
    await saveCredential({ payload: { vc: { id: 'wrapped', issued: 'd' } } } as any, 'credential')
    await saveCredential({ data: { id: 'lac', issuer: 'did:lac:main:0x1', validUntil: 'e' } } as any, 'credential')
    const credentials = await getCredentialsList()
    expect(credentials.map(({ id }) => id)).toEqual(['lac', 'wrapped', 'json'])
    expect(credentials[2].issuer).toBe('did:ebsi:x')
    expect(credentials[0].expirationDate).toBe('e')
  })

  it('needs a wallet to list credentials', async () => {
    await expect(getCredentialsList()).rejects.toBe('No keychain stored')
    store({})
    expect(await getCredentialsList()).toEqual([])
  })
})

describe('pending credentials', () => {
  const deferred = {
    credential_endpoint: 'https://issuer.example/deferred',
    transaction_id: 'tx-1',
    access_token: 'at-1',
    issuerUri: 'https://backoffice.example',
  }

  it('keeps a pending issuance', async () => {
    await expect(saveDeferredCredential(deferred)).rejects.toBe('No keychain stored')
    store({})
    await saveDeferredCredential(deferred)
    expect(stored().deferred_credentials).toEqual([deferred])
  })

  it('stores a credential that was issued, and keeps the ones still pending', async () => {
    const token = licenceToken()
    const old = { credential_endpoint: 'https://issuer.example/deferred', acceptance_token: 'legacy' } as any
    const waiting = { ...deferred, transaction_id: 'tx-2', issuerUri: undefined }
    store({ deferred_credentials: [deferred, waiting, old] })
    jest
      .mocked(OpenIdService.getDeferredCredentialRequest)
      .mockImplementation(async ({ transaction_id }: any) =>
        transaction_id === 'tx-1' ? { credentials: [{ credential: token }] } : { credentials: [] },
      )

    await resolveKeychainDeferredCredentials()

    const wallet = stored()
    expect(wallet.credentials).toEqual([
      expect.objectContaining({ credential: token, issuerUri: 'https://backoffice.example' }),
    ])
    expect(wallet.deferred_credentials).toEqual([{ ...waiting, issuerUri: undefined }])
    expect(wallet.actionLogs![0].actionType).toBe('Credential added')
    expect(OpenIdService.getDeferredCredentialRequest).toHaveBeenCalledWith({
      transaction_id: 'tx-1',
      access_token: 'at-1',
      deferredEndpoint: 'https://issuer.example/deferred',
    })
  })

  it('asks again later when the issuer cannot be reached or fails', async () => {
    const info = quiet('info')
    const warn = quiet('warn')
    store({ deferred_credentials: [deferred, { ...deferred, transaction_id: 'tx-2' }] })
    jest
      .mocked(OpenIdService.getDeferredCredentialRequest)
      .mockRejectedValueOnce(new Error('Network request failed'))
      .mockRejectedValueOnce(new Error('invalid_request'))

    await resolveKeychainDeferredCredentials()

    expect(stored().deferred_credentials).toHaveLength(2)
    expect(info).toHaveBeenCalledWith('[wallet] a pending licence will be fetched when its issuer is reachable')
    expect(warn).toHaveBeenCalledWith('[wallet] a pending licence could not be fetched:', expect.any(Error))
    info.mockRestore()
    warn.mockRestore()
  })

  it('does nothing without pending issuances, and reports a wallet it could not write', async () => {
    await resolveKeychainDeferredCredentials()
    store({})
    await resolveKeychainDeferredCredentials()
    expect(Keychain.setGenericPassword).not.toHaveBeenCalled()

    const error = quiet('error')
    store({ deferred_credentials: [] })
    jest.mocked(Keychain.setGenericPassword).mockRejectedValueOnce(new Error('locked'))
    await resolveKeychainDeferredCredentials()
    expect(error).toHaveBeenCalledWith('Error resolving deferred credentials:', expect.any(Error))
    error.mockRestore()
  })
})

describe('a credential’s status', () => {
  const credential = (status: string) => ({
    id: 'licence-1',
    issuer: 'did:ebsi:zTi',
    validFrom: '2026-01-01',
    timestamp: 'ts-1',
    status,
  })

  it('records a suspension, a reinstatement and a revocation', async () => {
    store({ credentials: [credential('Active')] as any })
    await markItemStatus('ts-1', 'credential', 'Suspended')
    await markItemStatus('ts-1', 'credential', 'Active')
    await markItemAsRevoked('ts-1', 'credential')
    expect(stored().credentials![0].status).toBe('Revoked')
    expect(stored().actionLogs!.map(({ actionType }) => actionType)).toEqual([
      'Credential suspended',
      'Credential reinstated',
      'Credential revoked',
    ])
  })

  it('leaves a revoked, unchanged or unknown item as it is', async () => {
    store({ credentials: [credential('Revoked')] as any, presentations: [{ ...credential('Active') }] as any })
    await markItemStatus('ts-1', 'credential', 'Active')
    await markItemStatus('ts-1', 'presentation', 'Active')
    await markItemStatus('ts-9', 'presentation', 'Revoked')
    expect(Keychain.setGenericPassword).not.toHaveBeenCalled()

    store({})
    await markItemStatus('ts-1', 'presentation', 'Revoked')
    expect(Keychain.setGenericPassword).not.toHaveBeenCalled()
  })

  it('needs a wallet', async () => {
    await expect(markItemStatus('ts-1', 'credential', 'Revoked')).rejects.toBe('No keychain stored')
  })
})

describe('the identity', () => {
  afterEach(() => SessionPin.clear())

  it('checks a PIN against the stored key', async () => {
    expect(await checkPin('258036')).toBe(false)
    store({ encryptedPrivateKey: encryptData('0xkey', '258036') })
    expect(await checkPin('258036')).toBe(true)
    expect(await checkPin('000000')).toBe(false)
  })

  it('reports a PIN check that failed', async () => {
    const error = quiet('error')
    store({ encryptedPrivateKey: 'not encrypted' })
    expect(await checkPin('258036')).toBe(false)
    error.mockRestore()
  })

  it('opens no key the wallet does not have', async () => {
    SessionPin.set('258036')
    expect(await getPrivateKey()).toBeNull()
    store({ encryptedPrivateKey: encryptData('0xkey', '111111') })
    expect(await getPrivateKey()).toBeNull()
  })

  it('keeps the JWK keys', async () => {
    expect(await saveJWKKeys({ d: 'd' }, { x: 'x' }, 'priv', 'pub')).toBeNull()
    expect(await getJWKKeys()).toBeNull()
    store({})
    await saveJWKKeys({ d: 'd' }, { x: 'x' }, 'priv', 'pub')
    expect(await getJWKKeys()).toEqual({
      privateKeyJWK: { d: 'd' },
      publicKeyJWK: { x: 'x' },
      privateKeyHex: 'priv',
      publicKeyHex: 'pub',
    })
  })

  it('keeps the signature keys', async () => {
    expect(await saveSignatureKeys({ privateKey: 'a', publicKey: 'b' })).toBeNull()
    expect(await getSignatureKeys()).toBeNull()
    store({})
    await saveSignatureKeys({ privateKey: 'a', publicKey: 'b' })
    expect(await getSignatureKeys()).toEqual({ privateKey: 'a', publicKey: 'b' })
  })

  it('keeps a DID per trust framework', async () => {
    expect(await saveDID('did:ebsi:z1', 'ebsi')).toBe(false)
    expect(await getDid('ebsi')).toBeNull()
    expect(await getDidList()).toEqual([])

    store({})
    expect(await saveDID('', 'ebsi')).toBe(false)
    await expect(getDid('ebsi')).rejects.toThrow('ERROR_NO_DID')
    expect(await saveDID('did:ebsi:z1', 'ebsi')).toBe(true)
    await saveDID('did:lac:main:0x1', 'lacchain')
    expect(await getDid('ebsi')).toBe('did:ebsi:z1')
    expect(await getDidList()).toEqual([{ network: 'main', entity: 'ebsi', did: 'did:ebsi:z1' }])
    expect(await LocalStorageService.getBool(STORAGE_KEYS.IS_DID_CREATED)).toBe(true)
  })
})

describe('history', () => {
  it('lists the newest first, and needs a wallet', async () => {
    await expect(getActionLogs()).rejects.toBe('No keychain stored')
    store({})
    expect(await getActionLogs()).toEqual([])
    store({ actionLogs: [{ id: '1' }, { id: '2' }] as any })
    expect((await getActionLogs()).map(({ id }) => id)).toEqual(['2', '1'])
  })

  it('records each credential that expired, once', async () => {
    await expect(checkAndLogExpiredCredentials()).rejects.toBe('No keychain stored')
    store({
      credentials: [
        { id: 'expired', issuer: 'i', expirationDate: '2026-01-01' },
        { id: 'valid', issuer: 'i', expirationDate: '2030-01-01' },
        { id: 'open', issuer: 'i' },
      ] as any,
      actionLogs: [],
    })
    await checkAndLogExpiredCredentials()
    await checkAndLogExpiredCredentials()
    expect(stored().actionLogs).toEqual([expect.objectContaining({ id: 'expired', actionType: 'Credential expired' })])
    expect(Keychain.setGenericPassword).toHaveBeenCalledTimes(1)

    store({ credentials: [] })
    await checkAndLogExpiredCredentials()
    expect(Keychain.setGenericPassword).toHaveBeenCalledTimes(1)
  })
})

describe('presentations', () => {
  const vp = (id: string, extra: Record<string, unknown> = {}) =>
    jwt({
      iat: 1765792800,
      exp: 1765796400,
      aud: ['decentralized_identifier:did:ebsi:verifier'],
      vp: { id, verifiableCredential: licenceToken() },
      ...extra,
    })

  it('refuses a presentation without an id or credentials, or without a wallet', async () => {
    await expect(savePresentation(jwt({ vp: { verifiableCredential: [] } }))).rejects.toThrow(
      'Invalid verifiable presentation',
    )
    await expect(savePresentation(jwt({ vp: { id: 'vp' } }))).rejects.toThrow('Invalid verifiable presentation')
    await expect(savePresentation(vp('vp-1'))).rejects.toBe('No keychain stored')
  })

  it('names the verifier by its DID and keeps the withdrawal address', async () => {
    store({})
    await savePresentation(vp('vp-1'), 'https://verifier.example/withdraw')
    await savePresentation(
      jwt({ iss: 'did:ebsi:issuer', vp: { id: 'vp-2', verifiableCredential: [{ data: { type: 'X' } }, 'not-a-jwt'] } }),
    )
    const list = await getPresentationList()
    const [first, second] = ['vp-1', 'vp-2'].map((id) => list.find((presentation) => presentation.id === id))
    expect(first).toEqual(
      expect.objectContaining({
        verifier: 'did:ebsi:verifier',
        validFrom: 1765792800,
        withdrawalUri: 'https://verifier.example/withdraw',
        legacy: false,
        credentialCount: 1,
      }),
    )
    expect(second).toEqual(expect.objectContaining({ verifier: 'did:ebsi:issuer', credentialTypes: ['X'] }))
  })

  it('lists active presentations, marking ones without a verifier as legacy', async () => {
    await expect(getPresentationList()).rejects.toBe('No keychain stored')
    store({
      presentations: [
        { id: 'a', status: 'Active', timestamp: '2026-01-01', issuer: 'i' },
        { id: 'b', status: 'Revoked', timestamp: '2026-01-02', verifier: 'v' },
        { id: 'c', status: 'Active', timestamp: '2026-01-03', verifier: 'v', legacy: false },
      ] as any,
    })
    expect((await getPresentationList()).map(({ id, legacy }) => [id, legacy])).toEqual([
      ['c', false],
      ['a', true],
    ])
  })

  it('removes presentations, recording which verifier each was for', async () => {
    expect(await removePresentations([])).toEqual([])
    await expect(removePresentations(['t1'])).rejects.toBe('No keychain stored')
    store({
      presentations: [
        { id: 'a', timestamp: 't1', issuer: 'issuer-a' },
        { id: 'b', timestamp: 't2', verifier: 'verifier-b', issuer: 'x' },
        { id: 'c', timestamp: 't3', issuer: 'issuer-c' },
      ] as any,
    })
    expect(await removePresentations(['t1', 't2', 't9'])).toEqual(['t1', 't2'])
    const wallet = stored()
    expect(wallet.presentations!.map(({ id }) => id)).toEqual(['c'])
    expect(wallet.actionLogs!.map(({ issuer }) => issuer)).toEqual(['issuer-a', 'verifier-b'])

    jest.mocked(Keychain.setGenericPassword).mockClear()
    expect(await removePresentations(['t9'])).toEqual([])
    expect(Keychain.setGenericPassword).not.toHaveBeenCalled()
  })

  it('marks withdrawn presentations once', async () => {
    expect(await revokePresentations([])).toEqual([])
    await expect(revokePresentations(['t1'])).rejects.toBe('No keychain stored')
    store({
      presentations: [
        { id: 'a', timestamp: 't1', status: 'Revoked', issuer: 'i', validFrom: '2026-01-01' },
        { id: 'b', timestamp: 't2', status: 'Active', issuer: 'i', validFrom: '2026-01-01' },
      ] as any,
    })
    expect(await revokePresentations(['t1', 't2'])).toEqual(['t1', 't2'])
    expect(stored().actionLogs).toHaveLength(1)
    jest.mocked(Keychain.setGenericPassword).mockClear()
    expect(await revokePresentations(['t1'])).toEqual(['t1'])
    expect(Keychain.setGenericPassword).not.toHaveBeenCalled()
    store({})
    expect(await revokePresentations(['t1'])).toEqual([])
  })
})

describe('starting over', () => {
  it('deletes everything, and reports a keychain that could not be reset', async () => {
    store({})
    await LocalStorageService.storeBool(STORAGE_KEYS.IS_WALLET_CREATED, true)
    expect(await deleteAllKeychainData()).toBe(true)
    expect(mockStored).toBeNull()
    expect(await LocalStorageService.getBool(STORAGE_KEYS.IS_WALLET_CREATED)).toBe(false)

    const error = quiet('error')
    jest.mocked(Keychain.resetGenericPassword).mockRejectedValueOnce(new Error('locked'))
    expect(await deleteAllKeychainData()).toBe(false)
    error.mockRestore()
  })

  it('deletes the holder’s wallet but keeps the rest of the app’s settings', async () => {
    store({})
    await LocalStorageService.storeBool(STORAGE_KEYS.IS_WALLET_CREATED, true)
    await LocalStorageService.storeBool(STORAGE_KEYS.APP_WAS_INSTALLED, true)
    const remove = jest.spyOn(LocalStorageService, 'removeItem').mockRejectedValueOnce(new Error('busy'))
    await deleteHolderWallet()
    expect(mockStored).toBeNull()
    expect(remove).toHaveBeenCalledTimes(4)
    expect(await LocalStorageService.getBool(STORAGE_KEYS.APP_WAS_INSTALLED)).toBe(true)
    remove.mockRestore()
  })

  it('clears what a previous installation left in the keychain', async () => {
    store({})
    await LocalStorageService.clearAll()
    await checkIfAppWasReinstalled()
    expect(mockStored).toBeNull()
    expect(Keychain.resetGenericPassword).toHaveBeenCalledWith({ service: 'plr.organization' })
    expect(await LocalStorageService.getBool(STORAGE_KEYS.APP_WAS_INSTALLED)).toBe(true)

    store({})
    await checkIfAppWasReinstalled()
    expect(mockStored).not.toBeNull()
  })
})
