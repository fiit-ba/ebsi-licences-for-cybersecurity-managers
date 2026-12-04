/**
 * A certificate attribute, as the issuance form fills it and the credential carries it. It is
 * read from the schema in EBSI's Trusted Schemas Registry: the property's `title` is its label,
 * its `description` the hint, the same in both console languages.
 */
export interface SchemaField {
  key: string;
  kind: string;
  label: { sk: string; en: string };
  hint: { sk: string; en: string };
  required: boolean;
  /** The value the form starts with: the schema's `const`, else its `default`. */
  default: string;
  /** The schema fixes the value (`const`): the form shows it, and no other is accepted. */
  fixed?: boolean;
  /** Attributes the certificate must also carry when it carries this one (`dependentRequired`). */
  requires?: string[];
}

/** Registered schema version offered to an accredited issuer. */
export interface PublishedSchema {
  credential_type: string;
  name: { sk: string; en: string };
  version: number;
  fields: SchemaField[];
}
