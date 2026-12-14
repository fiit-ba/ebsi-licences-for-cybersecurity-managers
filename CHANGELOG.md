# Changelog

The repository is released as a whole. A release's tag, `vX.Y.Z`, is the version
that the Back Office, the contracts and the Atest Wallet carry.

## 1.0.0 — 2026-12-14

The first release: a licence's whole life on EBSI's pilot network, from issuance
to presentation, suspension and revocation.

- **Back Office 1.0.0.** Issues licences with OpenID4VCI 1.0 (pre-authorized code
  and a separately delivered 6-digit PIN) and verifies presentations with
  OpenID4VP 1.0 and DCQL. Its console runs the governance workflows (suspension,
  revocation, reinstatement, rule and cosigner changes) and shows each operator
  the alerts for their organization's governance contracts. It also relays
  encrypted presentations between phones that do not share a Wi-Fi.
- **Contracts 1.0.0.** The licence registry and its governance contract, one pair
  per TAO, deployed through EBSI's Proxy Factory. A decision needs two of three
  roles: the TI's keys A and B and the supervisory authority's C. Revocations
  and rule changes wait out a 24-hour timelock, during which any of the three
  may veto them. The contracts include the fixes from their audit and
  CODESPECT's stateful fuzzing suite.
- **Atest Wallet 1.0.0** (Android `versionCode` 31, iOS build 30). Holds the
  holder's keys and licences on iOS and Android behind a PIN, with a recovery
  phrase and an encrypted backup. Presents with selective disclosure, phone to
  phone or to a verifier, and checks another phone's licence against EBSI's
  registries and the ledger without the back office. Built without a
  `holder-wallet/.env`, it uses the pilot installation at
  <https://atest.blockfinlab.xyz>.
- **Schemas.** Version 2 of the licence and its status entry schema, submitted
  to EBSI's Support Office for registration on the pilot network.
- **Infrastructure.** Docker Compose for development and hosted installations,
  with Besu, a local KMS, Valkey and the development EBSI service. The
  development EBSI service stays at 0.1.0: it stands in for EBSI during
  development and is not part of a hosted installation.
- **Documentation.** Local and hosted installation, wallet build and release,
  architecture, the specification, the console and wallet user manuals, and the
  third-party component lists with a CycloneDX SBOM for each part.

No signed wallet build is attached. A pilot or store build is signed with the
real upload key, as [Wallet build and release](docs/WALLET_BUILD.md) describes.
