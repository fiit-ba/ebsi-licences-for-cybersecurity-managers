// The OpenID HTTP calls as they leave the wallet: methods, headers, bodies and timeouts.
import axios from 'axios'
import {
  fetchAuthorizationRedirect,
  fetchJson,
  fetchJwks,
  fetchRequestObject,
  getJson,
  postAuthorizationResponse,
  postCredentialRequest,
  postDeferredCredentialRequest,
  postNonceRequest,
  postPresentationResponse,
  postPresentationWithdrawal,
  postTokenRequest,
} from './openid.client'

jest.mock('axios', () => ({ get: jest.fn(), post: jest.fn(), request: jest.fn() }))

const mocked = axios as jest.Mocked<typeof axios>
const fetchMock = jest.fn()
;(global as any).fetch = fetchMock
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' }

beforeEach(() => {
  jest.clearAllMocks()
  mocked.get.mockResolvedValue({ data: { ok: true } })
  mocked.post.mockResolvedValue({ data: { ok: true } })
  mocked.request.mockResolvedValue({ data: { ok: true } })
})

describe('the OpenID client', () => {
  it('fetches JSON, and fails with the status of a refusal', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ a: 1 }) })
    await expect(fetchJson('https://x/offer')).resolves.toEqual({ a: 1 })
    fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })
    await expect(fetchJson('https://x/offer')).rejects.toEqual(expect.objectContaining({ response: { status: 404 } }))
  })

  it('follows an authorization request to where it ends', async () => {
    fetchMock.mockResolvedValueOnce({ url: 'openid://?code=1' })
    await expect(fetchAuthorizationRedirect('https://auth/authorize?x')).resolves.toBe('openid://?code=1')
    expect(fetchMock).toHaveBeenCalledWith('https://auth/authorize?x', { method: 'GET' })
  })

  it('reads JSON documents and key sets', async () => {
    await expect(getJson('https://x/meta')).resolves.toEqual({ ok: true })
    await expect(fetchJwks('https://x/jwks')).resolves.toEqual({ ok: true })
    expect(mocked.get).toHaveBeenCalledWith('https://x/meta')
  })

  it('fetches a request object as text, with the JWT media types', async () => {
    mocked.get.mockResolvedValueOnce({ data: 'request.jwt' })
    await expect(fetchRequestObject('https://v/request')).resolves.toBe('request.jwt')
    const options = mocked.get.mock.calls[0][1] as any
    expect(options).toEqual(
      expect.objectContaining({
        headers: { Accept: 'application/oauth-authz-req+jwt, application/jwt' },
        responseType: 'text',
        timeout: 30000,
      }),
    )
    expect(options.transformResponse('raw')).toBe('raw')
  })

  it('posts forms without following redirects', async () => {
    await postAuthorizationResponse('https://auth/direct', 'id_token=x')
    expect(mocked.post).toHaveBeenLastCalledWith('https://auth/direct', 'id_token=x', {
      headers: FORM,
      maxRedirects: 0,
    })
    await postPresentationResponse('https://v/response', 'vp_token=x')
    expect(mocked.post).toHaveBeenLastCalledWith('https://v/response', 'vp_token=x', {
      headers: FORM,
      maxRedirects: 0,
      timeout: 30000,
    })
    await postPresentationWithdrawal('https://v/withdraw', 'nonce=n')
    const options = mocked.post.mock.calls[2][2] as any
    expect(options.validateStatus(500)).toBe(true)
    await expect(postTokenRequest('https://auth/token', 'code=c')).resolves.toEqual({ ok: true })
    expect(mocked.post).toHaveBeenLastCalledWith('https://auth/token', 'code=c', { headers: FORM })
  })

  it('asks for a nonce with an empty POST', async () => {
    await expect(postNonceRequest('https://issuer/nonce')).resolves.toEqual({ ok: true })
    expect(mocked.post).toHaveBeenCalledWith('https://issuer/nonce', undefined, { timeout: 30000 })
  })

  it('sends credential requests with the access token', async () => {
    await postCredentialRequest('https://issuer/credential', 'access', '{"a":1}')
    expect(mocked.request).toHaveBeenLastCalledWith({
      method: 'post',
      url: 'https://issuer/credential',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer access' },
      data: '{"a":1}',
    })
    await postDeferredCredentialRequest('https://issuer/deferred', 'access', '{"transaction_id":"t"}')
    expect(mocked.request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: 'https://issuer/deferred',
        headers: expect.objectContaining({ Accept: 'application/json', Authorization: 'Bearer access' }),
        timeout: 30000,
      }),
    )
  })
})
