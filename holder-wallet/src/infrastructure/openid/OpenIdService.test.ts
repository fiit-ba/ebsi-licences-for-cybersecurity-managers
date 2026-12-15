// The wallet's OpenID4VCI and OpenID4VP calls: where it looks for an issuer's and an
// authorization server's metadata, what it sends, and how each refusal or failure
// reaches the holder. The HTTP calls are replaced; the rest runs as on a phone.
import { SignJWT, exportJWK, generateKeyPair } from 'jose'
import * as client from './openid.client'
import { verifyRequestObject } from './requestObject'
import OpenIdService, { parseQuery } from './OpenIdService'

jest.mock('./openid.client')
jest.mock('./requestObject', () => ({ verifyRequestObject: jest.fn() }))

const http = client as jest.Mocked<typeof client>
const verify = verifyRequestObject as jest.Mock

const refusal = (status: number, data: Record<string, unknown>) =>
  Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data } })

beforeEach(() => {
  jest.clearAllMocks()
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => jest.restoreAllMocks())

describe('issuer and server metadata', () => {
  it('reads a credential offer, and names a failure to', async () => {
    http.fetchJson.mockResolvedValueOnce({ credential_issuer: 'https://issuer.example' })
    await expect(OpenIdService.getCredentialOffer('https://issuer.example/offer/1')).resolves.toEqual({
      credential_issuer: 'https://issuer.example',
    })
    http.fetchJson.mockRejectedValueOnce(new Error('offline'))
    await expect(OpenIdService.getCredentialOffer('https://issuer.example/offer/1')).rejects.toThrow(
      /^ERROR_CREDENTIAL_OFFER\. /,
    )
  })

  it("finds a root issuer's metadata at its well-known location", async () => {
    const metadata = {
      credential_endpoint: 'https://issuer.example/credential',
      credential_configurations_supported: {},
    }
    http.getJson.mockResolvedValueOnce(metadata)
    await expect(OpenIdService.getOpenIdCredentialIssuer('https://issuer.example/')).resolves.toBe(metadata)
    expect(http.getJson).toHaveBeenCalledWith('https://issuer.example/.well-known/openid-credential-issuer')
  })

  it("tries both well-known locations of an issuer under a path, EBSI's first", async () => {
    const metadata = { credential_endpoint: 'https://h.example/i/credential', credential_configurations_supported: {} }
    http.getJson.mockRejectedValueOnce(new Error('404')).mockResolvedValueOnce(metadata)
    await expect(OpenIdService.getOpenIdCredentialIssuer('https://h.example/i')).resolves.toBe(metadata)
    expect(http.getJson.mock.calls.map(([url]) => url)).toEqual([
      'https://h.example/i/.well-known/openid-credential-issuer',
      'https://h.example/.well-known/openid-credential-issuer/i',
    ])
  })

  it('refuses issuer metadata it cannot use or reach', async () => {
    http.getJson.mockResolvedValueOnce({ credential_endpoint: 'x' })
    await expect(OpenIdService.getOpenIdCredentialIssuer('https://issuer.example')).rejects.toThrow(
      'ERROR_OPENID_ISSUER',
    )
    http.getJson.mockRejectedValueOnce(new Error('offline'))
    await expect(OpenIdService.getOpenIdCredentialIssuer('https://issuer.example')).rejects.toThrow(
      /^ERROR_OPENID_ISSUER\. /,
    )
  })

  it("reads the authorization server's metadata, then its OpenID configuration", async () => {
    http.getJson.mockRejectedValueOnce(new Error('404')).mockResolvedValueOnce({ token_endpoint: 'https/token' })
    await expect(OpenIdService.getOpenIdConfiguration('https://auth.example')).resolves.toEqual({
      token_endpoint: 'https/token',
    })
    expect(http.getJson.mock.calls.map(([url]) => url)).toEqual([
      'https://auth.example/.well-known/oauth-authorization-server',
      'https://auth.example/.well-known/openid-configuration',
    ])
    http.getJson.mockResolvedValueOnce({})
    await expect(OpenIdService.getOpenIdConfiguration('https://auth.example')).rejects.toThrow(
      'ERROR_OPENID_CONFIGURATION',
    )
    http.getJson.mockRejectedValue(new Error('offline'))
    await expect(OpenIdService.getOpenIdConfiguration('https://auth.example')).rejects.toThrow(
      /^ERROR_OPENID_CONFIGURATION\. /,
    )
  })

  it("asks the issuer's nonce endpoint for a c_nonce", async () => {
    http.postNonceRequest.mockResolvedValueOnce({ c_nonce: 'nonce-1' })
    await expect(OpenIdService.getNonce('https://issuer.example/nonce')).resolves.toBe('nonce-1')
    http.postNonceRequest.mockResolvedValueOnce({ c_nonce: '' })
    await expect(OpenIdService.getNonce('https://issuer.example/nonce')).rejects.toThrow('ERROR_CREDENTIAL')
    http.postNonceRequest.mockRejectedValueOnce(new Error('offline'))
    await expect(OpenIdService.getNonce('https://issuer.example/nonce')).rejects.toThrow(/^ERROR_CREDENTIAL\. /)
  })
})

describe('authorization during issuance', () => {
  const request = {
    issuerState: 'state-1',
    subjectDid: 'did:key:zHolder',
    challenge: 'challenge',
    authorizationEndpoint: 'https://auth.example/authorize',
    credentialConfigurationId: 'Licence',
    locations: 'https://issuer.example',
    scope: ['openid'],
  }

  it('follows the authorization request to the redirect, read as parameters', async () => {
    http.fetchAuthorizationRedirect.mockResolvedValueOnce('openid://?state=s1&request_uri=https%3A%2F%2Fauth%2Fr')
    const answer = await OpenIdService.sendAuthorizationRequest(request)
    expect(answer).toEqual(expect.objectContaining({ state: 's1', request_uri: 'https://auth/r' }))
    expect(http.fetchAuthorizationRedirect.mock.calls[0][0]).toMatch(/^https:\/\/auth\.example\/authorize\?/)
  })

  it("reports the server's refusal and a failure to reach it", async () => {
    http.fetchAuthorizationRedirect.mockResolvedValueOnce('openid://?error=invalid_request&error_description=bad+scope')
    await expect(OpenIdService.sendAuthorizationRequest(request)).rejects.toThrow(Error)
    http.fetchAuthorizationRedirect.mockRejectedValueOnce(new Error('offline'))
    await expect(OpenIdService.sendAuthorizationRequest(request)).rejects.toThrow(/^ERROR_AUTHORIZATION_REQUEST\. /)
  })

  it("takes the server's request by reference or by value", async () => {
    http.fetchRequestObject.mockResolvedValueOnce('request.jwt')
    await expect(OpenIdService.processTokenRequest({ request_uri: 'https://auth/r' } as any)).resolves.toBe(
      'request.jwt',
    )
    await expect(OpenIdService.processTokenRequest({ request: 'inline.jwt' } as any)).resolves.toBe('inline.jwt')
    await expect(OpenIdService.processTokenRequest({} as any)).rejects.toBe('ERROR_IDTOKEN_REQUEST')
    http.fetchRequestObject.mockRejectedValueOnce(new Error('offline'))
    await expect(OpenIdService.processTokenRequest({ request_uri: 'https://auth/r' } as any)).rejects.toThrow(
      /^ERROR_IDTOKEN_REQUEST\. /,
    )
  })

  it("finds the key that signed the server's request in its JWKS", async () => {
    const { publicKey, privateKey } = await generateKeyPair('ES256', { extractable: true })
    const jwk = await exportJWK(publicKey)
    const token = await new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: 'key-1' }).sign(privateKey)
    http.fetchJwks.mockResolvedValue({ keys: [{ ...jwk, kid: 'did:ebsi:zAuth#key-1' }] })
    const key = await OpenIdService.getKeyFromTokenRequest({ token, jwks_uri: 'https://auth/jwks' })
    expect(key.getPublic().getX().toString(16)).toBe(Buffer.from(jwk.x!, 'base64url').toString('hex'))

    const other = await new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: 'key-9' }).sign(privateKey)
    await expect(OpenIdService.getKeyFromTokenRequest({ token: other, jwks_uri: 'https://auth/jwks' })).rejects.toBe(
      'ERROR_VALIDATION_JWT',
    )
  })

  it('answers with an ID token or a vp_token, and reads where the server sends the holder', async () => {
    http.postAuthorizationResponse.mockResolvedValueOnce({
      status: 302,
      headers: { location: 'openid://done?code=c' },
    } as any)
    await expect(
      OpenIdService.sendTokenResponse({ redirect_uri: 'https://auth/direct', id_token: 'id.jwt', state: 's' }),
    ).resolves.toBe('openid://done?code=c')
    expect(http.postAuthorizationResponse).toHaveBeenCalledWith('https://auth/direct', 'id_token=id.jwt&state=s')

    http.postAuthorizationResponse.mockResolvedValueOnce({
      status: 200,
      request: { responseURL: 'openid://ok' },
    } as any)
    await expect(
      OpenIdService.sendTokenResponse({ redirect_uri: 'https://auth/direct', vp_token: { licence: ['vp'] } }),
    ).resolves.toBe('openid://ok')
    expect(http.postAuthorizationResponse.mock.calls[1][1]).toBe(
      `vp_token=${encodeURIComponent(JSON.stringify({ licence: ['vp'] }))}`,
    )
  })

  it('refuses to answer without a token, and reports a refusal or failure', async () => {
    await expect(OpenIdService.sendTokenResponse({ redirect_uri: 'https://auth/direct' })).rejects.toThrow(
      /^ERROR_AUTHORIZATION_RESPONSE\. /,
    )
    http.postAuthorizationResponse.mockResolvedValueOnce({
      status: 200,
      request: { responseURL: { error: 'access_denied', error_description: 'no+thanks' } },
    } as any)
    await expect(
      OpenIdService.sendTokenResponse({ redirect_uri: 'https://auth/direct', id_token: 'id.jwt' }),
    ).rejects.toThrow(/^ERROR_AUTHORIZATION_RESPONSE\. /)
    http.postAuthorizationResponse.mockRejectedValueOnce(new Error('offline'))
    await expect(
      OpenIdService.sendTokenResponse({ redirect_uri: 'https://auth/direct', id_token: 'id.jwt' }),
    ).rejects.toThrow(/^ERROR_AUTHORIZATION_RESPONSE\. /)
  })

  it('exchanges the code for a token, and reports why it could not', async () => {
    http.postTokenRequest.mockResolvedValueOnce({ access_token: 'access' })
    await expect(
      OpenIdService.sendTokenRequest({ grant_type: 'authorization_code', code: 'c' } as any, 'https://auth/token'),
    ).resolves.toEqual({ access_token: 'access' })
    expect(http.postTokenRequest).toHaveBeenCalledWith('https://auth/token', 'grant_type=authorization_code&code=c')

    http.postTokenRequest.mockRejectedValueOnce(refusal(400, { error: 'invalid_grant' }))
    await expect(OpenIdService.sendTokenRequest({} as any, 'https://auth/token')).rejects.toThrow(
      /^ERROR_SENDING_TOKEN_REQUEST\. /,
    )
    expect(console.warn).toHaveBeenCalledWith('[wallet] token request failed:', 'invalid_grant')
  })
})

describe('credential requests', () => {
  const issuer = { credential_endpoint: 'https://issuer.example/credential' } as any

  it('asks for one configuration with one key proof', async () => {
    http.postCredentialRequest.mockResolvedValueOnce({ credentials: [{ credential: 'vc' }] } as any)
    await OpenIdService.getCredentialRequest({
      accessToken: 'access',
      credentialConfigurationId: 'Licence',
      openIdCredentialIssuer: issuer,
      proof: 'proof.jwt',
    })
    expect(http.postCredentialRequest).toHaveBeenCalledWith(
      'https://issuer.example/credential',
      'access',
      JSON.stringify({ credential_configuration_id: 'Licence', proofs: { jwt: ['proof.jwt'] } }),
    )
  })

  it("keeps the issuer's error code with the message", async () => {
    http.postCredentialRequest.mockRejectedValueOnce(refusal(400, { error: 'invalid_nonce' }))
    await expect(
      OpenIdService.getCredentialRequest({
        accessToken: 'access',
        credentialConfigurationId: 'Licence',
        openIdCredentialIssuer: issuer,
        proof: 'proof.jwt',
      }),
    ).rejects.toEqual(
      expect.objectContaining({ code: 'invalid_nonce', message: expect.stringMatching(/^ERROR_CREDENTIAL\. /) }),
    )
  })

  it('asks for a deferred credential, and has nothing when that fails', async () => {
    http.postDeferredCredentialRequest.mockResolvedValueOnce({ credential: 'vc' } as any)
    await expect(
      OpenIdService.getDeferredCredentialRequest({
        transaction_id: 't',
        access_token: 'a',
        deferredEndpoint: 'https/d',
      }),
    ).resolves.toEqual({ credential: 'vc' })
    http.postDeferredCredentialRequest.mockRejectedValueOnce(new Error('offline'))
    await expect(
      OpenIdService.getDeferredCredentialRequest({
        transaction_id: 't',
        access_token: 'a',
        deferredEndpoint: 'https/d',
      }),
    ).resolves.toBeUndefined()
  })
})

describe('OpenID4VP', () => {
  const uri = 'openid4vp://?client_id=did:web:verifier&request_uri=https%3A%2F%2Fverifier%2Frequest%2F1'

  it('fetches the request object and verifies it against the client identifier', async () => {
    http.fetchRequestObject.mockResolvedValueOnce('  request.jwt \n')
    verify.mockResolvedValueOnce({ nonce: 'n' })
    await expect(OpenIdService.getPresentationRequest(uri)).resolves.toEqual({ nonce: 'n' })
    expect(http.fetchRequestObject).toHaveBeenCalledWith('https://verifier/request/1')
    expect(verify).toHaveBeenCalledWith('request.jwt', 'did:web:verifier')
  })

  it('refuses requests it cannot follow or trust', async () => {
    await expect(OpenIdService.getPresentationRequest('openid4vp://?client_id=x')).rejects.toThrow(
      'ERROR_PRESENTATION_OFFER',
    )
    await expect(OpenIdService.getPresentationRequest(`${uri}&request_uri_method=post`)).rejects.toThrow(
      'ERROR_UNSUPPORTED_REQUEST',
    )
    http.fetchRequestObject.mockRejectedValueOnce(new Error('offline'))
    await expect(OpenIdService.getPresentationRequest(uri)).rejects.toThrow(/^ERROR_PRESENTATION_OFFER\. /)
    http.fetchRequestObject.mockResolvedValueOnce('request.jwt')
    verify.mockRejectedValueOnce(new Error('bad signature'))
    await expect(OpenIdService.getPresentationRequest(uri)).rejects.toThrow('ERROR_REQUEST_OBJECT')
    expect(console.warn).toHaveBeenCalledWith('[wallet] presentation request refused:', 'bad signature')
  })

  it('posts the vp_token with the state, and says whether the verifier took it', async () => {
    const request = { response_uri: 'https://verifier/response', state: 's' } as any
    http.postPresentationResponse.mockResolvedValueOnce({ status: 200 } as any)
    await expect(OpenIdService.sendPresentationResponse({ request, vpToken: { licence: ['vp'] } })).resolves.toBe(true)
    expect(http.postPresentationResponse.mock.calls[0][1]).toBe(
      `vp_token=${encodeURIComponent(JSON.stringify({ licence: ['vp'] }))}&state=s`,
    )
    http.postPresentationResponse.mockResolvedValueOnce({ status: 302 } as any)
    await expect(OpenIdService.sendPresentationResponse({ request, vpToken: {} })).resolves.toBe(false)
  })

  it.each([
    ['the licence is SUSPENDED', 'PRESENTATION_REFUSED_SUSPENDED'],
    ['revoked', 'PRESENTATION_REFUSED_REVOKED'],
    ['Expired licence', 'PRESENTATION_REFUSED_EXPIRED'],
    ['', 'PRESENTATION_REFUSED'],
  ])('tells the holder why the verifier refused (%s)', async (reason, key) => {
    http.postPresentationResponse.mockRejectedValueOnce(refusal(400, { error_description: reason }))
    await expect(
      OpenIdService.sendPresentationResponse({ request: { response_uri: 'https://v/r' } as any, vpToken: {} }),
    ).rejects.toThrow(key)
  })

  it('describes a failure to reach the verifier', async () => {
    http.postPresentationResponse.mockRejectedValueOnce(new Error('Network Error'))
    await expect(
      OpenIdService.sendPresentationResponse({ request: { response_uri: 'https://v/r' } as any, vpToken: {} }),
    ).rejects.toThrow(Error)
  })

  it('tells the verifier the holder declined, when it can', async () => {
    await expect(
      OpenIdService.sendPresentationError({ request: { response_uri: '' } as any, error: 'access_denied' }),
    ).resolves.toBe(false)
    http.postPresentationResponse.mockResolvedValueOnce({ status: 200 } as any)
    await expect(
      OpenIdService.sendPresentationError({
        request: { response_uri: 'https://v/r', state: 's' },
        error: 'access_denied',
      }),
    ).resolves.toBe(true)
    expect(http.postPresentationResponse).toHaveBeenCalledWith('https://v/r', 'error=access_denied&state=s')
    http.postPresentationResponse.mockRejectedValueOnce(new Error('offline'))
    await expect(
      OpenIdService.sendPresentationError({ request: { response_uri: 'https://v/r' }, error: 'access_denied' }),
    ).resolves.toBe(false)
  })

  it('withdraws a presentation, also one the verifier no longer knows', async () => {
    http.postPresentationWithdrawal.mockResolvedValueOnce({ status: 200, data: {} } as any)
    await expect(OpenIdService.withdrawPresentation({ uri: 'https://v/w', nonce: 'n' })).resolves.toBe(true)
    expect(http.postPresentationWithdrawal).toHaveBeenCalledWith('https://v/w', 'nonce=n')
    http.postPresentationWithdrawal.mockResolvedValueOnce({
      status: 404,
      data: { error: 'unknown_presentation' },
    } as any)
    await expect(OpenIdService.withdrawPresentation({ uri: 'https://v/w', nonce: 'n' })).resolves.toBe(true)
    http.postPresentationWithdrawal.mockResolvedValueOnce({ status: 500, data: {} } as any)
    await expect(OpenIdService.withdrawPresentation({ uri: 'https://v/w', nonce: 'n' })).resolves.toBe(false)
    http.postPresentationWithdrawal.mockRejectedValueOnce(new Error('offline'))
    await expect(OpenIdService.withdrawPresentation({ uri: 'https://v/w', nonce: 'n' })).resolves.toBe(false)
  })
})

describe('parseQuery', () => {
  it('reads the parameters of an invocation URI, and none from anything else', () => {
    expect(parseQuery('openid4vp://?a=1&b=x%3Fy')).toEqual({ a: '1', b: 'x?y' })
    expect(parseQuery('openid4vp://authorize?x=1?2')).toEqual({ x: '1?2' })
    expect(parseQuery(undefined as any)).toEqual({})
  })
})
