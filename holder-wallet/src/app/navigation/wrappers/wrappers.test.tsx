// The wrappers around the app's screens: the lock that closes whichever profile is
// open when the app goes to the background or the organization is revoked, and the
// launch link that opens a credential offer after sign-in.
import { AppState, Linking, Text } from 'react-native'
import { act, render } from '@testing-library/react-native'
import { SessionPin } from '@infrastructure/security/SessionPin'
import { WalletLock } from '@infrastructure/security/WalletLock'
import * as Organizations from '@infrastructure/organization/OrganizationService'
import {
  deleteCallbackFunction,
  executeCallbackFunction,
  getCallbackFunction,
  storeCallbackFunction,
} from '@shared/utils/storeCallback'
import { claimUrl } from '@shared/hooks/useDeepLinking'
import LockAppWrapper from './LockAppWrapper'
import { DeepLinkingWrapper } from './DeepLinkingWrapper'

let mockRevoked: (() => void) | undefined
jest.mock('@infrastructure/organization/OrganizationService', () => ({
  OrgSession: { clear: jest.fn() },
  activeProfile: jest.fn(() => 'organization'),
  anyProfileExists: jest.fn(async () => true),
  checkStanding: jest.fn(async () => undefined),
  onRevoked: jest.fn((listener: () => void) => {
    mockRevoked = listener
    return jest.fn()
  }),
}))
const mockHandleOffer = jest.fn(async () => undefined)
jest.mock('@app/openid/useOpenId', () => ({ useOpenId: () => ({ handleCredentialOffer: mockHandleOffer }) }))

const organizations = Organizations as jest.Mocked<typeof Organizations>
const Screen = () => <Text>screen</Text>
const flush = async () => {
  for (let i = 0; i < 4; i++) await act(async () => undefined)
}

describe('the lock', () => {
  let change: (state: string) => Promise<void>
  const navigation = { navigate: jest.fn() }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener: any) => {
      change = listener
      return { remove: jest.fn() } as any
    })
    Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' })
  })
  afterEach(() => jest.restoreAllMocks())

  it('locks the open profile when the app goes to the background', async () => {
    const Locked = LockAppWrapper(Screen)
    render(<Locked navigation={navigation} />)
    SessionPin.set('1234')
    const before = WalletLock.current()
    await act(async () => change('background'))
    expect(SessionPin.get()).toBe('')
    expect(WalletLock.stillUnlocked(before)).toBe(false)
    expect(organizations.OrgSession.clear).toHaveBeenCalled()
    expect(navigation.navigate).toHaveBeenCalledWith('Login', { locked: true }, { merge: true })

    // Back in the foreground, then away again: it locks again.
    await act(async () => change('active'))
    organizations.anyProfileExists.mockResolvedValueOnce(false)
    await act(async () => change('background'))
    expect(navigation.navigate).toHaveBeenLastCalledWith('OnBoarding', { locked: true }, { merge: true })
  })

  it('locks only on the trip to the background, also by way of inactive as on iOS', async () => {
    const Locked = LockAppWrapper(Screen)
    render(<Locked navigation={navigation} />)
    await act(async () => change('inactive'))
    expect(navigation.navigate).not.toHaveBeenCalled()
    await act(async () => change('background'))
    expect(navigation.navigate).toHaveBeenCalledWith('Login', { locked: true }, { merge: true })
  })

  it('locks a revoked organization at once', () => {
    const Locked = LockAppWrapper(Screen)
    render(<Locked navigation={navigation} />)
    SessionPin.set('1234')
    act(() => mockRevoked!())
    expect(SessionPin.get()).toBe('')
    expect(navigation.navigate).toHaveBeenCalledWith('Login', { locked: true }, { merge: true })
  })

  it('asks every minute whether a signed-in organization still stands', async () => {
    const Locked = LockAppWrapper(Screen)
    const { unmount } = render(<Locked navigation={navigation} />)
    await act(async () => jest.advanceTimersByTimeAsync(60_000))
    expect(organizations.checkStanding).toHaveBeenCalledTimes(1)
    organizations.activeProfile.mockReturnValue('holder')
    organizations.checkStanding.mockRejectedValueOnce(new Error('offline'))
    await act(async () => jest.advanceTimersByTimeAsync(60_000))
    expect(organizations.checkStanding).toHaveBeenCalledTimes(1)
    unmount()
  })
})

describe('the launch link', () => {
  beforeEach(() => jest.clearAllMocks())

  it('is put on the sign-in screen once, and opens the offer after sign-in', async () => {
    jest.spyOn(Linking, 'getInitialURL').mockResolvedValue('openid-credential-offer://?credential_offer_uri=launch')
    const navigation = { setParams: jest.fn() }
    const Linked = DeepLinkingWrapper(Screen)
    const { unmount } = render(<Linked navigation={navigation} route={{ name: 'Login' }} />)
    await flush()
    const callback = {
      id: 'SameDeviceCredentialCallback',
      params: ['openid-credential-offer://?credential_offer_uri=launch'],
    }
    expect(navigation.setParams).toHaveBeenCalledWith({ callback })
    await executeCallbackFunction(callback.id, callback.params)
    expect(mockHandleOffer).toHaveBeenCalledWith(callback.params[0])
    unmount()

    // The same launch link is not handled at the next sign-in.
    render(<Linked navigation={navigation} route={{ name: 'Login' }} />)
    await flush()
    expect(navigation.setParams).toHaveBeenCalledTimes(1)
  })

  it('is left alone on other screens, and nothing is claimed twice', async () => {
    const getInitialURL = jest.spyOn(Linking, 'getInitialURL')
    const Linked = DeepLinkingWrapper(Screen)
    render(<Linked navigation={{ setParams: jest.fn() }} route={{ name: 'Register' }} />)
    await flush()
    expect(getInitialURL).not.toHaveBeenCalled()
    expect(claimUrl(null)).toBe(false)
    expect(claimUrl('openid://once')).toBe(true)
    expect(claimUrl('openid://once')).toBe(false)
  })
})

describe('the stored callbacks', () => {
  it('are kept by id until deleted', () => {
    const callback = jest.fn((value: number) => value * 2)
    storeCallbackFunction('double', callback)
    expect(getCallbackFunction('double')).toBeDefined()
    expect(executeCallbackFunction('double', [4])).toBe(8)
    deleteCallbackFunction('double')
    expect(executeCallbackFunction('double')).toBeUndefined()
  })
})
