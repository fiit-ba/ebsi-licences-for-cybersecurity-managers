// The ID token the wallet answers an authorization server with, the trust framework
// a DID belongs to, presentations' envelopes and the names of credential types.
import { SignJWT, decodeJwt, decodeProtectedHeader, generateKeyPair } from 'jose'
import { getPrivateKey } from '@infrastructure/persistence/keychain'
import { createKeyDid } from '@infrastructure/identity/keyDid/keyDid'
import { jwkFromSecretKey } from '@infrastructure/crypto/jwk'
import { createTokenResponse, createVp, filterCredentialType, getTrustedFrameworkFromDid } from './utils'

jest.mock('@infrastructure/persistence/keychain', () => ({
  getPrivateKey: jest.fn(async () => '0x' + '03'.repeat(32)),
}))

const SECRET = '0x' + '01'.repeat(32)
const { d: _d, ...publicJwk } = jwkFromSecretKey(SECRET) as any
const DID = createKeyDid(publicJwk)

const idTokenRequest = async (payload: Record<string, unknown>) => {
  const { privateKey } = await generateKeyPair('ES256')
  return new SignJWT(payload).setProtectedHeader({ alg: 'ES256' }).sign(privateKey)
}

describe('createTokenResponse', () => {
  it('answers with an ID token for the request’s nonce and state, signed by the binding key', async () => {
    const request = await idTokenRequest({ aud: DID, nonce: 'nonce-1', state: 'state-1' })
    const { signedToken } = await createTokenResponse({
      credential_issuer: 'https://issuer.example',
      subjectDid: DID,
      tokenRequest: request,
      authorization_server: 'https://auth.example',
      extra_payload: { extra: true },
      privateKey: SECRET,
    })
    const payload = decodeJwt(signedToken)
    expect(payload).toEqual(
      expect.objectContaining({
        nonce: 'nonce-1',
        state: 'state-1',
        extra: true,
        iss: DID,
        sub: DID,
        aud: 'https://auth.example',
      }),
    )
    expect((payload.exp as number) - (payload.iat as number)).toBe(15 * 60)
    expect(decodeProtectedHeader(signedToken).alg).toBe('ES256')
    expect(getPrivateKey).not.toHaveBeenCalled()
  })

  it('uses the wallet’s own key when given none, and leaves out a state the request had not', async () => {
    const request = await idTokenRequest({ nonce: 'nonce-2' })
    const { signedToken } = await createTokenResponse({
      credential_issuer: 'https://issuer.example',
      subjectDid: 'did:web:unknown',
      tokenRequest: request,
      authorization_server: 'https://auth.example',
    })
    expect(getPrivateKey).toHaveBeenCalled()
    expect(decodeJwt(signedToken)).not.toHaveProperty('state')
    expect(decodeJwt(signedToken).iss).toBe('')
  })
})

describe('getTrustedFrameworkFromDid', () => {
  it.each([
    ['did:epic:quor:redT:x', 'epic'],
    ['did:key:z123', 'ebsi'],
    ['did:ebsi:zabc', 'ebsi'],
    ['did:lac:main:0x1', 'Lacchain'],
    ['did:web:example.com', 'Unknown'],
  ])('%s belongs to %s', (did, framework) => {
    expect(getTrustedFrameworkFromDid(did)).toBe(framework)
  })
})

describe('createVp', () => {
  it('wraps credentials in a presentation of the holder', () => {
    expect(createVp({ holder: DID, verifiableCredential: ['vc'] })).toEqual({
      '@context': ['https://www.w3.org/2018/credentials/v1'],
      id: 'urn:uuid:00000000-0000-4000-8000-000000000000',
      type: ['VerifiablePresentation'],
      holder: DID,
      verifiableCredential: ['vc'],
    })
  })
})

describe('filterCredentialType', () => {
  it('names the specific types, or says the type is unknown', () => {
    expect(filterCredentialType(['VerifiableCredential', 'VerifiableAttestation', 'TrustedCredential'])).toHaveLength(1)
    expect(filterCredentialType(['VerifiableCredential', 'CybersecurityManagerLicence'])).toHaveLength(1)
    expect(filterCredentialType(undefined as any)).toHaveLength(1)
  })
})
