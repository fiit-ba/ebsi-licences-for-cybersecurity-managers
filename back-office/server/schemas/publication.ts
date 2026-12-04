import type { DevelopmentSupportOffice } from '../ebsi/support-office.ts';
import { ebsiSchemaCopies, registrySchemaFiles } from './ebsi-schemas.ts';

/**
 * TSR id of the schema of a registry licence's `credentialStatus` (its record on chain): the id
 * EBSI's registry gives it (`/schemas/licence-status-entry/2.0.0`). The development registry
 * holds it under the same id, because the licence schema includes it by that id and a verifier
 * checks that a licence names the schemas its own schema includes.
 */
export const ledgerStatusEntrySchemaId = 'z9p6GgoB97cSJegQFPjkWHAVQKedxbD9q8DHck3cCyyR1';

/**
 * A registry licence's status: exactly one well-formed entry naming the licence registry its
 * record is on, beside which other status entries may sit. A verifier computes the record's key
 * from the issuer and the credential's id, so the entry carries no key. A type extension: unlike
 * version 1.0.0 it does not extend EBSI's Verifiable Attestation. `/schemas/licence-status-entry`.
 */
export const ledgerStatusEntrySchema = registrySchemaFiles.licenceStatusEntry;

/**
 * Register schemas in the development Trusted Schemas Registry, as EBSI's Support Office does on
 * EBSI: copies of EBSI's own (the Verifiable Attestation every credential extends, the trust
 * chain's, and the IssuanceCertificate type extension), the platform's certificate status entry,
 * then the given certificate schemas. The back-office never registers a certificate schema itself;
 * it reads the ones it is configured with (`PLR_TSR_SCHEMAS`).
 * @param supportOffice - The development Support Office.
 * @param certificates - Certificate schemas to register, by registry id.
 * @returns Completion once all are registered; an unchanged schema is left as it is.
 * @throws Registry errors.
 */
export async function registerDevelopmentSchemas(
  supportOffice: DevelopmentSupportOffice,
  certificates: { id: string; document: Record<string, unknown> }[] = [],
) {
  for (const copy of ebsiSchemaCopies()) await supportOffice.registerSchema(copy.id, copy.document);
  await supportOffice.registerSchema(ledgerStatusEntrySchemaId, ledgerStatusEntrySchema);
  for (const certificate of certificates)
    await supportOffice.registerSchema(certificate.id, certificate.document);
}
