# Changelog

The repository is released as a whole. A release's tag, `vX.Y.Z`, is the version
that the Back Office, the contracts and the Atest Wallet carry.

## 1.0.1 — 2026-12-17

Unit tests now run most of the code, CI holds them to it, and the defects they
found are fixed. The contracts are unchanged, and their audit report is in the
repository.

- **Contracts audit.** CODESPECT's [security assessment](contracts/EBSI-CONTRACTS-AUDIT-REPORT.pdf)
  of the licence registry and its governance contract, of 4 December 2026. It
  combines CODESPECT's review (5 High, 5 Medium, 10 Low and 1 Informational
  findings) with the SpecSiege community review (4 Low), and every finding is
  fixed. Its final commit holds the contracts as this release carries them.
- **Unit test coverage.** Unit tests run at least 90% of the lines of the Atest
  Wallet, the staff console and the Back Office's server, and CI fails below
  that: `yarn test:ci` in the Wallet, `npm run test:console` and
  `npm run test:coverage` in the Back Office. The console's tests are new and
  run on Vitest, React Testing Library and jsdom, which the Back Office's
  component list adds as development components.
- **Atest Wallet 1.0.1** (Android `versionCode` 32, iOS build 31).
  - The organization profile's date field answers the date picker through its
    current callbacks (a day set, cleared or dismissed) in place of the
    deprecated `onChange`.
  - The LACChain helpers no longer throw when they derive keys and addresses
    or sign for the registry, and checking the LACChain mailbox no longer
    throws on a JWT message, so the mailbox is emptied.
  - A DID composed with a derivation path no longer keeps the key's fragment.
- **Back Office 1.0.1.** The console's audit dialog shows the proposal id in its
  title without the spaces typed around it.

No signed wallet build is attached. A pilot or store build is signed with the
real upload key, as [Wallet build and release](docs/WALLET_BUILD.md) describes.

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
