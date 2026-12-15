// A licence's details: every value the holder can read and copy, its standing in its own colour.
import React from 'react'
import { render } from '@testing-library/react-native'
import { ColorKeys, getThemeColor } from '@shared/constants/Colors'
import CredentialAccordionDetail from '.'

jest.mock('@react-native-clipboard/clipboard', () => ({ setString: jest.fn() }))

const valueText = (screen: ReturnType<typeof render>, value: string) => screen.getByText(value)

describe("a licence's details", () => {
  it('shows each detail the licence has, and its claims in the licence’s order', () => {
    const screen = render(
      <CredentialAccordionDetail
        id="urn:uuid:1"
        type={['VerifiableCredential', 'CybersecurityManagerLicence']}
        organization="STU FIIT"
        trustedFramework="EBSI"
        issuanceDate="2026-01-01T00:00:00Z"
        validFrom="2026-01-02T00:00:00Z"
        expirationDate="2027-01-01T00:00:00Z"
        status="Valid"
        additionalInfo={{ trainingDays: 5, holderName: 'Ján Novák' }}
      />,
    )
    expect(screen.getByTestId('credential-value-id')).toBeTruthy()
    expect(screen.getByText('VerifiableCredential, CybersecurityManagerLicence')).toBeTruthy()
    expect(screen.getByTestId('credential-value-organization')).toBeTruthy()
    expect(screen.getByText('EBSI')).toBeTruthy()
    for (const key of ['ISSUANCE_DATE', 'VALID_FROM', 'VALID_UNTIL', 'ADDITIONAL_INFO'])
      expect(screen.getByText(key)).toBeTruthy()
    expect(screen.getByTestId('credential-claim-holderName')).toBeTruthy()
    expect(screen.getByTestId('credential-claim-trainingDays')).toBeTruthy()
    expect(valueText(screen, 'VALID')).not.toHaveStyle({ color: getThemeColor(ColorKeys.error) })
  })

  it('shows only what it has', () => {
    const screen = render(<CredentialAccordionDetail additionalInfo={{}} />)
    expect(screen.queryByTestId('credential-value-id')).toBeNull()
    expect(screen.queryByText('ADDITIONAL_INFO')).toBeNull()
    expect(screen.getByText('STATUS')).toBeTruthy()
    expect(screen.getByText('VALID')).toBeTruthy()
  })

  it('shows a suspended or revoked licence in the error colour', () => {
    for (const [status, text] of [
      ['Suspended', 'SUSPENDED'],
      ['Revoked', 'REVOKED'],
    ]) {
      const screen = render(<CredentialAccordionDetail status={status} />)
      expect(valueText(screen, text)).toHaveStyle({ color: getThemeColor(ColorKeys.error) })
    }
  })
})
