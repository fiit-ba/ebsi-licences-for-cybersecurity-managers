// The message the wallet shows at the bottom of the screen: its kind by its icon, until dismissed.
import React from 'react'
import { act, render } from '@testing-library/react-native'
import { Snackbar } from 'react-native-paper'
import { MessageContext } from '@app/context/UserMessage.context'
import SnackbarMessage from '.'

const shown = (messageInfo: { content: string; type: string; isVisible: boolean }) => {
  const setMessageInfo = jest.fn()
  const screen = render(
    <MessageContext.Provider value={{ messageInfo, setMessageInfo, showMessage: jest.fn() }}>
      <SnackbarMessage />
    </MessageContext.Provider>,
  )
  return { ...screen, setMessageInfo }
}

describe('a message to the holder', () => {
  it.each([
    ['error', 'alert-circle-outline'],
    ['warning', 'alert-outline'],
    ['success', 'check-circle-outline'],
    ['info', 'information-outline'],
  ])('shows a message of kind %s with its icon', (type, icon) => {
    const { getByText, UNSAFE_getByType, UNSAFE_getByProps } = shown({ content: 'Saved', type, isVisible: true })
    expect(getByText('Saved')).toBeTruthy()
    expect(UNSAFE_getByProps({ name: icon })).toBeTruthy()
    expect(UNSAFE_getByType(Snackbar).props.visible).toBe(true)
  })

  it('shows nothing without a message, and clears it when dismissed', () => {
    expect(shown({ content: '', type: 'info', isVisible: true }).UNSAFE_getByType(Snackbar).props.visible).toBe(false)
    const { UNSAFE_getByType, setMessageInfo } = shown({ content: 'Saved', type: 'info', isVisible: true })
    act(() => UNSAFE_getByType(Snackbar).props.onDismiss())
    expect(setMessageInfo).toHaveBeenCalledWith({ content: '', type: '', isVisible: false })
  })
})
