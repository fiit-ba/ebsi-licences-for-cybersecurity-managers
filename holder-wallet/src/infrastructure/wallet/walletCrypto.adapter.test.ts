// The identity key as JWKs and hex: every value at its full 32 bytes, however many of them
// lead with zero. The private key 1 makes the public key secp256k1's generator point.
import { jwkKeysFromPrivateKey } from './walletCrypto.adapter'

jest.mock('@infrastructure/crypto/legacyCrypto', () => ({ encryptData: jest.fn() }))
jest.mock('@infrastructure/identity/hd-wallets', () => ({ generateIdentityWallet: jest.fn() }))

const GX = '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const GY = '483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8'
const base64url = (hex: string) => Buffer.from(hex, 'hex').toString('base64url')

describe('the identity key as JWKs', () => {
  it('keeps the leading zero bytes of a key and gives the generator point for 1', () => {
    const one = '00'.repeat(31) + '01'
    const keys = jwkKeysFromPrivateKey('0x' + one)

    expect(keys.publicKeyJWK).toEqual({ crv: 'secp256k1', kty: 'EC', x: base64url(GX), y: base64url(GY) })
    expect(keys.privateKeyJWK).toEqual({ ...keys.publicKeyJWK, d: base64url(one) })
    expect(keys.privateKeyHex).toBe(one)
    expect(keys.publicKeyHex).toBe('04' + GX + GY)
  })

  it('reads a full-length key unchanged', () => {
    const key = 'c87509a1c067bbde78beb793e6fa76530b6382a4c0241e5e4a9ec0a0f44dc0d3'
    const keys = jwkKeysFromPrivateKey('0x' + key)

    expect(keys.privateKeyHex).toBe(key)
    expect(keys.privateKeyJWK.d).toBe(base64url(key))
    expect(Buffer.from(keys.publicKeyJWK.x, 'base64url')).toHaveLength(32)
    expect(Buffer.from(keys.publicKeyJWK.y, 'base64url')).toHaveLength(32)
  })
})
