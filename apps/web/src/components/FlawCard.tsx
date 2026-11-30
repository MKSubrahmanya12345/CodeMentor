import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Flaw, FlawCategory } from '@codementor/shared';
import { SeverityBadge } from './SeverityBadge';

const CATEGORY_LABELS: Record<FlawCategory, string> = {
  security: 'Security',
  performance: 'Performance',
  scalability: 'Scalability',
  db_design: 'DB Design',
  error_handling: 'Error Handling',
};

export function FlawCard({ projectId, flaw }: { projectId: string; flaw: Flaw }) {
  const [showSnippet, setShowSnippet] = useState(false);

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 transition hover:border-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-xs font-mono text-slate-500">#{flaw.rank}</span>
          <SeverityBadge severity={flaw.severity} />
          <span className="rounded-md bg-slate-800 px-2.5 py-0.5 text-xs font-medium text-indigo-300">
            {CATEGORY_LABELS[flaw.category]}
          </span>
          <span className="font-mono text-xs text-slate-400">
            {flaw.file}:{flaw.line}
          </span>
          <span className="rounded bg-slate-800/60 px-1.5 py-0.5 text-[11px] uppercase text-slate-500">
            {flaw.source}
          </span>
        </div>

        <Link
          to={`/p/${projectId}/fix/${flaw.id}`}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-500"
        >
          Fix this with guidance
          <span aria-hidden="true">&rarr;</span>
        </Link>
      </div>

      <h3 className="mt-3 text-base font-semibold text-slate-100">{flaw.issue}</h3>
      <p className="mt-1.5 text-sm leading-relaxed text-slate-300">{flaw.why}</p>

      {flaw.codeSnippet && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setShowSnippet((prev) => !prev)}
            className="text-xs font-medium text-indigo-400 hover:text-indigo-300"
          >
            {showSnippet ? 'Hide code snippet' : 'Show code snippet'}
          </button>

          {showSnippet && (
            <pre className="mt-2 overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-200">
              <code>{flaw.codeSnippet}</code>
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
