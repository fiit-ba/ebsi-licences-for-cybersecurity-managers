import { mkdir, readdir, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

/**
 * Discover colocated server checks without traversing external package dependencies.
 * @param directory - Owned server source directory relative to the package root.
 * @returns Paths to every authored server test, including domain integration scenarios.
 * @throws Filesystem errors when a source directory cannot be enumerated.
 */
async function serverTests(directory: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await serverTests(path)));
    else if (entry.isFile() && entry.name.endsWith('.test.ts')) files.push(path);
  }
  return files;
}

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
// --coverage: measure what the run covers of the server and shared code, and fail below the
// threshold. The adapters' checks against the contracts run too, for what they cover.
const coverage = process.argv.includes('--coverage');
const options = process.argv.slice(2).filter((option) => option !== '--coverage');
const reports = join('coverage', 'server');
const files = await serverTests('server');
// One development ledger and EBSI service for the whole run (contracts deployed with Foundry),
// unless the environment names them already.
const owned: { kill(): void }[] = [];
if (!process.env.BACK_OFFICE_TEST_LEDGER) {
  const { startTestLedger, startTestEbsi } = await import('../server/lifecycle/fixtures/ledger.ts');
  const { record, anvil } = await startTestLedger();
  owned.push(anvil);
  process.env.BACK_OFFICE_TEST_LEDGER = JSON.stringify(record);
  if (!process.env.BACK_OFFICE_TEST_EBSI_URL) {
    const { base, service } = await startTestEbsi(record);
    owned.push(service);
    process.env.BACK_OFFICE_TEST_EBSI_URL = base;
  }
}
process.once('exit', () => owned.forEach((child) => child.kill()));
// Sort by filename first: shared immutable journal/outbox fixtures expect their
// initial checks to run before the other integration scenarios.
files.sort(
  (left, right) =>
    basename(left).localeCompare(basename(right), 'en') || left.localeCompare(right, 'en'),
);
if (!files.length) throw new Error('No colocated server tests were discovered.');
if (coverage) {
  files.push('checks/governance-ledger.ts', 'checks/timestamp-ledger.ts');
  await rm(reports, { recursive: true, force: true });
  await mkdir(reports, { recursive: true });
}
// Node's CLI sorts paths again during discovery, ignoring the order above.
// Launch each file explicitly so moving a test cannot reorder shared fixtures.
const totals = { tests: 0, pass: 0, fail: 0, skipped: 0 };
let failed = false;
let interrupted = false;
for (const [index, file] of files.entries()) {
  const measure = coverage
    ? [
        '--test-reporter-destination=stdout',
        '--experimental-test-coverage',
        '--test-coverage-include=server/**/*.ts',
        '--test-coverage-include=shared/**/*.ts',
        '--test-coverage-exclude=**/*.test.ts',
        '--test-coverage-exclude=**/fixtures/**',
        '--test-reporter=lcov',
        `--test-reporter-destination=${join(reports, String(index).padStart(3, '0') + '.info')}`,
      ]
    : [];
  const child = spawn(
    process.execPath,
    ['--test', '--test-reporter=tap', ...measure, ...options, file],
    { stdio: ['inherit', 'pipe', 'inherit'] },
  );
  const forward = (signal: NodeJS.Signals) => {
    interrupted = true;
    return child.kill(signal);
  };
  const interrupt = () => forward('SIGINT');
  const terminate = () => forward('SIGTERM');
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', terminate);
  let output = '';
  // Under --coverage each file's TAP ends in a table of what that one file ran. The merged figure
  // follows the run, so the tables are kept out of the log and of the totals read from its end.
  let partial = '';
  let table = false;
  const shown = (line: string) => {
    if (line.startsWith('# start of coverage report')) table = true;
    const keep = !table;
    if (line.startsWith('# end of coverage report')) table = false;
    return keep;
  };
  const write = (text: string | Buffer) => {
    process.stdout.write(text);
    output = (output + text.toString()).slice(-8000);
  };
  child.stdout.on('data', (chunk: Buffer) => {
    if (!coverage) return write(chunk);
    const lines = (partial + chunk.toString()).split('\n');
    partial = lines.pop() ?? '';
    write(
      lines
        .filter(shown)
        .map((line) => line + '\n')
        .join(''),
    );
  });
  const code = await new Promise<number>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => resolve(code ?? 1));
  });
  if (partial && shown(partial)) write(partial + '\n');
  process.removeListener('SIGINT', interrupt);
  process.removeListener('SIGTERM', terminate);
  for (const key of Object.keys(totals) as (keyof typeof totals)[])
    totals[key] += Number(output.match(new RegExp(`^# ${key} (\\d+)$`, 'm'))?.[1] ?? 0);
  failed ||= code !== 0;
  if (interrupted) break;
}
console.log('Server test totals: ' + JSON.stringify(totals));
if (coverage && !interrupted) {
  const { LINE_THRESHOLD, COVERAGE_EXCLUDED, percent, serverCoverage } =
    await import('./coverage.ts');
  const summary = await serverCoverage('.', reports, join('coverage', 'server.lcov'));
  console.log('\nCoverage of the server and shared code (coverage/server.lcov):');
  for (const [directory, count] of Object.entries(summary.directories).sort())
    console.log(
      `  ${directory.padEnd(28)} ${percent(count).padStart(6)}  ${count.hit}/${count.total}`,
    );
  console.log(`Lines ${percent(summary.lines)} (${summary.lines.hit}/${summary.lines.total})`);
  console.log(
    `Functions ${percent(summary.functions)} (${summary.functions.hit}/${summary.functions.total})`,
  );
  if (summary.unloaded.length) console.log('No test loads: ' + summary.unloaded.join(', '));
  console.log(
    'Left out: ' +
      Object.entries(COVERAGE_EXCLUDED)
        .map(([file, why]) => `${file} (${why})`)
        .join('; '),
  );
  if ((100 * summary.lines.hit) / summary.lines.total < LINE_THRESHOLD) {
    console.error(
      `Line coverage ${percent(summary.lines)} is below the threshold of ${LINE_THRESHOLD}%.`,
    );
    failed = true;
  }
}
process.exitCode = failed ? 1 : 0;
