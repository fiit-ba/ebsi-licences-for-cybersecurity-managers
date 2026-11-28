import axios from 'axios'
import { AppState } from 'react-native'
import { isUnreachable } from '@infrastructure/network/reachability'
import { applySchemaNames } from '@domain/credentials/schemaCatalog'
import { TIMEOUT_MS, backofficeUrl, isBackofficeConfigured } from '@infrastructure/config/Backoffice'
import LocalStorageService from '@infrastructure/storage'

export const SCHEMA_NAMES_STORAGE_KEY = 'plrSchemaNames'
const SCHEMA_NAMES_PATH = '/registry/schema-names/'

export const restoreSchemaNames = async (): Promise<void> => {
  try {
    const stored = await LocalStorageService.getData(SCHEMA_NAMES_STORAGE_KEY)
    if (stored) applySchemaNames(JSON.parse(stored))
  } catch (error) {
    console.warn('[wallet] the stored schema names could not be read:', error)
  }
}

/**
 * Read the current schema names from the back-office and keep them.
 * @returns Whether they were refreshed; false when the back-office is not set up or cannot be reached.
 */
export const refreshSchemaNames = async (): Promise<boolean> => {
  if (!isBackofficeConfigured()) return false

  try {
    const { data } = await axios.get(backofficeUrl() + SCHEMA_NAMES_PATH, { timeout: TIMEOUT_MS })
    if (!Array.isArray(data?.schemas)) {
      console.warn('[wallet] the back-office answered the schema names without a list')
      return false
    }
    applySchemaNames(data.schemas)
    await LocalStorageService.storeData(SCHEMA_NAMES_STORAGE_KEY, JSON.stringify(data.schemas))
    return true
  } catch (error) {
    // The wallet works without the back-office: the kept names stand meanwhile, and the next
    // attempt comes when the app is in front again. Only an answer that is wrong is a warning.
    if (isUnreachable(error))
      console.info('[wallet] the schema names will be refreshed when the back-office is reachable')
    else console.warn('[wallet] the schema names could not be refreshed:', error)
    return false
  }
}

/**
 * Refresh the schema names now and, until that succeeds, each time the app comes to the front
 * again, so names missed while offline arrive without restarting the app.
 * @returns A function that stops trying.
 */
export const keepSchemaNamesFresh = (): (() => void) => {
  let done = false
  let running = false
  const attempt = async () => {
    if (done || running) return
    running = true
    try {
      done = await refreshSchemaNames()
      if (done) subscription.remove()
    } finally {
      running = false
    }
  }
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') void attempt()
  })
  void attempt()
  return () => subscription.remove()
}
