// ES256 and ES256K signatures as the verifier checks them, and the P-256 key of a holder's did:key.
import { base64url } from 'jose'
import { ec as EC } from 'elliptic'
import { Resolver } from 'did-resolver'
import { createKeyDid } from '@infrastructure/identity/keyDid/keyDid'
import { sha256 } from '@infrastructure/crypto/p256'
import { didKeyJwk, verifyEs256, verifyEs256k } from './es256'

const encode = (value: object) => base64url.encode(JSON.stringify(value))
const bytesOf = (hex: string) => Uint8Array.from(Buffer.from(hex.padStart(64, '0'), 'hex'))
const coordinate = (value: { toString: (base: number) => string }) => base64url.encode(bytesOf(value.toString(16)))

/** A JWS signed with a key of the curve, and the key's public JWK. */
const signed = (curve: 'p256' | 'secp256k1', alg: string) => {
  const ec = new EC(curve)
  const key = ec.genKeyPair()
  const point = key.getPublic()
  const jwk = {
    kty: 'EC',
    crv: curve === 'p256' ? 'P-256' : 'secp256k1',
    x: coordinate(point.getX()),
    y: coordinate(point.getY()),
  }
  const input = `${encode({ alg })}.${encode({ sub: 'x' })}`
  const signature = key.sign(Array.from(sha256(input)))
  const raw = new Uint8Array(64)
  raw.set(bytesOf(signature.r.toString(16)), 0)
  raw.set(bytesOf(signature.s.toString(16)), 32)
  return { jws: `${input}.${base64url.encode(raw)}`, jwk, input }
}

describe('an ES256 signature', () => {
  const { jws, jwk, input } = signed('p256', 'ES256')

  it('verifies with its key', () => {
    expect(verifyEs256(jws, jwk as any)).toBe(true)
  })

  it('does not verify with another key or over another payload', () => {
    expect(verifyEs256(jws, signed('p256', 'ES256').jwk as any)).toBe(false)
    expect(verifyEs256(`${encode({ alg: 'ES256' })}.${encode({ sub: 'y' })}.${jws.split('.')[2]}`, jwk as any)).toBe(
      false,
    )
  })

  it('is refused when it is not 64 bytes', () => {
    expect(verifyEs256(`${input}.${base64url.encode(new Uint8Array(70))}`, jwk as any)).toBe(false)
  })

  it('is refused, without an error, for a key that is not P-256 or a JWS that is not one', () => {
    expect(verifyEs256(jws, { ...jwk, crv: 'secp256k1' } as any)).toBe(false)
    expect(verifyEs256('not a jws', jwk as any)).toBe(false)
    expect(verifyEs256(undefined as any, jwk as any)).toBe(false)
  })
})

describe('an ES256K signature', () => {
  const { jws, jwk, input } = signed('secp256k1', 'ES256K')

  it('verifies with its secp256k1 key', () => {
    expect(verifyEs256k(jws, jwk)).toBe(true)
  })

  it('does not verify with another key', () => {
    expect(verifyEs256k(jws, signed('secp256k1', 'ES256K').jwk)).toBe(false)
  })

  it('is refused for a key that is not a secp256k1 JWK', () => {
    expect(verifyEs256k(jws, { ...jwk, crv: 'P-256' })).toBe(false)
    expect(verifyEs256k(jws, { ...jwk, kty: 'OKP' })).toBe(false)
    expect(verifyEs256k(jws, { kty: 'EC', crv: 'secp256k1', x: jwk.x })).toBe(false)
    expect(verifyEs256k(jws, undefined as any)).toBe(false)
  })

  it('is refused for a point not on the curve', () => {
    expect(verifyEs256k(jws, { ...jwk, y: jwk.x })).toBe(false)
  })

  it('is refused when it is not 64 bytes or not a JWS', () => {
    expect(verifyEs256k(`${input}.${base64url.encode(new Uint8Array(63))}`, jwk)).toBe(false)
    expect(verifyEs256k('header.payload', jwk)).toBe(false)
  })
})

describe("a holder's did:key", () => {
  const { jwk } = signed('p256', 'ES256')

  it('gives its P-256 key', async () => {
    expect(await didKeyJwk(createKeyDid(jwk))).toEqual(jwk)
  })

  it('gives nothing for another DID method or another kind of key', async () => {
    expect(await didKeyJwk('did:ebsi:zTi')).toBeNull()
    expect(await didKeyJwk(42 as any)).toBeNull()
    expect(await didKeyJwk(createKeyDid({ kty: 'OKP', crv: 'Ed25519', x: jwk.x }))).toBeNull()
    expect(await didKeyJwk(createKeyDid({ ...jwk, crv: 'secp256k1' }))).toBeNull()
  })

  it('gives nothing for a did:key that does not resolve', async () => {
    expect(await didKeyJwk('did:key:zNotAKey')).toBeNull()
    const resolve = jest.spyOn(Resolver.prototype, 'resolve').mockRejectedValueOnce(new Error('down'))
    expect(await didKeyJwk(createKeyDid(jwk))).toBeNull()
    resolve.mockRestore()
  })
})
