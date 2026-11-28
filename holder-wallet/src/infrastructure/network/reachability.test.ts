// An unreachable server is told apart from a server that answered: only the first lets a
// screen fall back to working without it, quietly.
import { isUnreachable } from './reachability'

describe('telling an unreachable server from a refusal', () => {
  it('counts no connection, a timeout and an unavailable gateway as unreachable', () => {
    expect(isUnreachable(new TypeError('Network request failed'))).toBe(true)
    expect(
      isUnreachable(new Error('fetch failed: java.net.ConnectException: Failed to connect to /192.168.100.6:18000')),
    ).toBe(true)
    expect(isUnreachable(new Error('timeout of 30000ms exceeded'))).toBe(true)
    for (const status of [502, 503, 504]) expect(isUnreachable({ response: { status, data: {} } })).toBe(true)
  })

  it('does not count an answer that decided something', () => {
    expect(isUnreachable({ response: { status: 400, data: { error: 'invalid_request' } } })).toBe(false)
    expect(isUnreachable({ response: { status: 500, data: {} } })).toBe(false)
    expect(isUnreachable(new Error('Something unexpected'))).toBe(false)
  })
})

describe('loading the module', () => {
  it('registers nothing with i18next, so the app may load it before i18next is set up', () => {
    jest.isolateModules(() => {
      const i18next = require('i18next')
      const register = jest.spyOn(i18next, 'addResourceBundle')
      require('./reachability')
      require('@infrastructure/credentials/schemaCatalog.repository')
      expect(register).not.toHaveBeenCalled()
      register.mockRestore()
    })
  })
})
