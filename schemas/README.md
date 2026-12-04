# Schemas for EBSI's pilot network

The JSON Schemas the Professional Licence Registry needs in EBSI's Schemas Registry on the
pilot network (Core API v1). EBSI's Support Office registers them; nobody registers a schema
in the registry directly.

## Version 2

The back-office, the development installation and the Wallet use version 2.

| Schema | What it validates | Schema id |
|---|---|---|
| [`cybersecurity-manager-licence/2.0.0`](cybersecurity-manager-licence/2.0.0/schema.json) | The cybersecurity manager licence (`CybersecurityManagerLicence`) that a certification body accredited under ISO/IEC 17024 grants under NBÚ's certification scheme and Annex 5 of Decree No. 492/2022 Coll. Its 19 attributes, with their labels (`title`), hints (`description`), defaults and which are required, in English, include the role and the ECSF role profile it corresponds to (Chief Information Security Officer), both fixed (`const`). The training's details (`trainingStart`, `trainingEnd`, `trainingDays`, `teachingHours`, `funding`) are accepted only with `trainingName` (`dependentRequired`). Dates are `format: date`; the holder's `id` is `format: uri`. Requires `expirationDate`, `credentialStatus`, `termsOfUse` and at least three different `credentialSchema` entries. Extends EBSI's Verifiable Attestation (VCDM 1.1) and includes the status entry schema and EBSI's `IssuanceCertificate` type extension, so a licence must carry its `PlrLedgerStatusEntry` and its `IssuanceCertificate`. Described attribute by attribute in its [data model](cybersecurity-manager-licence/2.0.0/data-model.md). | `zHrgDYJW8vzCZmrELZNrphVHsLZ6uKgifanaXD71gJDn9` (`0xfa74cad8…d982`) |
| [`licence-status-entry/2.0.0`](licence-status-entry/2.0.0/schema.json) | The licence's `credentialStatus`: exactly one `PlrLedgerStatusEntry`, naming the chain and the licence registry contract that keep its record. Every entry of that type is validated: its `id` is `eip155:<chainId>:0x<40 hex digits>`, it has `chainId` and `contract`, and no `statusKey`. Other status entries may sit beside it. A type extension: like EBSI's own, it does not extend the Verifiable Attestation. | `z9p6GgoB97cSJegQFPjkWHAVQKedxbD9q8DHck3cCyyR1` (`0x82edc0b4…bda0`) |

Version 2 answers the Support Office's review of version 1 and was submitted for registration
on the pilot network (EBSISD-5072, merge request into EBSI's schema repository). The ids are
those EBSI's schema tooling computes from these files, as the registry does: they are final once
the Support Office registers the schemas and confirms them. Version 1 stays registered for now.

[`cybersecurity-manager-licence/2.0.0/example.json`](cybersecurity-manager-licence/2.0.0/example.json)
is a complete licence with sample data. It names schemas and the issuer's accreditation by
EBSI URIs (`ebsi:pilot:schemas-registry:/schemas/<id>`,
`ebsi:pilot:issuers-registry:/issuers/<DID>/attributes/<id>`). It is valid against both
schemas, EBSI's Verifiable Attestation and EBSI's `IssuanceCertificate` type extension. Its
status entry names the pilot ledger (chain 6179) and an illustrative contract address: each
TAO has its own licence registry contract.

### What verifiers check

JSON Schema cannot compare dates or name a schema's own id, so the schemas' descriptions leave
these checks to verifiers. The back-office and the Wallet make them, on the attributes a holder
disclosed:

- `issueDate` is the UTC date of `validFrom` and `issuanceDate`;
- `examDate` and `trainingEnd` are not after `issueDate`, and `trainingEnd` is not before
  `trainingStart`;
- `credentialSchema` names the licence schema, the status entry schema and EBSI's
  `IssuanceCertificate` type extension: every schema the licence's own schema includes, but
  EBSI's Verifiable Attestation;
- the status entry's `id` names its own `chainId` and `contract`, the chain is the EBSI
  ledger's, and the contract is the licence registry of the TAO that accredited the issuer.

### What changed from version 1

- `credentialSchema` holds at least three different entries, and `termsOfUse` is required; the
  licence schema includes EBSI's `IssuanceCertificate` type extension.
- A training's details are accepted only with its name.
- `role` and `ecsfRoleProfile` keep only `const`; `licenceTitle` has no default.
- The status entry schema no longer extends the Verifiable Attestation, so the licence schema
  reaches it once, and the registry and EBSI's tooling give the same id. It validates every
  `PlrLedgerStatusEntry`, not only one of them.
- The descriptions state the checks above.

## Version 1

| Schema | Schema id |
|---|---|
| [`cybersecurity-manager-licence/1.0.0`](cybersecurity-manager-licence/1.0.0/schema.json) | `zEwUhhCcka1LudhNjLSvQKSCLcJwzjCz4K2TUQTeKcQoW` (`0xcf1c9db4…ee7d`) |
| [`licence-status-entry/1.0.0`](licence-status-entry/1.0.0/schema.json) | `z42xfynkJ57oPfPEtxWjJ1sb67nWFETyHWBHv8MoNMK3A` (`0x2d139716…d8b5`) |

EBSI's Support Office registered both schemas on the pilot network under these ids. The
licence schema's id is the one the registry computed. EBSI's schema repository tooling had given
it as `zAzgraLwVMbGDBF8NvpwC57AdRCKK3d1tLarxb4BFevTz`: the tooling reaches EBSI's Verifiable
Attestation twice, directly and through the status entry schema, and embedded it twice, while
the registry embeds it once. The content is the same; only the id differs. Nothing here uses
version 1 any more; the files stay as they were registered.

## What not to register

The trust chain's credentials and every licence use EBSI's own schemas, which the registry
already holds. Their ids differ between the legacy Trusted Schemas Registry v3 and Core API v1:

| Credential | EBSI schema | Core API v1 id | Legacy TSR v3 id |
|---|---|---|---|
| Base of every credential | EBSI Verifiable Attestation (VCDM 1.1) | `zH74MKkYTbQ6ZfTxufi6A3Aw8giS4piGm8dpgxFmkJjmu` | the same (`0xef484394…c5ec`) |
| VerifiableAccreditationToAccredit, VerifiableAccreditationToAttest | EBSI Verifiable Accreditation Record | `z81JSYPHw7LXo67kdSXr4yQak8LQYHfwie7WqSjdSm8Fy` | `zHXHLkJpZg4w9nt2GbEBbyE8uhkfirbmT3nF7mJ9kFnjv` |
| VerifiableAuthorisationToOnboard, VerifiableAuthorisationForTrustChain | EBSI Verifiable Authorisation | `zeZYH8V9SZZdY5Vn78EKraSj9LvjFc2WzPtvmMG3DVdo` | `zBE5cU4EGs5AABdrPRfMfGSZ63oMi6yet5gYTEKYmstAa` |
| `termsOfUse` of type `IssuanceCertificate` | EBSI type extension for use of IssuanceCertificate | `zDidyzBSNZV1jwjauh6CPYJL6cy6XWcHjbeMXQXmTzox8` | `z2yw1Mq2Cq4jN8B2bJ66cGcFEqjrJQUinxHAUjZTkVKjz` |

The copies in [`ebsi/`](ebsi) are the ones the back-office and the development registry use
today (see [After registration](#after-registration)): the legacy ids of the attestation, the
accreditation record and the authorisation, and the Core API v1 id of the `IssuanceCertificate`
type extension, which the licence schema includes by that id. The legacy registry serves it under
that id too.

## How to submit

Following [Publish your schema](https://hub.ebsi.eu/docs/services/trust-chains-and-trusted-issuers/data-models/publish-schema),
the request to the Support Office (support@europeum.eu) includes:

- the data model template, describing each attribute
  ([`data-model.md`](cybersecurity-manager-licence/2.0.0/data-model.md));
- the JSON Schemas in this folder;
- an acknowledgement from the domain's representative that the schema is recognised in the
  domain;
- confirmation that the persons and the certification body named in the examples are fictitious.

The schemas and their examples go into EBSI's schema repository by merge request
(EBSISD-5072).

Both schemas use `$schema` `https://json-schema.org/draft/2020-12/schema`, the only version
the registry accepts.

The registry forms a schema's id from its content: it bundles the schema with the schemas it
includes (the Verifiable Attestation it extends and, for the licence, its type extensions),
embedding a schema reached through several references once, removes its annotations (`title`,
`description`, `default`, `examples`), canonicalises it (JCS, RFC 8785), hashes it with SHA-256
and encodes the hash in multibase base58btc (`z…`); the hexadecimal form (`0x…`) is the same
hash. Fixing a label, a hint or a default therefore keeps the id; any other change is a new
schema version, with a new id.

## After registration

On Core API v1, a schema is read from `/v1/schemas-registry/schemas/<id>`, and credentials
name it as `ebsi:pilot:schemas-registry:/schemas/<id>`.

The back-office does not do that yet. Its hosted configuration
([`infra/docker-compose.prod.yml`](../infra/docker-compose.prod.yml)) uses the pilot's legacy
APIs (`PLR_EBSI_API=pilot`, `PLR_TSR_URL=…/trusted-schemas-registry/v3`), names schemas in
credentials by legacy URLs, and expects the legacy ids of EBSI's trust chain schemas above.
Moving it to Core API v1 (`PLR_EBSI_API=core-v1`, the Core API v1 ids, and EBSI URIs in
credentials) is open. Until then, once version 2 is registered, the settings are:

```sh
PLR_EBSI_API_ORIGIN=https://api-pilot.ebsi.eu
PLR_TSR_SCHEMAS=zHrgDYJW8vzCZmrELZNrphVHsLZ6uKgifanaXD71gJDn9
PLR_LEDGER_STATUS_ENTRY_SCHEMA_URL=https://api-pilot.ebsi.eu/trusted-schemas-registry/v3/schemas/z9p6GgoB97cSJegQFPjkWHAVQKedxbD9q8DHck3cCyyR1
```

What a licence carries follows EBSI's rules and the licence schema's:

- `issued` is the instant it was signed (the JWT's `iat`); `issuanceDate` is the same as
  `validFrom` (the JWT's `nbf`).
- Its validity starts on its date of issue: `validFrom` is the start of `issueDate` in UTC,
  however much later the holder collects the licence, and it ends three years later, as NBÚ's
  certification scheme sets, unless the issuer gives another end. An issuer that gives the start
  itself gives an instant of that day.
- It has exactly three `credentialSchema` entries: its own schema, the status entry's, and
  EBSI's `IssuanceCertificate` type extension (`zDidyz…`).
- `credentialStatus` is an array even when it holds only the `PlrLedgerStatusEntry`: the
  schema rejects a licence that carries the entry as a single object. The back-office issues
  exactly one entry, the `PlrLedgerStatusEntry`, in an array, and refuses a licence in any other
  form.

The back-office refuses at issuance what the schema refuses: a value other than a fixed one, a
training's details without its name, and dates out of order. The back-office and the Wallet
validate a schema together with the schemas it includes, which they read by their ids from the
configured registry, and a presentation may withhold any attribute the schema requires,
`trainingName` with its training's details among them. They make the checks in
[What verifiers check](#what-verifiers-check). The trust chain's credentials name EBSI's
schemas above.

The schemas are written in English. The console and the Wallet name a licence's
attributes with its schema's labels and hints, in both of their languages; they keep no names
of their own for attributes, so a schema registered later is shown in its own words. Their
issuance forms show a fixed attribute without letting it be edited.

## In development

The development installation registers the same files in its own registry:
`cybersecurity-manager-licence/2.0.0` as `zPlrCybersecurityManagerV4` (version 1 was
`zPlrCybersecurityManagerV3`), the status entry under its registry id
`z9p6GgoB97cSJegQFPjkWHAVQKedxbD9q8DHck3cCyyR1`, because the licence schema includes it by that
id and a verifier checks that a licence names it, and copies of EBSI's schemas from
[`ebsi/`](ebsi) under their ids. The back-office reads them from `back-office/shared/schemas.json`,
which `node back-office/scripts/sync-schemas.ts` writes from this folder; CI fails when it is
stale.
