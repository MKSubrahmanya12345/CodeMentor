import { useEffect, useId, useRef, useState } from 'react';
import mermaid from 'mermaid';

let initialized = false;

function ensureMermaidInit(): void {
  if (initialized) return;
  mermaid.initialize({
    startOnLoad: false,
    theme: 'dark',
    securityLevel: 'strict',
    flowchart: {
      htmlLabels: false,
      curve: 'basis',
    },
  });
  initialized = true;
}

export function MermaidView({ chart }: { chart: string }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [zoom, setZoom] = useState(1);
  const [renderError, setRenderError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    ensureMermaidInit();

    async function renderDiagram() {
      if (!chart.trim() || !containerRef.current) return;
      try {
        setRenderError(null);
        const renderId = `mermaid_${reactId}_${Date.now()}`;
        const { svg } = await mermaid.render(renderId, chart);
        if (cancelled || !containerRef.current) return;

        const parser = new DOMParser();
        const doc = parser.parseFromString(svg, 'image/svg+xml');
        const svgElement = doc.documentElement;

        // Strip any executable nodes as extra defense-in-depth alongside securityLevel: 'strict'
        svgElement.querySelectorAll('script').forEach((el) => el.remove());
        svgElement.style.maxWidth = '100%';
        svgElement.style.height = 'auto';

        containerRef.current.replaceChildren(svgElement);
      } catch (err) {
        if (!cancelled) {
          setRenderError(err instanceof Error ? err.message : 'Unable to render diagram');
        }
      }
    }

    void renderDiagram();
    return () => {
      cancelled = true;
    };
  }, [chart, reactId]);

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
            Module Architecture Diagram
          </h2>
          <p className="text-xs text-slate-500">
            Red = critical/high flaws, Orange = medium flaws, Dashed red = dependency cycle
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))))}
            className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
          >
            -
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.2).toFixed(2))))}
            className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
          >
            +
          </button>
        </div>
      </div>

      {renderError ? (
        <div className="space-y-2">
          <p className="text-xs text-amber-400">
            Diagram fallback view ({renderError}):
          </p>
          <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 font-mono text-xs text-slate-300">
            <code>{chart}</code>
          </pre>
        </div>
      ) : (
        <div className="max-h-[480px] overflow-auto rounded-lg border border-slate-800/80 bg-slate-950 p-4">
          <div
            ref={containerRef}
            style={{ transform: `scale(${zoom})`, transformOrigin: 'top left' }}
            className="min-h-[160px] transition-transform"
          />
        </div>
      )}
    </div>
  );
}
