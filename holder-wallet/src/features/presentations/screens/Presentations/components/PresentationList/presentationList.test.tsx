import React from 'react'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { MessageContext, MessageProviderWrapper } from '@app/context/UserMessage.context'
import PresentationList from '@features/presentations/screens/Presentations/components/PresentationList'
import { withdrawPresentations } from '@app/openid/withdrawPresentations'

jest.mock('@app/openid/withdrawPresentations', () => ({
  withdrawPresentations: jest.fn(async (items: string[]) => ({ withdrawn: items, failed: [], unsupported: [] })),
}))

const withdraw = withdrawPresentations as jest.Mock

const presentations = Array.from({ length: 12 }, (_, index) => ({
  id: `urn:uuid:presentation-${index}`,
  issuer: 'https://verifier.example',
  verifier: 'https://verifier.example',
  validFrom: '2026-10-08T12:00:00.000Z',
  expirationDate: '2026-10-08T12:15:00.000Z',
  timestamp: `2026-10-08T12:${String(index).padStart(2, '0')}:00.000Z`,
  status: 'Active' as const,
  credential: 'legacy-presentation',
  credentialTypes: ['CybersecurityManagerLicence'],
  credentialCount: 1,
  legacy: false,
}))

describe('<PresentationList />', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('selects and revokes the complete list without a full-screen reload', async () => {
    const screen = render(
      <MessageProviderWrapper>
        <PresentationList presentations={presentations} />
      </MessageProviderWrapper>,
    )

    fireEvent.press(screen.getByText('MANAGE'))
    expect(screen.getByText('REVOKE')).toBeDefined()
    expect(screen.getByText('SELECTED_COUNT')).toBeDefined()

    fireEvent.press(screen.getByText('SELECT_ALL'))
    expect(screen.getByText('REVOKE')).toBeDefined()
    expect(screen.getByText('ALL_SELECTED')).toBeDefined()
    expect(screen.queryByText('SELECT_ALL')).toBeNull()

    fireEvent.press(screen.getByText('REVOKE'))

    await waitFor(() => {
      expect(withdraw).toHaveBeenCalledTimes(1)
      expect(withdraw).toHaveBeenCalledWith(presentations.map(({ timestamp }) => timestamp))
      expect(screen.queryAllByText('Licencia manažéra kybernetickej bezpečnosti')).toHaveLength(0)
      expect(screen.getByText('NO_ACTIVE_PRESENTATIONS')).toBeDefined()
    })
  })

  it.each([
    ['ERROR_MESSAGE', 'could not be told', { failed: 1, unsupported: 0 }],
    ['UNSUPPORTED_MESSAGE', 'takes no withdrawal', { failed: 0, unsupported: 1 }],
    ['ERROR_MESSAGE', 'could not be told, and another takes none', { failed: 1, unsupported: 1 }],
  ])('says %s and keeps what a verifier still has when it %s', async (message, _, { failed, unsupported }) => {
    withdraw.mockImplementationOnce(async (items: string[]) => ({
      failed: items.slice(0, failed),
      unsupported: items.slice(failed, failed + unsupported),
      withdrawn: items.slice(failed + unsupported),
    }))
    const showMessage = jest.fn()
    const screen = render(
      <MessageContext.Provider value={{ showMessage }}>
        <PresentationList presentations={presentations.slice(0, 3)} />
      </MessageContext.Provider>,
    )
    fireEvent.press(screen.getByText('MANAGE'))
    fireEvent.press(screen.getByText('SELECT_ALL'))
    fireEvent.press(screen.getByText('REVOKE'))
    await waitFor(() => expect(showMessage.mock.calls).toEqual([[{ content: message, type: 'error' }]]))
    expect(screen.getAllByText('Licencia manažéra kybernetickej bezpečnosti')).toHaveLength(failed + unsupported)
    expect(screen.getByText('ALL_SELECTED')).toBeDefined()
  })

  it('uses Cancel as the single action for clearing selection and leaving manage mode', () => {
    const screen = render(
      <MessageProviderWrapper>
        <PresentationList presentations={presentations.slice(0, 2)} />
      </MessageProviderWrapper>,
    )

    fireEvent.press(screen.getByText('MANAGE'))
    fireEvent.press(screen.getByText('SELECT_ALL'))

    expect(screen.queryByText('CLEAR_ALL')).toBeNull()
    expect(screen.getByText('ALL_SELECTED')).toBeDefined()
    fireEvent.press(screen.getByText('CANCEL'))

    expect(screen.getByText('MANAGE')).toBeDefined()
    expect(screen.queryByText('REVOKE')).toBeNull()
  })
})
