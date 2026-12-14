// Verifying a licence without the server (design decisions D33).
// The holder's QR code invites this phone to an exchange on the holder's own
// phone. It asks there for the licence - which fields it must see and
// which it would like - and checks what comes back itself: the issuer's
// signature, the holder binding, the trust chain, the schema and the standing
// on the governance contract, from EBSI's registries and the Ledger API. The
// answer reads as the console's does (features/verification/screens/Verify/components/Outcome), with the state
// "not valid" for a licence suspended or revoked.
import { ActivityIndicator, Text, View } from 'react-native'
import ButtonStyled from '@shared/components/atomic_components/Button'
import Outcome from '@features/verification/screens/Verify/components/Outcome'
import LicenceTypeChoices from '@features/verification/screens/Verify/components/LicenceTypeChoices'
import SafeScrollView from '@shared/components/SafeScrollView'
import { screenStyles as styles } from './screen.styles'
import { VerifyOfflineScreenViewProps } from './screen.types'

const VerifyOfflineScreenView = ({
  phase,
  choices,
  chooseText,
  retiredText,
  choose,
  primaryColor,
  warningColor,
  errorColor,
  waitingText,
  checkingText,
  missingFieldsText,
  scanAgainText,
  scanAgain,
}: VerifyOfflineScreenViewProps) => {
  return (
    <SafeScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {phase.kind === 'choosing' && (
        <LicenceTypeChoices
          question={chooseText}
          choices={choices}
          retiredText={retiredText}
          accent={primaryColor}
          onChoose={choose}
        />
      )}

      {(phase.kind === 'asking' || phase.kind === 'checking') && (
        <View style={styles.waiting}>
          <ActivityIndicator color={primaryColor} />
          <Text style={styles.waitingText}>{phase.kind === 'asking' ? waitingText : checkingText}</Text>
        </View>
      )}

      {phase.kind === 'done' && (
        <>
          <Outcome result={phase.result} />
          {phase.result.missingFields.length > 0 && (
            <Text style={[styles.notice, { borderLeftColor: warningColor }]}>{missingFieldsText}</Text>
          )}
          <ButtonStyled onPress={scanAgain} style={styles.primary}>
            {scanAgainText}
          </ButtonStyled>
        </>
      )}

      {phase.kind === 'error' && (
        <>
          <Text style={[styles.notice, { borderLeftColor: errorColor }]}>{phase.message}</Text>
          <ButtonStyled onPress={scanAgain} style={styles.primary}>
            {scanAgainText}
          </ButtonStyled>
        </>
      )}
    </SafeScrollView>
  )
}

export default VerifyOfflineScreenView
