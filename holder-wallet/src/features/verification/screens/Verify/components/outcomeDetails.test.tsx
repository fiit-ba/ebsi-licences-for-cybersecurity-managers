// A verification's outcome as the verifier reads it: the licences presented, what was hidden and
// why, and - on request - each condition, the trust chain and the record on the ledger.
import React from 'react'
import { fireEvent, render } from '@testing-library/react-native'
import type { CredentialEvidence, VerificationResult } from '@infrastructure/verifier/verifier.types'
import Outcome from './Outcome'

const evidence = (overrides: Partial<CredentialEvidence> = {}): CredentialEvidence => ({
  state: 'VALID',
  issuer: 'did:ebsi:zTi',
  valid_from: '2026-01-01T00:00:00Z',
  valid_until: '2027-01-01T00:00:00Z',
  attributes: { id: 'did:key:zHolder', holderName: 'Ján Novák' },
  checks: { signature_valid: true, holder_bound: true },
  trust_chain: [
    { did: 'did:ebsi:zTi', role: 'TI' },
    { did: 'did:ebsi:zTao', role: 'TAO' },
    { did: 'did:ebsi:zRoot', role: 'root' },
  ],
  ledger: {
    contract: '0xcc',
    standing: 'valid',
    licence_number: 'SK-CSM-1',
    registered_at: '2026-01-01T00:00:00Z',
    changed_at: '2026-01-01T00:00:00Z',
  },
  ...overrides,
})

const result = (
  credentials: CredentialEvidence[],
  overrides: Partial<VerificationResult> = {},
): VerificationResult => ({
  status: 'done',
  outcome: 'VALID',
  verified: true,
  credential_types: ['CybersecurityManagerLicence'],
  checks: { presentation_valid: true, signature_valid: false, schemas_valid: null },
  credentials,
  attributes_until: '2026-12-01T12:00:00Z',
  created_at: '2026-12-01T11:00:00Z',
  ...overrides,
})

const withDetails = (outcome: VerificationResult) => {
  const screen = render(<Outcome result={outcome} />)
  fireEvent.press(screen.getByText('SHOW_DETAILS'))
  return screen
}

describe("a verification's outcome", () => {
  it('shows the licence presented, until when, and on request each condition and the evidence', () => {
    const screen = withDetails(result([evidence()]))
    expect(screen.getByText('Ján Novák')).toBeTruthy()
    expect(screen.getByText('ATTRIBUTES_UNTIL')).toBeTruthy()
    // One mark of each kind: met, not met, not evaluated.
    for (const mark of ['✓', '✗', '—']) expect(screen.getAllByText(mark).length).toBeGreaterThan(0)
    // The trust chain from its root down.
    expect(screen.getByText('ROLE_ROOT')).toBeTruthy()
    expect(screen.getByText('TAO')).toBeTruthy()
    expect(screen.getByText('ROLE_TI')).toBeTruthy()
    expect(screen.getByText('STANDING_valid')).toBeTruthy()
    expect(screen.getByText('SK-CSM-1')).toBeTruthy()
    expect(screen.getByText('0xcc')).toBeTruthy()
    fireEvent.press(screen.getByText('HIDE_DETAILS'))
    expect(screen.queryByText('ROLE_ROOT')).toBeNull()
  })

  it('heads each of several licences, and says what was not evaluated', () => {
    const screen = withDetails(
      result([evidence(), evidence({ state: 'INVALID', trust_chain: [], ledger: null, issuer: '' })], {
        attributes_until: null,
      }),
    )
    expect(screen.getAllByText('LICENCE_N')).toHaveLength(4)
    expect(screen.getAllByText('NOT_EVALUATED')).toHaveLength(2)
    expect(screen.queryByText('ATTRIBUTES_UNTIL')).toBeNull()
  })

  it('reads a standing it does not know, and a record without a number, as such', () => {
    const screen = withDetails(
      result([evidence({ ledger: { contract: '0xcc', standing: 'odd', licence_number: null } })]),
    )
    expect(screen.queryByText('LEDGER_NUMBER')).toBeNull()
    expect(screen.getAllByText('—').length).toBeGreaterThan(1)
  })

  it('says why no attributes are shown', () => {
    const hidden = (credential: Partial<CredentialEvidence>, withdrawn_at?: string) =>
      render(<Outcome result={result([evidence({ attributes: null, ...credential })], { withdrawn_at })} />)
    expect(hidden({ checks: { signature_valid: false } }).getByText('ATTRIBUTES_BAD_SIGNATURE')).toBeTruthy()
    expect(hidden({ checks: { holder_bound: false } }).getByText('ATTRIBUTES_NOT_HOLDER')).toBeTruthy()
    expect(hidden({ checks: { signature_valid: true } }).getByText('ATTRIBUTES_GONE')).toBeTruthy()
    expect(hidden({ checks: undefined }).getByText('ATTRIBUTES_NOT_REACHED')).toBeTruthy()
    expect(hidden({}, '2026-12-01T12:00:00Z').getByText('ATTRIBUTES_WITHDRAWN')).toBeTruthy()
  })
})

describe('the certification body behind a licence', () => {
  const body = (certification_body: CredentialEvidence['certification_body']) =>
    render(<Outcome result={result([evidence({ certification_body })])} />)
  const recorded = {
    recorded: true as const,
    name: 'STU FIIT',
    issued_at: '2026-01-01T00:00:00Z',
    accredited_until_at_issuance: '2027-01-01T00:00:00Z',
    accredited_at_issuance: true,
    accredited_until: '2027-01-01T00:00:00Z',
    in_force_now: true,
  }

  it('is unknown when the ledger holds no record of it', () => {
    expect(body({ recorded: false }).getByText('ACCREDITED_AT_ISSUANCE_UNKNOWN')).toBeTruthy()
  })

  it('was accredited at issuance or not, and may be still', () => {
    const screen = body(recorded)
    expect(screen.getByText('STU FIIT')).toBeTruthy()
    expect(screen.getByText('ACCREDITED_AT_ISSUANCE_YES')).toBeTruthy()
    expect(screen.queryByText('ACCREDITATION_ENDED_SINCE')).toBeNull()
    expect(body({ ...recorded, accredited_at_issuance: false }).getByText('ACCREDITED_AT_ISSUANCE_NO')).toBeTruthy()
  })

  it('says when its accreditation ended, or was withdrawn and by whom', () => {
    expect(body({ ...recorded, in_force_now: false }).getByText('ACCREDITATION_ENDED_SINCE')).toBeTruthy()
    expect(
      body({ ...recorded, revoked_at: '2026-06-01T00:00:00Z', revoked_organization_kind: 'tao' }).getByText(
        'ACCREDITATION_REVOKED_TAO',
      ),
    ).toBeTruthy()
    expect(
      body({ ...recorded, revoked_at: '2026-06-01T00:00:00Z', revoked_organization: 'STU' }).getByText(
        'ACCREDITATION_REVOKED',
      ),
    ).toBeTruthy()
  })
})
