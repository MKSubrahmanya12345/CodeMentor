import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  getFindingAttempts,
  getFindingDetail,
  type AttemptItem,
  type Finding,
  type FixProgress,
  type VisibleLadder,
} from '../api';
import { HintLadder } from '../components/HintLadder';
import { SeverityBadge } from '../components/SeverityBadge';

export function FixMode() {
  const { id: projectId, findingId } = useParams<{ id: string; findingId: string }>();

  const [finding, setFinding] = useState<Finding | null>(null);
  const [progress, setProgress] = useState<FixProgress | null>(null);
  const [ladder, setLadder] = useState<VisibleLadder | null>(null);
  const [attempts, setAttempts] = useState<AttemptItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!findingId) return;
    setLoading(true);
    Promise.all([getFindingDetail(findingId), getFindingAttempts(findingId)])
      .then(([detail, attemptRows]) => {
        setFinding(detail.finding);
        setProgress(detail.progress);
        setLadder(detail.ladder);
        setAttempts(attemptRows);
        setError(null);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load guided fix');
      })
      .finally(() => setLoading(false));
  }, [findingId]);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl py-10 px-4 grid gap-6 lg:grid-cols-12 animate-pulse">
        <div className="lg:col-span-5 h-96 rounded-2xl bg-slate-900" />
        <div className="lg:col-span-7 h-[540px] rounded-2xl bg-slate-900" />
      </div>
    );
  }

  if (error || !finding || !progress || !ladder) {
    return (
      <div className="mx-auto max-w-3xl py-12 px-4">
        <div className="rounded-2xl border border-rose-800 bg-rose-950/40 p-6">
          <h2 className="text-lg font-semibold text-rose-200">Unable to Open Guided Fix</h2>
          <p className="mt-2 text-sm text-rose-300">{error || 'Finding not found'}</p>
          {projectId && (
            <Link
              to={`/p/${projectId}/report`}
              className="mt-4 inline-block rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700"
            >
              &larr; Back to report
            </Link>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl py-8 px-4 space-y-6">
      <div className="flex items-center justify-between">
        <Link
          to={`/p/${projectId ?? finding.project_id}/report`}
          className="text-xs font-semibold text-slate-400 hover:text-white"
        >
          &larr; Back to project report
        </Link>
        <span className="font-mono text-xs text-slate-500">Finding #{finding.rank}</span>
      </div>

      {progress.status === 'fixed' && (
        <div className="rounded-xl border border-emerald-700/70 bg-emerald-950/50 px-5 py-3.5 flex items-center justify-between">
          <div>
            <span className="text-sm font-semibold text-emerald-300">Fixed!</span>
            <p className="text-xs text-emerald-200/80">
              FixReviewer verified that your submitted code resolves the flaw cleanly.
            </p>
          </div>
          <span className="rounded-full bg-emerald-800/60 px-3 py-1 text-xs font-semibold text-emerald-200">
            Resolved
          </span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12 items-start">
        {/* Left Pane: Finding + Snippet */}
        <div className="lg:col-span-5 space-y-4 lg:sticky lg:top-20">
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-5">
            <div className="flex flex-wrap items-center gap-2">
              <SeverityBadge severity={finding.severity} />
              <span className="rounded bg-slate-800 px-2 py-0.5 text-xs font-medium text-indigo-300">
                {finding.category}
              </span>
              <span className="rounded bg-slate-800/70 px-2 py-0.5 text-[11px] text-sky-300">
                {finding.agent}
              </span>
              <span className="font-mono text-xs text-slate-400">
                {finding.file}:{finding.line}
              </span>
            </div>

            <h1 className="mt-3 text-lg font-bold text-white">{finding.issue}</h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">{finding.why}</p>

            {finding.evidence && (
              <p className="mt-2 text-xs text-slate-400">
                <span className="font-semibold text-slate-300">Evidence:</span> {finding.evidence}
              </p>
            )}

            <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Initial Hint
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-300">{finding.hint}</p>
            </div>

            {finding.snippet && (
              <div className="mt-4">
                <div className="text-xs font-semibold text-slate-400 mb-1.5">
                  Original Snippet ({finding.file} around line {finding.line})
                </div>
                <pre className="max-h-80 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-200">
                  <code>{finding.snippet}</code>
                </pre>
              </div>
            )}
          </div>
        </div>

        {/* Right Pane: HintLadder */}
        <div className="lg:col-span-7">
          <HintLadder
            finding={finding}
            progress={progress}
            ladder={ladder}
            attempts={attempts}
            onChange={({ progress: nextProg, ladder: nextLad, attempt }) => {
              setProgress(nextProg);
              setLadder(nextLad);
              if (attempt) {
                setAttempts((prev) => [attempt, ...prev]);
              }
            }}
          />
        </div>
      </div>
    </div>
  );
}
