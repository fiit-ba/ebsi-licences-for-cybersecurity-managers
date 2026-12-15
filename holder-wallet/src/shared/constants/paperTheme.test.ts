// React Native Paper's theme on the wallet's palette, in either scheme, made once each.
import Color from '@shared/constants/Colors'
import { getPaperTheme } from './paperTheme'

describe("Paper's theme", () => {
  it.each(['light', 'dark'] as const)('takes the %s palette', (scheme) => {
    const theme = getPaperTheme(scheme)
    expect(theme.dark).toBe(scheme === 'dark')
    expect(theme.colors.primary).toBe(Color[scheme].primary)
    expect(theme.colors.background).toBe(Color[scheme].background)
    expect(theme.colors.onSurfaceVariant).toBe(Color[scheme].mutedText)
    expect(theme.colors.elevation.level0).toBe('transparent')
    expect(getPaperTheme(scheme)).toBe(theme)
  })

  it('differs between the schemes', () => {
    expect(getPaperTheme('dark').colors.primaryContainer).not.toBe(getPaperTheme('light').colors.primaryContainer)
  })
})
