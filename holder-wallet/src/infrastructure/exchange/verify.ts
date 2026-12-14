// The verifier's own checks of a presented licence (design decisions D33,
// D34, D36), made with EBSI's registries and the ledger, never the back-office:
//   presentation  the JWT-VP is signed by the holder's did:key, for this
//                 exchange's challenge and this verifier's domain, just made
//   holder        the licence is bound to that DID (credentialSubject.id)
//   signature     the issuer's key from the DID Registry, as it stood when
//                 the licence was issued, verifies the licence
//   disclosures   every attribute the holder disclosed matches a digest the
//                 issuer signed (SD-JWT inside the JWT-VC); the rest stays
//                 hidden
//   issuer        the Trusted Issuers Registry accredits the issuer, through
//                 its TAO, up to a RootTAO the Support Office authorised, and
//                 nothing on the way is revoked
//   schema        the Trusted Schemas Registry's schemas accept it
//   status        the licence registry's record, through the Ledger API,
//                 found by the TI and the licence's id - the only source
//                 of truth about the licence: its own (TI, hash of this
//                 credential, dates), and valid, or not (suspended and
//                 revoked alike)
//   time          it is in force now
// URLs the licence names are followed only within the registries this
// wallet is configured with: the holder hands over the licence, and a
// URL in it could lead anywhere.
import { Schema, Validator } from 'jsonschema'
import { ebsi, issuersRegistryMarkers, supportOfficeDid } from '@infrastructure/config/Ebsi'
import {
  UntrustedRegistry,
  ledgerEntryOf,
  readLicenceStatus,
  recordDiffers,
  statusKeyOfCredential,
  trustLedgerEntry,
} from '@infrastructure/ledger'
import { reveal, split } from '@domain/credentials/sdJwt'
import { fetchWithin } from '@infrastructure/network/http'
import { PublicJwk, didKeyJwk, verifyEs256, verifyEs256k } from './es256'
import { canonicalSchemaId, issuersRegistryPath, sameSchema, schemaIdOf } from './references'
import { FieldSelection, Presentation, presentedJwtOf } from './protocol'
import type { CredentialEvidence, VerificationResult } from '@infrastructure/verifier/verifier.types'
import { base64url } from 'jose'

// Each read from EBSI's registries; generous, for a phone on a slow connection.
const FETCH_TIMEOUT_MS = 30000
const PRESENTATION_MAX_AGE_SECONDS = 300
const CLOCK_SKEW_SECONDS = 60
const MAX_CHAIN = 5

type Check = boolean | null

export type Checks = {
  presentation_valid: Check
  signature_valid: Check
  issuer_key_valid: Check
  disclosures_valid: Check
  issuer_accredited: Check
  schemas_valid: Check
  time_valid: Check
  holder_bound: Check
  status_available: Check
  record_matches: Check
  standing_valid: Check
}

// A DID document is asked for as one: EBSI's Core API v1 DID Registry refuses application/json (406).
const getJson = (url: string, accept = 'application/json') =>
  fetchWithin(url, { headers: { Accept: accept } }, FETCH_TIMEOUT_MS, (response) => {
    if (!response.ok) throw new Error(`${response.status} from ${url}`)
    return response.json()
  })

/**
 * A registry URL the licence names, moved onto the configured registry - or an error. The
 * markers say where the registry's paths start, in either shape of EBSI's APIs.
 */
export const rebase = (url: string, base: string, marker: string | string[]): string => {
  for (const each of Array.isArray(marker) ? marker : [marker]) {
    const at = String(url ?? '').indexOf(each)
    if (at !== -1)
      return `${base}/${String(url)
        .slice(at + each.length)
        .replace(/^\/+/, '')}`
  }
  throw new Error(`Not a ${String(marker)} URL: ${url}`)
}

const decodePayload = (jwt: string) =>
  JSON.parse(Buffer.from(base64url.decode(String(jwt).split('.')[1])).toString('utf8'))
const decodeHeader = (jwt: string) =>
  JSON.parse(Buffer.from(base64url.decode(String(jwt).split('.')[0])).toString('utf8'))

/** The P-256 key a DID document lists under `kid`, as it stood at `at`. */
const issuerKey = async (did: string, kid: string, at?: string): Promise<PublicJwk | null> => {
  const query = at ? `?valid-at=${encodeURIComponent(at)}` : ''
  const document = await getJson(
    `${ebsi.didRegistry()}/identifiers/${encodeURIComponent(did)}${query}`,
    'application/did+json, application/json',
  )
  const wanted = kid.startsWith(did) ? kid : `${did}#${kid.replace(/^#/, '')}`
  const method = (document?.verificationMethod ?? []).find((m: any) => m?.id === wanted)
  const asserts = (document?.assertionMethod ?? []).some(
    (ref: any) => (typeof ref === 'string' ? ref : ref?.id) === wanted,
  )
  if (!method?.publicKeyJwk || !asserts) return null
  return method.publicKeyJwk
}

const asList = (value: any): any[] => (Array.isArray(value) ? value : value ? [value] : [])

type ChainLink = { did: string; role: string }

/** What a DID is, by the accreditation it holds (component 3.2). */
const CHAIN_ROLES: Record<string, string> = {
  VerifiableAccreditationToAttest: 'TI',
  VerifiableAccreditationToAccredit: 'TAO',
  VerifiableAuthorisationForTrustChain: 'RootTAO',
}
const ROOT_TYPE = 'VerifiableAuthorisationForTrustChain'
const TIR_MARKER = issuersRegistryMarkers

type TirRecord = { did: string; attribute: { body: string; issuerType?: string } }

/** Every attribute the TIR holds for a DID (a link to the collection, component 3.3). */
const attributesOf = async (did: string): Promise<TirRecord[]> => {
  const tir = ebsi.trustedIssuersRegistry()
  const issuer = await getJson(`${tir}/issuers/${encodeURIComponent(did)}`)
  if (typeof issuer?.attributes !== 'string') throw new Error(`${did} is not in the TIR`)
  const listing = await getJson(rebase(issuer.attributes, tir, TIR_MARKER))
  return Promise.all(
    asList(listing?.items)
      .filter((item: any) => typeof item?.href === 'string')
      .map((item: any) => getJson(rebase(item.href, tir, TIR_MARKER))),
  )
}

// A link the accreditations write as an EBSI URI (`ebsi:pilot:issuers-registry:/issuers/…`) is
// read from the configured registry too.
const attributeAt = async (url: string): Promise<TirRecord> => {
  const tir = ebsi.trustedIssuersRegistry()
  const path = issuersRegistryPath(url)
  return getJson(path ? `${tir}/${path}` : rebase(url, tir, TIR_MARKER))
}

const taoByAttribute = new Map<string, Promise<string | undefined>>()

/**
 * The TAO that accredited a licence's TI, as the TI's accreditation in the Trusted Issuers
 * Registry names it (its `tao`); asked once per accreditation.
 */
export const issuerTaoOf = (vc: any): Promise<string | undefined> => {
  const term = asList(vc?.termsOfUse).find((entry: any) => entry?.id)
  if (!term) return Promise.resolve(undefined)
  const url = String(term.id)
  let tao = taoByAttribute.get(url)
  if (!tao) {
    tao = attributeAt(url).then((record: any) => (record?.attribute?.tao ? String(record.attribute.tao) : undefined))
    taoByAttribute.set(url, tao)
    tao.catch(() => taoByAttribute.delete(url))
  }
  return tao
}

/** An accreditation's VC and issuer, once its signature verifies with its issuer's DIDR key. */
const verifiedAccreditation = async (token: string, now: number) => {
  const header = decodeHeader(token)
  const payload = decodePayload(token)
  const vc = payload?.vc
  const issuer = String(payload?.iss ?? vc?.issuer ?? '')
  if (!vc || !issuer || !header?.kid) return null
  const key = await issuerKey(issuer, String(header.kid)).catch(() => null)
  // An accreditor signs with a P-256 (ES256) or secp256k1 (ES256K) assertion key.
  const verified =
    header.alg === 'ES256K' ? Boolean(key) && verifyEs256k(token, key as any) : Boolean(key) && verifyEs256(token, key!)
  if (!verified) return null
  const seconds = now / 1000
  const from = payload.nbf ?? (vc.validFrom ? Date.parse(vc.validFrom) / 1000 : undefined)
  const until = payload.exp ?? (vc.validUntil ? Date.parse(vc.validUntil) / 1000 : undefined)
  if ((from && from > seconds + 300) || (until && until <= seconds)) return null
  return { vc, issuer }
}

/**
 * Walk the trust chain from the issuer up (component 3.1), as the
 * back-office's verifier does (back-office/server/verification/credential.ts): at each level an
 * accreditation of the expected kind in the TIR, signed by the DID above, for
 * this one, in force, covering the licence's schema and type - up to a
 * RootTAO the Support Office authorised. An attribute marked revoked anywhere
 * on the way ends it.
 */
export const walkTrustChain = async (
  issuer: string,
  termsOfUse: any,
  schemaIds: string[],
  types: string[],
  now = Date.now(),
): Promise<{ ok: boolean; chain: ChainLink[]; reason?: string }> => {
  const chain: ChainLink[] = []
  const specific = types.filter((type) => !['VerifiableCredential', 'VerifiableAttestation'].includes(type))
  const covers = (vc: any) =>
    asList(vc?.credentialSubject?.accreditedFor).some(
      (scope: any) =>
        schemaIds.some((id) => sameSchema(id, scope?.schemaId)) &&
        specific.every((type) => asList(scope?.types).includes(type)),
    )
  // The licence's terms of use name the TI's accreditation; without
  // them, or when the TIR does not have that attribute, its attributes are
  // found by its DID.
  const term = asList(termsOfUse).find((entry) => entry?.id)
  let candidates: TirRecord[] = term
    ? await attributeAt(term.id).then(
        (record) => [record],
        () => attributesOf(issuer),
      )
    : await attributesOf(issuer)
  let subject = issuer
  let expected = 'VerifiableAccreditationToAttest'
  const visited = new Set<string>()
  for (let depth = 0; depth < MAX_CHAIN; depth++) {
    if (visited.has(subject)) break
    visited.add(subject)
    if (candidates.some((record) => String(record?.attribute?.issuerType ?? '').toLowerCase() === 'revoked')) {
      chain.push({ did: subject, role: 'Revoked' })
      return { ok: false, chain, reason: 'revoked' }
    }
    let chosen: { vc: any; issuer: string } | null = null
    for (const record of candidates) {
      if (record?.did !== subject || !record?.attribute?.body) continue
      const accreditation = await verifiedAccreditation(record.attribute.body, now)
      if (!accreditation || !asList(accreditation.vc.type).includes(expected)) continue
      if (accreditation.vc?.credentialSubject?.id !== subject) continue
      if (expected !== ROOT_TYPE && !covers(accreditation.vc)) continue
      chosen = accreditation
      break
    }
    if (!chosen) return { ok: false, chain, reason: `${subject} holds no ${expected} for this licence` }
    chain.push({ did: subject, role: CHAIN_ROLES[expected] })
    if (expected === ROOT_TYPE) {
      const trusted = Boolean(supportOfficeDid()) && chosen.issuer === supportOfficeDid()
      return trusted
        ? { ok: true, chain }
        : { ok: false, chain, reason: 'The RootTAO is not authorised by the Support Office' }
    }
    // Up one level: the parent's own accreditation, by its terms of use or its attributes.
    const parent = chosen.issuer
    const parentTerm = asList(chosen.vc.termsOfUse).find((entry) => entry?.id)
    candidates = parentTerm ? [await attributeAt(parentTerm.id)] : await attributesOf(parent)
    const parentTypes = candidates.flatMap((record) => {
      try {
        return asList(decodePayload(record.attribute.body)?.vc?.type)
      } catch {
        return []
      }
    })
    subject = parent
    expected = parentTypes.includes(ROOT_TYPE) ? ROOT_TYPE : 'VerifiableAccreditationToAccredit'
  }
  return { ok: false, chain, reason: 'The chain does not end at a trusted root' }
}

/** The id a reference names in a Trusted Schemas Registry (EBSI's, the pilot's or development's). */
const registrySchemaId = (reference: unknown): string | undefined =>
  /^https?:\/\/[^#?]+\/schemas\/([A-Za-z0-9._-]{1,200})$/.exec(String(reference ?? ''))?.[1]

/** A schema read by its id from the configured Trusted Schemas Registry. */
const schemaById = (id: string) => getJson(`${ebsi.trustedSchemasRegistry()}/schemas/${encodeURIComponent(id)}`)

/**
 * What a presented credential must meet: a holder may withhold any attribute it was given
 * selectively, so only the subject's id stays required (the issuer's schema says what it put in),
 * and a training's details may be shown without its name (`dependentRequired`).
 */
const presented = (schema: any) => {
  const copy = JSON.parse(JSON.stringify(schema ?? {}))
  for (const part of [copy, ...(Array.isArray(copy.allOf) ? copy.allOf : [])]) {
    const subject = part?.properties?.credentialSubject
    if (!subject || typeof subject !== 'object') continue
    if (Array.isArray(subject.required)) subject.required = subject.required.filter((key: unknown) => key === 'id')
    delete subject.dependentRequired
  }
  return copy
}

/**
 * A JSON Schema validator that also checks `maxContains` and `dependentRequired` (JSON Schema
 * 2019-09), which jsonschema 1.4 would ignore: the registry's status entry schema allows exactly
 * one PlrLedgerStatusEntry, and its licence schema accepts a training's details only with its name.
 */
export const schemaValidator = () => {
  const validator = new Validator()
  validator.attributes.maxContains = (instance, schema, options, ctx) => {
    const { contains, maxContains } = schema as { contains?: Schema; maxContains?: unknown }
    if (!Array.isArray(instance) || contains === undefined || typeof maxContains !== 'number') return ''
    const matching = instance.filter(
      (item, index) => validator.validate(item, contains, options, ctx.makeChild(contains, String(index))).valid,
    ).length
    return matching > maxContains ? `must contain at most ${maxContains} items matching "contains"` : ''
  }
  validator.attributes.dependentRequired = (instance, schema) => {
    const { dependentRequired } = schema as { dependentRequired?: Record<string, unknown> }
    if (!instance || typeof instance !== 'object' || Array.isArray(instance) || !dependentRequired) return ''
    for (const [key, needed] of Object.entries(dependentRequired))
      if (key in instance && Array.isArray(needed))
        for (const other of needed)
          if (!(String(other) in instance)) return `property ${String(other)} is required with ${key}`
    return ''
  }
  return validator
}

/** EBSI's Verifiable Attestation, which a schema extends and a credential does not name. */
const ATTESTATION_IDS = new Set(
  [
    'zH74MKkYTbQ6ZfTxufi6A3Aw8giS4piGm8dpgxFmkJjmu',
    '0xef484394a9c6622016a2e2e4eba7e093d96433474938fa2a70935697a139c5ec',
  ].map(canonicalSchemaId),
)

/**
 * The schemas a credential's own schema includes but its `credentialSchema` does not name. The
 * licence schema leaves this to verifiers, since a schema cannot name its own id: a licence names
 * its own schema, the status entry schema and EBSI's IssuanceCertificate type extension, which
 * its own includes; EBSI's Verifiable Attestation, which every schema extends, is not named.
 */
export const unnamedSchemas = (own: any, named: string[]): string[] => {
  // A registry may write an id as base58 (`z…`) or hex (`0x…`); both name the same schema.
  const listed = new Set(
    named
      .map(schemaIdOf)
      .filter((id): id is string => Boolean(id))
      .map(canonicalSchemaId),
  )
  const included = asList(own?.allOf)
    .map((part: any) => schemaIdOf(part?.$ref))
    .filter((id): id is string => Boolean(id) && !ATTESTATION_IDS.has(canonicalSchemaId(id!)))
  return [...new Set(included)].filter((id) => !listed.has(canonicalSchemaId(id)))
}

/**
 * What the licence schema leaves to verifiers about its dates, since JSON Schema cannot compare
 * them: `issueDate` is the UTC date of `validFrom` and `issuanceDate`; `examDate` and
 * `trainingEnd` are not after `issueDate`; `trainingEnd` is not before `trainingStart`. Only the
 * attributes the holder disclosed are compared (as back-office/server/verification/licence-rules.ts).
 */
export const licenceDateProblem = (vc: any): string | undefined => {
  const subject = vc?.credentialSubject ?? {}
  const date = (key: string): string | undefined =>
    typeof subject[key] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(subject[key]) ? subject[key] : undefined
  const utcDate = (value: unknown) => {
    const time = typeof value === 'string' ? Date.parse(value) : NaN
    return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : undefined
  }
  const issued = date('issueDate')
  if (issued)
    for (const key of ['validFrom', 'issuanceDate'])
      if (vc[key] !== undefined && utcDate(vc[key]) !== issued) return `issueDate is not the date of ${key}`
  for (const key of ['examDate', 'trainingEnd']) {
    const value = date(key)
    if (issued && value && value > issued) return `${key} is after issueDate`
  }
  const start = date('trainingStart')
  const end = date('trainingEnd')
  if (start && end && end < start) return 'trainingEnd is before trainingStart'
  return undefined
}

const validateSchemas = async (schemaIds: string[], credential: object): Promise<boolean> => {
  if (schemaIds.length === 0) return false
  const validator = schemaValidator()
  const added = new Set<string>()
  // A schema extends EBSI's Verifiable Attestation by a $ref into a schemas registry: read it by
  // its id from the configured one. Nothing else a schema refers to is fetched.
  const addReferences = async (schema: any): Promise<void> => {
    const references = new Set<string>()
    const collect = (value: any) => {
      if (Array.isArray(value)) value.forEach(collect)
      else if (value && typeof value === 'object')
        for (const [key, item] of Object.entries(value))
          if (key === '$ref' && typeof item === 'string' && !item.startsWith('#')) references.add(item)
          else collect(item)
    }
    collect(schema)
    for (const reference of references) {
      if (added.has(reference)) continue
      const id = registrySchemaId(reference)
      if (!id || added.size >= 10) throw new Error(`Schema reference not followed: ${reference}`)
      const { $schema: _draft, ...rules } = presented(await schemaById(id))
      validator.addSchema(rules, reference)
      added.add(reference)
      await addReferences(rules)
    }
  }
  let own: any
  for (const reference of schemaIds) {
    const id = registrySchemaId(reference)
    if (!id) return false
    const { $schema: _draft, ...rules } = presented(await schemaById(id))
    own ??= rules
    await addReferences(rules)
    if (!validator.validate(credential, rules).valid) return false
  }
  // The credential names the schemas its own includes (for a licence, the status entry's and
  // EBSI's IssuanceCertificate extension).
  return unnamedSchemas(own, schemaIds).length === 0
}

const iso = (seconds?: number) => (seconds ? new Date(seconds * 1000).toISOString() : null)

const secondsOf = (value: unknown): number | undefined => {
  if (typeof value === 'number') return value
  const time = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(time) ? time / 1000 : undefined
}

export type OfflineVerification = VerificationResult & { missingFields: string[] }

/**
 * Verify what a holder presented over an exchange, for the challenge and
 * domain this verifier sent, and say it the way the console's verifier does.
 */
export const verifyPresentation = async (
  presentation: Presentation,
  {
    challenge,
    domain,
    fields,
    types: asked = [],
    now = Date.now(),
  }: { challenge: string; domain: string; fields: FieldSelection; types?: string[]; now?: number },
): Promise<OfflineVerification> => {
  const checks: Checks = {
    presentation_valid: null,
    signature_valid: null,
    issuer_key_valid: null,
    disclosures_valid: null,
    issuer_accredited: null,
    schemas_valid: null,
    time_valid: null,
    holder_bound: null,
    status_available: null,
    record_matches: null,
    standing_valid: null,
  }
  const evidence: CredentialEvidence = { state: 'INDETERMINATE', checks: checks as any }
  const result = (outcome: string, types: string[] = [], missingFields: string[] = []): OfflineVerification => {
    evidence.state = outcome
    return {
      status: 'done',
      outcome,
      verified: outcome === 'VALID',
      credential_types: types,
      checks: checks as any,
      credentials: [evidence],
      attributes_until: null,
      created_at: new Date(now).toISOString(),
      missingFields,
    }
  }

  // One licence, a JWT-VC, in a JWT-VP - with the disclosures the holder
  // chose after it (D36).
  let vpJwt: string
  let vpHeader: any
  let vpPayload: any
  let credentialJwt: string
  let disclosures: string[]
  let header: any
  let payload: any
  try {
    vpJwt = presentedJwtOf(presentation)
    vpHeader = decodeHeader(vpJwt)
    vpPayload = decodePayload(vpJwt)
    const listed = asList(vpPayload?.vp?.verifiableCredential)
    if (listed.length !== 1 || typeof listed[0] !== 'string') throw new Error('Not one licence')
    ;({ jwt: credentialJwt, disclosures } = split(listed[0]))
    header = decodeHeader(credentialJwt)
    payload = decodePayload(credentialJwt)
    if (!payload?.vc) throw new Error('Not a W3C JWT-VC')
  } catch {
    checks.presentation_valid = false
    return result('INDETERMINATE')
  }
  // What the holder disclosed, each against a digest the issuer signed.
  try {
    payload = reveal(payload, disclosures)
    checks.disclosures_valid = true
  } catch {
    checks.disclosures_valid = false
    return result('INVALID_SIGNATURE', asList(payload.vc.type).map(String))
  }
  const vc = payload.vc
  const types = asList(vc.type).map(String)
  const issuer = String((typeof vc.issuer === 'string' ? vc.issuer : vc.issuer?.id) ?? '')
  const { id: subject, ...attributes } = (vc.credentialSubject ?? {}) as Record<string, unknown>
  const holder = String(vpPayload.iss ?? '')
  evidence.issuer = issuer
  evidence.key_id = header.kid
  const validFrom = secondsOf(vc.validFrom ?? vc.issuanceDate) ?? payload.nbf
  const validUntil = secondsOf(vc.validUntil ?? vc.expirationDate) ?? payload.exp
  evidence.valid_from = iso(validFrom)
  evidence.valid_until = iso(validUntil)
  evidence.attributes = attributes
  const schemaIds = asList(vc.credentialSchema)
    .map((schema: any) => String(schema?.id ?? ''))
    .filter(Boolean)
  evidence.schemas = schemaIds
  const missingFields = fields.mandatory.filter((name) => !(name in attributes))
  // The licence the holder chose is of the type asked for, not another one it holds.
  const ofAskedType = asked.every((type) => types.includes(type))
  if (!ofAskedType) evidence.reason = `The licence presented is not of the type asked for (${asked.join(', ')})`

  // The presentation: the holder's did:key signed it, for this exchange.
  const nowSeconds = now / 1000
  let presentationSigned = false
  try {
    const key = await didKeyJwk(holder)
    presentationSigned =
      Boolean(key) &&
      vpHeader?.alg === 'ES256' &&
      String(vpHeader?.kid ?? '').split('#')[0] === holder &&
      verifyEs256(vpJwt, key!)
  } catch {
    presentationSigned = false
  }
  const audiences = asList(vpPayload.aud)
  const fresh =
    typeof vpPayload.iat === 'number' &&
    nowSeconds - vpPayload.iat <= PRESENTATION_MAX_AGE_SECONDS &&
    vpPayload.iat <= nowSeconds + CLOCK_SKEW_SECONDS &&
    (typeof vpPayload.exp !== 'number' || vpPayload.exp > nowSeconds - CLOCK_SKEW_SECONDS)
  const forThisExchange = vpPayload.nonce === challenge && audiences.includes(domain) && fresh
  const oneHolder = (vpPayload.sub ?? holder) === holder && (vpPayload.vp?.holder ?? holder) === holder
  checks.presentation_valid =
    presentationSigned && forThisExchange && oneHolder && ofAskedType && missingFields.length === 0
  // The licence is the presenter's: bound to the DID that signed.
  checks.holder_bound = presentationSigned && oneHolder && subject === holder

  // The issuer's signature, with its key in the DIDR when the licence was issued.
  try {
    const key = header.kid
      ? // Its key when it was signed (`issued`), which may be after the day its validity starts.
        await issuerKey(issuer, String(header.kid), iso(secondsOf(vc.issued) ?? payload.iat ?? validFrom) ?? undefined)
      : null
    checks.issuer_key_valid = Boolean(key)
    checks.signature_valid =
      Boolean(key) && (!payload.iss || payload.iss === issuer) && verifyEs256(credentialJwt, key!)
  } catch {
    checks.issuer_key_valid = null
    checks.signature_valid = null
  }

  // Accredited, from the TI up to the RootTAO.
  try {
    const walked = await walkTrustChain(issuer, vc.termsOfUse, schemaIds, types)
    evidence.trust_chain = walked.chain
    checks.issuer_accredited = walked.ok
    if (!walked.ok) evidence.reason = walked.reason
  } catch {
    checks.issuer_accredited = null
  }

  // The schemas the TSR holds, over the whole licence, and what they leave to verifiers.
  try {
    checks.schemas_valid = await validateSchemas(schemaIds, vc)
  } catch {
    checks.schemas_valid = null
  }
  const dates = licenceDateProblem(vc)
  if (dates) {
    checks.schemas_valid = false
    evidence.reason = `The licence's dates do not agree: ${dates}`
  }

  // In force now, by its own dates.
  const notYet = typeof validFrom === 'number' && validFrom > nowSeconds + CLOCK_SKEW_SECONDS
  const expired = typeof validUntil === 'number' && validUntil <= nowSeconds
  checks.time_valid = !notYet && !expired

  // The record on the licence registry, through the Ledger API, under the
  // key computed from the licence's TI and id: the licence's own, and
  // its standing.
  let standing: string | undefined
  // Whether the registry's governance counts the TI as accredited now, and the licence as
  // valid (`effectiveStatus`).
  let accreditation: string | undefined
  let ledgerValid = false
  const ledger = ledgerEntryOf(vc)
  const statusKey = statusKeyOfCredential(vc)
  // The registry is trusted only on the EBSI ledger, named by the entry's own id, and as the one
  // of the TAO that accredited the TI: EBSI's Proxy Factory deployed it and its governance, and
  // that governance serves this TAO.
  let trusted = false
  if (ledger && statusKey) {
    try {
      await trustLedgerEntry(ledger, evidence.trust_chain?.[1]?.did)
      trusted = true
    } catch (error) {
      if (error instanceof UntrustedRegistry) evidence.reason = error.message
    }
  }
  if (ledger && statusKey && trusted) {
    try {
      const record = await readLicenceStatus(statusKey, undefined, ledger.contract)
      standing = record.standing
      accreditation = record.issuerAccreditation
      ledgerValid = record.valid
      evidence.ledger = {
        contract: ledger.contract.toLowerCase(),
        standing: record.standing,
        issuer_accreditation: record.issuerAccreditation,
        licence_number: String(vc?.credentialSubject?.licenceNumber ?? '') || null,
        registered_at: iso(record.registeredAt),
        changed_at: iso(record.changedAt),
      }
      checks.status_available = record.standing !== 'none'
      if (checks.status_available) {
        const differs = recordDiffers(record, vc, credentialJwt)
        checks.record_matches = differs.length === 0
        if (differs.length)
          evidence.reason = `The record on the licence registry is not this licence's (${differs.join(', ')})`
        checks.standing_valid = record.standing === 'valid'
      }
    } catch {
      checks.status_available = false
    }
  } else {
    checks.status_available = false
  }

  if (checks.signature_valid === false || checks.issuer_key_valid === false)
    return result('INVALID_SIGNATURE', types, missingFields)
  if (checks.presentation_valid !== true || checks.holder_bound !== true)
    return result('INDETERMINATE', types, missingFields)
  // A DID registry or trusted issuers registry that could not be read (null, not
  // false) says nothing against the issuer: like the console's verifier, the
  // verification cannot be completed, rather than the issuer being untrusted.
  if (checks.signature_valid === null || checks.issuer_accredited === null)
    return result('INDETERMINATE', types, missingFields)
  if (checks.issuer_accredited !== true) return result('UNTRUSTED_ISSUER', types, missingFields)
  if (checks.signature_valid !== true || checks.schemas_valid !== true)
    return result('INDETERMINATE', types, missingFields)
  // Past its date it is expired, whatever else it is; before, suspended and
  // revoked read alike: not valid.
  if (expired) return result('EXPIRED', types, missingFields)
  if (checks.record_matches === false) return result('INDETERMINATE', types, missingFields)
  if (standing === 'suspended' || standing === 'revoked') return result('INVALID', types, missingFields)
  if (notYet) return result('NOT_YET_VALID', types, missingFields)
  if (checks.status_available !== true || standing !== 'valid')
    return result('STATUS_UNAVAILABLE', types, missingFields)
  // A TI the registry's governance no longer counts as accredited (withdrawn, or past the end its
  // TAO stated) issues nothing valid; an answer it could not give is no answer.
  if (accreditation === 'not_accredited') {
    checks.issuer_accredited = false
    evidence.reason = 'The licence registry no longer counts the issuing TI as accredited'
    return result('UNTRUSTED_ISSUER', types, missingFields)
  }
  if (accreditation !== 'accredited') return result('STATUS_UNAVAILABLE', types, missingFields)
  if (!ledgerValid) return result('INDETERMINATE', types, missingFields)
  return result('VALID', types, missingFields)
}
