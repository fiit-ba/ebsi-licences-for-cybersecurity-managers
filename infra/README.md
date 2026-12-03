# Product infrastructure

Follow [installation](../docs/GUIDE.md) for the ordinary TypeScript backend,
frontend, Wallet configuration, empty PostgreSQL bootstrap and KMS ceremonies.
`docker-compose.yml` is the normal development stack; `docker-compose.prod.yml`
is the hosted configuration template, described in [hosted setup](../docs/PRODUCTION.md).

API/console (`backend`) and BullMQ (`worker`) use one image with independent
commands, health checks and shutdown. PostgreSQL migrations precede readiness.
One Redis provides broker DB 0 and cache DB 2. LocalStack supplies development KMS,
and `ebsi-mock` serves EBSI's APIs over EBSI's registry contracts on the ledger,
both as EBSI's pilot network serves them and as Core API v1
([development EBSI service](ebsi-mock/README.md)).

The Besu development ledger lives in `besu/besu-qbft-network/` and runs as
a separate Compose project. Start it there with `docker compose up -d` before
deploying the contracts (EBSI's registries, the certificate registry and its
governance) and starting this stack. Its address, chain and contract addresses are
explicit configuration; `ebsi-mock` reads the deployed addresses from
`contracts/deployments` (`PLR_DEPLOYMENTS_DIR`).
The hosted template uses external KMS/EBSI/ledger and an mTLS edge sidecar.
Both Compose files pass the worker's governance watcher settings
(`PLR_GOVERNANCE_WATCH_SECONDS`, `PLR_GOVERNANCE_EXPIRE_ON_CHAIN`,
`PLR_GOVERNANCE_LAPSE_WARNING_SECONDS`, `PLR_ACCREDITATION_WARNING_DAYS`,
`PLR_SIGNER_KEY_WARNING_DAYS`, `PLR_GOVERNANCE_GAS_ALERT_FACTOR`) with their defaults. Both also pass the
supervisory authority's DID (`PLR_SUPERVISOR_DID`), which the console and the
watcher compare with each TI's role C; it is optional in the hosted template. See
[runtime settings](../back-office/docs/configuration.md).
No command here deploys externally or starts the native Wallet automatically.

The `redis` service runs Valkey (`valkey/valkey:9.1.4`, BSD-3-Clause), the Linux
Foundation's fork of Redis 7.2, which speaks the Redis protocol; Redis itself is
source-available (RSALv2/SSPL) from 7.4 on. Locally it keeps Valkey's defaults,
without explicit AOF or a named volume. Hosted, it requires `REDIS_PASSWORD`,
enables AOF and keeps its data in `valkeydata:/data`; Valkey cannot read the
`redisdata` volume of the earlier `redis:7` template (see
[hosted installation](../docs/PRODUCTION.md)). Persistence applies to **all
logical databases**, including expiring cache data; expiry does not promise
absence of temporary data on disk.
See [background execution and recovery](../back-office/docs/background.md).
