import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  getProjectReport,
  type Category,
  type ReportPayload,
  type Severity,
} from '../api';
import { FlawCard } from '../components/FlawCard';
import { MermaidView } from '../components/MermaidView';

const CATEGORIES: Array<{ value: 'all' | Category; label: string }> = [
  { value: 'all', label: 'All Categories' },
  { value: 'security', label: 'Security' },
  { value: 'performance', label: 'Performance' },
  { value: 'scalability', label: 'Scalability' },
  { value: 'db_design', label: 'DB Design' },
  { value: 'error_handling', label: 'Error Handling' },
  { value: 'architecture', label: 'Architecture' },
  { value: 'maintainability', label: 'Maintainability' },
];

const SEVERITIES: Array<{ value: 'all' | Severity; label: string }> = [
  { value: 'all', label: 'All Severities' },
  { value: 'critical', label: 'Critical' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
];

export function Report() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<ReportPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [catFilter, setCatFilter] = useState<'all' | Category>('all');
  const [sevFilter, setSevFilter] = useState<'all' | Severity>('all');
  const [agentFilter, setAgentFilter] = useState<string>('all');

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    getProjectReport(id)
      .then((res) => {
        setData(res);
        setError(null);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load report');
      })
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl py-10 px-4 space-y-6 animate-pulse">
        <div className="h-36 rounded-2xl bg-slate-900" />
        <div className="h-32 rounded-2xl bg-slate-900" />
        <div className="h-80 rounded-2xl bg-slate-900" />
      </div>
    );
  }

  if (error || !data || !id) {
    return (
      <div className="mx-auto max-w-3xl py-12 px-4">
        <div className="rounded-2xl border border-rose-800 bg-rose-950/40 p-6">
          <h2 className="text-lg font-semibold text-rose-200">Unable to Load Report</h2>
          <p className="mt-2 text-sm text-rose-300">{error || 'Report not found'}</p>
          <Link
            to="/"
            className="mt-4 inline-block rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700"
          >
            &larr; Analyze a repository
          </Link>
        </div>
      </div>
    );
  }

  const agents = Array.from(new Set(data.findings.map((f) => f.agent))).sort();

  const filteredFindings = data.findings.filter((f) => {
    if (catFilter !== 'all' && f.category !== catFilter) return false;
    if (sevFilter !== 'all' && f.severity !== sevFilter) return false;
    if (agentFilter !== 'all' && f.agent !== agentFilter) return false;
    return true;
  });

  const bySeverity = data.stats.bySeverity || { critical: 0, high: 0, medium: 0, low: 0 };

  return (
    <div className="mx-auto max-w-6xl py-8 px-4 space-y-8">
      {/* Executive Summary Card */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/80 p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-xs font-mono text-indigo-400">{data.repo_name}</span>
            <h1 className="text-2xl font-bold text-white mt-0.5">
              Multi-Agent Architecture &amp; Security Report
            </h1>
          </div>
          {data.stats.truncated && (
            <span className="rounded-full border border-amber-700/70 bg-amber-950/60 px-3 py-0.5 text-xs text-amber-300">
              Sampled 600 files / 100k LOC cap
            </span>
          )}
        </div>
        <p className="mt-3 text-sm leading-relaxed text-slate-300">{data.summary}</p>
      </section>

      {/* Repo Map Card */}
      {data.repo_map && (
        <section className="rounded-2xl border border-slate-800 bg-slate-900/80 p-6 space-y-4">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
            Cartographer Repository Map
          </h2>
          <p className="text-sm leading-relaxed text-slate-300">{data.repo_map.summary}</p>

          <div className="grid gap-4 sm:grid-cols-3 pt-2">
            <div>
              <div className="text-xs font-semibold text-slate-400 mb-2">Languages</div>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(data.repo_map.languages).map(([lang, info]) => (
                  <span
                    key={lang}
                    className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 text-xs text-slate-200"
                  >
                    {lang} ({info.loc.toLocaleString()} LOC)
                  </span>
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold text-slate-400 mb-2">Detected Frameworks</div>
              <div className="flex flex-wrap gap-1.5">
                {data.repo_map.frameworks.length > 0 ? (
                  data.repo_map.frameworks.map((fw) => (
                    <span
                      key={fw}
                      className="rounded-full border border-indigo-800/70 bg-indigo-950/60 px-2.5 py-0.5 text-xs text-indigo-300"
                    >
                      {fw}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-slate-500">None detected from manifests</span>
                )}
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold text-slate-400 mb-2">Entrypoints</div>
              <div className="flex flex-wrap gap-1.5">
                {data.repo_map.entrypoints.length > 0 ? (
                  data.repo_map.entrypoints.slice(0, 8).map((ep) => (
                    <span
                      key={ep}
                      className="rounded bg-slate-950 border border-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300"
                    >
                      {ep}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-slate-500">No standard entrypoint matched</span>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Stats Row */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
        <StatCard label="Files" value={data.stats.files} />
        <StatCard label="LOC" value={(data.stats.loc ?? 0).toLocaleString()} />
        <StatCard label="Modules" value={data.stats.modules ?? '-'} />
        <StatCard label="Cycles" value={data.stats.cycles ?? 0} />
        <StatCard label="Critical" value={bySeverity.critical ?? 0} accent="text-red-400" />
        <StatCard label="High" value={bySeverity.high ?? 0} accent="text-orange-400" />
        <StatCard label="Medium" value={bySeverity.medium ?? 0} accent="text-amber-400" />
        <StatCard label="Low" value={bySeverity.low ?? 0} accent="text-slate-300" />
      </section>

      {/* Mermaid Diagram */}
      <MermaidView chart={data.mermaid} />

      {/* Filters & Ranked Findings */}
      <section className="space-y-4">
        <h2 className="text-lg font-bold text-white">
          Ranked Findings ({filteredFindings.length} of {data.findings.length})
        </h2>

        {/* Category Filter Chips */}
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((c) => (
            <button
              key={c.value}
              type="button"
              onClick={() => setCatFilter(c.value)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                catFilter === c.value
                  ? 'bg-indigo-600 text-white'
                  : 'border border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        {/* Severity Filter Chips */}
        <div className="flex flex-wrap gap-2">
          {SEVERITIES.map((s) => (
            <button
              key={s.value}
              type="button"
              onClick={() => setSevFilter(s.value)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                sevFilter === s.value
                  ? 'bg-slate-200 text-slate-950'
                  : 'border border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        {/* Agent Filter Chips */}
        {agents.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setAgentFilter('all')}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                agentFilter === 'all'
                  ? 'bg-sky-600 text-white'
                  : 'border border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
              }`}
            >
              All Agents
            </button>
            {agents.map((ag) => (
              <button
                key={ag}
                type="button"
                onClick={() => setAgentFilter(ag)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                  agentFilter === ag
                    ? 'bg-sky-600 text-white'
                    : 'border border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                {ag}
              </button>
            ))}
          </div>
        )}

        {filteredFindings.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-8 text-center text-sm text-slate-400">
            No findings match the current filter selection.
          </div>
        ) : (
          <div className="space-y-4">
            {filteredFindings.map((finding) => (
              <FlawCard key={finding.id} projectId={id} finding={finding} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function StatCard({
  label,
  value,
  accent = 'text-white',
}: {
  label: string;
  value: number | string;
  accent?: string;
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3.5">
      <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
        {label}
      </div>
      <div className={`mt-1 font-mono text-xl font-bold ${accent}`}>{value}</div>
    </div>
  );
}
