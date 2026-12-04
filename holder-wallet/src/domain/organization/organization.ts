export type Revocation = { at: string | null; byTao: boolean }
export type Organization = {
  username: string
  organization: string
  accreditedUntil?: string | null
  accreditationEnded?: boolean
  revoked?: Revocation | null
}
export type AccreditationState =
  | { kind: 'unknown' }
  | { kind: 'unlimited' }
  | { kind: 'valid'; until: string; days: number }
  | { kind: 'ending'; until: string; days: number }
  | { kind: 'ended'; until: string | null }
  | { kind: 'revoked'; at: string | null; byTao: boolean }
export type ProfileKind = 'holder' | 'organization'
export type Texts = { sk: string; en: string }
export type SchemeField = {
  key: string
  kind: 'text' | 'date' | 'integer'
  required: boolean
  default: string
  /** Filled with the organization's name and not edited; schemas from the registry set none. */
  organization?: boolean
  /** The schema fixes the value (`const`): `default` holds it, shown and sent, not edited. */
  fixed?: boolean
  /** Attributes the schema accepts this one only beside (`dependentRequired`). */
  requires?: string[]
  label?: Texts
  hint?: Texts
}
export type Schema = { credential_type: string; name: Texts; version: number; fields: SchemeField[] }
export type Scheme = {
  schemas: Schema[]
  organization: string
  accreditedUntil?: string | null
  accreditationEnded?: boolean
}
export type Offer = { offerUri: string; qr: string; pin: string | null; expiresAt: string; credentialId: string }
export const ENDING_SOON_DAYS = 30
export const accreditationState = (
  until: string | null | undefined,
  ended?: boolean,
  now: number = Date.now(),
  revoked?: Revocation | null,
): AccreditationState => {
  if (revoked) return { kind: 'revoked', at: revoked.at, byTao: revoked.byTao }
  if (ended) return { kind: 'ended', until: until ?? null }
  if (until === undefined) return { kind: 'unknown' }
  if (until === null) return { kind: 'unlimited' }
  const left = new Date(until).getTime() - now
  if (Number.isNaN(left)) return { kind: 'unknown' }
  if (left <= 0) return { kind: 'ended', until }
  const days = Math.ceil(left / 86_400_000)
  return days <= ENDING_SOON_DAYS ? { kind: 'ending', until, days } : { kind: 'valid', until, days }
}
