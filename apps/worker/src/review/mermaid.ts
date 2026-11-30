import type { DepGraph, Flaw, FlawSeverity } from '@codementor/shared';
import { resolveModuleName } from './modules.js';

const MAX_MODULE_NODES = 25;
const MAX_EXTERNAL_PACKAGES = 8;

function sanitizeId(prefix: string, raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^_+|_+$/g, '');
  return `${prefix}_${cleaned || 'node'}`;
}

function sanitizeLabel(raw: string): string {
  return raw.replace(/["'[\](){}<>|;`\\]/g, '').trim();
}

export function buildMermaidDiagram(depGraph: DepGraph, flaws: Flaw[]): string {
  const allFiles = Object.keys(depGraph.nodes);
  const hasRootSrc = allFiles.some((f) => f.startsWith('src/'));

  const moduleFileCounts = new Map<string, number>();
  const fileToModule = new Map<string, string>();
  const extCounts = new Map<string, number>();

  for (const [file, node] of Object.entries(depGraph.nodes)) {
    const mod = resolveModuleName(file, hasRootSrc);
    fileToModule.set(file, mod);
    moduleFileCounts.set(mod, (moduleFileCounts.get(mod) ?? 0) + 1);
    for (const ext of node.externalDeps) {
      extCounts.set(ext, (extCounts.get(ext) ?? 0) + 1);
    }
  }

  // Cap module nodes at 25; collapse remaining into "other"
  const sortedModules = [...moduleFileCounts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );

  const keptModules = new Set<string>(
    sortedModules.slice(0, sortedModules.length > MAX_MODULE_NODES ? MAX_MODULE_NODES - 1 : MAX_MODULE_NODES).map((e) => e[0]),
  );

  const mapMod = (mod: string): string => (keptModules.has(mod) ? mod : 'other');

  const finalModCounts = new Map<string, number>();
  for (const [mod, count] of sortedModules) {
    const target = mapMod(mod);
    finalModCounts.set(target, (finalModCounts.get(target) ?? 0) + count);
  }

  // Determine highest severity flaw per module
  const modSeverity = new Map<string, FlawSeverity>();
  const rankOrder: Record<FlawSeverity, number> = { critical: 4, high: 3, medium: 2, low: 1 };
  for (const flaw of flaws) {
    const rawMod = resolveModuleName(flaw.file, hasRootSrc);
    const mod = finalModCounts.has(rawMod) ? rawMod : finalModCounts.has('other') ? 'other' : rawMod;
    if (!finalModCounts.has(mod)) continue;
    const prev = modSeverity.get(mod);
    if (!prev || rankOrder[flaw.severity] > rankOrder[prev]) {
      modSeverity.set(mod, flaw.severity);
    }
  }

  // Build module-to-module directed edges
  const modEdges = new Map<string, Set<string>>();
  for (const mod of finalModCounts.keys()) {
    modEdges.set(mod, new Set());
  }

  for (const [file, node] of Object.entries(depGraph.nodes)) {
    const fromMod = mapMod(fileToModule.get(file)!);
    for (const targetFile of node.imports) {
      const toRaw = fileToModule.get(targetFile);
      if (!toRaw) continue;
      const toMod = mapMod(toRaw);
      if (fromMod !== toMod) {
        modEdges.get(fromMod)?.add(toMod);
      }
    }
  }

  // Identify edges participating in module-level SCC cycles
  const cycleModuleSet = findModuleCycleMembers(modEdges);

  const lines: string[] = ['flowchart LR'];
  const modIds = new Map<string, string>();
  let idxCounter = 0;

  for (const [mod, count] of finalModCounts.entries()) {
    idxCounter += 1;
    const id = sanitizeId(`m${idxCounter}`, mod);
    modIds.set(mod, id);
    const label = sanitizeLabel(`${mod} - ${count} ${count === 1 ? 'file' : 'files'}`);
    lines.push(`  ${id}["${label}"]`);
  }

  const topExternals = [...extCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_EXTERNAL_PACKAGES);

  const extIds = new Map<string, string>();
  if (topExternals.length > 0) {
    lines.push('  subgraph External["External"]');
    topExternals.forEach(([pkg, uses], i) => {
      const id = sanitizeId(`ext${i + 1}`, pkg);
      extIds.set(pkg, id);
      const label = sanitizeLabel(`${pkg} x${uses}`);
      lines.push(`    ${id}(["${label}"])`);
    });
    lines.push('  end');
  }

  let edgeIndex = 0;
  const cycleEdgeIndices: number[] = [];

  for (const [fromMod, targets] of modEdges.entries()) {
    const fromId = modIds.get(fromMod)!;
    for (const toMod of targets) {
      const toId = modIds.get(toMod)!;
      const isCycleEdge =
        cycleModuleSet.has(`${fromMod}-->${toMod}`);
      if (isCycleEdge) {
        lines.push(`  ${fromId} -.-> ${toId}`);
        cycleEdgeIndices.push(edgeIndex);
      } else {
        lines.push(`  ${fromId} --> ${toId}`);
      }
      edgeIndex += 1;
    }
  }

  // Connect modules to top external deps (cap total external links at 16 for clarity)
  if (extIds.size > 0) {
    const modExtLinks = new Set<string>();
    for (const [file, node] of Object.entries(depGraph.nodes)) {
      const fromMod = mapMod(fileToModule.get(file)!);
      const fromId = modIds.get(fromMod);
      if (!fromId) continue;
      for (const ext of node.externalDeps) {
        const extId = extIds.get(ext);
        if (!extId) continue;
        const key = `${fromId}->${extId}`;
        if (!modExtLinks.has(key) && modExtLinks.size < 16) {
          modExtLinks.add(key);
          lines.push(`  ${fromId} --> ${extId}`);
          edgeIndex += 1;
        }
      }
    }
  }

  for (const [mod, id] of modIds.entries()) {
    const sev = modSeverity.get(mod);
    if (sev === 'critical' || sev === 'high') {
      lines.push(`  style ${id} fill:#7f1d1d,stroke:#ef4444,color:#fecaca,stroke-width:2px`);
    } else if (sev === 'medium') {
      lines.push(`  style ${id} fill:#7c2d12,stroke:#f97316,color:#fed7aa,stroke-width:2px`);
    } else {
      lines.push(`  style ${id} fill:#1e293b,stroke:#475569,color:#e2e8f0`);
    }
  }

  for (const linkIdx of cycleEdgeIndices) {
    lines.push(`  linkStyle ${linkIdx} stroke:#ef4444,stroke-width:2px`);
  }

  return lines.join('\n');
}

function findModuleCycleMembers(modEdges: Map<string, Set<string>>): Set<string> {
  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycleEdges = new Set<string>();

  function strongConnect(v: string): void {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of modEdges.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc = new Set<string>();
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        scc.add(w);
      } while (w !== v);

      if (scc.size > 1) {
        for (const a of scc) {
          for (const b of modEdges.get(a) ?? []) {
            if (scc.has(b)) {
              cycleEdges.add(`${a}-->${b}`);
            }
          }
        }
      }
    }
  }

  for (const mod of modEdges.keys()) {
    if (!indices.has(mod)) {
      strongConnect(mod);
    }
  }

  return cycleEdges;
}
