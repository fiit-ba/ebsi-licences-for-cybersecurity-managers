import { OfflineVerification } from '@infrastructure/exchange/verify'
import { RootStackScreenProps } from '@app/navigation/types'
import type { LicenceTypeChoice } from '@features/verification/screens/Verify/components/LicenceTypeChoices'

export type VerifyOfflineScreenProps = RootStackScreenProps<'VerifyOffline'>

export type VerifyOfflinePhase =
  | { kind: 'choosing' }
  | { kind: 'asking' }
  | { kind: 'checking' }
  | { kind: 'done'; result: OfflineVerification }
  | { kind: 'error'; message: string }

export interface VerifyOfflineScreenViewProps {
  phase: VerifyOfflinePhase
  choices: LicenceTypeChoice[]
  chooseText: string
  retiredText: string
  choose: (type: string) => void
  primaryColor: string
  warningColor: string
  errorColor: string
  waitingText: string
  checkingText: string
  missingFieldsText: string
  scanAgainText: string
  scanAgain: () => void
}
