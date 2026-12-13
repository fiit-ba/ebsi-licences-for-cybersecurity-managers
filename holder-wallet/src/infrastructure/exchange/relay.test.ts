// Presenting phone to phone when the phones do not share a Wi-Fi (design
// decisions D33): the exchange is opened at the back-office's relay too, the
// QR code names both ways, the verifier falls back to the relay, and the
// holder's wallet answers through it exactly as over its own server.
import TcpSocket from 'react-native-tcp-socket'
import * as Network from 'expo-network'
import { HolderExchange } from './session'
import { newEphemeralKey, open, seal } from './crypto'
import {
  DEFAULT_FIELDS,
  RELAY_PATH,
  buildRequest,
  envelopePresentation,
  exchangeUrls,
  parseInvitation,
} from './protocol'
import { openRelay } from './relay'
import { NoWifiAddress, openExchange } from './server'
import { ExchangeDeclined, askForPresentation } from './client'

jest.mock('@infrastructure/config/Backoffice', () => ({
  backofficeUrl: () => 'http://192.168.1.10:8000',
  isBackofficeConfigured: () => true,
  TIMEOUT_MS: 30000,
}))

const fetchMock = jest.fn()
;(global as any).fetch = fetchMock

const BASE = 'http://192.168.1.10:8000'
const PUBLIC = 'https://relay.example'
const relayUrlOf = (id: string) => `${PUBLIC}${RELAY_PATH}${id}`
const reply = (status: number, body?: unknown) => ({
  status,
  ok: status < 400,
  json: async () => body,
})
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

afterEach(() => {
  fetchMock.mockReset()
  jest.useFakeTimers()
})

describe('the invitation', () => {
  it('names the phone first and the relay as well, for the same exchange', () => {
    const exchange = new HolderExchange('http://192.168.1.50:8765')
    exchange.relayUrl = relayUrlOf(exchange.id)
    const invitation = parseInvitation(JSON.stringify(exchange.invitation))!
    expect(invitation.url).toBe(`http://192.168.1.50:8765/exchanges/${exchange.id}`)
    expect(invitation.relay).toBe(relayUrlOf(exchange.id))
    expect(exchangeUrls(invitation)).toEqual([invitation.url, invitation.relay])
  })

  it('is the relay alone when the phone is on no Wi-Fi, and nothing without either', () => {
    const exchange = new HolderExchange(undefined)
    expect(() => exchange.invitation).toThrow()
    exchange.relayUrl = relayUrlOf(exchange.id)
    const invitation = parseInvitation(JSON.stringify(exchange.invitation))!
    expect(invitation.url).toBe(relayUrlOf(exchange.id))
    expect(invitation.relay).toBeUndefined()
    expect(exchangeUrls(invitation)).toEqual([invitation.url])
  })

  it("refuses a relay that is not the exchange's own, or not a relay", () => {
    const exchange = new HolderExchange('http://192.168.1.50:8765')
    const named = (relay: unknown) => JSON.stringify({ ...exchange.invitation, relay })
    expect(parseInvitation(named(relayUrlOf('another-exchange-0001')))).toBeNull()
    expect(parseInvitation(named(`${PUBLIC}/elsewhere/${exchange.id}`))).toBeNull()
    expect(parseInvitation(named(`ftp://relay.example${RELAY_PATH}${exchange.id}`))).toBeNull()
    expect(parseInvitation(named(42))).toBeNull()
    expect(parseInvitation(named(relayUrlOf(exchange.id)))).not.toBeNull()
  })
})

describe("the holder's wallet at the relay", () => {
  it('answers what the verifier sends through the relay, then closes the exchange there', async () => {
    const calls: string[] = []
    let secondPoll: (value: unknown) => void = () => {}
    let polls = 0
    const answers: Record<string, any> = {}
    let channelClose = () => {}
    const exchange = new HolderExchange(undefined, { onFinished: () => channelClose() })
    exchange.relayUrl = relayUrlOf(exchange.id)
    const verifier = newEphemeralKey()
    const request = buildRequest(['CybersecurityManagerLicence'], DEFAULT_FIELDS, 'c'.repeat(32), 'urn:plr:verifier:x')
    const envelope = seal(
      verifier,
      exchange.invitation.key,
      exchange.id,
      'request',
      {
        verifiablePresentationRequest: request,
      },
      true,
    )
    fetchMock.mockImplementation(async (url: string, init: any = {}) => {
      const method = init.method ?? 'GET'
      const path = url.slice(BASE.length)
      calls.push(`${method} ${path.replace(exchange.id, '<id>')}`)
      expect(init.headers.Authorization).toMatch(/^Bearer [A-Za-z0-9_-]{43}$/)
      if (method === 'PUT') return reply(201, { url: relayUrlOf(exchange.id) })
      if (method === 'GET' && ++polls === 1)
        return reply(200, {
          request_id: 'r1',
          method: 'POST',
          authorization: `Bearer ${exchange.token}`,
          body: JSON.stringify({ envelope }),
        })
      if (method === 'GET')
        return new Promise((resolve, reject) => {
          secondPoll = resolve
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })
      if (method === 'POST') {
        answers[path.split('/').pop()!] = JSON.parse(init.body)
        return reply(204)
      }
      return reply(204)
    })

    const channel = (await openRelay(exchange, BASE))!
    channelClose = channel.close
    expect(channel.url).toBe(relayUrlOf(exchange.id))
    await flush()
    expect(answers.r1).toEqual({ status: 202, body: { status: 'pending' } })
    expect(exchange.state).toBe('requested')

    exchange.answer(envelopePresentation('h.p.s'))
    secondPoll(reply(200, { request_id: 'r2', method: 'GET', authorization: `Bearer ${exchange.token}`, body: '' }))
    await flush()
    expect(answers.r2.status).toBe(200)
    const opened = open(verifier, exchange.invitation.key, exchange.id, 'response', answers.r2.body.envelope)
    expect(opened.verifiablePresentation.id).toBe('data:application/jwt,h.p.s')
    // The exchange is over: it is closed at the relay, after the answer went back.
    expect(calls).toEqual([
      'PUT /exchange-relay/v1/exchanges/<id>',
      'GET /exchange-relay/v1/exchanges/<id>/requests',
      'POST /exchange-relay/v1/exchanges/<id>/requests/r1',
      'GET /exchange-relay/v1/exchanges/<id>/requests',
      'POST /exchange-relay/v1/exchanges/<id>/requests/r2',
      'DELETE /exchange-relay/v1/exchanges/<id>',
    ])
  })

  it('does without the relay when it cannot be reached or does not open the exchange', async () => {
    const exchange = new HolderExchange('http://192.168.1.50:8765')
    fetchMock.mockRejectedValueOnce(new Error('Network request failed'))
    expect(await openRelay(exchange, BASE)).toBeUndefined()
    fetchMock.mockResolvedValueOnce(reply(404, { error: 'not_found' }))
    expect(await openRelay(exchange, BASE)).toBeUndefined()
    fetchMock.mockResolvedValueOnce(reply(201, { url: relayUrlOf('another-exchange-0001') }))
    expect(await openRelay(exchange, BASE)).toBeUndefined()
    expect(await openRelay(exchange, '')).toBeUndefined()
  })
})

describe('the verifier', () => {
  /** The holder's exchange behind both URLs: the phone's own unreachable when `direct` says so. */
  const behind = (exchange: HolderExchange, direct: 'unreachable' | 'lost', calls: string[]) =>
    fetchMock.mockImplementation(async (url: string, init: any = {}) => {
      const method = init.method ?? 'GET'
      const viaRelay = url.startsWith(PUBLIC)
      const handled = () =>
        exchange.handle(
          method,
          `/exchanges/${exchange.id}`,
          { authorization: init.headers.Authorization },
          init.body ?? '',
        )
      if (!viaRelay) {
        calls.push(`${method} phone`)
        // The request reached the phone, but its answer did not come back.
        if (direct === 'lost') handled()
        throw new Error('Network request failed')
      }
      const answer = handled()
      calls.push(`${method} relay ${answer.status}`)
      if (calls.length === 2) exchange.decline()
      return reply(answer.status, answer.body)
    })

  it("goes through the relay when the holder's phone cannot be reached", async () => {
    const exchange = new HolderExchange('http://192.168.1.50:8765')
    exchange.relayUrl = relayUrlOf(exchange.id)
    const calls: string[] = []
    behind(exchange, 'unreachable', calls)
    const asked = askForPresentation(exchange.invitation, ['CybersecurityManagerLicence'], DEFAULT_FIELDS)
    const outcome = expect(asked).rejects.toBeInstanceOf(ExchangeDeclined)
    await jest.advanceTimersByTimeAsync(1500)
    await outcome
    expect(calls).toEqual(['POST phone', 'POST relay 202', 'GET relay 403'])
  })

  it('takes the request as pending when it reached the phone but its answer was lost', async () => {
    const exchange = new HolderExchange('http://192.168.1.50:8765')
    exchange.relayUrl = relayUrlOf(exchange.id)
    const calls: string[] = []
    behind(exchange, 'lost', calls)
    const asked = askForPresentation(exchange.invitation, ['CybersecurityManagerLicence'], DEFAULT_FIELDS)
    const outcome = expect(asked).rejects.toBeInstanceOf(ExchangeDeclined)
    await jest.advanceTimersByTimeAsync(1500)
    await outcome
    expect(calls).toEqual(['POST phone', 'POST relay 409', 'GET relay 403'])
  })
})

describe('opening an exchange', () => {
  const listening = () =>
    (TcpSocket.createServer as jest.Mock).mockImplementation(() => ({
      on: jest.fn(),
      listen: (_: unknown, ready: () => void) => ready(),
      address: () => ({ port: 4321 }),
      close: jest.fn(),
    }))
  const relayAnswers = (status: number) =>
    fetchMock.mockImplementation(async (url: string, init: any = {}) => {
      if (init.method === 'PUT') {
        const id = url.split('/').pop()!
        return reply(status, status === 201 ? { url: relayUrlOf(id) } : { error: 'busy' })
      }
      return new Promise(() => {})
    })
  const listeners = { onRequest: jest.fn(), onFinished: jest.fn() }

  it('names the phone on the Wi-Fi and the relay', async () => {
    listening()
    relayAnswers(201)
    const opened = await openExchange(listeners)
    const invitation = opened.exchange.invitation
    expect(invitation.url).toBe(`http://192.168.1.50:4321/exchanges/${opened.exchange.id}`)
    expect(invitation.relay).toBe(relayUrlOf(opened.exchange.id))
    opened.close()
  })

  it('works through the relay alone on mobile data', async () => {
    ;(Network.getIpAddressAsync as jest.Mock).mockResolvedValueOnce('')
    relayAnswers(201)
    const opened = await openExchange(listeners)
    expect(opened.exchange.invitation.url).toBe(relayUrlOf(opened.exchange.id))
    expect(opened.exchange.invitation.relay).toBeUndefined()
    opened.close()
  })

  it('is on the Wi-Fi alone when the relay is busy, and impossible with neither', async () => {
    listening()
    relayAnswers(503)
    const opened = await openExchange(listeners)
    expect(opened.exchange.invitation.relay).toBeUndefined()
    opened.close()
    ;(Network.getIpAddressAsync as jest.Mock).mockResolvedValueOnce('')
    await expect(openExchange(listeners)).rejects.toBeInstanceOf(NoWifiAddress)
  })
})
