import { canonicalSchemaId, schemaIdOf } from '../ebsi/references.ts';
import { ebsiSchemaIds } from '../schemas/ebsi-schemas.ts';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

/**
 * What the licence schema leaves to verifiers about its dates, since JSON Schema cannot compare
 * them: `issueDate` is the UTC date of `validFrom` and `issuanceDate`; `examDate` and
 * `trainingEnd` are not after `issueDate`; `trainingEnd` is not before `trainingStart`. Only the
 * attributes the holder disclosed are compared.
 * @param vc - The credential, with the disclosed attributes in its `credentialSubject`.
 * @returns What is wrong, or undefined when the dates agree.
 */
export function licenceDateProblem(vc: Record<string, any>) {
  const subject = vc?.credentialSubject ?? {};
  const date = (key: string): string | undefined =>
    typeof subject[key] === 'string' && datePattern.test(subject[key]) ? subject[key] : undefined;
  const utcDate = (value: unknown) => {
    const time = typeof value === 'string' ? Date.parse(value) : NaN;
    return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : undefined;
  };
  const issued = date('issueDate');
  if (issued)
    for (const key of ['validFrom', 'issuanceDate'])
      if (vc[key] !== undefined && utcDate(vc[key]) !== issued)
        return `issueDate is not the date of ${key}`;
  for (const key of ['examDate', 'trainingEnd']) {
    const value = date(key);
    if (issued && value && value > issued) return `${key} is after issueDate`;
  }
  const start = date('trainingStart');
  const end = date('trainingEnd');
  if (start && end && end < start) return 'trainingEnd is before trainingStart';
}

/** EBSI's Verifiable Attestation, which a schema extends and a credential does not name. */
const attestationIds = new Set<string>(
  [ebsiSchemaIds.attestation, ebsiSchemaIds.attestationHex].map(canonicalSchemaId),
);

/**
 * The schemas a credential's own schema includes but its `credentialSchema` does not name. The
 * licence schema leaves this to verifiers, since a schema cannot name its own id: a licence names
 * its own schema first, then the status entry schema and EBSI's IssuanceCertificate type
 * extension, which its schema includes by their registry ids. EBSI's Verifiable Attestation,
 * which every schema extends, is not named.
 * @param own - The JSON Schema of the credential's first `credentialSchema`.
 * @param named - The ids the credential's `credentialSchema` lists.
 * @returns The registry ids missing from the list.
 */
export function unnamedSchemas(own: Record<string, any>, named: string[]) {
  // A registry may write an id as base58 (`z…`) or hex (`0x…`); both name the same schema.
  const listed = new Set(
    named
      .map(schemaIdOf)
      .filter((id): id is string => Boolean(id))
      .map(canonicalSchemaId),
  );
  const included = (Array.isArray(own?.allOf) ? own.allOf : [])
    .map((part: any) => schemaIdOf(part?.$ref))
    .filter(
      (id: string | undefined): id is string =>
        Boolean(id) && !attestationIds.has(canonicalSchemaId(id!)),
    );
  return [...new Set<string>(included)].filter((id) => !listed.has(canonicalSchemaId(id)));
}
