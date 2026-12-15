// The two questions an issuance can ask the holder: which of the issuer's credentials
// to request, and the PIN that a pre-authorized offer is protected with.
import { Keyboard, Platform, TextInput } from 'react-native'
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native'
import DropDownPicker from '@shared/components/DropDownPicker'
import { credentialTypeName } from '@shared/utils/labels'
import Header from '@shared/components/Header'
import RequestCredentialModal from './RequestCredentialModal'
import useRequestCredentialModal from './RequestCredentialModal/useRequestCredentialModal'
import RequestPreauthorizeUserPinModal from './RequestPreauthorizeUserPinModal'

const onAccept = jest.fn()
const onCancel = jest.fn()

beforeEach(() => jest.clearAllMocks())

describe('choosing the credential to request', () => {
  const credentials = [
    { types: ['VerifiableCredential', 'VerifiableAttestation', 'CybersecurityManagerLicence'] },
    { types: ['VerifiableCredential'] },
  ]
  const props = (trustedFramework = 'ebsi') =>
    ({
      modalProps: { trustedFramework, entity: 'CertOrg', availableCredentials: credentials },
      onAccept,
      onCancel,
    }) as any
  const chooser = (trustedFramework?: string) =>
    renderHook(() => useRequestCredentialModal(props(trustedFramework))).result

  it('names the issuer and its network, and lists the credential types', () => {
    render(<RequestCredentialModal {...props('epic')} />)
    expect(screen.getByText('ALASTRIA EPIC')).toBeTruthy()
    expect(screen.getByText('CertOrg')).toBeTruthy()
    const { items } = screen.UNSAFE_getByType(DropDownPicker).props
    expect(items.map(({ label }: { label: string }) => label)).toEqual([
      credentialTypeName('CybersecurityManagerLicence'),
      credentialTypeName('Neurčený typ'),
    ])
    fireEvent.press(screen.getByText('CANCEL'))
    expect(onCancel).toHaveBeenCalled()
  })

  it('requests the credential chosen', () => {
    const result = chooser()
    expect(result.current.credentialParams).toEqual({ ENTITY: 'CertOrg', NETWORK: 'EBSI' })
    act(() => result.current.setData(JSON.stringify(credentials[0])))
    expect(result.current.buttonText).toBe('REQUEST')
    result.current.accept()
    expect(onAccept).toHaveBeenCalledWith(credentials[0])
  })

  it('cancels when nothing was chosen, and ignores a choice it cannot read', () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    const result = chooser()
    result.current.accept()
    expect(onCancel).toHaveBeenCalledTimes(1)
    result.current.close()
    expect(onCancel).toHaveBeenCalledTimes(2)
    act(() => result.current.setData('{broken'))
    result.current.accept()
    expect(onAccept).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledWith('Error parsing data:', expect.any(SyntaxError))
    error.mockRestore()
  })
})

describe('the pre-authorized offer’s PIN', () => {
  const open = () => render(<RequestPreauthorizeUserPinModal {...({ modalProps: {}, onAccept, onCancel } as any)} />)
  const input = () => screen.UNSAFE_getByType(TextInput)

  it('takes digits only, and sends them', () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss')
    open()
    expect(screen.getByText('TITLE')).toBeTruthy()
    fireEvent.changeText(input(), '12a34')
    expect(input().props.value).toBe('1234')
    fireEvent.press(screen.getByText('REQUEST'))
    expect(dismiss).toHaveBeenCalled()
    expect(onAccept).toHaveBeenCalledWith('1234')
  })

  it('follows the focus and the keyboard, on Android and iOS', () => {
    const listeners: Record<string, () => void> = {}
    jest.spyOn(Keyboard, 'addListener').mockImplementation((event: any, listener: any) => {
      listeners[event] = listener
      return { remove: jest.fn() } as any
    })
    open()
    fireEvent(input(), 'focus')
    fireEvent(input(), 'blur')
    act(() => listeners[Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow']())
    act(() => listeners[Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide']())
    screen.unmount()

    const os = Platform.OS
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => (os === 'ios' ? 'android' : 'ios') })
    open()
    expect(Object.keys(listeners)).toHaveLength(4)
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os })
    jest.restoreAllMocks()
  })

  it('closes, and sends the PIN from the keyboard', () => {
    open()
    screen.UNSAFE_getByType(Header).props.onCancel()
    expect(onCancel).toHaveBeenCalled()
    fireEvent(input(), 'submitEditing')
    expect(onAccept).not.toHaveBeenCalled()
    fireEvent.changeText(input(), '5678')
    fireEvent(input(), 'submitEditing')
    expect(onAccept).toHaveBeenCalledWith('5678')
  })
})
