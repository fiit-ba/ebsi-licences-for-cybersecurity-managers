// The registry's own schemas (/schemas at the repository's root), as the wallet's verifier
// validates a licence with them: each together with EBSI's Verifiable Attestation it extends.
import fs from 'node:fs'
import path from 'node:path'
import { licenceDateProblem, schemaValidator, unnamedSchemas } from './verify'

jest.mock('@infrastructure/config/Ebsi', () => ({
  ebsi: {},
  issuersRegistryMarkers: [],
  certificates: {},
  supportOfficeDid: () => '',
}))

const schemas = path.resolve(__dirname, '../../../../schemas')
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(schemas, file), 'utf8'))
const attestation = read('ebsi/zH74MKkYTbQ6ZfTxufi6A3Aw8giS4piGm8dpgxFmkJjmu.json')
const issuanceCertificate = read('ebsi/zDidyzBSNZV1jwjauh6CPYJL6cy6XWcHjbeMXQXmTzox8.json')
const licence = read('cybersecurity-manager-licence/2.0.0/schema.json')
const statusEntry = read('licence-status-entry/2.0.0/schema.json')
const example = read('cybersecurity-manager-licence/2.0.0/example.json')
const ledgerEntry = example.credentialStatus[0]
const subject = example.credentialSubject

// The licence schema includes EBSI's Verifiable Attestation, the status entry schema and EBSI's
// IssuanceCertificate type extension, each by its registry address.
const [attestationAddress, statusEntryAddress, issuanceCertificateAddress] = licence.allOf
  .map((part: { $ref?: string }) => part.$ref)
  .filter(Boolean)

const valid = (schema: any, credential: object, presentedOnly = false) => {
  const validator = schemaValidator()
  for (const [document, address] of [
    [attestation, attestationAddress],
    [statusEntry, statusEntryAddress],
    [issuanceCertificate, issuanceCertificateAddress],
  ]) {
    const { $schema: _draft, ...rules } = document
    validator.addSchema(rules, address)
  }
  const { $schema: _own, ...rules } = presentedOnly ? presentedSchema(schema) : schema
  return validator.validate(credential, rules).valid
}

// What a verifier relaxes for a presentation (verify.ts); here only to compare.
const presentedSchema = (schema: any) => {
  const copy = JSON.parse(JSON.stringify(schema))
  for (const part of [copy, ...copy.allOf]) {
    const own = part?.properties?.credentialSubject
    if (!own) continue
    own.required = ['id']
    delete own.dependentRequired
  }
  return copy
}

describe("the registry's schemas", () => {
  it('accept their example licence', () => {
    expect(valid(licence, example)).toBe(true)
    expect(valid(statusEntry, example)).toBe(true)
    expect(valid(issuanceCertificate, example)).toBe(true)
  })

  it('take dates as dates', () => {
    const credential = { ...example, credentialSubject: { ...subject, issueDate: '17.11.2026' } }
    expect(valid(licence, credential)).toBe(false)
  })

  it('want exactly one well-formed PlrLedgerStatusEntry, with other status entries beside it allowed', () => {
    const other = { id: 'https://status.example/1#5', type: 'StatusList2021Entry' }
    const { chainId: _chain, ...withoutChain } = ledgerEntry
    expect(valid(statusEntry, { ...example, credentialStatus: [ledgerEntry, other] })).toBe(true)
    expect(valid(statusEntry, { ...example, credentialStatus: [other] })).toBe(false)
    expect(valid(statusEntry, { ...example, credentialStatus: [ledgerEntry, ledgerEntry] })).toBe(false)
    expect(valid(statusEntry, { ...example, credentialStatus: [withoutChain] })).toBe(false)
    expect(valid(statusEntry, { ...example, credentialStatus: [{ ...ledgerEntry, statusKey: '0x00' }] })).toBe(false)
    expect(valid(statusEntry, { ...example, credentialStatus: [{ ...ledgerEntry, id: 'eip155:6179:x' }] })).toBe(false)
  })

  it("require the licence's expiry, terms of use and PlrLedgerStatusEntry, in an array even when alone", () => {
    const { expirationDate: _expiry, ...withoutExpiry } = example
    const { credentialStatus: _status, ...withoutStatus } = example
    const { termsOfUse: _terms, ...withoutTerms } = example
    const other = { id: 'https://status.example/1#5', type: 'StatusList2021Entry' }
    expect(valid(licence, withoutExpiry)).toBe(false)
    expect(valid(licence, withoutStatus)).toBe(false)
    expect(valid(licence, withoutTerms)).toBe(false)
    expect(valid(licence, { ...example, credentialStatus: [] })).toBe(false)
    expect(valid(licence, { ...example, credentialStatus: [other] })).toBe(false)
    expect(valid(licence, { ...example, credentialStatus: ledgerEntry })).toBe(false)
    expect(valid(statusEntry, { ...example, credentialStatus: ledgerEntry })).toBe(false)
  })

  it('want at least three different schemas named', () => {
    const named = example.credentialSchema
    expect(valid(licence, { ...example, credentialSchema: named.slice(0, 2) })).toBe(false)
    expect(valid(licence, { ...example, credentialSchema: [...named.slice(0, 2), named[0]] })).toBe(false)
  })

  it("fix the role, and accept a training's details only with its name, unless presented", () => {
    const { trainingName: _name, ...withoutName } = subject
    expect(valid(licence, { ...example, credentialSubject: { ...subject, role: 'Other' } })).toBe(false)
    expect(valid(licence, { ...example, credentialSubject: withoutName })).toBe(false)
    expect(valid(licence, { ...example, credentialSubject: withoutName }, true)).toBe(true)
  })

  it('accept the status entry the development ledger names', () => {
    const contract = '0x5FbDB2315678afecb367f032d93F642f64180aa3'
    const entry = { id: `eip155:1337:${contract}`, type: 'PlrLedgerStatusEntry', chainId: 1337, contract }
    expect(valid(statusEntry, { ...example, credentialStatus: [entry] })).toBe(true)
  })
})

describe('what the schema leaves to verifiers', () => {
  it("compares the licence's dates", () => {
    expect(licenceDateProblem(example)).toBeUndefined()
    expect(licenceDateProblem({ ...example, validFrom: '2026-11-18T00:00:00Z' })).toBe(
      'issueDate is not the date of validFrom',
    )
    expect(licenceDateProblem({ ...example, credentialSubject: { ...subject, examDate: '2026-11-18' } })).toBe(
      'examDate is after issueDate',
    )
    expect(licenceDateProblem({ ...example, credentialSubject: { ...subject, trainingStart: '2026-11-08' } })).toBe(
      'trainingEnd is before trainingStart',
    )
    const { issueDate: _issue, ...withheld } = subject
    expect(licenceDateProblem({ ...example, validFrom: '2027-01-01T00:00:00Z', credentialSubject: withheld })).toBe(
      undefined,
    )
  })

  it('wants the schemas the licence schema includes named', () => {
    const named = example.credentialSchema.map((schema: { id: string }) => schema.id)
    expect(unnamedSchemas(licence, named)).toEqual([])
    expect(unnamedSchemas(licence, named.slice(0, 2))).toEqual(['zDidyzBSNZV1jwjauh6CPYJL6cy6XWcHjbeMXQXmTzox8'])
  })
})
