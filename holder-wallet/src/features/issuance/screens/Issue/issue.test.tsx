// The organization's Issue tab: signing in, filling in a licence from the registry's
// schema, the checks made before it is sent, the offer shown afterwards, and the
// refusals the back-office can answer with.
import { Share } from 'react-native'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import * as Service from '@infrastructure/organization/OrganizationService'
import type { Offer, Organization, Scheme } from '@infrastructure/organization/OrganizationService'
import IssueScreen from './IssueScreen'

let mockToken: string | null = 'token'
let mockFocused = true
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => mockFocused,
}))
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}))
jest.mock('@infrastructure/organization/OrganizationService', () => {
  const actual = jest.requireActual('@infrastructure/organization/OrganizationService')
  return {
    ...actual,
    OrgSession: { token: () => mockToken, set: jest.fn(), clear: jest.fn() },
    currentOrganization: jest.fn(),
    licenceScheme: jest.fn(),
    signIn: jest.fn(),
    issueLicence: jest.fn(),
    addOrganizationLog: jest.fn(async () => undefined),
  }
})

const service = Service as jest.Mocked<typeof Service>
const { OrganizationError } = jest.requireActual('@infrastructure/organization/OrganizationService')

const organization: Organization = { username: 'org-user', organization: 'Org s.r.o.', accreditedUntil: null }
const scheme: Scheme = {
  organization: 'Org s.r.o.',
  schemas: [
    {
      credential_type: 'Licence',
      name: { sk: 'Licencia', en: 'Licence' },
      version: 2,
      fields: [
        { key: 'issuerName', kind: 'text', required: true, default: '', organization: true },
        { key: 'role', kind: 'text', required: true, default: 'CISO', fixed: true },
        {
          key: 'holderName',
          kind: 'text',
          required: true,
          default: '',
          label: { sk: 'Meno', en: 'Name' },
          hint: { sk: 'napr. Ján', en: 'e.g. John' },
        },
        { key: 'validFrom', kind: 'date', required: true, default: '', label: { sk: 'Platná od', en: 'Valid from' } },
        { key: 'trainingName', kind: 'text', required: false, default: '', hint: { sk: 'názov', en: 'name' } },
        {
          key: 'teachingHours',
          kind: 'integer',
          required: false,
          default: '',
          requires: ['trainingName'],
          hint: { sk: 'hodiny', en: 'hours' },
        },
        { key: 'trainingStart', kind: 'date', required: false, default: '1. 2. 2026' },
      ],
    },
    {
      credential_type: 'Other',
      name: { sk: '', en: '' },
      version: 1,
      fields: [
        { key: 'note', kind: 'text', required: false, default: 'x'.repeat(41), hint: { sk: 'pozn', en: 'note' } },
      ],
    },
  ],
}
const offer: Offer = {
  offerUri: 'openid-credential-offer://?credential_offer_uri=x',
  qr: 'data:image/png;base64,AA==',
  pin: '123456',
  expiresAt: '2026-12-15T12:00:00Z',
  credentialId: 'credential-1',
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => undefined)
}

const today = () => {
  const now = new Date()
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join(
    '-',
  )
}

const open = async () => {
  render(<IssueScreen {...({} as any)} />)
  await flush()
}

const fillRequired = async () => {
  fireEvent.changeText(screen.getByPlaceholderText('HOLDER_REFERENCE_PLACEHOLDER'), ' spis-1 ')
  fireEvent.changeText(screen.getByPlaceholderText('napr. Ján'), 'Ján Novák')
  fireEvent.press(screen.getByLabelText('Platná od'))
  fireEvent.press(screen.getByText('DATE_CONFIRM'))
  await flush()
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)
  mockToken = 'token'
  mockFocused = true
  service.currentOrganization.mockReturnValue(organization)
  service.licenceScheme.mockResolvedValue(scheme)
  service.issueLicence.mockResolvedValue(offer)
})

afterEach(() => jest.restoreAllMocks())

describe('the Issue tab', () => {
  it('shows nothing without an organization profile', async () => {
    service.currentOrganization.mockReturnValue(null)
    await open()
    expect(screen.toJSON()).toBeNull()
  })

  it('asks for the password first, then loads the schemes', async () => {
    mockToken = null
    service.signIn.mockImplementation(async () => {
      mockToken = 'token'
      return organization
    })
    await open()
    expect(screen.getByText('SIGN_IN_TITLE')).toBeTruthy()
    expect(service.licenceScheme).not.toHaveBeenCalled()
    fireEvent.changeText(screen.getByPlaceholderText('PASSWORD_PLACEHOLDER'), 'secret')
    fireEvent.press(screen.getByText('SIGN_IN'))
    await flush()
    expect(service.signIn).toHaveBeenCalledWith('org-user', 'secret')
    expect(service.licenceScheme).toHaveBeenCalled()
    expect(screen.getAllByText('Org s.r.o.').length).toBeGreaterThan(0)
  })

  it('shows why signing in failed', async () => {
    mockToken = null
    service.signIn.mockRejectedValue(new OrganizationError('ERROR_CREDENTIALS'))
    await open()
    fireEvent.changeText(screen.getByPlaceholderText('PASSWORD_PLACEHOLDER'), 'wrong')
    fireEvent.press(screen.getByText('SIGN_IN'))
    await flush()
    expect(screen.getByText('ERROR_CREDENTIALS')).toBeTruthy()
    expect(screen.getByText('SIGN_IN_TITLE')).toBeTruthy()
  })

  it('reports a scheme that cannot be loaded, and signs out when the session ended', async () => {
    service.licenceScheme.mockRejectedValue(new OrganizationError('ERROR_SIGNED_OUT'))
    await open()
    expect(screen.getByText('SIGN_IN_TITLE')).toBeTruthy()
    expect(screen.getByText('ERROR_SCHEME. ERROR_SIGNED_OUT')).toBeTruthy()
  })

  it('reports a failed scheme load and keeps the session otherwise', async () => {
    service.licenceScheme.mockRejectedValue(new Error('offline'))
    await open()
    expect(screen.queryByText('SIGN_IN_TITLE')).toBeNull()
    expect(screen.getByText(/^ERROR_SCHEME/)).toBeTruthy()
  })

  it('says when the organization may issue no kind of licence', async () => {
    service.licenceScheme.mockResolvedValue({ organization: 'Org s.r.o.', schemas: [] })
    await open()
    expect(screen.getByText('NO_SCHEMAS')).toBeTruthy()
  })

  it('names the end of a valid accreditation, and warns when it is near', async () => {
    service.currentOrganization.mockReturnValue({ ...organization, accreditedUntil: '2099-01-01T00:00:00Z' })
    await open()
    expect(screen.getByText('ACCREDITED_UNTIL')).toBeTruthy()
    screen.unmount()
    const soon = new Date(Date.now() + 5 * 86_400_000).toISOString()
    service.licenceScheme.mockResolvedValue({ ...scheme, accreditedUntil: soon, accreditationEnded: false })
    await open()
    expect(screen.getByText('ACCREDITATION_ENDING')).toBeTruthy()
  })

  it('refuses to issue once the accreditation ended', async () => {
    service.licenceScheme.mockResolvedValue({ ...scheme, accreditedUntil: '2026-01-01', accreditationEnded: true })
    await open()
    expect(screen.getByText('ACCREDITATION_EXPIRED_TITLE')).toBeTruthy()
    expect(screen.queryByText('ISSUE')).toBeNull()
  })

  it('flags required fields, then invalid ones, then a missing dependency', async () => {
    await open()
    fireEvent.press(screen.getByText('ISSUE'))
    await flush()
    expect(screen.getByText('FILL_REQUIRED')).toBeTruthy()
    expect(service.issueLicence).not.toHaveBeenCalled()

    await fillRequired()
    fireEvent.changeText(screen.getByPlaceholderText('hodiny'), '0')
    fireEvent.press(screen.getByText('ISSUE'))
    await flush()
    expect(screen.getByText('CHECK_FIELDS')).toBeTruthy()

    fireEvent.changeText(screen.getByPlaceholderText('hodiny'), '12 h')
    fireEvent.press(screen.getByText('ISSUE'))
    await flush()
    expect(screen.getByText('FILL_REQUIRED')).toBeTruthy()
    expect(service.issueLicence).not.toHaveBeenCalled()
  })

  it('issues a licence and shows its offer, its PIN and a way to share it', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as any)
    await open()
    await fillRequired()
    fireEvent.changeText(screen.getByPlaceholderText('názov'), 'Školenie')
    fireEvent.changeText(screen.getByPlaceholderText('hodiny'), '40')
    fireEvent.press(screen.getByText('ISSUE'))
    await flush()

    expect(service.issueLicence).toHaveBeenCalledWith(
      'spis-1',
      {
        issuerName: 'Org s.r.o.',
        role: 'CISO',
        holderName: 'Ján Novák',
        validFrom: today(),
        trainingName: 'Školenie',
        teachingHours: 40,
        trainingStart: '2026-02-01',
      },
      'Licence',
    )
    expect(screen.getByText('READY_TITLE')).toBeTruthy()
    expect(screen.getByText('123 456')).toBeTruthy()
    expect(activateKeepAwakeAsync).toHaveBeenCalled()
    expect(service.addOrganizationLog).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'credential-1',
        actionType: 'Licence issued',
        data: { kind: 'Licencia', type: 'Licence' },
      }),
    )

    fireEvent.press(screen.getByText('SHARE'))
    expect(share).toHaveBeenCalledWith({ message: 'SHARE_MESSAGE' })

    // The next licence keeps the training's numbers and clears what belonged to one holder.
    fireEvent.press(screen.getByText('ANOTHER'))
    await flush()
    expect(deactivateKeepAwake).toHaveBeenCalled()
    expect(screen.getByPlaceholderText('HOLDER_REFERENCE_PLACEHOLDER').props.value).toBe('')
    expect(screen.getByPlaceholderText('napr. Ján').props.value).toBe('')
    expect(screen.getByPlaceholderText('hodiny').props.value).toBe('40')
  })

  it('keeps the offer when its log entry cannot be saved', async () => {
    const warn = console.warn as jest.Mock
    service.addOrganizationLog.mockRejectedValue(new Error('disk full'))
    await open()
    await fillRequired()
    fireEvent.press(screen.getByText('ISSUE'))
    await flush()
    expect(screen.getByText('READY_TITLE')).toBeTruthy()
    expect(warn).toHaveBeenCalledWith('[wallet] the issuance was not recorded:', expect.any(Error))
  })

  it('shows an offer without a PIN', async () => {
    service.issueLicence.mockResolvedValue({ ...offer, pin: null })
    await open()
    await fillRequired()
    fireEvent.press(screen.getByText('ISSUE'))
    await flush()
    expect(screen.getByText('READY_TITLE')).toBeTruthy()
    expect(screen.queryByText('PIN')).toBeNull()
  })

  it('switches to another kind of licence and back', async () => {
    await open()
    expect(screen.getByText('KIND')).toBeTruthy()
    fireEvent.press(screen.getByText('Other'))
    await flush()
    expect(screen.getByPlaceholderText('pozn').props.value).toBe('x'.repeat(41))
    expect(screen.queryByPlaceholderText('napr. Ján')).toBeNull()
    // Choosing the kind already chosen changes nothing.
    fireEvent.press(screen.getByText('Other'))
    fireEvent.press(screen.getByText('Licencia'))
    await flush()
    expect(screen.getByPlaceholderText('napr. Ján')).toBeTruthy()
  })

  it('learns from a refusal that the accreditation ended', async () => {
    service.issueLicence.mockRejectedValue(
      new OrganizationError('ERROR_ACCREDITATION_EXPIRED', { until: '2026-12-01' }),
    )
    await open()
    await fillRequired()
    fireEvent.press(screen.getByText('ISSUE'))
    await flush()
    expect(screen.getByText('ACCREDITATION_EXPIRED_TITLE')).toBeTruthy()
  })

  it('returns to signing in when the session ended while issuing', async () => {
    service.issueLicence.mockRejectedValue(new OrganizationError('ERROR_SIGNED_OUT'))
    await open()
    await fillRequired()
    fireEvent.press(screen.getByText('ISSUE'))
    await flush()
    expect(screen.getByText('SIGN_IN_TITLE')).toBeTruthy()
  })

  it('flags the fields the back-office refused', async () => {
    service.issueLicence.mockRejectedValue(
      new OrganizationError('ERROR_MISSING_CLAIMS', { missing: ['holderName'], invalid: ['validFrom'] }),
    )
    await open()
    await fillRequired()
    fireEvent.press(screen.getByText('ISSUE'))
    await flush()
    expect(screen.getByText('ERROR. ERROR_MISSING_CLAIMS')).toBeTruthy()
    // Editing a flagged field clears its flag; the refusal stays until the next try.
    fireEvent.changeText(screen.getByPlaceholderText('napr. Ján'), 'Ján')
    expect(screen.getByText('ERROR. ERROR_MISSING_CLAIMS')).toBeTruthy()
  })

  it('reports an unexpected failure to issue', async () => {
    service.issueLicence.mockRejectedValue(new Error('network'))
    await open()
    await fillRequired()
    fireEvent.press(screen.getByText('ISSUE'))
    await flush()
    expect(screen.getByText(/^ERROR\. /)).toBeTruthy()
  })

  it('reloads the schemes when the tab gains focus again', async () => {
    mockFocused = false
    await open()
    expect(service.licenceScheme).not.toHaveBeenCalled()
    mockFocused = true
    screen.rerender(<IssueScreen {...({} as any)} />)
    await flush()
    expect(service.licenceScheme).toHaveBeenCalledTimes(1)
  })

  it('keeps the chosen kind when the schemes reload', async () => {
    await open()
    fireEvent.press(screen.getByText('Other'))
    await flush()
    mockFocused = false
    screen.rerender(<IssueScreen {...({} as any)} />)
    mockFocused = true
    screen.rerender(<IssueScreen {...({} as any)} />)
    await flush()
    expect(service.licenceScheme).toHaveBeenCalledTimes(2)
    expect(screen.getByPlaceholderText('pozn')).toBeTruthy()
  })
})
