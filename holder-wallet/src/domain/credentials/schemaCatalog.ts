export type Bilingual = { sk: string; en: string }

/** The fields a verifier asks of a licence type: those it must see and those it would like to. */
export type LicenceRequest = { mandatory: string[]; optional: string[] }

export type CredentialSchemaNames = {
  credential_type: string
  name: Bilingual
  labels: Record<string, Bilingual>
  /** True once the type is no longer issued; its licences are still verified. */
  retired?: boolean
  request?: LicenceRequest
}

/** A licence type a verifier can ask a holder for. */
export type LicenceTypeOption = { type: string; name?: Bilingual; retired: boolean; request: LicenceRequest }

let typeNames: Record<string, Bilingual> = {}
let claimLabels: Record<string, Bilingual> = {}
let licenceTypes: LicenceTypeOption[] = []

const usable = (text: Partial<Bilingual> | undefined): text is Bilingual =>
  Boolean(text && typeof text.sk === 'string' && text.sk)

const names = (value: unknown): string[] | undefined =>
  Array.isArray(value) && value.every((name) => typeof name === 'string' && name) ? [...value] : undefined

const requestOf = (value: unknown): LicenceRequest | undefined => {
  if (!value || typeof value !== 'object') return undefined
  const mandatory = names((value as LicenceRequest).mandatory)
  const optional = names((value as LicenceRequest).optional)
  if (!mandatory || !optional || mandatory.length + optional.length === 0) return undefined
  return { mandatory, optional }
}

export const applySchemaNames = (schemas: unknown): void => {
  if (!Array.isArray(schemas)) return

  const types: Record<string, Bilingual> = {}
  const labels: Record<string, Bilingual> = {}
  const requests: LicenceTypeOption[] = []

  for (const candidate of schemas) {
    if (!candidate || typeof candidate !== 'object') continue
    const schema = candidate as Partial<CredentialSchemaNames>
    if (typeof schema.credential_type !== 'string') continue

    if (usable(schema.name)) {
      types[schema.credential_type] = { sk: schema.name.sk, en: schema.name.en ?? '' }
    }

    for (const [key, label] of Object.entries(schema.labels ?? {})) {
      if (usable(label) && !labels[key]) labels[key] = { sk: label.sk, en: label.en ?? '' }
    }

    const request = requestOf(schema.request)
    if (request && !requests.some((option) => option.type === schema.credential_type)) {
      requests.push({
        type: schema.credential_type,
        name: types[schema.credential_type],
        retired: schema.retired === true,
        request,
      })
    }
  }

  typeNames = types
  claimLabels = labels
  // Issued types first, then retired ones; the registry's order within each.
  licenceTypes = [...requests.filter((option) => !option.retired), ...requests.filter((option) => option.retired)]
}

export const schemaTypeName = (type: string): Bilingual | undefined => typeNames[type]

export const schemaClaimLabel = (key: string): Bilingual | undefined => claimLabels[key]

/** The claims the schemas name, in the order they list them. */
export const schemaClaimOrder = (): string[] => Object.keys(claimLabels)

/** The licence types the registry knows, with what a verifier asks of each; empty until it has answered. */
export const schemaLicenceTypes = (): LicenceTypeOption[] => licenceTypes
