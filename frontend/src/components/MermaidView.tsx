import { useEffect, useId, useRef, useState } from 'react';
import mermaid from 'mermaid';

let mermaidReady = false;

function initMermaidOnce(): void {
  if (mermaidReady) return;
  mermaid.initialize({
    startOnLoad: false,
    theme: 'dark',
    securityLevel: 'strict',
    flowchart: {
      htmlLabels: false,
      curve: 'basis',
    },
  });
  mermaidReady = true;
}

export function MermaidView({ chart }: { chart: string }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [zoom, setZoom] = useState(1);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    initMermaidOnce();

    async function renderChart() {
      if (!chart.trim() || !containerRef.current) return;
      try {
        setErrorMsg(null);
        const { svg } = await mermaid.render(`mmd_${uid}_${Date.now()}`, chart);
        if (cancelled || !containerRef.current) return;

        const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
        const svgEl = doc.documentElement;
        svgEl.querySelectorAll('script').forEach((n) => n.remove());
        svgEl.style.maxWidth = '100%';
        svgEl.style.height = 'auto';

        containerRef.current.replaceChildren(svgEl);
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Diagram render error');
        }
      }
    }

    void renderChart();
    return () => {
      cancelled = true;
    };
  }, [chart, uid]);

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-200">
            Module Architecture Map
          </h2>
          <p className="text-xs text-slate-500">
            Red = critical/high findings &middot; Orange = medium &middot; Dashed red = cycle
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
            onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.2).toFixed(2))))}
            className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
          >
            +
          </button>
        </div>
      </div>

      {errorMsg ? (
        <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-4 font-mono text-xs text-slate-300">
          <code>{chart}</code>
        </pre>
      ) : (
        <div className="max-h-[500px] overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-4">
          <div
            ref={containerRef}
            style={{ transform: `scale(${zoom})`, transformOrigin: 'top left' }}
            className="min-h-[180px] transition-transform"
          />
        </div>
      )}
    </div>
  );
}
