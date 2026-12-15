// Keys as JWKs, from a private key or an uncompressed public key.
import { ec as EC } from 'elliptic'
import { jwkFromPublicKey, jwkFromSecretKey } from './jwk'

const SECRET = '0x' + '01'.repeat(32)

describe('JWKs from keys', () => {
  it('gives the P-256 JWK of a private key, with or without its 0x', () => {
    const jwk = jwkFromSecretKey(SECRET) as any
    expect(jwk).toEqual(expect.objectContaining({ kty: 'EC', crv: 'P-256' }))
    expect(jwk.d).toBe(Buffer.from('01'.repeat(32), 'hex').toString('base64url'))
    expect(jwkFromSecretKey('01'.repeat(32))).toEqual(jwk)
    expect((jwkFromSecretKey(SECRET, 'secp256k1') as any).crv).toBe('secp256k1')
  })

  it('gives the JWK of an uncompressed public key, the same point as its private key', () => {
    const point = new EC('p256').keyFromPrivate('01'.repeat(32)).getPublic('hex').slice(2)
    const fromPublic = jwkFromPublicKey('0x' + point) as any
    const fromSecret = jwkFromSecretKey(SECRET) as any
    expect([fromPublic.x, fromPublic.y]).toEqual([fromSecret.x, fromSecret.y])
    expect(fromPublic.d).toBeUndefined()
    expect((jwkFromPublicKey(point, 'secp256k1') as any).crv).toBe('secp256k1')
  })

  it('refuses a compressed public key', () => {
    expect(() => jwkFromPublicKey('02' + 'ab'.repeat(32))).toThrow('Compressed public keys are not allowed')
    expect(() => jwkFromPublicKey('0x03' + 'ab'.repeat(32))).toThrow('Compressed public keys are not allowed')
  })
})
