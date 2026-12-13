// Presenting a licence phone to phone, after the W3C VC-API's exchanges
// (design decisions D33).
//   1. The holder's wallet opens an exchange on a small HTTP server of its
//      own and shows a QR code: the exchange's URL, a one-time token and an
//      ephemeral public key (the invitation). When the back-office can be
//      reached, the exchange is also opened at its relay, whose public URL
//      the QR code carries too: a verifier that cannot reach the holder's
//      phone on the Wi-Fi - another network, mobile data - goes through it.
//      The relay passes only what is encrypted between the two phones.
//   2. The verifier scans it and POSTs a VerifiablePresentationRequest - a
//      QueryByExample for a licence type, which of its fields it needs and
//      which it would like, a challenge and its domain - encrypted to that key.
//   3. The holder sees who asks and for what, and that the whole licence
//      goes - a W3C JWT-VC is signed as one, so it cannot be shown in part
//      (D34) - and confirms with the PIN. The wallet answers with a
//      VerifiablePresentation: a JWT-VP signed by the holder's DID over the
//      challenge and the verifier's domain, holding the licence,
//      encrypted back to the verifier, who polls the exchange for it.
//   4. The verifier checks everything itself, from EBSI's registries and the
//      ledger. Neither phone asks the back-office anything about the licence
//      or the holder; the relay, if used, only carries the envelopes. The Verifier
//      Service plays the verifier the same way, for the console and for
//      relying parties that scan the code (D35).
import { PublicJwk } from './es256'

export const INVITATION_TYPE = 'PlrPresentationExchange'
export const QUERY_TYPE = 'QueryByExample'
export const ENVELOPED_PRESENTATION = 'EnvelopedVerifiablePresentation'
export const JWT_MEDIA_TYPE = 'application/jwt'

/** How long an exchange's QR code lets a verifier connect. */
export const EXCHANGE_TTL_MS = 2 * 60 * 1000

/**
 * How long the holder has to answer a request once it reaches the wallet:
 * reading who asks, choosing what to share (design decisions D36) and confirming
 * with the PIN take longer than a verifier takes to connect.
 */
export const DECISION_TTL_MS = 5 * 60 * 1000

export type Invitation = {
  type: typeof INVITATION_TYPE
  v: 1
  /**
   * http://<the holder's address on the Wi-Fi>:<port>/exchanges/<id>, or the
   * relay's URL when the holder's phone is not on a Wi-Fi.
   */
  url: string
  /**
   * <the back-office's public origin>/exchange-relay/v1/exchanges/<id>: the
   * same exchange through the relay, for a verifier that cannot reach `url`.
   */
  relay?: string
  /** Bearer token of this exchange, shown only in the QR code. */
  token: string
  /** The holder's ephemeral key, which the request is encrypted to. */
  key: PublicJwk
}

export type FieldSelection = { mandatory: string[]; optional: string[] }

export type PresentationRequest = {
  query: {
    type: typeof QUERY_TYPE
    credentialQuery: {
      reason?: string
      example: { type: string[] }
      'plr:mandatory': string[]
      'plr:optional': string[]
    }
  }[]
  challenge: string
  domain: string
  'plr:verifier'?: { name?: string }
}

/** A JWT-VP, enveloped as VCDM 2.0 carries a presentation secured as a JWT. */
export type Presentation = {
  '@context': string[]
  type: typeof ENVELOPED_PRESENTATION
  id: string
}

/** What a verifier asks of a cybersecurity manager's licence, unless it says otherwise. */
export const LICENCE_TYPE = 'CybersecurityManagerLicence'
export const DEFAULT_FIELDS: FieldSelection = {
  mandatory: ['holderName', 'licenceNumber', 'role', 'ecsfRoleProfile', 'certificationBody'],
  optional: [
    'licenceTitle',
    'knowledgeStandard',
    'certificationScheme',
    'examDate',
    'issueDate',
    'placeOfIssue',
    'signatory',
    'previousLicenceNumber',
    'trainingName',
    'trainingStart',
    'trainingEnd',
    'trainingDays',
    'teachingHours',
    'funding',
  ],
}

const BASE64URL = /^[A-Za-z0-9_-]+$/
/** An exchange on the holder's phone itself, on the Wi-Fi. */
const DIRECT_URL = /^http:\/\/[0-9a-zA-Z.:[\]-]+:\d{1,5}\/exchanges\/[A-Za-z0-9_-]{16,64}$/
/** The same exchange through the back-office's relay. */
export const RELAY_PATH = '/exchange-relay/v1/exchanges/'
const RELAY_URL = /^https?:\/\/[0-9a-zA-Z.-]+(:\d{1,5})?\/exchange-relay\/v1\/exchanges\/[A-Za-z0-9_-]{16,64}$/

/** Whether `url` is the relay's URL of the exchange `id`. */
export const isRelayUrl = (url: string, id: string): boolean =>
  RELAY_URL.test(String(url ?? '')) && String(url).endsWith(`${RELAY_PATH}${id}`)

/** Where a verifier may reach the exchange, in the order to try: the phone itself, then the relay. */
export const exchangeUrls = (invitation: Invitation): string[] =>
  invitation.relay && invitation.relay !== invitation.url ? [invitation.url, invitation.relay] : [invitation.url]

/** The exchange's id: the last segment of its URL. */
export const exchangeIdOf = (url: string): string => {
  const match = /\/exchanges\/([A-Za-z0-9_-]{16,64})$/.exec(String(url ?? ''))
  if (!match) throw new Error('Not an exchange URL')
  return match[1]
}

export const encodeInvitation = (invitation: Invitation): string => JSON.stringify(invitation)

/** A scanned QR code as an invitation, or null when it is something else. */
export const parseInvitation = (text: string): Invitation | null => {
  let value: any
  try {
    value = JSON.parse(String(text ?? ''))
  } catch {
    return null
  }
  if (value?.type !== INVITATION_TYPE || value?.v !== 1) return null
  if (typeof value.url !== 'string' || !(DIRECT_URL.test(value.url) || RELAY_URL.test(value.url))) return null
  let id: string
  try {
    id = exchangeIdOf(value.url)
  } catch {
    return null
  }
  if (value.relay !== undefined && (typeof value.relay !== 'string' || !isRelayUrl(value.relay, id))) return null
  if (typeof value.token !== 'string' || value.token.length < 32 || !BASE64URL.test(value.token)) return null
  if (value.key?.kty !== 'EC' || value.key?.crv !== 'P-256' || !value.key?.x || !value.key?.y) return null
  return {
    type: INVITATION_TYPE,
    v: 1,
    url: value.url,
    ...(value.relay ? { relay: value.relay } : {}),
    token: value.token,
    key: { kty: 'EC', crv: 'P-256', x: value.key.x, y: value.key.y },
  }
}

export const isInvitation = (text: string): boolean => parseInvitation(text) !== null

export const buildRequest = (
  types: string[],
  fields: FieldSelection,
  challenge: string,
  domain: string,
  verifierName?: string,
  reason?: string,
): PresentationRequest => ({
  query: [
    {
      type: QUERY_TYPE,
      credentialQuery: {
        ...(reason ? { reason } : {}),
        example: { type: types },
        'plr:mandatory': fields.mandatory,
        'plr:optional': fields.optional,
      },
    },
  ],
  challenge,
  domain,
  ...(verifierName ? { 'plr:verifier': { name: verifierName } } : {}),
})

/** A request's query, checked: the type wanted and its fields, or an error. */
export const queryOf = (request: PresentationRequest) => {
  const query = request?.query?.find((entry) => entry?.type === QUERY_TYPE)?.credentialQuery
  const types = query?.example?.type
  if (!query || !Array.isArray(types) || types.length === 0) throw new Error('The request names no licence type')
  if (typeof request.challenge !== 'string' || request.challenge.length < 16)
    throw new Error('The request has no challenge')
  if (typeof request.domain !== 'string' || !request.domain) throw new Error('The request has no domain')
  const names = (list: unknown) =>
    Array.isArray(list)
      ? list.filter((name): name is string => typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name))
      : []
  const mandatory = names(query['plr:mandatory'])
  const optional = names(query['plr:optional']).filter((name) => !mandatory.includes(name))
  return {
    types: types.map(String),
    mandatory,
    optional,
    reason: typeof query.reason === 'string' ? query.reason.slice(0, 300) : undefined,
    verifierName:
      typeof request['plr:verifier']?.name === 'string' ? request['plr:verifier'].name.slice(0, 100) : undefined,
  }
}

/** The answer to a request: the holder's JWT-VP, enveloped. */
export const envelopePresentation = (jwtVp: string): Presentation => ({
  '@context': ['https://www.w3.org/ns/credentials/v2'],
  type: ENVELOPED_PRESENTATION,
  id: `data:${JWT_MEDIA_TYPE},${jwtVp}`,
})

/** The JWT-VP inside an answer, or an error. */
export const presentedJwtOf = (presentation: Presentation): string => {
  const prefix = `data:${JWT_MEDIA_TYPE},`
  if (
    presentation?.type !== ENVELOPED_PRESENTATION ||
    typeof presentation.id !== 'string' ||
    !presentation.id.startsWith(prefix)
  ) {
    throw new Error('The answer holds no presentation')
  }
  const jwt = presentation.id.slice(prefix.length)
  if (jwt.split('.').length !== 3) throw new Error('The answer holds no presentation')
  return jwt
}
