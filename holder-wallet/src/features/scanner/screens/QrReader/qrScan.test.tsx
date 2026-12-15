// What the scanner does with a code: a holder's exchange invitation opens offline
// verifying, an OpenID link or offer JSON goes to issuing, a DID-matching code
// associates the DID, and anything else is refused. And the camera permission first.
import { ReactNode } from 'react'
import { Camera } from 'expo-camera'
import { act, renderHook } from '@testing-library/react-native'
import { MessageContext } from '@app/context/UserMessage.context'
import { WalletLock } from '@infrastructure/security/WalletLock'
import useQrReaderScreen from './useQrReaderScreen'

const mockOffer = jest.fn(async (_data: string): Promise<unknown> => true)
const mockMatch = jest.fn(async (_data: string): Promise<void> => undefined)
jest.mock('@app/openid/useOpenId', () => ({ useOpenId: () => ({ handleCredentialOffer: mockOffer }) }))
jest.mock('@infrastructure/identity/lacchain/didMatch', () => ({
  useMatchingID: () => ({ handleMatchingID: mockMatch }),
}))
jest.mock('@app/localization/i18n/describeError', () => ({ toUserMessage: (error: Error) => `(${error.message})` }))
jest.mock('expo-camera', () => ({
  Camera: {
    getCameraPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
    requestCameraPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  },
}))

const INVITATION = JSON.stringify({
  type: 'PlrPresentationExchange',
  v: 1,
  url: `http://192.168.1.50:4000/exchanges/${'A'.repeat(43)}`,
  token: 'T'.repeat(43),
  key: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
})
const showMessage = jest.fn()
const navigation = { replace: jest.fn(), dispatch: jest.fn(), goBack: jest.fn() }

const flush = async () => {
  for (let i = 0; i < 4; i++) await act(async () => undefined)
}
const scanner = async (params: object = {}) => {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MessageContext.Provider value={{ showMessage }}>{children}</MessageContext.Provider>
  )
  const hook = renderHook(() => useQrReaderScreen({ navigation, route: { params } } as any), { wrapper })
  await flush()
  return hook.result
}
const scan = async (result: { current: ReturnType<typeof useQrReaderScreen> }, data: string) => {
  await act(async () => result.current.handleBarCodeScanned({ data } as any))
}

beforeEach(() => jest.clearAllMocks())

describe('the camera permission', () => {
  it('is used when granted', async () => {
    const result = await scanner({ issuer: 'CertOrg' })
    expect(result.current.isLoading).toBe(false)
    expect(result.current.hasPermission).toBe(true)
    expect(Camera.requestCameraPermissionsAsync).not.toHaveBeenCalled()
  })

  it('is asked for when not yet decided, and may be refused', async () => {
    jest.mocked(Camera.getCameraPermissionsAsync).mockResolvedValueOnce({ status: 'undetermined' } as any)
    jest.mocked(Camera.requestCameraPermissionsAsync).mockResolvedValueOnce({ status: 'denied' } as any)
    const result = await scanner()
    expect(Camera.requestCameraPermissionsAsync).toHaveBeenCalled()
    expect(result.current.hasPermission).toBe(false)
  })
})

describe('a scanned code', () => {
  it('opens offline verifying for a holder’s invitation, and reads nothing more', async () => {
    const result = await scanner()
    await scan(result, INVITATION)
    expect(navigation.replace).toHaveBeenCalledWith('VerifyOffline', { invitation: INVITATION })
    await scan(result, INVITATION)
    expect(navigation.replace).toHaveBeenCalledTimes(1)
  })

  it('issues from an OpenID link, and scans again when it was not taken', async () => {
    mockOffer.mockResolvedValueOnce(false)
    const result = await scanner()
    await scan(result, 'openid-credential-offer://?x')
    expect(mockOffer).toHaveBeenCalledWith('openid-credential-offer://?x')
    await scan(result, 'openid-credential-offer://?y')
    expect(mockOffer).toHaveBeenCalledTimes(2)
  })

  it('issues from an offer given as JSON', async () => {
    mockOffer.mockResolvedValueOnce(false)
    const result = await scanner()
    await scan(result, '{ "credential_issuer": "https://issuer.example" }')
    expect(mockOffer).toHaveBeenCalledWith('{"credential_issuer":"https://issuer.example"}')
    expect(result.current.isReading).toBe(false)
  })

  it('refuses a code it does not know, and scans again', async () => {
    const result = await scanner()
    await scan(result, 'hello')
    expect(showMessage).toHaveBeenCalledWith({ content: 'ERROR', type: 'error' })
    await scan(result, 'hello again')
    expect(showMessage).toHaveBeenCalledTimes(2)
  })

  it('associates the DID with a matching code, then opens the tabs', async () => {
    const result = await scanner()
    await scan(result, 'matching-id://?token=t')
    expect(mockMatch).toHaveBeenCalledWith('matching-id://?token=t')
    expect(showMessage).toHaveBeenCalledWith({ content: 'SUCCESS_ASOCIATE_IDENTIFIER', type: 'success' })
    expect(navigation.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'RESET' }))
  })

  it('stays at the sign-in screen when the wallet locked meanwhile', async () => {
    mockMatch.mockImplementationOnce(async () => WalletLock.lock())
    const result = await scanner()
    await scan(result, 'matching-id://?token=t')
    expect(navigation.dispatch).not.toHaveBeenCalled()
  })

  it('says why handling the code failed, and scans again', async () => {
    mockOffer.mockRejectedValueOnce(new Error('offer expired'))
    const result = await scanner()
    await scan(result, 'openid-credential-offer://?x')
    expect(showMessage).toHaveBeenCalledWith({ content: '(offer expired)', type: 'error' })
    await scan(result, 'openid-credential-offer://?x')
    expect(mockOffer).toHaveBeenCalledTimes(2)
  })
})
