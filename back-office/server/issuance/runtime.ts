import { auditedLedgerSigner } from '../keys/ledger-signing.ts';
import { jwkAddress } from '../ebsi/runtime.ts';
import { consoleLedger } from '../lifecycle/console-ledger.ts';
import { postgresConsoleGovernance } from '../lifecycle/console-governance.ts';
import { postgresGovernanceDelivery } from '../lifecycle/delivery.ts';
import { postgresAudit } from '../audit/service.ts';
import { postgresEmergencyDelivery } from '../lifecycle/emergency-delivery.ts';
import { emergencyLedger } from '../lifecycle/emergency-ledger.ts';
import { postgresEmergencySuspension, postgresPendingSuspension } from '../lifecycle/emergency.ts';
import { governanceActions } from '../lifecycle/governance.ts';
import { governanceWatch } from '../lifecycle/governance-watch.ts';
import { postgresAlerts } from '../lifecycle/alerts.ts';
import { postgresCosigners } from '../lifecycle/cosigners.ts';
import { postgresLedgerRevocation } from '../lifecycle/reopen.ts';
import { postgresSupervisorRequests } from '../lifecycle/supervisor-requests.ts';
import { postgresStatusProposals } from '../lifecycle/proposals.ts';
import { postgresLicenceList } from '../lifecycle/licences.ts';
import { postgresStandingRefresh } from '../lifecycle/standing.ts';
import { tsrCredentialValidation } from '../verification/schema-validation.ts';
import { configuredVerification } from '../verification/runtime.ts';
import { Contract, getAddress, type Signer } from 'ethers';
import { GOVERNANCE_ABI } from '../../shared/governance-contract.ts';
import { tiIdOf } from '../lifecycle/ti-governance.ts';
import { promoteGovernanceKey } from '../keys/governance-keys.ts';
import { ceremonyKmsClient, kmsKeyCeremony } from '../keys/kms-provider.ts';
import {
  contractTemplates,
  factoryDeployments,
  taoContractDirectory,
  type TaoContractDirectory,
  type TaoContracts,
} from '../lifecycle/tao-contracts.ts';
import type { ConsoleLedgers } from '../lifecycle/console-governance.ts';
import type { EmergencyLedger } from '../lifecycle/emergency-ledger.ts';
import type { GovernanceActions } from '../lifecycle/governance.ts';
import type { LicenceLedger } from './types.ts';
import type { LicenceRegistries } from '../verification/types.ts';
import { licenceRegistries, UntrustedRegistry } from '../verification/registry-trust.ts';
import { ebsiIssuerTrust } from './ebsi-trust.ts';
import { governanceLedger } from './governance-ledger.ts';
import { createIssuer } from './issuer.ts';
import { postgresKmsIssuerSigning, postgresAuthorizationSigning } from './kms-signing.ts';
import { configuredEbsi } from '../ebsi/runtime.ts';
import type { Protection } from './protection.ts';
import { configuredFieldProtection } from '../keys/field-protection.ts';
import type { Pool } from 'pg';
import type { trustedSchemaRegistry } from '../schemas/tsr.ts';

const requiredSettings = [
  'BACK_OFFICE_PUBLIC_ORIGIN',
  'AWS_REGION',
  'PLR_TIR_URL',
  'PLR_DIDR_URL',
  'PLR_TSR_URL',
  'PLR_TRUSTED_ROOT_DIDS',
  'PLR_LEDGER_STATUS_ENTRY_SCHEMA_URL',
  'PLR_LEDGER_CHAIN_ID',
  'PLR_LEDGER_RPC_URL',
];

/**
 * Validate an environment setting as a plain HTTP(S) URL.
 *
 * @param value - Environment value.
 * @param name - Setting name used in errors.
 * @returns The accepted URL object.
 * @throws Error for missing or invalid configuration.
 */
function requiredUrl(value: string | undefined, name: string) {
  const url = new URL(value!);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error(`${name} must be an HTTP(S) URL without credentials or a fragment.`);
  }
  return url;
}

/**
 * Build enabled issuance, verification and governance runtime adapters.
 *
 * @param database - PostgreSQL pool.
 * @param registry - Trusted schema registry.
 * @param env - Environment settings; defaults to process.env.
 * @param accreditationGuard - Existing per-issuer cached accreditation policy, when composed by the server.
 * @param ensureIssuer - Existing first-issuance onboarding operation, composed without registration locks.
 * @param protectedFields - Optional already-composed field protection, including isolated test dependencies.
 * @param renewAccreditation - States a TI's current accreditation on its governance contract, before its TAO changes its cosigners there.
 * @returns The configured adapters and cleanup operation, or undefined when disabled.
 * @throws Error for missing/inconsistent settings; KMS, network and adapter initialization errors.
 */
export async function configuredIssuer(
  database: Pool,
  registry: ReturnType<typeof trustedSchemaRegistry>,
  env = process.env,
  accreditationGuard?: ReturnType<typeof ebsiIssuerTrust>['ensureAccredited'],
  ensureIssuer?: (organization: string, actor: number) => Promise<void>,
  protectedFields?: Protection & { close?(): void },
  renewAccreditation?: (organizationId: string) => Promise<unknown>,
) {
  const enabled = env.BACK_OFFICE_ISSUANCE_ENABLED ?? 'false';
  if (enabled === 'false') return undefined;
  if (enabled !== 'true') throw new Error('BACK_OFFICE_ISSUANCE_ENABLED must be true or false.');

  const missing = requiredSettings.filter((name) => !env[name]?.trim());
  if (missing.length) throw new Error('Missing issuance settings: ' + missing.join(', '));
  const protection = protectedFields ?? configuredFieldProtection(database, env);
  const publicOrigin = requiredUrl(env.BACK_OFFICE_PUBLIC_ORIGIN, 'BACK_OFFICE_PUBLIC_ORIGIN');
  if (publicOrigin.href !== publicOrigin.origin + '/')
    throw new Error('Expected an issuer origin without a path or query.');
  const ledgerStatusSchema = requiredUrl(
    env.PLR_LEDGER_STATUS_ENTRY_SCHEMA_URL,
    'PLR_LEDGER_STATUS_ENTRY_SCHEMA_URL',
  );
  const chainId = Number(env.PLR_LEDGER_CHAIN_ID);
  if (!Number.isSafeInteger(chainId) || chainId < 1)
    throw new Error('PLR_LEDGER_CHAIN_ID must be a positive integer.');
  const trust = ebsiIssuerTrust({
    tirUrl: env.PLR_TIR_URL!,
    didRegistryUrl: env.PLR_DIDR_URL!,
    didRegistryContract: env.PLR_DIDR_CONTRACT,
    trustedRoots: env
      .PLR_TRUSTED_ROOT_DIDS!.split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  });
  // Each TAO has its own licence registry and governance contract: every record, case and
  // emergency goes to the pair of its TI's TAO. A pair deployed beforehand becomes its TAO's.
  const existing =
    env.PLR_GOVERNANCE_CONTRACT?.trim() && env.PLR_LICENCE_REGISTRY?.trim()
      ? {
          governance: env.PLR_GOVERNANCE_CONTRACT.trim(),
          registry: env.PLR_LICENCE_REGISTRY.trim(),
          block: Number(env.BACK_OFFICE_GOVERNANCE_DEPLOYMENT_BLOCK ?? 0),
        }
      : undefined;
  const factory = env.PLR_PROXY_FACTORY?.trim() ? getAddress(env.PLR_PROXY_FACTORY.trim()) : '';
  const templates = contractTemplates(env.PLR_CONTRACT_TEMPLATES);
  let directory: TaoContractDirectory | undefined;
  let deployedByFactory: ((address: string) => Promise<boolean>) | undefined;
  // Every signed transaction goes through EBSI's Ledger API; a call to a TAO's pair or to EBSI's
  // Proxy Factory (Trusted Contracts) carries a ledger:invoke token for its organization.
  const ebsi = configuredEbsi(
    database,
    env,
    async (address) =>
      address === factory ||
      Boolean(await directory?.byContract(address)) ||
      Boolean(deployedByFactory && (await deployedByFactory(address))),
  )!;
  const { provider, kms } = ebsi;
  directory = taoContractDirectory(database, { existing, provider });
  deployedByFactory = factory ? factoryDeployments(provider, factory) : undefined;
  const confirmations = Number(env.BACK_OFFICE_LEDGER_CONFIRMATIONS ?? 1);
  // KMS key creation for a TI's new A and B keys, made from its own account.
  const ceremony = env.AWS_REGION ? ceremonyKmsClient(env) : undefined;
  try {
    const roleSigners = new Map<string, Promise<Signer>>();
    /**
     * An organization's A or B governance key.
     * @param organizationId - The TI's organization.
     * @param role - Body role.
     * @param pair - The pair the key acts on.
     * @returns One pinned, purpose-bound audited KMS signer per key and process, limited to the
     * pair.
     * @throws Missing-key, wrong-purpose, KMS or DB errors.
     */
    function organizationKey(organizationId: string, role: 'A' | 'B', pair: TaoContracts) {
      const cacheKey = organizationId + ' ' + role;
      let signer = roleSigners.get(cacheKey);
      if (!signer) {
        signer = (async () => {
          const purpose = role === 'A' ? 'governance_role_a' : 'governance_role_b';
          const key = await ebsi.ledgerSigner(organizationId, purpose);
          const other = await database.query(
            `SELECT 1 FROM issuer_signing_keys WHERE kms_key_id=$1 AND (organization_id<>$2 OR purpose<>$3)`,
            [key.keyId, organizationId, purpose],
          );
          if (other.rowCount)
            throw new Error('A body role key cannot share another signing purpose.');
          return auditedLedgerSigner(database, key, {
            keyId: key.keyId,
            purpose,
            chainId,
            deployment: { governance: pair.governance, registry: pair.registry },
          });
        })().catch((error) => {
          roleSigners.delete(cacheKey);
          throw error;
        });
        roleSigners.set(cacheKey, signer);
      }
      return signer;
    }
    /**
     * Resolve the issuing TI's A or B governance key on one pair when signature work needs it.
     * A TI another TAO took over is an organization under each TAO, and each pair knows the keys of
     * its own. One its TAO accredited again is two organizations on the same pair: the key that
     * holds the role there is the one that acts.
     * @param issuerDid - The TI whose licence the transaction concerns.
     * @param role - Body role: A proposes, registers and suspends at once; B approves.
     * @param pair - The pair the transaction goes to.
     * @returns The organization's key for the role. When the contract has made one of the TI's
     * newer keys the role's (a key change the TI proposed), that key becomes the one that signs.
     * @throws Unknown-TI, missing-key, wrong-purpose, KMS or DB errors.
     */
    async function roleKey(issuerDid: string, role: 'A' | 'B', pair: TaoContracts) {
      const { rows } = await database.query<{ id: string }>(
        `SELECT ti.id FROM accredited_organizations ti
         JOIN accredited_organizations tao ON tao.id=ti.parent_id AND tao.did=$2
         WHERE ti.did=$1 AND ti.kind='ti' ORDER BY ti.revoked_at DESC NULLS FIRST, ti.selected_at DESC`,
        [issuerDid, pair.taoDid],
      );
      if (!rows.length) throw new Error("The licence names no TI of this pair's TAO.");
      const reader = new Contract(pair.governance, GOVERNANCE_ABI, provider);
      const expected = role === 'A' ? 1n : 2n;
      const holds = async (address: string) =>
        (await reader.roleOf(tiIdOf(issuerDid), address)) === expected;
      for (const row of rows) {
        const key = await organizationKey(row.id, role, pair).catch(() => undefined);
        if (key && (await holds(await key.getAddress()).catch(() => rows.length === 1))) return key;
      }
      // A key change the TI made on the contract: the new key holds the role now, and signs.
      const purpose = role === 'A' ? 'governance_role_a' : 'governance_role_b';
      for (const row of rows) {
        const promoted = await promoteGovernanceKey(database, {
          organizationId: row.id,
          purpose,
          holdsRole: holds,
        }).catch(() => undefined);
        if (!promoted) continue;
        roleSigners.delete(row.id + ' ' + role);
        ebsi.forgetLedgerSigner(row.id, purpose);
        return organizationKey(row.id, role, pair);
      }
      return organizationKey(rows[0].id, role, pair);
    }
    /**
     * The ledger key of the organization whose DID is a cosigner on one pair, a TAO's, the root's
     * or another TI's of this installation: its DID lists the key, so the key votes in the
     * cosigner's role there.
     * @param did - The cosigner's DID.
     * @param pair - The pair the transaction goes to.
     * @returns The organization's audited ledger signer limited to the pair, or undefined when no
     * organization here has that DID.
     * @throws Missing-key, KMS or DB errors.
     */
    async function cosignerKey(did: string, pair: TaoContracts) {
      const {
        rows: [organization],
      } = await database.query<{ id: string }>(
        `SELECT id FROM accredited_organizations WHERE did=$1
         ORDER BY revoked_at DESC NULLS FIRST, selected_at DESC LIMIT 1`,
        [did],
      );
      if (!organization) return undefined;
      const key = await ebsi.ledgerSigner(organization.id, 'ledger_transactions');
      return auditedLedgerSigner(database, key, {
        keyId: key.keyId,
        purpose: 'ledger_transactions',
        chainId,
        deployment: { governance: pair.governance, registry: pair.registry },
      });
    }
    const adapters = new Map<string, ReturnType<typeof pairAdapters>>();
    /**
     * The adapters of one TAO's pair.
     * @param pair - The pair.
     * @returns Its registry, emergency, governance and console adapters.
     */
    function pairAdapters(pair: TaoContracts) {
      const proposerOf = (issuerDid: string) => roleKey(issuerDid, 'A', pair);
      const signersFor = async (issuerDid: string) => ({
        proposer: await roleKey(issuerDid, 'A', pair),
        approver: await roleKey(issuerDid, 'B', pair),
      });
      return {
        pair,
        ledger: governanceLedger({
          provider,
          signerFor: proposerOf,
          chainId,
          address: pair.registry,
          confirmations,
        }),
        emergency: emergencyLedger({
          chainId,
          address: pair.registry,
          provider,
          signerFor: proposerOf,
          fromBlock: pair.block,
          confirmations,
        }),
        actions: governanceActions({
          chainId,
          address: pair.governance,
          registry: pair.registry,
          provider,
          signersFor,
          fromBlock: pair.block,
          confirmations,
        }),
        console: consoleLedger({
          chainId,
          address: pair.governance,
          registry: pair.registry,
          provider,
          signersFor: (issuerDid, role) => roleKey(issuerDid, role, pair),
          cosignerSigner: (did) => cosignerKey(did, pair),
        }),
      };
    }
    /**
     * The adapters of a pair, made once.
     * @param pair - The pair.
     * @returns Its adapters.
     */
    function adaptersOf(pair: TaoContracts) {
      let made = adapters.get(pair.governance);
      if (!made) adapters.set(pair.governance, (made = pairAdapters(pair)));
      return made;
    }
    /**
     * The adapters of a TI's TAO's pair.
     * @param issuerDid - The TI.
     * @param organizationId - The organization a licence was issued by: the pair of its TAO
     * recorded it, also after another TAO took the TI over.
     * @returns The TAO's adapters.
     * @throws Error while the TAO has no pair.
     */
    async function forIssuer(issuerDid: string, organizationId?: string) {
      const pair = organizationId
        ? await directory!.ofOrganization(organizationId)
        : await directory!.ofIssuer(issuerDid);
      if (!pair) throw new Error(`The TAO of ${issuerDid} has no licence registry yet.`);
      return adaptersOf(pair);
    }
    const ledger: LicenceLedger = {
      chainId,
      contractFor: async (issuerDid, organizationId) =>
        (await forIssuer(issuerDid, organizationId)).pair.registry,
      ensureRegistered: async (record) =>
        (await forIssuer(record.issuer, record.organizationId)).ledger.ensureRegistered(record),
      status: async (statusKey, issuerDid, organizationId) =>
        (await forIssuer(issuerDid, organizationId)).ledger.status(statusKey, issuerDid),
    };
    const emergency: EmergencyLedger = {
      chainId,
      contractFor: async (issuerDid, organizationId) =>
        (await forIssuer(issuerDid, organizationId)).pair.registry,
      suspend: async (record) =>
        (await forIssuer(record.issuerDid, record.organizationId)).emergency.suspend(record),
    };
    const actions: GovernanceActions = {
      chainId,
      contractFor: async (issuerDid, organizationId) =>
        (await forIssuer(issuerDid, organizationId)).pair.governance,
      advance: async (proposal) =>
        (await forIssuer(proposal.issuerDid, proposal.organizationId)).actions.advance(proposal),
      withdraw: async (proposal, reasonHash) =>
        (await forIssuer(proposal.issuerDid, proposal.organizationId)).actions.withdraw(
          proposal,
          reasonHash,
        ),
    };
    const consoleLedgers: ConsoleLedgers = {
      forIssuer: async (issuerDid) => (await forIssuer(issuerDid)).console,
      forOrganization: async (organizationId) => (await forIssuer('', organizationId)).console,
      forContract: async (address) => {
        const pair = await directory!.byContract(address);
        return pair ? adaptersOf(pair).console : undefined;
      },
      all: async () => (await directory!.all()).map((pair) => adaptersOf(pair).console),
    };
    // A verifier trusts a registry a licence names when the chain shows it is the TAO's: through
    // EBSI's Proxy Factory, or without one configured, as a pair recorded here.
    const registries: LicenceRegistries = factory
      ? licenceRegistries({
          provider,
          chainId,
          factory,
          templates,
          cacheSeconds: Number(env.PLR_TRUST_CACHE_SECONDS ?? 600),
        })
      : {
          chainId,
          /**
           * Accept a registry recorded here as the TAO's.
           * @param contract - The registry a credential names.
           * @param taoDid - The TAO that accredited its issuer.
           * @returns Completion when it is that TAO's recorded registry.
           */
          async trust(contract, taoDid) {
            const pair = await directory!.byContract(contract);
            if (!pair || pair.registry !== getAddress(contract) || pair.taoDid !== taoDid)
              throw new UntrustedRegistry('The registry is not a TAO pair recorded here.');
          },
          status: async (contract, statusKey) =>
            adaptersOf((await directory!.byContract(contract))!).ledger.status(statusKey, ''),
        };
    const expireOnChain = env.PLR_GOVERNANCE_EXPIRE_ON_CHAIN ?? 'true';
    const lapseWarningSeconds = Number(env.PLR_GOVERNANCE_LAPSE_WARNING_SECONDS ?? 86_400);
    const accreditationWarningDays = Number(env.PLR_ACCREDITATION_WARNING_DAYS ?? 30);
    const keyWarningDays = Number(env.PLR_SIGNER_KEY_WARNING_DAYS ?? 30);
    const gasAlertFactor = Number(env.PLR_GOVERNANCE_GAS_ALERT_FACTOR ?? 2);
    if (
      !['true', 'false'].includes(expireOnChain) ||
      !Number.isSafeInteger(lapseWarningSeconds) ||
      lapseWarningSeconds < 0 ||
      !Number.isSafeInteger(accreditationWarningDays) ||
      accreditationWarningDays < 0 ||
      !Number.isSafeInteger(keyWarningDays) ||
      keyWarningDays < 0 ||
      !(gasAlertFactor >= 1)
    )
      throw new Error(
        'Set PLR_GOVERNANCE_EXPIRE_ON_CHAIN to true or false, the warning periods to whole numbers and PLR_GOVERNANCE_GAS_ALERT_FACTOR to at least 1.',
      );
    // Reads every TAO's governance contract for what people must hear of, and closes what anyone
    // may close: proposals that read EXPIRED, orphans of a key that lost its role.
    const watcher = governanceWatch(database, {
      chainId,
      provider,
      contracts: async () =>
        (await directory!.all()).map((pair) => ({
          governance: pair.governance,
          block: pair.block,
        })),
      ledgerFor: (address) => consoleLedgers.forContract(address),
      /**
       * The TI's A and B keys, when the TI is one of this installation's on that contract.
       * @param issuerDid - The TI.
       * @param contract - The contract the proposal is on.
       * @returns The keys, A first.
       */
      async closersFor(issuerDid, contract) {
        const pair = await directory!.byContract(contract).catch(() => undefined);
        if (!pair) return [];
        const keys: Signer[] = [];
        for (const role of ['A', 'B'] as const)
          keys.push(
            ...(await roleKey(issuerDid, role, pair).then(
              (key) => [key],
              () => [],
            )),
          );
        return keys;
      },
      supervisorDid: env.PLR_SUPERVISOR_DID || undefined,
      protection,
      confirmations,
      expireOnChain: expireOnChain === 'true',
      lapseWarningSeconds,
      accreditationWarningDays,
      keyWarningDays,
    });
    const statusProposals = postgresStatusProposals(database, { protection });
    const oversight = {
      alerts: postgresAlerts(database),
      cosigners: postgresCosigners(database, {
        provider,
        pairOf: (taoId) => directory!.ofOrganization(taoId),
        /**
         * The TAO's ledger key, as an audited signer limited to its pair: a key its DID lists is
         * the TAO on its governance contract.
         * @param taoId - TAO organization UUID.
         * @param pair - Its pair.
         * @returns The signer.
         */
        async taoSigner(taoId, pair) {
          const key = await ebsi.ledgerSigner(taoId, 'ledger_transactions');
          return auditedLedgerSigner(database, key, {
            keyId: key.keyId,
            purpose: 'ledger_transactions',
            chainId,
            deployment: { governance: pair.governance, registry: pair.registry },
          });
        },
        watcher,
        renew: renewAccreditation,
        supervisorDid: env.PLR_SUPERVISOR_DID || undefined,
        confirmations,
      }),
      requests: postgresSupervisorRequests(database, { proposals: statusProposals, protection }),
      ledgerRevocation: postgresLedgerRevocation(database, protection),
    };
    const deliverApprovedCases = postgresGovernanceDelivery(database, actions, protection);
    const authorization = postgresAuthorizationSigning(
      database,
      postgresKmsIssuerSigning(database, kms, trust.assertionKey, database),
      env.DID ?? env.PLR_ISSUER_DID ?? '',
    );
    const issuer = createIssuer(database, {
      authorization,
      protection,
      publicOrigin: publicOrigin.href,
      ledger,
      ledgerStatusSchema: ledgerStatusSchema.href,
      signingKey: postgresKmsIssuerSigning(database, kms, trust.assertionKey, database),
      ensureAccredited: accreditationGuard ?? trust.ensureAccredited,
      ensureIssuer,
      validateCredential: tsrCredentialValidation(registry),
      accreditationAddress: trust.accreditationAddress,
      schemaAddress: registry.address,
    });
    const verification = await configuredVerification(
      database,
      {
        ledger: registries,
        protection,
        signing: authorization,
        origin: publicOrigin.origin,
      },
      env,
    );
    return {
      ...issuer,
      verification,
      ledgerSignerAddresses: async () => {
        const { rows } = await database.query(
          "SELECT public_jwk FROM issuer_signing_keys WHERE purpose IN ('governance_role_a','governance_role_b','ledger_transactions')",
        );
        return rows.map((row) => jwkAddress(row.public_jwk));
      },
      governance: postgresConsoleGovernance(database, {
        ledgers: consoleLedgers,
        consoleRoles: (env.PLR_GOVERNANCE_CONSOLE_ROLES ?? 'A,B')
          .split(',')
          .map((role) => role.trim().toUpperCase()),
        supervisorDid: env.PLR_SUPERVISOR_DID || undefined,
        keyCeremony: ceremony ? kmsKeyCeremony(ceremony) : undefined,
      }),
      auditProtection: protection,
      audit: postgresAudit(database, protection),
      statusProposals,
      oversight,
      deliverApprovedCases,
      emergencySuspend: postgresEmergencySuspension(database, { protection }),
      deliverEmergencySuspensions: postgresEmergencyDelivery(database, emergency, protection),
      listLicences: postgresLicenceList(database, protection),
      refreshStanding: postgresStandingRefresh(database, {
        status: (key, issuerDid, organizationId) => ledger.status(key, issuerDid, organizationId),
      }),
      contracts: directory,
      watchGovernance: watcher.watch,
      /**
       * Release resources owned by the configured issuance runtime.
       *
       * @returns Completion after closing owned clients/providers.
       */
      async close() {
        try {
          await verification.close();
        } finally {
          ebsi.close();
          ceremony?.destroy();
          protection.close?.();
        }
      },
    };
  } catch (error) {
    ebsi.close();
    protection.close?.();
    throw error;
  }
}
