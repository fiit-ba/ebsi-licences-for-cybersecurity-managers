// The verifier's checks one by one, each way they can go. Signatures are stood in for (a JWS
// signed with a key ends in ".good"): exchange.test.ts verifies real ones, from real keys, end to
// end. Here the registries' answers and the ledger's record are what each test needs.
import { base64url } from 'jose'
import { readLicenceStatus, recordDiffers, trustLedgerEntry, UntrustedRegistry } from '@infrastructure/ledger'
import { supportOfficeDid } from '@infrastructure/config/Ebsi'
import { didKeyJwk } from './es256'
import { issuerTaoOf, schemaValidator, verifyPresentation, walkTrustChain } from './verify'

jest.mock('@infrastructure/config/Ebsi', () => ({
  ebsi: {
    didRegistry: () => 'http://ebsi.test/v1/did-registry',
    trustedIssuersRegistry: () => 'http://ebsi.test/v1/issuers-registry',
    trustedSchemasRegistry: () => 'http://ebsi.test/v1/schemas-registry',
  },
  issuersRegistryMarkers: ['/v1/issuers-registry/'],
  supportOfficeDid: jest.fn(() => 'did:ebsi:zSo'),
}))
jest.mock('./es256', () => ({
  verifyEs256: jest.fn((jws: string) => String(jws).endsWith('.good')),
  verifyEs256k: jest.fn((jws: string) => String(jws).endsWith('.good')),
  didKeyJwk: jest.fn(async (did: string) =>
    String(did).startsWith('did:key:') ? { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } : null,
  ),
}))
jest.mock('@infrastructure/ledger', () => {
  const actual = jest.requireActual('@infrastructure/ledger')
  return {
    ...actual,
    ledgerEntryOf: jest.fn((vc: any) => (vc?.credentialStatus ? { contract: '0xCC', chainId: 1337 } : undefined)),
    statusKeyOfCredential: jest.fn(() => '0xkey'),
    trustLedgerEntry: jest.fn(async () => undefined),
    readLicenceStatus: jest.fn(),
    recordDiffers: jest.fn(() => []),
  }
})

const DIDR = 'http://ebsi.test/v1/did-registry'
const TIR = 'http://ebsi.test/v1/issuers-registry'
const TSR = 'http://ebsi.test/v1/schemas-registry'
const SO = 'did:ebsi:zSo'
const ROOT = 'did:ebsi:zRoot'
const TAO = 'did:ebsi:zTao'
const TI = 'did:ebsi:zTi'
const HOLDER = 'did:key:zHolder'
const SCHEMA = `${TSR}/schemas/zLicence`
const TYPES = ['VerifiableCredential', 'VerifiableAttestation', 'CybersecurityManagerLicence']
const SCOPE = [{ schemaId: SCHEMA, types: TYPES }]
const NOW = Date.parse('2026-12-01T12:00:00Z')
const SECONDS = NOW / 1000

const encode = (value: object) => base64url.encode(JSON.stringify(value))
const jws = (header: object, payload: object, signature = 'good') => `${encode(header)}.${encode(payload)}.${signature}`
const attributeUrl = (did: string, id: string) => `${TIR}/issuers/${did}/attributes/${id}`

/** An accreditation `by` signed for `subject`, of `type`, as the TIR keeps it. */
const accreditation = (
  by: string,
  subject: string,
  type: string,
  { vc = {}, payload = {}, header = {}, signature = 'good' }: Record<string, any> = {},
) =>
  jws(
    { alg: 'ES256', kid: `${by}#k`, ...header },
    {
      iss: by,
      vc: {
        type: ['VerifiableCredential', 'VerifiableAttestation', type],
        issuer: by,
        credentialSubject: { id: subject, ...(type === ROOT_TYPE ? {} : { accreditedFor: SCOPE }) },
        ...vc,
      },
      ...payload,
    },
    signature,
  )
const ROOT_TYPE = 'VerifiableAuthorisationForTrustChain'

type Registries = { documents: Record<string, any>; tir: Record<string, any>; schemas: Record<string, any> }

/** The DID documents, TIR records and schemas the registries hold: a whole, valid chain. */
const registries = (): Registries => {
  const documentOf = (did: string) => ({
    id: did,
    verificationMethod: [{ id: `${did}#k`, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } }],
    assertionMethod: [{ id: `${did}#k` }],
  })
  return {
    documents: Object.fromEntries([SO, ROOT, TAO, TI].map((did) => [did, documentOf(did)])),
    tir: {
      [attributeUrl(TI, 'a-ti')]: {
        did: TI,
        attribute: {
          issuerType: 'TI',
          body: accreditation(TAO, TI, 'VerifiableAccreditationToAttest', {
            vc: { termsOfUse: { id: attributeUrl(TAO, 'a-tao') } },
          }),
        },
      },
      [attributeUrl(TAO, 'a-tao')]: {
        did: TAO,
        attribute: {
          issuerType: 'TAO',
          body: accreditation(ROOT, TAO, 'VerifiableAccreditationToAccredit', {
            vc: { termsOfUse: [{ type: 'none' }, { id: attributeUrl(ROOT, 'a-root') }] },
          }),
        },
      },
      [attributeUrl(ROOT, 'a-root')]: {
        did: ROOT,
        attribute: { issuerType: 'RootTAO', body: accreditation(SO, ROOT, ROOT_TYPE) },
      },
    },
    schemas: { zLicence: { type: 'object', required: ['credentialSubject'] } },
  }
}

const fetchMock = jest.fn()
;(global as any).fetch = fetchMock
const json = (status: number, body: unknown) => ({ status, ok: status < 400, json: async () => body })

let world: Registries
const serve = (registry: Registries) => {
  world = registry
  fetchMock.mockClear()
  fetchMock.mockImplementation(async (url: string) => {
    if (url.startsWith(`${DIDR}/identifiers/`)) {
      const did = decodeURIComponent(url.slice(`${DIDR}/identifiers/`.length).split('?')[0])
      return json(world.documents[did] ? 200 : 404, world.documents[did] ?? {})
    }
    if (url.startsWith(TIR)) {
      const found = world.tir[decodeURIComponent(url)]
      return json(found ? 200 : 404, found ?? {})
    }
    if (url.startsWith(`${TSR}/schemas/`)) {
      const found = world.schemas[decodeURIComponent(url.slice(`${TSR}/schemas/`.length))]
      return json(found ? 200 : 404, found ?? {})
    }
    throw new Error(`unexpected fetch ${url}`)
  })
}

beforeEach(() => serve(registries()))

const walk = (terms: unknown = { id: attributeUrl(TI, 'a-ti') }, types = TYPES) =>
  walkTrustChain(TI, terms, [SCHEMA], types, NOW)

/** The TI's accreditation, replaced. */
const tiAccreditedBy = (body: string, extra: Record<string, unknown> = {}) => {
  world.tir[attributeUrl(TI, 'a-ti')] = { did: TI, attribute: { issuerType: 'TI', body }, ...extra }
}

describe('walking the trust chain', () => {
  it('goes from the TI through its TAO to a RootTAO the Support Office authorised', async () => {
    expect(await walk()).toEqual({
      ok: true,
      chain: [
        { did: TI, role: 'TI' },
        { did: TAO, role: 'TAO' },
        { did: ROOT, role: 'RootTAO' },
      ],
    })
  })

  it('reads an accreditation the licence names as an EBSI URI from the configured registry', async () => {
    expect((await walk({ id: `ebsi:pilot:issuers-registry:/issuers/${TI}/attributes/a-ti` })).ok).toBe(true)
  })

  it('finds the TI and its parent by their DIDs when no terms of use name them', async () => {
    tiAccreditedBy(accreditation(TAO, TI, 'VerifiableAccreditationToAttest'))
    world.tir[`${TIR}/issuers/${TI}`] = { attributes: `${TIR}/issuers/${TI}/attributes` }
    world.tir[`${TIR}/issuers/${TI}/attributes`] = {
      items: [{ href: attributeUrl(TI, 'a-ti') }, { id: 'no link' }],
    }
    world.tir[`${TIR}/issuers/${TAO}`] = { attributes: `${TIR}/issuers/${TAO}/attributes` }
    world.tir[`${TIR}/issuers/${TAO}/attributes`] = {
      items: [{ href: attributeUrl(TAO, 'a-tao') }, { href: attributeUrl(TAO, 'broken') }],
    }
    // An attribute that is not a JWT is no accreditation of its holder.
    world.tir[attributeUrl(TAO, 'broken')] = { did: TAO, attribute: { body: 'not a jwt' } }
    // The licence's terms name an attribute the TIR does not hold.
    const walked = await walk({ id: attributeUrl(TI, 'gone') })
    expect(walked.ok).toBe(true)
    expect(walked.chain.map((link) => link.role)).toEqual(['TI', 'TAO', 'RootTAO'])
  })

  it('fails for an issuer the TIR does not list', async () => {
    world.tir[`${TIR}/issuers/${TI}`] = { did: TI }
    await expect(walkTrustChain(TI, undefined, [SCHEMA], TYPES, NOW)).rejects.toThrow(/is not in the TIR/)
  })

  it('ends at an attribute marked revoked', async () => {
    world.tir[attributeUrl(TAO, 'a-tao')].attribute.issuerType = 'Revoked'
    expect(await walk()).toEqual({
      ok: false,
      chain: [
        { did: TI, role: 'TI' },
        { did: TAO, role: 'Revoked' },
      ],
      reason: 'revoked',
    })
  })

  it('accepts an accreditor signing with its secp256k1 key (ES256K)', async () => {
    tiAccreditedBy(
      accreditation(TAO, TI, 'VerifiableAccreditationToAttest', {
        header: { alg: 'ES256K', kid: '#k' },
        vc: { termsOfUse: { id: attributeUrl(TAO, 'a-tao') } },
      }),
    )
    expect((await walk()).ok).toBe(true)
  })

  const refused = async (body: string, extra: Record<string, unknown> = {}) => {
    tiAccreditedBy(body, extra)
    const walked = await walk()
    expect(walked).toEqual({
      ok: false,
      chain: [],
      reason: `${TI} holds no VerifiableAccreditationToAttest for this licence`,
    })
  }
  const attest = 'VerifiableAccreditationToAttest'

  it('refuses an accreditation that is not the TI’s own', async () => {
    await refused(accreditation(TAO, TI, attest), { did: TAO })
    await refused(accreditation(TAO, TAO, attest))
  })

  it('refuses an accreditation of another kind, or for other licences', async () => {
    await refused(accreditation(TAO, TI, 'VerifiableAccreditationToAccredit'))
    await refused(
      accreditation(TAO, TI, attest, {
        vc: { credentialSubject: { id: TI, accreditedFor: [{ schemaId: SCHEMA, types: ['OtherLicence'] }] } },
      }),
    )
    await refused(
      accreditation(TAO, TI, attest, {
        vc: { credentialSubject: { id: TI, accreditedFor: { schemaId: `${TSR}/schemas/zOther`, types: TYPES } } },
      }),
    )
  })

  it('refuses an accreditation whose signature does not verify with its issuer’s key', async () => {
    await refused(accreditation(TAO, TI, attest, { signature: 'bad' }))
    await refused(accreditation(TAO, TI, attest, { header: { kid: undefined } }))
    await refused(jws({ alg: 'ES256', kid: `${TAO}#k` }, { iss: TAO }))
    // The DID Registry does not list the key, lists it but not as an assertion key, or is down.
    await refused(accreditation(TAO, TI, attest, { header: { kid: `${TAO}#other` } }))
    world.documents[TAO].assertionMethod = ['did:ebsi:zTao#other']
    await refused(accreditation(TAO, TI, attest))
    delete world.documents[TAO]
    await refused(accreditation(TAO, TI, attest))
  })

  it('refuses an accreditation not in force', async () => {
    await refused(accreditation(TAO, TI, attest, { payload: { exp: SECONDS - 1 } }))
    await refused(accreditation(TAO, TI, attest, { payload: { nbf: SECONDS + 3600 } }))
    await refused(accreditation(TAO, TI, attest, { vc: { validUntil: '2026-11-01T00:00:00Z' } }))
    await refused(accreditation(TAO, TI, attest, { vc: { validFrom: '2027-01-01T00:00:00Z' } }))
    // Within its dates it is in force.
    tiAccreditedBy(
      accreditation(TAO, TI, attest, {
        vc: {
          validFrom: '2026-01-01T00:00:00Z',
          validUntil: '2027-01-01T00:00:00Z',
          termsOfUse: { id: attributeUrl(TAO, 'a-tao') },
        },
      }),
    )
    expect((await walk()).ok).toBe(true)
  })

  it('does not trust a RootTAO the Support Office did not authorise', async () => {
    world.tir[attributeUrl(ROOT, 'a-root')].attribute.body = accreditation(TAO, ROOT, ROOT_TYPE)
    const walked = await walk()
    expect(walked.ok).toBe(false)
    expect(walked.reason).toBe('The RootTAO is not authorised by the Support Office')
    // Nor any, with no Support Office configured.
    serve(registries())
    ;(supportOfficeDid as jest.Mock).mockReturnValueOnce('')
    expect((await walk()).reason).toBe('The RootTAO is not authorised by the Support Office')
  })

  it('stops at a chain that comes back to a DID it has seen', async () => {
    tiAccreditedBy(accreditation(TI, TI, attest, { vc: { termsOfUse: { id: attributeUrl(TI, 'a-ti') } } }))
    expect(await walk()).toEqual({
      ok: false,
      chain: [{ did: TI, role: 'TI' }],
      reason: 'The chain does not end at a trusted root',
    })
  })

  it('stops at a chain longer than it follows', async () => {
    const taos = ['did:ebsi:zT1', 'did:ebsi:zT2', 'did:ebsi:zT3', 'did:ebsi:zT4', 'did:ebsi:zT5']
    for (const [index, did] of taos.entries()) {
      world.documents[did] = { ...world.documents[TAO], verificationMethod: [{ id: `${did}#k`, publicKeyJwk: {} }] }
      world.documents[did].assertionMethod = [`${did}#k`]
      const above = taos[index + 1] ?? TAO
      world.tir[attributeUrl(did, 'a')] = {
        did,
        attribute: {
          body: accreditation(above, did, 'VerifiableAccreditationToAccredit', {
            vc: { termsOfUse: { id: attributeUrl(above, 'a') } },
          }),
        },
      }
    }
    tiAccreditedBy(accreditation(taos[0], TI, attest, { vc: { termsOfUse: { id: attributeUrl(taos[0], 'a') } } }))
    const walked = await walk()
    expect(walked.ok).toBe(false)
    expect(walked.chain).toHaveLength(5)
    expect(walked.reason).toBe('The chain does not end at a trusted root')
  })
})

describe('the TAO behind a licence’s TI', () => {
  it('is the one the TI’s accreditation names, asked once', async () => {
    world.tir[attributeUrl(TI, 'tao-1')] = { did: TI, attribute: { body: 'x', tao: TAO } }
    const vc = { termsOfUse: [{ type: 'IssuanceCertificate' }, { id: attributeUrl(TI, 'tao-1') }] }
    expect(await issuerTaoOf(vc)).toBe(TAO)
    expect(await issuerTaoOf(vc)).toBe(TAO)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('is unknown for a licence without terms of use, or an accreditation naming none', async () => {
    expect(await issuerTaoOf({})).toBeUndefined()
    expect(await issuerTaoOf(undefined)).toBeUndefined()
    world.tir[attributeUrl(TI, 'tao-2')] = { did: TI, attribute: { body: 'x' } }
    expect(await issuerTaoOf({ termsOfUse: { id: attributeUrl(TI, 'tao-2') } })).toBeUndefined()
  })

  it('is asked again after the registry could not answer', async () => {
    const vc = { termsOfUse: { id: attributeUrl(TI, 'tao-3') } }
    await expect(issuerTaoOf(vc)).rejects.toThrow(/404/)
    world.tir[attributeUrl(TI, 'tao-3')] = { did: TI, attribute: { body: 'x', tao: TAO } }
    expect(await issuerTaoOf(vc)).toBe(TAO)
  })
})

describe('the schema validator', () => {
  it('reads dependentRequired only on objects', () => {
    const validator = schemaValidator()
    // A JSON Schema 2019-09 keyword the validator's own types do not know.
    const valid = (instance: unknown, dependentRequired: unknown) =>
      validator.validate(instance, { dependentRequired } as any).valid
    const needsStart = { trainingEnd: ['trainingStart'] }
    expect(valid(['trainingEnd'], needsStart)).toBe(true)
    expect(valid('x', needsStart)).toBe(true)
    expect(valid({ trainingEnd: '2026-01-01' }, needsStart)).toBe(false)
    expect(valid({ trainingEnd: '2026-01-01' }, { trainingEnd: 'x' })).toBe(true)
  })
})

// --- The whole presentation -------------------------------------------------------------------

const CHALLENGE = 'c'.repeat(32)
const DOMAIN = 'urn:plr:verifier:v'
const FIELDS = { mandatory: ['holderName'], optional: [] }

const credentialOf = ({ vc = {}, payload = {}, header = {}, signature = 'good' }: Record<string, any> = {}) =>
  jws(
    { alg: 'ES256', kid: `${TI}#k`, ...header },
    {
      iss: TI,
      iat: SECONDS - 3600,
      vc: {
        type: TYPES,
        issuer: TI,
        validFrom: '2026-01-01T00:00:00Z',
        validUntil: '2027-01-01T00:00:00Z',
        credentialSubject: { id: HOLDER, holderName: 'Ján Novák', licenceNumber: 'SK-CSM-1' },
        credentialSchema: [{ id: SCHEMA, type: 'FullJsonSchemaValidator2021' }],
        credentialStatus: { type: 'PlrLedgerStatusEntry' },
        termsOfUse: { id: attributeUrl(TI, 'a-ti') },
        ...vc,
      },
      ...payload,
    },
    signature,
  ) + '~'

const presentationOf = (
  credentials: unknown = [credentialOf()],
  { payload = {}, header = {} }: Record<string, any> = {},
) => ({
  type: 'EnvelopedVerifiablePresentation',
  id:
    'data:application/jwt,' +
    jws(
      { alg: 'ES256', kid: `${HOLDER}#k`, ...header },
      {
        iss: HOLDER,
        aud: DOMAIN,
        nonce: CHALLENGE,
        iat: SECONDS - 10,
        vp: { verifiableCredential: credentials },
        ...payload,
      },
    ),
})

const verify = (presentation: any = presentationOf(), types?: string[]) =>
  verifyPresentation(presentation, { challenge: CHALLENGE, domain: DOMAIN, fields: FIELDS, types, now: NOW })

const record = (overrides: Record<string, unknown> = {}) => ({
  standing: 'valid',
  issuerAccreditation: 'accredited',
  valid: true,
  registeredAt: SECONDS - 3600,
  changedAt: SECONDS - 3600,
  ...overrides,
})

describe('verifying a presentation', () => {
  beforeEach(() => {
    ;(readLicenceStatus as jest.Mock).mockResolvedValue(record())
    ;(recordDiffers as jest.Mock).mockReturnValue([])
    ;(trustLedgerEntry as jest.Mock).mockResolvedValue(undefined)
  })

  it('finds a valid licence valid', async () => {
    const result = await verify()
    expect(result.outcome).toBe('VALID')
    expect(result.verified).toBe(true)
    expect(result.missingFields).toEqual([])
    expect(result.credentials[0]).toMatchObject({
      issuer: TI,
      valid_from: '2026-01-01T00:00:00.000Z',
      valid_until: '2027-01-01T00:00:00.000Z',
      attributes: { holderName: 'Ján Novák', licenceNumber: 'SK-CSM-1' },
      ledger: { contract: '0xcc', standing: 'valid', licence_number: 'SK-CSM-1' },
    })
  })

  it('cannot read what is not one licence in a presentation', async () => {
    for (const presentation of [
      { type: 'Other' },
      presentationOf([]),
      presentationOf([credentialOf(), credentialOf()]),
      presentationOf([{ not: 'a jwt' }]),
      presentationOf([jws({ alg: 'ES256' }, { iss: TI }) + '~']),
    ]) {
      const result = await verify(presentation as any)
      expect(result.outcome).toBe('INDETERMINATE')
      expect(result.checks.presentation_valid).toBe(false)
    }
  })

  it('reads an issuer given as an object, and dates from the older names or the JWT', async () => {
    const result = await verify(
      presentationOf([
        credentialOf({
          vc: { issuer: { id: TI }, validFrom: undefined, validUntil: undefined, issuanceDate: '2026-01-01T00:00:00Z' },
          payload: { exp: SECONDS + 3600, iat: undefined },
        }),
      ]),
    )
    expect(result.outcome).toBe('VALID')
    expect(result.credentials[0].valid_until).toBe(new Date((SECONDS + 3600) * 1000).toISOString())
    const fromJwt = await verify(
      presentationOf([
        credentialOf({
          vc: { validFrom: undefined, validUntil: undefined, expirationDate: 'not a date' },
          payload: { nbf: SECONDS - 60, iat: undefined },
        }),
      ]),
    )
    expect(fromJwt.credentials[0].valid_from).toBe(new Date((SECONDS - 60) * 1000).toISOString())
    expect(fromJwt.credentials[0].valid_until).toBeNull()
  })

  it('does not bind a licence without a subject to the holder', async () => {
    const result = await verify(presentationOf([credentialOf({ vc: { credentialSubject: undefined } })]))
    expect(result.checks.holder_bound).toBe(false)
    expect(result.missingFields).toEqual(['holderName'])
    expect(result.outcome).toBe('INDETERMINATE')
  })

  it('does not accept a presentation it cannot tie to the holder’s did:key', async () => {
    ;(didKeyJwk as jest.Mock).mockRejectedValueOnce(new Error('resolver down'))
    expect((await verify()).checks.presentation_valid).toBe(false)
    for (const header of [{ alg: 'ES256K' }, { kid: 'did:key:zOther#k' }]) {
      expect((await verify(presentationOf(undefined, { header }))).checks.presentation_valid).toBe(false)
    }
  })

  it('does not accept a presentation for another exchange, or not just made', async () => {
    for (const payload of [
      { nonce: 'other' },
      { aud: 'urn:other' },
      { iat: undefined },
      { iat: SECONDS - 600 },
      { iat: SECONDS + 600 },
      { exp: SECONDS - 120 },
      { sub: 'did:key:zOther' },
      { vp: { holder: 'did:key:zOther', verifiableCredential: [credentialOf()] } },
    ]) {
      const result = await verify(presentationOf(undefined, { payload }))
      expect(result.checks.presentation_valid).toBe(false)
      expect(result.outcome).toBe('INDETERMINATE')
    }
    // An expiry still ahead is no reason to refuse it.
    expect((await verify(presentationOf(undefined, { payload: { exp: SECONDS + 60 } }))).outcome).toBe('VALID')
  })

  it('finds a licence whose signature does not verify invalid', async () => {
    expect((await verify(presentationOf([credentialOf({ signature: 'bad' })]))).outcome).toBe('INVALID_SIGNATURE')
    expect((await verify(presentationOf([credentialOf({ payload: { iss: TAO } })]))).outcome).toBe('INVALID_SIGNATURE')
    const unkeyed = await verify(presentationOf([credentialOf({ header: { kid: undefined } })]))
    expect(unkeyed.checks.issuer_key_valid).toBe(false)
    expect(unkeyed.outcome).toBe('INVALID_SIGNATURE')
  })

  it('cannot complete the verification while a registry cannot be read', async () => {
    world.documents = new Proxy({}, { get: () => undefined })
    fetchMock.mockImplementationOnce(async () => json(500, {}))
    const keyless = await verify()
    expect(keyless.checks.signature_valid).toBeNull()
    expect(keyless.outcome).toBe('INDETERMINATE')
    serve(registries())
    world.tir[`${TIR}/issuers/${TI}`] = { did: TI }
    const unlisted = await verify(presentationOf([credentialOf({ vc: { termsOfUse: undefined } })]))
    expect(unlisted.checks.issuer_accredited).toBeNull()
    expect(unlisted.outcome).toBe('INDETERMINATE')
  })

  it('finds an issuer outside the trust chain untrusted', async () => {
    world.tir[attributeUrl(TAO, 'a-tao')].attribute.issuerType = 'Revoked'
    const result = await verify()
    expect(result.outcome).toBe('UNTRUSTED_ISSUER')
    expect(result.credentials[0].reason).toBe('revoked')
  })

  describe('against the registry’s schemas', () => {
    const schemasValid = async (vc: Record<string, unknown>) =>
      (await verify(presentationOf([credentialOf({ vc })]))).checks.schemas_valid

    it('needs a schema the credential names', async () => {
      expect(await schemasValid({ credentialSchema: [] })).toBe(false)
      expect(await schemasValid({ credentialSchema: { id: 'https://elsewhere.example/schema.json' } })).toBe(false)
    })

    it('follows a schema’s references within the registry, once each', async () => {
      const base = `${TSR}/schemas/zBase`
      const common = `${TSR}/schemas/zCommon`
      world.schemas.zLicence = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        allOf: [{ $ref: base }, { $ref: common }, { $ref: '#/definitions/x' }],
        definitions: { x: {} },
      }
      world.schemas.zCommon = { allOf: [{ $ref: base }] }
      world.schemas.zBase = { type: 'object', required: ['issuer'] }
      const named = { credentialSchema: [{ id: SCHEMA }, { id: base }, { id: common }] }
      expect(await schemasValid(named)).toBe(true)
      world.schemas.zBase = { type: 'object', required: ['missing'] }
      expect(await schemasValid(named)).toBe(false)
    })

    it('leaves the holder free to withhold what the issuer had to put in', async () => {
      world.schemas.zLicence = {
        allOf: [
          {
            properties: {
              credentialSubject: {
                required: ['id', 'trainingDays'],
                dependentRequired: { trainingEnd: ['trainingName'] },
              },
            },
          },
          { properties: { credentialSubject: true } },
        ],
        properties: { credentialSubject: { required: ['examDate'] } },
      }
      expect(await schemasValid({})).toBe(true)
    })

    it('does not follow a reference out of the registry', async () => {
      world.schemas.zLicence = { allOf: [{ $ref: 'https://elsewhere.example/schema.json' }] }
      expect(await schemasValid({})).toBeNull()
    })

    it('finds a credential the schema refuses, or one that leaves out a schema its own includes', async () => {
      world.schemas.zLicence = { type: 'object', required: ['missing'] }
      expect(await schemasValid({})).toBe(false)
      world.schemas.zLicence = { allOf: [{ $ref: `${TSR}/schemas/zStatus` }] }
      world.schemas.zStatus = { type: 'object' }
      expect(await schemasValid({})).toBe(false)
    })
  })

  it('finds an attribute the issuer did not sign invalid', async () => {
    const result = await verify(presentationOf([credentialOf().slice(0, -1) + '~bm90IGEgZGlzY2xvc3VyZQ~']))
    expect(result.checks.disclosures_valid).toBe(false)
    expect(result.outcome).toBe('INVALID_SIGNATURE')
  })

  it('finds a licence whose dates do not agree with each other wrong', async () => {
    const result = await verify(
      presentationOf([
        credentialOf({ vc: { credentialSubject: { id: HOLDER, holderName: 'Ján Novák', issueDate: '2001-01-01' } } }),
      ]),
    )
    expect(result.checks.schemas_valid).toBe(false)
    expect(result.credentials[0].reason).toMatch(/dates do not agree: issueDate is not the date of validFrom/)
    expect(result.outcome).toBe('INDETERMINATE')
  })

  it('finds a licence past its date expired, and one not yet in force not yet valid', async () => {
    expect((await verify(presentationOf([credentialOf({ vc: { validUntil: '2026-11-01T00:00:00Z' } })]))).outcome).toBe(
      'EXPIRED',
    )
    expect((await verify(presentationOf([credentialOf({ vc: { validFrom: '2027-01-01T00:00:00Z' } })]))).outcome).toBe(
      'NOT_YET_VALID',
    )
  })

  describe('by its record on the licence registry', () => {
    it('finds a suspended or revoked licence invalid', async () => {
      ;(readLicenceStatus as jest.Mock).mockResolvedValueOnce(record({ standing: 'suspended', valid: false }))
      expect((await verify()).outcome).toBe('INVALID')
      ;(readLicenceStatus as jest.Mock).mockResolvedValueOnce(record({ standing: 'revoked', valid: false }))
      expect((await verify()).outcome).toBe('INVALID')
    })

    it('does not judge a licence by a record that is not its own', async () => {
      ;(recordDiffers as jest.Mock).mockReturnValueOnce(['credentialHash'])
      const result = await verify()
      expect(result.checks.record_matches).toBe(false)
      expect(result.credentials[0].reason).toMatch(/not this licence's \(credentialHash\)/)
      expect(result.outcome).toBe('INDETERMINATE')
    })

    it('says the status is unavailable without a record it can trust', async () => {
      ;(readLicenceStatus as jest.Mock).mockResolvedValueOnce(record({ standing: 'none', valid: false }))
      expect((await verify()).outcome).toBe('STATUS_UNAVAILABLE')
      ;(readLicenceStatus as jest.Mock).mockRejectedValueOnce(new Error('ledger down'))
      expect((await verify()).outcome).toBe('STATUS_UNAVAILABLE')
      ;(trustLedgerEntry as jest.Mock).mockRejectedValueOnce(new UntrustedRegistry('Not the TAO’s registry'))
      const untrusted = await verify()
      expect(untrusted.outcome).toBe('STATUS_UNAVAILABLE')
      expect(untrusted.credentials[0].reason).toBe('Not the TAO’s registry')
      ;(trustLedgerEntry as jest.Mock).mockRejectedValueOnce(new Error('ledger down'))
      const unread = await verify()
      expect(unread.outcome).toBe('STATUS_UNAVAILABLE')
      expect(unread.credentials[0].reason).toBeUndefined()
      expect((await verify(presentationOf([credentialOf({ vc: { credentialStatus: undefined } })]))).outcome).toBe(
        'STATUS_UNAVAILABLE',
      )
    })

    it('follows the registry’s governance on the TI’s accreditation', async () => {
      ;(readLicenceStatus as jest.Mock).mockResolvedValueOnce(
        record({ issuerAccreditation: 'not_accredited', valid: false }),
      )
      const withdrawn = await verify()
      expect(withdrawn.outcome).toBe('UNTRUSTED_ISSUER')
      expect(withdrawn.checks.issuer_accredited).toBe(false)
      ;(readLicenceStatus as jest.Mock).mockResolvedValueOnce(record({ issuerAccreditation: 'unknown', valid: false }))
      expect((await verify()).outcome).toBe('STATUS_UNAVAILABLE')
      ;(readLicenceStatus as jest.Mock).mockResolvedValueOnce(record({ valid: false }))
      expect((await verify()).outcome).toBe('INDETERMINATE')
    })
  })
})
