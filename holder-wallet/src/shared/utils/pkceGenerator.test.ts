// PKCE for the authorization code flow: a verifier, and its SHA-256 challenge.
import { createHash } from 'crypto'
import { generateCodeVerifierAndChallenge, verifyPKCEChallenge } from './pkceGenerator'

const challengeOf = (verifier: string) => createHash('sha256').update(verifier).digest('base64url')

describe('PKCE', () => {
  it('makes a 128-character verifier and its S256 challenge', async () => {
    const { verifier, challenge } = await generateCodeVerifierAndChallenge()
    expect(verifier).toMatch(/^[A-Za-z0-9\-._~]{128}$/)
    expect(challenge).toBe(challengeOf(verifier))
  })

  it('checks a challenge against its verifier', async () => {
    const { verifier, challenge } = await generateCodeVerifierAndChallenge()
    expect(await verifyPKCEChallenge(challenge, verifier)).toBe(true)
    expect(await verifyPKCEChallenge(challenge, `${verifier}x`)).toBe(false)
  })
})
