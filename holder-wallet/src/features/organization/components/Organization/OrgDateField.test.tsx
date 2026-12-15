// The organization form's date field: the native calendar on Android, the sheet on
// iOS, and the value it hands back (an ISO date, or '' when cleared).
import { Platform } from 'react-native'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import DateTimePicker from '@react-native-community/datetimepicker'
import OrgDateField from './OrgDateField'

const labels = { placeholder: 'Pick', cancelLabel: 'Cancel', confirmLabel: 'OK', clearLabel: 'Clear' }

const field = (value: string, onChangeText = jest.fn(), locale: 'sk' | 'en' = 'sk') => {
  render(<OrgDateField label="Valid from" value={value} onChangeText={onChangeText} locale={locale} {...labels} />)
  return onChangeText
}

const picker = () => screen.UNSAFE_getByType(DateTimePicker)

describe('OrgDateField on iOS', () => {
  it('shows the date in the language of the wallet', () => {
    field('2026-03-07')
    expect(screen.getByDisplayValue('7. 3. 2026')).toBeTruthy()
    screen.unmount()
    field('2026-03-07', jest.fn(), 'en')
    expect(screen.getByDisplayValue('7/3/2026')).toBeTruthy()
  })

  it('shows nothing for a value that is not a calendar date', () => {
    field('2026-02-30')
    expect(screen.queryByDisplayValue(/2026/)).toBeNull()
  })

  it('confirms the day picked in the sheet', () => {
    const onChange = field('2026-03-07')
    fireEvent.press(screen.getByLabelText('Valid from'))
    act(() => picker().props.onValueChange({}, new Date(2026, 4, 9, 12)))
    fireEvent.press(screen.getByText('OK'))
    expect(onChange).toHaveBeenCalledWith('2026-05-09')
  })

  it('confirms the date shown when no other day was picked', () => {
    const onChange = field('2026-03-07')
    fireEvent.press(screen.getByLabelText('Valid from'))
    fireEvent.press(screen.getByText('OK'))
    expect(onChange).toHaveBeenCalledWith('2026-03-07')
  })

  it('clears a date, and cancels without a change', () => {
    const onChange = field('2026-03-07')
    fireEvent.press(screen.getByLabelText('Valid from'))
    fireEvent.press(screen.getByText('Cancel'))
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.press(screen.getByLabelText('Valid from'))
    fireEvent.press(screen.getByText('Clear'))
    expect(onChange).toHaveBeenCalledWith('')
  })

  it('offers no clearing for an empty field', () => {
    field('')
    fireEvent.press(screen.getByLabelText('Valid from'))
    expect(screen.queryByText('Clear')).toBeNull()
  })
})

describe('OrgDateField on Android', () => {
  const os = Platform.OS
  beforeEach(() => Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'android' }))
  afterEach(() => Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os }))

  it('opens the native calendar only when pressed', () => {
    field('2026-03-07')
    expect(screen.UNSAFE_queryAllByType(DateTimePicker)).toHaveLength(0)
    fireEvent.press(screen.getByLabelText('Valid from'))
    expect(picker().props.neutralButton).toEqual(expect.objectContaining({ label: 'Clear' }))
  })

  it('hands back the day set, or nothing when cleared', () => {
    const onChange = field('2026-03-07')
    fireEvent.press(screen.getByLabelText('Valid from'))
    act(() => picker().props.onValueChange({}, new Date(2026, 0, 2, 12)))
    expect(onChange).toHaveBeenLastCalledWith('2026-01-02')
    expect(screen.UNSAFE_queryAllByType(DateTimePicker)).toHaveLength(0)

    fireEvent.press(screen.getByLabelText('Valid from'))
    act(() => picker().props.onNeutralButtonPress())
    expect(onChange).toHaveBeenLastCalledWith('')
  })

  it('changes nothing when dismissed, and offers no clearing for an empty field', () => {
    const onChange = field('')
    fireEvent.press(screen.getByLabelText('Valid from'))
    expect(picker().props.neutralButton).toBeUndefined()
    act(() => picker().props.onDismiss())
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.UNSAFE_queryAllByType(DateTimePicker)).toHaveLength(0)
  })
})
