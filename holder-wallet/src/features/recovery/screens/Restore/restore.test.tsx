// Restoring a wallet from its security phrase: the phrase and PIN checks, the
// encrypted backup it brings back, replacing a wallet already on the phone, and
// what is said when the backup cannot be fetched.
import { Alert } from 'react-native'
import * as Network from 'expo-network'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { MessageContext } from '@app/context/UserMessage.context'
import LocalStorageService, { STORAGE_KEYS } from '@infrastructure/storage'
import { restoreWallet } from '@infrastructure/wallet/wallet.service'
import { downloadBackup, markBackupReady, mergeBackup } from '@infrastructure/backup'
import { setActiveProfile } from '@infrastructure/organization/OrganizationService'
import { WalletLock } from '@infrastructure/security/WalletLock'
import RestoreScreen from './RestoreScreen'
import RestoreConfig from './config'

// The app's bundler takes styled-components' React Native build (its package's
// "react-native" entry); Jest takes the web one, whose input the screen's native
// `styled(...)` cannot extend.
jest.mock('styled-components', () => jest.requireActual('styled-components/native'))

const mockEnsureDid = jest.fn(async () => true)
jest.mock('@shared/hooks/useEbsiDid', () => ({ __esModule: true, default: () => mockEnsureDid }))
jest.mock('@shared/hooks/useSecretScreen', () => ({ useSecretScreen: jest.fn() }))
jest.mock('expo-network', () => ({ getNetworkStateAsync: jest.fn() }))
jest.mock('@infrastructure/wallet/wallet.service', () => ({
  identityKeyOf: jest.fn(() => '0xidentity'),
  restoreWallet: jest.fn(async () => undefined),
}))
jest.mock('@infrastructure/backup/keys', () => ({ backupKeys: jest.fn(() => ({ keys: true })) }))
jest.mock('@infrastructure/backup', () => ({
  ...jest.requireActual('@infrastructure/backup'),
  downloadBackup: jest.fn(),
  markRestoring: jest.fn(async () => undefined),
  markBackupReady: jest.fn(async () => undefined),
  mergeBackup: jest.fn(async () => 3),
}))
jest.mock('@infrastructure/organization/OrganizationService', () => ({
  setActiveProfile: jest.fn(async () => undefined),
}))
jest.mock('@app/localization/i18n/describeError', () => ({ toUserMessage: (error: Error) => `(${error.message})` }))

const { BackupUnavailable } = jest.requireActual('@infrastructure/backup')
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const navigation = { reset: jest.fn(), goBack: jest.fn() }
const showMessage = jest.fn()

const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => undefined)
}
const open = () =>
  render(
    <MessageContext.Provider value={{ showMessage }}>
      <RestoreScreen {...({ navigation, route: {} } as any)} />
    </MessageContext.Provider>,
  )
const fill = (phrase = PHRASE, pin = '1234', secondPin = pin) => {
  fireEvent.changeText(screen.getByTestId('restore-phrase'), phrase)
  fireEvent.changeText(screen.getByTestId('restore-pin'), pin)
  fireEvent.changeText(screen.getByTestId('restore-second-pin'), secondPin)
}
const restore = async () => {
  fireEvent.press(screen.getByTestId('restore-button'))
  await flush()
}

beforeEach(async () => {
  jest.clearAllMocks()
  await LocalStorageService.clearAll()
  jest.mocked(downloadBackup).mockResolvedValue({ content: {}, version: 1 } as any)
  jest.mocked(Network.getNetworkStateAsync).mockResolvedValue({ isConnected: true, isInternetReachable: true } as any)
})

describe('the phrase and the PIN', () => {
  it('points at unknown words and at a phrase whose checksum fails', () => {
    open()
    fireEvent.changeText(screen.getByTestId('restore-phrase'), 'abandon abandn')
    expect(screen.getByText('UNKNOWN_WORDS')).toBeTruthy()
    fireEvent.changeText(screen.getByTestId('restore-phrase'), Array(12).fill('abandon').join(' '))
    expect(screen.getByText('INVALID_PHRASE')).toBeTruthy()
    expect(screen.getByTestId('restore-button')).toBeDisabled()
  })

  it('takes only digits, at least four, the same twice', () => {
    open()
    fill(PHRASE, '12a', '12')
    expect(screen.getByTestId('restore-pin').props.value).toBe('12')
    expect(screen.getByText('ERROR_PIN_LENGTH')).toBeTruthy()
    fill(PHRASE, '1234', '1235')
    expect(screen.getByText('ERROR_PIN_MATCH')).toBeTruthy()
    fill()
    expect(screen.queryByText('ERROR_PIN_MATCH')).toBeNull()
    expect(screen.getByTestId('restore-button')).toBeEnabled()
  })

  it('is a screen of its own', () => {
    expect(RestoreConfig.name).toBe('Restore')
  })

  it('goes back', () => {
    open()
    fireEvent.press(screen.getByText('GO_BACK'))
    expect(navigation.goBack).toHaveBeenCalled()
  })
})

describe('restoring', () => {
  it('restores the wallet and its licences from the backup, and opens it', async () => {
    open()
    fill(`  ${PHRASE.toUpperCase()} `)
    await restore()
    expect(restoreWallet).toHaveBeenCalledWith(`  ${PHRASE.toUpperCase()} `, '1234')
    expect(await LocalStorageService.getBool(STORAGE_KEYS.IS_WALLET_CREATED)).toBe(true)
    expect(setActiveProfile).toHaveBeenCalledWith('holder')
    expect(mergeBackup).toHaveBeenCalled()
    expect(markBackupReady).toHaveBeenCalled()
    expect(showMessage).toHaveBeenCalledWith({ content: 'RESTORED', type: 'success' })
    expect(navigation.reset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'Root' }] })
  })

  it('restores a wallet without a backup', async () => {
    jest.mocked(downloadBackup).mockResolvedValueOnce(null)
    open()
    fill()
    await restore()
    expect(mergeBackup).not.toHaveBeenCalled()
    expect(showMessage).toHaveBeenCalledWith({ content: 'RESTORED_NO_BACKUP', type: 'success' })
  })

  it('opens the sign-in screen when the app locked meanwhile', async () => {
    jest.mocked(restoreWallet).mockImplementationOnce(async () => WalletLock.lock())
    open()
    fill()
    await restore()
    expect(navigation.reset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'Login' }] })
  })

  it('stops when the wallet’s DID could not be set up', async () => {
    mockEnsureDid.mockResolvedValueOnce(false)
    open()
    fill()
    await restore()
    expect(mergeBackup).not.toHaveBeenCalled()
    expect(navigation.reset).not.toHaveBeenCalled()
  })

  it('asks before replacing the wallet on the phone', async () => {
    await LocalStorageService.storeBool(STORAGE_KEYS.IS_WALLET_CREATED, true)
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    open()
    fill()
    await restore()
    expect(restoreWallet).not.toHaveBeenCalled()
    const [title, , buttons] = alert.mock.calls[0]
    expect(title).toBe('REPLACE_TITLE')
    await act(async () => buttons![1].onPress!())
    await flush()
    expect(restoreWallet).toHaveBeenCalled()
    alert.mockRestore()
  })
})

describe('when restoring fails', () => {
  beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => undefined))
  afterEach(() => jest.restoreAllMocks())

  it('says the phone is offline, or that the backup is unavailable', async () => {
    jest.mocked(downloadBackup).mockRejectedValue(new BackupUnavailable('timeout'))
    jest.mocked(Network.getNetworkStateAsync).mockResolvedValueOnce({ isConnected: false } as any)
    open()
    fill()
    await restore()
    expect(showMessage).toHaveBeenLastCalledWith({ content: 'OFFLINE', type: 'error' })
    expect(restoreWallet).not.toHaveBeenCalled()

    jest.mocked(Network.getNetworkStateAsync).mockRejectedValueOnce(new Error('no module'))
    await restore()
    expect(showMessage).toHaveBeenLastCalledWith({ content: 'UNAVAILABLE', type: 'error' })
  })

  it('names an error it knows, and describes any other', async () => {
    jest.mocked(restoreWallet).mockRejectedValueOnce(new Error('INVALID_PHRASE'))
    open()
    fill()
    await restore()
    expect(showMessage).toHaveBeenLastCalledWith({ content: 'INVALID_PHRASE', type: 'error' })

    jest.mocked(restoreWallet).mockRejectedValueOnce(new Error('disk full'))
    await restore()
    expect(showMessage).toHaveBeenLastCalledWith({ content: 'ERROR (disk full)', type: 'error' })
    expect(screen.getByTestId('restore-button')).toBeEnabled()
  })
})
