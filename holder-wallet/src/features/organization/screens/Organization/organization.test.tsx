// Creating the organization's profile: signing in or registering with an invitation,
// the accreditation shown afterwards, and the profile's own PIN.
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import * as Service from '@infrastructure/organization/OrganizationService'
import { isBackofficeConfigured } from '@infrastructure/config/Backoffice'
import { WalletLock } from '@infrastructure/security/WalletLock'
import OrganizationScreen from './OrganizationScreen'
import OrganizationConfig from './config'

jest.mock('@infrastructure/config/Backoffice', () => ({
  ...jest.requireActual('@infrastructure/config/Backoffice'),
  isBackofficeConfigured: jest.fn(() => true),
}))
jest.mock('@infrastructure/organization/OrganizationService', () => ({
  ...jest.requireActual('@infrastructure/organization/OrganizationService'),
  register: jest.fn(async () => undefined),
  signIn: jest.fn(),
  setPendingOrganization: jest.fn(),
  createOrganizationProfile: jest.fn(async () => undefined),
}))

const service = Service as jest.Mocked<typeof Service>
const { OrganizationError } = jest.requireActual('@infrastructure/organization/OrganizationService')
const organization = { username: 'org-user', organization: 'Org s.r.o.', accreditedUntil: null }
const navigation = { setOptions: jest.fn(), reset: jest.fn() }

const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => undefined)
}
const fields = () => screen.getAllByTestId('text-input-outlined')
const open = () => render(<OrganizationScreen {...({ navigation, route: {} } as any)} />)

const signIn = async (account: object = organization) => {
  service.signIn.mockResolvedValueOnce(account as any)
  open()
  fireEvent.changeText(fields()[0], ' org-user ')
  fireEvent.changeText(fields()[1], 'secret')
  fireEvent.press(screen.getByText('SIGN_IN'))
  await flush()
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(isBackofficeConfigured).mockReturnValue(true)
})

describe('signing in', () => {
  it('sets the header, with a language switch', () => {
    open()
    const options = navigation.setOptions.mock.calls[0][0]
    expect(options.headerTitle).toBe('TITLE')
    expect(options.headerRight()).toBeTruthy()
    expect((OrganizationConfig.options as { headerTitle: string }).headerTitle).toBe('TITLE')
  })

  it('signs in with the account, then asks for the profile’s PIN', async () => {
    await signIn()
    expect(service.register).not.toHaveBeenCalled()
    expect(service.signIn).toHaveBeenCalledWith('org-user', 'secret')
    expect(service.setPendingOrganization).toHaveBeenCalledWith(organization)
    expect(screen.getByText('Org s.r.o.')).toBeTruthy()
    expect(screen.getByText('PIN_TITLE')).toBeTruthy()
  })

  it('asks for every field, and refuses without a back office', async () => {
    open()
    fireEvent.press(screen.getByText('SIGN_IN'))
    expect(screen.getByText('FILL_ALL')).toBeTruthy()

    jest.mocked(isBackofficeConfigured).mockReturnValue(false)
    fireEvent.press(screen.getByText('SIGN_IN'))
    expect(screen.getByText('NOT_CONFIGURED')).toBeTruthy()
    expect(service.signIn).not.toHaveBeenCalled()
  })

  it('shows why signing in failed', async () => {
    service.signIn.mockRejectedValueOnce(new OrganizationError('ERROR_CREDENTIALS'))
    open()
    fireEvent.changeText(fields()[0], 'org-user')
    fireEvent.changeText(fields()[1], 'wrong')
    fireEvent.press(screen.getByText('SIGN_IN'))
    await flush()
    expect(screen.getByText('ERROR_CREDENTIALS')).toBeTruthy()
    expect(screen.queryByText('PIN_TITLE')).toBeNull()
  })
})

describe('registering', () => {
  const switchToRegister = () => {
    open()
    fireEvent.press(screen.getByText('TAB_REGISTER'))
    expect(screen.getByText('REGISTER_HINT')).toBeTruthy()
  }

  it('registers with the invitation, then signs in', async () => {
    service.signIn.mockResolvedValueOnce(organization as any)
    switchToRegister()
    fireEvent.changeText(fields()[0], ' abcd-efgh-ijkl ')
    fireEvent.changeText(fields()[1], 'org-user')
    fireEvent.changeText(fields()[2], 'secret')
    fireEvent.changeText(fields()[3], 'secret')
    fireEvent.press(screen.getByText('REGISTER'))
    await flush()
    expect(service.register).toHaveBeenCalledWith('abcd-efgh-ijkl', 'org-user', 'secret')
    expect(service.signIn).toHaveBeenCalledWith('org-user', 'secret')
  })

  it('needs every field and the same password twice', () => {
    switchToRegister()
    fireEvent.changeText(fields()[1], 'org-user')
    fireEvent.changeText(fields()[2], 'secret')
    fireEvent.press(screen.getByText('REGISTER'))
    expect(screen.getByText('FILL_ALL')).toBeTruthy()

    fireEvent.changeText(fields()[0], 'abcd')
    fireEvent.changeText(fields()[3], 'other')
    fireEvent.press(screen.getByText('REGISTER'))
    expect(screen.getByText('PASSWORDS_DIFFER')).toBeTruthy()
    expect(service.register).not.toHaveBeenCalled()

    // Switching back clears the error.
    fireEvent.press(screen.getByText('TAB_SIGN_IN'))
    expect(screen.queryByText('PASSWORDS_DIFFER')).toBeNull()
  })
})

describe('the accreditation', () => {
  it('names its end, or that it ended', async () => {
    await signIn({ ...organization, accreditedUntil: '2099-01-01T00:00:00Z' })
    expect(screen.getByText('ACCREDITED_UNTIL')).toBeTruthy()
    screen.unmount()

    await signIn({ ...organization, accreditedUntil: '2026-01-01T00:00:00Z', accreditationEnded: true })
    expect(screen.getByText('ACCREDITATION_ENDED')).toBeTruthy()
    screen.unmount()

    await signIn({ ...organization, accreditedUntil: null, accreditationEnded: true })
    expect(screen.getByText('ACCREDITATION_ENDED_UNDATED')).toBeTruthy()
  })
})

describe('the profile’s PIN', () => {
  const enterPins = (pin: string, pin2: string) => {
    fireEvent.changeText(fields()[0], pin)
    fireEvent.changeText(fields()[1], pin2)
    fireEvent.press(screen.getByText('CREATE_PROFILE'))
  }

  it('takes only digits, at least four, the same twice', async () => {
    await signIn()
    enterPins('12a', '12')
    expect(fields()[0].props.value).toBe('12')
    expect(screen.getByText('PIN_SHORT')).toBeTruthy()
    enterPins('1234', '1235')
    expect(screen.getByText('PINS_DIFFER')).toBeTruthy()
    expect(service.createOrganizationProfile).not.toHaveBeenCalled()
  })

  it('creates the profile and opens it', async () => {
    await signIn()
    enterPins('1234', '1234')
    await flush()
    expect(service.createOrganizationProfile).toHaveBeenCalledWith('1234')
    expect(navigation.reset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'Root' }] })
  })

  it('opens the sign-in screen when the app locked meanwhile', async () => {
    await signIn()
    service.createOrganizationProfile.mockImplementationOnce(async () => {
      WalletLock.lock()
      return organization
    })
    enterPins('1234', '1234')
    await flush()
    expect(navigation.reset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'Login' }] })
  })

  it('shows why the profile could not be created', async () => {
    await signIn()
    service.createOrganizationProfile.mockRejectedValueOnce(new OrganizationError('ERROR_SIGNED_OUT'))
    enterPins('1234', '1234')
    await flush()
    expect(screen.getByText('ERROR_SIGNED_OUT')).toBeTruthy()
    expect(navigation.reset).not.toHaveBeenCalled()
  })
})
