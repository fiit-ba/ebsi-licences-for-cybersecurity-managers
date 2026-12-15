// Errors are described by their cause. React Native's fetch on Android words a
// failed connection after Java's exceptions; it must read as "the server is
// unreachable", not as a generic failure.
import { describeError } from './describeError'

const network = describeError(new TypeError('Network request failed'))
const timeout = describeError(new Error('timeout of 30000ms exceeded'))
// An error no cause explains is shown generically, and logged as a warning for a developer.
const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
const generic = describeError(new Error('Something unexpected'))
const warned = warn.mock.calls.length
warn.mockRestore()

describe('describing an error', () => {
  it('logs only the error it cannot explain', () => {
    expect(warned).toBe(1)
  })

  it('reads an Android connection failure as an unreachable server', () => {
    expect(network).not.toBe(generic)
    for (const message of [
      'fetch failed: java.net.ConnectException: Failed to connect to /192.168.100.6:8000',
      'java.net.ConnectException: Connection refused',
      'java.net.UnknownHostException: Unable to resolve host "registry.example"',
      'java.net.NoRouteToHostException: No route to host',
    ])
      expect(describeError(new Error(message))).toBe(network)
  })

  it("reads Java's socket timeout as a timeout", () => {
    expect(timeout).not.toBe(network)
    expect(describeError(new Error('fetch failed: java.net.SocketTimeoutException: timeout'))).toBe(timeout)
  })
})

describe('the cause of an error', () => {
  // The bundle's keys stand for its texts here, so the sentence is the reason's key.
  const quiet = () => jest.spyOn(console, 'warn').mockImplementation(() => {})

  it('reads the HTTP status when nothing else says why', () => {
    const byStatus = (status: number) => describeError({ response: { status, data: {} } })
    expect(byStatus(400)).toBe('REASON_BAD_REQUEST')
    expect(byStatus(422)).toBe('REASON_BAD_REQUEST')
    expect(byStatus(401)).toBe('REASON_UNAUTHORIZED')
    expect(byStatus(403)).toBe('REASON_UNAUTHORIZED')
    expect(byStatus(404)).toBe('REASON_NOT_FOUND')
    expect(byStatus(409)).toBe('REASON_OFFER_USED')
    expect(byStatus(410)).toBe('REASON_EXPIRED')
    expect(byStatus(408)).toBe('REASON_TIMEOUT')
    expect(byStatus(504)).toBe('REASON_TIMEOUT')
    expect(byStatus(502)).toBe('REASON_SERVER')
    const warn = quiet()
    expect(byStatus(418)).toBe('REASON_UNKNOWN')
    warn.mockRestore()
    // axios words the status in its message.
    expect(describeError(new Error('Request failed with status code 404'))).toBe('REASON_NOT_FOUND')
  })

  it('reads an OAuth or OpenID4VCI error code, from the body or the error', () => {
    expect(describeError({ response: { status: 400, data: { error: 'invalid_grant' } } })).toBe('REASON_INVALID_GRANT')
    expect(describeError({ error: 'access_denied' })).toBe('REASON_ACCESS_DENIED')
    expect(describeError({ response: { status: 400, data: { error: 'invalid_nonce' } } })).toBe('REASON_SIGNATURE')
    // An unknown code falls back to the status.
    expect(describeError({ response: { status: 503, data: { error: 'something_else' } } })).toBe('REASON_SERVER')
  })

  it("prefers the server's own words to its code", () => {
    expect(
      describeError({ response: { status: 400, data: { error: 'invalid_grant', error_description: 'Offer locked' } } }),
    ).toBe('REASON_OFFER_LOCKED')
    expect(describeError({ response: { status: 400, data: 'The licence was revoked' } })).toBe('REASON_REVOKED')
    expect(describeError({ response: { status: 400, data: { detail: 'Accreditation expired' } } })).toBe(
      'REASON_ACCREDITATION_EXPIRED',
    )
    expect(describeError({ error_description: 'Wrong PIN' })).toBe('REASON_INVALID_PIN')
    expect(describeError('The offer has already been redeemed')).toBe('REASON_OFFER_USED')
  })

  it('translates an i18n key thrown as the message', () => {
    expect(describeError(new Error('ERROR_CREDENTIAL_OFFER'))).toBe('ERROR_CREDENTIAL_OFFER')
  })

  it('logs data it cannot read, and an empty error, as generic', () => {
    const warn = quiet()
    expect(describeError(new SyntaxError('Unexpected token < in JSON'))).toBe('REASON_INVALID_DATA')
    expect(describeError(undefined)).toBe('REASON_UNKNOWN')
    expect(warn).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })
})

describe('the message shown at the edge of a flow', () => {
  const i18next = require('i18next')
  const sentence = 'The license offer could not be loaded'
  beforeEach(() => {
    i18next.getResourceBundle = jest.fn(() => ({ ERROR_CREDENTIAL_OFFER: sentence, SHORT: 'ok', COUNT: 3 }))
  })
  afterEach(() => {
    delete i18next.getResourceBundle
  })

  it('keeps a sentence our own code already translated', () => {
    const { toUserMessage } = require('./describeError')
    expect(toUserMessage(new Error(`${sentence}: SK-CSM-1`))).toBe(`${sentence}: SK-CSM-1`)
  })

  it('describes anything else by its cause', () => {
    const { toUserMessage } = require('./describeError')
    expect(toUserMessage(new Error('Network request failed'))).toBe(network)
    i18next.getResourceBundle = jest.fn(() => undefined)
    expect(toUserMessage(new Error('Network request failed'))).toBe(network)
  })

  it('heads the cause with what failed', () => {
    const { withCause } = require('./describeError')
    expect(withCause('ERROR_CREDENTIAL_OFFER', new Error('Network request failed'))).toBe(
      `ERROR_CREDENTIAL_OFFER. ${network}`,
    )
  })
})
