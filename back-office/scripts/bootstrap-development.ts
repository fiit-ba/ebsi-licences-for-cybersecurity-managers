import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const root = fileURLToPath(new URL('../../', import.meta.url));
const infra = join(root, 'infra');
const { values } = parseArgs({
  options: { 'env-file': { type: 'string' }, 'project-name': { type: 'string' } },
});
const compose = [
  'compose',
  ...(values['env-file'] ? ['--env-file', values['env-file']] : []),
  ...(values['project-name'] ? ['--project-name', values['project-name']] : []),
];

/**
 * Run an ordinary local bootstrap phase and report a bounded diagnostic on failure.
 * @param command - Executable, without shell interpolation.
 * @param args - Literal arguments for the owned setup operation.
 * @param options - Optional working directory, environment and captured JSON output.
 * @returns Captured public JSON when requested, otherwise an empty string.
 * @throws Command failures with bounded output, never a serialized environment or credential input.
 */
function run(
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; capture?: boolean; timeout?: number } = {},
) {
  try {
    return (
      execFileSync(command, args, {
        cwd: options.cwd ?? infra,
        env: options.env ?? process.env,
        encoding: 'utf8',
        timeout: options.timeout ?? 180_000,
        maxBuffer: 4 * 1024 * 1024,
        stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      }) ?? ''
    );
  } catch (error) {
    const failure = error as { stderr?: string; message?: string };
    throw new Error(String(failure.stderr ?? failure.message).slice(-3000));
  }
}

try {
  // Refuse hosted configuration before starting services or creating demonstration data.
  const config = JSON.parse(
    run('docker', [...compose, 'config', '--format', 'json'], { capture: true }),
  );
  if (config.services?.backend?.environment?.BACK_OFFICE_DEVELOPMENT !== 'true')
    throw new Error(
      'Use this bootstrap only with the ordinary development Compose. Hosted installations use bootstrap:admin.',
    );
  console.log('Waiting for database migrations, API, Redis, KMS and development registries…');
  run('docker', [...compose, 'up', '-d', '--wait', '--wait-timeout', '180', 'backend', 'worker']);
  console.log('Preparing demonstration accounts, hierarchy, schema, keys and EBSI publication…');
  // Publication is a few dozen KMS-signed ledger transactions, each waiting for its block.
  const publication = 900_000;
  const seeded = JSON.parse(
    run('docker', [...compose, 'exec', '-T', 'backend', 'node', 'scripts/seed-development.ts'], {
      capture: true,
      timeout: publication,
    }).trim(),
  );
  // No hand-over: the governance contract has no owner. The seed listed the TAO's KMS ledger key
  // in the TAO's DID, and that makes it act as the TAO.
  console.log('Setting the TIs up on the governance contract…');
  const synchronized = JSON.parse(
    run(
      'docker',
      [...compose, 'exec', '-T', 'backend', 'node', 'scripts/sync-development-registry.ts'],
      {
        capture: true,
        timeout: publication,
      },
    ).trim(),
  );
  if (synchronized.governance_pending)
    throw new Error('A TI is not set up on the governance contract yet; see the backend log.');
  // Success means the new keys actually hold their roles; a pending policy timelock is not ready.
  const checked = JSON.parse(
    run(
      'docker',
      [...compose, 'exec', '-T', 'backend', 'node', 'scripts/check-development-ready.ts'],
      { capture: true },
    ).trim(),
  );
  console.log('Ready: ' + seeded.origin);
  console.log(
    'Accounts: alice (issuer/A), bob (status/B), supervisor (RootTAO/auditor/admin), mirri (TAO).',
  );
  console.log(
    'TAO ' +
      seeded.tao.did +
      ' administers the governance contract with ' +
      seeded.tao.address +
      '.',
  );
  console.log(
    'Passwords are set only when accounts are created: PLR_DEV_PASSWORD, default Atest-2026!Demo',
  );
  console.log(
    'Registry, issuer keys and per-TI governance signers checked; unknown certificate standing: ' +
      checked.standing +
      '.',
  );
} catch (error) {
  console.error('Development bootstrap failed:', (error as Error).message);
  process.exitCode = 1;
}
