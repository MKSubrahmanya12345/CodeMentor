import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { FlawCategory, FlawSeverity, ReportResponse } from '@codementor/shared';
import { getProjectReport } from '../api';
import { FlawCard } from '../components/FlawCard';
import { MermaidView } from '../components/MermaidView';

const CATEGORIES: Array<{ value: 'all' | FlawCategory; label: string }> = [
  { value: 'all', label: 'All Categories' },
  { value: 'security', label: 'Security' },
  { value: 'performance', label: 'Performance' },
  { value: 'scalability', label: 'Scalability' },
  { value: 'db_design', label: 'DB Design' },
  { value: 'error_handling', label: 'Error Handling' },
];

const SEVERITIES: Array<{ value: 'all' | FlawSeverity; label: string }> = [
  { value: 'all', label: 'All Severities' },
  { value: 'critical', label: 'Critical' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
];

export function Report() {
  const { id } = useParams<{ id: string }>();
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<'all' | FlawCategory>('all');
  const [severityFilter, setSeverityFilter] = useState<'all' | FlawSeverity>('all');

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    getProjectReport(id)
      .then((data) => {
        setReport(data);
        setError(null);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load report');
      })
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl py-10 px-4 space-y-6 animate-pulse">
        <div className="h-32 rounded-2xl bg-slate-900" />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="h-20 rounded-xl bg-slate-900" />
          <div className="h-20 rounded-xl bg-slate-900" />
          <div className="h-20 rounded-xl bg-slate-900" />
          <div className="h-20 rounded-xl bg-slate-900" />
        </div>
        <div className="h-72 rounded-2xl bg-slate-900" />
      </div>
    );
  }

  if (error || !report || !id) {
    return (
      <div className="mx-auto max-w-3xl py-12 px-4">
        <div className="rounded-2xl border border-rose-800 bg-rose-950/40 p-6">
          <h2 className="text-lg font-semibold text-rose-200">Unable to Load Report</h2>
          <p className="mt-2 text-sm text-rose-300">{error || 'Report not found'}</p>
          <Link
            to="/"
            className="mt-4 inline-block rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700"
          >
            &larr; Analyze a project
          </Link>
        </div>
      </div>
    );
  }

  const filteredFlaws = report.flaws.filter((flaw) => {
    if (categoryFilter !== 'all' && flaw.category !== categoryFilter) return false;
    if (severityFilter !== 'all' && flaw.severity !== severityFilter) return false;
    return true;
  });

  return (
    <div className="mx-auto max-w-5xl py-8 px-4 space-y-8">
      {/* Executive Summary */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/80 p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-bold text-white">Architecture &amp; Code Review Report</h1>
          {report.stats.truncated && (
            <span className="rounded-full border border-amber-700/60 bg-amber-950/60 px-3 py-0.5 text-xs text-amber-300">
              Large repo capped to highest fan-in files
            </span>
          )}
        </div>
        <p className="mt-3 text-sm leading-relaxed text-slate-300">{report.summary}</p>
      </section>

      {/* Stats Row */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
        <StatTile label="Files" value={report.stats.files} />
        <StatTile label="LOC" value={report.stats.loc.toLocaleString()} />
        <StatTile label="Modules" value={report.stats.modules} />
        <StatTile label="Cycles" value={report.stats.cycles} />
        <StatTile
          label="Critical"
          value={report.stats.bySeverity.critical}
          accent="text-red-400"
        />
        <StatTile
          label="High"
          value={report.stats.bySeverity.high}
          accent="text-orange-400"
        />
        <StatTile
          label="Medium"
          value={report.stats.bySeverity.medium}
          accent="text-amber-400"
        />
        <StatTile
          label="Low"
          value={report.stats.bySeverity.low}
          accent="text-slate-300"
        />
      </section>

      {/* Mermaid Architecture Diagram */}
      <MermaidView chart={report.mermaid} />

      {/* Filter Chips + Flaws List */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-lg font-bold text-white">
            Prioritized Findings ({filteredFlaws.length} of {report.flaws.length})
          </h2>
        </div>

        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.value}
              type="button"
              onClick={() => setCategoryFilter(cat.value)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                categoryFilter === cat.value
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          {SEVERITIES.map((sev) => (
            <button
              key={sev.value}
              type="button"
              onClick={() => setSeverityFilter(sev.value)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                severityFilter === sev.value
                  ? 'bg-slate-200 text-slate-950'
                  : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              {sev.label}
            </button>
          ))}
        </div>

        {filteredFlaws.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-8 text-center text-sm text-slate-400">
            No findings match the selected filters.
          </div>
        ) : (
          <div className="space-y-4">
            {filteredFlaws.map((flaw) => (
              <FlawCard key={flaw.id} projectId={id} flaw={flaw} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function StatTile({
  label,
  value,
  accent = 'text-white',
}: {
  label: string;
  value: number | string;
  accent?: string;
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
      <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
        {label}
      </div>
      <div className={`mt-1 text-xl font-bold font-mono ${accent}`}>{value}</div>
    </div>
  );
}
