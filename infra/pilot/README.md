# A demonstration installation on EBSI's pilot

`docker-compose.pilot.yml` runs the back-office on this machine against EBSI's pilot network:
a Core API v1 node (`/v1/did-registry`, `/v1/issuers-registry`, `/v1/schemas-registry`,
`/v1/auth`, `/v1/ledger`) and the TAO's licence registry and governance contract deployed
there. There is no EBSI mock and no local ledger. What the organizations did on EBSI with their
own wallets is taken as it is:

| On the pilot | Where it comes from |
|---|---|
| The RootTAO, TAO and TI DIDs, and their accreditations in the Trusted Issuers Registry | the organizations' own wallets (`env.example` names the DIDs and attributes) |
| The licence schema and its status entry in the Trusted Schemas Registry | EBSI, on the project's request (`PLR_TSR_SCHEMAS`, `PLR_STATUS_ENTRY_SCHEMA`) |
| The TAO's licence registry and governance contract | deployed by the TAO through EBSI's Proxy Factory from the registered templates (CertificateRegistry v2, CertificateGovernance v3) |
| The TI set up on the governance contract (A and B keys, the supervisory authority as C) | `addTi`, sent by the TAO (`scripts/pilot.ts add-ti`) |
| The right to call the two contracts through the Ledger API | a `VerifiableAuthorisationToInvoke` per caller and contract, issued by the contracts' deployer, the TAO (`scripts/pilot.ts invoke`) |

The back-office signs with the organizations' keys from a local KMS, imported once by the pilot
seed and put through the key ceremony, which checks each against the DID document that lists it.

Everything the installation sends to the pilot is real and public: a collected licence is
recorded on the registry (`registerCertificate`), and suspensions, revocations and rule changes
are governance transactions. Gas is free on the pilot.

## The keys

`~/.plr-pilot/keys.json`, readable by its owner only (`chmod 600`), never in the repository:

```json
{
  "rtao": { "did": "did:ebsi:…", "es256k": "0x…", "es256": "0x…" },
  "tao": { "did": "did:ebsi:…", "es256k": "0x…" },
  "ti": { "did": "did:ebsi:…", "es256k": "0x… (role A)", "es256": "0x… (licences)", "roleB_es256k": "0x… (role B)" },
  "cosigner": { "did": "did:ebsi:…", "es256k": "0x…" }
}
```

Each is a key its DID document lists: the RootTAO's P-256 key signs the registry's authorisation
requests, the TAO's secp256k1 key acts as the TAO on its governance contract, the TI's P-256 key
signs licences (assertionMethod) and its two secp256k1 keys are its roles A and B
(capabilityInvocation). A cosigner whose DID is the TAO's or the RootTAO's votes in its role from
the console, with that organization's key held here; it needs a VerifiableAuthorisationToInvoke for
the governance contract from the TAO (`scripts/pilot.ts invoke --holder rtao`). Any other cosigner
signs and vetoes with its own key outside the back-office.

## Once: the authorisations to call the contracts

On Core API v1 the contracts' deployer issues the `VerifiableAuthorisationToInvoke` that a
`ledger:invoke:<contract>` token needs, naming the contracts in `credentialSubject.contractAddress`.
From `back-office/`, with the TAO's attribute:

```sh
export PLR_PILOT_TAO_ATTRIBUTE=85c21b50b73f15442dba85c5d57bbdb138402897f4e5db7acaa90fc0f3a5380e
node scripts/pilot.ts invoke --holder tao --contracts governance --validity-days 30
node scripts/pilot.ts invoke --holder ti --contracts governance --validity-days 30
node scripts/pilot.ts invoke --holder ti --contracts registry --validity-days 30
node scripts/pilot.ts invoke --holder cosigner --contracts governance --validity-days 30
node scripts/pilot.ts token --holder ti --contract registry   # EBSI accepts it: a two-hour token
```

They are saved in `~/.plr-pilot/invoke/`; issue them again before they end. If the TI is not set
up on the governance contract yet, `node scripts/pilot.ts add-ti` simulates `addTi` and `--send`
sends it (with `PLR_PILOT_TI_ATTRIBUTE` and `PLR_PILOT_TI_ACCREDITED_UNTIL`).

## Start

From `infra/`:

```sh
cp pilot/env.example pilot/.env   # set PLR_PUBLIC_HOST and PLR_BIND_ADDRESS to this machine's LAN address
docker compose --env-file pilot/.env -f docker-compose.pilot.yml up -d --build --wait
docker compose --env-file pilot/.env -f docker-compose.pilot.yml run --rm --no-deps \
  -v ~/.plr-pilot:/run/pilot:ro backend node scripts/seed-pilot.ts
```

The seed is idempotent and writes nothing to EBSI. It makes the accounts `supervisor` (the
RootTAO), `tao` (the TAO), `alice` (the TI, role A) and `bob` (role B), password
`PLR_DEV_PASSWORD`; imports the keys; confirms the TI as an issuer against the Trusted Issuers
Registry; and stores the authorisations. The console is at `http://<PLR_PUBLIC_HOST>:8000`.

Stop with `docker compose --env-file pilot/.env -f docker-compose.pilot.yml stop`; `down -v`
deletes the database and the imported keys (the seed brings them back).

## The Wallet on a phone

The phone must reach `PLR_PUBLIC_HOST` (the same Wi-Fi). From `holder-wallet/android/`, with
the pilot's settings in the build (they override `holder-wallet/.env`; an empty value does not):

```sh
export BACKOFFICE_URL=http://<PLR_PUBLIC_HOST>:8000 \
  EBSI_URL=https://api-pilot.ebsi.dmrid.gov.cy EBSI_API=core-v1 \
  LICENCE_REGISTRY=0xF7B4F0d80658B01C9398fb05c6155fCE1abdF307 \
  EBSI_PROXY_FACTORY=0x5412c85E09b7399eC97a305232Ac3370B21c43B0 \
  CONTRACT_TEMPLATES=CertificateRegistry@2,CertificateGovernance@3 \
  LEDGER_CHAIN_ID=6179 EBSI_SUPPORT_OFFICE_DID=did:ebsi:zegYmCZvgfH76GctGjGBAEW \
  TMPDIR="$(mktemp -d)"   # a fresh bundler cache, so no earlier settings are reused
./gradlew :app:assembleDebug -PplrTestVariant=true -PreactNativeArchitectures=arm64-v8a
adb install -r app/build/outputs/apk/debug/app-debug.apk   # com.atestwallet.app.plrtest
```

The test build carries its JavaScript and installs beside a Wallet already on the phone. The
Wallet trusts the registry through EBSI's Proxy Factory: it was deployed from the registry
template and its governance from the governance template, and the governance names the TAO that
accredited the licence's TI. The trust chain ends at the RootTAO, which authorised itself on
this network, so the RootTAO's DID is the anchor (`EBSI_SUPPORT_OFFICE_DID`,
`PLR_TRUSTED_ROOT_DIDS`).
