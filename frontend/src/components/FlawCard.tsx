import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Category, Finding } from '../api';
import { SeverityBadge } from './SeverityBadge';

const CATEGORY_LABELS: Record<Category, string> = {
  security: 'Security',
  performance: 'Performance',
  scalability: 'Scalability',
  db_design: 'DB Design',
  error_handling: 'Error Handling',
  architecture: 'Architecture',
  maintainability: 'Maintainability',
};

export function FlawCard({ projectId, finding }: { projectId: string; finding: Finding }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-5 transition hover:border-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-slate-500">#{finding.rank}</span>
          <SeverityBadge severity={finding.severity} />
          <span className="rounded-md bg-slate-800 px-2.5 py-0.5 text-xs font-medium text-indigo-300">
            {CATEGORY_LABELS[finding.category] || finding.category}
          </span>
          <span className="rounded bg-slate-800/70 px-2 py-0.5 text-[11px] font-medium text-sky-300">
            {finding.agent}
          </span>
          <span className="font-mono text-xs text-slate-400">
            {finding.file}:{finding.line}
          </span>
        </div>

        <Link
          to={`/p/${projectId}/fix/${finding.id}`}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-500"
        >
          Fix with guidance
          <span aria-hidden="true">&rarr;</span>
        </Link>
      </div>

      <h3 className="mt-3 text-base font-semibold text-slate-100">{finding.issue}</h3>
      <p className="mt-1.5 text-sm leading-relaxed text-slate-300">{finding.why}</p>

      {finding.evidence && (
        <p className="mt-2 text-xs text-slate-400">
          <span className="font-semibold text-slate-300">Evidence:</span> {finding.evidence}
        </p>
      )}

      {finding.snippet && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="text-xs font-medium text-indigo-400 hover:text-indigo-300"
          >
            {expanded ? 'Hide code snippet' : 'Show code snippet'}
          </button>

          {expanded && (
            <pre className="mt-2 overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-200">
              <code>{finding.snippet}</code>
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
