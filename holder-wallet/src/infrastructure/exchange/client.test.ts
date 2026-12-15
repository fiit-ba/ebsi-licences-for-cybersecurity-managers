// The verifier waiting for the holder's answer: each way the holder's wallet, or the way to it,
// can answer. The holder's side is a real HolderExchange behind a fake fetch.
import { HolderExchange } from './session'
import { DEFAULT_FIELDS, RELAY_PATH } from './protocol'
import { ExchangeDeclined, ExchangeExpired, ExchangeFailed, askForPresentation } from './client'

const fetchMock = jest.fn()
;(global as any).fetch = fetchMock
// Jest's own timeout runs on the fake clock these tests advance by minutes.
jest.setTimeout(60 * 60 * 1000)

const PHONE = 'http://192.168.1.50:8765'
const RELAY = 'https://relay.example'
const reply = (status: number, body?: unknown) => ({ status, ok: status < 400, json: async () => body })
const PRESENTATION = { type: 'EnvelopedVerifiablePresentation', id: 'data:application/jwt,a.b.c' } as any

/** The holder's exchange behind the phone's URL; `polls` answers each GET after the request, by turn. */
const behind = (exchange: HolderExchange, polls: (() => unknown)[] = []) => {
  let turn = 0
  fetchMock.mockImplementation(async (url: string, init: any = {}) => {
    const method = init.method ?? 'GET'
    if (method === 'GET' && turn < polls.length) {
      const next = polls[turn++]()
      if (next) return next
    }
    const answer = exchange.handle(
      method,
      `/exchanges/${exchange.id}`,
      { authorization: init.headers.Authorization },
      init.body ?? '',
    )
    return reply(answer.status, answer.body)
  })
}

const ask = (exchange: HolderExchange, options = {}) =>
  askForPresentation(exchange.invitation, ['CybersecurityManagerLicence'], DEFAULT_FIELDS, options)

/** Run the verifier's polls for `ms` and settle what it asked. */
const settle = async <T>(asked: Promise<T>, ms = 3_000) => {
  const outcome = asked.then(
    (value) => ({ value, error: undefined as unknown }),
    (error) => ({ value: undefined, error }),
  )
  await jest.advanceTimersByTimeAsync(ms)
  return outcome
}

afterEach(() => fetchMock.mockReset())

describe('asking the holder', () => {
  it('gets the presentation the holder agreed to, after waiting while they decide', async () => {
    const exchange = new HolderExchange(PHONE)
    behind(exchange, [() => undefined, () => (exchange.answer(PRESENTATION), undefined)])
    const { value } = await settle(ask(exchange, { verifierName: 'STU FIIT', reason: 'Audit' }))
    expect(value).toMatchObject({ presentation: PRESENTATION, types: ['CybersecurityManagerLicence'] })
    expect(value!.domain).toMatch(/^urn:plr:verifier:/)
  })

  it('fails when the holder cannot be reached at all', async () => {
    fetchMock.mockRejectedValue(new Error('Network request failed'))
    const { error } = await settle(ask(new HolderExchange(PHONE)))
    expect(error).toBeInstanceOf(ExchangeFailed)
    expect((error as Error).message).toBe('Network request failed')
  })

  it('tells a closed exchange from a request the wallet refused', async () => {
    const closed = new HolderExchange(PHONE)
    closed.close()
    behind(closed)
    expect((await settle(ask(closed))).error).toBeInstanceOf(ExchangeExpired)
    fetchMock.mockResolvedValue(reply(400, { error: 'invalid_request' }))
    const { error } = await settle(ask(new HolderExchange(PHONE)))
    expect(error).toBeInstanceOf(ExchangeFailed)
    expect((error as Error).message).toBe("The holder's wallet answered 400")
  })

  it('stops when the verifier cancels', async () => {
    const exchange = new HolderExchange(PHONE)
    behind(exchange)
    const { error } = await settle(ask(exchange, { isCancelled: () => true }))
    expect(error).toBeInstanceOf(ExchangeFailed)
    expect((error as Error).message).toBe('Cancelled')
  })

  it('bears a few failed polls, and gives up after five in a row', async () => {
    const exchange = new HolderExchange(PHONE)
    const lost = () => Promise.reject(new Error('Network request failed'))
    behind(exchange, [lost, lost, () => (exchange.answer(PRESENTATION), undefined)])
    expect((await settle(ask(exchange))).value?.presentation).toEqual(PRESENTATION)

    const gone = new HolderExchange(PHONE)
    behind(gone, Array(5).fill(lost))
    const { error } = await settle(ask(gone), 10_000)
    expect(error).toBeInstanceOf(ExchangeFailed)
    expect((error as Error).message).toBe('Network request failed')
  })

  it("gives up when the relay keeps saying the holder's wallet does not answer", async () => {
    const exchange = new HolderExchange(PHONE)
    behind(
      exchange,
      Array(5).fill(() => reply(504)),
    )
    const { error } = await settle(ask(exchange), 10_000)
    expect(error).toBeInstanceOf(ExchangeFailed)
    expect((error as Error).message).toBe("The holder's wallet does not answer")
  })

  it('reads a declined, closed or failing exchange from its polls', async () => {
    for (const [status, kind] of [
      [403, ExchangeDeclined],
      [404, ExchangeExpired],
      [410, ExchangeExpired],
      [500, ExchangeFailed],
    ] as const) {
      const exchange = new HolderExchange(PHONE)
      behind(exchange, [() => reply(status)])
      expect((await settle(ask(exchange))).error).toBeInstanceOf(kind)
    }
  })

  it('gives up when the holder does not decide in time', async () => {
    const exchange = new HolderExchange(PHONE)
    behind(
      exchange,
      Array(1000).fill(() => reply(202)),
    )
    const { error } = await settle(ask(exchange), 10 * 60 * 1000)
    expect(error).toBeInstanceOf(ExchangeExpired)
    expect((error as Error).message).toBe('The holder did not answer in time')
  })

  it('goes on through the relay when the phone refuses the request', async () => {
    const exchange = new HolderExchange(PHONE)
    exchange.relayUrl = `${RELAY}${RELAY_PATH}${exchange.id}`
    const urls: string[] = []
    fetchMock.mockImplementation(async (url: string, init: any = {}) => {
      urls.push(`${init.method ?? 'GET'} ${url.startsWith(RELAY) ? 'relay' : 'phone'}`)
      if (!url.startsWith(RELAY)) return reply(500)
      return reply(403)
    })
    const { error } = await settle(ask(exchange))
    expect(error).toBeInstanceOf(ExchangeFailed)
    expect(urls).toEqual(['POST phone', 'POST relay'])
  })
})
