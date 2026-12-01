import { Resolver } from 'did-resolver'
import { ec as EC } from 'elliptic'
import { createKeyDid, getKeyDidResolver } from './keyDid'
import vectors from './keyDid.vectors.json'

// keyDid.vectors.json holds what @cef-ebsi/key-did-resolver 1.1.0, with the wallet's
// patch, returned for keys of every type it supports, for refused JWKs, and for valid
// and malformed DIDs, before this module replaced it.
const resolve = getKeyDidResolver().key
const thrown = (fn: () => unknown) => {
  try {
    fn()
  } catch (error) {
    return (error as Error).message
  }
  return undefined
}

describe('did:key for EBSI natural persons', () => {
  it('gives every recorded JWK the DID, or the refusal, the EBSI library gave it', () => {
    for (const { input, ...expected } of vectors.create) {
      if ('did' in expected) expect(createKeyDid(input)).toBe(expected.did)
      else expect(thrown(() => createKeyDid(input))).toBe(expected.error)
    }
  })

  it('resolves every recorded DID as the EBSI library did', async () => {
    for (const { did, result, ...options } of vectors.resolve) {
      await expect(resolve(did as string, null as never, null as never, options)).resolves.toEqual(result)
    }
  })

  it('encodes only the members the key type requires, in canonical order', () => {
    const key = new EC('p256').genKeyPair()
    const jwk = {
      kty: 'EC',
      crv: 'P-256',
      x: Buffer.from(key.getPublic().getX().toArray('be', 32)).toString('base64url'),
      y: Buffer.from(key.getPublic().getY().toArray('be', 32)).toString('base64url'),
    }
    const did = createKeyDid(jwk)
    // '{"crv":"P-256","kty":"EC","x":"' is the same for every P-256 key.
    expect(did.startsWith('did:key:z2dmzD81cgPx8Vki7JbuuMmFYrWPgYoytykUZ3eyqht1j9Kb')).toBe(true)
    expect(createKeyDid({ d: key.getPrivate('hex'), kid: 'k', ...jwk, use: 'sig' })).toBe(did)
    expect(createKeyDid(Object.assign(Object.create(null), jwk))).toBe(did)
    class Jwk {
      kty = 'EC'
    }
    expect(thrown(() => createKeyDid(new Jwk()))).toBe('JWK must be an object')
  })

  it("is did-resolver's did:key method", async () => {
    const [{ did }] = vectors.create as { did: string }[]
    const { didDocument } = await new Resolver(getKeyDidResolver()).resolve(`${did}#${did.slice('did:key:'.length)}`)
    expect(didDocument?.verificationMethod?.[0]).toEqual({
      id: `${did}#${did.slice('did:key:'.length)}`,
      type: 'JsonWebKey2020',
      controller: did,
      publicKeyJwk: vectors.create[0].input,
    })
  })
})
