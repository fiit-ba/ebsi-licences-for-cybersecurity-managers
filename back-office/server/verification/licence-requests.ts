import type { Pool } from 'pg';
import type { SchemaField } from '../schemas/types.ts';
import type { DcqlQuery } from './dcql.ts';
import type { ExchangeFields } from './exchange.ts';

/**
 * What a verifier asks for, per licence type. Each type the registry holds a registered version of
 * can be asked for: with its own request when the installation keeps one (a verify flow whose DCQL
 * query asks for that type alone, as the initial migration's for CybersecurityManagerLicence),
 * otherwise with one built from its schema, stored as a verify flow the first time it is needed and
 * rebuilt whenever its schema has changed.
 */

/** The definition id and scope of a request built from a schema; nothing else starts with them. */
const builtDefinition = 'plr-licence-request:';
const builtScope = 'plr-verify-licence:';

/** A licence type as a schema names it (`properties.type.contains.const`). */
const licenceType = /^[A-Za-z][A-Za-z0-9]{0,100}$/;

/** More optional groups than this: the request offers only every attribute, or the required ones. */
const maxGroups = 8;

/**
 * Whether a value names a licence type a schema could define.
 * @param value - Untrusted value.
 * @returns Whether it is such a name.
 */
export function isLicenceType(value: unknown): value is string {
  return typeof value === 'string' && licenceType.test(value);
}

/**
 * The DCQL query for a licence type, built from its registered schema versions. It asks for every
 * attribute any version has. A licence may present them all, or leave out one group of optional
 * attributes, or present only the attributes every version requires. A group is an optional
 * attribute together with those it requires or that require it (`dependentRequired`).
 * @param type - The licence type.
 * @param versions - The fields of each registered version, oldest first.
 * @returns The query, or undefined when no version names an attribute.
 */
export function licenceQuery(type: string, versions: SchemaField[][]): DcqlQuery | undefined {
  // The newest version's order first, then what only older versions have.
  const keys: string[] = [];
  for (const fields of [...versions].reverse())
    for (const field of fields) if (!keys.includes(field.key)) keys.push(field.key);
  if (!keys.length) return;

  // Required only when every version requires it: a licence of any version carries it.
  const required = keys.filter((key) =>
    versions.every((fields) => fields.some((field) => field.key === key && field.required)),
  );
  const optional = keys.filter((key) => !required.includes(key));

  // Optional attributes that go together, in the order of their first attribute.
  const groupOf = new Map(optional.map((key) => [key, key]));
  const root = (key: string): string => (groupOf.get(key) === key ? key : root(groupOf.get(key)!));
  for (const fields of versions)
    for (const field of fields)
      for (const other of field.requires ?? [])
        if (groupOf.has(field.key) && groupOf.has(other)) groupOf.set(root(other), root(field.key));
  const groups = [...new Set(optional.map(root))].map((head) =>
    optional.filter((key) => root(key) === head),
  );

  const sets: string[][] = [keys];
  if (groups.length > 1 && groups.length <= maxGroups)
    for (const group of groups) sets.push(keys.filter((key) => !group.includes(key)));
  if (optional.length && required.length) sets.push(required);
  const unique = [...new Map(sets.map((set) => [set.join(','), set])).values()];

  return {
    credentials: [
      {
        id: 'licence',
        format: 'jwt_vc_json',
        meta: { type_values: [[type]] },
        require_cryptographic_holder_binding: true,
        claims: keys.map((key) => ({ id: key, path: ['credentialSubject', key] })),
        ...(unique.length > 1 ? { claim_sets: unique } : {}),
      },
    ],
  };
}

/**
 * What a phone-to-phone request asks for under the same query: the attributes every claim set
 * holds as mandatory, its other attributes as optional.
 * @param query - A DCQL query asking for one licence type.
 * @returns The fields, in the query's order.
 */
export function exchangeFieldsOf(query: DcqlQuery): ExchangeFields {
  const credential = query.credentials[0];
  const names = new Map(
    (credential?.claims ?? [])
      .filter((claim) => claim.path.length === 2 && claim.path[0] === 'credentialSubject')
      .map((claim) => [claim.id ?? claim.path.join('.'), String(claim.path[1])]),
  );
  const sets = credential?.claim_sets?.length ? credential.claim_sets : [[...names.keys()]];
  const ids = [...names.keys()].filter((id) => sets.every((set) => set.includes(id)));
  const mandatory = ids.map((id) => names.get(id)!);
  return {
    mandatory,
    optional: [...names.values()].filter((name) => !mandatory.includes(name)),
  };
}

/**
 * The one licence type a DCQL query asks for, when it asks for exactly one.
 * @param query - A stored DCQL query.
 * @returns The type, or undefined.
 */
function onlyType(query: DcqlQuery | null) {
  const credentials = query?.credentials;
  if (!Array.isArray(credentials) || credentials.length !== 1) return;
  const typeValues = credentials[0]?.meta?.type_values;
  if (!Array.isArray(typeValues) || typeValues.length !== 1) return;
  const [types] = typeValues;
  return Array.isArray(types) && types.length === 1 && isLicenceType(types[0])
    ? types[0]
    : undefined;
}

/**
 * The requests a verifier makes for each licence type.
 * @param database - PostgreSQL query executor.
 * @returns Lookups by licence type.
 */
export function postgresLicenceRequests(database: Pick<Pool, 'query'>) {
  /**
   * The installation's own requests, one per licence type: verify flows not built here whose
   * query asks for that type alone, the first by scope when several do.
   * @returns Scope and query by licence type.
   * @throws Database errors.
   */
  async function ownRequests() {
    const { rows } = await database.query<{ scope: string; dcql: DcqlQuery | null }>(
      `SELECT f.scope, d.dcql_query AS dcql
      FROM verify_flows f JOIN presentation_definitions d ON d.id = f.presentation_definition_id
      WHERE f.response_type = 'vp_token' AND NOT starts_with(d.definition_id, $1)
      ORDER BY f.scope COLLATE "C"`,
      [builtDefinition],
    );
    const own = new Map<string, { scope: string; dcql: DcqlQuery }>();
    for (const row of rows) {
      const type = onlyType(row.dcql);
      if (type && !own.has(type)) own.set(type, { scope: row.scope, dcql: row.dcql! });
    }
    return own;
  }

  /**
   * The fields of a type's registered versions, oldest first.
   * @param type - The licence type.
   * @returns The versions' fields; none for a type without a registered version.
   * @throws Database errors.
   */
  async function versionsOf(type: string) {
    const { rows } = await database.query<{ fields: SchemaField[] }>(
      `SELECT v.fields FROM licence_schema_versions v JOIN licence_schemas s ON s.id = v.schema_id
      WHERE s.credential_type = $1 AND v.registered_at IS NOT NULL ORDER BY v.version`,
      [type],
    );
    return rows.map((row) => row.fields);
  }

  return {
    /**
     * The verify flow that asks for a licence type: the installation's own, or one built from the
     * type's schema, stored (or brought up to date) now.
     * @param type - The licence type.
     * @returns Its scope, or undefined for a type without a registered schema version.
     * @throws Database errors.
     */
    async scopeFor(type: string) {
      if (!isLicenceType(type)) return;
      const own = (await ownRequests()).get(type);
      if (own) return own.scope;
      const query = licenceQuery(type, await versionsOf(type));
      if (!query) return;
      const {
        rows: [flow],
      } = await database.query<{ scope: string }>(
        `WITH definition AS (
          INSERT INTO presentation_definitions (definition_id, dcql_query) VALUES ($1, $2::jsonb)
          ON CONFLICT (definition_id) DO UPDATE SET dcql_query = EXCLUDED.dcql_query
          RETURNING id
        )
        INSERT INTO verify_flows (scope, presentation_definition_id)
        SELECT $3, id FROM definition
        ON CONFLICT (scope) DO UPDATE SET presentation_definition_id = EXCLUDED.presentation_definition_id
        RETURNING scope`,
        [builtDefinition + type, JSON.stringify(query), builtScope + type],
      );
      return flow.scope;
    },

    /**
     * What a phone-to-phone request asks of a licence type, as its verify flow does.
     * @param type - The licence type.
     * @returns Mandatory and optional fields, or undefined for a type without a registered version.
     * @throws Database errors.
     */
    async fieldsFor(type: string) {
      if (!isLicenceType(type)) return;
      const own = (await ownRequests()).get(type);
      const query = own?.dcql ?? licenceQuery(type, await versionsOf(type));
      return query ? exchangeFieldsOf(query) : undefined;
    },

    /**
     * What a request asks of each licence type, from the versions' fields the caller read.
     * @param types - Each licence type with its registered versions' fields, oldest first.
     * @returns Mandatory and optional fields by licence type.
     * @throws Database errors.
     */
    async fieldsOf(types: { credential_type: string; versions: SchemaField[][] }[]) {
      const own = await ownRequests();
      const fields = new Map<string, ExchangeFields>();
      for (const { credential_type, versions } of types) {
        const query = own.get(credential_type)?.dcql ?? licenceQuery(credential_type, versions);
        if (query) fields.set(credential_type, exchangeFieldsOf(query));
      }
      return fields;
    },
  };
}
