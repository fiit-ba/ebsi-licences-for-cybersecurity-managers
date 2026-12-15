// Presenting a licence from the holder's own phone: the QR code that opens the
// exchange, the verifier's request, choosing what to disclose, the PIN, and how
// the exchange can end. The exchange's server is replaced; the licences are real SD-JWTs.
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import { openExchange } from '@infrastructure/exchange/server'
import { checkPin, getCredentialsList, savePresentation } from '@infrastructure/persistence/keychain'
import { bindingOfCredentials } from '@infrastructure/identity/binding/binding.service'
import { signPresentation } from '@infrastructure/exchange/presentation'
import { envelopePresentation } from '@infrastructure/exchange/protocol'
import { optionalAttributes } from '@domain/credentials/sdJwt'
import { licenceToken, storedLicence } from '@shared/testing/licences'
import PresentScreen from './PresentScreen'
import { vcOf } from './usePresentScreen'

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}))
jest.mock('@infrastructure/exchange/server', () => ({
  ...jest.requireActual('@infrastructure/exchange/server'),
  openExchange: jest.fn(),
}))
jest.mock('@infrastructure/persistence/keychain', () => ({
  checkPin: jest.fn(),
  getCredentialsList: jest.fn(),
  savePresentation: jest.fn(async () => undefined),
}))
jest.mock('@infrastructure/identity/binding/binding.service', () => ({
  bindingOfCredentials: jest.fn(async () => ({ did: 'did:key:zBound', privateKey: '0x' + '11'.repeat(32) })),
}))
jest.mock('@infrastructure/exchange/presentation', () => ({ signPresentation: jest.fn() }))

const { NoWifiAddress } = jest.requireActual('@infrastructure/exchange/server')
const listOf = getCredentialsList as jest.Mock
const pinOk = checkPin as jest.Mock
const sign = signPresentation as jest.Mock

const TYPES = ['VerifiableCredential', 'VerifiableAttestation', 'CybersecurityManagerLicence']
const first = licenceToken({
  subject: { licenceNumber: 'SK-1', holderName: 'Ján Novák' },
  optional: { trainingName: 'Kurz', teachingHours: 40, funding: 'EU' },
})
const second = licenceToken({
  subject: { licenceNumber: 'SK-2', holderName: 'Ján Novák' },
  optional: { trainingName: 'Iný kurz', teachingHours: 20, funding: 'self' },
})

let listeners: { onRequest: (query: any) => Promise<void>; onFinished: (state: string) => void }
const exchange = {
  exchange: {
    invitation: { id: 'exchange-1', urls: ['http://192.168.1.50:4000'] },
    decline: jest.fn(),
    answer: jest.fn(),
  },
  close: jest.fn(),
}
const navigation = { setOptions: jest.fn(), goBack: jest.fn() }

const query = (overrides: Record<string, unknown> = {}) => ({
  types: TYPES,
  mandatory: ['holderName', 'trainingName'],
  optional: ['teachingHours'],
  reason: 'Kontrola',
  verifierName: 'Banka',
  challenge: 'challenge-0123456789',
  domain: 'verifier.example',
  ...overrides,
})

const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => undefined)
}

const open = async () => {
  render(<PresentScreen navigation={navigation as any} route={{} as any} />)
  await flush()
}

const request = async (overrides: Record<string, unknown> = {}) => {
  await act(async () => listeners.onRequest(query(overrides)))
  await flush()
}

beforeEach(() => {
  jest.clearAllMocks()
  ;(openExchange as jest.Mock).mockImplementation(async (given) => {
    listeners = given
    return exchange
  })
  listOf.mockResolvedValue([
    storedLicence(first),
    storedLicence(second, { id: 'licence-2' }),
    storedLicence(first, { id: 'suspended', status: 'Suspended' as any }),
    storedLicence(first, { id: 'expired', expirationDate: '2020-01-01T00:00:00Z' }),
    storedLicence(licenceToken({ vc: { type: ['VerifiableCredential', 'Other'] } }), { id: 'other-type' }),
    storedLicence({ header: {}, payload: {} } as any, { id: 'not-a-jwt' }),
    storedLicence('eyJbroken', { id: 'broken' }),
  ])
  pinOk.mockResolvedValue(true)
  sign.mockResolvedValue(envelopePresentation('header.vp.signature'))
})

describe('presenting from the holder’s phone', () => {
  it('names the screen and shows the QR code that opens the exchange', async () => {
    await open()
    expect(navigation.setOptions).toHaveBeenCalledWith({ headerTitle: 'TITLE' })
    expect(screen.getByLabelText('QR_LABEL')).toBeTruthy()
    expect(screen.getByText('WAITING')).toBeTruthy()
    expect(activateKeepAwakeAsync).toHaveBeenCalled()
  })

  it('asks for Wi-Fi when there is no way to open the exchange, and tries again', async () => {
    ;(openExchange as jest.Mock).mockRejectedValueOnce(new NoWifiAddress())
    await open()
    expect(screen.getByText('NO_WIFI')).toBeTruthy()
    fireEvent.press(screen.getByText('AGAIN'))
    await flush()
    expect(openExchange).toHaveBeenCalledTimes(2)
    expect(screen.getByLabelText('QR_LABEL')).toBeTruthy()
  })

  it('explains any other failure to open the exchange', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    ;(openExchange as jest.Mock).mockRejectedValueOnce(new Error('port in use'))
    await open()
    expect(screen.getByText(/^ERROR_OPEN\. /)).toBeTruthy()
    jest.restoreAllMocks()
  })

  it('offers only active, unexpired licences of the requested type', async () => {
    await open()
    await request()
    expect(screen.getByText('REQUEST_TITLE')).toBeTruthy()
    expect(screen.getByText('REASON')).toBeTruthy()
    expect(screen.getAllByText('SK-1')).toHaveLength(2) // the choice, and the chosen licence's number
    expect(screen.getByText('SK-2')).toBeTruthy()
    // Suspended and expired copies of SK-1 would add to its count; another type would show by id.
    expect(screen.queryByText('other-type')).toBeNull()
  })

  it('says when no licence answers the request, also when the licences cannot be read', async () => {
    listOf.mockRejectedValue(new Error('keychain locked'))
    await open()
    await request({ verifierName: undefined, reason: undefined })
    expect(screen.getByText('NO_LICENCE')).toBeTruthy()
    expect(screen.queryByText('REASON')).toBeNull()
  })

  it('shares what is required and what the holder ticks, after the PIN', async () => {
    await open()
    await request()
    // The required attribute is locked; the one asked for and the others can be ticked.
    expect(screen.getByTestId('present-field-trainingName')).toBeTruthy()
    fireEvent.press(screen.getByTestId('present-field-teachingHours'))
    fireEvent.press(screen.getByTestId('present-field-funding'))
    fireEvent.press(screen.getByTestId('present-field-funding'))

    fireEvent.changeText(screen.getByTestId('present-pin'), '12x34')
    pinOk.mockResolvedValueOnce(false)
    await act(async () => fireEvent.press(screen.getByTestId('present-share')))
    await flush()
    expect(pinOk).toHaveBeenCalledWith('1234')
    expect(screen.getByText('WRONG_PIN')).toBeTruthy()

    fireEvent.changeText(screen.getByTestId('present-pin'), '123456')
    expect(screen.queryByText('WRONG_PIN')).toBeNull()
    await act(async () => fireEvent.press(screen.getByTestId('present-share')))
    await flush()

    expect(bindingOfCredentials).toHaveBeenCalledWith([first])
    const shared = sign.mock.calls[0][0]
    expect(shared).toEqual(
      expect.objectContaining({ did: 'did:key:zBound', challenge: 'challenge-0123456789', domain: 'verifier.example' }),
    )
    expect(optionalAttributes(shared.credential).sort()).toEqual(['teachingHours', 'trainingName'])
    expect(exchange.exchange.answer).toHaveBeenCalledWith(envelopePresentation('header.vp.signature'))
    expect(screen.getByText('SHARING')).toBeTruthy()

    act(() => listeners.onFinished('answered'))
    await flush()
    expect(screen.getByText('SHARED')).toBeTruthy()
    expect(savePresentation).toHaveBeenCalledWith('header.vp.signature', undefined, 'Banka')
    expect(deactivateKeepAwake).toHaveBeenCalled()
  })

  it('shares the other licence when the holder chooses it', async () => {
    await open()
    await request()
    fireEvent.press(screen.getByText('SK-2'))
    await flush()
    fireEvent.changeText(screen.getByTestId('present-pin'), '1234')
    await act(async () => fireEvent.press(screen.getByTestId('present-share')))
    await flush()
    expect(bindingOfCredentials).toHaveBeenCalledWith([second])
  })

  it('reports a presentation that could not be signed', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    sign.mockRejectedValue(new Error('no key'))
    await open()
    await request()
    fireEvent.changeText(screen.getByTestId('present-pin'), '1234')
    await act(async () => fireEvent.press(screen.getByTestId('present-share')))
    await flush()
    expect(screen.getByText(/^ERROR_SHARE/)).toBeTruthy()
    jest.restoreAllMocks()
  })

  it('declines a request', async () => {
    await open()
    await request()
    fireEvent.press(screen.getByTestId('present-decline'))
    await flush()
    expect(exchange.exchange.decline).toHaveBeenCalled()
    expect(screen.getByText('DECLINED')).toBeTruthy()
    // The exchange then ending does not change the outcome shown.
    act(() => listeners.onFinished('declined'))
    expect(screen.getByText('DECLINED')).toBeTruthy()
    fireEvent.press(screen.getByText('DONE'))
    expect(navigation.goBack).toHaveBeenCalled()
  })

  it('tells how the exchange ended on its own', async () => {
    await open()
    await request()
    act(() => listeners.onFinished('closed'))
    await flush()
    expect(screen.getByText('TIMED_OUT')).toBeTruthy()

    fireEvent.press(screen.getByText('AGAIN'))
    await flush()
    act(() => listeners.onFinished('closed'))
    await flush()
    expect(screen.getByText('EXPIRED')).toBeTruthy()

    fireEvent.press(screen.getByText('AGAIN'))
    await flush()
    act(() => listeners.onFinished('declined'))
    await flush()
    expect(screen.getByText('DECLINED')).toBeTruthy()
    // An answer without a presentation given here is not saved.
    expect(savePresentation).not.toHaveBeenCalled()
  })

  it('shows a licence without disclosures whole, and names what it lacks', async () => {
    const plain = licenceToken({
      subject: { licenceNumber: 'SK-3', holderName: 'Ján' },
      vc: {
        issuer: { id: 'did:ebsi:zTi' },
        validUntil: undefined,
        credentialSchema: [],
        termsOfUse: [],
        credentialStatus: [],
      },
    })
    listOf.mockResolvedValue([storedLicence(plain, { issuerUri: undefined })])
    await open()
    await request({ mandatory: ['holderName', 'trainingName'], optional: ['teachingHours'] })
    expect(screen.getByText('WHOLE')).toBeTruthy()
    expect(screen.getByText('MISSING_MANDATORY')).toBeTruthy()
    expect(screen.getByText('ALWAYS_NO_END')).toBeTruthy()
    expect(screen.getAllByText('ALWAYS_MISSING').length).toBe(2)
    expect(screen.getByText('ALWAYS_BY_DID')).toBeTruthy()
    // Collected before keys were bound per issuer: it cannot be shown to anyone.
    expect(screen.getByText('OWN_DID')).toBeTruthy()
    expect(screen.queryByTestId('present-pin')).toBeNull()
  })

  it('closes the exchange when the screen closes', async () => {
    await open()
    screen.unmount()
    expect(exchange.close).toHaveBeenCalled()
  })
})

describe('vcOf', () => {
  it('reads the vc of a licence and nothing from anything else', () => {
    expect(vcOf(storedLicence(first)).credentialSubject.licenceNumber).toBe('SK-1')
    expect(vcOf(storedLicence('eyJbroken'))).toBeUndefined()
    expect(vcOf(storedLicence({} as any))).toBeUndefined()
  })
})
