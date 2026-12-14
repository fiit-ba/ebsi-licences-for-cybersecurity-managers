// Names for licence types and claims: attributes by their schema only.

jest.mock('@app/localization/Language', () => {
  let language = 'sk'
  return {
    __setLanguage: (next: string) => {
      language = next
    },
    inLanguage: (texts: Record<string, string | undefined>) => texts[language] ?? texts.sk,
  }
})

import { applySchemaNames, schemaLicenceTypes } from '@domain/credentials/schemaCatalog'
import { claimLabel, credentialTypeName, inClaimOrder } from '@shared/utils/labels'

const setLanguage = (language: string) => (require('@app/localization/Language') as any).__setLanguage(language)

const SCHEMAS = [
  {
    credential_type: 'IncidentHandlerLicence',
    name: { sk: 'Riešiteľ kybernetických incidentov', en: 'Cyber incident handler' },
    labels: {
      practicalHours: { sk: 'Počet hodín praxe', en: 'Practical hours' },
      holderName: { sk: 'Iný názov', en: 'Other name' },
      examDate: { sk: 'Dátum skúšky', en: '' },
    },
  },
  { credential_type: 'Broken', name: { en: 'no Slovak' }, labels: { bad: null } },
]

describe('labels', () => {
  beforeEach(() => {
    setLanguage('sk')
    applySchemaNames([])
  })

  it('shows an unknown type and claim as their identifiers without schema names', () => {
    expect(credentialTypeName('IncidentHandlerLicence')).toBe('Incident Handler Licence')
    expect(claimLabel('practicalHours')).toBe('practical Hours')
  })

  it('names them from the schemas in the active language', () => {
    applySchemaNames(SCHEMAS)
    expect(credentialTypeName('IncidentHandlerLicence')).toBe('Riešiteľ kybernetických incidentov')
    expect(claimLabel('practicalHours')).toBe('Počet hodín praxe')
    setLanguage('en')
    expect(credentialTypeName('IncidentHandlerLicence')).toBe('Cyber incident handler')
    expect(claimLabel('practicalHours')).toBe('Practical hours')
  })

  it('names attributes only as their schema does', () => {
    expect(claimLabel('holderName')).toBe('holder Name')
    applySchemaNames(SCHEMAS)
    expect(claimLabel('holderName')).toBe('Iný názov')
    expect(credentialTypeName('CybersecurityManagerLicence')).toBe('Licencia manažéra kybernetickej bezpečnosti')
  })

  it('names the fields every credential has itself', () => {
    applySchemaNames(SCHEMAS)
    expect(claimLabel('id')).toBe('Identifikátor držiteľa')
    expect(claimLabel('expirationDate')).toBe('Platnosť do')
  })

  it('orders claims as their schema lists them, then the common fields', () => {
    applySchemaNames(SCHEMAS)
    expect(
      inClaimOrder([
        ['expirationDate', 1],
        ['unknown', 2],
        ['examDate', 3],
        ['practicalHours', 4],
        ['holderName', 5],
      ]).map(([key]) => key),
    ).toEqual(['practicalHours', 'holderName', 'examDate', 'expirationDate', 'unknown'])
  })

  it('falls back to Slovak when a schema has no English label', () => {
    applySchemaNames(SCHEMAS)
    setLanguage('en')
    expect(claimLabel('examDate')).toBe('Dátum skúšky')
  })

  it('keeps what a verifier asks of each licence type, issued types first', () => {
    expect(schemaLicenceTypes()).toEqual([])
    applySchemaNames([
      {
        credential_type: 'OldLicence',
        name: { sk: 'Stará licencia', en: 'Old licence' },
        labels: {},
        retired: true,
        request: { mandatory: [], optional: ['code'] },
      },
      {
        credential_type: 'IncidentHandlerLicence',
        name: { sk: 'Riešiteľ kybernetických incidentov', en: 'Cyber incident handler' },
        labels: {},
        retired: false,
        request: { mandatory: ['holderName'], optional: ['practicalHours'] },
      },
      // Without a usable request a type cannot be asked for: a verifier would not know what to ask.
      { credential_type: 'NoRequest', name: { sk: 'Bez žiadosti', en: '' }, labels: {} },
      {
        credential_type: 'Empty',
        name: { sk: 'Prázdna', en: '' },
        labels: {},
        request: { mandatory: [], optional: [] },
      },
      { credential_type: 'Bad', name: { sk: 'Zlá', en: '' }, labels: {}, request: { mandatory: [1], optional: [] } },
    ])
    expect(schemaLicenceTypes()).toEqual([
      {
        type: 'IncidentHandlerLicence',
        name: { sk: 'Riešiteľ kybernetických incidentov', en: 'Cyber incident handler' },
        retired: false,
        request: { mandatory: ['holderName'], optional: ['practicalHours'] },
      },
      {
        type: 'OldLicence',
        name: { sk: 'Stará licencia', en: 'Old licence' },
        retired: true,
        request: { mandatory: [], optional: ['code'] },
      },
    ])
  })

  it('skips malformed entries', () => {
    applySchemaNames(SCHEMAS)
    expect(credentialTypeName('Broken')).toBe('Broken')
    expect(claimLabel('bad')).toBe('bad')
    applySchemaNames('nonsense')
    expect(claimLabel('practicalHours')).toBe('Počet hodín praxe')
  })
})
