import { useCallback } from 'react'
import { useFocusEffect } from '@react-navigation/native'
import { allowScreenCaptureAsync, preventScreenCaptureAsync } from 'expo-screen-capture'

/**
 * Keeps the recovery phrase out of screenshots, screen recordings and the list of recent apps while
 * the screen is in front. Not for as long as it is mounted: the navigator keeps a screen under the
 * next one, which would block the rest of the wallet too.
 * @param key - Names the screen, so that leaving one does not free another.
 */
export const useSecretScreen = (key: string): void => {
  useFocusEffect(
    useCallback(() => {
      preventScreenCaptureAsync(key).catch((error) =>
        console.warn('[wallet] screenshots could not be blocked:', error?.message ?? error),
      )
      return () => {
        allowScreenCaptureAsync(key).catch((error) =>
          console.warn('[wallet] screenshots could not be allowed again:', error?.message ?? error),
        )
      }
    }, [key]),
  )
}
