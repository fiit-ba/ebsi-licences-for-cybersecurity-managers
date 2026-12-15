// Reading what a scanned code or a redirect carries in its URL.
import { convertUriToObject, extractCredentialOfferUri, processAuthorizationResponse } from './url'

describe('convertUriToObject', () => {
  it('reads query parameters, nested objects and arrays', () => {
    expect(
      convertUriToObject('openid://?state=s&a[b]=1&list[0]=x&list[1]=y&deep[0][name]=n&encoded=%7B%22k%22%3A1%7D'),
    ).toEqual({ state: 's', a: { b: '1' }, list: ['x', 'y'], deep: [{ name: 'n' }], encoded: '{"k":1}' })
  })

  it('splits where it is told to', () => {
    expect(convertUriToObject('openid://#a=1;b=2', { startParamToken: '#', splitParamToken: ';' })).toEqual({
      a: '1',
      b: '2',
    })
  })
})

describe('extractCredentialOfferUri', () => {
  it('finds the offer in a scanned code, over https or the development stack’s http', () => {
    expect(
      extractCredentialOfferUri(
        'openid-credential-offer://?credential_offer_uri=https%3A%2F%2Fissuer.example%2Foffer%2F1',
      ),
    ).toBe('https://issuer.example/offer/1')
    expect(extractCredentialOfferUri('offer: http://192.168.1.5:8000/offer/2 thanks')).toBe(
      'http://192.168.1.5:8000/offer/2',
    )
  })

  it('reports a code without an offer', () => {
    expect(() => extractCredentialOfferUri('hello')).toThrow('ERROR_NO_OFFER_IN_QR')
  })
})

describe('processAuthorizationResponse', () => {
  it('reads the code and the state of a redirect', () => {
    expect(processAuthorizationResponse('openid://cb?code=abc&state=xyz&other=1')).toEqual({
      code: 'abc',
      state: 'xyz',
    })
    expect(processAuthorizationResponse('openid://cb?code=&state')).toEqual({ code: '', state: '' })
    expect(processAuthorizationResponse('openid://cb')).toEqual({ code: '', state: '' })
  })
})
