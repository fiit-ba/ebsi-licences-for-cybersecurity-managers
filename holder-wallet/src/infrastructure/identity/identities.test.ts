// The wallet's DIDs: the HD derivation paths and wallets they come from, the EBSI
// did:key, and the Alastria did:epic with its signer and resolver.
import { hdkey } from 'ethereumjs-wallet'
import { getDid, getKeychainDataObject, getPrivateKey, saveDID } from '@infrastructure/persistence/keychain'
import { getKeyDidResolver } from '@infrastructure/identity/keyDid/keyDid'
import {
  composeDidDerivationPath,
  generateDerivationPath,
  generateIdentityWallet,
  getWalletFromDerivation,
} from './hd-wallets'
import { derivationPathFormats } from './hd-wallets/constants'
import { concatenateConsecutiveLetters, numberToPathValue } from './hd-wallets/functions'
import { createDidEbsi } from './ebsi/createDid'
import { createDidAlastria } from './alastria/createDid'
import { getAlastriaSignerConfig } from './alastria/signer'
import { getResolver } from './alastria/did-resolver/resolver'
import { composeDid, parseDid, parseDidUrl } from './alastria/did-resolver/utils'

// The real HD derivation, which the Jest setup stubs for the other tests.
jest.unmock('ethereumjs-wallet')
// Its own copy of uuid, for keystores only, ships as ES modules Jest does not load.
jest.mock(
  require('path').resolve(
    __dirname,
    '../../../node_modules/ethereumjs-wallet/node_modules/uuid/dist/esm-browser/index.js',
  ),
  () => ({ v4: () => '00000000-0000-4000-8000-000000000000' }),
)
jest.mock('@infrastructure/persistence/keychain', () => ({
  getPrivateKey: jest.fn(async () => '0x' + '07'.repeat(32)),
  getKeychainDataObject: jest.fn(async () => ({ did: {} })),
  getDid: jest.fn(async () => 'did:epic:quor:redT:xpub'),
  saveDID: jest.fn(async () => true),
}))

const PRIVATE_KEY = '0x' + '07'.repeat(32)
const quiet = () => jest.spyOn(console, 'error').mockImplementation(() => undefined)

beforeEach(() => jest.clearAllMocks())
afterEach(() => jest.restoreAllMocks())

describe('derivation paths', () => {
  it('fills the main identity’s path with the fixed and random indexes', () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.5)
    expect(generateDerivationPath()).toBe(`m/1037171/${['1073741824'].concat(Array(6).fill('1073741824')).join('/')}`)
  })

  it('takes the indexes it is given, and refuses one it lacks', () => {
    expect(generateDerivationPath(derivationPathFormats.NETWORK_DID)).toBe('m/131071/0407/100111001')
    expect(generateDerivationPath(derivationPathFormats.INTERACTING_DID, { BB: ['1', '2'] })).toBe('m/1/2')
    expect(() => generateDerivationPath('mX' as derivationPathFormats)).toThrow('X is not defined')
  })

  it('groups the letters of a format and joins the indexes', () => {
    expect(concatenateConsecutiveLetters('mZRSSS')).toEqual(['m', 'Z', 'R', 'SSS'])
    expect(concatenateConsecutiveLetters('')).toEqual([])
    expect(numberToPathValue(['1', '2'])).toBe('1/2')
    expect(numberToPathValue('3')).toBe('3')
  })
})

describe('HD wallets', () => {
  it('derives the same wallet from a key with or without its prefix', async () => {
    const withPrefix = await getWalletFromDerivation(PRIVATE_KEY, 'm/1/2')
    const without = await getWalletFromDerivation(PRIVATE_KEY.slice(2), 'm/1/2')
    expect(withPrefix!.publicExtendedKey()).toBe(without!.publicExtendedKey())
    expect(await getWalletFromDerivation('', 'm/1')).toBeUndefined()
  })

  it('derives the identity wallet from the phrase', () => {
    const wallet = generateIdentityWallet('abandon about', 'm/0/1')
    expect(wallet!.getPrivateKeyString()).toMatch(/^0x[0-9a-f]{64}$/)
    expect(generateIdentityWallet('', 'm/0/1')).toBeUndefined()
  })

  it('puts the derivation path into a DID URL, or extends the one there', () => {
    expect(composeDidDerivationPath('did:epic:x', 'm/1/2')).toBe('did:epic:x?dp=m/1/2')
    expect(composeDidDerivationPath('did:epic:x?dp=m/1', 'm/2/3')).toBe('did:epic:x?dp=m/1/2/3')
    expect(composeDidDerivationPath('did:epic:x#key', 'm/1')).toBe('did:epic:x?dp=m/1')
  })
})

describe('the EBSI DID', () => {
  it('is the did:key of the identity key’s P-256 public key, made once', async () => {
    await createDidEbsi()
    const [did, framework] = jest.mocked(saveDID).mock.calls[0]
    expect(framework).toBe('ebsi')
    const resolved = await getKeyDidResolver().key(did, { did } as any, {} as any, {})
    expect(resolved.didDocument!.verificationMethod![0].publicKeyJwk).toEqual(
      expect.objectContaining({ kty: 'EC', crv: 'P-256' }),
    )

    jest.mocked(getKeychainDataObject).mockResolvedValueOnce({ did: { ebsi: did } } as any)
    await createDidEbsi()
    expect(saveDID).toHaveBeenCalledTimes(1)
  })

  it('reports a key it could not read', async () => {
    const error = quiet()
    jest.mocked(getPrivateKey).mockResolvedValueOnce(null)
    await expect(createDidEbsi()).rejects.toThrow()
    expect(error).toHaveBeenCalled()
  })
})

describe('the Alastria DID', () => {
  it('is the network wallet’s extended public key', async () => {
    await createDidAlastria()
    const [did, framework] = jest.mocked(saveDID).mock.calls[0]
    const network = await getWalletFromDerivation(PRIVATE_KEY, 'm/131071/0407/100111001')
    expect(did).toBe(`did:epic:quor:redT:${network!.publicExtendedKey()}`)
    expect(framework).toBe('alastria')
  })

  it('needs the identity key', async () => {
    const error = quiet()
    jest.mocked(getPrivateKey).mockResolvedValueOnce(null)
    await expect(createDidAlastria()).rejects.toBe('ERROR_NO_PRIVATE_KEY')
    expect(error).toHaveBeenCalled()
  })

  it('signs with a key derived along a fresh interacting path', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.25)
    const { secret, composedDid } = await getAlastriaSignerConfig(PRIVATE_KEY, undefined)
    expect(getDid).toHaveBeenCalledWith('alastria')
    expect(composedDid).toBe('did:epic:quor:redT:xpub?dp=m/536870912/536870912')
    const network = await getWalletFromDerivation(PRIVATE_KEY, 'm/131071/0407/100111001')
    expect(secret).toBe(network!.derivePath('m/536870912/536870912').getWallet().getPrivateKeyString())

    const given = await getAlastriaSignerConfig(PRIVATE_KEY, 'did:epic:quor:redT:given?dp=m/1')
    expect(given.composedDid).toMatch(/^did:epic:quor:redT:given\?dp=m\/1\/\d+\/\d+$/)
  })
})

describe('the Alastria resolver', () => {
  const resolve = getResolver().epic
  const network = hdkey.fromMasterSeed(Buffer.from('07'.repeat(32), 'hex'))
  const did = composeDid('quor', 'redT', String(network.publicExtendedKey()))

  it('builds the DID document from the key the DID URL derives', async () => {
    const didUrl = `${did}?dp=m/1/2`
    const result = await resolve(did, { didUrl } as any, {} as any, { accept: 'application/did+json' })
    expect(result.didResolutionMetadata).toEqual({ contentType: 'application/did+json' })
    const [method] = result.didDocument!.verificationMethod!
    expect(method.id).toBe(didUrl)
    expect(method.publicKeyJwk).toEqual(expect.objectContaining({ kty: 'EC', crv: 'secp256k1' }))
    expect(result.didDocument!.authentication).toEqual([didUrl])
  })

  it('refuses a representation it does not give, and a DID that is not Epic', async () => {
    const unsupported = await resolve(did, { didUrl: did } as any, {} as any, { accept: 'text/html' })
    expect(unsupported.didResolutionMetadata).toEqual({
      error: 'invalidDid',
      message: 'Representation "text/html" is not supported',
    })
    const other = await resolve('did:web:x', { didUrl: 'did:web:x:y:z' } as any, {} as any, {})
    expect(other.didResolutionMetadata.message).toBe('EPIC method not valid: web')
  })

  it('parses DIDs and DID URLs', () => {
    expect(parseDidUrl(`${did}?dp=m/1`)).toEqual(
      expect.objectContaining({ method: 'epic', type: 'quor', network: 'redT', query: 'dp=m/1' }),
    )
    expect(parseDidUrl(did).query).toBe('')
    expect(() => parseDid('did:epic:short')).toThrow('EPIC DID not valid: did:epic:short')
  })
})
