import path from 'node:path';
import type { DepGraph, DepNode, FileInfo, RawFinding } from '@codementor/shared';

const RESOLVE_SUFFIXES = [
  '',
  '.js',
  '.ts',
  '.jsx',
  '.tsx',
  '.mjs',
  '.cjs',
  '/index.js',
  '/index.ts',
  '/index.jsx',
  '/index.tsx',
  '/index.mjs',
  '/index.cjs',
];

const NODE_BUILTINS = new Set([
  'assert', 'buffer', 'child_process', 'cluster', 'crypto', 'dgram', 'dns',
  'events', 'fs', 'http', 'http2', 'https', 'net', 'os', 'path', 'perf_hooks',
  'process', 'querystring', 'readline', 'stream', 'string_decoder', 'timers',
  'tls', 'tty', 'url', 'util', 'v8', 'vm', 'worker_threads', 'zlib',
]);

export interface DepGraphResult {
  graph: DepGraph;
  findings: RawFinding[];
}

export function buildDepGraph(files: FileInfo[]): DepGraphResult {
  const knownFiles = new Set(files.map((f) => f.path));
  const nodes: Record<string, DepNode> = {};

  for (const file of files) {
    nodes[file.path] = {
      file: file.path,
      loc: file.loc,
      imports: [],
      externalDeps: [],
      fanIn: 0,
      fanOut: 0,
    };
  }

  for (const file of files) {
    const resolvedRelative = new Set<string>();
    const externals = new Set<string>();

    for (const spec of file.imports) {
      if (spec.startsWith('.')) {
        const target = resolveRelativeImport(file.path, spec, knownFiles);
        if (target && target !== file.path) {
          resolvedRelative.add(target);
        }
      } else {
        const pkg = normalizePackageName(spec);
        if (pkg) externals.add(pkg);
      }
    }

    const node = nodes[file.path];
    node.imports = [...resolvedRelative];
    node.externalDeps = [...externals];
    node.fanOut = node.imports.length;

    for (const target of resolvedRelative) {
      nodes[target].fanIn += 1;
    }
  }

  const cycles = findTarjanCycles(nodes);
  const godModules: string[] = [];
  const findings: RawFinding[] = [];

  for (const node of Object.values(nodes)) {
    const degree = node.fanIn + node.fanOut;
    if (degree >= 12 || node.loc > 600) {
      godModules.push(node.file);
      findings.push({
        file: node.file,
        line: 1,
        category: 'scalability',
        severity: node.loc > 1000 || degree >= 20 ? 'medium' : 'low',
        issue: `God module "${node.file}" (${node.loc} LOC, fan-in ${node.fanIn}, fan-out ${node.fanOut})`,
        why: 'Modules with excessive responsibilities or coupling create merge bottlenecks and amplify the blast radius of every change.',
        hint: 'Split domain logic, data access, and transport concerns into smaller focused modules with narrow interfaces.',
        source: 'graph',
      });
    }
  }

  for (const cycle of cycles) {
    const preview = cycle.slice(0, 4).join(' -> ') + (cycle.length > 4 ? ' -> ...' : ` -> ${cycle[0]}`);
    findings.push({
      file: cycle[0],
      line: 1,
      category: 'scalability',
      severity: 'medium',
      issue: `Circular dependency cycle (${cycle.length} files): ${preview}`,
      why: 'Circular imports can yield partially initialized exports at runtime and prevent clean modular boundaries or independent testing.',
      hint: 'Extract shared types/constants into a lower-level module or invert the dependency using interfaces/callbacks.',
      source: 'graph',
    });
  }

  return {
    graph: {
      nodes,
      cycles,
      godModules,
    },
    findings,
  };
}

function resolveRelativeImport(
  fromFile: string,
  specifier: string,
  knownFiles: Set<string>,
): string | null {
  const dir = path.posix.dirname(fromFile);
  const joined = path.posix.normalize(path.posix.join(dir, specifier));
  const strippedExt = joined.replace(/\.(js|mjs|cjs|jsx)$/, '');

  for (const suffix of RESOLVE_SUFFIXES) {
    const candidate = joined + suffix;
    if (knownFiles.has(candidate)) return candidate;

    const tsCandidate = strippedExt + suffix;
    if (knownFiles.has(tsCandidate)) return tsCandidate;
  }
  return null;
}

function normalizePackageName(specifier: string): string | null {
  if (!specifier || specifier.startsWith('node:') || specifier.startsWith('/')) {
    return null;
  }
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
  }
  const base = specifier.split('/')[0];
  if (NODE_BUILTINS.has(base)) return null;
  return base;
}

function findTarjanCycles(nodes: Record<string, DepNode>): string[][] {
  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];

  function strongConnect(v: string): void {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of nodes[v]?.imports ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);

      if (scc.length > 1) {
        cycles.push(scc.reverse());
      }
    }
  }

  for (const v of Object.keys(nodes)) {
    if (!indices.has(v)) {
      strongConnect(v);
    }
  }

  return cycles;
}
