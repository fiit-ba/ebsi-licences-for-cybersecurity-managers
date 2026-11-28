// The schema names come from the back-office, which the wallet does not need to work: offline,
// the kept names stand, nothing is shown to the holder as a problem, and the names arrive once
// the app is in front again with the back-office reachable.
import axios from 'axios'
import { AppState } from 'react-native'
import { keepSchemaNamesFresh, refreshSchemaNames } from './schemaCatalog.repository'

jest.mock('axios')
jest.mock('@infrastructure/config/Backoffice', () => ({
  TIMEOUT_MS: 1000,
  backofficeUrl: () => 'http://backoffice.test',
  isBackofficeConfigured: () => true,
}))
jest.mock('@infrastructure/storage', () => ({
  __esModule: true,
  default: { storeData: jest.fn(async () => undefined), getData: jest.fn(async () => null) },
}))
const applied: unknown[] = []
jest.mock('@domain/credentials/schemaCatalog', () => ({
  applySchemaNames: (schemas: unknown) => applied.push(schemas),
}))

const get = axios.get as jest.Mock
// The suite runs on fake timers (scripts/jest/setup.js): let pending promises settle instead.
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}
const offline = Object.assign(new Error('Network Error'), { isAxiosError: true })
const names = { data: { schemas: [{ type: 'CybersecurityManagerLicence', name: { sk: 'Licencia', en: 'Licence' } }] } }

describe('refreshing the schema names', () => {
  let warn: jest.SpyInstance
  let info: jest.SpyInstance
  beforeEach(() => {
    applied.length = 0
    get.mockReset()
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    info = jest.spyOn(console, 'info').mockImplementation(() => {})
  })
  afterEach(() => {
    warn.mockRestore()
    info.mockRestore()
  })

  it('treats an unreachable back-office as expected, not as a warning', async () => {
    get.mockRejectedValueOnce(offline)
    await expect(refreshSchemaNames()).resolves.toBe(false)
    expect(warn).not.toHaveBeenCalled()
    expect(info).toHaveBeenCalledTimes(1)
  })

  it('warns about an answer that is wrong', async () => {
    get.mockResolvedValueOnce({ data: { nothing: true } })
    await expect(refreshSchemaNames()).resolves.toBe(false)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('tries again when the app is in front, until the names arrive', async () => {
    let onChange: (state: string) => void = () => {}
    const remove = jest.fn()
    const listen = jest.spyOn(AppState, 'addEventListener').mockImplementation(((
      _event: string,
      handler: (state: string) => void,
    ) => {
      onChange = handler
      return { remove }
    }) as never)
    get.mockRejectedValueOnce(offline).mockResolvedValueOnce(names)

    keepSchemaNamesFresh()
    await settle()
    expect(applied).toHaveLength(0)
    expect(remove).not.toHaveBeenCalled()

    onChange('active')
    await settle()
    expect(applied).toEqual([names.data.schemas])
    expect(remove).toHaveBeenCalledTimes(1)
    expect(warn).not.toHaveBeenCalled()
    listen.mockRestore()
  })
})
