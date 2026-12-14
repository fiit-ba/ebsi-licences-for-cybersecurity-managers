# Atest Professional License Registry

Atest is a professional-licence platform with three connected parts:

- the **Back Office** issues credentials (OpenID4VCI 1.0), verifies presentations
  (OpenID4VP 1.0 with DCQL), and suspends and revokes credentials;
- the **Atest Wallet** stores holder keys and credentials on iOS or Android;
- the **ledger** keeps each collected credential's record on the licence
  registry, and each issuer's suspension and revocation decisions on the
  governance contract: opened and signed by the issuer's own keys, co-signed or
  vetoed by the supervisory authority.

The repository also contains EBSI's registry contracts with a development service
that serves EBSI's APIs over them, both as EBSI's pilot network serves them and as
Core API v1, the licence registry and its
governance, and the infrastructure needed to run the complete development
environment.

## What it does

- **Issuance:** a TI's operator issues a licence in the console. The holder collects
  it with OpenID4VCI 1.0 (pre-authorized code and a separately delivered 6-digit
  PIN as `tx_code`; five wrong PINs lock the offer, and the TI can re-offer). The
  licence is a W3C Verifiable Credential (data model 1.1, JWT, EBSI
  VerifiableAttestation) bound to a key the wallet derives for that issuer, with
  every attribute selectively disclosable.
- **The record on chain:** once collected, the licence's record (standing, validity,
  hash of the signed credential) is registered on the licence registry. It is
  the only status there is; suspension, revocation and reinstatement go through
  the governance contract, under the issuing TI's own rules. Under the pilot rules a
  decision needs two of three roles: the TI's two keys (A, B) and the supervisory
  authority (C) as cosigner. Revocations and rule changes also wait out a 24-hour
  timelock, during which any of the three may veto them. Only the TI's own keys open a
  decision or a rule change; the supervisory authority signs or vetoes, and asks the
  TI when it wants a licence suspended or revoked. A licence revoked before it was
  collected is recorded suspended, then revoked through the same quorum.
- **Trust in the issuer:** each TAO has its own licence registry and governance
  contract, which serve all its TIs; the back-office deploys a new TAO's pair through
  EBSI's Proxy Factory, and verifiers recognise it there. The TAO acts on its
  contract with any key its DID document lists, and states there when each TI's
  accreditation ends. Past that date, or once the Trusted Issuers Registry no longer
  accredits it, a TI can still suspend and revoke, but no longer record or reinstate a
  licence. Verifiers, the back office's and the Wallet's, refuse its licences.
- **Presentation:** a verifier asks with OpenID4VP 1.0 and a DCQL query; the holder
  chooses what to share among the combinations the verifier accepts, or declines,
  which the verifier learns at once.
- **Oversight:** the back office watches every governance contract and shows alerts in
  the console, each operator seeing their own organization's:
  - cosigner changes, and the open decisions they ended;
  - a TI whose role C is not held by the supervisory authority;
  - signatures that stopped counting, or count again;
  - approvals about to lapse, and rule changes that loosen a policy;
  - decisions vetoed or lapsed on the ledger;
  - proposals it closed because the key that opened them was replaced;
  - accreditations about to end;
  - the supervisory authority's requests to a TI, and the TI's answers;
  - transactions that need more gas than usual (by default, over twice as much).

  It also does what any signer may: it expires lapsed proposals and closes those left
  behind by a replaced key. A TAO changes a TI's cosigners from the console only after
  seeing which open decisions the change will end.

- **Without the back office:** a holder presents phone to phone over Wi-Fi, and the
  verifying phone checks the licence against EBSI's registries and the ledger alone.
  Phones that do not share a Wi-Fi exchange the presentation through the back office's
  relay, which passes on only what is encrypted between the two phones.
  Holding and presenting licences need no server; issuing does, since the back
  office is the issuer.
- **The wallet's protection:** a PIN unlocks it, and going to the background locks
  it on every screen. Its identity comes from a recovery phrase and its encrypted
  backup can be restored on another phone.

## Pilot installation

An installation runs on EBSI's pilot network at <https://atest.blockfinlab.xyz>; its
verification page is <https://atest.blockfinlab.xyz/verify>. A Wallet built without
a `holder-wallet/.env` uses it by default (`holder-wallet/.env.pilot`, see
[docs/WALLET_BUILD.md](docs/WALLET_BUILD.md)).

## Quick start

Install Node.js 24, Docker with Compose, Yarn 1.22, `jq` and
[Foundry](https://getfoundry.sh), then start from the repository root:

```sh
./start-mvp.sh
```

The launcher detects a device-reachable LAN address, prepares configuration and
dependencies, starts Besu and the service containers, deploys EBSI's registries
and the licence registry with its governance whenever their sources change,
bootstraps demonstration data, and starts the web console and Metro. It prints the
current URLs and the commands for a connected phone.

The default development password for newly created demonstration accounts is
`Atest-2026!Demo`. It can be changed with `PLR_DEV_PASSWORD` before the first
bootstrap. Never use demonstration credentials in a hosted installation.

Stop the environment without deleting PostgreSQL, KMS or Besu data:

```sh
./stop-mvp.sh
```

For manual configuration, recovery procedures and a description of the seeded
roles, follow the [local installation guide](docs/GUIDE.md).

## Services

The launcher prints the effective host. With the default ports, it exposes:

| Service                  | Address               |
| ------------------------ | --------------------- |
| Operator website and API | `http://<host>:8000/` |
| Vite development website | `http://<host>:5173/` |
| Development EBSI service | `http://<host>:8090/` |
| Besu JSON-RPC            | `http://<host>:8545/` |
| Metro                    | `http://<host>:8081/` |

The launcher starts Vite by default. For frontend-only development, run
`npm run dev` in `back-office/`; it uses `http://127.0.0.1:5173` and proxies the
local API and ledger.

## Mobile Wallet

The normal launcher starts Metro. Install the app from another terminal:

```sh
cd holder-wallet
yarn ios --device --no-bundler
# or
yarn android --no-bundler
```

For Xcode, open `holder-wallet/ios/atestwallet.xcworkspace`. A physical phone
must be able to reach the host ports listed above. See [Wallet build and release](docs/WALLET_BUILD.md)
for prerequisites, environment variables, signing and release builds, and
[Atest Wallet](docs/WALLET.md) for holder workflows and architecture.

## Repository layout

- `back-office/` — TypeScript API, background worker and React operator console
- `contracts/` — licence registry, its governance and EBSI's registry contracts
  (Foundry), deployment scripts and tests
- `holder-wallet/` — Expo bare / React Native application and native projects
- `infra/` — Docker Compose, Besu, local KMS and the development EBSI service
- `mvp-scripts/` — implementation behind `start-mvp.sh` and `stop-mvp.sh`
- `docs/` — central user, development and deployment documentation
- `schemas/` — the JSON Schemas to register in EBSI's Trusted Schemas Registry on the pilot

## Documentation

Start with the [documentation index](docs/README.md). The main references are:

- [Local installation and bootstrap](docs/GUIDE.md)
- [Atest Wallet usage and architecture](docs/WALLET.md)
- [Wallet build and release](docs/WALLET_BUILD.md)
- [Hosted installation](docs/PRODUCTION.md)
- [Architecture and security boundaries](back-office/docs/architecture.md)
- [Runtime configuration](back-office/docs/configuration.md)
- [Validation commands](back-office/docs/validation.md)
- [Contracts: licence registry and governance](contracts/README.md)
- [Schemas for EBSI's pilot network](schemas/README.md)
- [Contributing, support and security reporting](docs/CONTRIBUTING.md)
- [Changelog](CHANGELOG.md)

## Licence

The repository's own code is licensed under the [MIT License](LICENSE.md), as is
each part (`back-office/`, `contracts/`, `holder-wallet/`, `infra/`), except EBSI's
registry contracts in `contracts/local/ebsi-mock/`, which keep EBSI's EUPL 1.2.

Third-party components remain subject to their own terms. The
[third-party component list](sbom/README.md) names every one, with its version
and licence, for each part, and as a CycloneDX SBOM. It is generated from the
lockfiles by `node sbom/generate.mjs`, and CI fails when it is out of date.
