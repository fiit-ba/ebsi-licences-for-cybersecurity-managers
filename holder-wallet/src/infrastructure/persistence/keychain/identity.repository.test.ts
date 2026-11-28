// A locked wallet has no PIN in its session: its identity key is not tried with an empty one.
import { SessionPin } from '@infrastructure/security/SessionPin'
import { encryptData } from '@infrastructure/crypto/legacyCrypto'
import { getPrivateKey } from './identity.repository'

const mockRead = jest.fn()
jest.mock('./keychain.adapter', () => ({
  readWallet: () => mockRead(),
  writeWallet: jest.fn(),
}))

describe('the identity key', () => {
  afterEach(() => SessionPin.clear())

  it('is not opened while the wallet is locked', async () => {
    mockRead.mockReset()
    SessionPin.clear()
    expect(await getPrivateKey()).toBeNull()
    expect(mockRead).not.toHaveBeenCalled()
  })

  it('opens with the session PIN', async () => {
    mockRead.mockResolvedValue({ encryptedPrivateKey: encryptData('0xkey', '258036') })
    SessionPin.set('258036')
    expect(await getPrivateKey()).toBe('0xkey')
  })
})
