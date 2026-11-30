import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type {
  FixAttempt,
  FixProgress,
  Flaw,
  VisibleLadder,
} from '@codementor/shared';
import { getFlawAttempts, getFlawDetail } from '../api';
import { HintLadder } from '../components/HintLadder';
import { SeverityBadge } from '../components/SeverityBadge';

export function FixMode() {
  const { id: projectId, flawId } = useParams<{ id: string; flawId: string }>();

  const [flaw, setFlaw] = useState<Flaw | null>(null);
  const [progress, setProgress] = useState<FixProgress | null>(null);
  const [ladder, setLadder] = useState<VisibleLadder | null>(null);
  const [attempts, setAttempts] = useState<FixAttempt[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!flawId) return;
    setLoading(true);
    Promise.all([getFlawDetail(flawId), getFlawAttempts(flawId)])
      .then(([detail, attemptList]) => {
        setFlaw(detail.flaw);
        setProgress(detail.progress);
        setLadder(detail.ladder);
        setAttempts(attemptList);
        setError(null);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load guided fix mode');
      })
      .finally(() => setLoading(false));
  }, [flawId]);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl py-10 px-4 grid gap-6 lg:grid-cols-12 animate-pulse">
        <div className="lg:col-span-5 h-96 rounded-2xl bg-slate-900" />
        <div className="lg:col-span-7 h-[540px] rounded-2xl bg-slate-900" />
      </div>
    );
  }

  if (error || !flaw || !progress || !ladder) {
    return (
      <div className="mx-auto max-w-3xl py-12 px-4">
        <div className="rounded-2xl border border-rose-800 bg-rose-950/40 p-6">
          <h2 className="text-lg font-semibold text-rose-200">Unable to Open Guided Fix</h2>
          <p className="mt-2 text-sm text-rose-300">{error || 'Flaw not found'}</p>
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
          to={`/p/${projectId ?? flaw.projectId}/report`}
          className="text-xs font-semibold text-slate-400 hover:text-white"
        >
          &larr; Back to project report
        </Link>
        <span className="font-mono text-xs text-slate-500">Flaw #{flaw.rank}</span>
      </div>

      {progress.status === 'fixed' && (
        <div className="rounded-xl border border-emerald-700/70 bg-emerald-950/50 px-5 py-3.5 flex items-center justify-between">
          <div>
            <span className="text-sm font-semibold text-emerald-300">Fixed!</span>
            <p className="text-xs text-emerald-200/80">
              Your submitted solution resolved this flaw cleanly without introducing new issues.
            </p>
          </div>
          <span className="rounded-full bg-emerald-800/60 px-3 py-1 text-xs font-semibold text-emerald-200">
            Verified
          </span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12 items-start">
        {/* Left Pane: Flaw Context & Original Snippet */}
        <div className="lg:col-span-5 space-y-4 lg:sticky lg:top-6">
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-5">
            <div className="flex flex-wrap items-center gap-2">
              <SeverityBadge severity={flaw.severity} />
              <span className="rounded bg-slate-800 px-2 py-0.5 text-xs font-medium text-indigo-300">
                {flaw.category}
              </span>
              <span className="font-mono text-xs text-slate-400">
                {flaw.file}:{flaw.line}
              </span>
            </div>

            <h1 className="mt-3 text-lg font-bold text-white">{flaw.issue}</h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">{flaw.why}</p>

            <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Quick Nudge
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-300">{flaw.hint}</p>
            </div>

            {flaw.codeSnippet && (
              <div className="mt-4">
                <div className="text-xs font-semibold text-slate-400 mb-1.5">
                  Original Code ({flaw.file} around line {flaw.line})
                </div>
                <pre className="max-h-80 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-200">
                  <code>{flaw.codeSnippet}</code>
                </pre>
              </div>
            )}
          </div>
        </div>

        {/* Right Pane: Guided Hint Ladder & Editor */}
        <div className="lg:col-span-7">
          <HintLadder
            flaw={flaw}
            progress={progress}
            ladder={ladder}
            attempts={attempts}
            onUpdate={({ progress: nextProgress, ladder: nextLadder, newAttempt }) => {
              setProgress(nextProgress);
              setLadder(nextLadder);
              if (newAttempt) {
                setAttempts((prev) => [newAttempt, ...prev]);
              }
            }}
          />
        </div>
      </div>
    </div>
  );
}
