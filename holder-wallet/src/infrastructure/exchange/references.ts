// The forms EBSI writes one reference in (as back-office/server/ebsi/references.ts): a Trusted
// Schemas Registry id is 32 bytes, as base58btc multibase (`z…`) or hex (`0x…`); a schema or an
// issuer's attribute is named by a registry URL or, in Core API v1 credentials, by an EBSI URI
// (`ebsi:pilot:schemas-registry:/schemas/<id>`, `ebsi:pilot:issuers-registry:/issuers/…`).

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/** base58btc digits as bytes, or null for a character outside the alphabet. */
const base58 = (text: string): number[] | null => {
  const bytes: number[] = []
  for (const char of text) {
    let carry = ALPHABET.indexOf(char)
    if (carry < 0) return null
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58
      bytes[i] = carry & 0xff
      carry >>= 8
    }
    while (carry > 0) {
      bytes.push(carry & 0xff)
      carry >>= 8
    }
  }
  for (const char of text) {
    if (char !== '1') break
    bytes.push(0)
  }
  return bytes.reverse()
}

const hex = (bytes: number[]) => bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')

/**
 * One form of a schema id: the 32 bytes it names as lower-case 0x-hex, whichever form it is
 * written in (a sha2-256 multihash prefix dropped). Any other id is returned as it is.
 */
export const canonicalSchemaId = (id: string): string => {
  if (/^0x[0-9a-fA-F]{64}$/.test(id)) return id.toLowerCase()
  if (/^z[1-9A-HJ-NP-Za-km-z]{40,50}$/.test(id)) {
    const bytes = base58(id.slice(1))
    if (bytes?.length === 32) return `0x${hex(bytes)}`
    if (bytes?.length === 34 && bytes[0] === 0x12 && bytes[1] === 0x20) return `0x${hex(bytes.slice(2))}`
  }
  return id
}

/** The registry id a schema reference names: `…/schemas/<id>`, in a registry URL or an EBSI URI. */
export const schemaIdOf = (reference: unknown): string | undefined =>
  /\/schemas\/([A-Za-z0-9._-]{1,200})$/.exec(String(reference ?? ''))?.[1]

/** Whether two references name the same registered schema, whatever form each is written in. */
export const sameSchema = (a: unknown, b: unknown): boolean => {
  const x = schemaIdOf(a)
  const y = schemaIdOf(b)
  return Boolean(x && y && canonicalSchemaId(x) === canonicalSchemaId(y))
}

/**
 * The path below a Trusted Issuers Registry an EBSI URI of the pilot network names
 * (`ebsi:pilot:issuers-registry:/issuers/…`), or undefined.
 */
export const issuersRegistryPath = (value: unknown, network = 'pilot'): string | undefined => {
  const match = /^ebsi:([a-z0-9-]+):issuers-registry:\/(issuers\/.+)$/.exec(String(value ?? ''))
  return match && match[1] === network ? match[2] : undefined
}
