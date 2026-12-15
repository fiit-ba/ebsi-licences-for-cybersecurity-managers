// Verifying a licence without the server: the holder's invitation, the licence type
// asked for, the exchange with the holder's phone, the check of what came back, and
// each way the exchange can end.
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { schemaLicenceTypes } from '@domain/credentials/schemaCatalog'
import { ebsi, licences } from '@infrastructure/config/Ebsi'
import { askForPresentation } from '@infrastructure/exchange/client'
import { verifyPresentation } from '@infrastructure/exchange/verify'
import { recordVerification } from '@infrastructure/verifier/VerifierService'
import LocalStorageService, { STORAGE_KEYS } from '@infrastructure/storage'
import VerifyOfflineScreen from './VerifyOfflineScreen'
import VerifyOfflineConfig from './config'

jest.mock('@domain/credentials/schemaCatalog', () => ({
  ...jest.requireActual('@domain/credentials/schemaCatalog'),
  schemaLicenceTypes: jest.fn(() => []),
}))
jest.mock('@infrastructure/config/Ebsi', () => ({
  ...jest.requireActual('@infrastructure/config/Ebsi'),
  ebsi: { isConfigured: jest.fn(() => true) },
  licences: { factory: jest.fn(() => '0xfactory'), registry: jest.fn(() => '') },
}))
jest.mock('@infrastructure/exchange/client', () => ({
  ...jest.requireActual('@infrastructure/exchange/client'),
  askForPresentation: jest.fn(),
}))
jest.mock('@infrastructure/exchange/verify', () => ({ verifyPresentation: jest.fn() }))
jest.mock('@infrastructure/verifier/VerifierService', () => ({ recordVerification: jest.fn(async () => undefined) }))

const { ExchangeDeclined, ExchangeExpired } = jest.requireActual('@infrastructure/exchange/client')
const ID = 'A'.repeat(43)
const INVITATION = JSON.stringify({
  type: 'PlrPresentationExchange',
  v: 1,
  url: `http://192.168.1.50:4000/exchanges/${ID}`,
  token: 'T'.repeat(43),
  key: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
})
const navigation = { setOptions: jest.fn(), replace: jest.fn() }
const result = (missingFields: string[] = []) => ({
  status: 'done',
  outcome: 'VALID',
  verified: true,
  credential_types: ['CybersecurityManagerLicence'],
  checks: {},
  credentials: [{ state: 'VALID', checks: { signature_valid: true }, attributes: { licenceNumber: 'LIC-77' } }],
  withdrawn_at: null,
  created_at: new Date().toISOString(),
  missingFields,
})
const option = (type: string, retired = false) => ({
  type,
  retired,
  request: { mandatory: ['holderName'], optional: [] },
})

const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => undefined)
}
const open = async (invitation: string = INVITATION) => {
  render(<VerifyOfflineScreen {...({ navigation, route: { params: { invitation } } } as any)} />)
  await flush()
}

beforeEach(async () => {
  jest.clearAllMocks()
  await LocalStorageService.clearAll()
  jest.mocked(schemaLicenceTypes).mockReturnValue([])
  jest.mocked(ebsi.isConfigured).mockReturnValue(true)
  jest.mocked(licences.factory).mockReturnValue('0xfactory')
  jest.mocked(askForPresentation).mockResolvedValue({ presentation: 'vp', nonce: 'n' } as any)
  jest.mocked(verifyPresentation).mockResolvedValue(result() as any)
})

describe('verifying offline', () => {
  it('asks for the cybersecurity manager’s licence and shows the answer', async () => {
    await open()
    expect(navigation.setOptions).toHaveBeenCalledWith({ headerTitle: 'OFFLINE_TITLE' })
    const [invitation, types, , options] = jest.mocked(askForPresentation).mock.calls[0]
    expect(invitation.url).toMatch(new RegExp(`/exchanges/${ID}$`))
    expect(types).toEqual(['CybersecurityManagerLicence'])
    expect(options!.isCancelled!()).toBe(false)
    expect(verifyPresentation).toHaveBeenCalledWith('vp', { presentation: 'vp', nonce: 'n' })
    expect(screen.getByText('LIC-77')).toBeTruthy()
    expect(screen.queryByText('OFFLINE_MISSING_FIELDS')).toBeNull()
    expect(recordVerification).not.toHaveBeenCalled()
    fireEvent.press(screen.getByText('OFFLINE_SCAN_AGAIN'))
    expect(navigation.replace).toHaveBeenCalledWith('QrReader', {})
    expect(VerifyOfflineConfig.name).toBe('VerifyOffline')
  })

  it('records the verification in a wallet’s history, and names the missing fields', async () => {
    await LocalStorageService.storeBool(STORAGE_KEYS.IS_WALLET_CREATED, true)
    jest.mocked(verifyPresentation).mockResolvedValueOnce(result(['holderName']) as any)
    await open()
    expect(recordVerification).toHaveBeenCalledWith(expect.stringMatching(/^exchange:\d+$/), expect.anything())
    expect(screen.getByText('OFFLINE_MISSING_FIELDS')).toBeTruthy()
  })

  it('asks for the only type the registry knows', async () => {
    jest.mocked(schemaLicenceTypes).mockReturnValue([option('AuditorLicence')])
    await open()
    expect(jest.mocked(askForPresentation).mock.calls[0][1]).toEqual(['AuditorLicence'])
  })

  it('lets the verifier choose among several types', async () => {
    jest.mocked(schemaLicenceTypes).mockReturnValue([option('AuditorLicence'), option('OldLicence', true)])
    await open()
    expect(screen.getByText('OFFLINE_CHOOSE')).toBeTruthy()
    expect(screen.getByText('OFFLINE_RETIRED')).toBeTruthy()
    expect(askForPresentation).not.toHaveBeenCalled()
    fireEvent.press(screen.getAllByRole('button')[1])
    await flush()
    expect(jest.mocked(askForPresentation).mock.calls[0][1]).toEqual(['OldLicence'])
  })

  it('shows that it waits for the holder, then checks', async () => {
    let answer!: (value: unknown) => void
    jest.mocked(askForPresentation).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)) as any)
    jest.mocked(verifyPresentation).mockReturnValueOnce(new Promise(() => undefined) as any)
    await open()
    expect(screen.getByText('OFFLINE_WAITING')).toBeTruthy()
    await act(async () => answer({ presentation: 'vp' }))
    expect(screen.getByText('OFFLINE_CHECKING')).toBeTruthy()
  })

  it('stops when the screen is left', async () => {
    let answer!: (value: unknown) => void
    jest.mocked(askForPresentation).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)) as any)
    await open()
    screen.unmount()
    await act(async () => answer({ presentation: 'vp' }))
    expect(verifyPresentation).not.toHaveBeenCalled()
  })
})

describe('when it cannot verify', () => {
  it('refuses a code that is no invitation', async () => {
    await open('not json')
    expect(screen.getByText('OFFLINE_INVALID_QR')).toBeTruthy()
  })

  it('needs EBSI and a licence registry', async () => {
    jest.mocked(licences.factory).mockReturnValue('')
    await open()
    expect(screen.getByText('OFFLINE_NOT_CONFIGURED')).toBeTruthy()
    screen.unmount()
    jest.mocked(ebsi.isConfigured).mockReturnValue(false)
    await open()
    expect(screen.getByText('OFFLINE_NOT_CONFIGURED')).toBeTruthy()
  })

  it.each([
    [new ExchangeDeclined('no'), 'OFFLINE_DECLINED'],
    [new ExchangeExpired('late'), 'OFFLINE_EXPIRED'],
    [new Error('socket'), 'OFFLINE_FAILED'],
  ])('says how the exchange ended %#', async (error, message) => {
    jest.mocked(askForPresentation).mockRejectedValueOnce(error)
    await open()
    expect(screen.getByText(message)).toBeTruthy()
  })
})
