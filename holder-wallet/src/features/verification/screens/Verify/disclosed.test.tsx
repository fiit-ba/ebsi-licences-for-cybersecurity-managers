// What the holder disclosed leaves the verifier's screen when the service erases it: as soon as
// the holder withdraws the presentation, or at its deadline - which also holds without the service.
import { act, fireEvent, render } from '@testing-library/react-native'
import VerifyScreen from '@features/verification/screens/Verify/VerifyScreen'
import { readOutcome, requestPresentation } from '@infrastructure/verifier/VerifierService'
import { VERIFY_DISCLOSED_POLL_MS, VERIFY_POLL_MS } from './screen.constants'

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}))
const mockI18n = { t: (key: string) => key, i18n: { language: 'sk' } }
jest.mock('react-i18next', () => ({ useTranslation: () => mockI18n }))
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => {}),
  deactivateKeepAwake: jest.fn(async () => {}),
}))
jest.mock('@infrastructure/verifier/VerifierService', () => ({
  isVerifierConfigured: () => true,
  requestPresentation: jest.fn(),
  readOutcome: jest.fn(),
}))

const read = readOutcome as jest.Mock
const shown = (overrides: object = {}) => ({
  status: 'done',
  outcome: 'VALID',
  verified: true,
  credential_types: ['CybersecurityManagerLicence'],
  checks: {},
  credentials: [{ state: 'VALID', checks: { signature_valid: true }, attributes: { licenceNumber: 'LIC-77' } }],
  attributes_until: new Date(Date.now() + 25_000).toISOString(),
  withdrawn_at: null,
  created_at: new Date().toISOString(),
  ...overrides,
})
const pass = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms))

const verified = async () => {
  ;(requestPresentation as jest.Mock).mockResolvedValue({
    state: 's',
    readToken: 'r',
    requestUri: 'openid4vp://?x',
    qr: 'data:image/png;base64,AA==',
    expiresAt: new Date(Date.now() + 300_000).toISOString(),
  })
  read.mockReset().mockResolvedValue(shown())
  const screen = render(<VerifyScreen navigation={{ setOptions: jest.fn(), navigate: jest.fn() } as any} />)
  fireEvent.press(screen.getByText('SERVICE_REQUEST'))
  await pass(0)
  await pass(VERIFY_POLL_MS)
  expect(screen.getByText('LIC-77')).toBeTruthy()
  return screen
}

describe('the disclosed data on the verifying phone', () => {
  it('go when the holder withdraws them, and the screen says so', async () => {
    const screen = await verified()
    await pass(VERIFY_DISCLOSED_POLL_MS)
    expect(screen.getByText('LIC-77')).toBeTruthy()
    read.mockResolvedValue(
      shown({
        credentials: [{ state: 'VALID', checks: { signature_valid: true }, attributes: null }],
        attributes_until: null,
        withdrawn_at: new Date().toISOString(),
      }),
    )
    await pass(VERIFY_DISCLOSED_POLL_MS)
    expect(screen.queryByText('LIC-77')).toBeNull()
    expect(screen.getByText('ATTRIBUTES_WITHDRAWN')).toBeTruthy()
    expect(screen.getByText('STATE_VALID')).toBeTruthy()
    // Nothing is left to ask about.
    const asked = read.mock.calls.length
    await pass(60_000)
    expect(read).toHaveBeenCalledTimes(asked)
  })

  it('go at their deadline when the service cannot be asked', async () => {
    const screen = await verified()
    read.mockRejectedValue(new Error('Network Error'))
    await pass(2 * VERIFY_DISCLOSED_POLL_MS)
    expect(screen.getByText('LIC-77')).toBeTruthy()
    await pass(VERIFY_DISCLOSED_POLL_MS)
    expect(screen.queryByText('LIC-77')).toBeNull()
    expect(screen.getByText('ATTRIBUTES_GONE')).toBeTruthy()
  })
})
