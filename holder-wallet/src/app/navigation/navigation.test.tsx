// The app's navigation: the screen it starts on, the links that arrive while it runs,
// and the tabs of the profile that is open, each wrapped in the lock and named in the
// header as it is focused. The navigators themselves are stand-ins that render what
// they are given.
import { Linking, Text } from 'react-native'
import { act, render, screen } from '@testing-library/react-native'
import LocalStorageService, { STORAGE_KEYS } from '@infrastructure/storage'
import { checkIfAppWasReinstalled } from '@infrastructure/persistence/keychain'
import {
  currentOrganization,
  hasOrganizationProfile,
  restoreOrganization,
} from '@infrastructure/organization/OrganizationService'
import { startBackups } from '@infrastructure/backup'
import Navigation from '.'
import BottomTabNavigator from './BottomTabNavigator/BottomTabNavigator'
import { wrapTabScreen } from './BottomTabNavigator/wrapTabScreen'

// The app's bundler takes styled-components' React Native build; Jest takes the web one,
// whose input the Restore screen's native `styled(...)` cannot extend.
jest.mock('styled-components', () => jest.requireActual('styled-components/native'))
// expo-linking reads the app's URL scheme from the Expo manifest, which tests do not have.
jest.mock('expo-linking', () => ({ createURL: (path: string) => `plrwallet://${path}` }))

const mockRef = { isReady: jest.fn(() => true), navigate: jest.fn() }
const mockTabListeners: Record<string, () => void> = {}
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  NavigationContainer: ({ children }: any) => children,
  useNavigationContainerRef: () => mockRef,
}))
jest.mock('@react-navigation/native-stack', () => {
  const { Text: MockText, View } = require('react-native')
  return {
    createNativeStackNavigator: () => ({
      Navigator: ({ initialRouteName, children }: any) => (
        <View>
          <MockText>{`start:${initialRouteName}`}</MockText>
          {children}
        </View>
      ),
      Screen: ({ name, options }: any) => (
        <View>
          <MockText>{`screen:${name}`}</MockText>
          {options?.headerRight?.()}
        </View>
      ),
    }),
  }
})
jest.mock('@react-navigation/material-top-tabs', () => {
  const { Text: MockText, View } = require('react-native')
  return {
    createMaterialTopTabNavigator: () => ({
      Navigator: ({ initialRouteName, children, screenListeners }: any) => (
        <View>
          <MockText>{`tab:${initialRouteName}`}</MockText>
          {[].concat(children).map((child: any) => {
            mockTabListeners[child.props.name] = screenListeners({ route: { name: child.props.name } }).focus
            return child
          })}
        </View>
      ),
      Screen: ({ name, options }: any) => <MockText>{`${name}:${String(options().title)}`}</MockText>,
    }),
  }
})
jest.mock('@app/navigation/BottomTabNavigator/components/TabNavigationHeaderDropdown', () => () => {
  const { Text: MockText } = require('react-native')
  return <MockText>header menu</MockText>
})
jest.mock('@infrastructure/persistence/keychain', () => ({
  ...jest.requireActual('@infrastructure/persistence/keychain'),
  checkIfAppWasReinstalled: jest.fn(async () => undefined),
}))
jest.mock('@infrastructure/organization/OrganizationService', () => ({
  ...jest.requireActual('@infrastructure/organization/OrganizationService'),
  restoreOrganization: jest.fn(async () => null),
  hasOrganizationProfile: jest.fn(() => false),
  currentOrganization: jest.fn(() => null),
}))
jest.mock('@infrastructure/backup', () => ({
  ...jest.requireActual('@infrastructure/backup'),
  startBackups: jest.fn(),
}))

const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => undefined)
}

describe('the app’s navigation', () => {
  let onUrl: (event: { url: string }) => void
  beforeEach(async () => {
    jest.clearAllMocks()
    await LocalStorageService.clearAll()
    jest.spyOn(Linking, 'addEventListener').mockImplementation((_type, listener: any) => {
      onUrl = listener
      return { remove: jest.fn() } as any
    })
  })
  afterEach(() => jest.restoreAllMocks())

  it('starts on the onboarding without a profile, after restoring what the keychain holds', async () => {
    render(<Navigation colorScheme="light" />)
    await flush()
    expect(startBackups).toHaveBeenCalled()
    expect(checkIfAppWasReinstalled).toHaveBeenCalled()
    expect(restoreOrganization).toHaveBeenCalled()
    expect(screen.getByText('start:OnBoarding')).toBeTruthy()
    expect(screen.getByText('screen:Root')).toBeTruthy()
    expect(screen.getByText('header menu')).toBeTruthy()
  })

  it('starts on the sign-in screen with a holder’s wallet or an organization’s profile', async () => {
    await LocalStorageService.storeBool(STORAGE_KEYS.IS_WALLET_CREATED, true)
    render(<Navigation colorScheme="dark" />)
    await flush()
    expect(screen.getByText('start:Login')).toBeTruthy()
    screen.unmount()

    await LocalStorageService.clearAll()
    jest.mocked(hasOrganizationProfile).mockReturnValue(true)
    render(<Navigation colorScheme="light" />)
    await flush()
    expect(screen.getByText('start:Login')).toBeTruthy()
    jest.mocked(hasOrganizationProfile).mockReturnValue(false)
  })

  it('takes a link that arrives while it runs to the sign-in screen', async () => {
    render(<Navigation colorScheme="light" />)
    await flush()
    onUrl({ url: 'openid-credential-offer://?x' })
    expect(mockRef.navigate).toHaveBeenCalledWith('Login', {
      callback: { id: 'SameDeviceCredentialCallback', params: ['openid-credential-offer://?x'] },
    })
    mockRef.navigate.mockClear()
    mockRef.isReady.mockReturnValueOnce(false)
    onUrl({ url: 'openid-credential-offer://?y' })
    onUrl({ url: '' })
    expect(mockRef.navigate).not.toHaveBeenCalled()
  })
})

describe('the tabs', () => {
  const navigation = { setOptions: jest.fn() }

  beforeEach(() => jest.clearAllMocks())

  it('are the holder’s, titled by the tab in focus', () => {
    render(<BottomTabNavigator navigation={navigation as any} route={{ key: 'Root', name: 'Root' } as any} />)
    expect(screen.getByText(/^tab:/)).toBeTruthy()
    const [{ headerTitle }] = navigation.setOptions.mock.calls[0]
    expect(typeof headerTitle).toBe('string')
    const [first, second] = Object.keys(mockTabListeners)
    mockTabListeners[second]()
    expect(navigation.setOptions).toHaveBeenLastCalledWith({ headerTitle: expect.any(String) })
    expect(first).not.toBe(second)
  })

  it('are the organization’s when its profile is open', () => {
    jest
      .mocked(currentOrganization)
      .mockReturnValue({ username: 'certorg', organization: 'CertOrg', accreditedUntil: null })
    render(<BottomTabNavigator navigation={navigation as any} route={{ key: 'Root', name: 'Root' } as any} />)
    expect(screen.getByText('tab:IssueTab')).toBeTruthy()
    jest.mocked(currentOrganization).mockReturnValue(null)
  })

  it('wrap each screen once', () => {
    const Tab = () => <Text>tab</Text>
    expect(wrapTabScreen(Tab)).toBe(wrapTabScreen(Tab))
  })
})
