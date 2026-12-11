/**
 * The forms EBSI writes one reference in. A Trusted Schemas Registry id is 32 bytes, written as
 * base58btc multibase (`z…`) or as hex (`0x…`); a schema or an issuer's attribute is named by a
 * registry URL (`<origin>/v1/schemas-registry/schemas/<id>`, the pilot's
 * `/trusted-schemas-registry/v3/schemas/<id>`) or, in Core API v1 credentials, by an EBSI URI
 * (`ebsi:pilot:schemas-registry:/schemas/<id>`, `ebsi:pilot:issuers-registry:/issuers/…`).
 */

const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/**
 * Decode base58btc.
 * @param text - The digits, without the multibase prefix.
 * @returns The bytes, or undefined for a character outside the alphabet.
 */
function base58(text: string) {
  let value = 0n;
  for (const char of text) {
    const digit = alphabet.indexOf(char);
    if (digit < 0) return undefined;
    value = value * 58n + BigInt(digit);
  }
  let hex = value ? value.toString(16) : '';
  if (hex.length % 2) hex = '0' + hex;
  const zeros = text.length - text.replace(/^1+/, '').length;
  return Buffer.concat([Buffer.alloc(zeros), Buffer.from(hex, 'hex')]);
}

/**
 * One form of a schema id: the 32 bytes it names as lower-case 0x-hex, whichever form it is
 * written in (a sha2-256 multihash prefix dropped). Any other id is returned as it is.
 * @param id - A registry schema id.
 * @returns The comparable id.
 */
export function canonicalSchemaId(id: string) {
  if (/^0x[0-9a-fA-F]{64}$/.test(id)) return id.toLowerCase();
  if (/^z[1-9A-HJ-NP-Za-km-z]{40,50}$/.test(id)) {
    const bytes = base58(id.slice(1));
    if (bytes?.length === 32) return '0x' + bytes.toString('hex');
    if (bytes?.length === 34 && bytes[0] === 0x12 && bytes[1] === 0x20)
      return '0x' + bytes.subarray(2).toString('hex');
  }
  return id;
}

/**
 * The registry id a schema reference names: the last segment of `…/schemas/<id>`, in a registry
 * URL or an EBSI URI.
 * @param reference - A `$ref`, a credentialSchema id or an accreditation's schemaId.
 * @returns The id, or undefined for another kind of reference.
 */
export function schemaIdOf(reference: unknown) {
  return /\/schemas\/([A-Za-z0-9._-]{1,200})$/.exec(String(reference ?? ''))?.[1];
}

/**
 * Whether two references name the same registered schema, whatever form each is written in. A
 * registry id is the hash of the schema, so the same id is the same schema on every node.
 * @param a - One reference.
 * @param b - The other.
 * @returns True for the same schema.
 */
export function sameSchema(a: unknown, b: unknown) {
  const x = schemaIdOf(a);
  const y = schemaIdOf(b);
  return Boolean(x && y && canonicalSchemaId(x) === canonicalSchemaId(y));
}

/**
 * The path below a Trusted Issuers Registry an EBSI URI names (`ebsi:<network>:issuers-registry:/…`).
 * @param value - The reference.
 * @param network - The network the installation is on; a URI of another is not this registry's.
 * @returns The path after the registry, starting with `issuers/`, or undefined.
 */
export function issuersRegistryPath(value: string, network = 'pilot') {
  const match = /^ebsi:([a-z0-9-]+):issuers-registry:\/(issuers\/.+)$/.exec(value);
  return match && match[1] === network ? match[2] : undefined;
}
