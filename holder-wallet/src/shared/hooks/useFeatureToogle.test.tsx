// The features the back office switches on and off: read once when the app starts,
// then kept up to date by the updates its socket sends.
import { act, render } from '@testing-library/react-native'
import axios from 'axios'
import FeatureToggleProvider from '@app/providers/ScreenWrapper'
import FeatureUtils from './useFeatureToogle'

jest.mock('axios', () => ({ get: jest.fn() }))

class MockSocket {
  static last: MockSocket
  onmessage: ((event: { data: string }) => void) | null = null
  constructor(public url: string) {
    MockSocket.last = this
  }
}

const flush = async () => {
  for (let i = 0; i < 4; i++) await act(async () => undefined)
}

describe('the feature toggles', () => {
  let seen: Record<string, boolean>
  const Probe = () => {
    seen = new FeatureUtils().useFeature()
    return null
  }

  beforeAll(() => {
    ;(global as any).WebSocket = MockSocket
  })

  it('are read once, then follow the socket’s updates', async () => {
    jest.mocked(axios.get).mockResolvedValueOnce({
      data: [
        { name: 'issuance', active: true },
        { name: 'mailbox', active: false },
      ],
    })
    render(<Probe />)
    await flush()
    expect(jest.mocked(axios.get).mock.calls[0][0]).toMatch(/\/features\/feature-toggle\/get_all_toggles\/$/)
    expect(MockSocket.last.url).toMatch(/\/ws\/features\/updates$/)

    act(() => MockSocket.last.onmessage!({ data: JSON.stringify({ message: { name: 'mailbox', active: true } }) }))
    expect(seen).toEqual({ issuance: true, mailbox: true })

    // A second user of the toggles does not read them again.
    render(<FeatureToggleProvider>{null}</FeatureToggleProvider>)
    await flush()
    expect(axios.get).toHaveBeenCalledTimes(1)
  })
})
