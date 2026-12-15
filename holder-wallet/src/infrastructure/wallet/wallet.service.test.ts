// Creating and restoring the wallet's identity: its phrase, its derivation path, the
// identity key encrypted under the PIN, and the session that opens with it.
import { decryptData } from '@infrastructure/crypto/legacyCrypto'
import { SessionPin } from '@infrastructure/security/SessionPin'
import { derivationPathFor } from '@domain/identity/recovery'
import { saveJWKKeys, setKeychainDataObject } from '@infrastructure/persistence/keychain'
import { identityPrivateKey } from './walletCrypto.adapter'
import { createEncryptedWallet, identityKeyOf, restoreWallet } from './wallet.service'

jest.mock('@infrastructure/persistence/keychain', () => ({
  setKeychainDataObject: jest.fn(async () => true),
  saveJWKKeys: jest.fn(async () => ({})),
}))
jest.mock('./walletCrypto.adapter', () => ({
  ...jest.requireActual('./walletCrypto.adapter'),
  identityPrivateKey: jest.fn(() => '0x' + '09'.repeat(32)),
}))

const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

beforeEach(() => {
  jest.clearAllMocks()
  SessionPin.clear()
})

describe('the wallet’s identity', () => {
  it('is created from a new phrase, encrypted under the PIN', async () => {
    const { mnemonicPhrase, derivationPath } = await createEncryptedWallet('1234')
    expect(derivationPath).toBe(derivationPathFor(mnemonicPhrase))
    expect(identityPrivateKey).toHaveBeenCalledWith(mnemonicPhrase, derivationPath)
    const [{ encryptedPrivateKey }] = jest.mocked(setKeychainDataObject).mock.calls[0] as any
    expect(decryptData(encryptedPrivateKey, '1234')).toBe('0x' + '09'.repeat(32))
    expect(SessionPin.get()).toBe('1234')
    expect(saveJWKKeys).toHaveBeenCalled()
  })

  it('is restored from its phrase, written as the holder typed it', async () => {
    await restoreWallet(`  ${PHRASE.toUpperCase()}  `, '5678')
    expect(identityPrivateKey).toHaveBeenCalledWith(PHRASE, derivationPathFor(PHRASE))
    expect(SessionPin.get()).toBe('5678')
    expect(identityKeyOf(PHRASE)).toBe('0x' + '09'.repeat(32))
  })

  it('refuses a phrase that is not one', async () => {
    await expect(restoreWallet('abandon about', '5678')).rejects.toThrow('RESTORE_INVALID_PHRASE')
    expect(() => identityKeyOf('abandon about')).toThrow('RESTORE_INVALID_PHRASE')
    expect(setKeychainDataObject).not.toHaveBeenCalled()
  })
})
