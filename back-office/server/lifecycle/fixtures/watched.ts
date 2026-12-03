import { postgresAlerts } from '../alerts.ts';
import { postgresCosigners } from '../cosigners.ts';
import { governanceWatch } from '../governance-watch.ts';
import { testLedger } from './ledger.ts';
import { lifecycleFixture } from './runtime.ts';

/**
 * A fixture with the watcher over the test ledger's governance contract, the TI's keys as its
 * closers, and the services under test. Every check of a run shares that contract: the watcher
 * starts where this fixture does, so it looks at this TI and not at all the earlier ones.
 * @param options - The TI's policies, cosigners and proposal lifetime (the pilot's by default).
 * @param watch - Further watcher options; each TI's keys and accreditation are looked at in every
 * run.
 * @returns The fixture, the watcher and the services.
 */
export async function watchedFixture(
  options: Parameters<typeof lifecycleFixture>[2] = {},
  watch: Partial<Parameters<typeof governanceWatch>[1]> = {},
) {
  const network = await testLedger();
  const start = await network.provider.getBlockNumber();
  const f = await lifecycleFixture(undefined, undefined, options);
  for (const table of ['governance_ballots', 'governance_tis', 'governance_watch_cursors'])
    await f.database.query(`DELETE FROM ${table} WHERE contract = $1`, [network.governance]);
  const watcher = governanceWatch(f.database, {
    chainId: network.chainId,
    provider: network.provider,
    contracts: async () => [{ governance: network.governance, block: start }],
    ledgerFor: async () => f.ledger,
    closersFor: async (did) => (did === f.did ? [f.signers.A, f.signers.B] : []),
    supervisorDid: network.supervisorDid,
    protection: f.protection,
    blocksPerRun: 1_000_000,
    standingSeconds: 0,
    ...watch,
  });
  const alerts = postgresAlerts(f.database);
  /**
   * This fixture's alerts of a kind.
   * @param kind - Alert kind.
   * @returns The alerts, oldest first.
   */
  const raised = async (kind: string) =>
    (
      await f.database.query(
        'SELECT * FROM governance_alerts WHERE kind=$1 AND organization_id=$2 ORDER BY id',
        [kind, f.organizations[2]],
      )
    ).rows;
  /**
   * The TAO's change of the TI's cosigners.
   * @param renew - How a renewal the TAO decided is stated on the contract first, if it is.
   * @returns The service.
   */
  const cosigners = (renew?: (organizationId: string) => Promise<unknown>) =>
    postgresCosigners(f.database, {
      provider: network.provider,
      pairOf: async () => ({
        taoId: f.organizations[1],
        taoDid: network.taoDid,
        governance: network.governance,
        registry: network.registry,
        block: start,
      }),
      taoSigner: async () => network.tao,
      watcher,
      renew,
      supervisorDid: network.supervisorDid,
    });
  const tiId: string = await f.contract.computeTiId(f.did);
  return { f, network, watcher, alerts, raised, cosigners, tiId };
}
