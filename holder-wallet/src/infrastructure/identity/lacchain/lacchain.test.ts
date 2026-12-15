// The LACChain flows: fetching credentials from the mailbox, registering the wallet's
// DID and its keys, and answering a DID-matching QR code.
import { TokenVerifier, decodeToken } from 'jsontokens'
import axios from 'axios'
import { getPublicKeyFromPrivateKey } from '@infrastructure/crypto/legacyCrypto'
import { getDid, saveCredential, saveDID, saveSignatureKeys } from '@infrastructure/persistence/keychain'
import { signJWT } from '@infrastructure/crypto/jwt'
import { checkMailbox } from './checkMailbox'
import { createDidLacchain } from './createDid'
import { useMatchingID } from './didMatch'
import { checkTxExecution, decryptMailboxMessages } from './utils'

const PRIVATE_KEY = '0x' + '04'.repeat(32)

jest.mock('@infrastructure/persistence/keychain', () => ({
  getPrivateKey: jest.fn(async () => '0x' + '04'.repeat(32)),
  getDid: jest.fn(async () => 'did:lac:openprotest:0xabc'),
  getJWKKeys: jest.fn(async () => ({ privateKeyHex: '05'.repeat(32), publicKeyJWK: { kty: 'EC', crv: 'secp256k1' } })),
  saveCredential: jest.fn(async () => undefined),
  saveDID: jest.fn(async () => true),
  saveSignatureKeys: jest.fn(async () => undefined),
}))

jest.mock('./utils', () => ({
  ...jest.requireActual('./utils'),
  decryptMailboxMessages: jest.fn(),
  checkTxExecution: jest.fn(async () => ({ executed: true })),
}))

jest.mock('@infrastructure/crypto/legacyCrypto', () => ({
  generateKeyPair: jest.fn(async () => ({ privateKey: 'aa', publicKey: 'bb' })),
  getPublicKeyFromPrivateKey: jest.fn(() => '0xpublic'),
}))

jest.mock('@infrastructure/crypto/jwt', () => ({ signJWT: jest.fn(async () => 'signed.jwt') }))
jest.mock('axios', () => ({ put: jest.fn(async () => ({ data: {} })) }))

const mockDid = {
  id: 'did:lac:openprotest:0xaddress',
  registry: { registry: { contract: true } },
  addVerificationMethod: jest.fn(async (method: object) => ({ receipt: 'vm', method })),
  addAuthenticationMethod: jest.fn(async () => ({ receipt: 'auth' })),
  bindAssertionMethod: jest.fn(async () => ({ receipt: 'assertion' })),
  addKeyAgreement: jest.fn(async () => ({ receipt: 'keya' })),
  bindKeyAgreement: jest.fn(async () => ({ receipt: 'bind-keya' })),
  getDocument: jest.fn(async () => ({
    verificationMethod: [{ id: 'vm-0' }, { id: 'vm-1' }, { id: 'vm-2' }],
  })),
}
const mockDidConfig = jest.fn()
jest.mock('./DIDConfig/did', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation((config: unknown) => {
    mockDidConfig(config)
    return mockDid
  }),
}))

// Built in from holder-wallet/.env where there is one, as the code reads it.
const MAILBOX_URL = `${process.env.LAC_MAILBOX_URL}/vc`

const response = (status: number, body?: unknown) => ({ status, json: async () => body }) as Response

describe('checkMailbox', () => {
  const fetchMock = jest.fn()
  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = fetchMock as typeof fetch
  })

  it('saves each credential sent to the wallet, then empties the mailbox', async () => {
    const vc = { vc: { id: 'vc-1' } }
    fetchMock.mockResolvedValueOnce(response(200, [{}, {}, {}])).mockResolvedValueOnce(response(204))
    jest.mocked(decryptMailboxMessages).mockResolvedValueOnce(['eyJhbGciOi.payload.sig', JSON.stringify(vc), vc])

    await expect(checkMailbox()).resolves.toBe(true)

    expect(saveCredential).toHaveBeenNthCalledWith(1, 'eyJhbGciOi.payload.sig', 'credential')
    expect(saveCredential).toHaveBeenNthCalledWith(2, vc, 'credential')
    expect(saveCredential).toHaveBeenNthCalledWith(3, vc, 'credential')
    expect(saveCredential).toHaveBeenCalledTimes(3)
    expect(jest.mocked(decryptMailboxMessages).mock.calls[0][0]).toEqual(Buffer.from('05'.repeat(32), 'hex'))

    const [[getUrl, getRequest], [deleteUrl, deleteRequest]] = fetchMock.mock.calls
    expect(getUrl).toBe(MAILBOX_URL)
    expect(getRequest.method).toBe('get')
    expect(deleteUrl).toBe(MAILBOX_URL)
    expect(deleteRequest.method).toBe('delete')

    // The wallet proves it holds its DID with a token signed by its key.
    const token = getRequest.headers.token
    expect(decodeToken(token).payload).toEqual(
      expect.objectContaining({ sub: 'did:lac:openprotest:0xabc', iss: 'did:lac:openprotest:0xabc' }),
    )
    expect(new TokenVerifier('ES256K', getPublicKeyHex()).verify(token)).toBe(true)
  })

  it('reports a mailbox it could not read', async () => {
    fetchMock.mockResolvedValueOnce(response(500))
    await expect(checkMailbox()).resolves.toBe(false)
    expect(decryptMailboxMessages).not.toHaveBeenCalled()
  })

  it('reports an empty mailbox', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    fetchMock.mockResolvedValueOnce(response(200, []))
    await expect(checkMailbox()).resolves.toBe(false)
    expect(warn).toHaveBeenCalledWith('There are no messages to fetch from mailbox')
    warn.mockRestore()
  })

  it('reports messages it could not delete', async () => {
    fetchMock.mockResolvedValueOnce(response(200, [{}])).mockResolvedValueOnce(response(403))
    jest.mocked(decryptMailboxMessages).mockResolvedValueOnce(['{"vc":{}}'])
    await expect(checkMailbox()).resolves.toBe(false)
    expect(saveCredential).toHaveBeenCalledWith({ vc: {} }, 'credential')
  })
})

/** The uncompressed secp256k1 public key of the test key, as jsontokens verifies with. */
function getPublicKeyHex() {
  const { ec: EC } = jest.requireActual('elliptic')
  return new EC('secp256k1').keyFromPrivate(PRIVATE_KEY.slice(2)).getPublic('hex')
}

describe('createDidLacchain', () => {
  beforeEach(() => jest.clearAllMocks())

  it('registers the DID with its keys and saves it once every transaction is in', async () => {
    await createDidLacchain()

    expect(mockDidConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        controllerPrivateKey: PRIVATE_KEY,
        address: expect.stringMatching(/^0x[0-9a-fA-F]{40}$/),
      }),
    )
    const [[secp256k1], [p256]] = mockDid.addVerificationMethod.mock.calls as any
    expect(JSON.parse(secp256k1.publicKey)).toEqual({ kty: 'EC', crv: 'secp256k1' })
    expect(JSON.parse(p256.publicKey)).toEqual(
      expect.objectContaining({ crv: 'P-256', kty: 'EC', x: expect.any(String), y: expect.any(String) }),
    )
    expect(mockDid.addAuthenticationMethod).toHaveBeenCalledWith(expect.objectContaining({ publicKey: '0xpublic' }))
    expect(getPublicKeyFromPrivateKey).toHaveBeenCalledWith(PRIVATE_KEY)
    expect(mockDid.bindAssertionMethod).toHaveBeenCalledWith('vm-1')
    expect(saveSignatureKeys).toHaveBeenCalledWith({ privateKey: 'aa', publicKey: 'bb' })
    expect(mockDid.addKeyAgreement).toHaveBeenCalledWith(expect.objectContaining({ publicKey: '0xbb' }))
    expect(mockDid.bindKeyAgreement).toHaveBeenCalledWith('vm-1')
    expect(checkTxExecution).toHaveBeenCalledTimes(6)
    expect(saveDID).toHaveBeenCalledWith('did:lac:openprotest:0xaddress', 'lacchain')
  })

  it('saves no DID when a transaction did not go through', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    jest.mocked(checkTxExecution).mockRejectedValueOnce(new Error('No events found'))
    await expect(createDidLacchain()).rejects.toThrow('No events found')
    expect(saveDID).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledWith('An error ocurred creating LACchain DID:', expect.any(Error))
    error.mockRestore()
  })
})

describe('useMatchingID', () => {
  beforeEach(() => jest.clearAllMocks())

  it('signs the ID token with the DID’s key and sends it back', async () => {
    const { handleMatchingID } = useMatchingID()
    await handleMatchingID('openid://?token=id-token&url=https://matcher.example/match')

    expect(signJWT).toHaveBeenCalledWith({
      header: { alg: 'ES256', typ: 'JWT', kid: 'vm-1' },
      payload: { idToken: 'id-token', did: 'did:lac:openprotest:0xabc' },
      privateKey: PRIVATE_KEY,
    })
    expect(axios.put).toHaveBeenCalledWith('https://matcher.example/match?token=id-token', { jwt: 'signed.jwt' })
    expect(getDid).toHaveBeenCalledWith('lacchain')
  })

  it('refuses a code without an ID token', async () => {
    const { handleMatchingID } = useMatchingID()
    await expect(handleMatchingID('openid://?url=https://matcher.example/match')).rejects.toThrow(
      'No idToken found in the URL',
    )
    expect(axios.put).not.toHaveBeenCalled()
  })
})
