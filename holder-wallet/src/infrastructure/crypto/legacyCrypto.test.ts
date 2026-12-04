// The wallet's identity key is encrypted with the holder's PIN, and a PIN is checked by trying
// it: a wrong one is an ordinary answer, never logged as an error.
import { decryptData, encryptData } from './legacyCrypto'

describe('opening data encrypted with a PIN', () => {
  it('opens it with the right PIN', () => {
    expect(decryptData(encryptData('0xsecret', '258036'), '258036')).toBe('0xsecret')
  })

  it('answers undefined for a wrong PIN, without an error', () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})
    expect(decryptData(encryptData('0xsecret', '258036'), '111111')).toBeUndefined()
    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  })
})
