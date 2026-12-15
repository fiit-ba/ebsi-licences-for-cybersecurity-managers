// The wallet's own JWT signing (ES256 with its P-256 keys, ES256K for EPIC), checked
// with its own verifier and with jose's.
import { ec as EC } from 'elliptic'
import { decodeJwt, decodeProtectedHeader, importJWK, jwtVerify } from 'jose'
import { createKeyDid } from '@infrastructure/identity/keyDid/keyDid'
import { getAlastriaSignerConfig } from '@infrastructure/identity/alastria/signer'
import { jwkFromSecretKey } from './jwk'
import { isJWT, signJWT, verifyJwt } from './jwt'

jest.mock('@infrastructure/identity/alastria/signer', () => ({
  getAlastriaSignerConfig: jest.fn(async () => ({ composedDid: 'did:epic:composed', secret: '0x' + '02'.repeat(32) })),
}))
jest.mock('@infrastructure/identity/alastria/did-resolver/resolver', () => ({
  getResolver: () => ({
    epic: async (did: string) => ({ didDocument: { verificationMethod: [{ id: `${did}#keys-1` }] } }),
  }),
}))

const SECRET = '0x' + '01'.repeat(32)
const publicJwk = () => {
  const { d: _d, ...jwk } = jwkFromSecretKey(SECRET) as any
  return jwk
}

describe('signJWT', () => {
  it('signs ES256 with an EBSI did:key, naming its verification method', async () => {
    const did = createKeyDid(publicJwk())
    const token = await signJWT({
      header: { typ: 'JWT', kid: did },
      trustedFramework: 'ebsi',
      payload: { iss: did, nonce: 'n' },
      privateKey: SECRET,
    })
    expect(decodeProtectedHeader(token)).toEqual({
      typ: 'JWT',
      kid: `${did}#${did.slice('did:key:'.length)}`,
      alg: 'ES256',
    })
    await expect(jwtVerify(token, await importJWK(publicJwk(), 'ES256'))).resolves.toBeTruthy()
    const key = new EC('p256').keyFromPrivate(SECRET.slice(2))
    expect(await verifyJwt(token, key)).toBe(true)
    expect(await verifyJwt(token, new EC('p256').keyFromPrivate('02'.repeat(32)))).toBe(false)
  })

  it('signs ES256 without a kid for any other framework, and with the default header', async () => {
    const token = await signJWT({ payload: { a: 1 }, privateKey: SECRET })
    expect(decodeProtectedHeader(token)).toEqual({ typ: 'JWT', alg: 'ES256' })
    expect(decodeJwt(token)).toEqual({ a: 1 })
    const ebsiWithoutKid = await signJWT({
      header: { typ: 'JWT' },
      trustedFramework: 'ebsi',
      payload: {},
      privateKey: SECRET,
    })
    expect(decodeProtectedHeader(ebsiWithoutKid).kid).toBeUndefined()
  })

  it('signs ES256K as the composed EPIC DID, as holder of a presentation too', async () => {
    const token = await signJWT({
      header: { typ: 'JWT', kid: 'did:epic:holder' },
      trustedFramework: 'epic',
      payload: { vp: { holder: 'x' } },
      privateKey: SECRET,
    })
    expect(getAlastriaSignerConfig).toHaveBeenCalledWith(SECRET, 'did:epic:holder#keys-1')
    expect(decodeProtectedHeader(token)).toEqual(expect.objectContaining({ alg: 'ES256K', kid: 'did:epic:composed' }))
    expect(decodeJwt(token)).toEqual({
      iss: 'did:epic:composed',
      sub: 'did:epic:composed',
      vp: { holder: 'did:epic:composed' },
    })
    const key = new EC('secp256k1').keyFromPrivate('02'.repeat(32))
    expect(await verifyJwt(token, key)).toBe(true)
    await signJWT({
      header: { typ: 'JWT', kid: 'did:epic:holder' },
      trustedFramework: 'epic',
      payload: {},
      privateKey: SECRET,
    })
  })

  it('refuses to sign without a key, and reports a key it cannot use', async () => {
    await expect(signJWT({ payload: {}, privateKey: null })).rejects.toBe('ERROR_NO_PRIVATE_KEY')
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(signJWT({ payload: {}, privateKey: 'x' })).rejects.toBeTruthy()
    expect(error).toHaveBeenCalledWith('Error signing JWT -', expect.anything())
    error.mockRestore()
  })
})

describe('isJWT', () => {
  it('tells a JWT from anything else', async () => {
    expect(isJWT(await signJWT({ payload: { a: 1 }, privateKey: SECRET }))).toBe(true)
    expect(isJWT('not a jwt')).toBe(false)
    expect(isJWT(undefined as any)).toBe(false)
  })
})
