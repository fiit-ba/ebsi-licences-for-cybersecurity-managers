// What each entry of the header menu does: switching between the holder's wallet and
// the organization's profile, the DIDs, the terms, locking, the language, and
// deleting the profile that is open.
import { AppState } from 'react-native'
import { Provider as PaperProvider } from 'react-native-paper'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import ConfirmationDialog from '@shared/components/ConfirmationDialog'
import { setLanguage } from '@app/localization/Language'
import { deleteHolderWallet } from '@infrastructure/persistence/keychain'
import * as Organizations from '@infrastructure/organization/OrganizationService'
import TabNavigatorHeaderDropDown from './index'

const mockNavigation = { navigate: jest.fn(), dispatch: jest.fn() }
const mockShowModal = jest.fn()
let mockOrganization: object | null = null
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
  useIsFocused: () => true,
}))
jest.mock('@infrastructure/organization/OrganizationService', () => ({
  currentOrganization: () => mockOrganization,
  openProfile: jest.fn(async () => true),
  deleteOrganizationProfile: jest.fn(async () => undefined),
}))
jest.mock('@infrastructure/persistence/keychain', () => ({ deleteHolderWallet: jest.fn(async () => undefined) }))
jest.mock('@shared/hooks/useModal', () => () => ({ showModal: mockShowModal }))
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default)
jest.mock('@app/localization/Language', () => ({ otherLanguage: () => 'en', setLanguage: jest.fn() }))

const organizations = Organizations as jest.Mocked<typeof Organizations>
const settle = () => act(async () => {})
const reset = (name: string) =>
  expect.objectContaining({ type: 'RESET', payload: expect.objectContaining({ routes: [{ name }] }) })

const openMenu = async () => {
  render(
    <PaperProvider>
      <TabNavigatorHeaderDropDown />
    </PaperProvider>,
  )
  fireEvent.press(screen.getByLabelText('OPEN_MENU'))
  await settle()
}
const choose = async (title: string) => {
  await openMenu()
  fireEvent.press(screen.getByText(title))
  await settle()
}
const dialog = () => screen.UNSAFE_getByType(ConfirmationDialog).props

beforeEach(() => {
  jest.clearAllMocks()
  mockOrganization = null
})

describe('the holder’s menu', () => {
  it('opens the organization’s profile at its sign-in, or where it is created', async () => {
    await choose('SWITCH_TO_ORG')
    expect(organizations.openProfile).toHaveBeenCalledWith('organization')
    expect(mockNavigation.dispatch).toHaveBeenCalledWith(reset('Login'))
    screen.unmount()

    organizations.openProfile.mockResolvedValueOnce(false)
    await choose('SWITCH_TO_ORG')
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Organization')
  })

  it('opens the DIDs, the terms, and the sign-in screen', async () => {
    await choose('DID_MANAGEMENT')
    expect(mockNavigation.navigate).toHaveBeenCalledWith('DidList')
    screen.unmount()

    await choose('TERMS_AND_CONDITIONS')
    expect(mockShowModal).toHaveBeenCalledWith(expect.objectContaining({ modalProps: { buttonText: 'BUTTON_CLOSE' } }))
    screen.unmount()

    await choose('BLOCK_SESION')
    expect(mockNavigation.dispatch).toHaveBeenCalledWith(reset('Login'))
  })

  it('switches the language', async () => {
    await choose('SWITCH_LANGUAGE')
    expect(setLanguage).toHaveBeenCalledWith('en')
  })

  it('deletes the holder’s wallet after asking, and opens the other profile or the start', async () => {
    await choose('REMOVE_USER_KEYS')
    expect(dialog().visible).toBe(true)
    expect(dialog().titleLabel).toBe('DIALOG_TITLE')
    act(() => dialog().onCancel())
    expect(dialog().visible).toBe(false)
    expect(deleteHolderWallet).not.toHaveBeenCalled()

    await act(async () => dialog().onPress())
    expect(deleteHolderWallet).toHaveBeenCalled()
    expect(organizations.openProfile).toHaveBeenCalledWith('organization')
    expect(mockNavigation.dispatch).toHaveBeenCalledWith(reset('Login'))

    organizations.openProfile.mockResolvedValueOnce(false)
    await act(async () => dialog().onPress())
    expect(mockNavigation.dispatch).toHaveBeenLastCalledWith(reset('OnBoarding'))
  })

  it('closes when the app leaves the foreground', async () => {
    const listeners: ((state: string) => void)[] = []
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener: any) => {
      listeners.push(listener)
      return { remove: jest.fn() } as any
    })
    await openMenu()
    act(() => listeners[0]('active'))
    expect(screen.getByLabelText('CLOSE_MENU')).toBeTruthy()
    act(() => listeners[0]('background'))
    await settle()
    expect(screen.getByLabelText('OPEN_MENU')).toBeTruthy()
    jest.restoreAllMocks()
  })
})

describe('the organization’s menu', () => {
  beforeEach(() => {
    mockOrganization = { username: 'certorg', organization: 'CertOrg' }
  })

  it('has no DIDs, and opens the holder’s wallet, or its registration', async () => {
    await openMenu()
    expect(screen.queryByText('DID_MANAGEMENT')).toBeNull()
    fireEvent.press(screen.getByText('SWITCH_TO_HOLDER'))
    await settle()
    expect(organizations.openProfile).toHaveBeenCalledWith('holder')
    screen.unmount()

    organizations.openProfile.mockResolvedValueOnce(false)
    await choose('SWITCH_TO_HOLDER')
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Register')
  })

  it('deletes only the organization’s profile', async () => {
    await choose('REMOVE_USER_KEYS')
    expect(dialog().titleLabel).toBe('DIALOG_ORG_TITLE')
    await act(async () => dialog().onPress())
    expect(organizations.deleteOrganizationProfile).toHaveBeenCalled()
    expect(deleteHolderWallet).not.toHaveBeenCalled()
    expect(organizations.openProfile).toHaveBeenCalledWith('holder')
  })
})
