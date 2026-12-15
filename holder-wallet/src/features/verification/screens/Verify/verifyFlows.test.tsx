// Verifying through the verification service: the request QR code, waiting for the
// holder, each way the request can end, recording the result in the wallet's
// history, and what is offered when the service cannot be reached.
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { schemaLicenceTypes } from '@domain/credentials/schemaCatalog'
import {
  isVerifierConfigured,
  readOutcome,
  recordVerification,
  requestPresentation,
} from '@infrastructure/verifier/VerifierService'
import VerifyScreen from './VerifyScreen'
import VerifyConfig from './config'
import VerifyTabConfig from './tabConfig'
import { VERIFY_DISCLOSED_POLL_MS, VERIFY_POLL_MS, VERIFY_TOLERATED_FAILURES } from './screen.constants'

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}))
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}))
jest.mock('@infrastructure/verifier/VerifierService', () => ({
  isVerifierConfigured: jest.fn(() => true),
  requestPresentation: jest.fn(),
  readOutcome: jest.fn(),
  recordVerification: jest.fn(async () => undefined),
}))
jest.mock('@domain/credentials/schemaCatalog', () => ({
  ...jest.requireActual('@domain/credentials/schemaCatalog'),
  schemaLicenceTypes: jest.fn(() => []),
}))
jest.mock('@app/localization/i18n/describeError', () => ({ describeError: (error: Error) => error.message }))

const read = readOutcome as jest.Mock
const request = (minutes = 5) => ({
  state: `state-${Math.random()}`,
  readToken: 'r',
  requestUri: 'openid4vp://?x',
  qr: 'data:image/png;base64,AA==',
  expiresAt: new Date(Date.now() + minutes * 60_000).toISOString(),
})
const done = (overrides: object = {}) => ({
  status: 'done',
  outcome: 'VALID',
  verified: true,
  credential_types: ['CybersecurityManagerLicence'],
  checks: {},
  credentials: [{ state: 'VALID', checks: { signature_valid: true }, attributes: { licenceNumber: 'LIC-77' } }],
  attributes_until: null,
  withdrawn_at: null,
  created_at: new Date().toISOString(),
  ...overrides,
})
const pass = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms))
const navigation = { setOptions: jest.fn(), navigate: jest.fn() }
const open = (inTab = false) => render(<VerifyScreen navigation={navigation as any} {...({ inTab } as any)} />)
const requestQr = async () => {
  fireEvent.press(screen.getByText('SERVICE_REQUEST'))
  await pass(0)
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(isVerifierConfigured).mockReturnValue(true)
  jest.mocked(schemaLicenceTypes).mockReturnValue([])
  jest.mocked(requestPresentation).mockImplementation(async () => request())
  read.mockReset().mockResolvedValue({ status: 'pending' })
})

describe('the screen', () => {
  it('has its own header outside the tabs, and none in them', () => {
    open()
    const options = navigation.setOptions.mock.calls[0][0]
    expect(options.headerTitle).toBe('TITLE')
    expect(options.headerRight()).toBeTruthy()
    screen.unmount()
    navigation.setOptions.mockClear()
    open(true)
    expect(navigation.setOptions).not.toHaveBeenCalled()
  })

  it('is a screen and a tab, named in the active language', () => {
    expect((VerifyConfig.options as { headerTitle: string }).headerTitle).toBe('TITLE')
    const tab = VerifyTabConfig.options as any
    expect(tab.title).toBe('TITLE')
    expect(tab.tabBarLabel).toBe('TAB')
    render(tab.tabBarIcon({ focused: true }))
    const Tab = VerifyTabConfig.component as any
    render(<Tab navigation={navigation} route={{}} />)
    expect(screen.getByText('SERVICE_REQUEST')).toBeTruthy()
  })

  it('opens the scanner for the holder’s QR code', () => {
    open()
    fireEvent.press(screen.getByText('OFFLINE_SCAN'))
    expect(navigation.navigate).toHaveBeenCalledWith('QrReader', {})
  })
})

describe('a request through the service', () => {
  it('shows the QR code until the holder answers, then records the result in the tab', async () => {
    open(true)
    await requestQr()
    expect(screen.getByText('WAITING')).toBeTruthy()
    expect(screen.getByText('REQUEST_UNTIL')).toBeTruthy()
    read.mockResolvedValueOnce({ status: 'pending' }).mockResolvedValueOnce(done())
    await pass(VERIFY_POLL_MS)
    expect(screen.getByText('WAITING')).toBeTruthy()
    await pass(VERIFY_POLL_MS)
    expect(screen.getByText('LIC-77')).toBeTruthy()
    expect(recordVerification).toHaveBeenCalled()
    expect(screen.getByText('RECORDED')).toBeTruthy()
  })

  it('says when the result could not be recorded, and that a guest’s is not', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    jest.mocked(recordVerification).mockRejectedValueOnce(new Error('locked'))
    read.mockResolvedValue(done())
    open(true)
    await requestQr()
    await pass(VERIFY_POLL_MS)
    expect(screen.getByText('NOT_RECORDED')).toBeTruthy()
    warn.mockRestore()
    screen.unmount()

    open()
    await requestQr()
    await pass(VERIFY_POLL_MS)
    expect(screen.getByText('NOT_RECORDED_GUEST')).toBeTruthy()
  })

  it('says the request expired or was declined, and offers a new one', async () => {
    read.mockResolvedValueOnce({ status: 'expired' })
    open()
    await requestQr()
    await pass(VERIFY_POLL_MS)
    expect(screen.getByText('EXPIRED')).toBeTruthy()
    read.mockResolvedValueOnce({ status: 'declined' })
    fireEvent.press(screen.getByText('NEW_REQUEST'))
    await pass(0)
    await pass(VERIFY_POLL_MS)
    expect(screen.getByText('DECLINED')).toBeTruthy()
  })

  it('reads the result again after a failure, and gives up after several', async () => {
    read.mockRejectedValue(new Error('Network Error'))
    open()
    await requestQr()
    for (let i = 1; i < VERIFY_TOLERATED_FAILURES; i++) {
      await pass(VERIFY_POLL_MS)
      expect(screen.getByText('WAITING')).toBeTruthy()
    }
    await pass(VERIFY_POLL_MS)
    expect(screen.getByText('ERROR_RESULT. Network Error')).toBeTruthy()

    // The request still stands: retrying watches it again rather than asking anew.
    read.mockReset().mockResolvedValue(done())
    fireEvent.press(screen.getByText('RETRY'))
    await pass(VERIFY_POLL_MS)
    expect(requestPresentation).toHaveBeenCalledTimes(1)
    expect(screen.getByText('LIC-77')).toBeTruthy()
  })

  it('asks anew when the failed request has expired', async () => {
    jest.mocked(requestPresentation).mockImplementationOnce(async () => request(-1))
    read.mockRejectedValue(new Error('Network Error'))
    open()
    await requestQr()
    await pass(VERIFY_POLL_MS * VERIFY_TOLERATED_FAILURES)
    fireEvent.press(screen.getByText('RETRY'))
    await pass(0)
    expect(requestPresentation).toHaveBeenCalledTimes(2)
  })

  it('ignores an answer to a request it no longer waits for', async () => {
    let answer!: (value: unknown) => void
    read.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    open()
    await requestQr()
    await pass(VERIFY_POLL_MS)
    fireEvent.press(screen.getByText('NEW_REQUEST'))
    await pass(0)
    await act(async () => answer(done()))
    expect(screen.queryByText('LIC-77')).toBeNull()
    expect(screen.getByText('WAITING')).toBeTruthy()
  })

  it('ignores a failure of a request it no longer waits for', async () => {
    let fail!: (error: unknown) => void
    read.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)))
    open()
    await requestQr()
    await pass(VERIFY_POLL_MS)
    fireEvent.press(screen.getByText('NEW_REQUEST'))
    await pass(0)
    await act(async () => fail(new Error('late')))
    expect(screen.getByText('WAITING')).toBeTruthy()
  })
})

describe('when the service cannot help', () => {
  it('says the service is not set up, and tries again', async () => {
    jest.mocked(isVerifierConfigured).mockReturnValue(false)
    open()
    await requestQr()
    expect(screen.getByText('NOT_CONFIGURED')).toBeTruthy()
    jest.mocked(isVerifierConfigured).mockReturnValue(true)
    fireEvent.press(screen.getByText('RETRY_SERVICE'))
    await pass(0)
    expect(screen.getByText('WAITING')).toBeTruthy()
  })

  it('says the service cannot be reached, or that the request failed', async () => {
    jest.mocked(requestPresentation).mockRejectedValueOnce(new Error('Network request failed'))
    open()
    await requestQr()
    expect(screen.getByText('SERVICE_UNREACHABLE')).toBeTruthy()

    jest.mocked(requestPresentation).mockRejectedValueOnce(new Error('bad request'))
    fireEvent.press(screen.getByText('RETRY_SERVICE'))
    await pass(0)
    expect(screen.getByText('ERROR_REQUEST. bad request')).toBeTruthy()
    fireEvent.press(screen.getByText('RETRY'))
    await pass(0)
    expect(screen.getByText('WAITING')).toBeTruthy()
  })

  it('asks which type to request, or says the service is not set up', async () => {
    const option = (type: string) => ({ type, retired: false, request: { mandatory: [], optional: [] } })
    jest.mocked(schemaLicenceTypes).mockReturnValue([option('AuditorLicence'), option('OtherLicence')])
    jest.mocked(isVerifierConfigured).mockReturnValue(false)
    open()
    await requestQr()
    expect(screen.getByText('NOT_CONFIGURED')).toBeTruthy()
    jest.mocked(isVerifierConfigured).mockReturnValue(true)
    fireEvent.press(screen.getByText('RETRY_SERVICE'))
    await pass(0)
    expect(screen.getByText('OFFLINE_CHOOSE')).toBeTruthy()
  })
})

describe('the disclosed data', () => {
  it('follow what the service says, and stay while it cannot be asked before their deadline', async () => {
    const until = new Date(Date.now() + 60_000).toISOString()
    read.mockResolvedValueOnce(done({ attributes_until: until }))
    open()
    await requestQr()
    await pass(VERIFY_POLL_MS)
    expect(screen.getByText('LIC-77')).toBeTruthy()

    read.mockResolvedValueOnce(done({ attributes_until: until, outcome: 'VALID' }))
    await pass(VERIFY_DISCLOSED_POLL_MS)
    read.mockRejectedValueOnce(new Error('offline'))
    await pass(VERIFY_DISCLOSED_POLL_MS)
    expect(screen.getByText('LIC-77')).toBeTruthy()
  })

  it('are not read again once the screen is gone', async () => {
    let answer!: (value: unknown) => void
    read.mockResolvedValueOnce(done({ attributes_until: new Date(Date.now() + 60_000).toISOString() }))
    open()
    await requestQr()
    await pass(VERIFY_POLL_MS)
    read.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    await pass(VERIFY_DISCLOSED_POLL_MS)
    screen.unmount()
    await act(async () => answer(done()))
    expect(read).toHaveBeenCalledTimes(2)
  })
})
