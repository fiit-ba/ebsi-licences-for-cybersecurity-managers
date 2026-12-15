// Test support, not shipped: licences as the wallet stores them, built as SD-JWTs
// (an issuer-signed JWT and its disclosures) without a real signature. Code that
// only reads a licence (claimsOf, optionalAttributes, withDisclosed) accepts them.
import { base64url } from 'jose'
import { digestOf } from '@domain/credentials/sdJwt'
import type { CredentialData } from '@infrastructure/openid/types'

export const LICENCE_TYPES = ['VerifiableCredential', 'VerifiableAttestation', 'CybersecurityManagerLicence']

const segment = (value: unknown): string => base64url.encode(JSON.stringify(value))

/** One attribute as the issuer hands it over: [salt, name, value]. */
export const disclosureOf = (name: string, value: unknown, salt = `salt-${name}`): string =>
  segment([salt, name, value])

export type LicenceOptions = {
  /** Attributes signed in the clear. */
  subject?: Record<string, unknown>
  /** Attributes the holder may keep to themselves (selectively disclosable). */
  optional?: Record<string, unknown>
  /** Anything else of the `vc` claim, over the defaults. */
  vc?: Record<string, unknown>
  /** Claims beside `vc` in the JWT's payload. */
  payload?: Record<string, unknown>
}

/** A licence's SD-JWT, every optional attribute disclosed. */
export const licenceToken = ({ subject = {}, optional = {}, vc = {}, payload = {} }: LicenceOptions = {}): string => {
  const disclosures = Object.entries(optional).map(([name, value]) => disclosureOf(name, value))
  const body = {
    iss: 'did:ebsi:zTi',
    ...payload,
    vc: {
      id: 'urn:uuid:licence-1',
      type: LICENCE_TYPES,
      issuer: 'did:ebsi:zTi',
      validUntil: '2030-01-01T00:00:00Z',
      credentialSchema: [{ id: 'https://schemas.example/zLicence', type: 'FullJsonSchemaValidator2021' }],
      termsOfUse: [{ id: 'https://tir.example/issuers/did:ebsi:zTi/attributes/a-ti', type: 'IssuanceCertificate' }],
      credentialStatus: { type: 'PlrLedgerStatusEntry', contract: '0x' + 'cc'.repeat(20), chainId: 1337 },
      credentialSubject: { id: 'did:key:zHolder', ...subject, _sd: disclosures.map(digestOf) },
      ...vc,
    },
  }
  return `${segment({ alg: 'ES256', typ: 'JWT' })}.${segment(body)}.c2lnbmF0dXJl~${disclosures
    .map((disclosure) => `${disclosure}~`)
    .join('')}`
}

/** A licence as the wallet's keychain lists it. */
export const storedLicence = (token: string, overrides: Partial<CredentialData> = {}): CredentialData => ({
  id: 'licence-1',
  issuer: 'did:ebsi:zTi',
  issuerUri: 'https://backoffice.example',
  validFrom: '2026-01-01T00:00:00Z',
  expirationDate: '2030-01-01T00:00:00Z',
  credential: token as unknown as CredentialData['credential'],
  status: 'Active' as CredentialData['status'],
  ...overrides,
})
