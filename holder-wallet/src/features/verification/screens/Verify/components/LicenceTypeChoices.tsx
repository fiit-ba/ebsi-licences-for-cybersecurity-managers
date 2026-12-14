// The licence types a verifier can ask a holder for, one for each schema the registry knows:
// shown when there is more than one, before the request is made.
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { ColorKeys, getThemeColor } from '@shared/constants/Colors'
import { FONT_FAMILY } from '@shared/constants/fontFamily'

/** A licence type the verifier can ask for, by name. */
export type LicenceTypeChoice = { type: string; name: string; retired: boolean }

type Props = {
  question: string
  choices: LicenceTypeChoice[]
  /** Said of a type no longer issued, whose licences are still verified. */
  retiredText: string
  accent: string
  onChoose: (type: string) => void
}

const LicenceTypeChoices = ({ question, choices, retiredText, accent, onChoose }: Props) => (
  <View style={styles.list}>
    <Text style={styles.question}>{question}</Text>
    {choices.map((choice) => (
      <Pressable
        key={choice.type}
        accessibilityRole="button"
        onPress={() => onChoose(choice.type)}
        style={({ pressed }) => [styles.choice, { borderLeftColor: accent }, pressed && styles.pressed]}
      >
        <Text style={styles.name}>{choice.name}</Text>
        {choice.retired && <Text style={styles.note}>{retiredText}</Text>}
      </Pressable>
    ))}
  </View>
)

const styles = StyleSheet.create({
  list: { marginTop: 16 },
  question: {
    fontFamily: FONT_FAMILY.PRINCIPAL,
    fontSize: 17,
    fontWeight: '600',
    color: getThemeColor(ColorKeys.text),
    marginBottom: 4,
  },
  choice: {
    backgroundColor: getThemeColor(ColorKeys.surface),
    borderLeftWidth: 5,
    borderRadius: 12,
    padding: 14,
    marginTop: 12,
  },
  pressed: { opacity: 0.6 },
  name: {
    fontFamily: FONT_FAMILY.PRINCIPAL,
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 21,
    color: getThemeColor(ColorKeys.text),
  },
  note: {
    fontFamily: FONT_FAMILY.PRINCIPAL,
    fontSize: 13,
    lineHeight: 18,
    color: getThemeColor(ColorKeys.mutedText),
    marginTop: 2,
  },
})

export default LicenceTypeChoices
