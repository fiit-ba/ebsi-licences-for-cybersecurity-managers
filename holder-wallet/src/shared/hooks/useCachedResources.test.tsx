// What the app loads before its first screen: fonts, the holder's language, the organization's
// profile and the licence schemas' names - and the first screen shows even when one fails.
import { act, renderHook } from '@testing-library/react-native'
import * as Font from 'expo-font'
import * as SplashScreen from 'expo-splash-screen'
import { restoreLanguage } from '@app/localization/Language'
import { restoreOrganization } from '@infrastructure/organization/OrganizationService'
import { keepSchemaNamesFresh, restoreSchemaNames } from '@infrastructure/credentials/schemaCatalog.repository'
import useCachedResources from './useCachedResources'

jest.mock('expo-font', () => ({ loadAsync: jest.fn(async () => undefined) }))
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn(async () => undefined),
  hideAsync: jest.fn(async () => undefined),
}))
jest.mock('@app/localization/Language', () => ({ restoreLanguage: jest.fn(async () => undefined) }))
jest.mock('@infrastructure/organization/OrganizationService', () => ({
  restoreOrganization: jest.fn(async () => undefined),
}))
jest.mock('@infrastructure/credentials/schemaCatalog.repository', () => ({
  restoreSchemaNames: jest.fn(async () => undefined),
  keepSchemaNamesFresh: jest.fn(),
}))

const load = async () => {
  const { result } = renderHook(() => useCachedResources())
  expect(result.current).toBe(false)
  for (let i = 0; i < 5; i++) await act(async () => undefined)
  return result.current
}

beforeEach(() => jest.clearAllMocks())

describe('starting the app', () => {
  it('loads everything in turn under the splash screen, then shows the app', async () => {
    expect(await load()).toBe(true)
    expect(SplashScreen.preventAutoHideAsync).toHaveBeenCalled()
    expect(Font.loadAsync).toHaveBeenCalled()
    expect(restoreLanguage).toHaveBeenCalled()
    expect(restoreOrganization).toHaveBeenCalled()
    expect(restoreSchemaNames).toHaveBeenCalled()
    expect(keepSchemaNamesFresh).toHaveBeenCalled()
    expect(SplashScreen.hideAsync).toHaveBeenCalled()
  })

  it('shows the app when something could not be loaded, and logs it', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})
    ;(restoreOrganization as jest.Mock).mockRejectedValueOnce(new Error('keychain'))
    expect(await load()).toBe(true)
    expect(error).toHaveBeenCalledWith(new Error('keychain'))
    expect(restoreSchemaNames).not.toHaveBeenCalled()
    expect(SplashScreen.hideAsync).toHaveBeenCalled()
    error.mockRestore()
  })
})
