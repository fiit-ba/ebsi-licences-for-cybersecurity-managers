// The phone's own server for an exchange: requests read off a socket as they arrive, answered and
// the connection closed; the server gone with the exchange. The socket is a fake one here.
import TcpSocket from 'react-native-tcp-socket'
import * as Network from 'expo-network'
import { buildRequest, DEFAULT_FIELDS } from './protocol'
import { newEphemeralKey, seal } from './crypto'
import { formatResponse, NoWifiAddress, openExchange, parseRequest } from './server'

jest.mock('@infrastructure/config/Backoffice', () => ({ backofficeUrl: () => '', isBackofficeConfigured: () => false }))

// Jest's own timeout runs on the fake clock these tests advance by minutes.
jest.setTimeout(2 * 60 * 60 * 1000)

type Handler = (...args: any[]) => void

/** The server the exchange makes, and a way to connect to it. */
const fakeServer = ({ port = 4321 }: { port?: number } = {}) => {
  let onConnection: Handler = () => {}
  const events: Record<string, Handler> = {}
  const server = {
    on: jest.fn((event: string, handler: Handler) => {
      events[event] = handler
    }),
    listen: jest.fn((_: unknown, ready: () => void) => ready()),
    address: jest.fn(() => (port ? { port } : null)),
    close: jest.fn(),
  }
  ;(TcpSocket.createServer as jest.Mock).mockImplementation((handler: Handler) => {
    onConnection = handler
    return server
  })
  const connect = () => {
    const handlers: Record<string, Handler> = {}
    const socket = {
      on: (event: string, handler: Handler) => {
        handlers[event] = handler
      },
      end: jest.fn(),
      destroy: jest.fn(),
    }
    onConnection(socket)
    return {
      socket,
      send: (chunk: string | Buffer) => handlers.data(chunk),
      fail: () => handlers.error(new Error('reset')),
    }
  }
  return { server, connect, events }
}

const listeners = () => ({ onRequest: jest.fn(), onFinished: jest.fn() })
const statusOf = (response: string) => Number(response.split(' ')[1])

afterEach(() => jest.clearAllTimers())

describe('reading a request off the socket', () => {
  it('waits for the whole of it', () => {
    expect(parseRequest(Buffer.from('GET /x HTTP/1.1\r\nHost: phone'))).toBeNull()
    expect(parseRequest(Buffer.from('POST /x HTTP/1.1\r\nContent-Length: 10\r\n\r\n12345'))).toBeNull()
    expect(parseRequest(Buffer.from('POST /x HTTP/1.1\r\nContent-Length: 5\r\nno colon\r\n\r\n12345'))).toEqual({
      method: 'POST',
      path: '/x',
      headers: { 'content-length': '5' },
      body: '12345',
    })
    expect(parseRequest(Buffer.from('GET /x HTTP/1.1\r\nContent-Length: none\r\n\r\n'))?.body).toBe('')
  })

  it('answers any status, named or not', () => {
    expect(formatResponse({ status: 413, body: {} })).toMatch(/^HTTP\/1\.1 413 Payload Too Large\r\n/)
    expect(formatResponse({ status: 500, body: {} })).toMatch(/^HTTP\/1\.1 500 Error\r\n/)
  })
})

describe("the phone's server", () => {
  it('answers a request that arrives in pieces, and only once it has all of it', async () => {
    const { connect } = fakeServer()
    const opened = await openExchange(listeners())
    const { socket, send } = connect()
    send(`GET /exchanges/${opened.exchange.id} HTTP/1.1\r\n`)
    expect(socket.end).not.toHaveBeenCalled()
    send(Buffer.from('Authorization: Bearer wrong\r\n\r\n'))
    expect(statusOf(socket.end.mock.calls[0][0])).toBe(401)
    opened.close()
  })

  it('refuses a request too large to be one', async () => {
    const { connect } = fakeServer()
    const opened = await openExchange(listeners())
    const { socket, send } = connect()
    send('x'.repeat(256 * 1024 + 1))
    expect(statusOf(socket.end.mock.calls[0][0])).toBe(413)
    opened.close()
  })

  it('drops a connection that fails', async () => {
    const { connect } = fakeServer()
    const opened = await openExchange(listeners())
    const { socket, fail } = connect()
    fail()
    expect(socket.destroy).toHaveBeenCalled()
    opened.close()
  })

  it("gives the holder their decision window once the verifier's request arrives, then closes", async () => {
    const { connect, server } = fakeServer()
    const heard = listeners()
    const opened = await openExchange(heard)
    const { exchange } = opened
    const verifier = newEphemeralKey()
    const request = buildRequest(['CybersecurityManagerLicence'], DEFAULT_FIELDS, 'c'.repeat(32), 'urn:plr:verifier:v')
    const envelope = seal(
      verifier,
      exchange.invitation.key,
      exchange.id,
      'request',
      { verifiablePresentationRequest: request },
      true,
    )
    const body = JSON.stringify({ envelope })
    const send = (socket: ReturnType<typeof connect>) =>
      socket.send(
        `POST /exchanges/${exchange.id} HTTP/1.1\r\nAuthorization: Bearer ${exchange.token}\r\n` +
          `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
      )
    const first = connect()
    send(first)
    expect(statusOf(first.socket.end.mock.calls[0][0])).toBe(202)
    expect(heard.onRequest).toHaveBeenCalledWith(expect.objectContaining({ challenge: 'c'.repeat(32) }))
    // A second request restarts nothing: it is refused.
    const second = connect()
    send(second)
    expect(statusOf(second.socket.end.mock.calls[0][0])).toBe(409)
    // The holder does not decide in time: the exchange closes, and the server a moment after.
    await jest.advanceTimersByTimeAsync(10 * 60 * 1000)
    expect(heard.onFinished).toHaveBeenCalledWith('closed')
    await jest.advanceTimersByTimeAsync(500)
    expect(server.close).toHaveBeenCalledTimes(1)
  })

  it('closes an exchange nobody asked on in time', async () => {
    fakeServer()
    const heard = listeners()
    await openExchange(heard)
    await jest.advanceTimersByTimeAsync(60 * 60 * 1000)
    expect(heard.onFinished).toHaveBeenCalledWith('closed')
  })

  it('cannot be opened when the server cannot listen and there is no relay', async () => {
    const { server } = fakeServer({ port: 0 })
    await expect(openExchange(listeners())).rejects.toThrow('The exchange could not listen')
    expect(server.on).toHaveBeenCalledWith('error', expect.any(Function))
  })

  it('cannot be opened off the Wi-Fi without the relay', async () => {
    for (const address of ['0.0.0.0', '127.0.0.1']) {
      ;(Network.getIpAddressAsync as jest.Mock).mockResolvedValueOnce(address)
      await expect(openExchange(listeners())).rejects.toBeInstanceOf(NoWifiAddress)
    }
    ;(Network.getIpAddressAsync as jest.Mock).mockRejectedValueOnce(new Error('no permission'))
    await expect(openExchange(listeners())).rejects.toBeInstanceOf(NoWifiAddress)
  })
})
