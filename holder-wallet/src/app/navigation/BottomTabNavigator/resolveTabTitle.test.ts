import { TabScreenConfig } from '@shared/types/navigation'
import { resolveTabTitle } from './resolveTabTitle'

const screens = [
  {
    name: 'Credentials',
    component: () => null,
    options: { title: 'Licences' },
  },
] as TabScreenConfig[]

describe('resolveTabTitle', () => {
  it('returns the configured title', () => {
    expect(resolveTabTitle('Credentials', screens)).toBe('Licences')
  })

  it('falls back to the route name', () => {
    expect(resolveTabTitle('UnknownTab', screens)).toBe('UnknownTab')
  })
})
