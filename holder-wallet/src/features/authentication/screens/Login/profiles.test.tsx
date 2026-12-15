// The sign-in screen with two profiles: which one it opens, switching between
// them, the organization's own PIN, a link that needs the holder's wallet, and
// a revoked organization's profile removed from the phone.
import { ReactNode } from 'react'
import { Alert, BackHandler } from 'react-native'
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native'
import { MessageContext } from '@app/context/UserMessage.context'
import LocalStorageService, { STORAGE_KEYS } from '@infrastructure/storage'
import { checkPin, getKeychainDataObject } from '@infrastructure/persistence/keychain'
import { refreshStoredStatuses } from '@infrastructure/openid/checkRevocation'
import * as Organizations from '@infrastructure/organization/OrganizationService'
import useLoginScreen from './useLoginScreen'
import LoginScreen from './LoginScreen'
import LoginConfig from './config'

let mockActive: 'holder' | 'organization' = 'holder'
let mockOrganization: object | null = null
const mockEnsureDid = jest.fn(async () => true)

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default)
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, []),
}))
jest.mock('@infrastructure/persistence/keychain', () => ({
  checkPin: jest.fn(async () => true),
  getKeychainDataObject: jest.fn(async () => ({ did: { ebsi: 'did:key:zHolder' } })),
}))
jest.mock('@shared/utils/storeCallback', () => ({ executeCallbackFunction: jest.fn(async () => undefined) }))
jest.mock('@shared/hooks/useEbsiDid', () => () => mockEnsureDid)
jest.mock('@infrastructure/openid/checkRevocation', () => ({ refreshStoredStatuses: jest.fn(async () => undefined) }))
jest.mock('@infrastructure/backup', () => ({ resumeBackups: jest.fn(async () => undefined) }))
jest.mock('@infrastructure/organization/OrganizationService', () => ({
  activeProfile: () => mockActive,
  currentOrganization: () => (mockActive === 'organization' ? mockOrganization : null),
  checkOrganizationPin: jest.fn(() => true),
  deleteOrganizationProfile: jest.fn(async () => {
    mockOrganization = null
    mockActive = 'holder'
  }),
  openProfile: jest.fn(async (kind: 'holder' | 'organization') => {
    mockActive = kind
    return true
  }),
}))

const organizations = Organizations as jest.Mocked<typeof Organizations>
const ORGANIZATION = { username: 'certorg', organization: 'CertOrg', accreditedUntil: null }
const showMessage = jest.fn()
let beforeRemove: (event: any) => void

const navigationAt = (routes: string[] = ['Login']) => ({
  addListener: jest.fn((_event: string, listener: (event: any) => void) => {
    beforeRemove = listener
    return jest.fn()
  }),
  getState: () => ({ index: routes.length - 1, routes: routes.map((name) => ({ name })) }),
  isFocused: () => true,
  navigate: jest.fn(),
  replace: jest.fn(),
  reset: jest.fn(),
  setParams: jest.fn(),
})

const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => undefined)
}
const signInScreen = async (params: object = {}, navigation = navigationAt()) => {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MessageContext.Provider value={{ showMessage }}>{children}</MessageContext.Provider>
  )
  const { result } = renderHook(() => useLoginScreen({ navigation, route: { params } } as any), { wrapper })
  await flush()
  return { result, navigation }
}
const enter = async (result: { current: ReturnType<typeof useLoginScreen> }, pin: string, holder = false) => {
  act(() => result.current.setPin(pin))
  await act(async () => {
    const unlocking = holder ? result.current.unlockHolder() : result.current.unlock()
    await jest.advanceTimersByTimeAsync(30)
    await unlocking
  })
}

beforeEach(async () => {
  jest.clearAllMocks()
  mockActive = 'holder'
  mockOrganization = ORGANIZATION
  await LocalStorageService.clearAll()
  await LocalStorageService.storeBool(STORAGE_KEYS.IS_WALLET_CREATED, true)
})

describe('which profile the screen opens', () => {
  it('opens the organization’s profile when there is no holder’s wallet', async () => {
    await LocalStorageService.removeItem(STORAGE_KEYS.IS_WALLET_CREATED)
    const { result } = await signInScreen()
    expect(organizations.openProfile).toHaveBeenCalledWith('organization')
    expect(result.current.organization).toEqual(ORGANIZATION)
  })

  it('sends the user to register when there is no profile at all', async () => {
    await LocalStorageService.removeItem(STORAGE_KEYS.IS_WALLET_CREATED)
    organizations.openProfile.mockResolvedValueOnce(false)
    const { navigation } = await signInScreen()
    expect(showMessage).toHaveBeenCalledWith({ content: 'NO_WALLET', type: 'warning' })
    expect(navigation.replace).toHaveBeenCalledWith('Register')
  })

  it('stays on the organization’s profile it was left on', async () => {
    mockActive = 'organization'
    const { result } = await signInScreen()
    expect(organizations.openProfile).not.toHaveBeenCalled()
    expect(result.current.organization).toEqual(ORGANIZATION)
  })

  it('opens the holder’s wallet for a link, which the organization cannot answer', async () => {
    mockActive = 'organization'
    const { result } = await signInScreen({ callback: { id: 'presentation', params: [] } })
    expect(organizations.openProfile).toHaveBeenCalledWith('holder')
    expect(result.current.organization).toBeNull()
  })

  it('says a link needs the holder’s wallet when there is none', async () => {
    mockActive = 'organization'
    organizations.openProfile.mockResolvedValueOnce(false)
    const { navigation } = await signInScreen({ callback: { id: 'presentation', params: [] } })
    expect(showMessage).toHaveBeenCalledWith({ content: 'LINK_NEEDS_HOLDER', type: 'warning' })
    expect(navigation.setParams).toHaveBeenCalledWith({ callback: undefined })
  })
})

describe('switching profiles', () => {
  it('switches to a profile that exists, and creates one that does not', async () => {
    const { result, navigation } = await signInScreen()
    await act(async () => result.current.switchTo('organization'))
    expect(result.current.organization).toEqual(ORGANIZATION)

    organizations.openProfile.mockResolvedValueOnce(false)
    await act(async () => result.current.switchTo('holder'))
    expect(navigation.navigate).toHaveBeenCalledWith('Register')
    organizations.openProfile.mockResolvedValueOnce(false)
    await act(async () => result.current.switchTo('organization'))
    expect(navigation.navigate).toHaveBeenCalledWith('Organization')
  })

  it('opens the tabs anew for the other profile when it was signed in before', async () => {
    const { result, navigation } = await signInScreen({}, navigationAt(['Root', 'Login']))
    await act(async () => result.current.switchTo('organization'))
    await enter(result, '1357')
    expect(navigation.reset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'Root' }] })
  })

  it('goes back to the tabs below when the profile is the same', async () => {
    const { result, navigation } = await signInScreen({}, navigationAt(['Root', 'Login']))
    await enter(result, '1234')
    expect(navigation.navigate).toHaveBeenCalledWith('Root')
  })

  it('asks before a new wallet replaces the holder’s', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const { result, navigation } = await signInScreen()
    await act(async () => result.current.goToRegister())
    alert.mock.calls[0][2]![1].onPress!()
    expect(navigation.navigate).toHaveBeenCalledWith('Register')

    await LocalStorageService.removeItem(STORAGE_KEYS.IS_WALLET_CREATED)
    navigation.navigate.mockClear()
    await act(async () => result.current.goToRegister())
    expect(navigation.navigate).toHaveBeenCalledWith('Register')
    expect(alert).toHaveBeenCalledTimes(1)
    alert.mockRestore()
  })

  it('opens the verifier', async () => {
    const { result, navigation } = await signInScreen()
    result.current.goToVerify()
    expect(navigation.navigate).toHaveBeenCalledWith('Verify')
  })
})

describe('unlocking', () => {
  it('opens the organization’s profile with its own PIN', async () => {
    mockActive = 'organization'
    const { result, navigation } = await signInScreen()
    await enter(result, '13a57')
    expect(organizations.checkOrganizationPin).toHaveBeenCalledWith('1357')
    expect(navigation.replace).toHaveBeenCalledWith('Root')
    expect(checkPin).not.toHaveBeenCalled()
  })

  it('refuses a wrong PIN', async () => {
    mockActive = 'organization'
    organizations.checkOrganizationPin.mockReturnValueOnce(false)
    const { result, navigation } = await signInScreen()
    await enter(result, '0000')
    expect(showMessage).toHaveBeenCalledWith({ content: 'ERROR', type: 'error' })
    expect(result.current.pin).toBe('')
    expect(result.current.isLoading).toBe(false)
    expect(navigation.replace).not.toHaveBeenCalled()

    jest.mocked(checkPin).mockResolvedValueOnce(false)
    await enter(result, '0000', true)
    expect(showMessage).toHaveBeenCalledTimes(2)
  })

  it('opens nothing for a revoked organization', async () => {
    mockActive = 'organization'
    mockOrganization = { ...ORGANIZATION, revoked: { at: '2026-12-01', byTao: false } }
    const { result } = await signInScreen()
    await enter(result, '1357')
    expect(organizations.checkOrganizationPin).not.toHaveBeenCalled()
  })

  it('sets up the holder’s DID first when the wallet has none, and stays when it fails', async () => {
    jest.mocked(getKeychainDataObject).mockResolvedValue({ did: {} } as any)
    mockEnsureDid.mockResolvedValueOnce(false)
    const { result, navigation } = await signInScreen()
    await enter(result, '1234', true)
    expect(mockEnsureDid).toHaveBeenCalled()
    expect(navigation.replace).not.toHaveBeenCalled()

    await enter(result, '1234', true)
    expect(navigation.replace).toHaveBeenCalledWith('Root')
    jest.mocked(getKeychainDataObject).mockReset()
  })

  it('opens the wallet when its licences’ status cannot be refreshed', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    jest.mocked(refreshStoredStatuses).mockRejectedValueOnce(new Error('offline'))
    const { result, navigation } = await signInScreen()
    await enter(result, '1234')
    expect(navigation.replace).toHaveBeenCalledWith('Root')
    expect(warn).toHaveBeenCalledWith("[wallet] the licences' status could not be refreshed:", expect.any(Error))
    warn.mockRestore()
  })
})

describe('a revoked organization’s profile', () => {
  it('is removed, and the holder’s wallet opens, or the start when there is none', async () => {
    mockActive = 'organization'
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const { result, navigation } = await signInScreen()
    result.current.removeOrganization()
    await act(async () => alert.mock.calls[0][2]![1].onPress!())
    expect(organizations.deleteOrganizationProfile).toHaveBeenCalled()
    expect(result.current.organization).toBeNull()
    expect(navigation.replace).not.toHaveBeenCalledWith('OnBoarding')

    organizations.openProfile.mockResolvedValueOnce(false)
    result.current.removeOrganization()
    await act(async () => alert.mock.calls[1][2]![1].onPress!())
    expect(navigation.replace).toHaveBeenCalledWith('OnBoarding')
    alert.mockRestore()
  })
})

describe('as a lock', () => {
  it('leaves the app on back, and lets other navigation through', async () => {
    const exit = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => undefined)
    await signInScreen({ locked: true })
    const event = (type: string) => ({ data: { action: { type } }, preventDefault: jest.fn() })
    const back = event('GO_BACK')
    beforeRemove(back)
    expect(back.preventDefault).toHaveBeenCalled()
    expect(exit).toHaveBeenCalled()
    const reset = event('RESET')
    beforeRemove(reset)
    expect(reset.preventDefault).not.toHaveBeenCalled()
    exit.mockRestore()
  })
})

describe('the screen', () => {
  const show = async (navigation = navigationAt()) => {
    render(
      <MessageContext.Provider value={{ showMessage }}>
        <LoginScreen {...({ navigation, route: { params: {} } } as any)} />
      </MessageContext.Provider>,
    )
    await flush()
    return navigation
  }

  it('names the organization and offers the holder’s wallet', async () => {
    mockActive = 'organization'
    await show()
    expect(screen.getByText('CertOrg')).toBeTruthy()
    expect(screen.getByText('ORG_TITLE')).toBeTruthy()
    expect(screen.queryByText('REGISTER_LINK')).toBeNull()
    fireEvent.press(screen.getByText('SWITCH_TO_HOLDER'))
    await flush()
    expect(organizations.openProfile).toHaveBeenCalledWith('holder')
    fireEvent.press(screen.getByText('SIGN_IN_AS_ORG'))
    await flush()
    expect(screen.getByText('CertOrg')).toBeTruthy()
    expect(LoginConfig.options).toEqual({ headerShown: false, gestureEnabled: false })
  })

  it('tells a revoked organization why it no longer signs in, and offers its removal', async () => {
    mockActive = 'organization'
    mockOrganization = { ...ORGANIZATION, revoked: { at: '2026-12-01', byTao: true } }
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    await show()
    expect(screen.getByTestId('revoked')).toBeTruthy()
    expect(screen.getByText('REVOKED_TEXT_TAO')).toBeTruthy()
    expect(screen.queryByTestId('startButton')).toBeNull()
    fireEvent.press(screen.getByText('REMOVE_PROFILE'))
    expect(alert).toHaveBeenCalled()
    alert.mockRestore()
  })
})
