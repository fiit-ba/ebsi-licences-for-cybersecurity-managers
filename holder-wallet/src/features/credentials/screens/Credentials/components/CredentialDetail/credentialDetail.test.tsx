// Opening a card tells the list, which scrolls it into view: a card opened
// near the bottom of the screen used to grow below the tab bar, out of sight.
// A card is titled by its licence type in the holder's language, as the
// presentation screens name it, not by the title the issuer wrote. Its date of
// issue is the licence's own, not the later instant the issuer signed it.
import React from 'react'
import { act, fireEvent, render } from '@testing-library/react-native'

import CredentialDetail from '@features/credentials/screens/Credentials/components/CredentialDetail'

jest.mock('@infrastructure/openid/checkRevocation', () => ({
  currentStoredStatus: jest.fn(async () => undefined),
}))
jest.mock('@infrastructure/persistence/keychain', () => ({
  markItemStatus: jest.fn(async () => undefined),
}))
jest.mock('@features/credentials/components/PdfGenerator', () => {
  const React = require('react')
  const { View } = require('react-native')
  return { __esModule: true, default: () => React.createElement(View) }
})
jest.mock('@features/credentials/components/CredentialAccordionDetail', () => {
  const React = require('react')
  const { View } = require('react-native')
  return { __esModule: true, default: () => React.createElement(View, { testID: 'license-details' }) }
})

const license = JSON.stringify({
  type: ['VerifiableCredential', 'VerifiableAttestation', 'CybersecurityManagerLicence'],
  issuer: 'did:ebsi:zTest',
  issuanceDate: '2026-10-25T10:00:00Z',
  credentialSubject: { licenceTitle: 'Licencia manažéra KB', licenceNumber: 'SK-1' },
})

describe('<CredentialDetail />', () => {
  it('asks the list to show it when it opens, and only then', async () => {
    const onExpand = jest.fn()
    const { getByText, queryByText, queryByTestId } = render(
      <CredentialDetail issuer="did:ebsi:zTest" credential={license} timestamp={new Date()} onExpand={onExpand} />,
    )
    expect(queryByTestId('license-details')).toBeNull()
    expect(queryByText('Licencia manažéra KB')).toBeNull()

    await act(async () => {
      fireEvent.press(getByText('Licencia manažéra kybernetickej bezpečnosti'))
    })
    expect(onExpand).toHaveBeenCalledTimes(1)
    expect(queryByTestId('license-details')).not.toBeNull()

    await act(async () => {
      fireEvent.press(getByText('Licencia manažéra kybernetickej bezpečnosti'))
    })
    expect(onExpand).toHaveBeenCalledTimes(1)
  })

  it("gives the licence's own date of issue, not when it was signed at collection", () => {
    const collectedLater = JSON.stringify({
      ...JSON.parse(license),
      issued: '2026-12-04T17:28:22Z',
      issuanceDate: '2026-12-02T00:00:00Z',
      validFrom: '2026-12-02T00:00:00Z',
      credentialSubject: { licenceNumber: 'SK-2', issueDate: '2026-12-02' },
    })
    const { getByText, queryByText } = render(
      <CredentialDetail issuer="did:ebsi:zTest" credential={collectedLater} timestamp={new Date()} />,
    )
    expect(getByText(/02\/12\/2026/)).toBeTruthy()
    expect(queryByText(/04\/12\/2026/)).toBeNull()
    // Without a date of issue of its own, a licence's is when it was issued.
    const { getByText: older } = render(
      <CredentialDetail issuer="did:ebsi:zTest" credential={license} timestamp={new Date()} />,
    )
    expect(older(/25\/10\/2026/)).toBeTruthy()
  })
})

describe('a licence that needs attention', () => {
  it('shows a suspended or revoked one with its state, and an expired one by its date', async () => {
    for (const [status, label] of [
      ['Suspended', 'STATE_SUSPENDED'],
      ['Revoked', 'STATE_REVOKED'],
    ]) {
      const { getByText } = render(
        <CredentialDetail issuer="did:ebsi:zTest" credential={license} status={status} timestamp={new Date()} />,
      )
      expect(getByText(label)).toBeTruthy()
      expect(getByText('STATE')).toBeTruthy()
    }
    const expired = JSON.stringify({ ...JSON.parse(license), expirationDate: '2001-01-01T00:00:00Z' })
    const { getByText, queryByText } = render(
      <CredentialDetail issuer="did:ebsi:zTest" credential={expired} timestamp={new Date()} />,
    )
    expect(getByText(/01\/01\/2001/)).toBeTruthy()
    expect(queryByText('STATE')).toBeNull()
  })

  it('shows that it is checking while it opens', async () => {
    const { currentStoredStatus } = require('@infrastructure/openid/checkRevocation')
    let done: (status?: string) => void = () => {}
    currentStoredStatus.mockImplementationOnce(() => new Promise((resolve) => (done = resolve)))
    const { getByText, UNSAFE_queryByType } = render(
      <CredentialDetail issuer="did:ebsi:zTest" credential={license} timestamp={new Date()} />,
    )
    const { ActivityIndicator } = require('react-native-paper')
    await act(async () => {
      fireEvent.press(getByText('Licencia manažéra kybernetickej bezpečnosti'))
    })
    expect(UNSAFE_queryByType(ActivityIndicator)).not.toBeNull()
    await act(async () => done(undefined))
    expect(UNSAFE_queryByType(ActivityIndicator)).toBeNull()
  })
})
