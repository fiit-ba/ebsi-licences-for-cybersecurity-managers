# Atest Back Office

Node 24 runs the TypeScript API/console and a separate BullMQ worker process.
PostgreSQL owns domain state, immutable audit, retained delivery intent and shared
rate admission. One Redis provides the DB-0 broker and DB-2 exchange cache.
KMS owns signing keys and wraps the data-encryption/PIN/commitment secrets.
The licence registry owns each collected licence's record and standing;
its governance contract owns each TI's signers, cosigners, quorum, vetoes, timelocks
and accreditation end. The TAO acts on its contract with any key its DID document
lists; there is no owner. Writes reach them through EBSI's Ledger API, in the shape
`PLR_EBSI_API` names: `pilot` (the default), as EBSI's pilot network serves its APIs
today, where writes to EBSI's registries go to each registry's own JSON-RPC; or
`core-v1`, where every write goes through `/v1/ledger` (see
[configuration](docs/configuration.md)).

Besides delivering decisions, the worker watches every governance contract. It
raises alerts, shown in the console to each operator within their organization's
scope; nothing is mailed. Alerts include what changes in EBSI's registries with no
governance event: a TI's signer key that expires or leaves its DID document, a key two
DIDs share, and a lost accreditation. The worker also expires on chain what reads
EXPIRED, and closes the open proposals of a key without a role that no quorum backs any
more. The supervisory authority asks a TI to suspend or revoke a licence instead of
opening a decision itself. A TAO changes a TI's cosigners after confirming which open
decisions the change ends.

When a TAO loses its accreditation, its contracts only wind down: the licences recorded
there are suspended and revoked through the quorum, and nothing else changes. Another
TAO can take its TIs over; their new licences go to that TAO's contracts.

See [installation](../docs/GUIDE.md), [architecture](docs/architecture.md),
[configuration](docs/configuration.md), [background execution](docs/background.md) and [validation](docs/validation.md).
Unversioned protected data uses the explicit [key import](docs/field-encryption.md).
The API preserves existing Wallet and console request/response contracts and
roles. Account credentials follow the [password policy](docs/password-policy.md).
The frontend design, routes and translations remain in `web/`.

For ordinary local development, follow [the two-command startup](../docs/GUIDE.md):
start the ledger and deploy the contracts, set the shared host and contract addresses
in `infra/.env`, then run `docker compose up --build -d` and `./bootstrap.sh` from
`infra/`. Bootstrap prepares all demo accounts, the full licence form, hierarchy,
KMS keys, publication in the development EBSI registries and each TI's setup on the
governance contract. No manual password-file or sequence
of individual key/registry commands is required. Public API/console port stays 8000.

`alice`, `bob`, `supervisor` and `mirri` initially use `PLR_DEV_PASSWORD` (default
`Atest-2026!Demo`). Existing passwords, schema edits, identities and
accreditation deadlines survive repeat bootstrap. The hosted installation uses
`bootstrap:admin` with a private password file and its own explicit credentials;
the development seed is disabled there.

For frontend development run `npm ci` and `npm run dev`. Vite stays on 5173 and
proxies to the local API at 8000; `BACK_OFFICE_DEV_API_URL` and `PLR_LEDGER_RPC_URL`
override API/ledger addresses. The API process itself uses
`127.0.0.1:8088` by default for host-native `npm start`; Compose maps external 8000
onto its internal 8088 listener. Built frontend and hosted edge use the same existing
`/api-backend` prefixes and direct API routes. Readiness proves DB/schema availability;
provider failures retain lazy retry. Protected operations need KMS on the first
key load; warm processes can continue with keys already held in memory.

Server modules/tests are grouped by domain; browser workflows live in
`web/src/features/`, shared public types in `shared/`, migrations in
`data/migrations/`. Scripts and checks are TypeScript.

```sh
npm run format:check
npm run check:docs
npm run typecheck
npm run build:web
npm run test:console
# Only against a NEW disposable atest_back_office_test database; needs Foundry:
npm run migrate
npm test
```

`npm test` starts its own anvil ledger with the contracts and the development EBSI
service; see [validation](docs/validation.md).

Every full server sequence requires a new disposable database. Never clear or
rewrite the immutable audit journal between runs. Existing development databases
and other projects' containers/volumes are outside these checks.
