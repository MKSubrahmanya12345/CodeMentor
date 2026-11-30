import type { DepGraph, RawFinding } from '@codementor/shared';

const MAX_CHUNK_TOKENS = 12_000;

export interface ModuleChunk {
  moduleName: string;
  chunkIndex: number;
  totalChunks: number;
  files: Array<{ path: string; loc: number }>;
  externalDeps: string[];
  fanIn: number;
  fanOut: number;
  existingFindings: RawFinding[];
}

export function resolveModuleName(filePath: string, hasRootSrc: boolean): string {
  const parts = filePath.split('/').filter(Boolean);
  if (parts.length <= 1) {
    return 'root';
  }

  if (hasRootSrc && parts[0] === 'src') {
    return parts.length >= 3 ? `src/${parts[1]}` : 'src';
  }

  if ((parts[0] === 'apps' || parts[0] === 'packages') && parts.length >= 3) {
    if (parts[2] === 'src' && parts.length >= 5) {
      return `${parts[0]}/${parts[1]}/${parts[3]}`;
    }
    return `${parts[0]}/${parts[1]}`;
  }

  return parts[0];
}

export function groupFilesIntoModuleChunks(
  codeFiles: string[],
  contextFiles: string[],
  fileContents: Map<string, string>,
  depGraph: DepGraph,
  toolAndGraphFindings: RawFinding[],
): { moduleCount: number; chunks: ModuleChunk[] } {
  const allFiles = [...codeFiles, ...contextFiles];
  const hasRootSrc = allFiles.some((f) => f.startsWith('src/'));

  const byModule = new Map<string, string[]>();
  for (const file of allFiles) {
    const modName = resolveModuleName(file, hasRootSrc);
    const list = byModule.get(modName) ?? [];
    list.push(file);
    byModule.set(modName, list);
  }

  const findingsByFile = new Map<string, RawFinding[]>();
  for (const f of toolAndGraphFindings) {
    const list = findingsByFile.get(f.file) ?? [];
    list.push(f);
    findingsByFile.set(f.file, list);
  }

  const chunks: ModuleChunk[] = [];

  for (const [moduleName, files] of [...byModule.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const extDepsSet = new Set<string>();
    let moduleFanIn = 0;
    let moduleFanOut = 0;

    for (const file of files) {
      const node = depGraph.nodes[file];
      if (!node) continue;
      for (const dep of node.externalDeps) extDepsSet.add(dep);
      moduleFanIn += node.fanIn;
      moduleFanOut += node.fanOut;
    }

    const rawBuckets: string[][] = [];
    let currentBucket: string[] = [];
    let currentTokens = 0;

    for (const file of files) {
      const content = fileContents.get(file) ?? '';
      const estTokens = Math.ceil(content.length / 4);
      if (currentBucket.length > 0 && currentTokens + estTokens > MAX_CHUNK_TOKENS) {
        rawBuckets.push(currentBucket);
        currentBucket = [];
        currentTokens = 0;
      }
      currentBucket.push(file);
      currentTokens += estTokens;
    }
    if (currentBucket.length > 0) {
      rawBuckets.push(currentBucket);
    }

    for (let idx = 0; idx < rawBuckets.length; idx += 1) {
      const bucket = rawBuckets[idx];
      const chunkFindings: RawFinding[] = [];
      const fileEntries: Array<{ path: string; loc: number }> = [];

      for (const file of bucket) {
        const content = fileContents.get(file) ?? '';
        fileEntries.push({
          path: file,
          loc: content.split('\n').length,
        });
        const matched = findingsByFile.get(file);
        if (matched) chunkFindings.push(...matched);
      }

      chunks.push({
        moduleName,
        chunkIndex: idx + 1,
        totalChunks: rawBuckets.length,
        files: fileEntries,
        externalDeps: [...extDepsSet].sort(),
        fanIn: moduleFanIn,
        fanOut: moduleFanOut,
        existingFindings: chunkFindings,
      });
    }
  }

  return {
    moduleCount: byModule.size,
    chunks,
  };
}
