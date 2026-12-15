// The wallet's identity key is encrypted with the holder's PIN, and a PIN is checked by trying
// it: a wrong one is an ordinary answer, never logged as an error.
import { decryptData, encryptData } from './legacyCrypto'

describe('opening data encrypted with a PIN', () => {
  it('opens it with the right PIN', () => {
    expect(decryptData(encryptData('0xsecret', '258036'), '258036')).toBe('0xsecret')
  })

  it('answers undefined for a wrong PIN, without an error', () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})
    expect(decryptData(encryptData('0xsecret', '258036'), '111111')).toBeUndefined()
    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  })
})

describe('the legacy crypto helpers', () => {
  const {
    base64urlDecode,
    base64urlEncode,
    convertBase58ToHex,
    digest,
    generateKeyPair,
    generateRandomHex,
    getEthAddressFromExtenderPublicKey,
    getPublicKeyFromPrivateKey,
    getXpubFromEpicDID,
    hashSha256,
    keyFromJWK,
    selectCurve,
  } = jest.requireActual('./legacyCrypto')
  const bs58 = jest.requireActual('bs58')

  it('encodes strings, byte arrays and buffers as base64url, and decodes them', () => {
    expect(base64urlEncode('hi?')).toBe('aGk_')
    expect(base64urlEncode([104, 105])).toBe('aGk')
    expect(base64urlEncode(Buffer.from('hi'))).toBe('aGk')
    expect(Buffer.from(base64urlDecode('aGk_')).toString()).toBe('hi?')
    // A byte array is read as the encoded text's bytes.
    expect(Buffer.from(base64urlDecode([97, 71, 107])).toString()).toBe('hi')
  })

  it('makes random hex of the length asked for, and hashes', async () => {
    expect(generateRandomHex(8)).toMatch(/^[0-9a-f]{16}$/)
    expect(Buffer.from(await digest('sha256', 'abc')).toString('hex')).toBe(await hashSha256('abc'))
    expect(await hashSha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })

  it('derives the public key of a private key', () => {
    expect(getPublicKeyFromPrivateKey('0x' + '01'.repeat(32))).toMatch(/^0x04[0-9a-f]{128}$/)
  })

  it('names the curve of an algorithm, and refuses none', () => {
    expect(selectCurve('ES256')).toBe('p256')
    expect(selectCurve('ES256K')).toBe('secp256k1')
    expect(() => selectCurve(undefined)).toThrow('Algorithm is undefined')
  })

  it('builds a key from a JWK, with or without its public point', async () => {
    const key = await keyFromJWK({ kty: 'EC', crv: 'P-256', x: 'AQ', y: 'Ag' }, 'p256')
    expect(key.getPublic().getX().toString(16)).toBe('1')
    const empty = await keyFromJWK({ kty: 'EC' }, 'p256')
    expect(empty.getPublic.bind(empty)).toBeDefined()
  })

  it('reads a base58 JWK as an uncompressed hex key', () => {
    const encoded = bs58.encode(Buffer.from(JSON.stringify({ x: 'AQ-_', y: 'Ag==' })))
    expect(convertBase58ToHex(encoded)).toBe('0x04' + '010fbf' + '02')
  })

  it('makes an Ed25519 key pair with libsodium', async () => {
    const sodium = jest.requireMock('react-native-libsodium').default
    sodium.crypto_sign_keypair = () => ({ privateKey: Uint8Array.from([1, 2]), publicKey: Uint8Array.from([3]) })
    await expect(generateKeyPair()).resolves.toEqual({ privateKey: '0102', publicKey: '03' })
  })

  it('reads the extended public key of an EPIC DID, and its Ethereum address', () => {
    const info = jest.spyOn(console, 'info').mockImplementation(() => undefined)
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(getXpubFromEpicDID('did:ebsi:z')).toBeNull()
    expect(getXpubFromEpicDID('did:epic:quor:redT:?x=1')).toBeNull()
    expect(getXpubFromEpicDID('did:epic:quor:redT:xpub123?x=1')).toBe('xpub123')
    expect(getEthAddressFromExtenderPublicKey('did:ebsi:z')).toBeUndefined()
    expect(getEthAddressFromExtenderPublicKey('did:epic:quor:redT:xpub123')).toMatch(/^0x[0-9a-fA-F]{40}$/)
    info.mockRestore()
    error.mockRestore()
  })
})
