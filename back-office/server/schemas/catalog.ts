import type { Pool } from 'pg';
import type { SchemaField } from './types.ts';
import { postgresLicenceRequests } from '../verification/licence-requests.ts';
/**
 * Create the public registered-schema name catalog.
 *
 * @param database - PostgreSQL query executor.
 * @returns A names operation including registered versions of retired types.
 */
export function postgresSchemaCatalog(database: Pick<Pool, 'query'>) {
  const licenceRequests = postgresLicenceRequests(database);
  return {
    /**
     * Combine public labels from registered versions without exposing drafts.
     *
     * @returns Credential type names, their published field labels, whether the type is retired
     * (no longer issued, its licences still verified), and what a verifier asks of it: the
     * mandatory and optional fields of a phone-to-phone request.
     * @throws Database errors if a query, lock or commit fails.
     */
    async names() {
      const { rows } = await database.query<{
        credential_type: string;
        name_sk: string;
        name_en: string;
        retired: boolean;
        published_fields: SchemaField[][];
      }>(`
        SELECT s.credential_type, s.name_sk, s.name_en, s.retired_at IS NOT NULL AS retired, COALESCE((
          SELECT jsonb_agg(v.fields ORDER BY v.version)
          FROM licence_schema_versions v
          WHERE v.schema_id = s.id AND v.registered_at IS NOT NULL
        ), '[]'::jsonb) AS published_fields
        FROM licence_schemas s
        ORDER BY s.credential_type COLLATE "C"
      `);

      const requests = await licenceRequests.fieldsOf(
        rows.map((row) => ({
          credential_type: row.credential_type,
          versions: row.published_fields,
        })),
      );
      return rows.map(({ credential_type, name_sk, name_en, retired, published_fields }) => {
        const labels = new Map();
        for (const fields of published_fields) {
          for (const { key, label } of fields) {
            if (key && (label?.sk || label?.en)) {
              labels.set(key, { sk: label.sk ?? '', en: label.en ?? '' });
            }
          }
        }
        const request = requests.get(credential_type);
        return {
          credential_type,
          name: { sk: name_sk, en: name_en },
          labels: Object.fromEntries(labels),
          retired,
          ...(request ? { request } : {}),
        };
      });
    },
  };
}
