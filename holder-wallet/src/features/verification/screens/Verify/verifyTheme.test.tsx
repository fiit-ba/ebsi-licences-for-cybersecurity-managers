import { fireEvent, render } from '@testing-library/react-native'
import { Button } from 'react-native-paper'
import VerifyScreenView from '@features/verification/screens/Verify/VerifyScreenView'
import { VerifyScreenViewProps } from '@features/verification/screens/Verify/screen.types'
import { VerificationRequest } from '@infrastructure/verifier/verifier.types'

const violet = '#6D28D9'

const props: VerifyScreenViewProps = {
  phase: {
    kind: 'waiting',
    request: {
      state: 'request-state',
      qr: 'data:image/png;base64,AA==',
    } as VerificationRequest,
    expiresAt: '16:31',
  },
  qrSide: 280,
  primaryColor: violet,
  warningColor: '#B45309',
  errorColor: '#C62828',
  recordNote: '',
  labels: {
    offlineScan: 'Scan holder QR',
    offlineHint: 'Direct verification',
    connecting: 'Connecting',
    intro: 'Ask the holder to scan',
    qr: 'Verification QR',
    waiting: 'Waiting',
    newRequest: 'New request',
    expired: 'Expired',
    declined: 'The holder declined',
    retry: 'Retry',
    retryService: 'Retry the request QR',
    serviceRequest: 'Request QR via the service',
    serviceHint: 'Needs the verification service',
    verifyAnother: 'Verify another',
    choose: 'Which license?',
    retired: 'No longer issued',
  },
  choices: [
    { type: 'CybersecurityManagerLicence', name: 'Cybersecurity manager', retired: false },
    { type: 'OldLicence', name: 'Old licence', retired: true },
  ],
  choose: jest.fn(),
  start: jest.fn(async () => undefined),
  retry: jest.fn(),
  openOfflineScanner: jest.fn(),
}

describe('<VerifyScreenView /> organization accent', () => {
  it('applies the active profile accent to every verification action', () => {
    const screen = render(<VerifyScreenView {...props} />)
    const buttons = screen.UNSAFE_getAllByType(Button)

    expect(buttons).toHaveLength(2)
    expect(buttons.every((button) => button.props.buttonColor === violet)).toBe(true)
  })
})

describe('<VerifyScreenView /> verifying without the server', () => {
  const phases: VerifyScreenViewProps['phase'][] = [
    { kind: 'idle' },
    { kind: 'starting' },
    { kind: 'error', message: 'The request could not be created. The server is unreachable.' },
    { kind: 'unavailable', message: 'The verification service cannot be reached.' },
    { kind: 'expired' },
  ]

  it.each(phases)("offers scanning the holder's QR code while $kind", (phase) => {
    const openOfflineScanner = jest.fn()
    const screen = render(<VerifyScreenView {...props} phase={phase} openOfflineScanner={openOfflineScanner} />)
    fireEvent.press(screen.getByText('Scan holder QR'))
    expect(openOfflineScanner).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Direct verification')).toBeTruthy()
  })

  it('says what it waits for while reaching the verification service', () => {
    const screen = render(<VerifyScreenView {...props} phase={{ kind: 'starting' }} />)
    expect(screen.getByText('Connecting')).toBeTruthy()
  })
})

describe('<VerifyScreenView /> opened', () => {
  it('leads with verifying without the server and asks the service only on request', () => {
    const start = jest.fn(async () => undefined)
    const screen = render(<VerifyScreenView {...props} phase={{ kind: 'idle' }} start={start} />)
    const labels = screen.UNSAFE_getAllByType(Button).map((button) => button.props.children)
    expect(labels).toEqual(['Scan holder QR', 'Request QR via the service'])
    expect(screen.queryByText('Connecting')).toBeNull()
    expect(start).not.toHaveBeenCalled()
    fireEvent.press(screen.getByText('Request QR via the service'))
    expect(start).toHaveBeenCalledTimes(1)
  })
})

describe('<VerifyScreenView /> without the verification service', () => {
  it('points to the scan instead of reporting a failure, and can try the service again', () => {
    const retry = jest.fn()
    const screen = render(
      <VerifyScreenView
        {...props}
        phase={{ kind: 'unavailable', message: 'The verification service cannot be reached.' }}
        retry={retry}
      />,
    )
    expect(screen.getByText('The verification service cannot be reached.')).toBeTruthy()
    expect(screen.queryByText('Retry')).toBeNull()
    fireEvent.press(screen.getByText('Retry the request QR'))
    expect(retry).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Scan holder QR')).toBeTruthy()
  })
})

describe('<VerifyScreenView /> several licence types', () => {
  it('asks which licence to request, says which are no longer issued, and requests the one chosen', () => {
    const choose = jest.fn()
    const screen = render(<VerifyScreenView {...props} phase={{ kind: 'choosing' }} choose={choose} />)
    expect(screen.getByText('Which license?')).toBeTruthy()
    expect(screen.getAllByText('No longer issued')).toHaveLength(1)
    expect(screen.getByText('Scan holder QR')).toBeTruthy()
    fireEvent.press(screen.getByText('Old licence'))
    expect(choose).toHaveBeenCalledWith('OldLicence')
  })
})

describe('<VerifyScreenView /> a declined request', () => {
  it('says the holder declined and offers a new request', () => {
    const start = jest.fn(async () => undefined)
    const screen = render(<VerifyScreenView {...props} phase={{ kind: 'declined' }} start={start} />)
    expect(screen.getByText('The holder declined')).toBeTruthy()
    fireEvent.press(screen.getByText('New request'))
    expect(start).toHaveBeenCalledTimes(1)
  })
})
