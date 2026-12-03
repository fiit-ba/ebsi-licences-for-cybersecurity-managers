import { renderHook } from '@testing-library/react-native'
import { allowScreenCaptureAsync, preventScreenCaptureAsync } from 'expo-screen-capture'
import { useSecretScreen } from './useSecretScreen'

let mockFocus: () => () => void
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: () => () => void) => {
    mockFocus = effect
  },
}))

describe('a screen that shows the recovery phrase', () => {
  it('blocks screenshots only while it is in front', () => {
    renderHook(() => useSecretScreen('SecurityPhrase'))
    expect(preventScreenCaptureAsync).not.toHaveBeenCalled()
    const blur = mockFocus()
    expect(preventScreenCaptureAsync).toHaveBeenCalledWith('SecurityPhrase')
    expect(allowScreenCaptureAsync).not.toHaveBeenCalled()
    blur()
    expect(allowScreenCaptureAsync).toHaveBeenCalledWith('SecurityPhrase')
  })
})
