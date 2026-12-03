import type { PresentationRequest } from './types'

export const hasResponseToken = (vpToken?: string, idToken?: string): boolean => Boolean(vpToken || idToken)

/**
 * Where a presentation may be withdrawn, as the signed request says. Only at the origin that gets
 * the presentation: the nonce sent there later is known to the wallet and that verifier alone.
 */
export const withdrawalUriOf = (
  request: Pick<PresentationRequest, 'response_uri' | 'presentation_withdrawal_uri'>,
): string | undefined => {
  const uri = request.presentation_withdrawal_uri
  if (typeof uri !== 'string' || !/^https?:\/\//.test(uri)) return undefined
  try {
    return new URL(uri).origin === new URL(request.response_uri).origin ? uri : undefined
  } catch {
    return undefined
  }
}
