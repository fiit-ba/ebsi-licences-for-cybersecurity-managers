// EBSI's did:key for natural persons: the public JWK's required members as canonical
// JSON (sorted, nothing else), under the jwk_jcs-pub multicodec (0xeb51), base58btc
// encoded. It replaces @cef-ebsi/key-did-resolver 1.1.0 (EUPL) and does what that
// package did with the wallet's patch to it, "oct" keys included, down to its error
// messages: keyDid.vectors.json holds what the package returned, and keyDid.test.ts
// checks this module against it.
import bs58 from 'bs58'
import type { DIDDocument, DIDResolutionOptions, DIDResolutionResult, DIDResolver, JsonWebKey } from 'did-resolver'
// The WHATWG decoder the package used, also on the phone, where Buffer would decode
// malformed UTF-8 differently.
import { TextDecoder, TextEncoder } from 'text-encoding'

const METHOD = 'did:key:'
const BASE58BTC = 'z'
const JWK_JCS_PUB = 0xeb51
const DID_LD_JSON = 'application/did+ld+json'
const DID_JSON = 'application/did+json'

/** The members each key type requires, and how an error names them. */
const REQUIRED = new Map<string, [string, string][]>([
  [
    'EC',
    [
      ['crv', '"crv" (Curve) Parameter'],
      ['x', '"x" (X Coordinate) Parameter'],
      ['y', '"y" (Y Coordinate) Parameter'],
    ],
  ],
  [
    'OKP',
    [
      ['crv', '"crv" (Subtype of Key Pair) Parameter'],
      ['x', '"x" (Public Key) Parameter'],
    ],
  ],
  [
    'RSA',
    [
      ['e', '"e" (Exponent) Parameter'],
      ['n', '"n" (Modulus) Parameter'],
    ],
  ],
  ['oct', [['k', '"k" (Key Value) Parameter']]],
])

type Jwk = Record<string, unknown>

/** A DID that cannot be resolved, with the DID Resolution error code it reports. */
class ResolutionError extends Error {
  readonly code: 'invalidDid' | 'representationNotSupported'

  constructor(code: 'invalidDid' | 'representationNotSupported', message: string) {
    super(message)
    this.code = code
  }
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** An object literal or one without a prototype, as lodash's isPlainObject has it. */
const isPlainObject = (value: unknown): value is Jwk => {
  if (Object.prototype.toString.call(value) !== '[object Object]') return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === null || prototype === Object.prototype
}

/** The JWK's required members, sorted, after checking it has them all as non-empty strings. */
const requiredMembers = (jwk: unknown): string[] => {
  if (!isPlainObject(jwk)) throw new Error('JWK must be an object')
  const required = typeof jwk.kty === 'string' ? REQUIRED.get(jwk.kty) : undefined
  if (!required) throw new Error('"kty" (Key Type) Parameter missing or unsupported')
  for (const [name, description] of required) {
    const value = jwk[name]
    if (typeof value !== 'string' || !value) throw new Error(`${description} missing or invalid`)
  }
  return [...required.map(([name]) => name), 'kty'].sort()
}

/** The JWK reduced to its required members, in canonical order. */
const canonical = (jwk: Jwk, members: string[]): Jwk => Object.fromEntries(members.map((name) => [name, jwk[name]]))

/** `value` as an unsigned varint. */
const varint = (value: number): number[] => {
  const bytes: number[] = []
  for (; value >= 0x80; value = Math.floor(value / 0x80)) bytes.push((value & 0x7f) | 0x80)
  bytes.push(value)
  return bytes
}

/** The unsigned varint at the start of `bytes`, and its length, read as multiformats reads it. */
const readVarint = (bytes: Uint8Array): [number, number] => {
  let value = 0
  let shift = 0
  let index = 0
  let byte: number
  do {
    if (index >= bytes.length) throw new RangeError('Could not decode varint')
    byte = bytes[index++]
    value += shift < 28 ? (byte & 0x7f) << shift : (byte & 0x7f) * Math.pow(2, shift)
    shift += 7
  } while (byte >= 0x80)
  return [value, index]
}

/**
 * The `did:key` of a public JWK. Only the members its key type requires are kept,
 * so private and optional members never reach the DID.
 *
 * @throws Error when the JWK is not an object of a supported key type with its required members.
 */
export const createKeyDid = (jwk: unknown): string => {
  const json = JSON.stringify(canonical(jwk as Jwk, requiredMembers(jwk)))
  const bytes = Uint8Array.from([...varint(JWK_JCS_PUB), ...encoder.encode(json)])
  return METHOD + BASE58BTC + bs58.encode(bytes)
}

/** The public JWK a `did:key` identifier carries, refusing any that is not in canonical form. */
const decodeJwk = (bytes: Uint8Array): JsonWebKey => {
  const jwk = JSON.parse(decoder.decode(bytes))
  const members = requiredMembers(jwk)
  if (JSON.stringify(jwk) !== JSON.stringify(canonical(jwk, members)))
    throw new Error('The JWK embedded in the DID is not correctly formatted')
  return jwk
}

/** The DID document of a `did:key`. */
const didDocument = (did: unknown, contentType: string): DIDDocument => {
  if (!did || typeof did !== 'string') throw new ResolutionError('invalidDid', 'The DID must be a string')
  if (!did.startsWith(METHOD)) throw new ResolutionError('invalidDid', `The DID must start with "${METHOD}"`)
  const identifier = did.substring(METHOD.length)
  if (!identifier.startsWith(BASE58BTC))
    throw new ResolutionError(
      'invalidDid',
      `The method-specific identifier must start with "${BASE58BTC}" (multibase base58btc-encoded)`,
    )
  let code: number
  let key: Uint8Array
  try {
    const bytes = bs58.decode(identifier.substring(BASE58BTC.length))
    const [value, length] = readVarint(bytes)
    code = value
    key = bytes.slice(length)
  } catch {
    throw new ResolutionError(
      'invalidDid',
      'The method-specific identifier is not a valid multibase base58btc-encoded string',
    )
  }
  if (code !== JWK_JCS_PUB) throw new ResolutionError('invalidDid', `Unsupported codec ${code}`)
  let publicKeyJwk: JsonWebKey
  try {
    publicKeyJwk = decodeJwk(key)
  } catch (error) {
    throw new ResolutionError('invalidDid', error instanceof Error ? error.message : 'Unknown error')
  }
  const keyId = `${did}#${identifier}`
  return {
    ...(contentType === DID_LD_JSON && {
      '@context': ['https://www.w3.org/ns/did/v1', 'https://w3id.org/security/suites/jws-2020/v1'],
    }),
    id: did,
    verificationMethod: [{ id: keyId, type: 'JsonWebKey2020', controller: did, publicKeyJwk }],
    authentication: [keyId],
    assertionMethod: [keyId],
    capabilityInvocation: [keyId],
    capabilityDelegation: [keyId],
  }
}

/** Resolves a `did:key` to its DID document, as JSON-LD unless the caller accepts plain JSON. */
const resolve: DIDResolver = async (did, _parsed, _resolver, options?: DIDResolutionOptions) => {
  const contentType = options?.accept || DID_LD_JSON
  try {
    if (contentType !== DID_LD_JSON && contentType !== DID_JSON)
      throw new ResolutionError('representationNotSupported', `Representation "${contentType}" is not supported`)
    return {
      didDocument: didDocument(did, contentType),
      didDocumentMetadata: {},
      didResolutionMetadata: { contentType },
    }
  } catch (error) {
    const result: DIDResolutionResult = {
      didDocument: null,
      didDocumentMetadata: {},
      didResolutionMetadata: {
        error: error instanceof ResolutionError ? error.code : 'invalidDid',
        message: error instanceof Error ? error.message : 'Unknown error',
      },
    }
    return result
  }
}

/** The `did:key` method for did-resolver's Resolver. */
export const getKeyDidResolver = (): Record<'key', DIDResolver> => ({ key: resolve })
