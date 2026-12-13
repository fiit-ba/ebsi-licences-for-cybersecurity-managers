# Architecture

`server/http/start.ts` serves public protocols, operator APIs and built console
assets. `server/worker/start.ts` consumes BullMQ jobs in a separate process.
Compose builds both services from `back-office/Dockerfile`; ordered SQL migrations
run under a PostgreSQL advisory lock before service startup. Vite and hosted nginx
use the same API paths.

| Owner                                | Responsibility                                                                                                                                |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/identity`                    | Scrypt accounts, live roles/session versions, staff/groups, activation/recovery and first-administrator bootstrap.                            |
| `server/accreditation`               | RootTAO → TAO → TI hierarchy: appointment by the organization's own DID, invitations, delegation, issued accreditations, keys and withdrawal. |
| `server/ebsi`                        | EBSI Core API v1 clients: Authorisation tokens, the Ledger API, DID/TIR publication and the development Support Office.                       |
| `server/schemas`                     | Licence schemas read from EBSI's Trusted Schemas Registry (`PLR_TSR_SCHEMAS`) and public Wallet catalogs.                                     |
| `server/issuance`                    | OpenID4VCI 1.0 offers and transaction codes, nonces, holder proof, schema validation, SD-JWT and licence records.                             |
| `server/verification`                | Issuer signatures at issuance, trust/schema/record checks, OpenID4VP 1.0 (DCQL) requests and holder exchange.                                 |
| `server/lifecycle`                   | Registry decisions, independent approval, emergency protection, per-TI governance setup and reconciliation.                                   |
| `server/keys`                        | Purpose-bound KMS operations, durable key requests and exact transaction intents.                                                             |
| `server/audit`                       | Immutable journal, private decisions/reasons, authorized disclosures and timestamp delivery.                                                  |
| `server/backup`                      | Opaque encrypted Wallet backup, signed updates/deletes and shared admission limits.                                                           |
| `server/relay`                       | Relay of phone-to-phone exchanges for phones that do not share a Wi-Fi: passes end-to-end encrypted envelopes, in memory only.                |
| `server/background`, `server/worker` | Broker submission, scheduling, dispatch, consumer lifecycle and health.                                                                       |
| `web`, `shared`                      | Operator console and public TypeScript contracts.                                                                                             |

Account creation, password changes and login use the same [password policy](password-policy.md).
Login requires both a matching scrypt hash and a password accepted for the current account details.

## State and providers

PostgreSQL owns domain state, encrypted private data, immutable audit and retained
delivery intent. One Redis supplies broker DB 0 and exchange-cache DB 2. A
configured cache failure does not switch to process memory. Redis persistence
applies to both logical databases; see [background execution](background.md).

KMS owns signing keys and wraps independent data-encryption and PIN/commitment
secrets. PostgreSQL stores authenticated wrapped keys; plaintext is cached only
in process memory. See [field encryption](field-encryption.md).

The licence registry holds one record per collected licence, under a key
derived from the issuing TI's DID and the credential's id: its standing, validity
and the hash of the signed credential. Its governance contract holds each TI's own
signers and roles, quorum, vetoes, expiry and timelocks, and the end of each TI's
accreditation as its TAO states it. Governance has no owner: any key the DID Registry lists
for the TAO's DID acts as the TAO and sets its TIs up there (`addTi`), keeping each TI's
accreditation attribute and end current (`setTiAttribute`). The registry is linked to its
governance once, which ends its ownership. A licence revoked before it was collected is
recorded suspended, and its revocation follows through the quorum like any other. Local decisions, signed bytes and accepted
broadcasts do not establish blockchain confirmation.

Each TAO has its own pair. The installation's first, deployed with `contracts/`
(`PLR_GOVERNANCE_CONTRACT`, `PLR_LICENCE_REGISTRY`), becomes the pair of the TAO its
governance contract names. Every other TAO's pair is deployed by the back-office once
the TAO is confirmed in EBSI: through EBSI's Proxy Factory (`PLR_PROXY_FACTORY`), from
the registered templates (`PLR_CONTRACT_TEMPLATES`), signed by the RootTAO, which holds
the `ProxyFactory:deployProxy` policy, and linked by the TAO's own key. A licence names
its TI's TAO's registry, and every record, case and emergency goes to that pair.

A pair serves one TAO DID for good. When the TAO's accreditation is revoked, the pair winds
down. Its licences are suspended, and a licence recorded there gets its revocation case
opened on the contract at once, to be approved and executed through the quorum; one never
recorded is revoked locally. Another TAO can then select the same TI by its DID. The
organization it was before ends as of the revocation and keeps its licences, whose cases go
on at the former pair; new licences go to the new TAO's pair. A TAO accredited again keeps
its DID's pair. Every accreditation given again has a new attribute in the Trusted Issuers
Registry, since a revoked one never serves again.

A verifier (the back-office's and the Wallet's) keeps no list of registries. It trusts
the registry a licence names when EBSI's Proxy Factory deployed it from the registry
template, its governance from the governance template, the two name each other, and
the governance contract serves the TAO that accredited the issuing TI in the Trusted
Issuers Registry. It reads the record through `effectiveStatus`, and accepts a licence only
when its standing is valid, the governance contract counts its TI as accredited now (the
Trusted Issuers Registry and the end its TAO stated) and the clock is within its dates; an
accreditation it could not check is not valid. It judges the TI by the accreditation the
licence names in its `termsOfUse`, which must be in the TI's own record there. One the TI had
before, revoked since, stays in the registry and does not end the licences issued under a
later one.

## Product and security boundaries

- A fresh installation bootstraps its first administrator locally. Business roles
  and A/B governance memberships are separate. Each TI signs with its own A and B
  keys, published as keys of its DID; supervisory signer C is any key of the
  supervisory authority's DID. When that DID is a TAO's or the RootTAO's of this
  installation, the organization's account votes in role C from the console and the back
  office signs with the organization's ledger key, which its DID lists; any other cosigner
  signs with its own key outside the installation. Only the TI's own keys register, suspend
  at once and open proposals or rule changes; C vetoes decisions about licences and executes
  nothing. On such a decision the console offers C the signature only where the rule requires
  C, or to restore an approved decision's lost quorum. A TI manages its rules and its A and B
  keys itself: its keys open and sign every rule change, a loosening one too, with no
  cosigner's signature asked first, and the console shows the rules panel to its operators
  only. Votes are always cast through the back office: EBSI's Ledger API takes a
  transaction only with an access token for its sender, which a browser wallet cannot
  attach.
- The supervisory authority (the RootTAO's operators here) opens nothing on chain: it asks
  the TI to suspend or revoke a licence. The TI's status manager opens a case from the
  request, which then needs the four-eyes approval and the contract's quorum, where C signs
  or vetoes it; or declines it with a note. Both sides are alerted.
- A worker job watches every governance contract. It raises alerts for:
  - a cosigner change, with the open proposals and rule changes it ended;
  - role C held by another DID than the configured supervisory authority's;
  - a signature on an approved decision that stopped counting (its key lapsed in the DID
    Registry or was removed), and one that counts again on the original timelock;
  - an approval about to lapse;
  - a rule change that loosens a policy;
  - a TI accreditation that ends within 30 days, and one that was lost: withdrawn, past its
    end, or lost with the TAO's own;
  - a TI signer key that expires in the DID Registry within 30 days, and one the registry no
    longer lists, with whether the TI still has a live key of that role;
  - a key of a TI or a cosigner that another cosigner's DID lists too, and a signature it gave
    in another role than its own.

  Keys and accreditations change in EBSI's registries with no event on the governance
  contract, so the watcher reads them for each TI and alerts only what changed since its last
  look. Case delivery alerts a decision vetoed or lapsed on the ledger, and a case that waits
  because a proposal opened outside the back office holds its licence's only slot. The follow-up revocation of
  a licence revoked before collection is proposed again when it lapses; when vetoed, it waits
  until a status manager opens it again. Alerts are shown in the console, each operator
  seeing their own organization's; nothing is mailed.

- The watcher also does what any signer may: it expires on chain the proposals and rule
  changes that read EXPIRED, and closes the open proposals of a key without a role (removed,
  replaced, or gone from the DID Registry): one never approved, or one that no quorum of live
  keys backs any more. A cancellation's reason hash is the journal entry
  recording it, and the back office's own decision is proposed again with the TI's current
  keys. Every action is decided on the chain's `state` and `expiresAt`, never on a local copy
  of the lifetime.
- A TAO changes a TI's cosigners from the console with its own ledger key. It first sees
  every open proposal and rule change of the TI that the change will end, approved
  revocations included, and the back office sends the change only for the counts the
  operator confirmed. The contract changes cosigners only for a TI accredited now, so a
  renewal the TAO decided is stated there first. A cosigner whose DID lists one of the TI's
  keys is refused, and the refusal names both. So is a DID not of the form `did:ebsi:z…`,
  and a new cosigner whose DID the DID Registry lists no valid key for: nobody could sign or
  veto in its role, and the change would still end what is open.
- The console shows who stopped a cancelled proposal or rule change, read from its
  cancelling event and the role its key held in that block: the vetoing role in red, or the
  proposer's role when it withdrew its own (as the back office does when the second officer
  rejects a case).
- An approved decision can lose its quorum when a signer's key is replaced or expires. It
  then takes a signature again, from the role's current key, and the timelock runs again in
  full. A rule change's completing signature reports whether the change applied or from when
  it can be executed (`state`, `executable_at`).
- Gas limits are the node's estimate with a margin, not fixed. A governance transaction whose
  limit passes twice the median of the same call's last 20 sends on this installation raises
  an alert, and the transaction is still sent. Gas depends on the installation (the trust
  chain's depth, the accreditations stored in the Trusted Issuers Registry, the DID
  documents' keys), so a call is compared with its own history: an opened or executed status
  decision with those of the same action, since only a reinstatement reads the trust chain.
  Figures measured elsewhere, such as the table in `contracts/README.md`, are not used.
- Live role removal, account deactivation and ancestor revocation invalidate access.
  Human four-eyes approval is independent of contract role quorum.
- The back office never executes a decision on chain before a second person approved it, but the
  contract counts roles: a TI key and the supervisory authority's are a quorum too, and any signer
  may execute. A case executed that way is in force on the ledger, so the back office takes its
  standing over, records it without an approver (a rejection that came too late stays on record)
  and alerts the TI. A case that finds the licence already suspended or revoked on the registry
  takes that standing over as well.
- Ordinary lifecycle authority is registry-wide, not per TI. Every issuer, status
  manager and auditor reads every TI's licences, and any two different status
  managers can propose and approve a suspension, revocation or reinstatement of any
  licence; the back office then executes it with that licence's TI keys.
  A self-registered TI receives the status manager role, so the installation trusts
  each TI's staff with all TIs' licences. Only emergency suspension is limited
  to the own TI (or, for a TAO or the RTAO, to the TIs below it).
- Collection uses the current published schema, holder proof and a fresh credential
  UUID, retaining the provisional registration alias. The licence's record is
  registered after commit; before collection there is no record, and status
  decisions apply locally.
- A TAO or TI is appointed by its own DID, which it registered in the DID Registry
  with its own wallet. Its accreditor reserves its attribute in the Trusted Issuers
  Registry and issues its accreditation (VerifiableAccreditationToAccredit or
  ToAttest); the organization downloads it and stores it in the registry with its
  wallet, after listing the back-office's purpose-separated KMS keys in its DID
  document. The back office never writes either for it, and acts for it only once
  the registries show both. Public keys must be confirmed before activation. Key lookup uses the signed issuance timestamp, including its
  fractional seconds, and does not substitute a current key after failed history lookup.
- Verification checks signature, holder binding, disclosures, schema, trust and the
  licence's record (TI, credential hash, validity, standing) separately. Public evidence excludes holder DID, raw tokens,
  private notes and salts. Disclosed attributes are encrypted, hidden at expiry
  and physically purged by the worker.
- Presentation results have one authorized reader. The first terminal callback wins;
  nonce, state and deadline remain bound. A holder's refusal (OpenID4VP error
  response `access_denied`, accepted only after the request object was fetched) is
  such a terminal answer, read as `declined`; error responses carry no proof, so
  anyone who saw the QR code could also send one. A holder may withdraw a presentation
  later, by its nonce, of which only the digest is kept: the disclosed attributes are
  erased at once instead of at their deadline, the verdict and its evidence stay, and
  every reader gets `withdrawn_at`. Registry fetches and DCQL claim
  paths are bounded; invalid envelopes do not expose attributes.
- Lifecycle decisions commit during provider outages. Execution requires a confirmed
  matching contract outcome. Retained signed transactions stay pinned to their
  network, contract and signer and are reconciled before replacement work.
- Audit and encrypted decision snapshots are distinct from timestamp transport.
  Cleanup removes only expired unused signing intents, not consumed signature
  evidence, decision history or immutable journal entries.
- The Wallet derives backup keys from its recovery phrase and encrypts/restores
  locally. Backup storage uses verified public material and opaque ciphertext,
  without a separate operator account or holder DID. Untrusted payload fields
  cannot replace the verified backup key.
- The exchange relay (`/exchange-relay/v1/exchanges/`, `PLR_EXCHANGE_RELAY_ENABLED`)
  lets a verifier reach a holder's phone that is on another network. The holder's
  wallet opens the exchange and long-polls for the verifier's requests; both
  directions are encrypted between the two phones, so the relay passes envelopes and
  the exchange token on without reading them. It is the one store kept in process
  memory by design: exchanges live minutes, nothing is persisted or logged, and the
  limits (exchanges in all and per address, queued requests, body size, lifetime)
  bound it. Several API replicas would need sticky routing for it.

## Failure behavior and limits

Business decisions commit before identifier-only Redis submissions. Failed
submission is logged; database safety sweeps recover pending work. Worker/API
lifetimes are independent. Graceful worker shutdown drains active jobs; forced
termination permits stalled redelivery. See [background execution](background.md)
for priorities, intervals, retry budgets and nonce ordering.

KMS may return a signature before PostgreSQL records it; that uncertainty window
cannot be recovered from a signature that was never persisted. Persisted signed
outcomes have durable reconciliation. A warm process can use already unwrapped
keys during an outage; a cold process refuses protected operations until KMS
returns. HTTP readiness proves schema/database access, not provider readiness.

Concurrent first backup inserts can produce one conflict. Deleting a backup
removes its version history; a still-fresh signed deletion can delete a recreated
row. These are current storage limits, not exactly-once or replay-history guarantees.

Real EBSI DID/TIR publication is manual; in development it goes through the
development EBSI service. Timestamps use Core v1 commit/reveal. See
[EBSI profiles](ebsi-profiles.md). LocalStack, the development EBSI service over
EBSI's registry contracts and local contracts are test providers; real provider
acceptance and native-device acceptance require their own validation.
