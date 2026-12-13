// The holder's exchange through the back-office's relay (design decisions D33),
// for a verifier that cannot reach the holder's phone on the Wi-Fi: another
// network, or mobile data. The wallet opens the exchange at the relay and
// asks it, again and again, for what a verifier sent there; the session
// answers as it would over the phone's own server (server.ts), and the answer
// goes back the same way. Request and answer are encrypted between the two
// phones (crypto.ts): the relay sees only the envelopes and the exchange's
// token, which opens nothing without the key in the QR code.
import { backofficeUrl } from '@infrastructure/config/Backoffice'
import { fetchWithin } from '@infrastructure/network/http'
import { randomToken } from './crypto'
import { RELAY_PATH, isRelayUrl } from './protocol'
import { HolderExchange } from './session'

const OPEN_TIMEOUT_MS = 5000
// The relay holds a poll for up to 20 s; a little longer before giving up on it.
const POLL_TIMEOUT_MS = 30000
const ANSWER_TIMEOUT_MS = 15000
const RETRY_MS = 1500
const TOLERATED_FAILURES = 5

export type RelayChannel = {
  /** The exchange's public URL at the relay, for the QR code. */
  url: string
  close: () => void
}

/** The relay no longer has the exchange (closed, expired) or refuses this wallet. */
class RelayGone extends Error {}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Open `session` at the relay of the back-office at `base` and answer what
 * verifiers send there until the channel is closed. Resolves with the
 * exchange's public URL, or undefined when the relay cannot be reached - the
 * exchange then works only on the Wi-Fi.
 */
export const openRelay = async (
  session: HolderExchange,
  base: string = backofficeUrl(),
): Promise<RelayChannel | undefined> => {
  if (!base) return undefined
  const endpoint = `${base}${RELAY_PATH}${session.id}`
  const headers = { Authorization: `Bearer ${randomToken(32)}`, 'content-type': 'application/json' }
  let url = ''
  try {
    url = await fetchWithin(endpoint, { method: 'PUT', headers, body: '{}' }, OPEN_TIMEOUT_MS, async (response) =>
      response.status === 201 ? String((await response.json())?.url ?? '') : '',
    )
  } catch {
    return undefined
  }
  if (!isRelayUrl(url, session.id)) return undefined

  let closed = false
  const stop = new AbortController()
  // The answer on its way back, which closing waits for.
  let answering: Promise<unknown> = Promise.resolve()
  const next = () =>
    fetchWithin(
      `${endpoint}/requests`,
      { headers },
      POLL_TIMEOUT_MS,
      async (response) => {
        if (response.status === 204) return null
        if (response.status === 200) return response.json()
        if ([401, 404, 410].includes(response.status)) throw new RelayGone(String(response.status))
        throw new Error(`The relay answered ${response.status}`)
      },
      stop.signal,
    )
  const pump = async () => {
    let failures = 0
    while (!closed) {
      let forwarded: any
      try {
        forwarded = await next()
        failures = 0
      } catch (error) {
        if (closed || error instanceof RelayGone || ++failures >= TOLERATED_FAILURES) return
        await wait(RETRY_MS)
        continue
      }
      if (!forwarded) continue
      const answer = session.handle(
        String(forwarded.method ?? ''),
        `/exchanges/${session.id}`,
        { authorization: String(forwarded.authorization ?? '') },
        String(forwarded.body ?? ''),
      )
      answering = fetchWithin(
        `${endpoint}/requests/${encodeURIComponent(String(forwarded.request_id ?? ''))}`,
        { method: 'POST', headers, body: JSON.stringify(answer) },
        ANSWER_TIMEOUT_MS,
        () => undefined,
      ).catch(() => undefined)
      await answering
    }
  }
  void pump()

  return {
    url,
    close: () => {
      if (closed) return
      closed = true
      // Once the answer just given is on its way (the session may close while
      // giving it): closing the exchange at the relay tells a verifier still
      // waiting that it is over.
      void Promise.resolve()
        .then(() => answering)
        .then(() => {
          stop.abort()
          return fetchWithin(endpoint, { method: 'DELETE', headers }, OPEN_TIMEOUT_MS, () => undefined)
        })
        .catch(() => undefined)
    },
  }
}
