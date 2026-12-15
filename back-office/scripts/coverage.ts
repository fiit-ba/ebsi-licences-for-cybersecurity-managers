import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';

/** The share of server and shared code lines the server tests must run, in percent. */
export const LINE_THRESHOLD = 90;

/**
 * Files left out of the measure, each for a stated reason. Type-only code needs no entry: it has
 * no code lines to count.
 */
export const COVERAGE_EXCLUDED: Record<string, string> = {
  'server/http/start.ts': 'process entry point; the installation checks start it',
  'server/worker/start.ts': 'process entry point; the installation checks start it',
  'server/worker/health.ts': 'process entry point; the installation checks start it',
  'shared/governance-contract.ts': 'generated from the contracts (the ABI), not written by hand',
};

/** One source file's hits, summed over every test process that loaded it. */
interface FileHits {
  lines: Map<number, number>;
  functions: Map<string, number>;
}

/** Covered and total counts of one measure. */
export interface Count {
  hit: number;
  total: number;
}

/** What the server tests ran of the server and shared code, in all and per directory. */
export interface CoverageSummary {
  lines: Count;
  functions: Count;
  directories: Record<string, Count>;
  unloaded: string[];
}

/**
 * Sum the lcov reports of every test process: a line or function any process ran is covered.
 *
 * @param root - The back-office package directory the reports' paths are relative to.
 * @param directory - The directory holding one `.info` report per test process.
 * @returns Each loaded source file's line and function hits, by absolute path.
 * @throws Filesystem errors if a report cannot be read.
 */
async function mergeReports(root: string, directory: string): Promise<Map<string, FileHits>> {
  const files = new Map<string, FileHits>();
  const reports = (await readdir(directory)).filter((name) => name.endsWith('.info')).sort();
  for (const name of reports) {
    let file: FileHits | undefined;
    let functions: string[] = [];
    let counted = 0;
    for (const raw of (await readFile(join(directory, name), 'utf8')).split('\n')) {
      const line = raw.trim();
      if (line.startsWith('SF:')) {
        const path = resolve(root, line.slice(3));
        file = files.get(path) ?? { lines: new Map(), functions: new Map() };
        files.set(path, file);
        functions = [];
        counted = 0;
      } else if (!file) continue;
      else if (line.startsWith('DA:')) {
        const [number, count] = line.slice(3).split(',').map(Number);
        file.lines.set(number, (file.lines.get(number) ?? 0) + count);
      } else if (line.startsWith('FN:')) {
        functions.push(line.slice(3));
      } else if (line.startsWith('FNDA:')) {
        // FNDA lines follow the FN lines in the same order; names alone are not unique.
        const key = functions[counted++];
        const count = Number(line.slice(5).split(',')[0]);
        if (key) file.functions.set(key, (file.functions.get(key) ?? 0) + count);
      } else if (line === 'end_of_record') file = undefined;
    }
  }
  return files;
}

/**
 * The authored TypeScript sources of a directory, without tests, fixtures and declarations.
 *
 * @param directory - An absolute source directory.
 * @returns Absolute source paths, sorted.
 * @throws Filesystem errors if a directory cannot be read.
 */
async function sources(directory: string): Promise<string[]> {
  const paths: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'fixtures' && entry.name !== 'node_modules')
        paths.push(...(await sources(path)));
    } else if (/\.ts$/.test(entry.name) && !/\.(test|d)\.ts$/.test(entry.name)) paths.push(path);
  }
  return paths.sort();
}

/**
 * Whether a top-level statement exists only for the type checker, and so never runs.
 *
 * @param statement - A statement of the source file.
 * @returns True for interfaces, type aliases, type-only imports and exports, and declarations.
 */
function typeOnly(statement: ts.Statement): boolean {
  if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) return true;
  if (ts.isImportDeclaration(statement)) return Boolean(statement.importClause?.isTypeOnly);
  if (ts.isExportDeclaration(statement)) return statement.isTypeOnly;
  return Boolean(
    ts.canHaveModifiers(statement) &&
    ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword),
  );
}

/**
 * The lines of a source that hold code that runs: within a statement that is not type-only, and
 * neither blank nor only a comment.
 *
 * @param path - The source's path, for the parser.
 * @param text - The source.
 * @returns The 1-based numbers of its code lines.
 */
function codeLines(path: string, text: string): Set<number> {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const runs = new Set<number>();
  for (const statement of source.statements) {
    if (typeOnly(statement)) continue;
    const first = source.getLineAndCharacterOfPosition(statement.getStart(source)).line;
    const last = source.getLineAndCharacterOfPosition(statement.getEnd()).line;
    for (let line = first; line <= last; line++) runs.add(line + 1);
  }
  const lines = new Set<number>();
  let comment = false;
  text.split('\n').forEach((raw, index) => {
    let rest = raw.trim();
    if (comment) {
      const end = rest.indexOf('*/');
      if (end === -1) return;
      comment = false;
      rest = rest.slice(end + 2).trim();
    }
    while (rest.startsWith('/*')) {
      const end = rest.indexOf('*/', 2);
      if (end === -1) {
        comment = true;
        return;
      }
      rest = rest.slice(end + 2).trim();
    }
    if (rest && !rest.startsWith('//') && runs.has(index + 1)) lines.add(index + 1);
  });
  return lines;
}

/**
 * Measure what the server tests ran of the server and shared code, and write the merged report.
 *
 * @param root - The back-office package directory.
 * @param directory - The directory holding one lcov report per test process.
 * @param output - Where to write the merged lcov report.
 * @returns The line and function counts, in all and per directory, and the files no test loaded.
 * @throws Filesystem errors if a source or report cannot be read or the report written.
 */
export async function serverCoverage(
  root: string,
  directory: string,
  output: string,
): Promise<CoverageSummary> {
  const base = resolve(root);
  const hits = await mergeReports(base, directory);
  const summary: CoverageSummary = {
    lines: { hit: 0, total: 0 },
    functions: { hit: 0, total: 0 },
    directories: {},
    unloaded: [],
  };
  const report: string[] = [];
  for (const area of ['server', 'shared']) {
    // The reports name sources by absolute path, so the walk must too.
    for (const path of await sources(join(base, area))) {
      const name = relative(base, path);
      if (Object.hasOwn(COVERAGE_EXCLUDED, name)) continue;
      const code = codeLines(path, await readFile(path, 'utf8'));
      if (!code.size) continue;
      const parts = name.split('/');
      const group = parts.length > 2 ? parts.slice(0, 2).join('/') : area;
      const count = (summary.directories[group] ??= { hit: 0, total: 0 });
      const file = hits.get(path);
      if (!file) summary.unloaded.push(name);
      report.push('SF:' + name);
      let hit = 0;
      let total = 0;
      for (const line of [...code].sort((left, right) => left - right)) {
        // A loaded file reports every line it holds; one no test loaded ran none.
        if (file && !file.lines.has(line)) continue;
        const times = file?.lines.get(line) ?? 0;
        total += 1;
        if (times > 0) hit += 1;
        report.push(`DA:${line},${times}`);
      }
      for (const times of file?.functions.values() ?? []) {
        summary.functions.total += 1;
        if (times > 0) summary.functions.hit += 1;
      }
      report.push(`LF:${total}`, `LH:${hit}`, 'end_of_record');
      count.hit += hit;
      count.total += total;
      summary.lines.hit += hit;
      summary.lines.total += total;
    }
  }
  await writeFile(output, report.join('\n') + '\n');
  return summary;
}

/**
 * A count as a percentage with one decimal.
 *
 * @param count - Covered and total counts.
 * @returns The percentage, or a dash when there is nothing to count.
 */
export function percent(count: Count): string {
  return count.total ? ((100 * count.hit) / count.total).toFixed(1) + '%' : '—';
}
