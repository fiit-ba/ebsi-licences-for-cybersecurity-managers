// An OpenID4VP request in the wallet: which licences answer the verifier's DCQL
// query, which of them can be presented now (their status, validity), choosing
// them, choosing what of each to share, and the answer handed back.
import { TouchableOpacity } from 'react-native'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { getCredentialsList, markItemStatus } from '@infrastructure/persistence/keychain'
import { currentStoredStatus } from '@infrastructure/openid/checkRevocation'
import { optionalAttributes } from '@domain/credentials/sdJwt'
import { licenceToken, storedLicence } from '@shared/testing/licences'
import RequestPresentationModal from './RequestPresentationModal'

jest.mock('@infrastructure/persistence/keychain', () => ({
  getCredentialsList: jest.fn(),
  markItemStatus: jest.fn(async () => undefined),
}))
jest.mock('@infrastructure/openid/checkRevocation', () => ({ currentStoredStatus: jest.fn() }))

const listOf = getCredentialsList as jest.Mock
const statusOf = currentStoredStatus as jest.Mock

const TYPE = 'CybersecurityManagerLicence'
const claim = (name: string) => ({ id: name, path: ['credentialSubject', name] })
const REQUIRED = ['holderName', 'trainingName']
const ALL = [...REQUIRED, 'teachingHours']
const QUERY = {
  id: 'licence',
  format: 'jwt_vc_json',
  meta: { type_values: [[TYPE]] },
  claims: ALL.map(claim),
  claim_sets: [ALL, REQUIRED],
}
const ATTRIBUTES = { holderName: 'Ján Novák', trainingName: 'Kurz', teachingHours: 40 }
const now = Math.floor(Date.now() / 1000)

const token = (number: string, payload: Record<string, unknown> = {}) =>
  licenceToken({ subject: { licenceNumber: number }, optional: ATTRIBUTES, payload })

const usable = token('SK-1')
const tokens: Record<string, string> = {
  usable,
  unverified: token('SK-2'),
  suspended: token('SK-3'),
  revoked: token('SK-4'),
  expired: token('SK-5', { exp: now - 60 }),
  early: token('SK-6', { nbf: now + 3600 }),
}

const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => undefined)
}

const open = async (modalProps: Record<string, unknown> = {}) => {
  const onAccept = jest.fn()
  const onCancel = jest.fn()
  render(
    <RequestPresentationModal
      isVisible
      modalProps={{ dcqlQuery: { credentials: [QUERY] }, withdrawable: true, ...modalProps }}
      onAccept={onAccept}
      onCancel={onCancel}
    />,
  )
  await flush()
  return { onAccept, onCancel }
}

const proceed = async () => {
  fireEvent.press(screen.getByText(/^REQUEST/))
  await flush()
}

beforeEach(() => {
  jest.clearAllMocks()
  listOf.mockResolvedValue([
    storedLicence(tokens.usable, { id: 'usable', timestamp: new Date(1) }),
    storedLicence(tokens.unverified, { id: 'unverified' }),
    storedLicence(tokens.suspended, { id: 'suspended', timestamp: new Date(3) }),
    storedLicence(tokens.revoked, { id: 'revoked', status: 'Revoked' as any }),
    storedLicence(tokens.expired, { id: 'expired' }),
    storedLicence(tokens.early, { id: 'early' }),
    storedLicence(licenceToken({ vc: { type: ['VerifiableCredential', 'Other'] } }), { id: 'other' }),
    storedLicence('not a token', { id: 'broken' }),
  ])
  statusOf.mockImplementation(async (given: string) =>
    given === tokens.unverified ? null : given === tokens.suspended ? 'Suspended' : 'Active',
  )
})

describe('an OpenID4VP request', () => {
  it('explains the request first, and whether the verifier lets access be withdrawn', async () => {
    await open()
    expect(screen.getByText('DESCRIPTION WITHDRAWABLE')).toBeTruthy()
    expect(screen.getByText('REQUEST_CONTINUE')).toBeTruthy()
    screen.unmount()
    await open({ withdrawable: false })
    expect(screen.getByText('DESCRIPTION NOT_WITHDRAWABLE')).toBeTruthy()
  })

  it('lists the licences that answer, the presentable first, each with why it cannot be', async () => {
    await open()
    await proceed()
    expect(screen.getByText('SELECT_ONE')).toBeTruthy()
    expect(statusOf).toHaveBeenCalledTimes(5) // not for the revoked licence: its status does not change
    expect(markItemStatus).toHaveBeenCalledWith(new Date(3), 'credential', 'Suspended')
    expect(screen.getByText('STATUS_UNVERIFIED')).toBeTruthy()
    expect(screen.getByText('STATUS_SUSPENDED')).toBeTruthy()
    expect(screen.getByText('STATUS_REVOKED')).toBeTruthy()
    expect(screen.getByText('STATUS_EXPIRED')).toBeTruthy()
    expect(screen.getByText('STATUS_NOT_YET')).toBeTruthy()
    expect(screen.queryByLabelText(/Other/)).toBeNull()
    expect(screen.queryByText('NONE_USABLE')).toBeNull()
  })

  it('shares the chosen combination of attributes of the chosen licence', async () => {
    const { onAccept } = await open()
    await proceed()
    fireEvent.press(screen.getByLabelText(/SK-1/))
    await flush()
    expect(screen.getByText('REQUEST_CONTINUE')).toBeTruthy()
    await proceed()
    expect(screen.getByText('FIELDS_DESCRIPTION')).toBeTruthy()
    expect(screen.getByText('OPTION_ALL')).toBeTruthy()
    fireEvent.press(screen.getByText('OPTION_REQUIRED'))
    await flush()
    expect(screen.getByText('REQUEST')).toBeTruthy()
    await proceed()
    expect(onAccept).toHaveBeenCalledTimes(1)
    const [answer] = onAccept.mock.calls[0][0]
    expect(answer.queryId).toBe('licence')
    expect(optionalAttributes(answer.credential).sort()).toEqual(['holderName', 'trainingName'])
  })

  it('shares at once when every combination has the same attributes', async () => {
    const { onAccept } = await open({ dcqlQuery: { credentials: [{ ...QUERY, claim_sets: [REQUIRED] }] } })
    await proceed()
    fireEvent.press(screen.getByLabelText(/SK-1/))
    await flush()
    expect(screen.getByText('REQUEST')).toBeTruthy()
    await proceed()
    expect(optionalAttributes(onAccept.mock.calls[0][0][0].credential).sort()).toEqual(REQUIRED)
  })

  it('asks for as many licences as the verifier has credential queries', async () => {
    await open({ dcqlQuery: { credentials: [QUERY, { ...QUERY, id: 'second' }] } })
    await proceed()
    expect(screen.getByText('SELECT_CREDENTIAL_DESCRIPTION')).toBeTruthy()
  })

  it('says when no licence can be presented now', async () => {
    statusOf.mockResolvedValue('Suspended')
    listOf.mockResolvedValue([storedLicence(tokens.suspended, { id: 'suspended' })])
    await open()
    await proceed()
    expect(screen.getByText('NONE_USABLE')).toBeTruthy()
  })

  it('shows the empty state when no licence answers the query', async () => {
    listOf.mockResolvedValue([])
    await open({ dcqlQuery: undefined })
    await proceed()
    expect(screen.getByText('CREDENTIALS_EMPTY_STATE')).toBeTruthy()
  })

  it('waits for the statuses before the licences can be chosen', async () => {
    statusOf.mockImplementation(() => new Promise(() => undefined))
    await open()
    await proceed()
    expect(screen.getByText('CHECKING')).toBeTruthy()
  })

  it('closes when the holder cancels', async () => {
    const { onCancel } = await open()
    fireEvent.press(screen.UNSAFE_getAllByType(TouchableOpacity)[0])
    expect(onCancel).toHaveBeenCalled()
  })
})
