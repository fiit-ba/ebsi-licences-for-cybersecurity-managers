import type { VerificationRequest, VerificationResult } from '@infrastructure/verifier/verifier.types'
import { RootStackScreenProps, RootTabScreenProps } from '@app/navigation/types'

export type VerifyScreenProps =
  (Partial<RootStackScreenProps<'Verify'>> & { inTab?: false }) | (RootTabScreenProps<'VerifyTab'> & { inTab: true })
export type VerifyPhase =
  // Opened: verifying without the server is ready; the request QR code is made only on request.
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'waiting'; request: VerificationRequest; expiresAt: string }
  | { kind: 'expired' }
  | { kind: 'declined' }
  | { kind: 'done'; result: VerificationResult }
  | { kind: 'error'; message: string }
  // The verification service cannot make a request QR code (unreachable or not set up):
  // not a failure, verifying without the server still works.
  | { kind: 'unavailable'; message: string }

export interface VerifyScreenViewProps {
  phase: VerifyPhase
  qrSide: number
  primaryColor: string
  warningColor: string
  errorColor: string
  recordNote: string
  labels: {
    offlineScan: string
    offlineHint: string
    connecting: string
    intro: string
    qr: string
    waiting: string
    newRequest: string
    expired: string
    declined: string
    retry: string
    retryService: string
    serviceRequest: string
    serviceHint: string
    verifyAnother: string
  }
  start: () => Promise<void>
  retry: () => void
  openOfflineScanner: () => void
}
