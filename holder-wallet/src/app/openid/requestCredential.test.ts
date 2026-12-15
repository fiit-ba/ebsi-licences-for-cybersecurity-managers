// Collecting a licence with OpenID4VCI 1.0: with a pre-authorized code and its PIN,
// or through the authorization code flow, where the server asks for an ID token or a
// presentation first; the key proof and its nonce; and what is saved at the end.
import { base64url } from 'jose'
import OpenIdService from '@infrastructure/openid/OpenIdService'
import { saveCredential, saveDeferredCredential, savePresentation } from '@infrastructure/persistence/keychain'
import { signJWT } from '@infrastructure/crypto/jwt'
import { createTokenResponse } from '@infrastructure/openid/utils'
import RequestCredentialModal from '@features/credentials/components/RequestCredentialModal'
import RequestPreauthorizeUserPinModal from '@features/credentials/components/RequestPreauthorizeUserPinModal'
import { presentFor } from './issuePresentation'
import { offeredCredentials, requestCredential } from './requestCredential'

jest.mock('@infrastructure/openid/OpenIdService', () => ({
  __esModule: true,
  default: {
    sendTokenRequest: jest.fn(),
    sendAuthorizationRequest: jest.fn(),
    processTokenRequest: jest.fn(),
    sendTokenResponse: jest.fn(),
    getNonce: jest.fn(async () => 'nonce-1'),
    getCredentialRequest: jest.fn(),
  },
}))
jest.mock('@infrastructure/persistence/keychain', () => ({
  saveCredential: jest.fn(async () => undefined),
  saveDeferredCredential: jest.fn(async () => undefined),
  savePresentation: jest.fn(async () => undefined),
}))
jest.mock('@infrastructure/identity/binding/binding.service', () => ({
  bindingForIssuer: jest.fn(async () => ({ did: 'did:key:zBound', privateKey: '0x' + '11'.repeat(32) })),
}))
jest.mock('@infrastructure/crypto/jwt', () => ({ signJWT: jest.fn(async () => 'proof.jwt') }))
jest.mock('@infrastructure/openid/utils', () => ({
  ...jest.requireActual('@infrastructure/openid/utils'),
  createTokenResponse: jest.fn(async () => ({ signedToken: 'id.jwt', header: {} })),
}))
jest.mock('@shared/utils/pkceGenerator', () => ({
  generateCodeVerifierAndChallenge: jest.fn(async () => ({ verifier: 'verifier', challenge: 'challenge' })),
}))
jest.mock('./issuePresentation', () => ({ presentFor: jest.fn() }))
jest.mock('@features/credentials/components/RequestCredentialModal', () => 'RequestCredentialModal')
jest.mock('@features/credentials/components/RequestPreauthorizeUserPinModal', () => 'RequestPreauthorizeUserPinModal')

const service = OpenIdService as jest.Mocked<typeof OpenIdService>
const PRE = 'urn:ietf:params:oauth:grant-type:pre-authorized_code'
const jwt = (payload: unknown) =>
  `${base64url.encode('{"alg":"ES256"}')}.${base64url.encode(JSON.stringify(payload))}.c2ln`

const metadata = (overrides: Record<string, unknown> = {}) =>
  ({
    credential_issuer: 'https://issuer.example',
    credential_endpoint: 'https://issuer.example/credential',
    nonce_endpoint: 'https://issuer.example/nonce',
    deferred_credential_endpoint: 'https://issuer.example/deferred',
    credential_configurations_supported: {
      Licence: { format: 'jwt_vc_json', credential_definition: { type: ['VerifiableCredential', 'Licence'] } },
      Bare: { format: 'jwt_vc_json' },
    },
    ...overrides,
  }) as any
const configuration = {
  token_endpoint: 'https://auth.example/token',
  authorization_endpoint: 'https://auth.example/authorize',
} as any
const offer = (grants: Record<string, unknown>, ids = ['Licence']) =>
  ({ credential_issuer: 'https://issuer.example', credential_configuration_ids: ids, grants }) as any

/** The holder: chooses the first licence offered and types this PIN. */
const holder = (pin = '123456', choice?: (props: any) => void) => {
  const showModal = jest.fn((props: any) => {
    if (props.Component === RequestPreauthorizeUserPinModal) props.onAccept(pin)
    else (choice ?? ((given) => given.onAccept(given.modalProps.availableCredentials[0])))(props)
  })
  return { t: (key: string) => key, showModal } as any
}

beforeEach(() => {
  jest.clearAllMocks()
  service.sendTokenRequest.mockResolvedValue({ access_token: 'access' } as any)
  service.getCredentialRequest.mockResolvedValue({ credentials: [{ credential: 'licence.jwt' }] } as any)
})

describe('offeredCredentials', () => {
  it('lists the offered configurations the issuer describes, with their types', () => {
    expect(offeredCredentials(offer({}, ['Licence', 'Bare', 'Unknown']), metadata())).toEqual([
      expect.objectContaining({ id: 'Licence', types: ['VerifiableCredential', 'Licence'] }),
      expect.objectContaining({ id: 'Bare', types: ['Bare'] }),
    ])
    expect(offeredCredentials({} as any, metadata())).toEqual([])
  })
})

describe('with a pre-authorized code', () => {
  it('asks for the PIN, then for the licence, and saves it bound to the issuer', async () => {
    const modal = holder('654321')
    const grants = { [PRE]: { 'pre-authorized_code': 'code-1', tx_code: { length: 6, input_mode: 'numeric' } } }
    await expect(requestCredential(offer(grants), metadata(), configuration, modal)).resolves.toBe('SUCCESS')

    expect(modal.showModal.mock.calls[0][0].Component).toBe(RequestPreauthorizeUserPinModal)
    expect(modal.showModal.mock.calls[1][0].Component).toBe(RequestCredentialModal)
    expect(service.sendTokenRequest).toHaveBeenCalledWith(
      { grant_type: PRE, 'pre-authorized_code': 'code-1', tx_code: '654321' },
      'https://auth.example/token',
    )
    const proof = (signJWT as jest.Mock).mock.calls[0][0]
    expect(proof.header).toEqual({ typ: 'openid4vci-proof+jwt', kid: 'did:key:zBound' })
    expect(proof.payload).toEqual(expect.objectContaining({ aud: 'https://issuer.example', nonce: 'nonce-1' }))
    expect(proof.payload.iss).toBeUndefined()
    expect(service.getCredentialRequest).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: 'access', credentialConfigurationId: 'Licence', proof: 'proof.jwt' }),
    )
    expect(saveCredential).toHaveBeenCalledWith('licence.jwt', 'credential', { issuerUri: 'https://issuer.example' })
  })

  it('asks once more with a fresh nonce when the first went stale, and needs no nonce endpoint', async () => {
    service.getCredentialRequest
      .mockRejectedValueOnce(Object.assign(new Error('stale'), { code: 'invalid_nonce' }))
      .mockResolvedValueOnce({ credentials: [{ credential: 'licence.jwt' }] } as any)
    const grants = { [PRE]: { 'pre-authorized_code': 'code-1' } }
    await expect(
      requestCredential(offer(grants), metadata({ nonce_endpoint: undefined }), configuration, holder()),
    ).resolves.toBe('SUCCESS')
    expect(service.getCredentialRequest).toHaveBeenCalledTimes(2)
    expect(service.getNonce).not.toHaveBeenCalled()
    expect(service.sendTokenRequest.mock.calls[0][0]).not.toHaveProperty('tx_code')
  })

  it('stops on any other refusal of the credential request', async () => {
    service.getCredentialRequest.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'access_denied' }))
    const grants = { [PRE]: { 'pre-authorized_code': 'code-1' } }
    await expect(requestCredential(offer(grants), metadata(), configuration, holder())).rejects.toThrow('denied')
  })

  it.each([
    ['no code', { [PRE]: {} }, holder(), 'ERROR_PREAUTHORIZATION'],
    ['an empty PIN', { [PRE]: { 'pre-authorized_code': 'c', tx_code: {} } }, holder(''), 'ERROR_NO_PIN'],
  ])('refuses %s', async (_name, grants, modal, message) => {
    await expect(requestCredential(offer(grants), metadata(), configuration, modal)).rejects.toThrow(message)
  })

  it('stops when the holder cancels the PIN or the choice', async () => {
    const cancel = { t: (key: string) => key, showModal: jest.fn((props: any) => props.onCancel()) } as any
    const withPin = { [PRE]: { 'pre-authorized_code': 'c', tx_code: {} } }
    await expect(requestCredential(offer(withPin), metadata(), configuration, cancel)).rejects.toThrow('CANCEL')
    const without = { [PRE]: { 'pre-authorized_code': 'c' } }
    await expect(
      requestCredential(
        offer(without),
        metadata(),
        configuration,
        holder('1', (props) => props.onCancel()),
      ),
    ).rejects.toThrow('CANCEL')
  })

  it('reports a wrong PIN as no access token', async () => {
    service.sendTokenRequest.mockResolvedValueOnce({} as any)
    const grants = { [PRE]: { 'pre-authorized_code': 'c', tx_code: {} } }
    await expect(requestCredential(offer(grants), metadata(), configuration, holder())).rejects.toThrow(
      'ERROR_PREAUTHORIZATION_PIN',
    )
  })

  it('needs something offered that the issuer describes, and a translator', async () => {
    const grants = { [PRE]: { 'pre-authorized_code': 'c' } }
    await expect(requestCredential(offer(grants, ['Unknown']), metadata(), configuration, holder())).rejects.toThrow(
      'ERROR_CREDENTIAL_OFFER',
    )
    await expect(requestCredential(offer(grants), metadata(), configuration, {} as any)).rejects.toThrow(
      'Error translating',
    )
  })
})

describe('what the issuer answers', () => {
  const grants = { [PRE]: { 'pre-authorized_code': 'c' } }

  it('saves a deferred credential to collect later', async () => {
    service.getCredentialRequest.mockResolvedValueOnce({ transaction_id: 'tx-1' } as any)
    await expect(requestCredential(offer(grants), metadata(), configuration, holder())).resolves.toBe(
      'SUCCESS_DEFERRED',
    )
    expect(saveDeferredCredential).toHaveBeenCalledWith({
      transaction_id: 'tx-1',
      access_token: 'access',
      credential_endpoint: 'https://issuer.example/deferred',
      issuerUri: 'https://issuer.example',
    })
  })

  it('refuses a deferral without a deferred endpoint, and an answer without a credential', async () => {
    service.getCredentialRequest.mockResolvedValueOnce({ transaction_id: 'tx-1' } as any)
    await expect(
      requestCredential(offer(grants), metadata({ deferred_credential_endpoint: undefined }), configuration, holder()),
    ).rejects.toThrow('ERROR_CREDENTIAL_DEFERRED')
    service.getCredentialRequest.mockResolvedValueOnce({ credentials: [] } as any)
    await expect(requestCredential(offer(grants), metadata(), configuration, holder())).rejects.toThrow(
      'ERROR_CREDENTIAL',
    )
  })
})

describe('with the authorization code flow', () => {
  const grants = { authorization_code: { issuer_state: 'issuer-state' } }

  it('answers an ID token request, then exchanges the code', async () => {
    service.sendAuthorizationRequest.mockResolvedValueOnce({ response_type: 'id_token' } as any)
    service.processTokenRequest.mockResolvedValueOnce(jwt({ redirect_uri: 'https://auth/direct', state: 's' }))
    service.sendTokenResponse.mockResolvedValueOnce('openid://callback?code=abc&state=s')
    await expect(
      requestCredential(
        offer(grants),
        metadata({ authorization_servers: ['https://auth.example'] }),
        configuration,
        holder(),
      ),
    ).resolves.toBe('SUCCESS')

    expect(service.sendAuthorizationRequest).toHaveBeenCalledWith(
      expect.objectContaining({ issuerState: 'issuer-state', challenge: 'challenge', scope: ['openid'] }),
    )
    expect(createTokenResponse).toHaveBeenCalledWith(
      expect.objectContaining({ authorization_server: 'https://auth.example', subjectDid: 'did:key:zBound' }),
    )
    expect(service.sendTokenResponse).toHaveBeenCalledWith({
      redirect_uri: 'https://auth/direct',
      id_token: 'id.jwt',
      state: 's',
    })
    expect(service.sendTokenRequest).toHaveBeenCalledWith(
      {
        grant_type: 'authorization_code',
        redirect_uri: 'openid://callback',
        client_id: 'did:key:zBound',
        code: 'abc',
        code_verifier: 'verifier',
      },
      'https://auth.example/token',
    )
    expect((signJWT as jest.Mock).mock.calls[0][0].payload.iss).toBe('did:key:zBound')
  })

  it('presents licences when the server asks for them, and saves those presentations', async () => {
    const request = { dcql_query: { credentials: [{ id: 'licence' }] }, response_uri: 'https://auth/vp' }
    service.sendAuthorizationRequest.mockResolvedValueOnce({ response_type: 'vp_token' } as any)
    service.processTokenRequest.mockResolvedValueOnce(jwt(request))
    ;(presentFor as jest.Mock).mockResolvedValueOnce({ vpToken: { licence: ['vp'] }, presentations: ['vp1', 'vp2'] })
    service.sendTokenResponse.mockResolvedValueOnce('openid://callback?code=abc')
    await expect(
      requestCredential(offer(grants), metadata(), { ...configuration, scopes_supported: ['openid', 'x'] }, holder()),
    ).resolves.toBe('SUCCESS_PRESENTATION')
    expect((presentFor as jest.Mock).mock.calls[0][0]).toEqual(
      expect.objectContaining({ client_id: 'https://issuer.example' }),
    )
    expect(service.sendTokenResponse).toHaveBeenCalledWith({
      redirect_uri: 'https://auth/vp',
      vp_token: { licence: ['vp'] },
    })
    expect(savePresentation).toHaveBeenCalledTimes(2)
  })

  it('refuses a presentation request without a query, and a denied code', async () => {
    service.sendAuthorizationRequest.mockResolvedValue({ response_type: 'vp_token' } as any)
    service.processTokenRequest.mockResolvedValueOnce(jwt({ redirect_uri: 'https://auth/direct' }))
    await expect(requestCredential(offer(grants), metadata(), configuration, holder())).rejects.toThrow(
      'ERROR_INVALID_PRESENTATION_DEFINITION',
    )

    service.sendAuthorizationRequest.mockResolvedValue({ response_type: 'id_token' } as any)
    service.processTokenRequest.mockResolvedValueOnce(jwt({ redirect_uri: 'https://auth/direct' }))
    service.sendTokenResponse.mockResolvedValueOnce('openid://callback?code=access_denied')
    await expect(requestCredential(offer(grants), metadata(), configuration, holder())).rejects.toThrow(
      'ERROR_AUTHORIZATION_RESPONSE_CODE',
    )
    service.processTokenRequest.mockResolvedValueOnce(jwt({ redirect_uri: 'https://auth/direct' }))
    service.sendTokenResponse.mockResolvedValueOnce('openid://callback?state=s')
    await expect(requestCredential(offer(grants), metadata(), configuration, holder())).rejects.toThrow(
      'ERROR_AUTHORIZATION_RESPONSE_CODE',
    )
  })
})
