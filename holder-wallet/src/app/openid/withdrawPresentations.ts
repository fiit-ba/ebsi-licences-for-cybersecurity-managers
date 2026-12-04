// Withdrawing what was presented. A verifier that takes a withdrawal names the address in its
// signed request (presentation_withdrawal_uri, not part of OpenID4VP): it gets the request's
// nonce, which only this wallet and that verifier know, erases the disclosed data and tells its
// user. A presentation is withdrawn here only once its verifier holds the data no more.
import { decodeJwt } from 'jose'
import OpenIdService from '@infrastructure/openid/OpenIdService'
import { getPresentationList, revokePresentations } from '@infrastructure/persistence/keychain'
import type { PresentationData } from '@infrastructure/openid/types'

/** The presentations by their timestamp, which the list selects them by. */
export type Withdrawal = {
  withdrawn: string[]
  /** The verifier could not be told: worth trying again. */
  failed: string[]
  /** The verifier takes no withdrawal from a wallet. */
  unsupported: string[]
}

const nonceOf = ({ credential }: PresentationData): string | undefined => {
  try {
    const { nonce } = decodeJwt(String(credential))
    return typeof nonce === 'string' && nonce ? nonce : undefined
  } catch {
    return undefined
  }
}

/** Withdraw the selected presentations, and any other given in the same answer as one of them. */
export const withdrawPresentations = async (selected: string[]): Promise<Withdrawal> => {
  const answers = new Map<string, { uri: string; nonce: string; items: string[] }>()
  const unsupported: string[] = []
  for (const presentation of await getPresentationList()) {
    const item = String(presentation.timestamp)
    const nonce = nonceOf(presentation)
    const uri = presentation.withdrawalUri
    if (uri && nonce) {
      const key = `${uri} ${nonce}`
      const answer = answers.get(key) ?? { uri, nonce, items: [] }
      answers.set(key, { ...answer, items: [...answer.items, item] })
    } else if (selected.includes(item)) unsupported.push(item)
  }
  const told = await Promise.all(
    [...answers.values()]
      .filter(({ items }) => items.some((item) => selected.includes(item)))
      .map(async ({ uri, nonce, items }) => ({
        items,
        done: await OpenIdService.withdrawPresentation({ uri, nonce }),
      })),
  )
  return {
    withdrawn: await revokePresentations(told.filter(({ done }) => done).flatMap(({ items }) => items)),
    failed: told
      .filter(({ done }) => !done)
      .flatMap(({ items }) => items)
      .filter((item) => selected.includes(item)),
    unsupported,
  }
}
