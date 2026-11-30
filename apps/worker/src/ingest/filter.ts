import fs from 'node:fs/promises';
import path from 'node:path';
import type { RawFinding } from '@codementor/shared';

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  'vendor',
  '.cache',
  '__pycache__',
  '.turbo',
  '.vercel',
  '__MACOSX',
]);

const CODE_EXTENSIONS = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx']);
const EXTRA_EXTENSIONS = new Set(['.sql', '.prisma']);
const LOCKFILES = new Set(['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb']);

const MAX_FILE_BYTES = 200 * 1024;
const MAX_SOURCE_FILES = 400;
const MAX_TOTAL_LOC = 60_000;

export interface FilteredWorkspace {
  codeFiles: string[];          // relative posix paths of JS/TS files
  contextFiles: string[];       // relative posix paths of package.json, sql, prisma, compose
  fileContents: Map<string, string>; // relative posix path -> utf8 content
  lockfilePaths: string[];      // absolute paths to package-lock.json
  envFindings: RawFinding[];
  totalLoc: number;
  truncated: boolean;
}

function toPosix(relPath: string): string {
  return relPath.split(path.sep).join('/');
}

function isComposeYaml(baseName: string): boolean {
  const lower = baseName.toLowerCase();
  return (
    (lower.startsWith('docker-compose') || lower.startsWith('compose')) &&
    (lower.endsWith('.yml') || lower.endsWith('.yaml'))
  );
}

function isEnvTemplate(baseName: string): boolean {
  const lower = baseName.toLowerCase();
  return (
    lower.endsWith('.example') ||
    lower.endsWith('.sample') ||
    lower.endsWith('.template') ||
    lower.endsWith('.dist')
  );
}

async function hasPackageJsonAtRootOrFirstLevel(srcDir: string): Promise<boolean> {
  try {
    await fs.access(path.join(srcDir, 'package.json'));
    return true;
  } catch {
    // Check first-level directories
  }

  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || IGNORED_DIRS.has(entry.name)) continue;
    try {
      await fs.access(path.join(srcDir, entry.name, 'package.json'));
      return true;
    } catch {
      // Also check workspaces like packages/* or apps/* one level deeper if monorepo lacks root package.json
    }
  }
  return false;
}

export async function filterWorkspace(srcDir: string): Promise<FilteredWorkspace> {
  const isNodeRepo = await hasPackageJsonAtRootOrFirstLevel(srcDir);
  if (!isNodeRepo) {
    throw new Error('Only JS/Node.js projects are supported');
  }

  const codeCandidates: Array<{ rel: string; abs: string; content: string; loc: number }> = [];
  const contextFiles: string[] = [];
  const fileContents = new Map<string, string>();
  const lockfilePaths: string[] = [];
  const envFindings: RawFinding[] = [];

  async function walk(currentDir: string): Promise<void> {
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const absPath = path.join(currentDir, entry.name);
      const relPosix = toPosix(path.relative(srcDir, absPath));

      if (entry.isSymbolicLink()) {
        await fs.rm(absPath, { force: true }).catch(() => undefined);
        continue;
      }

      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) {
          await fs.rm(absPath, { recursive: true, force: true }).catch(() => undefined);
          continue;
        }
        await walk(absPath);
        continue;
      }

      if (!entry.isFile()) continue;

      const base = entry.name;
      const lower = base.toLowerCase();

      // Handle .env* without ever reading their contents
      if (lower === '.env' || lower.startsWith('.env.')) {
        if (!isEnvTemplate(lower)) {
          envFindings.push({
            file: relPosix,
            line: 1,
            category: 'security',
            severity: 'high',
            issue: `Committed environment file "${relPosix}" may expose secrets`,
            why: 'Committing .env files into version control leaks credentials, API keys, and database URLs to anyone with repository access.',
            hint: 'Add .env* to .gitignore, rotate any exposed credentials, and commit only a placeholder .env.example file.',
            source: 'graph',
          });
        }
        await fs.rm(absPath, { force: true }).catch(() => undefined);
        continue;
      }

      if (LOCKFILES.has(lower)) {
        if (lower === 'package-lock.json') {
          lockfilePaths.push(absPath);
        } else {
          await fs.rm(absPath, { force: true }).catch(() => undefined);
        }
        continue;
      }

      if (lower.endsWith('.min.js') || lower.endsWith('.map') || lower.endsWith('.log')) {
        await fs.rm(absPath, { force: true }).catch(() => undefined);
        continue;
      }

      const stat = await fs.stat(absPath);
      if (stat.size > MAX_FILE_BYTES) {
        await fs.rm(absPath, { force: true }).catch(() => undefined);
        continue;
      }

      const ext = path.extname(lower);
      const isCode = CODE_EXTENSIONS.has(ext);
      const isPackageJson = base === 'package.json';
      const isExtra =
        EXTRA_EXTENSIONS.has(ext) ||
        base === 'Dockerfile' ||
        isComposeYaml(base);

      if (!isCode && !isPackageJson && !isExtra) {
        await fs.rm(absPath, { force: true }).catch(() => undefined);
        continue;
      }

      const content = await fs.readFile(absPath, 'utf8');
      if (content.includes('\0')) {
        await fs.rm(absPath, { force: true }).catch(() => undefined);
        continue;
      }

      if (isCode) {
        const loc = content.split('\n').length;
        codeCandidates.push({ rel: relPosix, abs: absPath, content, loc });
      } else {
        contextFiles.push(relPosix);
        fileContents.set(relPosix, content);
      }
    }
  }

  await walk(srcDir);

  if (codeCandidates.length === 0) {
    throw new Error('Only JS/Node.js projects are supported (no JS/TS source files found)');
  }

  let truncated = false;
  const totalCandidateLoc = codeCandidates.reduce((sum, f) => sum + f.loc, 0);

  let selected = codeCandidates;
  if (codeCandidates.length > MAX_SOURCE_FILES || totalCandidateLoc > MAX_TOTAL_LOC) {
    truncated = true;
    const fanIn = estimateFanIn(codeCandidates);
    const sorted = [...codeCandidates].sort(
      (a, b) => (fanIn.get(b.rel) ?? 0) - (fanIn.get(a.rel) ?? 0) || a.rel.localeCompare(b.rel),
    );

    selected = [];
    let runningLoc = 0;
    const keptSet = new Set<string>();
    for (const file of sorted) {
      if (selected.length >= MAX_SOURCE_FILES) break;
      if (runningLoc + file.loc > MAX_TOTAL_LOC && selected.length > 0) continue;
      selected.push(file);
      keptSet.add(file.rel);
      runningLoc += file.loc;
    }

    for (const file of codeCandidates) {
      if (!keptSet.has(file.rel)) {
        await fs.rm(file.abs, { force: true }).catch(() => undefined);
      }
    }
  }

  const codeFiles: string[] = [];
  let totalLoc = 0;
  for (const file of selected) {
    codeFiles.push(file.rel);
    fileContents.set(file.rel, file.content);
    totalLoc += file.loc;
  }

  codeFiles.sort();
  contextFiles.sort();

  return {
    codeFiles,
    contextFiles,
    fileContents,
    lockfilePaths,
    envFindings,
    totalLoc,
    truncated,
  };
}

function estimateFanIn(
  files: Array<{ rel: string; content: string }>,
): Map<string, number> {
  const known = new Set(files.map((f) => f.rel));
  const counts = new Map<string, number>();
  const importRegex = /(?:from\s+|require\s*\(\s*|import\s*\(\s*)['"](\.[^'"]+)['"]/g;
  const exts = ['', '.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs', '/index.js', '/index.ts', '/index.tsx'];

  for (const file of files) {
    const dir = path.posix.dirname(file.rel);
    importRegex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = importRegex.exec(file.content)) !== null) {
      const spec = match[1];
      const baseResolved = path.posix.normalize(path.posix.join(dir, spec));
      const stripped = baseResolved.replace(/\.(js|mjs|cjs)$/, '');
      for (const ext of exts) {
        const candidate = baseResolved + ext;
        if (known.has(candidate)) {
          counts.set(candidate, (counts.get(candidate) ?? 0) + 1);
          break;
        }
        const tsCandidate = stripped + ext;
        if (known.has(tsCandidate)) {
          counts.set(tsCandidate, (counts.get(tsCandidate) ?? 0) + 1);
          break;
        }
      }
    }
  }

  return counts;
}
